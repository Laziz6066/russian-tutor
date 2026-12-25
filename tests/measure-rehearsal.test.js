import { describe, expect, test } from "vitest";
import { createRehearsalFetch, REHEARSAL_REPLY, REHEARSAL_SUMMARY } from "../scripts/measure/rehearsal.js";
import { meterStream } from "../scripts/measure/sse-meter.js";
import { parseTutorReply, streamChat } from "../site/js/tutor-client.js";

const URL_MESSAGES = "https://api.anthropic.com/v1/messages";
const MADE_UP_KEY = "test-key-not-real";

/** A request body the way the Worker builds it. */
function upstreamInit({ systemBlocks = 1, signal, patch = {} } = {}) {
  const system = [{ type: "text", text: "prompt", cache_control: { type: "ephemeral" } }, { type: "text", text: "summary please" }].slice(0, systemBlocks);
  return {
    method: "POST",
    headers: { "x-api-key": MADE_UP_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 600, stream: true, system, messages: [{ role: "user", content: "START" }], ...patch }),
    signal,
  };
}

const facts = (response) => meterStream(response.body, { clock: () => 0, startedAt: 0 });

/** The reply text the stream carries, joined from its text deltas. */
function replyOf(raw) {
  return raw
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)))
    .filter((event) => event.type === "content_block_delta" && event.delta.type === "text_delta")
    .map((event) => event.delta.text)
    .join("");
}

describe("the rehearsal stand-in for Anthropic", () => {
  test("answers with a stream in the documented shape: one thinking block, one text block, a stop reason and usage", async () => {
    const response = await createRehearsalFetch()(URL_MESSAGES, upstreamInit());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const seen = await facts(response);
    expect(seen.blocks.map((block) => block.type)).toEqual(["thinking", "text"]);
    expect(seen.blocks[0].signature).toBe(true);
    expect(seen.stopReason).toBe("end_turn");
    expect(seen.events.message_start).toBe(1);
    expect(seen.events.message_stop).toBe(1);
    expect(seen.usage.input_tokens).toBeGreaterThan(0);
    expect(seen.usage.output_tokens).toBeGreaterThan(0);
    expect(seen.aborted).toBe(false);
  });

  test("its final message_delta tells the thinking tokens, as the real stream does", async () => {
    const seen = await facts(await createRehearsalFetch()(URL_MESSAGES, upstreamInit()));
    expect(seen.usage.output_tokens_details.thinking_tokens).toBeGreaterThan(0);
    expect(seen.usage.output_tokens_details.thinking_tokens).toBeLessThan(seen.usage.output_tokens);
  });

  test("a request with thinking turned off gets no thinking block and 0 thinking tokens", async () => {
    const patch = { thinking: { type: "between_tools" }, output_config: { effort: "medium" } };
    const seen = await facts(await createRehearsalFetch()(URL_MESSAGES, upstreamInit({ patch })));
    expect(seen.blocks.map((block) => block.type)).toEqual(["text"]);
    expect(seen.usage.output_tokens_details).toEqual({ thinking_tokens: 0 });
    expect(seen.firstThinkingMs).toBeNull();
  });

  test("the text keeps the three-line format, and has a SUMMARY only when the system has two blocks", async () => {
    const stand = createRehearsalFetch();
    const plain = replyOf((await facts(await stand(URL_MESSAGES, upstreamInit()))).raw);
    const last = replyOf((await facts(await stand(URL_MESSAGES, upstreamInit({ systemBlocks: 2 })))).raw);
    expect(plain).toBe(REHEARSAL_REPLY);
    expect(parseTutorReply(plain)).toMatchObject({ summary: "" });
    expect(parseTutorReply(plain).uz).not.toBe("");
    expect(last).toBe(`${REHEARSAL_REPLY}\n${REHEARSAL_SUMMARY}`);
    expect(parseTutorReply(last).summary).not.toBe("");
  });

  test("the first call writes the cache, the calls after it read it", async () => {
    const stand = createRehearsalFetch();
    const first = (await facts(await stand(URL_MESSAGES, upstreamInit()))).usage;
    const second = (await facts(await stand(URL_MESSAGES, upstreamInit()))).usage;
    expect(first.cache_creation_input_tokens).toBeGreaterThan(0);
    expect(first.cache_read_input_tokens).toBe(0);
    expect(second.cache_creation_input_tokens).toBe(0);
    expect(second.cache_read_input_tokens).toBe(first.cache_creation_input_tokens);
  });

  test("never repeats what the request carried", async () => {
    const seen = await facts(await createRehearsalFetch()(URL_MESSAGES, upstreamInit()));
    expect(seen.raw).not.toContain(MADE_UP_KEY);
  });

  test("an address other than the Messages API is refused", async () => {
    await expect(createRehearsalFetch()("https://example.com/", upstreamInit())).rejects.toThrow(TypeError);
  });

  test("a signal that is already aborted rejects, and an abort breaks the stream", async () => {
    const early = new AbortController();
    early.abort();
    await expect(createRehearsalFetch()(URL_MESSAGES, upstreamInit({ signal: early.signal }))).rejects.toMatchObject({ name: "AbortError" });

    const late = new AbortController();
    const response = await createRehearsalFetch({ chunkDelay: () => new Promise(() => {}) })(URL_MESSAGES, upstreamInit({ signal: late.signal }));
    const reading = facts(response);
    late.abort();
    expect((await reading).aborted).toBe(true);
  });

  test("the app's client reads it as a reply", async () => {
    const stand = createRehearsalFetch();
    const fetchFn = (url, init) => stand(URL_MESSAGES, { ...upstreamInit(), signal: init.signal });
    const reply = await streamChat({ url: "https://w.invalid", code: "c", mode: "scene", levelId: 2, knownWords: [], messages: [], fetchFn });
    expect(reply).toBe(REHEARSAL_REPLY);
  });
});
