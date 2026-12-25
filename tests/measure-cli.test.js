import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import worker from "../worker/src/index.js";
import { REHEARSAL_KEY, createRehearsalFetch } from "../scripts/measure/rehearsal.js";
import { dailyLimitOf } from "../scripts/measure/remote-target.js";
import { renderVariant } from "../scripts/measure/report.js";
import * as texts from "../scripts/measure/texts.js";
import { VARIANTS } from "../scripts/measure/variants.js";
import { MADE_UP_CODE, MADE_UP_KEY } from "./measure-fakes.js";
import { ANTHROPIC, ORIGIN, REPORTS, ROOT, USAGE, deployed, guardNetwork, reportName, reportOf, setup } from "./measure-cli-helpers.js";

const NAMES = VARIANTS.map((variant) => variant.name);
const DAILY_LIMIT = dailyLimitOf(readFileSync(join(ROOT, "worker", "wrangler.toml"), "utf8"));
const lastLines = (out, n) => out.trimEnd().split("\n").slice(-n);

/** The console block of a recorded variant without its head line (printed when the variant starts), as main prints it. */
const tableOf = (variant) => renderVariant({ variant, attempts: variant.attempts }).slice(1).join("\n");

beforeEach(guardNetwork);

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
    [["--variants", "fast"], texts.unknownVariant("fast", NAMES)],
  ])("%j: one line, the usage, exit 1, no prompt and no request", async (argv, message) => {
    const { run, stdout, stdin, deps, files } = setup({ argv });
    expect(await run()).toBe(1);
    expect(stdout.text()).toBe(`${message}\n${USAGE}\n`);
    expect(stdin.rawCalls).toEqual([]);
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(files.files.size).toBe(0);
  });
});

