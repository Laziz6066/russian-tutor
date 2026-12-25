// A real-call measurement of the tutor: one scripted conversation (a scene at
// level L, then two free questions) through the app's own client, and a report
// without secrets in docs/measurements/ for the assistant to read afterwards.
//
//   node scripts/measure-tutor.js                      local mode: the Worker code runs here and calls Anthropic
//                                                      with your key (billed); variants as-is, effort-low,
//                                                      effort-medium and no-thinking (44 requests)
//   node scripts/measure-tutor.js --worker <address>   the deployed Worker, with the learner's access code; every
//                                                      request takes one of her messages of the day
//   node scripts/measure-tutor.js --rehearsal          no network and no real secret: a stand-in answers
//   options:  --level N        the level of the scene, 2..10 (default 2)
//             --variants a,b   local mode only: which variants to run (default: all, in the listed order)
//             --help
//
// The secret (the Anthropic key, or the access code) is typed into a hidden
// prompt in a terminal and nowhere else: no option, environment variable or
// file carries one; one shorter than 12 characters is refused, because its
// place in redacted text would give it away. Everything printed or written is
// redacted first. The report goes to docs/measurements/, also after Ctrl+C
// once requests were sent. Run it from PowerShell without redirecting its
// input. Exit code 0 when every turn got a reply, 1 otherwise.

import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker/src/index.js";
import { parseArgs } from "./measure/args.js";
import { ANTHROPIC_MESSAGES_URL, LOCAL_ORIGIN, createLocalTarget } from "./measure/local-target.js";
import { REHEARSAL_KEY, createRehearsalFetch } from "./measure/rehearsal.js";
import { createRemoteTarget, dailyLimitOf, runProbes, siteOriginOf } from "./measure/remote-target.js";
import { redact, renderVariant, reportFileName, totalsOf, writeReport } from "./measure/report.js";
import { MAX_ATTEMPTS, runConversation } from "./measure/run.js";
import { buildScenario, loadCourse } from "./measure/scenario.js";
import { SecretInputError, readSecret } from "./measure/secret-input.js";
import * as texts from "./measure/texts.js";
import { VARIANTS } from "./measure/variants.js";

/**
 * @typedef {{
 *   argv: string[],
 *   stdin: object, stdout: {write: (text: string) => unknown},
 *   clock: () => number, now: () => Date,
 *   fetch: typeof fetch,
 *   worker: {fetch: (request: Request, env: object, ctx: object) => Promise<Response>},
 *   fs: {readFileSync: Function, mkdirSync: Function, writeFileSync: Function},
 *   root: string,
 *   randomCode: () => string,
 *   nodeVersion?: string,
 *   timeLimitMs?: number,
 *   onInterrupt?: (handler: () => void) => () => void,
 *   exit?: (code: number) => void,
 * }} Deps
 *   `stdin`/`stdout` like process.stdin/stdout; `clock` milliseconds for durations, `now` the wall clock for
 *   the report; `fetch` the real fetch; `worker` the default export of worker/src/index.js; `root` the repository;
 *   `onInterrupt` calls the handler on Ctrl+C and returns how to stop listening; `exit` ends the process
 */

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const REPORT_FOLDER = ["docs", "measurements"];
const RANDOM_CODE_BYTES = 24;
const PROMPTS = Object.freeze({ local: texts.PROMPT_API_KEY, rehearsal: texts.PROMPT_REHEARSAL, worker: texts.PROMPT_ACCESS_CODE });
/** Shorter secrets would be found inside ordinary text, and the place of [скрыто] would give them away. */
const MIN_SECRET_LENGTH = 12;
/** What an Anthropic key can hold: printable ASCII, no space. A header cannot carry anything else. */
const KEY_CHARACTERS = /^[\x21-\x7e]+$/;

const usage = () => texts.usageText(VARIANTS);

/** The access code of a local run: random, made for the run, in base64url. */
export const makeRunCode = () => randomBytes(RANDOM_CODE_BYTES).toString("base64url");

/** The tool's one way to print: every line passes redaction with the secrets known so far. */
function createConsole(stdout) {
  const secrets = [];
  return {
    secrets,
    keep: (secret) => void secrets.push(secret),
    line: (text = "") => void stdout.write(`${redact(String(text), secrets)}\n`),
  };
}

function bannerOf(options) {
  if (options.mode === "worker") return texts.bannerWorker(options.origin);
  return options.mode === "rehearsal" ? texts.BANNER_REHEARSAL : texts.BANNER_LOCAL;
}

