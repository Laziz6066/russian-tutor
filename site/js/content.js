// Lesson content: loading the level JSON files and checking their shape.
// validateLevel never throws; it returns readable error strings that name the
// lesson and item, so a content author can fix the file.
//
//   Level    {id 1..10, titleUz, titleRu, approved, goalUz, lessons: Lesson[4..6]}
//   Lesson   {id "<level>-<n>", titleUz, tipUz?, items: Item[], sentences: Sentence[]}
//   Item     {id "<level>-<latin-slug>", kind "letter"|"word"|"phrase", ru, uz, tr,
//             noteUz?, sound + example {ru, uz, tr} (letters only, required there)}
//   Sentence {ru, uz, words: string[]}
//
// `tr` is the Uzbek-Latin transliteration with the stressed syllable in
// capitals ("voDA"). Paths are relative: the site is served from a sub-path
// on GitHub Pages.

import { MAX_EXERCISES, PAIR_SEPARATOR } from "./exercises.js";

/** @typedef {import("./progress.js").LevelMeta} LevelMeta */
/**
 * @typedef {Object} Item
 * @property {string} id
 * @property {"letter"|"word"|"phrase"} kind
 * @property {string} ru
 * @property {string} uz
 * @property {string} tr
 * @property {string} [noteUz]
 * @property {string} [sound]
 * @property {{ru: string, uz: string, tr: string}} [example]
 */
/** @typedef {{ru: string, uz: string, words: string[]}} Sentence */
/** @typedef {{id: string, titleUz: string, tipUz?: string, items: Item[], sentences: Sentence[]}} Lesson */
/** @typedef {{id: number, titleUz: string, titleRu: string, approved: boolean, goalUz: string, lessons: Lesson[]}} Level */
/** @typedef {{id: number, file: string, titleUz: string, titleRu: string}} LevelIndexEntry */

const MIN_LEVEL_ID = 1;
const MAX_LEVEL_ID = 10;
const MIN_LESSONS = 4;
const MAX_LESSONS = 6;
/** More items than this and the 12 exercises of a lesson cannot cover them all. */
const MAX_LESSON_ITEMS = 8;
const ITEM_KINDS = ["letter", "word", "phrase"];
const INDEX_PATH = "content/levels.json";

const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN_SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
/** Uzbek text uses the plain ASCII apostrophe (o', g'), never these. */
const WRONG_APOSTROPHE = /[\u02bb\u02bc\u2018\u2019\u00b4`]/;
const FINAL_PUNCTUATION = /[.!?\u2026]+$/u;

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const isLevelId = (value) => Number.isInteger(value) && value >= MIN_LEVEL_ID && value <= MAX_LEVEL_ID;
const stripFinalPunctuation = (text) => text.trim().replace(FINAL_PUNCTUATION, "").trim();

/**
 * Checks that `obj[field]` is a non-empty string.
 * @returns {boolean} true when it is
 */
function checkText(obj, field, fail) {
  if (isText(obj[field])) return true;
  fail(`"${field}" must be a non-empty string`);
  return false;
}

/** Like checkText, plus the ASCII-apostrophe rule. An absent optional field is fine. */
function checkUzbek(obj, field, fail, { optional = false } = {}) {
  if (optional && obj[field] === undefined) return false;
  if (!checkText(obj, field, fail)) return false;
  if (WRONG_APOSTROPHE.test(obj[field])) {
    fail(`"${field}" must use the ASCII apostrophe ' (not a typographic apostrophe or accent)`);
  }
  return true;
}

/** `ru` text must really be Russian (contain Cyrillic letters). */
function checkRussian(obj, field, fail) {
  if (checkText(obj, field, fail) && !CYRILLIC.test(obj[field])) {
    fail(`"${field}" must contain Cyrillic letters`);
  }
}

/** `tr` text must be Latin: a Cyrillic transliteration would be useless. */
function checkTransliteration(obj, fail) {
  if (checkUzbek(obj, "tr", fail) && CYRILLIC.test(obj.tr)) {
    fail('"tr" must be written in Latin letters');
  }
}

/** @param {any} example the `example` of a letter item */
function checkExample(example, fail) {
  if (!isObject(example)) {
    fail('"example" must be an object {ru, uz, tr}');
    return;
  }
  const inner = (message) => fail(`example ${message}`);
  checkRussian(example, "ru", inner);
  checkUzbek(example, "uz", inner);
  checkTransliteration(example, inner);
}

