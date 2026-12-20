// What one play-through (a lesson or a review) contains, and what it does to
// the saved progress when it ends. Pure: no DOM, no storage, no clock (the
// day and the time are passed in); the inputs are never changed.

import { itemIndex, toLevelMeta } from "./content.js";
import { buildExercises, buildReviewDrill } from "./exercises.js";
import { applyLessonResult, applyReviewResult, isLevelUnlocked, localDay } from "./progress.js";
import { drillQueue, reviewPool, reviewQueue } from "./review-queue.js";
import { recordAnswer } from "./srs.js";

/** @typedef {import("./content.js").Item} Item */
/** @typedef {import("./exercises.js").Exercise} Exercise */

/** Items in one review (Takrorlash). */
export const REVIEW_SIZE = 10;

/**
 * lesson   - intro cards for `intro`, then `exercises`
 * review   - `exercises` only
 * empty    - a review was asked for, but nothing is due
 * missing  - no such lesson, or its level is closed
 * @typedef {{mode: "lesson", lesson: object, intro: Item[], exercises: Exercise[], itemsById: Map<string, Item>}
 *   | {mode: "review", exercises: Exercise[], itemsById: Map<string, Item>}
 *   | {mode: "empty"} | {mode: "missing"}} SessionPlan
 */

/** Speaker text and listening need a voice the learner confirmed in onboarding. */
const hasConfirmedVoice = (state) => state.settings.voiceOk === true;

function findLesson(levels, state, params) {
  const level = levels.find((candidate) => candidate.id === params.levelId);
  const lesson = level?.lessons.find((candidate) => candidate.id === params.lessonId);
  if (!level || !lesson) return null;
  return isLevelUnlocked(levels.map(toLevelMeta), state, level.id) ? { level, lesson } : null;
}

function planLesson(state, levels, { level, lesson }, { today, rng }) {
  const own = new Set(lesson.items.map((item) => item.id));
  const reviewItems = reviewQueue(state, levels, today, REVIEW_SIZE).filter((item) => !own.has(item.id));
  const exercises = buildExercises(lesson, {
    hasVoice: hasConfirmedVoice(state),
    reviewItems,
    poolItems: level.lessons.flatMap((candidate) => candidate.items),
    rng,
  });
  if (exercises.length === 0) return { mode: "missing" };
  return { mode: "lesson", lesson, intro: lesson.items, exercises, itemsById: itemIndex(levels) };
}

function planReview(state, levels, { today, rng }) {
  const items = drillQueue(state, levels, today, REVIEW_SIZE);
  const exercises = buildReviewDrill(items, { hasVoice: hasConfirmedVoice(state), poolItems: reviewPool(items, levels), rng });
  if (exercises.length === 0) return { mode: "empty" };
  return { mode: "review", exercises, itemsById: itemIndex(levels) };
}

/**
 * @param {import("./progress.js").ProgressState} state
 * @param {import("./load-levels.js").MapLevel[]} levels
 * @param {{levelId?: number, lessonId?: string, review?: boolean}} params
 * @param {{today: string, rng?: () => number}} context today is the local "YYYY-MM-DD"
 * @returns {SessionPlan}
 */
export function planSession(state, levels, params, { today, rng = Math.random }) {
  if (params.review === true) return planReview(state, levels, { today, rng });
  const found = findLesson(levels, state, params);
  return found ? planLesson(state, levels, found, { today, rng }) : { mode: "missing" };
}

/**
 * The progress after a finished lesson (`lessonId` set: stars, XP, streak) or
 * review (`lessonId` null: XP and streak only), with every answered item
 * recorded once for spaced repetition: right only if it was never wrong in
 * this play-through. Hints and exercises without an item (pairs, build) are
 * not in `result`'s id lists, so they record nothing.
 * @param {import("./progress.js").ProgressState} state
 * @param {{lessonId: string|null, result: import("./lesson-session.js").LessonResult, now: Date}} finished
 * @returns {import("./progress.js").ProgressState}
 */
export function finishSession(state, { lessonId, result, now }) {
  const today = localDay(now);
  let srs = state.srs;
  for (const id of result.wrongItemIds) srs = recordAnswer(srs, id, false, today);
  for (const id of result.rightItemIds) srs = recordAnswer(srs, id, true, today);
  const progressed = lessonId === null ? applyReviewResult(state, result, now) : applyLessonResult(state, lessonId, result, now);
  return { ...progressed, srs };
}
