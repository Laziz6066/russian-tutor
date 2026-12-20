// Boot-time loading of the whole course: the level index plus all level
// files, each checked with validateLevel. A level that fails the check is
// replaced by a closed stub, so the map still draws every station.
// The ?dev=1 switch (all levels open) exists only on a local server.

import { ContentFormatError, loadLevel, loadLevelIndex, validateLevel } from "./content.js";

/** @typedef {import("./content.js").Level} Level */
/**
 * A level that could not be used: closed, no lessons, `invalid: true`.
 * @typedef {Level & {invalid?: true}} MapLevel
 */

const DEV_HOSTS = ["localhost", "127.0.0.1"];

/**
 * True only for `?dev=1` on localhost / 127.0.0.1. On the published site the
 * flag does nothing, so the learner can never open unchecked levels.
 * @param {{hostname: string, search: string}} location
 * @returns {boolean}
 */
export function isDevRequest(location) {
  if (!DEV_HOSTS.includes(location.hostname)) return false;
  return new URLSearchParams(location.search).get("dev") === "1";
}

/** @returns {MapLevel} */
function closedStub(entry) {
  return {
    id: entry.id,
    titleUz: entry.titleUz,
    titleRu: entry.titleRu,
    approved: false,
    goalUz: "",
    lessons: [],
    invalid: true,
  };
}

/** Validation errors of a loaded level, including "file does not match the index". */
function levelErrors(entry, level) {
  const errors = validateLevel(level);
  if (level.id !== entry.id) {
    errors.push(`level: "id" is ${level.id} but the index lists ${entry.file} as level ${entry.id}`);
  }
  return errors;
}

/**
 * Loads one level file. A content bug in the file (broken JSON, not an
 * object) is returned as `{errors}` so that level alone stays closed; network
 * and HTTP failures are thrown.
 * @returns {Promise<{level: any}|{errors: string[]}>}
 */
async function fetchLevel(entry, fetchFn) {
  try {
    return { level: await loadLevel(entry, fetchFn) };
  } catch (error) {
    if (error instanceof ContentFormatError) return { errors: [error.message] };
    throw error;
  }
}

/**
 * Loads the index and every level file. A fetch failure (network, HTTP,
 * levels.json itself) rejects, and the caller shows a retry card. A single
 * level that is broken (fails validation, bad JSON, not an object) does not
 * take the app down: it becomes a closed stub and its errors are returned in
 * `problems`.
 * @param {typeof fetch} fetchFn
 * @param {{dev?: boolean}} [options] dev: treat every valid level as approved
 * @returns {Promise<{levels: MapLevel[], problems: {levelId: number, errors: string[]}[]}>}
 */
export async function loadAllLevels(fetchFn, { dev = false } = {}) {
  const entries = await loadLevelIndex(fetchFn);
  const fetched = await Promise.all(entries.map((entry) => fetchLevel(entry, fetchFn)));
  const problems = [];
  const levels = entries.map((entry, i) => {
    const errors = fetched[i].errors ?? levelErrors(entry, fetched[i].level);
    if (errors.length > 0) {
      problems.push({ levelId: entry.id, errors });
      return closedStub(entry);
    }
    return dev ? { ...fetched[i].level, approved: true } : fetched[i].level;
  });
  levels.sort((a, b) => a.id - b.id);
  return { levels, problems };
}
