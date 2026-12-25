import { describe, expect, test } from "vitest";
import { meterStream } from "../scripts/measure/sse-meter.js";
import {
  FULL,
  FULL_FACTS,
  MESSAGE_START,
  MESSAGE_STOP,
  blockDelta,
  blockStart,
  content,
  messageDelta,
  meter,
  sse,
  textDelta,
} from "./measure-sse-fixtures.js";

// ---- what a stream holds ----------------------------------------------------------

describe("meterStream: the content of a stream", () => {
  test("counts the events by type", async () => {
    const facts = await meter([FULL]);
    expect(facts.events).toEqual(FULL_FACTS.events);
  });

  test("lists the blocks with their type, their length in characters and whether they are signed", async () => {
    const facts = await meter([FULL]);
    expect(facts.blocks).toEqual(FULL_FACTS.blocks);
  });

  test("merges the usage of message_start and message_delta; the later value wins", async () => {
    const facts = await meter([FULL]);
    expect(facts.usage).toEqual(FULL_FACTS.usage);
  });

  test("keeps usage fields it does not know", async () => {
    const facts = await meter([
      sse("message_start", { type: "message_start", message: { usage: { input_tokens: 5, service_tier: "standard" } } }),
      messageDelta("end_turn", { output_tokens: 9, cache_creation: { ephemeral_5m_input_tokens: 7 } }),
    ]);
    expect(facts.usage).toEqual({
      input_tokens: 5,
      service_tier: "standard",
      output_tokens: 9,
      cache_creation: { ephemeral_5m_input_tokens: 7 },
    });
  });

  test("merges nested usage objects one level deep, so the thinking tokens of the final message_delta are kept", async () => {
    const facts = await meter([
      sse("message_start", { type: "message_start", message: { usage: { input_tokens: 5, output_tokens: 1, output_tokens_details: { other: 5, thinking_tokens: 1 } } } }),
      messageDelta("end_turn", { output_tokens: 412, output_tokens_details: { thinking_tokens: 300 } }),
    ]);
    expect(facts.usage).toEqual({ input_tokens: 5, output_tokens: 412, output_tokens_details: { other: 5, thinking_tokens: 300 } });
  });

  test("a nested usage value that is not an object replaces the earlier one", async () => {
    const facts = await meter([
      sse("message_start", { type: "message_start", message: { usage: { output_tokens_details: { thinking_tokens: 1 }, cache_creation: 3 } } }),
      messageDelta("end_turn", { output_tokens_details: null, cache_creation: { ephemeral_5m_input_tokens: 7 } }),
    ]);
    expect(facts.usage).toEqual({ output_tokens_details: null, cache_creation: { ephemeral_5m_input_tokens: 7 } });
  });

  test("reads the stop reason, the model and the message id", async () => {
    const facts = await meter([FULL]);
    expect(facts.stopReason).toBe("end_turn");
    expect(facts.model).toBe("claude-sonnet-5-5");
    expect(facts.messageId).toBe("msg_test_1");
  });

  test("reports a reply that was cut by the token limit", async () => {
    const facts = await meter([MESSAGE_START, blockStart(0, { type: "text", text: "" }), textDelta(0, "RU: При"), messageDelta("max_tokens", { output_tokens: 600 }), MESSAGE_STOP]);
    expect(facts.stopReason).toBe("max_tokens");
    expect(facts.usage.output_tokens).toBe(600);
  });

  test("keeps the whole text of the stream", async () => {
    const facts = await meter([FULL]);
    expect(facts.raw).toBe(FULL);
  });

  test("has every field, also for an empty stream", async () => {
    const facts = await meter([]);
    expect(facts).toEqual({
      events: {},
      blocks: [],
      stopReason: null,
      usage: {},
      model: null,
      messageId: null,
      errors: [],
      aborted: false,
      raw: "",
      firstByteMs: null,
      firstThinkingMs: null,
      firstTextMs: null,
      endMs: 0,
    });
  });

  test("answers for a response without a body", async () => {
    const facts = await meterStream(null, { clock: () => 1500, startedAt: 1000 });
    expect(facts).toMatchObject({ events: {}, blocks: [], aborted: false, raw: "", firstByteMs: null, endMs: 500 });
  });

  test("counts a block that starts with text already in it", async () => {
    const facts = await meter([blockStart(0, { type: "text", text: "RU: " }), textDelta(0, "Да")]);
    expect(facts.blocks).toEqual([{ index: 0, type: "text", chars: 6, signature: false }]);
  });

  test("counts the characters of a tool input and of a hidden thinking block", async () => {
    const facts = await meter([
      blockStart(0, { type: "redacted_thinking", data: "abcdef" }),
      blockStart(1, { type: "tool_use", id: "tool_1", name: "x", input: {} }),
      blockDelta(1, { type: "input_json_delta", partial_json: '{"a":' }),
      blockDelta(1, { type: "input_json_delta", partial_json: "1}" }),
    ]);
    expect(facts.blocks).toEqual([
      { index: 0, type: "redacted_thinking", chars: 6, signature: false },
      { index: 1, type: "tool_use", chars: 7, signature: false },
    ]);
  });

  test("a thinking block whose text is left out still shows its signature", async () => {
    const facts = await meter([blockStart(0, { type: "thinking", thinking: "", signature: "" }), blockDelta(0, { type: "signature_delta", signature: "c2ln" })]);
    expect(facts.blocks).toEqual([{ index: 0, type: "thinking", chars: 0, signature: true }]);
  });
});

