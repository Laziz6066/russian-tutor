// The scripted conversation of a measurement: a scene at level L, then two
// free questions. What is sent is what the app would send for a learner who
// has passed every lesson of levels 1..L: the known words come from the app's
// own knownWordsFor, the level of a question from its own askLevelId, and the
// course is read from site/content with the app's own loader.
//
//   loadCourse({ siteDir, readText }) -> Promise<levels>
//   progressUpTo(levels, L)           -> {lessons: {"<id>": {stars: 1}}}
//   buildScenario(levels, L)          -> {levelId, askLevelId, knownWords, turns}

import { join } from "node:path";
import { loadAllLevels } from "../../site/js/load-levels.js";
import { askLevelId, knownWordsFor } from "../../site/js/tutor-context.js";

/**
 * @typedef {"scene-open"|"scene-reply"|"scene-last"|"ask"} TurnKind
 * @typedef {{index: number, kind: TurnKind, mode: "scene"|"ask", levelId: number, text: string}} Turn
 *   `index` 1..11; `mode` is also the conversation the turn belongs to
 * @typedef {{levelId: number, askLevelId: number, knownWords: readonly string[], turns: readonly Turn[]}} Scenario
 */

/** The hidden first message of a scene (site/js/ui/tutor-scene.js sends the same). */
export const START = "START";

export const MIN_SCENE_LEVEL = 2;
export const MAX_SCENE_LEVEL = 10;
export const DEFAULT_LEVEL = 2;

/** Her answers in the scene. Line 4 has a mistake and line 6 is in Latin letters, so FIX: has work to do. */
export const LEARNER_LINES = Object.freeze([
  "Здравствуйте! Меня зовут Мадина.",
  "Хорошо, спасибо. А вы?",
  "Я из Ташкента.",
  "Я живу в Ташкент.",
  "Я немного говорю по-русски.",
  "Spasibo",
  "Я не понимаю. Повторите, пожалуйста.",
  "Спасибо! До свидания.",
]);

/** The free questions; the first is the example of the app's own hint. */
export const QUESTIONS = Object.freeze(["«Spasibo» nima degani?", "«Pozhaluysta» nima degani?"]);

const STAR = Object.freeze({ stars: 1 });

/**
 * Reads the course the way the app does (levels.json and every level file,
 * checked by validateLevel), from the files on disk.
 * @param {{siteDir: string, readText: (path: string) => string}} source `readText` reads a file as UTF-8
 * @returns {Promise<import("../../site/js/load-levels.js").MapLevel[]>}
 * @throws {Error} when a file cannot be read
 */
export async function loadCourse({ siteDir, readText }) {
  const fetchFromDisk = async (path) => new Response(readText(join(siteDir, path)), { status: 200 });
  const { levels } = await loadAllLevels(fetchFromDisk);
  return levels;
}

/**
 * The progress of a learner who has passed every lesson of levels 1..L once.
 * @param {{id: number, lessons: {id: string}[]}[]} levels
 * @param {number} levelId L
 * @returns {{lessons: Record<string, {stars: number}>}}
 */
export function progressUpTo(levels, levelId) {
  const lessons = levels.filter((level) => level.id <= levelId).flatMap((level) => level.lessons);
  return { lessons: Object.fromEntries(lessons.map((lesson) => [lesson.id, { ...STAR }])) };
}

const isSceneLevel = (value) => Number.isInteger(value) && value >= MIN_SCENE_LEVEL && value <= MAX_SCENE_LEVEL;

/** @returns {Turn[]} the scene: the opener, her answers 1..7, her 8th answer (which ends it) */
function sceneTurns(levelId) {
  const last = LEARNER_LINES.length - 1;
  return [
    { index: 1, kind: "scene-open", mode: "scene", levelId, text: START },
    ...LEARNER_LINES.map((text, at) => ({ index: at + 2, kind: at === last ? "scene-last" : "scene-reply", mode: "scene", levelId, text })),
  ];
}

/**
 * The conversation of one measurement.
 * @param {import("../../site/js/load-levels.js").MapLevel[]} levels the course (loadCourse)
 * @param {number} levelId the level of the scene, 2..10
 * @returns {Scenario} frozen
 * @throws {RangeError} when `levelId` is not a whole number from 2 to 10
 */
export function buildScenario(levels, levelId) {
  if (!isSceneLevel(levelId)) throw new RangeError(`buildScenario: the scene level must be ${MIN_SCENE_LEVEL}..${MAX_SCENE_LEVEL}`);
  const state = progressUpTo(levels, levelId);
  const askLevel = askLevelId(levels, state);
  const firstAsk = LEARNER_LINES.length + 2;
  const askTurns = QUESTIONS.map((text, at) => ({ index: firstAsk + at, kind: "ask", mode: "ask", levelId: askLevel, text }));
  const turns = [...sceneTurns(levelId), ...askTurns].map((turn) => Object.freeze(turn));
  return Object.freeze({
    levelId,
    askLevelId: askLevel,
    knownWords: Object.freeze(knownWordsFor(levels, state)),
    turns: Object.freeze(turns),
  });
}
