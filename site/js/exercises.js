// Exercise generator and answer checking. Pure: no DOM, no storage, no clock.
// The random source is injected (`rng`), so a lesson is reproducible in tests;
// Math.random is only the default.
//
// Exercise types:
//   letter-sound  letter -> pick its sound            (letters)
//   read          example word -> pick its `tr`       (letters)
//   choice-ru-uz  Russian -> pick the Uzbek           (words, phrases)
//   choice-uz-ru  Uzbek -> pick the Russian           (words, phrases)
//   listen        hear the Russian -> pick the Uzbek  (words, phrases; voice only)
//   type          Uzbek -> type the Russian           (short words)
//   pairs         match Russian with Uzbek            (answer: ["ru=uz", ...])
//   build         put the words of a sentence in order (answer: string[])

/** @typedef {import("./content.js").Item} Item */
/**
 * @typedef {Object} Exercise
 * @property {string} type
 * @property {string} [itemId]
 * @property {string} prompt            text to show; "" for `listen` and `pairs`
 * @property {string|string[]} answer
 * @property {string[]} [options]       choices, or the word bank of `build`
 * @property {string} [speak]           Russian text to read aloud (only with voice)
 */

/** Most exercises in one lesson; content.js sizes lessons to fit it. */
export const MAX_EXERCISES = 12;
const MAX_REVIEW = 3;
const MAX_TYPED = 2;
const MAX_TYPED_LETTERS = 8;
const OPTION_COUNT = 4;
const MIN_OPTIONS = 2;
const MIN_PAIRS = 4;
const MAX_PAIRS = 5;
/** Joins the two halves of a pair in a `pairs` answer: "ru=uz". */
export const PAIR_SEPARATOR = "=";
const SHUFFLE_ATTEMPTS = 5;