// ---- errors and things nobody has seen yet ----------------------------------------

describe("meterStream: errors and unknown things", () => {
  test("records an error event", async () => {
    const facts = await meter([MESSAGE_START, sse("error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } })]);
    expect(facts.errors).toEqual([{ type: "overloaded_error", message: "Overloaded" }]);
    expect(facts.events).toEqual({ message_start: 1, error: 1 });
    expect(facts.aborted).toBe(false);
  });

  test("records an error event that is not JSON", async () => {
    const facts = await meter(["event: error\ndata: upstream went away\n\n"]);
    expect(facts.errors).toEqual([{ type: null, message: "upstream went away" }]);
    expect(facts.events).toEqual({ error: 1 });
  });

  test("counts event types it does not know and goes on", async () => {
    const facts = await meter([
      MESSAGE_START,
      sse("something_new", { type: "something_new", payload: [1, 2, 3] }),
      blockStart(0, { type: "server_tool_use", id: "x" }),
      blockDelta(0, { type: "citations_delta", citation: { cited_text: "abc" } }),
      blockStart(1, { type: "text", text: "" }),
      textDelta(1, "RU: Да"),
      MESSAGE_STOP,
    ]);
    expect(facts.events.something_new).toBe(1);
    expect(facts.blocks).toEqual([
      { index: 0, type: "server_tool_use", chars: 0, signature: false },
      { index: 1, type: "text", chars: 6, signature: false },
    ]);
    expect(facts.aborted).toBe(false);
  });

  test("the type inside the data wins over the event name; data that is not JSON counts under the name", async () => {
    const facts = await meter(['event: a\ndata: {"type":"b"}\n\n', "event: c\ndata: not json\n\n", "data: plain\n\n", 'data: {"type":"ping"}\n\n']);
    expect(facts.events).toEqual({ b: 1, c: 1, message: 1, ping: 1 });
  });

  test("ignores comments and fields it does not know, and joins data lines", async () => {
    const facts = await meter([': keep-alive\nid: 7\nretry: 10\nevent: message_delta\ndata: {"type":"message_delta",\ndata: "delta":{"stop_reason":"end_turn"}}\n\n']);
    expect(facts.events).toEqual({ message_delta: 1 });
    expect(facts.stopReason).toBe("end_turn");
  });

  test("a delta for a block that never started is kept as an unknown block", async () => {
    const facts = await meter([textDelta(3, "ab")]);
    expect(facts.blocks).toEqual([{ index: 3, type: "unknown", chars: 2, signature: false }]);
  });

  test.each([
    ["null", "null"],
    ["a number", "5"],
    ["a string", '"text"'],
    ["a list", "[1,2]"],
    ["a type that is not a string", '{"type":5}'],
    ["message_start without a message", '{"type":"message_start"}'],
    ["message_start with a text for a message", '{"type":"message_start","message":"x"}'],
    ["a usage that is a list", '{"type":"message_delta","usage":[1],"delta":7}'],
    ["a block start without a block", '{"type":"content_block_start"}'],
    ["a delta that is null", '{"type":"content_block_delta","index":0,"delta":null}'],
    ["a delta with a number for a text", '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":5}}'],
    ["an error without details", '{"type":"error"}'],
    ["a key named __proto__", '{"type":"__proto__","__proto__":{"x":1}}'],
  ])("data of an unexpected shape is never fatal: %s", async (_name, data) => {
    const facts = await meter([`data: ${data}\n\n`, MESSAGE_START]);
    expect(facts.aborted).toBe(false);
    expect(facts.model).toBe("claude-sonnet-5-5");
    expect(Object.values(facts.events).reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(() => JSON.stringify(facts)).not.toThrow();
  });

  test("an answer that is not a stream at all gives no events and keeps the text", async () => {
    const body = '{"error":"code"}';
    const facts = await meter([body]);
    expect(facts.events).toEqual({});
    expect(facts.raw).toBe(body);
  });
});
