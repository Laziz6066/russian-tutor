// Client of the tutor Worker: one streamed chat request, the reply format of
// the tutor, and the Uzbek texts of everything that can go wrong. Pure: no
// DOM, no storage. The access code travels only in the request body, never in
// the address, and is never put into an error or logged.
//
//   streamChat(...)       -> Promise<string>  the full reply; onText(soFar) while it arrives
//   parseTutorReply(text) -> {ru, uz, fix, summary}
//   trimHistory(messages) -> the part of the chat that is sent
//
// Failures are TutorError with a `code`. A request that the learner (or the
// screen) cancels through the AbortSignal rejects with an AbortError instead:
// that is not a failure and is not shown as one.

const CHAT_PATH = "/chat";
const NO_FIX = "-";
const DEFAULT_HISTORY = 16;

/** HTTP status of the Worker -> error code. Any other non-2xx status is "upstream". */
const STATUS_CODES = new Map([
  [400, "bad_request"],
  [401, "code"],
  [403, "origin"],
  [429, "limit"],
  [502, "upstream"],
]);

/** Texts for the learner (Uzbek Latin, ASCII apostrophe). */
export const TUTOR_ERRORS_UZ = Object.freeze({
  not_configured: "Ustoz hozircha ulanmagan. Keyinroq qayta urinib ko'ring.",
  network: "Internetga ulanib bo'lmadi. Aloqani tekshirib, qayta urinib ko'ring.",
  code: "Kirish kodi noto'g'ri. Kodni tekshirib, qayta kiriting.",
  limit: "Bugungi limit tugadi. Ertaga yana yozishingiz mumkin. Darslar esa ochiq.",
  upstream: "Ustoz hozir javob bera olmayapti. Birozdan keyin qayta urinib ko'ring.",
  stream: "Javob yarim yo'lda uzilib qoldi. Xabarni qayta yuboring.",
  bad_request: "So'rov noto'g'ri yuborildi. Xabarni qisqartirib, qayta urinib ko'ring.",
  origin: "Bu manzildan ustozga ulanishga ruxsat yo'q. Ilovani o'z manzilidan oching.",
});

export class TutorError extends Error {
  /** @param {keyof typeof TUTOR_ERRORS_UZ} code */
  constructor(code) {
    super(code);
    this.name = "TutorError";
    this.code = code;
  }
}

const abortError = () => new DOMException("The request was cancelled.", "AbortError");

/** "https://x.workers.dev", "https://x.workers.dev/" and ".../chat" all mean the same endpoint. */
function chatEndpoint(url) {
  const base = url.trim().replace(/\/+$/, "");
  return base.endsWith(CHAT_PATH) ? base : `${base}${CHAT_PATH}`;
}

/** Sends the request. A refusal is a network error, unless the caller cancelled it. */
async function postChat({ url, code, mode, levelId, knownWords, messages, signal, fetchFn }) {
  try {
    return await fetchFn(chatEndpoint(url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, mode, levelId, knownWords, messages }),
      signal,
    });
  } catch {
    throw signal?.aborted ? abortError() : new TutorError("network");
  }
}

/**
 * Server-sent events, one text chunk at a time. A chunk may end anywhere, so
 * the unfinished last line waits in a buffer. Calls onEvent(name, data) at
 * every blank line. Lines end with \n or \r\n.
 * @param {(event: string, data: string) => void} onEvent
 */
function createSseParser(onEvent) {
  let buffer = "";
  let event = "";
  let data = [];
  const dispatch = () => {
    if (data.length > 0) onEvent(event, data.join("\n"));
    event = "";
    data = [];
  };
  const readLine = (raw) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "") return dispatch();
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
    return undefined;
  };
  return {
    push(chunk) {
      buffer += chunk;
      let end = buffer.indexOf("\n");
      while (end >= 0) {
        readLine(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf("\n");
      }
    },
    end() {
      if (buffer !== "") readLine(buffer);
      buffer = "";
      dispatch();
    },
  };
}

/**
 * Applies one event of the Anthropic stream to the reply: text deltas are
 * added, message_stop closes it, an error event stops everything.
 */
