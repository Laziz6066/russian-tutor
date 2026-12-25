import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import worker from "../worker/src/index.js";
import { main } from "../scripts/measure-tutor.js";
import { createRehearsalFetch } from "../scripts/measure/rehearsal.js";
import { siteOriginOf } from "../scripts/measure/remote-target.js";
import * as texts from "../scripts/measure/texts.js";
import { VARIANTS } from "../scripts/measure/variants.js";
import { fakeQuotaNamespace } from "./quota-helpers.js";
import { KEY_SHAPED, MADE_UP_CODE, MADE_UP_KEY, fakeOutput, memoryFiles, sseText, typingTerminal } from "./measure-fakes.js";

const ROOT = resolve(import.meta.dirname, "..");
const REPORTS = join(ROOT, "docs", "measurements");
const ORIGIN = "https://russian-tutor.example.workers.dev";
const ANTHROPIC = "https://api.anthropic.com/v1/messages";
const USAGE = texts.usageText(VARIANTS.map((variant) => variant.name));

/** Everything main needs, all of it fake but the Worker module and the course files. */
function setup({ argv = [], typed = [`${MADE_UP_KEY}\r`], fetch = vi.fn(createRehearsalFetch()), isTTY = true, fs = {} } = {}) {
  const stdout = fakeOutput();
  const files = memoryFiles();
  const stdin = typingTerminal(typed, { isTTY });
  let now = 0;
  let codes = 0;
  const deps = {
    argv,
    stdin,
    stdout,
    clock: () => (now += 50),
    now: () => new Date(2026, 11, 25, 9, 5, 7),
    fetch,
    worker,
    fs: { readFileSync, mkdirSync: files.mkdirSync, writeFileSync: files.writeFileSync, ...fs },
    root: ROOT,
    randomCode: () => `run-code-${(codes += 1)}-not-real`,
    nodeVersion: "v24.0.0-test",
  };
  return { deps, stdout, files, stdin, run: () => main(deps) };
}