/** `id` of an item: level prefix, latin slug, unique in the level. */
function checkItemId(item, ctx, fail) {
  if (!checkText(item, "id", fail)) return;
  const prefix = `${ctx.levelId}-`;
  if (ctx.levelId !== null) {
    if (!item.id.startsWith(prefix)) {
      fail(`id must start with the level prefix "${prefix}"`);
    } else if (!LATIN_SLUG.test(item.id.slice(prefix.length))) {
      fail(`id must be the level prefix "${prefix}" followed by a latin slug (a-z, 0-9, hyphens)`);
    }
  }
  const firstLesson = ctx.itemLessons.get(item.id);
  if (firstLesson !== undefined) fail(`duplicate id (already used in lesson ${firstLesson})`);
  else ctx.itemLessons.set(item.id, ctx.lessonId);
}

/** `sound` and `example` are required on letters and not allowed on anything else. */
function checkLetterFields(item, fail) {
  if (item.kind === "letter") {
    checkUzbek(item, "sound", fail);
    if (item.example === undefined) fail('"example" is required on letters');
    else checkExample(item.example, fail);
    return;
  }
  if (item.sound !== undefined) fail('"sound" is only allowed on letters');
  if (item.example !== undefined) fail('"example" is only allowed on letters');
}

function checkItem(item, index, ctx) {
  const label = isObject(item) && isText(item.id) ? `"${item.id}"` : `#${index + 1}`;
  const fail = (message) => ctx.errors.push(`lesson ${ctx.lessonId}, item ${label}: ${message}`);
  if (!isObject(item)) {
    fail("must be an object");
    return;
  }
  checkItemId(item, ctx, fail);
  if (!ITEM_KINDS.includes(item.kind)) fail(`"kind" must be one of ${ITEM_KINDS.join(", ")}`);
  checkRussian(item, "ru", fail);
  checkUzbek(item, "uz", fail);
  checkTransliteration(item, fail);
  checkUzbek(item, "noteUz", fail, { optional: true });
  checkLetterFields(item, fail);
  for (const field of ["ru", "uz", "sound"]) {
    if (typeof item[field] === "string" && item[field].includes(PAIR_SEPARATOR)) {
      fail(`"${field}" must not contain "${PAIR_SEPARATOR}"`);
    }
  }
}

/** `words` must be non-empty strings that make up `ru` (final punctuation aside). */
function checkSentenceWords(sentence, fail) {
  const { words } = sentence;
  const valid = Array.isArray(words) && words.length > 0 && words.every(isText);
  if (!valid) {
    fail('"words" must be a non-empty list of non-empty strings');
    return;
  }
  if (isText(sentence.ru) && stripFinalPunctuation(words.join(" ")) !== stripFinalPunctuation(sentence.ru)) {
    fail(`"words" joined by spaces ("${words.join(" ")}") do not match "ru" ("${sentence.ru}")`);
  }
}

function checkSentence(sentence, index, ctx) {
  const fail = (message) => ctx.errors.push(`lesson ${ctx.lessonId}, sentence #${index + 1}: ${message}`);
  if (!isObject(sentence)) {
    fail("must be an object");
    return;
  }
  checkRussian(sentence, "ru", fail);
  checkUzbek(sentence, "uz", fail);
  checkSentenceWords(sentence, fail);
}

/** Lesson id: "<level>-<n>", unique in the level. */
function checkLessonId(lesson, ctx, fail) {
  if (!checkText(lesson, "id", fail)) return;
  if (ctx.levelId !== null && !new RegExp(`^${ctx.levelId}-\\d+$`).test(lesson.id)) {
    fail(`id must look like "${ctx.levelId}-<number>"`);
  }
  if (ctx.lessonIds.has(lesson.id)) fail("duplicate lesson id");
  ctx.lessonIds.add(lesson.id);
}

function checkLesson(lesson, index, shared) {
  const lessonId = isObject(lesson) && isText(lesson.id) ? lesson.id : `#${index + 1}`;
  const ctx = { ...shared, lessonId };
  const fail = (message) => shared.errors.push(`lesson ${lessonId}: ${message}`);
  if (!isObject(lesson)) {
    fail("must be an object");
    return;
  }
  checkLessonId(lesson, shared, fail);
  checkUzbek(lesson, "titleUz", fail);
  checkUzbek(lesson, "tipUz", fail, { optional: true });
  if (Array.isArray(lesson.items) && lesson.items.length > 0) {
    lesson.items.forEach((item, i) => checkItem(item, i, ctx));
  } else {
    fail('"items" must be a non-empty list');
  }
  if (Array.isArray(lesson.sentences)) {
    lesson.sentences.forEach((sentence, i) => checkSentence(sentence, i, ctx));
  } else {
    fail('"sentences" must be a list (it may be empty)');
  }
  checkLessonSize(lesson, fail);
}

