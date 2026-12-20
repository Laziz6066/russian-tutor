// Pure progress rules: stars, XP, streak, daily goal, level unlocking.
// No DOM, no storage. Functions never mutate their inputs; they return new
// objects (untouched nested parts such as `srs` and `settings` are shared
// and must be treated as read-only by callers).

/**
 * @typedef {Object} ProgressState
 * @property {1} version
 * @property {number} xp                              total XP
 * @property {{count: number, lastDay: string|null}} streak   consecutive days with activity
 * @property {{day: string|null, xp: number}} daily            XP earned on `day`
 * @property {Object<string, {stars: number}>} lessons         best stars per lesson id
 * @property {Object<string, any>} srs                         spaced-repetition boxes
 * @property {{onboarded: boolean, voiceOk: boolean|null, accessCode: string}} settings
 */

/**
 * @typedef {Object} LevelMeta
 * @property {number} id
 * @property {boolean} approved
 * @property {string[]} lessonIds
 */

/** @typedef {{errors: number, correct: number}} LessonResult */

const BASE_LESSON_XP = 10;
const MAX_STARS = 3;
const MIN_STARS = 1;

/** @returns {ProgressState} */
export function emptyState() {
  return {
    version: 1,
    xp: 0,
    streak: { count: 0, lastDay: null },
    daily: { day: null, xp: 0 },
    lessons: {},
    srs: {},
    settings: { onboarded: false, voiceOk: null, accessCode: "" },
  };
}

/**
 * 0 errors -> 3 stars, 1-2 errors -> 2 stars, 3 or more -> 1 star.
 * @param {number} errors
 * @returns {1|2|3}
 */
export function starsFor(errors) {
  if (errors <= 0) return MAX_STARS;
  if (errors <= 2) return 2;
  return MIN_STARS;
}

/**
 * XP for finishing a lesson: 10 plus the number of correct answers.
 * @param {number} correct
 * @returns {number}
 */
export function xpFor(correct) {
  return BASE_LESSON_XP + correct;
}

/**
 * Local calendar date of the device as "YYYY-MM-DD".
 * Never uses toISOString(): that is UTC and breaks the streak after
 * midnight in Tashkent (UTC+5).
 * @param {Date} date
 * @returns {string}
 */
export function localDay(date) {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Local date of the day before `date`. */
function previousLocalDay(date) {
  return localDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1));
}

/**
 * @param {{count: number, lastDay: string|null}} streak
 * @param {Date} now
 */
function advanceStreak(streak, now) {
  const today = localDay(now);
  if (streak.lastDay === today) return { ...streak };
  const continues = streak.lastDay === previousLocalDay(now);
  return { count: continues ? streak.count + 1 : 1, lastDay: today };
}

/**
 * @param {{day: string|null, xp: number}} daily
 * @param {number} gained
 * @param {Date} now
 */
function addDailyXp(daily, gained, now) {
  const today = localDay(now);
  const base = daily.day === today ? daily : { day: today, xp: 0 };
  return { day: today, xp: base.xp + gained };
}

/**
 * Adds XP and updates streak and daily goal.
 * @param {ProgressState} state
 * @param {number} gained
 * @param {Date} now
 * @returns {ProgressState}
 */
function withActivity(state, gained, now) {
  return {
    ...state,
    xp: state.xp + gained,
    streak: advanceStreak(state.streak, now),
    daily: addDailyXp(state.daily, gained, now),
  };
}

/**
 * Result of a finished lesson: keeps the best stars, adds XP, updates streak
 * and daily goal.
 * @param {ProgressState} state
 * @param {string} lessonId
 * @param {LessonResult} result
 * @param {Date} now
 * @returns {ProgressState}
 */
export function applyLessonResult(state, lessonId, result, now) {
  const bestStars = Math.max(state.lessons[lessonId]?.stars ?? 0, starsFor(result.errors));
  const next = withActivity(state, xpFor(result.correct), now);
  return { ...next, lessons: { ...state.lessons, [lessonId]: { stars: bestStars } } };
}

/**
 * Result of a review session: like a lesson, but without lesson stars.
 * @param {ProgressState} state
 * @param {{correct: number}} result
 * @param {Date} now
 * @returns {ProgressState}
 */
export function applyReviewResult(state, result, now) {
  return withActivity(state, xpFor(result.correct), now);
}

/**
 * Streak to show right now. The stored count only changes on activity, so a
 * streak whose last day is before yesterday has ended and is shown as 0.
 * @param {ProgressState} state
 * @param {Date} now
 * @returns {number}
 */
export function currentStreak(state, now) {
  const { count, lastDay } = state.streak;
  const alive = lastDay === localDay(now) || lastDay === previousLocalDay(now);
  return alive ? count : 0;
}

/**
 * XP earned today (0 if the stored day is an earlier one).
 * @param {ProgressState} state
 * @param {Date} now
 * @returns {number}
 */
export function dailyXp(state, now) {
  return state.daily.day === localDay(now) ? state.daily.xp : 0;
}

/**
 * Minimum stars over the lessons of a level; 0 unless every lesson is passed.
 * @param {LevelMeta} level
 * @param {ProgressState} state
 * @returns {number}
 */
export function levelStars(level, state) {
  if (level.lessonIds.length === 0) return 0;
  return Math.min(...level.lessonIds.map((id) => state.lessons[id]?.stars ?? 0));
}

/**
 * Level 1 is open when approved. Level n is open when approved and every
 * lesson of level n-1 has at least one star.
 * @param {LevelMeta[]} levels
 * @param {ProgressState} state
 * @param {number} levelId
 * @returns {boolean}
 */
export function isLevelUnlocked(levels, state, levelId) {
  const level = levels.find((l) => l.id === levelId);
  if (!level || !level.approved) return false;
  if (levelId === 1) return true;
  const previous = levels.find((l) => l.id === levelId - 1);
  return previous !== undefined && levelStars(previous, state) >= 1;
}