const reportOf = (files, name) => JSON.parse(files.files.get(join(REPORTS, name)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("command line: help and usage errors", () => {
  test("--help prints the usage and asks nothing", async () => {
    const { run, stdout, stdin, deps } = setup({ argv: ["--help"] });
    expect(await run()).toBe(0);
    expect(stdout.text()).toBe(`${USAGE}\n`);
    expect(stdin.rawCalls).toEqual([]);
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  test.each([
    [["--fast"], texts.unknownOption("--fast")],
    [["--level", "11"], texts.badLevel("11")],
    [["--worker", "https://example.com"], texts.ADDRESS_NOT_WORKERS_DEV],
    [["--worker", ORIGIN, "--rehearsal"], texts.WORKER_AND_REHEARSAL],
    [["--worker", ORIGIN, "--variants", "as-is"], texts.VARIANTS_WITH_WORKER],
    [["--variants", "fast"], texts.unknownVariant("fast", ["as-is", "no-thinking"])],
  ])("%j: one line, the usage, exit 1, no prompt and no request", async (argv, message) => {
    const { run, stdout, stdin, deps, files } = setup({ argv });
    expect(await run()).toBe(1);
    expect(stdout.text()).toBe(`${message}\n${USAGE}\n`);
    expect(stdin.rawCalls).toEqual([]);
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(files.files.size).toBe(0);
  });
});

describe("command line: the hidden prompt", () => {
  test.each([
    ["no terminal", { isTTY: false }, texts.NOT_A_TERMINAL],
    ["Ctrl+C", { typed: ["\u0003"] }, texts.CANCELLED],
    ["an empty value", { typed: ["  \r"] }, texts.SECRET_EMPTY],
  ])("%s: says so, exits 1, sends nothing and writes no report", async (_name, options, line) => {
    const { run, stdout, deps, files } = setup(options);
    expect(await run()).toBe(1);
    expect(stdout.text().trimEnd().split("\n").at(-1)).toBe(line);
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(files.files.size).toBe(0);
  });
});

describe("command line: local mode", () => {
  test("runs both variants through the in-process Worker and writes the report", async () => {
    const { run, stdout, files, deps } = setup();
    expect(await run()).toBe(0);
    const out = stdout.text();
    const name = "tutor-20261225-090507-local.json";
    for (const line of [texts.BANNER_LOCAL, texts.requestsNotice(22, 66), texts.PROMPT_API_KEY, texts.secretAccepted(MADE_UP_KEY.length), texts.TABLE_HEADER.trimEnd()]) {
      expect(out).toContain(line);
    }
    expect(out).toContain("Вариант «как сейчас»: запрос без изменений, как у Worker сегодня.");
    expect(out).toContain('Вариант «без размышления»: в запрос добавлено {"thinking":{"type":"between_tools"}}.');
    expect(out).toContain(texts.totalsLine({ requests: 11, failed: 0, cut: 0, thinking: 11, cached: 10 }));
    expect(out).toContain(texts.totalsLine({ requests: 11, failed: 0, cut: 0, thinking: 11, cached: 11 }));
    expect(out.trimEnd().split("\n").slice(-2)).toEqual([texts.reportLine(join(REPORTS, name)), texts.NO_SECRETS_IN_REPORT]);

    expect(deps.fetch).toHaveBeenCalledTimes(22);
    expect(deps.fetch.mock.calls.every(([url, init]) => url === ANTHROPIC && init.headers["x-api-key"] === MADE_UP_KEY)).toBe(true);
    const report = reportOf(files, name);
    expect(report).toMatchObject({ tool: "measure-tutor", version: 1, mode: "local", rehearsal: false, node: "v24.0.0-test", levelId: 2, probes: null });
    expect(report.variants.map((variant) => [variant.name, variant.attempts.length, variant.totals.requests])).toEqual([
      ["as-is", 11, 11],
      ["no-thinking", 11, 11],
    ]);
    expect(report.variants[1].attempts[0].upstream.sent.patched).toEqual(["thinking"]);
    expect(report.variants[0].attempts[8].stream.raw).toContain("SUMMARY:");
    expect(typeof report.startedAt).toBe("string");
    expect(files.folders).toEqual([{ path: REPORTS, options: { recursive: true } }]);
  });

  test("--variants and --level choose what runs", async () => {
    const { run, files } = setup({ argv: ["--variants", "no-thinking", "--level", "3"] });
    expect(await run()).toBe(0);
    const report = reportOf(files, "tutor-20261225-090507-local.json");
    expect(report.levelId).toBe(3);
    expect(report.variants.map((variant) => variant.name)).toEqual(["no-thinking"]);
    expect(report.variants[0].attempts[0].sent.knownWords).toBeGreaterThan(68);
  });

  test("a turn without a reply gives exit code 1, and the report is still written", async () => {
    const stand = createRehearsalFetch();
    const fetch = vi.fn(async (url, init) =>
      JSON.parse(init.body).system.length === 2
        ? Response.json({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, { status: 529 })
        : stand(url, init),
    );
    const { run, stdout, files } = setup({ argv: ["--variants", "as-is"], fetch });
    expect(await run()).toBe(1);
    expect(stdout.text()).toContain("    нет ответа: upstream, HTTP 502; Anthropic: 529 overloaded_error: Overloaded");
    const report = reportOf(files, "tutor-20261225-090507-local.json");
    expect(report.variants[0].attempts.filter((attempt) => attempt.index === 9)).toHaveLength(3);
    expect(report.variants[0].totals.failed).toBe(3);
  });

  test("a report that cannot be written is said, with exit code 1", async () => {
    const writeFileSync = () => {
      throw new Error("EACCES: permission denied");
    };
    const { run, stdout } = setup({ argv: ["--variants", "as-is"], fs: { writeFileSync } });
    expect(await run()).toBe(1);
    expect(stdout.text()).toContain(texts.reportFailed("EACCES: permission denied"));
  });
});

describe("command line: rehearsal", () => {
  test("never calls the real fetch, says the numbers are not real, and keeps the typed word out", async () => {
    const typedWord = "anyword-not-real";
    const { run, stdout, files, deps } = setup({ argv: ["--rehearsal"], typed: [`${typedWord}\r`] });
    expect(await run()).toBe(0);
    expect(deps.fetch).not.toHaveBeenCalled();
    const out = stdout.text();
    expect(out.split("\n")[0]).toBe(texts.BANNER_REHEARSAL);
    expect(out).toContain(texts.PROMPT_REHEARSAL);
    expect(out).toContain(texts.TABLE_HEADER.trimEnd());
    const text = files.files.get(join(REPORTS, "tutor-20261225-090507-rehearsal.json"));
    expect(JSON.parse(text)).toMatchObject({ mode: "local", rehearsal: true });
    expect(out).not.toContain(typedWord);
    expect(text).not.toContain(typedWord);
  });
});

describe("command line: worker mode", () => {
  const SITE = siteOriginOf(readFileSync(join(ROOT, "worker", "wrangler.toml"), "utf8"));

  /** The real Worker module standing in for the deployed one, with its own upstream stand-in. */
  function deployed({ healthy = true } = {}) {
    const env = { ANTHROPIC_API_KEY: "test-key-of-the-deployed-worker", ACCESS_CODE: MADE_UP_CODE, ALLOWED_ORIGINS: SITE, DAILY_LIMIT: "150", QUOTA: fakeQuotaNamespace() };
    vi.stubGlobal("fetch", createRehearsalFetch());
    return vi.fn(async (url, init = {}) => (healthy ? worker.fetch(new Request(url, init), env, {}) : new Response("not here", { status: 404 })));
  }

  test("runs the probes, then the deployed variant, and the code travels only in the chat bodies", async () => {
    const fetch = deployed();
    const { run, stdout, files } = setup({ argv: ["--worker", ORIGIN], typed: [`${MADE_UP_CODE}\r`], fetch });
    expect(await run()).toBe(0);
    const out = stdout.text();
    for (const line of [texts.bannerWorker(ORIGIN), texts.requestsNotice(11, 33), texts.PROMPT_ACCESS_CODE, texts.PROBES_HEADER, "Вариант «развёрнутый Worker»: ответы настоящего Worker."]) {
      expect(out).toContain(line);
    }
    for (const name of ["health", "preflight-site", "preflight-foreign", "wrong-code"]) expect(out).toContain(texts.probeLine({ name, ok: true, status: { health: 200, "preflight-site": 204, "preflight-foreign": 403, "wrong-code": 401 }[name] }));
    const calls = fetch.mock.calls.map(([url, init]) => ({ url, method: init?.method, body: init?.body ?? "" }));
    expect(calls.every((call) => call.url.startsWith(`${ORIGIN}/`))).toBe(true);
    const withCode = calls.filter((call) => call.body.includes(MADE_UP_CODE));
    expect(withCode).toHaveLength(11);
    expect(withCode.every((call) => call.url === `${ORIGIN}/chat` && call.method === "POST")).toBe(true);
    const report = reportOf(files, "tutor-20261225-090507-worker.json");
    expect(report).toMatchObject({ mode: "worker", rehearsal: false, target: { origin: ORIGIN } });
    expect(report.probes.map((probe) => probe.ok)).toEqual([true, true, true, true]);
    expect(report.variants[0]).toMatchObject({ name: "deployed", totals: { requests: 11, failed: 0 } });
  });

  test("an address that does not answer as the tutor's Worker stops after /health", async () => {
    const fetch = deployed({ healthy: false });
    const { run, stdout, files } = setup({ argv: ["--worker", ORIGIN], typed: [`${MADE_UP_CODE}\r`], fetch });
    expect(await run()).toBe(1);
    expect(stdout.text()).toContain(`${texts.probeLine({ name: "health", ok: false, status: 404 })}\n${texts.NOT_A_WORKER}`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reportOf(files, "tutor-20261225-090507-worker.json")).toMatchObject({ probes: [{ name: "health", ok: false, status: 404 }], variants: [] });
  });
});

describe("command line: secrets", () => {
  test("an upstream that echoes the key in an error and in a text delta: neither the console nor the report holds it", async () => {
    const fetch = vi.fn(async (url, init) => {
      const key = init.headers["x-api-key"];
      if (fetch.mock.calls.length === 1) {
        return Response.json({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${key} ${KEY_SHAPED}` } }, { status: 401 });
      }
      const text = `RU: Ваш ключ ${key}, а это ${KEY_SHAPED}.\nUZ: Salom!\nFIX: -`;
      return new Response(sseText(text, { split: false }), { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    const { run, stdout, files } = setup({ argv: ["--variants", "as-is"], fetch });
    await run();
    const out = stdout.text();
    const report = files.files.get(join(REPORTS, "tutor-20261225-090507-local.json"));
    expect(out).toContain("Anthropic: 401 authentication_error: invalid x-api-key [скрыто] [скрыто]");
    expect(report).toContain("[скрыто]");
    for (const secret of [MADE_UP_KEY, KEY_SHAPED, "run-code-1-not-real"]) {
      expect(out).not.toContain(secret);
      expect(report).not.toContain(secret);
    }
  });
});
