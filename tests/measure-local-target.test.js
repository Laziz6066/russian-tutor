import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import worker from "../worker/src/index.js";
import { ANTHROPIC_MESSAGES_URL, LOCAL_ORIGIN, createLocalTarget, localEnv, memoryQuota } from "../scripts/measure/local-target.js";
import { VARIANTS } from "../scripts/measure/variants.js";
import { streamChat } from "../site/js/tutor-client.js";
import { fakeQuotaNamespace } from "./quota-helpers.js";
import { FULL, REPLY, streamOf } from "./measure-sse-fixtures.js";

const API_KEY = "test-key-not-real";
const CODE = "test-code-not-real";
const [AS_IS, , , NO_THINKING] = VARIANTS;
const CHAT = Object.freeze({ mode: "scene", levelId: 2, knownWords: ["привет", "спасибо"], messages: [{ role: "user", content: "START" }] });

const sseAnswer = () => new Response(streamOf([FULL]), { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test_1" } });

/** A real fetch stand-in that records what it was given. */
function recordingFetch(answer = sseAnswer) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url, init });
    return answer(url, init);
  });
  return { fn, calls };
}

const target = (realFetch, extra = {}) => createLocalTarget({ worker, realFetch, apiKey: API_KEY, accessCode: CODE, dailyLimit: "150", ...extra });

/** Stands in for the global fetch in every test: a replacement that failed would throw here instead of reaching the network. */
const NETWORK_GUARD = () => {
  throw new Error("network in a test");
};

/** One chat through the app's client, the way run.js sends it. */
async function chatThrough(local, variant, { signal, code = local.code } = {}) {
  const leg = local.begin(variant);
  const outcome = await streamChat({ url: local.url, code, ...CHAT, signal, fetchFn: leg.fetchFn }).then(
    (text) => ({ ok: true, text }),
    (error) => ({ ok: false, error }),
  );
  return { outcome, facts: await leg.end() };
}

