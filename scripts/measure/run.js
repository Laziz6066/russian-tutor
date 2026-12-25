// One measured attempt and the whole conversation of one variant.
//
//   runAttempt({ turn, attempt, messages, knownWords, target, variant, clock, timeLimitMs }) -> Promise<AttemptRecord>
//   runConversation({ scenario, target, variant, clock, timeLimitMs, onAttempt })          -> Promise<{attempts, complete}>
//
// Every call goes through the app's own streamChat with a metered fetchFn: the
// response body is split with tee(), one branch for the client, one for the
// meter. So the record says what the learner would have seen (the reply, or
// the error code and its Uzbek text) next to what the stream really held.
//
// The history is handled as in site/js/ui/tutor-conversation.js: pending =
// [...history, her message], send trimHistory(pending), and only on success
// history = [...pending, the reply]. The scene and the questions are two
// separate conversations.

import { TUTOR_ERRORS_UZ, TutorError, parseTutorReply, streamChat, trimHistory } from "../../site/js/tutor-client.js";
import { formatProblems } from "./format-check.js";
import { pickHeaders } from "./http.js";
import { meterStream } from "./sse-meter.js";

/** @typedef {import("./scenario.js").Turn} Turn */
/** @typedef {import("./scenario.js").Scenario} Scenario */
/** @typedef {import("./local-target.js").Target} Target */
/** @typedef {import("./variants.js").Variant} Variant */
/** @typedef {{role: "user"|"assistant", content: string}} Message */

export const MAX_ATTEMPTS = 3;
/** The tool's own limit for one attempt; the request is aborted then. */
export const TIME_LIMIT_MS = 120_000;
/** How long an aborted call may take to give up before the attempt stops waiting for it. */
const ABORT_GRACE_MS = 5_000;
export const TIMEOUT_CODE = "timeout";
/** Failures that may pass: the turn is tried again. Any other failure stops the run of the variant. */
export const RETRY_CODES = Object.freeze(["upstream", "stream", "network", TIMEOUT_CODE]);
/** What the app shows for an error that is not a TutorError (tutor-conversation.js does the same). */
const UNEXPECTED_CODE = "upstream";
const HTTP_HEADERS = ["cf-ray", "content-type"];

