// Shared by the tests of the conversation and of the command line: canned
// answers, a fake target, a terminal that types by itself, a fake output and
// a file writer that keeps the files in memory. Values are made up.

import { vi } from "vitest";
import { blockDelta, blockStart, blockStop, encoder, MESSAGE_STOP, messageDelta, sse, streamOf, textDelta } from "./measure-sse-fixtures.js";

export const MADE_UP_KEY = "test-key-not-real";
export const MADE_UP_CODE = "test-code-not-real";
/** Shaped like an Anthropic key for the redaction pattern, put together here so no file holds one. */
export const KEY_SHAPED = ["sk", "ant", "made-up-not-real_000"].join("-");

/** A reply in the three-line format; `summary` adds the SUMMARY block. */
export const threeLines = (ru = "Привет!", { summary = false } = {}) =>
  `RU: ${ru}\nUZ: Salom!\nFIX: -${summary ? "\n\nSUMMARY: Yaxshi.\n- Maslahat." : ""}`;

/** The SSE text of one answer: optional thinking, the text in two deltas, a stop reason and usage (`usage` adds to message_delta's). */
export function sseText(text, { stopReason = "end_turn", thinking = true, read = 0, created = 1401, output = 120, split = true, usage = {} } = {}) {
  const start = sse("message_start", {
    type: "message_start",
    message: { id: "msg_fake", model: "claude-sonnet-5-5", usage: { input_tokens: 40, cache_creation_input_tokens: created, cache_read_input_tokens: read, output_tokens: 1 } },
  });
  const middle = split ? Math.ceil(text.length / 2) : text.length;
  const offset = thinking ? 1 : 0;
  const parts = [text.slice(0, middle), text.slice(middle)].filter((part) => part !== "");
  return [
    start,
    ...(thinking ? [blockStart(0, { type: "thinking", thinking: "" }), blockDelta(0, { type: "thinking_delta", thinking: "хм" }), blockStop(0)] : []),
    blockStart(offset, { type: "text", text: "" }),
    ...parts.map((part) => textDelta(offset, part)),
    blockStop(offset),
    messageDelta(stopReason, { output_tokens: output, ...usage }),
    MESSAGE_STOP,
  ].join("");
}

/** A 200 answer of the Worker with the stream of `text`. */
export const replyResponse = (text, options) =>
  new Response(streamOf([sseText(text, options)]), { status: 200, headers: { "content-type": "text/event-stream", "cf-ray": "fake-ray" } });

export const statusResponse = (status, error) => Response.json({ error }, { status });

/** An answer whose body never ends, and breaks when the signal aborts. */
export function hangingBody(signal, first = "") {
  return new Response(
    new ReadableStream({
      start(controller) {
        if (first) controller.enqueue(encoder.encode(first));
        signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

/** A fetch that never answers, and rejects when the signal aborts. */
export const neverAnswers = (signal) =>
  new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));

/**
 * A target whose every leg asks `answer(call)` for the response; `call` is
 * {n, body, init}. `bodies` are the parsed request bodies in order.
 */
export function fakeTarget(answer, { mode = "worker", legFacts = () => ({ upstream: null, workerLog: null }) } = {}) {
  const bodies = [];
  const begin = vi.fn(() => ({
    fetchFn: async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      return answer({ n: bodies.length, body, init, url });
    },
    end: async () => legFacts(),
  }));
  return { target: { mode, url: "https://fake.invalid", code: MADE_UP_CODE, begin }, bodies };
}

/** Stands in for process.stdin in raw mode: it "types" `chunks` once it is resumed. */
export function typingTerminal(chunks, { isTTY = true } = {}) {
  const listeners = new Map();
  const terminal = {
    isTTY,
    raw: false,
    rawCalls: [],
    setRawMode(on) {
      terminal.rawCalls.push(on);
      terminal.raw = on;
      return terminal;
    },
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return terminal;
    },
    off(event, listener) {
      listeners.set(event, (listeners.get(event) ?? []).filter((known) => known !== listener));
      return terminal;
    },
    resume() {
      setImmediate(() => chunks.forEach((chunk) => [...(listeners.get("data") ?? [])].forEach((listener) => listener(Buffer.from(chunk, "utf8")))));
      return terminal;
    },
    pause: () => terminal,
    listenerCount: () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0),
  };
  return terminal;
}

export function fakeOutput() {
  const chunks = [];
  return { write: (text) => (chunks.push(String(text)), true), text: () => chunks.join("") };
}

/** node:fs for writeReport, in memory. */
export function memoryFiles() {
  const files = new Map();
  const folders = [];
  return {
    files,
    folders,
    mkdirSync: (path, options) => void folders.push({ path, options }),
    writeFileSync: (path, text) => void files.set(path, text),
  };
}
