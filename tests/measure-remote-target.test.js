import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import worker from "../worker/src/index.js";
import { FOREIGN_ORIGIN, checkWorkerAddress, createRemoteTarget, runProbes, siteOriginOf } from "../scripts/measure/remote-target.js";
import * as texts from "../scripts/measure/texts.js";
import { DEPLOYED_VARIANT } from "../scripts/measure/variants.js";
import { streamChat } from "../site/js/tutor-client.js";
import { fakeQuotaNamespace } from "./quota-helpers.js";
import { FULL, REPLY, streamOf } from "./measure-sse-fixtures.js";

const ORIGIN = "https://russian-tutor.example.workers.dev";
const SITE = "https://learner.example.github.io";
const CODE = "test-code-not-real";
const WRONG = "wrong-code-not-real";

/** The real Worker module standing in for the deployed one; every request it gets is recorded. */
function deployedWorker({ allowed = SITE } = {}) {
  const env = { ANTHROPIC_API_KEY: "test-key-not-real", ACCESS_CODE: CODE, ALLOWED_ORIGINS: allowed, DAILY_LIMIT: "150", QUOTA: fakeQuotaNamespace() };
  const seen = [];
  const fetchFn = vi.fn(async (url, init = {}) => {
    const request = new Request(url, init);
    seen.push({ url, method: request.method, headers: Object.fromEntries(request.headers), body: init.body ?? null, signal: init.signal });
    return worker.fetch(request, env, {});
  });
  return { fetchFn, seen };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("checkWorkerAddress", () => {
  test.each([
    [ORIGIN, ORIGIN],
    [`${ORIGIN}/`, ORIGIN],
    ["https://Russian-Tutor.Example.Workers.Dev", ORIGIN],
    ["https://a.b.c.workers.dev", "https://a.b.c.workers.dev"],
  ])("%s is accepted as %s", (text, origin) => {
    expect(checkWorkerAddress(text)).toEqual({ origin, problem: null });
  });

  test.each([
    ["not a url", texts.ADDRESS_NOT_URL],
    ["", texts.ADDRESS_NOT_URL],
    ["http://russian-tutor.example.workers.dev", texts.ADDRESS_NOT_HTTPS],
    ["https://example.com", texts.ADDRESS_NOT_WORKERS_DEV],
    ["https://workers.dev", texts.ADDRESS_NOT_WORKERS_DEV],
    ["https://evil-workers.dev", texts.ADDRESS_NOT_WORKERS_DEV],
    ["https://x.workers.dev.example.com", texts.ADDRESS_NOT_WORKERS_DEV],
    ["https://user:pass@russian-tutor.example.workers.dev", texts.ADDRESS_HAS_CREDENTIALS],
    ["https://user@russian-tutor.example.workers.dev", texts.ADDRESS_HAS_CREDENTIALS],
    [`${ORIGIN}/chat`, texts.ADDRESS_HAS_EXTRA],
    [`${ORIGIN}?code=1`, texts.ADDRESS_HAS_EXTRA],
    [`${ORIGIN}?`, texts.ADDRESS_HAS_EXTRA],
    [`${ORIGIN}#top`, texts.ADDRESS_HAS_EXTRA],
    [`${ORIGIN}:8443`, texts.ADDRESS_HAS_EXTRA],
  ])("%s is refused", (text, problem) => {
    expect(checkWorkerAddress(text)).toEqual({ origin: null, problem });
  });

  test("a value that is not a text is refused", () => {
    expect(checkWorkerAddress(undefined)).toEqual({ origin: null, problem: texts.ADDRESS_NOT_URL });
  });
});

describe("siteOriginOf", () => {
  test("is the first entry of ALLOWED_ORIGINS, as an origin", () => {
    expect(siteOriginOf('[vars]\nALLOWED_ORIGINS = "https://Learner.Example.github.io/, http://localhost:8080"\n')).toBe(SITE);
  });

  test("the real wrangler.toml names an https origin", () => {
    const toml = readFileSync(resolve(import.meta.dirname, "..", "worker", "wrangler.toml"), "utf8");
    const origin = siteOriginOf(toml);
    expect(new URL(origin).origin).toBe(origin);
    expect(origin.startsWith("https://")).toBe(true);
  });

  test("a file without the list fails loudly", () => {
    expect(() => siteOriginOf('name = "x"\n')).toThrow(/ALLOWED_ORIGINS/);
    expect(() => siteOriginOf('ALLOWED_ORIGINS = "not a url"\n')).toThrow(/ALLOWED_ORIGINS/);
  });
});

describe("runProbes", () => {
  const probe = (fetchFn) => runProbes({ origin: ORIGIN, siteOrigin: SITE, fetchFn, wrongCode: WRONG });

  test("a working Worker passes all four, and they cost no quota", async () => {
    const deployed = deployedWorker();
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    expect(await probe(deployed.fetchFn)).toEqual([
      { name: "health", ok: true, status: 200 },
      { name: "preflight-site", ok: true, status: 204 },
      { name: "preflight-foreign", ok: true, status: 403 },
      { name: "wrong-code", ok: true, status: 401 },
    ]);
    expect(upstream).not.toHaveBeenCalled();
  });

  test("the endpoints, the methods and the origin header of each probe", async () => {
    const deployed = deployedWorker();
    await probe(deployed.fetchFn);
    const [health, site, foreign, wrong] = deployed.seen;
    expect([health.method, health.url]).toEqual(["GET", `${ORIGIN}/health`]);
    expect([site.method, site.url, site.headers.origin]).toEqual(["OPTIONS", `${ORIGIN}/chat`, SITE]);
    expect(site.headers).toMatchObject({ "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
    expect([foreign.method, foreign.url, foreign.headers.origin]).toEqual(["OPTIONS", `${ORIGIN}/chat`, FOREIGN_ORIGIN]);
    expect([wrong.method, wrong.url, wrong.headers.origin]).toEqual(["POST", `${ORIGIN}/chat`, SITE]);
    const body = JSON.parse(wrong.body);
    expect(body.code).toBe(WRONG);
    expect(body).toMatchObject({ mode: "ask", levelId: 1, knownWords: [] });
    expect(body.messages).toEqual([{ role: "user", content: expect.any(String) }]);
    expect(JSON.stringify(deployed.seen.map(({ signal, ...rest }) => rest))).not.toContain(CODE);
  });

  test("a Worker that lets any origin in fails the foreign preflight", async () => {
    const results = await probe(deployedWorker({ allowed: `${SITE},${FOREIGN_ORIGIN}` }).fetchFn);
    expect(results[1]).toEqual({ name: "preflight-site", ok: true, status: 204 });
    expect(results[2]).toEqual({ name: "preflight-foreign", ok: false, status: 204 });
  });

  test("a Worker that does not allow the site fails the site preflight and the wrong-code probe", async () => {
    const results = await probe(deployedWorker({ allowed: "https://other.example" }).fetchFn);
    expect(results.map((result) => [result.name, result.ok, result.status])).toEqual([
      ["health", true, 200],
      ["preflight-site", false, 403],
      ["preflight-foreign", true, 403],
      ["wrong-code", false, 403],
    ]);
  });

  test.each([
    ["a 404", async () => new Response("{}", { status: 404 })],
    ["a 200 that is not {ok: true}", async () => Response.json({ ok: "yes" })],
    ["a 200 that is not JSON", async () => new Response("<html>")],
  ])("%s at /health stops after the first probe", async (_name, answer) => {
    const fetchFn = vi.fn(answer);
    const results = await probe(fetchFn);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: "health", ok: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  test("a network failure has no status", async () => {
    const results = await probe(async () => {
      throw new TypeError("fetch failed");
    });
    expect(results).toEqual([{ name: "health", ok: false, status: null }]);
  });

  test("a 401 whose error is not code does not pass", async () => {
    const answers = [Response.json({ ok: true }), new Response(null, { status: 204, headers: { "access-control-allow-origin": SITE } }), new Response("{}", { status: 403 }), Response.json({ error: "other" }, { status: 401 })];
    const results = await probe(async () => answers.shift());
    expect(results[3]).toEqual({ name: "wrong-code", ok: false, status: 401 });
  });
});

describe("createRemoteTarget", () => {
  const remote = (fetchFn) => createRemoteTarget({ origin: ORIGIN, siteOrigin: SITE, accessCode: CODE, fetchFn });

  test("the client's chat goes to <origin>/chat with the site origin, and the code travels in the body", async () => {
    vi.stubGlobal("fetch", async () => new Response(streamOf([FULL]), { status: 200 }));
    const deployed = deployedWorker();
    const target = remote(deployed.fetchFn);
    expect([target.mode, target.url, target.code]).toEqual(["worker", ORIGIN, CODE]);
    const leg = target.begin(DEPLOYED_VARIANT);
    const reply = await streamChat({ url: target.url, code: target.code, mode: "ask", levelId: 2, knownWords: [], messages: [{ role: "user", content: "Salom" }], fetchFn: leg.fetchFn });
    expect(reply).toBe(REPLY);
    const [sent] = deployed.seen;
    expect([sent.url, sent.method, sent.headers.origin]).toEqual([`${ORIGIN}/chat`, "POST", SITE]);
    expect(JSON.parse(sent.body).code).toBe(CODE);
    expect(sent.url).not.toContain(CODE);
    expect(await leg.end()).toEqual({ upstream: null, workerLog: null });
  });

  test("any other address is refused and nothing is sent", async () => {
    const fetchFn = vi.fn();
    const leg = remote(fetchFn).begin(DEPLOYED_VARIANT);
    await expect(leg.fetchFn("https://example.com/chat", { method: "POST", body: "{}" })).rejects.toThrow(TypeError);
    await expect(leg.fetchFn(`${ORIGIN}/chat?x=1`, { method: "POST", body: "{}" })).rejects.toThrow(TypeError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("the abort signal is passed on", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 502 }));
    const controller = new AbortController();
    await remote(fetchFn).begin(DEPLOYED_VARIANT).fetchFn(`${ORIGIN}/chat`, { method: "POST", body: "{}", signal: controller.signal });
    expect(fetchFn.mock.calls[0][1].signal).toBe(controller.signal);
  });
});
