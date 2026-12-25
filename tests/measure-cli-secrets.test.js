import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { makeRunCode } from "../scripts/measure-tutor.js";
import * as texts from "../scripts/measure/texts.js";
import { KEY_SHAPED, MADE_UP_CODE, MADE_UP_KEY, sseText } from "./measure-fakes.js";
import { ORIGIN, REPORTS, ROOT, deployed, guardNetwork, reportName, setup } from "./measure-cli-helpers.js";

beforeEach(guardNetwork);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const sseAnswer = (text, options) => new Response(sseText(text, options), { status: 200, headers: { "content-type": "text/event-stream" } });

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

  test("a secret in the environment is never taken: without a terminal the run stops", async () => {
    for (const [name, value] of [["ANTHROPIC_API_KEY", MADE_UP_KEY], ["ACCESS_CODE", MADE_UP_CODE], ["MEASURE_SECRET", MADE_UP_KEY], ["MEASURE_KEY", MADE_UP_KEY]]) vi.stubEnv(name, value);
    for (const argv of [[], ["--worker", ORIGIN]]) {
      const { run, stdout, deps, files } = setup({ argv, isTTY: false });
      expect(await run()).toBe(1);
      expect(stdout.text().trimEnd().split("\n").at(-1)).toBe(texts.NOT_A_TERMINAL);
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(files.files.size).toBe(0);
    }
  });

  test("no module of the tool reads the environment", () => {
    const folder = join(ROOT, "scripts", "measure");
    const sources = [join(ROOT, "scripts", "measure-tutor.js"), ...readdirSync(folder).map((name) => join(folder, name))];
    for (const path of sources) expect(readFileSync(path, "utf8")).not.toMatch(/process\.env|\benv\s*\[\s*["'`]/);
  });

  test.each([
    ["a key", [], "short-key\r"],
    ["an access code", ["--worker", ORIGIN], "2026\r"],
  ])("%s shorter than 12 characters is refused before any request", async (_name, argv, typed) => {
    const { run, stdout, deps, files } = setup({ argv, typed: [typed], fetch: vi.fn() });
    expect(await run()).toBe(1);
    const out = stdout.text();
    expect(out.trimEnd().split("\n").at(-1)).toBe(texts.secretTooShort(12));
    expect(out).not.toContain(texts.secretAccepted(typed.length - 1));
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(files.files.size).toBe(0);
  });

  test("a key with a letter no key has is refused before any request", async () => {
    const { run, stdout, deps, files } = setup({ typed: ["тест-ключ-не-настоящий\r"] });
    expect(await run()).toBe(1);
    expect(stdout.text().trimEnd().split("\n").at(-1)).toBe(texts.KEY_BAD_CHARACTERS);
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(files.files.size).toBe(0);
  });

  test("an access code with Cyrillic letters is taken as it is: it travels in a JSON body", async () => {
    const fetch = deployed({ healthy: false });
    const { run, stdout } = setup({ argv: ["--worker", ORIGIN], typed: ["код-доступа-не-настоящий\r"], fetch });
    await run();
    expect(stdout.text()).toContain(texts.secretAccepted("код-доступа-не-настоящий".length));
    expect(fetch).toHaveBeenCalled();
  });
});

describe("command line: the access code of local mode", () => {
  test("is made fresh for each run, from random bytes, in base64url", () => {
    const codes = [makeRunCode(), makeRunCode()];
    expect(codes[0]).not.toBe(codes[1]);
    for (const code of codes) expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe("command line: secrets", () => {
  test("an upstream that echoes the key in an error and in a text delta: neither the console nor the report holds it", async () => {
    const fetch = vi.fn(async (url, init) => {
      const key = init.headers["x-api-key"];
      if (fetch.mock.calls.length === 1) {
        return Response.json({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${key} ${KEY_SHAPED}` } }, { status: 401 });
      }
      return sseAnswer(`RU: Ваш ключ ${key}, а это ${KEY_SHAPED}.\nUZ: Salom!\nFIX: -`, { split: false });
    });
    const { run, stdout, files } = setup({ argv: ["--variants", "as-is"], fetch });
    await run();
    const out = stdout.text();
    const report = files.files.get(join(REPORTS, reportName("local")));
    expect(out).toContain("Anthropic: 401 authentication_error: invalid x-api-key [скрыто] [скрыто]");
    expect(report).toContain("[скрыто]");
    for (const secret of [MADE_UP_KEY, KEY_SHAPED, "run-code-1-not-real"]) {
      expect(out).not.toContain(secret);
      expect(report).not.toContain(secret);
    }
  });

  test("a key echoed in two text deltas: the report holds neither piece", async () => {
    // "x" + the key, cut in the middle: "xtest-key" and "-not-real" arrive in two deltas.
    const fetch = vi.fn(async (url, init) => sseAnswer(`x${init.headers["x-api-key"]}`, { split: true }));
    const { run, files } = setup({ argv: ["--variants", "as-is"], fetch });
    await run();
    const text = files.files.get(join(REPORTS, reportName("local")));
    expect(text).not.toContain(MADE_UP_KEY);
    expect(text).not.toContain("xtest-key");
    expect(text).not.toContain("-not-real");
    expect(JSON.parse(text).variants[0].attempts[0].stream.raw).toBe("[скрыто]");
  });
});

describe("command line: Ctrl+C during the run", () => {
  test("writes the report with what was measured so far, says so and exits 1", async () => {
    let interrupt = null;
    const uninstall = vi.fn();
    const exit = vi.fn();
    const onInterrupt = vi.fn((handler) => ((interrupt = handler), uninstall));
    const { run, stdout, writes, deps } = setup({ argv: ["--variants", "as-is"], extra: { onInterrupt, exit } });
    const stand = deps.fetch.getMockImplementation();
    deps.fetch.mockImplementation(async (url, init) => {
      if (deps.fetch.mock.calls.length === 3) interrupt();
      return stand(url, init);
    });
    await run();
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    const first = JSON.parse(writes[0].text);
    expect(first.variants.map((variant) => [variant.name, variant.attempts.length])).toEqual([["as-is", 2]]);
    expect(stdout.text()).toContain(`${texts.CANCELLED}\n\n${texts.reportLine(join(REPORTS, reportName("local")))}`);
    expect(uninstall).toHaveBeenCalled();
  });

  test("is not listened for before the secret was taken", async () => {
    const onInterrupt = vi.fn(() => () => {});
    const { run } = setup({ typed: ["\u0003"], extra: { onInterrupt, exit: vi.fn() } });
    await run();
    expect(onInterrupt).not.toHaveBeenCalled();
  });
});