/** The fetchFn for the client: records the HTTP answer and gives the meter its own branch of a 2xx body. */
function meteredFetch(fetchFn, { clock, startedAt, signal }) {
  let http = { status: null, headers: pickHeaders(null, HTTP_HEADERS) };
  let metering = null;
  const metered = async (url, init) => {
    const response = await fetchFn(url, init);
    http = { status: response.status, headers: pickHeaders(response.headers, HTTP_HEADERS) };
    if (!response.ok || !response.body) return response;
    const [forClient, forMeter] = response.body.tee();
    // The pipe stops at the time limit, so the meter ends even if the body never does.
    metering = meterStream(forMeter.pipeThrough(new TransformStream(), { signal }), { clock, startedAt });
    return new Response(forClient, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
  return { fetchFn: metered, http: () => http, facts: () => metering ?? Promise.resolve(null) };
}

/** Resolves ABORT_GRACE_MS after `signal` aborts, for a call that does not give up by itself. */
function afterAbort(signal) {
  let timer = null;
  const promise = new Promise((resolve) => {
    signal.addEventListener("abort", () => (timer = setTimeout(() => resolve({ ok: false, error: null }), ABORT_GRACE_MS)), { once: true });
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

/** The app's client: {ok: true, text} or {ok: false, error}. */
async function callClient({ turn, messages, knownWords, target, fetchFn, signal }) {
  const { url, code } = target;
  const chat = streamChat({ url, code, mode: turn.mode, levelId: turn.levelId, knownWords: [...knownWords], messages, signal, fetchFn }).then(
    (text) => ({ ok: true, text }),
    (error) => ({ ok: false, error }),
  );
  const late = afterAbort(signal);
  try {
    return await Promise.race([chat, late.promise]);
  } finally {
    late.cancel();
  }
}

/** What the learner would have seen. */
function clientOf(outcome, timedOut) {
  if (outcome.ok) return { ok: true, text: outcome.text, errorCode: null, errorTextUz: null };
  if (timedOut) return { ok: false, text: null, errorCode: TIMEOUT_CODE, errorTextUz: null };
  const code = outcome.error instanceof TutorError ? outcome.error.code : UNEXPECTED_CODE;
  return { ok: false, text: null, errorCode: code, errorTextUz: TUTOR_ERRORS_UZ[code] ?? null };
}

/** The meter's facts split into the record's `timing` and `stream`. */
function splitFacts(facts, totalMs) {
  if (!facts) return { timing: { firstByteMs: null, firstThinkingMs: null, firstTextMs: null, totalMs }, stream: null };
  const { firstByteMs, firstThinkingMs, firstTextMs, endMs: _endMs, ...stream } = facts;
  return { timing: { firstByteMs, firstThinkingMs, firstTextMs, totalMs }, stream };
}

const STREAM_CODE = "stream";

/** The stream ended with its message_stop, without an error and without a character of text. */
const endedWithoutText = (stream) =>
  Boolean(stream) &&
  !stream.aborted &&
  (stream.events.message_stop ?? 0) > 0 &&
  stream.errors.length === 0 &&
  !stream.blocks.some((block) => block.type === "text" && block.chars > 0);

/**
 * The format of the reply. The app's client refuses a reply without text as a
 * stream error; when the stream really ended without text, that is an empty reply.
 */
function checkFormat(kind, client, stream) {
  if (!client.ok) return client.errorCode === STREAM_CODE && endedWithoutText(stream) ? { ok: false, problems: ["empty"] } : null;
  const problems = formatProblems({ kind, text: client.text });
  return { ok: problems.length === 0, problems };
}

/** `output_tokens_details.thinking_tokens` of the stream's usage when it is a number, else null. */
function thinkingTokensOf(stream) {
  const tokens = stream?.usage?.output_tokens_details?.thinking_tokens;
  return typeof tokens === "number" ? tokens : null;
}

/**
 * The record of one attempt, in the order of the brief, with the addendum's
 * `thinkingTokens` after `stream`, and `cloudflareBlock: true` at the end when
 * Cloudflare answered in the Worker's place.
 */
function recordOf({ turn, attempt, messages, knownWords, http, legFacts, split, client }) {
  return {
    index: turn.index,
    kind: turn.kind,
    attempt,
    sent: { mode: turn.mode, levelId: turn.levelId, knownWords: knownWords.length, messages: messages.length, lastUserText: messages.at(-1)?.content ?? null },
    http,
    upstream: legFacts.upstream,
    timing: split.timing,
    stream: split.stream,
    thinkingTokens: thinkingTokensOf(split.stream),
    client,
    parsed: client.ok && turn.mode === "scene" ? parseTutorReply(client.text) : null,
    format: checkFormat(turn.kind, client, split.stream),
    workerLog: legFacts.workerLog,
    ...(legFacts.cloudflareBlock === true ? { cloudflareBlock: true } : {}),
  };
}

/**
 * One measured attempt of one turn, aborted after the time limit.
 * @param {{turn: Turn, attempt: number, messages: Message[], knownWords: readonly string[], target: Target, variant: Variant,
 *   clock: () => number, timeLimitMs?: number}} options `messages`: what is sent (already trimmed); `clock` in milliseconds
 * @returns {Promise<object>} the attempt record of the brief
 */
export async function runAttempt({ turn, attempt, messages, knownWords, target, variant, clock, timeLimitMs = TIME_LIMIT_MS }) {
  const leg = target.begin(variant);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeLimitMs);
  try {
    const startedAt = clock();
    const meter = meteredFetch(leg.fetchFn, { clock, startedAt, signal: controller.signal });
    const outcome = await callClient({ turn, messages, knownWords, target, fetchFn: meter.fetchFn, signal: controller.signal });
    const timedOut = controller.signal.aborted;
    const totalMs = clock() - startedAt;
    const split = splitFacts(await meter.facts(), totalMs);
    return recordOf({ turn, attempt, messages, knownWords, http: meter.http(), legFacts: await leg.end(), split, client: clientOf(outcome, timedOut) });
  } finally {
    clearTimeout(timer);
  }
}

/** Up to MAX_ATTEMPTS attempts of one turn. `stop`: a failure that must not be tried again. */
async function runTurn({ turn, messages, onAttempt, ...shared }) {
  const records = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const record = await runAttempt({ turn, attempt, messages, ...shared });
    records.push(record);
    onAttempt(record);
    if (record.client.ok) return { records, reply: record.client.text, stop: false };
    if (!RETRY_CODES.includes(record.client.errorCode)) return { records, reply: null, stop: true };
  }
  return { records, reply: null, stop: false };
}

/**
 * The whole conversation of one variant. A scene turn without a reply after
 * its attempts ends the scene and the questions still run; a failure that is
 * not retried (code, origin, bad_request, limit, not_configured) ends the run.
 * @param {{scenario: Scenario, target: Target, variant: Variant, clock: () => number, timeLimitMs?: number,
 *   onAttempt?: (record: object) => void}} options
 * @returns {Promise<{attempts: object[], complete: boolean}>} `complete`: every turn got a reply
 */
export async function runConversation({ scenario, target, variant, clock, timeLimitMs, onAttempt = () => {} }) {
  const shared = { knownWords: scenario.knownWords, target, variant, clock, timeLimitMs, onAttempt };
  let histories = { scene: [], ask: [] };
  let attempts = [];
  let complete = true;
  let sceneOpen = true;
  for (const turn of scenario.turns) {
    if (turn.mode === "scene" && !sceneOpen) continue;
    const pending = [...histories[turn.mode], { role: "user", content: turn.text }];
    const result = await runTurn({ turn, messages: trimHistory(pending), ...shared });
    attempts = [...attempts, ...result.records];
    if (result.stop) return { attempts, complete: false };
    if (result.reply === null) {
      complete = false;
      sceneOpen = sceneOpen && turn.mode !== "scene";
      continue;
    }
    histories = { ...histories, [turn.mode]: [...pending, { role: "assistant", content: result.reply }] };
  }
  return { attempts, complete };
}