/** Ignored when comparing answers: ASCII and typographic quotes and dashes too. */
const IGNORED_PUNCTUATION = /[.,!?;:\u00ab\u00bb"\u201c\u201d\u201e\u2013\u2014\u2026-]/g;
const LATIN_LETTER = /\p{Script=Latin}/u;

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isWordLike = (item) => item.kind !== "letter";
const isLetterWithSound = (item) => item.kind === "letter" && isText(item.sound);
const isLetterWithExample = (item) =>
  item.kind === "letter" && isText(item.example?.ru) && isText(item.example?.tr);

/**
 * Comparison form of a text: lower case, "yo" folded into "ye", the listed
 * punctuation removed, spaces collapsed and trimmed.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  return String(text)
    .normalize("NFC")
    .toLowerCase()
    .replace(/\u0451/g, "\u0435")
    .replace(IGNORED_PUNCTUATION, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True if the text has a Latin letter: the learner typed Uzbek or English on
 * the Latin keyboard instead of Russian.
 * @param {string} text
 * @returns {boolean}
 */
export function hasLatin(text) {
  return LATIN_LETTER.test(String(text));
}

/** `pairs`: every attempt is a right pair and every right pair was matched. */
function checkPairs(answer, response) {
  if (!Array.isArray(response) || !Array.isArray(answer)) return false;
  const right = new Set(answer);
  return response.every((attempt) => right.has(attempt)) && answer.every((pair) => response.includes(pair));
}

/** `build`: the words in the right order. */
function checkBuild(answer, response) {
  if (!Array.isArray(response) || !Array.isArray(answer)) return false;
  return normalize(response.join(" ")) === normalize(answer.join(" "));
}

/**
 * Is the response right? Never throws: a response of the wrong shape is wrong.
 * @param {Exercise} exercise
 * @param {string|string[]} response
 * @returns {boolean}
 */
export function checkAnswer(exercise, response) {
  if (exercise.type === "pairs") return checkPairs(exercise.answer, response);
  if (exercise.type === "build") return checkBuild(exercise.answer, response);
  if (typeof response !== "string" || typeof exercise.answer !== "string") return false;
  return normalize(response) === normalize(exercise.answer);
}

/** @returns {any[]} a shuffled copy (Fisher-Yates driven by `rng`) */
function shuffled(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * The answer plus up to 3 distractors, shuffled. Distractors are taken tier
 * by tier (lesson first, then the rest), skipping the owner of the answer and
 * texts that look the same after normalize().
 * @returns {string[]|null} null if fewer than 2 options exist
 */
function pickOptions({ answer, ownerId, tiers, read }, rng) {
  const seen = new Set([normalize(answer)]);
  const distractors = [];
  for (const tier of tiers) {
    for (const candidate of shuffled(tier, rng)) {
      if (distractors.length >= OPTION_COUNT - 1) break;
      const text = candidate.id === ownerId ? undefined : read(candidate);
      if (!isText(text) || seen.has(normalize(text))) continue;
      seen.add(normalize(text));
      distractors.push(text);
    }
  }
  if (distractors.length + 1 < MIN_OPTIONS) return null;
  return shuffled([answer, ...distractors], rng);
}

/**
 * How each choice exercise reads an item. `applies` also decides which
 * candidates may be distractors, so a distractor is always the same kind of
 * text as the answer (sound vs sound, Uzbek vs Uzbek, tr vs tr).
 */
const CHOICES = {
  "letter-sound": {
    applies: isLetterWithSound,
    prompt: (item) => item.ru,
    answer: (item) => item.sound,
    speak: (item) => item.ru,
  },
  read: {
    applies: isLetterWithExample,
    prompt: (item) => item.example.ru,
    answer: (item) => item.example.tr,
    speak: (item) => item.example.ru,
  },
  "choice-ru-uz": {
    applies: isWordLike,
    prompt: (item) => item.ru,
    answer: (item) => item.uz,
    speak: (item) => item.ru,
  },
  "choice-uz-ru": {
    applies: isWordLike,
    prompt: (item) => item.uz,
    answer: (item) => item.ru,
  },
  listen: {
    applies: isWordLike,
    prompt: () => "",
    answer: (item) => item.uz,
    speak: (item) => item.ru,
    needsVoice: true,
  },
};

/** @returns {Exercise|null} null if the item does not fit or has too few options */
function makeChoice(type, item, ctx) {
  const spec = CHOICES[type];
  if (!spec.applies(item) || (spec.needsVoice && !ctx.hasVoice)) return null;
  const answer = spec.answer(item);
  const options = pickOptions(
    {
      answer,
      ownerId: item.id,
      tiers: ctx.tiers,
      read: (candidate) => (spec.applies(candidate) ? spec.answer(candidate) : undefined),
    },
    ctx.rng,
  );
  if (options === null) return null;
  const exercise = { type, itemId: item.id, prompt: spec.prompt(item), answer, options };
  return ctx.hasVoice && spec.speak ? { ...exercise, speak: spec.speak(item) } : exercise;
}

/** Short Russian words can be typed on a phone keyboard. */
function isTypeable(item) {
  const letters = item.ru.match(/\p{L}/gu) ?? [];
  return item.kind === "word" && letters.length <= MAX_TYPED_LETTERS;
}

const makeTyped = (item) => ({ type: "type", itemId: item.id, prompt: item.uz, answer: item.ru });

/** Types of the second and third practice of an item; voice alternates by position. */
function secondaryTypes(item, index, hasVoice) {
  if (item.kind === "letter") return ["read"];
  return hasVoice && index % 2 === 1 ? ["listen", "choice-uz-ru"] : ["choice-uz-ru", "listen"];
}

/**
 * Practice of the lesson's own items in layers, so that a short list covers
 * every item once before anything is repeated: recognition first, then
 * typing, then the other directions.
 * @returns {Exercise[]} at most `slots` exercises
 */
function buildItemExercises(items, slots, ctx) {
  const order = shuffled(items, ctx.rng);
  const typed = new Set(order.filter(isTypeable).slice(0, MAX_TYPED));
  const secondary = order.map((item, index) => secondaryTypes(item, index, ctx.hasVoice));
  const layers = [
    order.map((item) => makeChoice(item.kind === "letter" ? "letter-sound" : "choice-ru-uz", item, ctx)),
    order.filter((item) => typed.has(item)).map(makeTyped),
    order.map((item, i) => (secondary[i][0] ? makeChoice(secondary[i][0], item, ctx) : null)),
    order.map((item, i) => (secondary[i][1] ? makeChoice(secondary[i][1], item, ctx) : null)),
  ];
  return layers.flat().filter(Boolean).slice(0, Math.max(0, slots));
}

/** Up to 3 review items, each as a recognition exercise; items of this lesson are skipped. */
function buildReviewExercises(reviewItems, lessonItems, limit, ctx) {
  const skip = new Set(lessonItems.map((item) => item.id));
  const exercises = [];
  for (const item of reviewItems) {
    if (exercises.length >= limit) break;
    if (skip.has(item.id)) continue;
    skip.add(item.id);
    const exercise = makeChoice(item.kind === "letter" ? "letter-sound" : "choice-ru-uz", item, ctx);
    if (exercise) exercises.push(exercise);
  }
  return exercises;
}

/**
 * Review mode: one recognition exercise per due item, in the given order
 * (letters: pick the sound, words and phrases: pick the Uzbek). Distractors
 * come from `items`, then `poolItems`; an item with fewer than 2 possible
 * options is dropped.
 * @param {Item[]} items
 * @param {{hasVoice?: boolean, rng?: () => number, poolItems?: Item[]}} [options]
 * @returns {Exercise[]}
 */
export function buildReviewDrill(items, options = {}) {
  const { hasVoice = false, rng = Math.random, poolItems = [] } = options;
  return buildReviewExercises(items, [], items.length, { hasVoice, rng, tiers: [items, poolItems] });
}

/** The right half of a pair: letters match their sound, words their Uzbek. */
const pairRight = (item) => (item.kind === "letter" ? item.sound : item.uz);

/** One matching exercise from a lesson of at least 4 items; none if fewer pairs fit. */
function buildPairs(items, rng) {
  if (items.length < MIN_PAIRS) return [];
  const lefts = new Set();
  const rights = new Set();
  const entries = [];
  for (const item of shuffled(items, rng)) {
    if (entries.length >= MAX_PAIRS) break;
    const right = pairRight(item);
    if (!isText(item.ru) || !isText(right)) continue;
    if (item.ru.includes(PAIR_SEPARATOR) || right.includes(PAIR_SEPARATOR)) continue;
    // Lefts differ by the raw letters: normalize() would fold E and YO together.
    if (lefts.has(item.ru.toLowerCase()) || rights.has(normalize(right))) continue;
    lefts.add(item.ru.toLowerCase());
    rights.add(normalize(right));
    entries.push(`${item.ru}${PAIR_SEPARATOR}${right}`);
  }
  return entries.length >= MIN_PAIRS ? [{ type: "pairs", prompt: "", answer: entries }] : [];
}

/** Word bank in a different order than the answer (when the words allow it). */
function shuffledBank(words, rng) {
  for (let attempt = 0; attempt < SHUFFLE_ATTEMPTS; attempt += 1) {
    const bank = shuffled(words, rng);
    if (bank.some((word, i) => word !== words[i])) return bank;
  }
  return [...words.slice(1), ...words.slice(0, 1)];
}

function buildSentences(sentences, rng) {
  return sentences.map((sentence) => ({
    type: "build",
    prompt: sentence.uz,
    answer: [...sentence.words],
    options: shuffledBank(sentence.words, rng),
  }));
}

/**
 * Exercises for one lesson, at most 12, in random order.
 * Contents: practice of every item, one `pairs` (lesson of 4+ items), one
 * `build` per sentence and up to 3 review items. Room is made for new
 * material first: review is trimmed before any lesson item loses its slot.
 * Distractors come from the lesson, then the review items, then `poolItems`
 * (all items of the level); an option list may be shorter than 4 when the
 * material runs out, and a choice with fewer than 2 options is dropped.
 * @param {{items?: Item[], sentences?: import("./content.js").Sentence[]}} lesson
 * @param {{hasVoice?: boolean, reviewItems?: Item[], rng?: () => number, poolItems?: Item[]}} [options]
 * @returns {Exercise[]}
 */
export function buildExercises(lesson, options = {}) {
  const { hasVoice = false, reviewItems = [], rng = Math.random, poolItems = [] } = options;
  const items = lesson.items ?? [];
  const ctx = { hasVoice, rng, tiers: [items, reviewItems, poolItems] };
  const core = [...buildPairs(items, rng), ...buildSentences(lesson.sentences ?? [], rng)].slice(0, MAX_EXERCISES);
  const reviewRoom = Math.max(0, MAX_EXERCISES - core.length - items.length);
  const review = buildReviewExercises(reviewItems, items, Math.min(MAX_REVIEW, reviewRoom), ctx);
  const practice = buildItemExercises(items, MAX_EXERCISES - core.length - review.length, ctx);
  return shuffled([...core, ...review, ...practice], rng);
}
