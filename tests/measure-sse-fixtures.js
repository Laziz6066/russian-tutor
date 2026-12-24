// Shared by the tests of the stream meter: a stream in the documented shape of
// the Anthropic Messages API, what the meter has to read from it, and bodies
// that deliver it in pieces, on a schedule, or break.

import { meterStream } from "../scripts/measure/sse-meter.js";

export const encoder = new TextEncoder();

// ---- a stream in the documented shape -------------------------------------------

export const sse = (event, payload) => `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
export const blockStart = (index, block) => sse("content_block_start", { type: "content_block_start", index, content_block: block });
export const blockDelta = (index, delta) => sse("content_block_delta", { type: "content_block_delta", index, delta });
export const blockStop = (index) => sse("content_block_stop", { type: "content_block_stop", index });
export const textDelta = (index, text) => blockDelta(index, { type: "text_delta", text });
export const thinkingDelta = (index, thinking) => blockDelta(index, { type: "thinking_delta", thinking });

export const MESSAGE_START = sse("message_start", {
  type: "message_start",
  message: {
    id: "msg_test_1",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [],
    stop_reason: null,
    usage: { input_tokens: 31, cache_creation_input_tokens: 1401, cache_read_input_tokens: 0, output_tokens: 1 },
  },
});
export const PING = sse("ping", { type: "ping" });
export const messageDelta = (stopReason, usage) =>
  sse("message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage });
export const MESSAGE_STOP = sse("message_stop", { type: "message_stop" });

export const THOUGHT = "Ученица поздоровалась, отвечу просто.";
export const REPLY_PARTS = ["RU: Привет! Как ", "вас зовут?\nUZ: Salom! Ismingiz nima?\n", "FIX: -"];
export const REPLY = REPLY_PARTS.join("");

export const FULL = [
  MESSAGE_START,
  blockStart(0, { type: "thinking", thinking: "", signature: "" }),
  PING,
  thinkingDelta(0, THOUGHT),
  blockDelta(0, { type: "signature_delta", signature: "c2lnbmF0dXJl" }),
  blockStop(0),
  blockStart(1, { type: "text", text: "" }),
  ...REPLY_PARTS.map((part) => textDelta(1, part)),
  blockStop(1),
  messageDelta("end_turn", { output_tokens: 412 }),
  MESSAGE_STOP,
].join("");

export const FULL_FACTS = {
  events: {
    message_start: 1,
    content_block_start: 2,
    ping: 1,
    content_block_delta: 5,
    content_block_stop: 2,
    message_delta: 1,
    message_stop: 1,
  },
  blocks: [
    { index: 0, type: "thinking", chars: THOUGHT.length, signature: true },
    { index: 1, type: "text", chars: REPLY.length, signature: false },
  ],
  stopReason: "end_turn",
  usage: { input_tokens: 31, cache_creation_input_tokens: 1401, cache_read_input_tokens: 0, output_tokens: 412 },
  model: "claude-sonnet-5-5",
  messageId: "msg_test_1",
  errors: [],
  aborted: false,
};

// ---- helpers ----------------------------------------------------------------------

/** A body that delivers `chunks` (strings or bytes) one by one, then closes or breaks. */
export function streamOf(chunks, { failAfter = false } = {}) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        const chunk = chunks[index];
        index += 1;
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      } else if (failAfter) {
        controller.error(new TypeError("network lost"));
      } else {
        controller.close();
      }
    },
  });
}

/** Cuts bytes into pieces of `size`: a cut lands inside JSON, inside a Cyrillic letter, between \r and \n. */
export function cutBytes(text, size) {
  const bytes = encoder.encode(text);
  const pieces = [];
  for (let i = 0; i < bytes.length; i += size) pieces.push(bytes.slice(i, i + size));
  return pieces;
}

export const fixedClock = () => 0;
export const meter = (chunks, options) => meterStream(streamOf(chunks, options), { clock: fixedClock, startedAt: 0 });

/** The facts that do not depend on time or on the exact bytes. */
export function content(facts) {
  const { events, blocks, stopReason, usage, model, messageId, errors, aborted } = facts;
  return { events, blocks, stopReason, usage, model, messageId, errors, aborted };
}

/**
 * A stream that follows a script: each step sets the time and then delivers a
 * chunk, closes or breaks. Nothing is delivered before it is asked for.
 */
export function scriptedStream(time, steps) {
  let index = 0;
  return new ReadableStream(
    {
      pull(controller) {
        const step = steps[index];
        index += 1;
        time.now = step.at;
        if (step.fail) controller.error(new TypeError("network lost"));
        else if (step.text === undefined) controller.close();
        else controller.enqueue(encoder.encode(step.text));
      },
    },
    { highWaterMark: 0 },
  );
}