describe("command line: local mode", () => {
  test("runs the four variants through the in-process Worker and writes the report", async () => {
    const { run, stdout, files, deps } = setup();
    expect(await run()).toBe(0);
    const out = stdout.text();
    for (const line of [texts.BANNER_LOCAL, texts.requestsNotice(44, 132), texts.PROMPT_API_KEY, texts.secretAccepted(MADE_UP_KEY.length)]) {
      expect(out).toContain(line);
    }
    expect(out).not.toContain(texts.quotaNotice(DAILY_LIMIT));
    expect(out).toContain("Вариант «как сейчас»: запрос без изменений, как у Worker сегодня.");
    expect(out).toContain('Вариант «effort low»: в запрос добавлено {"output_config":{"effort":"low"}}.');
    expect(out).toContain('Вариант «effort medium»: в запрос добавлено {"output_config":{"effort":"medium"}}.');
    expect(out).toContain('Вариант «без размышления, effort medium»: в запрос добавлено {"thinking":{"type":"between_tools"},"output_config":{"effort":"medium"}}.');
    expect(out).toContain(texts.totalsLine({ requests: 11, failed: 0, cut: 0, thinking: 11, cached: 10 }));
    expect(out).toContain(texts.totalsLine({ requests: 11, failed: 0, cut: 0, thinking: 0, cached: 11 }));
    expect(lastLines(out, 2)).toEqual([texts.reportLine(join(REPORTS, reportName("local"))), texts.NO_SECRETS_IN_REPORT]);

    expect(deps.fetch).toHaveBeenCalledTimes(44);
    expect(deps.fetch.mock.calls.every(([url, init]) => url === ANTHROPIC && init.headers["x-api-key"] === MADE_UP_KEY)).toBe(true);
    const efforts = deps.fetch.mock.calls.map(([, init]) => JSON.parse(init.body).output_config?.effort ?? null);
    expect([efforts[0], efforts[11], efforts[22], efforts[33]]).toEqual([null, "low", "medium", "medium"]);
    const report = reportOf(files, reportName("local"));
    expect(report).toMatchObject({ tool: "measure-tutor", version: 1, mode: "local", rehearsal: false, node: "v24.0.0-test", levelId: 2, probes: null });
    expect(report.variants.map((variant) => [variant.name, variant.attempts.length, variant.totals.requests])).toEqual(NAMES.map((name) => [name, 11, 11]));
    expect(report.variants.map((variant) => variant.attempts[0].upstream.sent.patched)).toEqual([[], ["output_config"], ["output_config"], ["thinking", "output_config"]]);
    expect(report.variants[0].attempts[8].stream.raw).toContain("SUMMARY:");
    expect(report.variants[0].attempts[0].thinkingTokens).toBeGreaterThan(0);
    expect(report.variants[3].attempts[0].thinkingTokens).toBe(0);
    for (const variant of report.variants) expect(out).toContain(tableOf(variant));
    expect(typeof report.startedAt).toBe("string");
    expect(files.folders).toEqual([{ path: REPORTS, options: { recursive: true } }]);
  });

  test("says how each attempt went while the variant runs", async () => {
    const { run, stdout, files } = setup({ argv: ["--variants", "as-is"] });
    expect(await run()).toBe(0);
    const out = stdout.text();
    const [first] = reportOf(files, reportName("local")).variants[0].attempts;
    const progress = texts.progressLine({ kind: first.kind, index: first.index, attempt: first.attempt, ok: true, code: null, totalMs: first.timing.totalMs });
    expect(out).toContain(`Вариант «как сейчас»: запрос без изменений, как у Worker сегодня.\n${progress}\n`);
    expect(out.indexOf(progress)).toBeLessThan(out.indexOf(texts.TABLE_TITLES[1]));
  });

  test("the access code of the run is the random value made for it, and the Worker accepts it", async () => {
    const seen = [];
    const watched = { fetch: async (request, env, ctx) => (seen.push({ body: await request.clone().json(), env: env.ACCESS_CODE }), worker.fetch(request, env, ctx)) };
    const { run, deps } = setup({ argv: ["--variants", "as-is"], extra: { worker: watched } });
    expect(await run()).toBe(0);
    const made = deps.randomCode.mock.results[0].value;
    expect(seen).toHaveLength(11);
    expect(seen.every(({ body, env }) => body.code === made && env === made)).toBe(true);
  });

  test("--variants and --level choose what runs", async () => {
    const { run, files } = setup({ argv: ["--variants", "no-thinking", "--level", "3"] });
    expect(await run()).toBe(0);
    const report = reportOf(files, reportName("local"));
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
    const report = reportOf(files, reportName("local"));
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
  test("never calls the real fetch, says the numbers are not real, prints the table and the report path", async () => {
    const typedWord = "anyword-not-real";
    const { run, stdout, files, deps } = setup({ argv: ["--rehearsal"], typed: [`${typedWord}\r`] });
    expect(await run()).toBe(0);
    expect(deps.fetch).not.toHaveBeenCalled();
    const out = stdout.text();
    expect(out.split("\n")[0]).toBe(texts.BANNER_REHEARSAL);
    expect(out).toContain(texts.PROMPT_REHEARSAL);
    const text = files.files.get(join(REPORTS, reportName("rehearsal")));
    const report = JSON.parse(text);
    expect(report).toMatchObject({ mode: "local", rehearsal: true });
    for (const variant of report.variants) expect(out).toContain(tableOf(variant));
    expect(out).toMatch(/\n 1 {2}сцена: начало {12}200 {6}\d+\.\d с/);
    expect(lastLines(out, 2)).toEqual([texts.reportLine(join(REPORTS, reportName("rehearsal"))), texts.NO_SECRETS_IN_REPORT]);
    expect(out).not.toContain(typedWord);
    expect(text).not.toContain(typedWord);
  });

  test.each([["2026"], ["25"], ["да"], ["ok"]])("the typed word %j is never used: nothing is mangled and every turn gets a reply", async (word) => {
    const keys = new Set();
    const watched = { fetch: (request, env, ctx) => (keys.add(env.ANTHROPIC_API_KEY), worker.fetch(request, env, ctx)) };
    const { run, stdout, files } = setup({ argv: ["--rehearsal", "--variants", "as-is"], typed: [`${word}\r`], extra: { worker: watched } });
    expect(await run()).toBe(0);
    expect([...keys]).toEqual([REHEARSAL_KEY]);
    const out = stdout.text();
    expect(out).toContain(texts.secretAccepted(word.length));
    expect(out).not.toContain("[скрыто]");
    expect(lastLines(out, 2)[0]).toBe(texts.reportLine(join(REPORTS, reportName("rehearsal"))));
    const report = reportOf(files, reportName("rehearsal"));
    expect(report.startedAt).toBe(new Date(2026, 11, 25, 9, 5, 7).toISOString());
    expect(report.variants[0].totals).toMatchObject({ requests: 11, failed: 0 });
    expect(JSON.stringify(report)).not.toContain("[скрыто]");
  });
});

describe("command line: worker mode", () => {
  test("runs the probes, then the deployed variant; the code travels only in the chat bodies, never in a header or an address", async () => {
    const fetch = deployed();
    const { run, stdout, files } = setup({ argv: ["--worker", ORIGIN], typed: [`${MADE_UP_CODE}\r`], fetch });
    expect(await run()).toBe(0);
    const out = stdout.text();
    expect(out).toContain(`${texts.requestsNotice(11, 33)}\n${texts.quotaNotice(DAILY_LIMIT)}\n`);
    for (const line of [texts.bannerWorker(ORIGIN), texts.PROMPT_ACCESS_CODE, texts.PROBES_HEADER, "Вариант «развёрнутый Worker»: ответы настоящего Worker."]) {
      expect(out).toContain(line);
    }
    for (const name of ["health", "preflight-site", "preflight-foreign", "wrong-code"]) expect(out).toContain(texts.probeLine({ name, ok: true, status: { health: 200, "preflight-site": 204, "preflight-foreign": 403, "wrong-code": 401 }[name] }));
    const calls = fetch.mock.calls.map(([url, init]) => ({ url, method: init?.method, headers: new Headers(init?.headers), body: init?.body ?? "" }));
    expect(calls).toHaveLength(15);
    expect(calls.every((call) => call.url.startsWith(`${ORIGIN}/`))).toBe(true);
    expect(calls.every((call) => call.headers.get("user-agent") === "tutor-measure/1 (owner test)")).toBe(true);
    expect(calls.every((call) => !call.url.includes(MADE_UP_CODE) && !JSON.stringify([...call.headers]).includes(MADE_UP_CODE))).toBe(true);
    const withCode = calls.filter((call) => call.body.includes(MADE_UP_CODE));
    expect(withCode).toHaveLength(11);
    expect(withCode.every((call) => call.url === `${ORIGIN}/chat` && call.method === "POST")).toBe(true);
    const report = reportOf(files, reportName("worker"));
    expect(report).toMatchObject({ mode: "worker", rehearsal: false, target: { origin: ORIGIN } });
    expect(report.probes.map((probe) => probe.ok)).toEqual([true, true, true, true]);
    expect(report.variants[0]).toMatchObject({ name: "deployed", totals: { requests: 11, failed: 0 } });
    expect(out).toContain(tableOf(report.variants[0]));
    expect(lastLines(out, 2)).toEqual([texts.reportLine(join(REPORTS, reportName("worker"))), texts.NO_SECRETS_IN_REPORT]);
  });

  test("an address that does not answer as the tutor's Worker stops after /health", async () => {
    const fetch = deployed({ healthy: false });
    const { run, stdout, files } = setup({ argv: ["--worker", ORIGIN], typed: [`${MADE_UP_CODE}\r`], fetch });
    expect(await run()).toBe(1);
    expect(stdout.text()).toContain(`${texts.probeLine({ name: "health", ok: false, status: 404 })}\n${texts.NOT_A_WORKER}`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reportOf(files, reportName("worker"))).toMatchObject({ probes: [{ name: "health", ok: false, status: 404 }], variants: [] });
  });

  test("Cloudflare's block before the Worker is named on the console and in the report", async () => {
    const fetch = vi.fn(async () => new Response("<html>error code: 1010</html>", { status: 403, headers: { "content-type": "text/html" } }));
    const { run, stdout, files } = setup({ argv: ["--worker", ORIGIN], typed: [`${MADE_UP_CODE}\r`], fetch });
    expect(await run()).toBe(1);
    expect(stdout.text()).toContain(`${texts.probeLine({ name: "health", ok: false, status: 403 })}\n${texts.CLOUDFLARE_BLOCK}\n${texts.NOT_A_WORKER}`);
    expect(reportOf(files, reportName("worker")).probes).toEqual([{ name: "health", ok: false, status: 403, cloudflareBlock: true }]);
  });
});