/** Why a typed value cannot be used, or null. The rehearsal's word is never used, so anything goes there. */
function secretProblem(mode, value) {
  if (mode === "rehearsal") return null;
  if (value.length < MIN_SECRET_LENGTH) return texts.secretTooShort(MIN_SECRET_LENGTH);
  if (mode === "local" && !KEY_CHARACTERS.test(value)) return texts.KEY_BAD_CHARACTERS;
  return null;
}

/**
 * The hidden prompt. Returns the value, or null after saying why there is none.
 * A secret is kept for redaction; the rehearsal's word is not a secret: it goes nowhere.
 */
async function askSecret(mode, deps, out) {
  let value;
  try {
    value = await readSecret({ stdin: deps.stdin, stdout: deps.stdout, prompt: PROMPTS[mode] });
  } catch (error) {
    if (!(error instanceof SecretInputError)) throw error;
    out.line(error.message);
    return null;
  }
  const problem = secretProblem(mode, value);
  if (problem) {
    out.line(problem);
    return null;
  }
  if (mode !== "rehearsal") out.keep(value);
  out.line(texts.secretAccepted(value.length));
  return value;
}

/** The target of the run and what the report says about it. */
function targetOf({ options, secret, prepared, deps, out }) {
  const { siteOrigin, dailyLimit } = prepared;
  if (options.mode === "worker") {
    const target = createRemoteTarget({ origin: options.origin, siteOrigin, accessCode: secret, fetchFn: deps.fetch });
    return { target, info: { kind: "deployed", origin: options.origin, siteOrigin } };
  }
  const accessCode = deps.randomCode();
  out.keep(accessCode);
  const rehearsal = options.mode === "rehearsal";
  const realFetch = rehearsal ? createRehearsalFetch() : deps.fetch;
  const apiKey = rehearsal ? REHEARSAL_KEY : secret;
  const target = createLocalTarget({ worker: deps.worker, realFetch, apiKey, accessCode, dailyLimit });
  const upstream = rehearsal ? "rehearsal stand-in, no network" : ANTHROPIC_MESSAGES_URL;
  return { target, info: { kind: "in-process", worker: "worker/src/index.js", origin: LOCAL_ORIGIN, upstream } };
}

/** Worker mode's probes, printed. Returns them and whether the address answers as the tutor's Worker. */
async function probe({ options, siteOrigin, deps, out }) {
  const probes = await runProbes({ origin: options.origin, siteOrigin, fetchFn: deps.fetch, wrongCode: deps.randomCode() });
  out.line();
  out.line(texts.PROBES_HEADER);
  for (const result of probes) {
    out.line(texts.probeLine(result));
    if (result.cloudflareBlock) out.line(texts.CLOUDFLARE_BLOCK);
  }
  const isWorker = probes[0]?.ok === true;
  if (!isWorker) out.line(texts.NOT_A_WORKER);
  return { probes, isWorker };
}

const progressOf = (record) =>
  texts.progressLine({ kind: record.kind, index: record.index, attempt: record.attempt, ok: record.client.ok, code: record.client.errorCode, totalMs: record.timing.totalMs });

/**
 * Every variant in turn: its head line when it starts, a line per attempt as
 * it ends, its table and totals when it is done. `live.runs` holds what was
 * measured so far, for a report after Ctrl+C.
 */
async function runVariants({ options, scenario, target, deps, out, live }) {
  for (const variant of options.variants) {
    const run = { variant, attempts: [], complete: false };
    live.runs = [...live.runs, run];
    out.line();
    out.line(texts.variantHead(variant));
    const onAttempt = (record) => {
      run.attempts = [...run.attempts, record];
      out.line(progressOf(record));
    };
    const { attempts, complete } = await runConversation({ scenario, target, variant, clock: deps.clock, timeLimitMs: deps.timeLimitMs, onAttempt });
    Object.assign(run, { attempts, complete });
    out.line();
    renderVariant({ variant, attempts }).slice(1).forEach((line) => out.line(line));
  }
}

/** The report's data, in the order of the brief. */
function reportData({ options, scenario, info, probes, runs, startedAt, deps }) {
  return {
    tool: "measure-tutor",
    version: 1,
    startedAt: startedAt.toISOString(),
    finishedAt: deps.now().toISOString(),
    mode: options.mode === "worker" ? "worker" : "local",
    rehearsal: options.mode === "rehearsal",
    node: deps.nodeVersion ?? process.version,
    levelId: scenario.levelId,
    target: info,
    probes,
    variants: runs.map(({ variant, attempts }) => ({ ...variant, attempts, totals: totalsOf(attempts) })),
  };
}