function applyEvent(name, data, reply, onText) {
  let payload = null;
  try {
    payload = JSON.parse(data);
  } catch {
    // Not JSON: only the event name can matter (below).
  }
  const type = payload?.type ?? name;
  if (name === "error" || type === "error") throw new TutorError("stream");
  if (type === "message_stop") {
    reply.stopped = true;
  } else if (type === "content_block_delta" && payload?.delta?.type === "text_delta" && typeof payload.delta.text === "string") {
    reply.text += payload.delta.text;
    onText?.(reply.text);
  }
}

/** Next chunk of the body; a broken connection is a stream error, unless the caller cancelled it. */
async function readChunk(reader, signal) {
  try {
    return await reader.read();
  } catch {
    throw signal?.aborted ? abortError() : new TutorError("stream");
  }
}

/** Reads the whole SSE body. A reply that stops before message_stop, or is empty, is a stream error. */
async function readReply(response, onText, signal) {
  if (!response.body) throw new TutorError("stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const reply = { text: "", stopped: false };
  const parser = createSseParser((name, data) => applyEvent(name, data, reply, onText));
  try {
    while (!reply.stopped) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    if (!reply.stopped) {
      parser.push(decoder.decode());
      parser.end();
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  if (signal?.aborted) throw abortError();
  if (!reply.stopped || reply.text === "") throw new TutorError("stream");
  return reply.text;
}

/**
 * Sends the chat to the Worker and returns the full reply.
 * @param {{
 *   url: string, code: string, mode: "scene"|"ask", levelId: number,
 *   knownWords: string[], messages: {role: string, content: string}[],
 *   onText?: (textSoFar: string) => void, signal?: AbortSignal, fetchFn?: typeof fetch
 * }} options
 * @returns {Promise<string>}
 * @throws {TutorError} not_configured, network, code, limit, upstream, stream, bad_request, origin
 * @throws {DOMException} AbortError when `signal` was aborted
 */
export async function streamChat({ url, code, mode, levelId, knownWords, messages, onText, signal, fetchFn = fetch }) {
  if (typeof url !== "string" || url.trim() === "") throw new TutorError("not_configured");
  const response = await postChat({ url, code, mode, levelId, knownWords, messages, signal, fetchFn });
  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    throw new TutorError(STATUS_CODES.get(response.status) ?? "upstream");
  }
  return readReply(response, onText, signal);
}

// ---- the reply format -----------------------------------------------------------

const LABEL = /^\s*(RU|UZ|FIX|SUMMARY)\s*:\s?(.*)$/i;

/** "-", a dash, or nothing: there is nothing to fix. */
function normalizeFix(text) {
  return /^[-\u2013\u2014]?$/.test(text) ? NO_FIX : text;
}

/**
 * Splits the tutor's reply: `RU:`, `UZ:`, `FIX:` lines and, after the 8th
 * answer of a scene, a `SUMMARY:` block. A line without a label continues the
 * line above it. Text with no `RU:` line is shown whole as `ru`.
 * @param {string} text
 * @returns {{ru: string, uz: string, fix: string, summary: string}}
 */
export function parseTutorReply(text) {
  const fields = { RU: [], UZ: [], FIX: [], SUMMARY: [] };
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    const label = LABEL.exec(line);
    if (label) {
      current = label[1].toUpperCase();
      fields[current].push(label[2]);
    } else if (current !== null) {
      fields[current].push(line);
    }
  }
  const joined = (name) => fields[name].join("\n").trim();
  const whole = String(text).trim();
  if (joined("RU") === "") return { ru: whole, uz: "", fix: NO_FIX, summary: "" };
  return { ru: joined("RU"), uz: joined("UZ"), fix: normalizeFix(joined("FIX")), summary: joined("SUMMARY") };
}

/**
 * The part of the chat that is sent: the last `max` messages, starting with a
 * user message (the Worker refuses a chat that starts with the tutor). A chat
 * that ends on a user message (the one being sent) still ends on it.
 * @param {{role: string, content: string}[]} messages
 * @param {number} [max]
 * @returns {{role: string, content: string}[]}
 */
export function trimHistory(messages, max = DEFAULT_HISTORY) {
  const tail = max > 0 ? messages.slice(-max) : [];
  const firstUser = tail.findIndex((message) => message.role === "user");
  return firstUser < 0 ? [] : tail.slice(firstUser);
}
