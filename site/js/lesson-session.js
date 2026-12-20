// State machine of one lesson: which exercise is current, what the learner
// answered, and the score. Pure: no DOM, no storage, no clock.
//
//   answer(response)  -> {status, expected}
//       "correct" / "wrong"  the answer counts; answering the same exercise
//                            again returns the first result and changes nothing
//       "hint"               Latin letters typed into a `type` exercise: the
//                            learner should switch keyboard, so nothing is
//                            counted and the exercise can be answered again.
//                            `expected` must not be shown for a hint.
//   next()            -> moves on once the current exercise has been answered
//   result()          -> the score so far

import { checkAnswer, hasLatin } from "./exercises.js";

/** @typedef {import("./exercises.js").Exercise} Exercise */
/** @typedef {{status: "correct"|"wrong"|"hint", expected: string|string[]}} AnswerResult */
/**
 * @typedef {Object} LessonResult
 * @property {number} errors          wrong answers
 * @property {number} correct         right answers
 * @property {number} total           exercises in the lesson
 * @property {string[]} wrongItemIds  items answered wrong at least once
 * @property {string[]} rightItemIds  items answered right and never wrong
 */

/** A copy of the expected answer, so callers cannot change the exercise. */
const copyExpected = (answer) => (Array.isArray(answer) ? [...answer] : answer);

/** @returns {AnswerResult} */
const outcome = (status, exercise) => ({ status, expected: copyExpected(exercise.answer) });

/** Latin letters in a `type` answer are a hint, not a mistake. */
const isLatinHint = (exercise, response) =>
  exercise.type === "type" && typeof response === "string" && hasLatin(response);

/**
 * Item ids in order of first appearance, split by whether the item was ever
 * answered wrong. An item with both kinds of answers counts as wrong.
 * @param {{exercise: Exercise, status: string}[]} answered
 */
function splitItemIds(answered) {
  const wrong = new Set();
  const right = new Set();
  for (const { exercise, status } of answered) {
    if (exercise.itemId === undefined) continue;
    if (status === "wrong") wrong.add(exercise.itemId);
    else right.add(exercise.itemId);
  }
  return {
    wrongItemIds: [...wrong],
    rightItemIds: [...right].filter((id) => !wrong.has(id)),
  };
}

/**
 * @param {Exercise[]} exercises
 */
export function createLessonSession(exercises) {
  const list = [...exercises];
  /** Final outcome per exercise index; hints are never stored. */
  const outcomes = new Map();
  let index = 0;

  const current = () => list[index] ?? null;

  return {
    current,

    /**
     * @param {string|string[]} response
     * @returns {AnswerResult}
     */
    answer(response) {
      const exercise = current();
      if (exercise === null) throw new Error("The lesson is finished: there is no exercise to answer");
      const done = outcomes.get(index);
      if (done) return outcome(done.status, exercise);
      if (isLatinHint(exercise, response)) return outcome("hint", exercise);
      const status = checkAnswer(exercise, response) ? "correct" : "wrong";
      outcomes.set(index, { status });
      return outcome(status, exercise);
    },

    /**
     * Moves to the next exercise if the current one has been answered.
     * @returns {Exercise|null} the exercise now current, or null at the end
     */
    next() {
      if (outcomes.has(index)) index += 1;
      return current();
    },

    /** @returns {LessonResult} */
    result() {
      const answered = [...outcomes].map(([i, { status }]) => ({ exercise: list[i], status }));
      const wrongCount = answered.filter(({ status }) => status === "wrong").length;
      return {
        errors: wrongCount,
        correct: answered.length - wrongCount,
        total: list.length,
        ...splitItemIds(answered),
      };
    },
  };
}