beforeEach(() => {
  vi.stubGlobal("fetch", NETWORK_GUARD);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("local target: the request the Worker sends", () => {
  test("as-is: the upstream gets byte for byte the body and the same three headers as the Worker sends without the tool", async () => {
    const direct = recordingFetch();
    vi.stubGlobal("fetch", direct.fn);
    const env = { ANTHROPIC_API_KEY: API_KEY, ACCESS_CODE: CODE, ALLOWED_ORIGINS: LOCAL_ORIGIN, DAILY_LIMIT: "150", QUOTA: fakeQuotaNamespace() };
    const request = new Request("https://worker.example/chat", {
      method: "POST",
      headers: { origin: LOCAL_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ code: CODE, ...CHAT }),
    });
    expect((await worker.fetch(request, env, {})).status).toBe(200);
    vi.stubGlobal("fetch", NETWORK_GUARD);

    const measured = recordingFetch();
    const { outcome } = await chatThrough(target(measured.fn), AS_IS);
    expect(outcome).toEqual({ ok: true, text: REPLY });
    expect(measured.calls).toHaveLength(1);
    expect(measured.calls[0].url).toBe(direct.calls[0].url);
    expect(measured.calls[0].init.body).toBe(direct.calls[0].init.body);
    expect(measured.calls[0].init.headers).toEqual(direct.calls[0].init.headers);
    expect(Object.keys(measured.calls[0].init.headers).sort()).toEqual(["anthropic-version", "content-type", "x-api-key"]);
    expect(measured.calls[0].init.redirect).toBe("manual");
  });

  test("a variant's body patch is merged into the top level of the body, and the rest stays", async () => {
    const plain = recordingFetch();
    await chatThrough(target(plain.fn), AS_IS);
    const patched = recordingFetch();
    const { facts } = await chatThrough(target(patched.fn), NO_THINKING);
    const before = JSON.parse(plain.calls[0].init.body);
    expect(JSON.parse(patched.calls[0].init.body)).toEqual({ ...before, thinking: { type: "between_tools" }, output_config: { effort: "medium" } });
    expect(facts.upstream.sent).toEqual({
      model: "claude-sonnet-5-5",
      max_tokens: 600,
      anthropicVersion: "2023-06-01",
      bodyKeys: [...Object.keys(before), "thinking", "output_config"],
      patched: ["thinking", "output_config"],
    });
  });

  test("a header patch may change anthropic-version only; the key header cannot be touched", async () => {
    const versioned = recordingFetch();
    const variant = { name: "v", label: "версия", body: {}, headers: { "anthropic-version": "2099-01-01" } };
    const { facts } = await chatThrough(target(versioned.fn), variant);
    expect(versioned.calls[0].init.headers).toEqual({ "x-api-key": API_KEY, "anthropic-version": "2099-01-01", "content-type": "application/json" });
    expect(facts.upstream.sent.patched).toEqual(["anthropic-version"]);
    const local = target(recordingFetch().fn);
    expect(() => local.begin({ name: "bad", label: "плохой", body: {}, headers: { "x-api-key": "other" } })).toThrow(/x-api-key/);
    expect(() => local.begin({ name: "bad", label: "плохой", body: {}, headers: { "X-Api-Key": "other" } })).toThrow();
  });
});

describe("local target: the replaced fetch", () => {
  /** A Worker stand-in that sends its one upstream request to `address`. */
  const workerCalling = (address) => ({
    fetch: async () => {
      try {
        await fetch(address, { method: "POST", body: "{}" });
        return new Response("sent", { status: 200 });
      } catch (error) {
        return new Response(error.name, { status: 502 });
      }
    },
  });

  test.each(["https://example.com/", "https://api.anthropic.com/v1/messages?beta=1", "http://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/complete"])(
    "refuses %s and never calls the real fetch for it",
    async (address) => {
      const real = recordingFetch();
      const local = target(real.fn, { worker: workerCalling(address) });
      const leg = local.begin(AS_IS);
      const answer = await leg.fetchFn(`${local.url}/chat`, { method: "POST", body: "{}" });
      expect(answer.status).toBe(502);
      expect(real.fn).not.toHaveBeenCalled();
      expect((await leg.end()).upstream).toMatchObject({ url: address, status: null, error: null, failure: { type: "refused" } });
    },
  );

  test("globalThis.fetch and console.error are restored after the call, and also after an exception", async () => {
    const savedFetch = globalThis.fetch;
    const savedError = console.error;
    await chatThrough(target(recordingFetch().fn), AS_IS);
    expect(globalThis.fetch).toBe(savedFetch);
    expect(console.error).toBe(savedError);

    const broken = { fetch: async () => { throw new Error("worker broke"); } };
    const leg = target(recordingFetch().fn, { worker: broken }).begin(AS_IS);
    await expect(leg.fetchFn("https://x.invalid/chat", { method: "POST", body: "{}" })).rejects.toThrow("worker broke");
    expect(globalThis.fetch).toBe(savedFetch);
    expect(console.error).toBe(savedError);
  });

  test("a redirect is not followed: the real fetch is asked not to, and a 3xx is an upstream answer like any other", async () => {
    const moved = recordingFetch(() => new Response(null, { status: 307, headers: { location: "https://elsewhere.invalid/v1/messages" } }));
    const { outcome, facts } = await chatThrough(target(moved.fn), AS_IS);
    expect(moved.calls).toHaveLength(1);
    expect(moved.calls[0].init.redirect).toBe("manual");
    expect(outcome.error.code).toBe("upstream");
    expect(facts.upstream).toMatchObject({ status: 307, failure: null });
  });

  test("an attempt that ends while the Worker is still waiting puts the globals back, and its fetch then refuses", async () => {
    const savedFetch = globalThis.fetch;
    const savedError = console.error;
    let lateFetch = null;
    const waiting = { fetch: () => ((lateFetch = globalThis.fetch), new Promise(() => {})) };
    const real = recordingFetch();
    const local = target(real.fn, { worker: waiting });
    const first = local.begin(AS_IS);
    void first.fetchFn("https://x.invalid/chat", { method: "POST", body: "{}" });
    expect(globalThis.fetch).not.toBe(savedFetch);
    await first.end();
    expect(globalThis.fetch).toBe(savedFetch);
    expect(console.error).toBe(savedError);
    await expect(lateFetch(ANTHROPIC_MESSAGES_URL, { method: "POST", body: "{}" })).rejects.toThrow(TypeError);
    expect(real.fn).not.toHaveBeenCalled();

    const second = local.begin(AS_IS);
    void second.fetchFn("https://x.invalid/chat", { method: "POST", body: "{}" });
    await second.end();
    expect(globalThis.fetch).toBe(savedFetch);
    expect(console.error).toBe(savedError);
  });

  test("a late end of an earlier call does not undo the replacement of a later one", async () => {
    const savedFetch = globalThis.fetch;
    let release = null;
    const slow = { fetch: () => new Promise((resolve) => (release = () => resolve(new Response("late")))) };
    const first = target(recordingFetch().fn, { worker: slow }).begin(AS_IS);
    const firstCall = first.fetchFn("https://x.invalid/chat", { method: "POST", body: "{}" });
    await first.end();
    let seenDuringSecond = null;
    const second = target(recordingFetch().fn, {
      worker: {
        fetch: async () => {
          release();
          await firstCall;
          seenDuringSecond = globalThis.fetch;
          return new Response("ok");
        },
      },
    }).begin(AS_IS);
    await second.fetchFn("https://x.invalid/chat", { method: "POST", body: "{}" });
    expect(seenDuringSecond).not.toBe(savedFetch);
    expect(globalThis.fetch).toBe(savedFetch);
  });

  test("the abort signal of the client reaches the upstream call", async () => {
    const real = recordingFetch();
    const controller = new AbortController();
    await chatThrough(target(real.fn), AS_IS, { signal: controller.signal });
    const upstreamSignal = real.calls[0].init.signal;
    expect(upstreamSignal).toBe(controller.signal);
    controller.abort();
    expect(upstreamSignal.aborted).toBe(true);
  });
});

describe("local target: what is recorded", () => {
  const refusal = () =>
    new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), {
      status: 401,
      headers: { "content-type": "application/json", "request-id": "req_test_2", "anthropic-ratelimit-requests-remaining": "49", "set-cookie": "made-up=1" },
    });

  test("upstream info: the status, the allowed answer headers, the error type and message, and never the key", async () => {
    const { outcome, facts } = await chatThrough(target(recordingFetch(refusal).fn), AS_IS);
    expect(outcome.ok).toBe(false);
    expect(outcome.error.code).toBe("upstream");
    expect(facts.upstream).toMatchObject({
      url: ANTHROPIC_MESSAGES_URL,
      status: 401,
      headers: { "request-id": "req_test_2", "retry-after": null, "cf-ray": null, "anthropic-ratelimit-requests-remaining": "49" },
      error: { type: "authentication_error", message: "invalid x-api-key" },
    });
    expect(Object.keys(facts.upstream.headers)).not.toContain("set-cookie");
    expect(JSON.stringify(facts)).not.toContain(API_KEY);
  });

  test("a 2xx answer has no error, and a fetch that fails is recorded without a status", async () => {
    expect((await chatThrough(target(recordingFetch().fn), AS_IS)).facts.upstream).toMatchObject({ status: 200, error: null });
    const failing = async () => {
      throw new TypeError("fetch failed");
    };
    const { facts } = await chatThrough(target(failing), AS_IS);
    expect(facts.upstream).toMatchObject({ status: null, error: null, failure: { type: "fetch_failed", message: "fetch failed" } });
    expect(facts.workerLog).toEqual(["upstream fetch failed: TypeError"]);
  });

  test("a key with a letter that no header can carry does not break the record of the request", async () => {
    const real = recordingFetch(() => {
      throw new TypeError("invalid header value");
    });
    const { facts } = await chatThrough(target(real.fn, { apiKey: "ключ-not-real" }), AS_IS);
    expect(facts.upstream.sent).toMatchObject({ model: "claude-sonnet-5-5", anthropicVersion: "2023-06-01" });
    expect(facts.upstream.failure).toMatchObject({ type: "fetch_failed" });
  });

  test("the Worker's console.error lines are collected and not printed", async () => {
    const printed = vi.spyOn(console, "error").mockImplementation(() => {});
    const { facts } = await chatThrough(target(recordingFetch(refusal).fn), AS_IS);
    expect(facts.workerLog).toEqual(["upstream status 401 authentication_error request-id=req_test_2 colo=-: invalid x-api-key"]);
    expect(printed).not.toHaveBeenCalled();
  });

  test("a call that never reached the upstream has no upstream info", async () => {
    const real = recordingFetch();
    const { outcome, facts } = await chatThrough(target(real.fn), AS_IS, { code: "wrong-code-not-real" });
    expect(outcome.error.code).toBe("code");
    expect(facts).toEqual({ upstream: null, workerLog: [] });
    expect(real.fn).not.toHaveBeenCalled();
  });
});

