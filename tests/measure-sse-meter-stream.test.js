import { describe, expect, test } from "vitest";
import { meterStream } from "../scripts/measure/sse-meter.js";
import {
  FULL,
  FULL_FACTS,
  MESSAGE_START,
  MESSAGE_STOP,
  REPLY_PARTS,
  THOUGHT,
  blockStart,
  blockStop,
  content,
  cutBytes,
  encoder,
  fixedClock,
  messageDelta,
  meter,
  scriptedStream,
  streamOf,
  textDelta,
  thinkingDelta,
} from "./measure-sse-fixtures.js";

// ---- chunk boundaries -------------------------------------------------------------

describe("meterStream: chunk boundaries", () => {
  const CRLF = FULL.replaceAll("\n", "\r\n");
  const CR_ONLY = FULL.replaceAll("\n", "\r");

  test.each([1, 2, 3, 5, 7, 16, 61])("reads the same from pieces of %i bytes", async (size) => {
    const facts = await meter(cutBytes(FULL, size));
    expect(content(facts)).toEqual(FULL_FACTS);
    expect(facts.raw).toBe(FULL);
  });

  test.each([1, 2, 3, 5, 7, 16, 61])("reads the same when lines end with \\r\\n, from pieces of %i bytes", async (size) => {
    const facts = await meter(cutBytes(CRLF, size));
    expect(content(facts)).toEqual(FULL_FACTS);
    // Reading ends at message_stop: a cut between the last \r and \n leaves that \n unread.
    expect(CRLF.startsWith(facts.raw)).toBe(true);
    expect(CRLF.length - facts.raw.length).toBeLessThanOrEqual(1);
  });

  test("a cut between \\r and \\n does not end an event early", async () => {
    // Neither the event name nor the second data line may be lost: the data is
    // not JSON, so only the name says that this is an error event.
    const text = "event: error\r\ndata: upstream\r\ndata: went away\r\n\r\n";
    for (let cut = 1; cut < text.length; cut += 1) {
      const facts = await meter([text.slice(0, cut), text.slice(cut)]);
      expect(facts.events).toEqual({ error: 1 });
      expect(facts.errors).toEqual([{ type: null, message: "upstream\nwent away" }]);
    }
  });

  test("a cut between \\r and \\n inside JSON spread over two data lines", async () => {
    const text = 'event: message_delta\r\ndata: {"type":"message_delta",\r\ndata: "delta":{"stop_reason":"end_turn"}}\r\n\r\n';
    const cut = text.indexOf(",\r\n") + 2;
    const facts = await meter([text.slice(0, cut), text.slice(cut)]);
    expect(facts.events).toEqual({ message_delta: 1 });
    expect(facts.stopReason).toBe("end_turn");
  });

  test.each([1, 4, 61])("reads lines that end with a lone \\r, from pieces of %i bytes", async (size) => {
    const facts = await meter(cutBytes(CR_ONLY, size));
    expect(content(facts)).toEqual(FULL_FACTS);
  });

  test("a cut inside a multi-byte character loses nothing", async () => {
    const text = textDelta(0, "Спасибо 😀 €");
    const bytes = encoder.encode(text);
    for (let cut = 1; cut < bytes.length; cut += 1) {
      const facts = await meter([bytes.slice(0, cut), bytes.slice(cut)]);
      expect(facts.raw).toBe(text);
      expect(facts.blocks).toEqual([{ index: 0, type: "unknown", chars: "Спасибо 😀 €".length, signature: false }]);
    }
  });

  test("counts a last event that has no blank line after it", async () => {
    const facts = await meter([MESSAGE_START, "event: message_stop\ndata: " + JSON.stringify({ type: "message_stop" })]);
    expect(facts.events).toEqual({ message_start: 1, message_stop: 1 });
  });

  test("accepts chunks that are already text", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(MESSAGE_START);
        controller.enqueue(MESSAGE_STOP);
        controller.close();
      },
    });
    const facts = await meterStream(stream, { clock: fixedClock, startedAt: 0 });
    expect(facts.events).toEqual({ message_start: 1, message_stop: 1 });
    expect(facts.raw).toBe(MESSAGE_START + MESSAGE_STOP);
  });
});

// ---- time -------------------------------------------------------------------------

