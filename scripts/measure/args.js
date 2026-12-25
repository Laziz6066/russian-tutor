// The options of scripts/measure-tutor.js. Pure: nothing is printed here.
//
//   parseArgs(argv) -> {kind: "help"} | {kind: "error", message} | {kind: "run", options}
//
// A secret is never an option: there is no option for the key or the code.

import { checkWorkerAddress } from "./remote-target.js";
import { DEFAULT_LEVEL, MAX_SCENE_LEVEL, MIN_SCENE_LEVEL } from "./scenario.js";
import {
  VARIANTS_WITH_WORKER,
  WORKER_AND_REHEARSAL,
  badLevel,
  extraArgument,
  missingValue,
  repeatedOption,
  unknownOption,
} from "./texts.js";
import { DEPLOYED_VARIANT, selectVariants } from "./variants.js";

/**
 * @typedef {{mode: "local"|"worker"|"rehearsal", level: number, variants: import("./variants.js").Variant[], origin: string|null}} Options
 *   `origin`: the Worker's origin in worker mode, else null
 */

const HELP = ["--help", "-h"];
const FLAGS = ["--rehearsal"];
const VALUED = ["--worker", "--level", "--variants"];

class UsageError extends Error {}

/** The raw options: name -> value (true for a flag). Throws UsageError. */
function collect(argv) {
  const given = new Map();
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (!arg.startsWith("-")) throw new UsageError(extraArgument(arg));
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg : arg.slice(0, equals);
    if (!FLAGS.includes(name) && !VALUED.includes(name)) throw new UsageError(unknownOption(arg));
    if (FLAGS.includes(name) && equals >= 0) throw new UsageError(unknownOption(arg));
    if (given.has(name)) throw new UsageError(repeatedOption(name));
    if (FLAGS.includes(name)) {
      given.set(name, true);
      continue;
    }
    const value = equals < 0 ? argv[(at += 1)] : arg.slice(equals + 1);
    if (value === undefined || value === "" || value.startsWith("--")) throw new UsageError(missingValue(name));
    given.set(name, value);
  }
  return given;
}

function levelOf(text) {
  if (text === undefined) return DEFAULT_LEVEL;
  const level = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(level >= MIN_SCENE_LEVEL && level <= MAX_SCENE_LEVEL)) throw new UsageError(badLevel(text));
  return level;
}

function variantsOf(csv) {
  try {
    return selectVariants(csv);
  } catch (error) {
    throw new UsageError(error.message);
  }
}

/** The options of a run, checked together. Throws UsageError. */
function optionsOf(given) {
  const address = given.get("--worker");
  if (address !== undefined && given.has("--rehearsal")) throw new UsageError(WORKER_AND_REHEARSAL);
  if (address !== undefined && given.has("--variants")) throw new UsageError(VARIANTS_WITH_WORKER);
  const level = levelOf(given.get("--level"));
  if (address === undefined) {
    return { mode: given.has("--rehearsal") ? "rehearsal" : "local", level, variants: variantsOf(given.get("--variants")), origin: null };
  }
  const { origin, problem } = checkWorkerAddress(address);
  if (problem) throw new UsageError(problem);
  return { mode: "worker", level, variants: [DEPLOYED_VARIANT], origin };
}

/**
 * @param {string[]} argv the arguments after the script's path
 * @returns {{kind: "help"}|{kind: "error", message: string}|{kind: "run", options: Options}} `message` is one Russian line
 */
export function parseArgs(argv) {
  if (argv.some((arg) => HELP.includes(arg))) return { kind: "help" };
  try {
    return { kind: "run", options: optionsOf(collect(argv)) };
  } catch (error) {
    if (error instanceof UsageError) return { kind: "error", message: error.message };
    throw error;
  }
}
