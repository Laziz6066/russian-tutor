// A real-call measurement of the tutor: one scripted conversation (a scene at
// level L, then two free questions) through the app's own client, and a report
// without secrets in docs/measurements/ for the assistant to read afterwards.
//
//   node scripts/measure-tutor.js                      local mode: the Worker code runs here, with your key;
//                                                      variants as-is and no-thinking
//   node scripts/measure-tutor.js --worker <address>   the deployed Worker, with the learner's access code
//   node scripts/measure-tutor.js --rehearsal          no network and no real secret: a stand-in answers
//   options:  --level N        the level of the scene, 2..10 (default 2)
//             --variants a,b   local mode only: which variants to run (default: all, in the listed order)
//             --help
//
// The secret (the Anthropic key, or the access code) is typed into a hidden
// prompt in a terminal and nowhere else: no option, environment variable or
// file carries one. Everything printed or written is redacted first. Run it
// from PowerShell without redirecting its input. Exit code 0 when every turn
// got a reply, 1 otherwise.

import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker/src/index.js";
import { parseArgs } from "./measure/args.js";
import { ANTHROPIC_MESSAGES_URL, LOCAL_ORIGIN, createLocalTarget } from "./measure/local-target.js";
import { createRehearsalFetch } from "./measure/rehearsal.js";
import { createRemoteTarget, runProbes, siteOriginOf } from "./measure/remote-target.js";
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
 * }} Deps
 *   `stdin`/`stdout` like process.stdin/stdout; `clock` milliseconds for durations, `now` the wall clock for
 *   the report; `fetch` the real fetch; `worker` the default export of worker/src/index.js; `root` the repository
 */

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const REPORT_FOLDER = ["docs", "measurements"];
const RANDOM_CODE_BYTES = 24;
const PROMPTS = Object.freeze({ local: texts.PROMPT_API_KEY, rehearsal: texts.PROMPT_REHEARSAL, worker: texts.PROMPT_ACCESS_CODE });

const usage = () => texts.usageText(VARIANTS.map((variant) => variant.name));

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

/** The hidden prompt. Returns the value, or null after saying why there is none. */
async function askSecret(mode, deps, out) {
  try {
    const value = await readSecret({ stdin: deps.stdin, stdout: deps.stdout, prompt: PROMPTS[mode] });
    out.keep(value);
    out.line(texts.secretAccepted(value.length));
    return value;
  } catch (error) {
    if (!(error instanceof SecretInputError)) throw error;
    out.line(error.message);
    return null;
  }
}

/** The target of the run and what the report says about it. */
function targetOf({ options, secret, siteOrigin, deps, out }) {
  if (options.mode === "worker") {
    const target = createRemoteTarget({ origin: options.origin, siteOrigin, accessCode: secret, fetchFn: deps.fetch });
    return { target, info: { kind: "deployed", origin: options.origin, siteOrigin } };
  }
  const accessCode = deps.randomCode();
  out.keep(accessCode);
  const rehearsal = options.mode === "rehearsal";
  const realFetch = rehearsal ? createRehearsalFetch() : deps.fetch;
  const target = createLocalTarget({ worker: deps.worker, realFetch, apiKey: secret, accessCode });
  const upstream = rehearsal ? "rehearsal stand-in, no network" : ANTHROPIC_MESSAGES_URL;
  return { target, info: { kind: "in-process", worker: "worker/src/index.js", origin: LOCAL_ORIGIN, upstream } };
}

/** Worker mode's probes, printed. Returns them and whether the address answers as the tutor's Worker. */
async function probe({ options, siteOrigin, deps, out }) {
  const probes = await runProbes({ origin: options.origin, siteOrigin, fetchFn: deps.fetch, wrongCode: deps.randomCode() });
  out.line();
  out.line(texts.PROBES_HEADER);
  probes.forEach((result) => out.line(texts.probeLine(result)));
  const isWorker = probes[0]?.ok === true;
  if (!isWorker) out.line(texts.NOT_A_WORKER);
  return { probes, isWorker };
}

/** Every variant in turn; each one's block is printed when it is done. */
async function runVariants({ options, scenario, target, deps, out }) {
  const runs = [];
  for (const variant of options.variants) {
    const { attempts, complete } = await runConversation({ scenario, target, variant, clock: deps.clock, timeLimitMs: deps.timeLimitMs });
    out.line();
    renderVariant({ variant, attempts }).forEach((line) => out.line(line));
    runs.push({ variant, attempts, complete });
  }
  return runs;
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
    const path = writeReport({ dir: join(deps.root, ...REPORT_FOLDER), name, data: redact(data, out.secrets), fs: deps.fs, secrets: out.secrets });
    out.line();
    out.line(texts.reportLine(path));
    out.line(texts.NO_SECRETS_IN_REPORT);
    return true;
  } catch (error) {
    out.line(texts.reportFailed(error?.message ?? String(error)));
    return false;
  }
}

/** The course and the scenario, and in worker mode the site origin, read before anything is asked. */
async function prepare(options, deps) {
  const readText = (path) => deps.fs.readFileSync(path, "utf8");
  const scenario = buildScenario(await loadCourse({ siteDir: join(deps.root, "site"), readText }), options.level);
  const siteOrigin = options.mode === "worker" ? siteOriginOf(readText(join(deps.root, "worker", "wrangler.toml"))) : null;
  return { scenario, siteOrigin };
}

/** One run after the options were accepted. Returns the exit code. */
async function measure(options, deps, out) {
  const startedAt = deps.now();
  const { scenario, siteOrigin } = await prepare(options, deps);
  const requests = scenario.turns.length * options.variants.length;
  out.line(bannerOf(options));
  out.line(texts.requestsNotice(requests, requests * MAX_ATTEMPTS));
  const secret = await askSecret(options.mode, deps, out);
  if (secret === null) return 1;
  const { target, info } = targetOf({ options, secret, siteOrigin, deps, out });
  const checked = options.mode === "worker" ? await probe({ options, siteOrigin, deps, out }) : { probes: null, isWorker: true };
  const runs = checked.isWorker ? await runVariants({ options, scenario, target, deps, out }) : [];
  const data = reportData({ options, scenario, info, probes: checked.probes, runs, startedAt, deps });
  const saved = saveReport({ data, options, startedAt, deps, out });
  return saved && checked.isWorker && runs.every((run) => run.complete) ? 0 : 1;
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
    randomCode: () => randomBytes(RANDOM_CODE_BYTES).toString("base64url"),
    nodeVersion: process.version,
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
