// The stand-in for Anthropic in a rehearsal (--rehearsal): it takes the place
// of the real fetch, so the in-process Worker runs as in local mode while no
// byte goes to the network and no real key is needed. It answers every call
// with a canned stream in the documented shape of the Messages API.
//
//   createRehearsalFetch({ chunkDelay }) -> (url, init) => Promise<Response>
//
// It never reads the request headers. The word typed at the rehearsal's prompt
// is not given to it at all: the in-process Worker gets REHEARSAL_KEY. Its
// numbers are made up, and the console and the report say so. A request that
// turns thinking off (a variant's patch) gets no thinking block, so a
// rehearsal shows that the patch reached the upstream.

import { ANTHROPIC_MESSAGES_URL } from "./local-target.js";

/** The made-up key of the in-process Worker in a rehearsal. */
export const REHEARSAL_KEY = "rehearsal-key-not-real";
const DEFAULT_MODEL = "claude-sonnet-5-5";
const SUMMARY_SYSTEM_BLOCKS = 2;
const THINKING_OFF = "between_tools";

/** Made-up sizes: the cached system prompt, the rest of the input, the thinking. */
const CACHED_TOKENS = 1400;
const BASE_INPUT_TOKENS = 20;
const TOKENS_PER_MESSAGE = 12;
const CHARS_PER_TOKEN = 3;

/** The reply of every turn, in the three-line format of the app. */
export const REHEARSAL_REPLY = "RU: Здравствуйте! Это репетиция.\nUZ: Salom! Bu mashq.\nFIX: -";
/** Added (after an empty line) when the Worker asks for the end of the scene. */
export const REHEARSAL_SUMMARY = "\nSUMMARY: Bu mashq edi, raqamlar haqiqiy emas.\n- Birinchi maslahat.\n- Ikkinchi maslahat.";
const THOUGHT = "Репетиция: отвечаю заготовкой.";
const SIGNATURE = "cmVoZWFyc2Fs";

const encoder = new TextEncoder();
const sse = (type, payload) => `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
const abortError = () => new DOMException("The rehearsal request was aborted.", "AbortError");

function readBody(init) {
  try {
    const body = JSON.parse(String(init?.body ?? ""));
    return typeof body === "object" && body !== null ? body : {};
  } catch {
    return {};
  }
}

/** The thinking block of an answer: its start, its text, its signature, its stop. */
const thinkingEvents = () => [
  sse("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
  sse("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: THOUGHT } }),
  sse("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: SIGNATURE } }),
  sse("content_block_stop", { index: 0 }),
];

/** The events of one answer, each a separate chunk. */
function answerEvents({ number, model, text, input, cached, thinking }) {
  const lines = text.split(/(?<=\n)/);
  const textIndex = thinking ? 1 : 0;
  const thinkingTokens = thinking ? Math.ceil(THOUGHT.length / CHARS_PER_TOKEN) : 0;
  const outputTokens = thinkingTokens + Math.ceil(text.length / CHARS_PER_TOKEN);
  return [
    sse("message_start", {
      message: {
        id: `msg_rehearsal_${number}`, type: "message", role: "assistant", model, content: [], stop_reason: null,
        usage: { input_tokens: input, cache_creation_input_tokens: cached ? 0 : CACHED_TOKENS, cache_read_input_tokens: cached ? CACHED_TOKENS : 0, output_tokens: 1 },
      },
    }),
    ...(thinking ? thinkingEvents() : []),
    sse("content_block_start", { index: textIndex, content_block: { type: "text", text: "" } }),
    ...lines.map((line) => sse("content_block_delta", { index: textIndex, delta: { type: "text_delta", text: line } })),
    sse("content_block_stop", { index: textIndex }),
    sse("message_delta", {
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: outputTokens, output_tokens_details: { thinking_tokens: thinkingTokens } },
    }),
    sse("message_stop", {}),
  ];
}

/** A body that gives one event per read, waits `chunkDelay` before each, and breaks when `signal` aborts. */
function eventStream(events, { signal, chunkDelay }) {
  let next = 0;
  return new ReadableStream({
    start(controller) {
      signal?.addEventListener("abort", () => controller.error(abortError()), { once: true });
    },
    async pull(controller) {
      await chunkDelay();
      if (signal?.aborted) return;
      if (next < events.length) controller.enqueue(encoder.encode(events[next]));
      else controller.close();
      next += 1;
    },
  });
}

/**
 * The rehearsal's fetch. The first call "writes the cache", every later one
 * "reads" it; the last scene turn (the Worker sends two system blocks then)
 * gets the SUMMARY block; a body with thinking {type: "between_tools"} gets no thinking block.
 * @param {{chunkDelay?: () => unknown}} [options] `chunkDelay`: awaited before each chunk (default none; tests hold the stream open)
 * @returns {(url: string, init?: RequestInit) => Promise<Response>}
 * @throws {TypeError} (as a rejection) for an address other than the Messages API
 * @throws {DOMException} AbortError (as a rejection) when the signal is already aborted
 */
export function createRehearsalFetch({ chunkDelay = () => undefined } = {}) {
  let calls = 0;
  return async (url, init) => {
    if (String(url) !== ANTHROPIC_MESSAGES_URL) throw new TypeError("the rehearsal answers only the Messages API address");
    if (init?.signal?.aborted) throw abortError();
    calls += 1;
    const body = readBody(init);
    const summary = Array.isArray(body.system) && body.system.length === SUMMARY_SYSTEM_BLOCKS;
    const messages = Array.isArray(body.messages) ? body.messages.length : 0;
    const events = answerEvents({
      number: calls,
      model: typeof body.model === "string" ? body.model : DEFAULT_MODEL,
      text: summary ? `${REHEARSAL_REPLY}\n${REHEARSAL_SUMMARY}` : REHEARSAL_REPLY,
      input: BASE_INPUT_TOKENS + TOKENS_PER_MESSAGE * messages,
      cached: calls > 1,
      thinking: body.thinking?.type !== THINKING_OFF,
    });
    const headers = { "content-type": "text/event-stream", "request-id": `req_rehearsal_${calls}` };
    return new Response(eventStream(events, { signal: init?.signal, chunkDelay }), { status: 200, headers });
  };
}