describe("local target: the env of the in-process Worker", () => {
  test("holds the key, the run's code, the measurement origin, the daily limit given and the real counter, nothing else", () => {
    const env = localEnv({ apiKey: API_KEY, accessCode: CODE, dailyLimit: "77" });
    expect(Object.keys(env).sort()).toEqual(["ACCESS_CODE", "ALLOWED_ORIGINS", "ANTHROPIC_API_KEY", "DAILY_LIMIT", "QUOTA"]);
    expect(env).toMatchObject({ ANTHROPIC_API_KEY: API_KEY, ACCESS_CODE: CODE, ALLOWED_ORIGINS: "https://measure.invalid", DAILY_LIMIT: "77" });
  });

  test("the daily counter is the real QuotaCounter over memory", async () => {
    const quota = memoryQuota();
    const take = () =>
      quota
        .get(quota.idFromName("daily"))
        .fetch("https://quota.internal/take", { method: "POST", body: JSON.stringify({ day: "2026-12-25", limit: 1 }) })
        .then((answer) => answer.json());
    expect(await take()).toEqual({ allowed: true });
    expect(await take()).toEqual({ allowed: false });
  });

  test("the target gives the client its address and code, and the key is not one of its fields", () => {
    const local = target(recordingFetch().fn);
    expect(local.mode).toBe("local");
    expect(local.code).toBe(CODE);
    expect(new URL(local.url).protocol).toBe("https:");
    expect(Object.values(local)).not.toContain(API_KEY);
  });
});
