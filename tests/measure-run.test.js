import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { MAX_ATTEMPTS, TIME_LIMIT_MS, runAttempt, runConversation } from "../scripts/measure/run.js";
import { LEARNER_LINES, QUESTIONS, START, buildScenario, loadCourse } from "../scripts/measure/scenario.js";
import { VARIANTS } from "../scripts/measure/variants.js";
import { TUTOR_ERRORS_UZ } from "../site/js/tutor-client.js";
import { MADE_UP_CODE, fakeTarget, hangingBody, neverAnswers, replyResponse, statusResponse, threeLines } from "./measure-fakes.js";
import { MESSAGE_START, MESSAGE_STOP, blockDelta, blockStart, blockStop, messageDelta, sse, streamOf } from "./measure-sse-fixtures.js";

const [AS_IS] = VARIANTS;
let scenario;

beforeAll(async () => {
  const levels = await loadCourse({ siteDir: resolve(import.meta.dirname, "..", "site"), readText: (path) => readFileSync(path, "utf8") });
  scenario = buildScenario(levels, 2);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A clock that moves 100 ms each time it is read. */
const tickingClock = () => {
  let now = 0;
  return () => (now += 100);
};

/** Every turn answers in the three-line format; the last scene turn with a summary. */
const goodAnswer = ({ body }) => replyResponse(threeLines(`ответ ${body.messages.length}`, { summary: body.messages.length === 15 }));
const run = (answer, extra = {}) => {
  const fake = fakeTarget(answer);
  return { fake, done: runConversation({ scenario, target: fake.target, variant: AS_IS, clock: tickingClock(), ...extra }) };
};

describe("the conversation", () => {
  test("eleven turns, each with one reply, and the bodies the app would send", async () => {
    const { fake, done } = run(goodAnswer);
    const { attempts, complete } = await done;
    expect(complete).toBe(true);
    expect(attempts.map((record) => [record.index, record.kind, record.attempt])).toEqual(scenario.turns.map((turn) => [turn.index, turn.kind, 1]));
    const bodies = fake.bodies;
    expect(bodies).toHaveLength(11);
    expect(bodies.every((body) => body.code === MADE_UP_CODE)).toBe(true);
    expect(bodies.every((body) => body.knownWords.length === 68)).toBe(true);
    expect(bodies[0].knownWords).toEqual([...scenario.knownWords]);
    expect(bodies[0]).toMatchObject({ mode: "scene", levelId: 2, messages: [{ role: "user", content: START }] });
    expect(bodies[8].messages).toHaveLength(15);
    expect(bodies[8].messages[0]).toEqual({ role: "user", content: LEARNER_LINES[0] });
    expect(bodies[8].messages.at(-1)).toEqual({ role: "user", content: LEARNER_LINES[7] });
    expect(bodies[9]).toMatchObject({ mode: "ask", levelId: 2, messages: [{ role: "user", content: QUESTIONS[0] }] });
    expect(bodies[10].messages.map((message) => message.content)).toEqual([QUESTIONS[0], threeLines("ответ 1"), QUESTIONS[1]]);
  });

  test("the history carries the replies the client read", async () => {
    const { fake, done } = run(goodAnswer);
    await done;
    expect(fake.bodies[2].messages).toEqual([
      { role: "user", content: START },
      { role: "assistant", content: threeLines("ответ 1") },
      { role: "user", content: LEARNER_LINES[0] },
      { role: "assistant", content: threeLines("ответ 3") },
      { role: "user", content: LEARNER_LINES[1] },
    ]);
  });

  test("each attempt is handed over as soon as it is done", async () => {
    const seen = [];
    const { done } = run(goodAnswer, { onAttempt: (record) => seen.push(record.index) });
    const { attempts } = await done;
    expect(seen).toEqual(attempts.map((record) => record.index));
  });
});

describe("the attempts rule", () => {
  test("a turn that fails twice and then works leaves three records", async () => {
    const { done } = run((call) => (call.n <= 2 ? statusResponse(502, "upstream") : goodAnswer(call)));
    const { attempts, complete } = await done;
    expect(complete).toBe(true);
    expect(attempts.slice(0, 3).map((record) => [record.index, record.attempt, record.client.ok])).toEqual([
      [1, 1, false],
      [1, 2, false],
      [1, 3, true],
    ]);
    expect(attempts).toHaveLength(13);
  });

  test("three failures stop the scene, and the two questions still run", async () => {
    const { fake, done } = run((call) => (call.body.mode === "scene" && call.body.messages.length === 7 ? statusResponse(502, "upstream") : goodAnswer(call)));
    const { attempts, complete } = await done;
    expect(complete).toBe(false);
    expect(attempts.map((record) => `${record.index}.${record.attempt}`)).toEqual(["1.1", "2.1", "3.1", "4.1", "4.2", "4.3", "10.1", "11.1"]);
    expect(fake.bodies).toHaveLength(8);
  });

  test("a question without a reply leaves no trace in the history of the next one", async () => {
    const { fake, done } = run((call) => (call.body.mode === "ask" && call.body.messages[0].content === QUESTIONS[0] && call.body.messages.length === 1 ? statusResponse(502, "upstream") : goodAnswer(call)));
    const { complete } = await done;
    expect(complete).toBe(false);
    expect(fake.bodies.at(-1).messages).toEqual([{ role: "user", content: QUESTIONS[1] }]);
  });

  test.each([
    [401, "code"],
    [403, "origin"],
    [400, "bad_request"],
    [429, "limit"],
  ])("HTTP %s (%s) stops the whole run at once", async (status, code) => {
    const { fake, done } = run(() => statusResponse(status, code));
    const { attempts, complete } = await done;
    expect(complete).toBe(false);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].client).toEqual({ ok: false, text: null, errorCode: code, errorTextUz: TUTOR_ERRORS_UZ[code] });
    expect(fake.bodies).toHaveLength(1);
  });

  test("a stream error and a network error are tried again", async () => {
    const answers = [
      () => new Response(sse("error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 200 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ];
    const { done } = run((call) => (call.n <= answers.length ? answers[call.n - 1]() : goodAnswer(call)));
    const { attempts } = await done;
    expect(attempts.slice(0, 3).map((record) => record.client.errorCode)).toEqual(["stream", "network", null]);
    expect(attempts[0].stream.errors).toEqual([{ type: "overloaded_error", message: "Overloaded" }]);
  });

  test("the number of attempts is three", () => {
    expect(MAX_ATTEMPTS).toBe(3);
    expect(TIME_LIMIT_MS).toBe(120_000);
  });
});

describe("the time limit", () => {
  /** Runs the conversation while fake time moves on in steps of the limit. */
  async function runWithFakeTime(answer) {
    vi.useFakeTimers();
    const { fake, done } = run(answer);
    let finished = false;
    done.catch(() => {}).finally(() => (finished = true));
    while (!finished) await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
    return { fake, result: await done };
  }

  test("an answer that never comes is aborted after 120 s, recorded as timeout and tried again", async () => {
    const { result } = await runWithFakeTime((call) => (call.n <= 3 ? neverAnswers(call.init.signal) : goodAnswer(call)));
    const first = result.attempts.slice(0, 3);
    expect(first.map((record) => [record.index, record.attempt, record.client.errorCode])).toEqual([
      [1, 1, "timeout"],
      [1, 2, "timeout"],
      [1, 3, "timeout"],
    ]);
    expect(first[0].client).toEqual({ ok: false, text: null, errorCode: "timeout", errorTextUz: null });
    expect(result.attempts.map((record) => record.index)).toEqual([1, 1, 1, 10, 11]);
  });

  test("a call that ignores the abort is given up 5 s after the limit, recorded as timeout, and the next attempt runs", async () => {
    vi.useFakeTimers();
    const { fake, done } = run((call) => (call.n === 1 ? new Promise(() => {}) : goodAnswer(call)));
    let finished = false;
    done.finally(() => (finished = true));
    await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS + 4_999);
    expect(fake.bodies).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.bodies.length).toBeGreaterThan(1);
    while (!finished) await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
    const { attempts } = await done;
    expect(attempts.slice(0, 2).map((record) => [record.index, record.attempt, record.client.errorCode])).toEqual([
      [1, 1, "timeout"],
      [1, 2, null],
    ]);
  });

  test("a stream that stops in the middle is aborted too, and the meter says so", async () => {
    const { result } = await runWithFakeTime((call) => (call.n === 1 ? hangingBody(call.init.signal, sse("ping", { type: "ping" })) : goodAnswer(call)));
    const [first, second] = result.attempts;
    expect(first.client.errorCode).toBe("timeout");
    expect(first.stream).toMatchObject({ aborted: true, events: { ping: 1 } });
    expect(second.client.ok).toBe(true);
  });
});

describe("one attempt", () => {
  const turn = () => scenario.turns[0];
  const attemptWith = (answer, { clock = tickingClock(), legFacts } = {}) => {
    const { target } = fakeTarget(answer, { legFacts });
    return runAttempt({ turn: turn(), attempt: 1, messages: [{ role: "user", content: START }], knownWords: scenario.knownWords, target, variant: AS_IS, clock });
  };

  test("records what was sent, the HTTP answer, the stream, the client's reply, the parsed lines and the format", async () => {
    const record = await attemptWith(() => replyResponse(threeLines("Привет!")));
    expect(record.sent).toEqual({ mode: "scene", levelId: 2, knownWords: 68, messages: 1, lastUserText: START });
    expect(record.http).toEqual({ status: 200, headers: { "cf-ray": "fake-ray", "content-type": "text/event-stream" } });
    expect(record.client).toEqual({ ok: true, text: threeLines("Привет!"), errorCode: null, errorTextUz: null });
    expect(record.parsed).toEqual({ ru: "Привет!", uz: "Salom!", fix: "-", summary: "" });
    expect(record.format).toEqual({ ok: true, problems: [] });
    expect(record.stream).toMatchObject({ stopReason: "end_turn", aborted: false, usage: { cache_creation_input_tokens: 1401, output_tokens: 120 } });
    expect(record.stream.blocks.map((block) => block.type)).toEqual(["thinking", "text"]);
    expect(record.stream.raw).toContain("RU: ");
    expect(Object.keys(record)).toEqual(["index", "kind", "attempt", "sent", "http", "upstream", "timing", "stream", "thinkingTokens", "client", "parsed", "format", "workerLog"]);
    expect(record.thinkingTokens).toBeNull();
  });

  test("the timing marks come from the injected clock", async () => {
    const record = await attemptWith(() => replyResponse(threeLines()));
    const { firstByteMs, firstThinkingMs, firstTextMs, totalMs } = record.timing;
    for (const mark of [firstByteMs, firstThinkingMs, firstTextMs, totalMs]) expect(mark % 100).toBe(0);
    expect(firstByteMs).toBeGreaterThan(0);
    expect(firstTextMs).toBeGreaterThanOrEqual(firstThinkingMs);
    expect(totalMs).toBeGreaterThan(0);
  });

  test("a failed attempt has no stream, no parsed lines and no format, and keeps the target's facts", async () => {
    const legFacts = () => ({ upstream: { url: "u", status: 529, error: { type: "overloaded_error", message: "Overloaded" } }, workerLog: ["upstream status 529"] });
    const record = await attemptWith(() => statusResponse(502, "upstream"), { legFacts });
    expect(record).toMatchObject({ http: { status: 502 }, stream: null, parsed: null, format: null, workerLog: ["upstream status 529"] });
    expect(record.upstream.error.type).toBe("overloaded_error");
    expect(record.timing).toEqual({ firstByteMs: null, firstThinkingMs: null, firstTextMs: null, totalMs: expect.any(Number) });
  });

  test("a reply cut by the limit is still a reply, and the format check sees what is missing", async () => {
    const record = await attemptWith(() => replyResponse("RU: Привет", { stopReason: "max_tokens" }));
    expect(record.client.ok).toBe(true);
    expect(record.stream.stopReason).toBe("max_tokens");
    expect(record.format).toEqual({ ok: false, problems: ["no_uz", "no_fix"] });
  });

  test("the thinking tokens of the final message_delta are recorded, 0 included", async () => {
    const withTokens = (thinkingTokens) => () => replyResponse(threeLines(), { usage: { output_tokens_details: { thinking_tokens: thinkingTokens } } });
    expect((await attemptWith(withTokens(316))).thinkingTokens).toBe(316);
    expect((await attemptWith(withTokens(0))).thinkingTokens).toBe(0);
    expect((await attemptWith(withTokens("many"))).thinkingTokens).toBeNull();
  });

  test("a stream that ends properly without any text is a stream failure of the client and an empty reply", async () => {
    const thoughtOnly = [
      MESSAGE_START,
      blockStart(0, { type: "thinking", thinking: "" }),
      blockDelta(0, { type: "thinking_delta", thinking: "хм" }),
      blockStop(0),
      messageDelta("max_tokens", { output_tokens: 600 }),
      MESSAGE_STOP,
    ].join("");
    const record = await attemptWith(() => new Response(streamOf([thoughtOnly]), { status: 200, headers: { "content-type": "text/event-stream" } }));
    expect(record.client.errorCode).toBe("stream");
    expect(record.format).toEqual({ ok: false, problems: ["empty"] });
    expect(record.stream.stopReason).toBe("max_tokens");
  });

  test("a stream that broke or held an error event is not called empty", async () => {
    const broken = await attemptWith(() => new Response(streamOf([MESSAGE_START], { failAfter: true }), { status: 200 }));
    expect([broken.client.errorCode, broken.format]).toEqual(["stream", null]);
    const errorEvent = await attemptWith(() => new Response(streamOf([MESSAGE_START, sse("error", { type: "error", error: { type: "overloaded_error" } }), MESSAGE_STOP]), { status: 200 }));
    expect([errorEvent.client.errorCode, errorEvent.format]).toEqual(["stream", null]);
  });

  test("a block by Cloudflare that the target saw is recorded", async () => {
    const legFacts = () => ({ upstream: null, workerLog: null, cloudflareBlock: true });
    const record = await attemptWith(() => new Response("error code: 1010", { status: 403, headers: { "content-type": "text/plain" } }), { legFacts });
    expect(record.cloudflareBlock).toBe(true);
    expect((await attemptWith(() => replyResponse(threeLines()))).cloudflareBlock).toBeUndefined();
  });

  test("a question has no parsed lines and is checked as a question", async () => {
    const { target } = fakeTarget(() => replyResponse("**Spasibo** — rahmat."));
    const ask = scenario.turns[9];
    const record = await runAttempt({ turn: ask, attempt: 2, messages: [{ role: "user", content: ask.text }], knownWords: scenario.knownWords, target, variant: AS_IS, clock: tickingClock() });
    expect(record).toMatchObject({ index: 10, kind: "ask", attempt: 2, parsed: null, format: { ok: false, problems: ["markdown"] } });
  });
});