describe("meterStream: timing marks", () => {
  test("marks the first byte, the first thinking, the first text and the end (message_stop)", async () => {
    const time = { now: 1000 };
    const stream = scriptedStream(time, [
      { at: 1100, text: MESSAGE_START },
      { at: 1400, text: blockStart(0, { type: "thinking", thinking: "", signature: "" }) },
      { at: 1900, text: thinkingDelta(0, THOUGHT) + blockStop(0) },
      { at: 4100, text: blockStart(1, { type: "text", text: "" }) + textDelta(1, "") },
      { at: 5100, text: textDelta(1, REPLY_PARTS[0]) },
      { at: 6000, text: textDelta(1, REPLY_PARTS[1]) },
      { at: 7000, text: messageDelta("end_turn", { output_tokens: 40 }) + MESSAGE_STOP },
      { at: 7100 },
    ]);
    const facts = await meterStream(stream, { clock: () => time.now, startedAt: 1000 });
    expect(facts.firstByteMs).toBe(100);
    expect(facts.firstThinkingMs).toBe(400);
    expect(facts.firstTextMs).toBe(4100);
    expect(facts.endMs).toBe(6000);
  });

  test("a reply without thinking has no thinking mark", async () => {
    const time = { now: 0 };
    const stream = scriptedStream(time, [
      { at: 50, text: MESSAGE_START + blockStart(0, { type: "text", text: "" }) },
      { at: 80, text: textDelta(0, "RU: Да") },
      { at: 90 },
    ]);
    const facts = await meterStream(stream, { clock: () => time.now, startedAt: 0 });
    expect(facts).toMatchObject({ firstByteMs: 50, firstThinkingMs: null, firstTextMs: 80, endMs: 90 });
  });

  test("a thinking block without a start event is marked at its first delta", async () => {
    const time = { now: 0 };
    const stream = scriptedStream(time, [{ at: 30, text: MESSAGE_START }, { at: 70, text: thinkingDelta(0, "x") }, { at: 90 }]);
    const facts = await meterStream(stream, { clock: () => time.now, startedAt: 0 });
    expect(facts.firstThinkingMs).toBe(70);
  });

  test("counts from the moment of the call when no start is given", async () => {
    const time = { now: 2000 };
    const stream = scriptedStream(time, [{ at: 2300, text: MESSAGE_START }, { at: 2500 }]);
    const facts = await meterStream(stream, { clock: () => time.now });
    expect(facts.firstByteMs).toBe(300);
    expect(facts.endMs).toBe(500);
  });
});

// ---- a stream that stays open -----------------------------------------------------

describe("meterStream: a stream that stays open after message_stop", () => {
  test("stops reading at message_stop: not aborted, and the body is cancelled", async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(FULL));
      },
      cancel() {
        cancelled = true;
      },
    });
    const facts = await meterStream(stream, { clock: fixedClock, startedAt: 0 });
    expect(content(facts)).toEqual(FULL_FACTS);
    expect(facts.raw).toBe(FULL);
    expect(cancelled).toBe(true);
  });
});

// ---- a stream that breaks ---------------------------------------------------------

describe("meterStream: a stream that breaks", () => {
  test("resolves with aborted: true and with what was seen", async () => {
    const seen = MESSAGE_START + blockStart(0, { type: "text", text: "" }) + textDelta(0, "RU: При");
    const facts = await meter([seen], { failAfter: true });
    expect(facts.aborted).toBe(true);
    expect(facts.events).toEqual({ message_start: 1, content_block_start: 1, content_block_delta: 1 });
    expect(facts.blocks).toEqual([{ index: 0, type: "text", chars: 7, signature: false }]);
    expect(facts.stopReason).toBeNull();
    expect(facts.raw).toBe(seen);
  });

  test("keeps the unfinished tail in the raw text without counting it as an event", async () => {
    const tail = 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"del';
    const facts = await meter([MESSAGE_START, tail], { failAfter: true });
    expect(facts.events).toEqual({ message_start: 1 });
    expect(facts.raw).toBe(MESSAGE_START + tail);
  });

  test("marks the time of the break", async () => {
    const time = { now: 0 };
    const stream = scriptedStream(time, [{ at: 200, text: MESSAGE_START }, { at: 120000, fail: true }]);
    const facts = await meterStream(stream, { clock: () => time.now, startedAt: 0 });
    expect(facts).toMatchObject({ aborted: true, firstByteMs: 200, firstTextMs: null, endMs: 120000 });
  });

  test("a stream that is cancelled from outside (the time limit) resolves too", async () => {
    const abort = new AbortController();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(MESSAGE_START));
        abort.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
      },
    });
    const pending = meterStream(stream, { clock: fixedClock, startedAt: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    const facts = await pending;
    expect(facts.aborted).toBe(true);
    expect(facts.events).toEqual({ message_start: 1 });
  });

  test("a stream that somebody else is already reading resolves with aborted: true", async () => {
    const stream = streamOf([FULL]);
    stream.getReader();
    const facts = await meterStream(stream, { clock: fixedClock, startedAt: 0 });
    expect(facts).toMatchObject({ aborted: true, events: {}, raw: "" });
  });

  test("works on one branch of a tee while the other branch is cancelled early", async () => {
    const [forClient, forMeter] = streamOf(cutBytes(FULL, 64)).tee();
    const pending = meterStream(forMeter, { clock: fixedClock, startedAt: 0 });
    const reader = forClient.getReader();
    await reader.read();
    await reader.cancel();
    const facts = await pending;
    expect(content(facts)).toEqual(FULL_FACTS);
  });
});
