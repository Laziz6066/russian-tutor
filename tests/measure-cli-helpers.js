// Shared by the tests of the command line (tests/measure-cli*.test.js): main
// with every outside thing faked but the Worker module and the course files.
// Values are made up.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { vi } from "vitest";
import worker from "../worker/src/index.js";
import { main } from "../scripts/measure-tutor.js";
import { createRehearsalFetch } from "../scripts/measure/rehearsal.js";
import { siteOriginOf } from "../scripts/measure/remote-target.js";
import * as texts from "../scripts/measure/texts.js";
import { VARIANTS } from "../scripts/measure/variants.js";
import { fakeQuotaNamespace } from "./quota-helpers.js";
import { MADE_UP_CODE, MADE_UP_KEY, fakeOutput, memoryFiles, typingTerminal } from "./measure-fakes.js";

export const ROOT = resolve(import.meta.dirname, "..");
export const REPORTS = join(ROOT, "docs", "measurements");
export const ORIGIN = "https://russian-tutor.example.workers.dev";
export const ANTHROPIC = "https://api.anthropic.com/v1/messages";
export const USAGE = texts.usageText(VARIANTS);
export const SITE = siteOriginOf(readFileSync(join(ROOT, "worker", "wrangler.toml"), "utf8"));
/** The file name every run of these tests gets from the fixed clock. */
export const reportName = (mode) => `tutor-20261225-090507-${mode}.json`;

/** Stands in for the global fetch: an in-process Worker whose fetch was not replaced would throw here, not reach the network. */
export function guardNetwork() {
  vi.stubGlobal("fetch", () => {
    throw new Error("network in a test");
  });
}

/**
 * Everything main needs. `worker` may be wrapped to see what the in-process Worker gets.
 * `fs` replaces parts of the file writer; every text written is also kept in `writes`.
 */
export function setup({ argv = [], typed = [`${MADE_UP_KEY}\r`], fetch = vi.fn(createRehearsalFetch()), isTTY = true, fs = {}, extra = {} } = {}) {
  const stdout = fakeOutput();
  const files = memoryFiles();
  const writes = [];
  const stdin = typingTerminal(typed, { isTTY });
  let now = 0;
  let codes = 0;
  const writeFileSync = (path, text, encoding) => {
    writes.push({ path, text });
    return (fs.writeFileSync ?? files.writeFileSync)(path, text, encoding);
  };
  const deps = {
    argv,
    stdin,
    stdout,
    clock: () => (now += 50),
    now: () => new Date(2026, 11, 25, 9, 5, 7),
    fetch,
    worker,
    fs: { readFileSync, mkdirSync: files.mkdirSync, ...fs, writeFileSync },
    root: ROOT,
    randomCode: vi.fn(() => `run-code-${(codes += 1)}-not-real`),
    nodeVersion: "v24.0.0-test",
    ...extra,
  };
  return { deps, stdout, files, writes, stdin, run: () => main(deps) };
}

export const reportOf = (files, name) => JSON.parse(files.files.get(join(REPORTS, name)));

/** The real Worker module standing in for the deployed one, with its own upstream stand-in. */
export function deployed({ healthy = true } = {}) {
  const env = { ANTHROPIC_API_KEY: "test-key-of-the-deployed-worker", ACCESS_CODE: MADE_UP_CODE, ALLOWED_ORIGINS: SITE, DAILY_LIMIT: "150", QUOTA: fakeQuotaNamespace() };
  vi.stubGlobal("fetch", createRehearsalFetch());
  return vi.fn(async (url, init = {}) => (healthy ? worker.fetch(new Request(url, init), env, {}) : new Response("not here", { status: 404 })));
}
