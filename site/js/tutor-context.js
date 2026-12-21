// What the tutor screen needs to know about the learner and the page. Pure:
// no DOM, no storage, nothing is changed.
//
//   sceneLevels      the levels she may practise as a scene
//   askLevelId       the level number sent with a free question
//   knownWordsFor    the Russian words she has learned (sent to the Worker)
//   resolveWorkerUrl the Worker address, with the local override for testing

import { WORKER_URL } from "./config.js";
import { toLevelMeta } from "./content.js";
import { isDevRequest } from "./load-levels.js";
import { levelStars } from "./progress.js";

/** Level 1 is the alphabet: it has no scene. */
const MIN_SCENE_LEVEL = 2;
const MAX_SCENE_LEVEL = 10;
const MIN_LEVEL = 1;
/** The Worker's limits for the word list (a bigger or odd one is refused whole). */
const MAX_KNOWN_WORDS = 150;
const MAX_WORD_CHARS = 40;
const WORD_PATTERN = /^[А-Яа-яЁё .,!?…\-—]+$/;
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

const isPassed = (state, lesson) => (state.lessons[lesson.id]?.stars ?? 0) >= 1;

/**
 * The levels 2..10 she can practise as a scene: approved, with every lesson
 * passed. On a dev request (`?dev=1`, local only) every level 2..10.
 * @param {import("./load-levels.js").MapLevel[]} levels
 * @param {import("./progress.js").ProgressState} state
 * @param {{dev?: boolean}} [options]
 * @returns {import("./load-levels.js").MapLevel[]}
 */
export function sceneLevels(levels, state, { dev = false } = {}) {
  return levels.filter(
    (level) =>
      level.id >= MIN_SCENE_LEVEL &&
      level.id <= MAX_SCENE_LEVEL &&
      (dev || (level.approved === true && levelStars(toLevelMeta(level), state) >= 1)),
  );
}

/**
 * The level number for a free question: the highest level in which she has
 * passed a lesson (1 when she has passed none).
 * @param {import("./load-levels.js").MapLevel[]} levels
 * @param {import("./progress.js").ProgressState} state
 * @returns {number}
 */
export function askLevelId(levels, state) {
  const reached = levels.filter((level) => level.lessons.some((lesson) => isPassed(state, lesson))).map((level) => level.id);
  return Math.max(MIN_LEVEL, ...reached);
}

/**
 * The Russian text of the items of her passed lessons, without repeats. At
 * most 150, from the most recent level backwards. Anything the Worker would
 * refuse (other characters, empty, over 40 letters) is left out here, so one
 * odd item cannot make every request fail.
 * @param {import("./load-levels.js").MapLevel[]} levels
 * @param {import("./progress.js").ProgressState} state
 * @returns {string[]}
 */
export function knownWordsFor(levels, state) {
  const words = new Set();
  const newestFirst = [...levels].sort((a, b) => b.id - a.id);
  for (const level of newestFirst) {
    for (const lesson of level.lessons.filter((entry) => isPassed(state, entry))) {
      for (const item of lesson.items) {
        const word = String(item.ru ?? "").trim();
        if (word.length >= 1 && word.length <= MAX_WORD_CHARS && WORD_PATTERN.test(word)) words.add(word);
        if (words.size >= MAX_KNOWN_WORDS) return [...words];
      }
    }
  }
  return [...words];
}

/** The origin of `value` if it is an http address on this computer, else null. */
function localOrigin(value) {
  try {
    const address = new URL(value);
    return address.protocol === "http:" && LOCAL_HOSTS.includes(address.hostname) ? address.origin : null;
  } catch {
    return null;
  }
}

/**
 * The Worker address. Only on a dev request (`?dev=1` on localhost) a
 * `?worker=http://localhost:PORT` parameter replaces it, and only with a
 * local address; anywhere else the parameter does nothing.
 * @param {{hostname: string, search: string}} location
 * @param {string} [configured]
 * @returns {string}
 */
export function resolveWorkerUrl(location, configured = WORKER_URL) {
  if (!isDevRequest(location)) return configured;
  const override = new URLSearchParams(location.search).get("worker");
  return (override === null ? null : localOrigin(override)) ?? configured;
}