/** Writes the report and says where. Returns false when it could not be written. */
function saveReport({ data, options, startedAt, deps, out }) {
  try {
    const name = reportFileName(startedAt, options.mode);
    const path = writeReport({ dir: join(deps.root, ...REPORT_FOLDER), name, data, fs: deps.fs, secrets: out.secrets });
    out.line();
    out.line(texts.reportLine(path));
    out.line(texts.NO_SECRETS_IN_REPORT);
    return true;
  } catch (error) {
    out.line(texts.reportFailed(error?.message ?? String(error)));
    return false;
  }
}

/** The course, the scenario, the daily limit, and in worker mode the site origin, read before anything is asked. */
async function prepare(options, deps) {
  const readText = (path) => deps.fs.readFileSync(path, "utf8");
  const scenario = buildScenario(await loadCourse({ siteDir: join(deps.root, "site"), readText }), options.level);
  const wrangler = readText(join(deps.root, "worker", "wrangler.toml"));
  const siteOrigin = options.mode === "worker" ? siteOriginOf(wrangler) : null;
  return { scenario, siteOrigin, dailyLimit: dailyLimitOf(wrangler) };
}

/** The banner, what the run costs in requests, and in worker mode what it costs the learner. */
function printBanner(options, prepared, out) {
  const requests = prepared.scenario.turns.length * options.variants.length;
  out.line(bannerOf(options));
  out.line(texts.requestsNotice(requests, requests * MAX_ATTEMPTS));
  if (options.mode === "worker") out.line(texts.quotaNotice(prepared.dailyLimit));
}

/** Listens for Ctrl+C while requests may be sent; the handler runs once. Returns how to stop listening. */
function onInterruptOnce(deps, handler) {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    handler();
  };
  return deps.onInterrupt ? deps.onInterrupt(once) : () => {};
}

/** One run after the options were accepted. Returns the exit code. */
async function measure(options, deps, out) {
  const startedAt = deps.now();
  const prepared = await prepare(options, deps);
  printBanner(options, prepared, out);
  const secret = await askSecret(options.mode, deps, out);
  if (secret === null) return 1;
  const { target, info } = targetOf({ options, secret, prepared, deps, out });
  const { scenario } = prepared;
  const live = { probes: null, runs: [] };
  const save = () => saveReport({ data: reportData({ options, scenario, info, probes: live.probes, runs: live.runs, startedAt, deps }), options, startedAt, deps, out });
  const stopListening = onInterruptOnce(deps, () => {
    out.line();
    out.line(texts.CANCELLED);
    save();
    deps.exit?.(1);
  });
  try {
    const checked = options.mode === "worker" ? await probe({ options, siteOrigin: prepared.siteOrigin, deps, out }) : { probes: null, isWorker: true };
    live.probes = checked.probes;
    if (checked.isWorker) await runVariants({ options, scenario, target, deps, out, live });
    const saved = save();
    return saved && checked.isWorker && live.runs.every((run) => run.complete) ? 0 : 1;
  } finally {
    stopListening();
  }
}

/**
 * The command line.
 * @param {Deps} deps everything from outside: the terminal, the clocks, the real fetch, the Worker, the files
 * @returns {Promise<number>} the exit code
 */
export async function main(deps) {
  const out = createConsole(deps.stdout);
  const parsed = parseArgs(deps.argv);
  if (parsed.kind === "help") {
    out.line(usage());
    return 0;
  }
  if (parsed.kind === "error") {
    out.line(parsed.message);
    out.line(usage());
    return 1;
  }
  try {
    return await measure(parsed.options, deps, out);
  } catch (error) {
    out.line(texts.runFailed(error?.message ?? String(error)));
    return 1;
  }
}

/** The real things, for a run from the command line. */
function realDeps() {
  const realFetch = globalThis.fetch;
  return {
    argv: process.argv.slice(2),
    stdin: process.stdin,
    stdout: process.stdout,
    clock: () => performance.now(),
    now: () => new Date(),
    fetch: (url, init) => realFetch(url, init),
    worker,
    fs: nodeFs,
    root: ROOT,
    randomCode: makeRunCode,
    nodeVersion: process.version,
    onInterrupt: (handler) => {
      process.once("SIGINT", handler);
      return () => process.off("SIGINT", handler);
    },
    // Exit once what was written has reached the console (on Windows a terminal is written asynchronously).
    exit: (code) => {
      process.exitCode = code;
      process.stdout.write("", () => process.exit(code));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(realDeps()).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stdout.write(`${redact(texts.runFailed(error?.message ?? String(error)))}\n`);
      process.exitCode = 1;
    },
  );
}