/**
 * A lesson plays at most MAX_EXERCISES exercises: one per item, one per
 * sentence and one matching game. More material than that would leave some
 * items without any exercise.
 */
function checkLessonSize(lesson, fail) {
  const items = Array.isArray(lesson.items) ? lesson.items.length : 0;
  const sentences = Array.isArray(lesson.sentences) ? lesson.sentences.length : 0;
  if (items > MAX_LESSON_ITEMS) fail(`has ${items} items; at most ${MAX_LESSON_ITEMS} items are allowed`);
  if (items + sentences + 1 > MAX_EXERCISES) {
    fail(`has ${items} items and ${sentences} sentences; items + sentences + 1 must not exceed ${MAX_EXERCISES}`);
  }
}

function checkLevelFields(level, fail) {
  if (!isLevelId(level.id)) fail(`"id" (level id) must be an integer from ${MIN_LEVEL_ID} to ${MAX_LEVEL_ID}`);
  checkUzbek(level, "titleUz", fail);
  checkText(level, "titleRu", fail);
  if (typeof level.approved !== "boolean") fail('"approved" must be true or false');
  checkUzbek(level, "goalUz", fail);
}

/**
 * Checks a level against the schema. Never throws and never changes `level`.
 * @param {any} level
 * @returns {string[]} errors; empty means the level is valid
 */
export function validateLevel(level) {
  if (!isObject(level)) return ["level: must be an object"];
  const errors = [];
  checkLevelFields(level, (message) => errors.push(`level: ${message}`));
  const shared = {
    errors,
    levelId: isLevelId(level.id) ? level.id : null,
    itemLessons: new Map(),
    lessonIds: new Set(),
  };
  const { lessons } = level;
  if (!Array.isArray(lessons) || lessons.length < MIN_LESSONS || lessons.length > MAX_LESSONS) {
    const got = Array.isArray(lessons) ? lessons.length : typeof lessons;
    errors.push(`level: "lessons" must be a list of ${MIN_LESSONS} to ${MAX_LESSONS} lessons (got ${got})`);
  }
  if (Array.isArray(lessons)) lessons.forEach((lesson, i) => checkLesson(lesson, i, shared));
  return errors;
}

/**
 * The part of a level that progress rules need.
 * @param {Level} level
 * @returns {LevelMeta}
 */
export function toLevelMeta(level) {
  return {
    id: level.id,
    approved: level.approved === true,
    lessonIds: (level.lessons ?? []).map((lesson) => lesson.id),
  };
}

/**
 * Every item of the given levels by id, for review mode.
 * @param {Level[]} levels
 * @returns {Map<string, Item>}
 */
export function itemIndex(levels) {
  const index = new Map();
  for (const level of levels) {
    for (const lesson of level.lessons) {
      for (const item of lesson.items) index.set(item.id, item);
    }
  }
  return index;
}

/**
 * The file was fetched but is not usable content (not JSON, or not an
 * object). A content bug, unlike a network or HTTP failure.
 */
export class ContentFormatError extends Error {
  /** @param {string} message @param {ErrorOptions} [options] */
  constructor(message, options) {
    super(message, options);
    this.name = "ContentFormatError";
  }
}

/**
 * GET + JSON with a clear error for network failures, non-OK responses and
 * bodies that are not JSON (ContentFormatError).
 * @param {typeof fetch} fetchFn
 * @param {string} path
 * @returns {Promise<any>}
 */
async function fetchJson(fetchFn, path) {
  let response;
  try {
    response = await fetchFn(path);
  } catch (cause) {
    throw new Error(`Could not load ${path}: ${cause?.message ?? "network error"}`, { cause });
  }
  if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status})`);
  try {
    return await response.json();
  } catch (cause) {
    throw new ContentFormatError(`Could not load ${path}: the file is not valid JSON`, { cause });
  }
}

/**
 * @param {typeof fetch} fetchFn
 * @returns {Promise<LevelIndexEntry[]>}
 */
export async function loadLevelIndex(fetchFn) {
  const index = await fetchJson(fetchFn, INDEX_PATH);
  if (!Array.isArray(index)) throw new Error(`${INDEX_PATH} must contain a list of levels`);
  return index;
}

/**
 * @param {LevelIndexEntry} entry
 * @param {typeof fetch} fetchFn
 * @returns {Promise<Level>}
 */
export async function loadLevel(entry, fetchFn) {
  const path = `content/${entry.file}`;
  const level = await fetchJson(fetchFn, path);
  if (!isObject(level)) throw new ContentFormatError(`${path} must contain a level object`);
  return level;
}
