import { describe, expect, test } from "vitest";
import {
  applyLessonResult,
  applyReviewResult,
  currentStreak,
  dailyXp,
  emptyState,
  isLevelUnlocked,
  levelStars,
  localDay,
  starsFor,
  xpFor,
} from "../site/js/progress.js";
import { DAILY_GOAL_XP, STORAGE_KEY, WORKER_URL } from "../site/js/config.js";

/** Builds a state from the empty one with overrides applied on top. */
function stateWith(overrides) {
  return { ...emptyState(), ...overrides };
}

describe("config", () => {
  test("exposes the constants other modules rely on", () => {
    expect(typeof WORKER_URL).toBe("string");
    expect(DAILY_GOAL_XP).toBe(30);
    expect(STORAGE_KEY).toBe("rt.progress.v1");
  });
});

describe("starsFor / xpFor", () => {
  test("0 errors gives 3 stars, 1-2 errors 2 stars, 3+ errors 1 star", () => {
    expect(starsFor(0)).toBe(3);
    expect(starsFor(1)).toBe(2);
    expect(starsFor(2)).toBe(2);
    expect(starsFor(3)).toBe(1);
    expect(starsFor(40)).toBe(1);
  });

  test("xp is 10 plus the number of correct answers", () => {
    expect(xpFor(7)).toBe(17);
    expect(xpFor(0)).toBe(10);
  });
});

describe("localDay", () => {
  test("formats the local date as YYYY-MM-DD with zero padding", () => {
    expect(localDay(new Date(2026, 0, 5, 12, 0))).toBe("2026-01-05");
    expect(localDay(new Date(2026, 11, 21, 0, 30))).toBe("2026-12-21");
  });

  test("uses local getters, so 23:59 and 00:00 fall on different days", () => {
    expect(localDay(new Date(2026, 11, 20, 23, 59, 59))).toBe("2026-12-20");
    expect(localDay(new Date(2026, 11, 21, 0, 0, 0))).toBe("2026-12-21");
  });
});

describe("emptyState", () => {
  test("has the documented shape", () => {
    expect(emptyState()).toEqual({
      version: 1,
      xp: 0,
      streak: { count: 0, lastDay: null },
      daily: { day: null, xp: 0 },
      lessons: {},
      srs: {},
      settings: { onboarded: false, voiceOk: null, accessCode: "" },
    });
  });

  test("returns a fresh object each call", () => {
    const a = emptyState();
    a.lessons.x = { stars: 3 };
    expect(emptyState().lessons).toEqual({});
  });
});

describe("applyLessonResult: xp and stars", () => {
  const now = new Date(2026, 11, 20, 10, 0);

  test("adds xp, records stars and totals", () => {
    const next = applyLessonResult(emptyState(), "l1-1", { errors: 1, correct: 7 }, now);
    expect(next.xp).toBe(17);
    expect(next.lessons["l1-1"]).toEqual({ stars: 2 });
    expect(next.daily).toEqual({ day: "2026-12-20", xp: 17 });
  });

  test("xp accumulates over lessons", () => {
    const first = applyLessonResult(emptyState(), "a", { errors: 0, correct: 5 }, now);
    const second = applyLessonResult(first, "b", { errors: 0, correct: 3 }, now);
    expect(second.xp).toBe(15 + 13);
  });

  test("stars never decrease on a worse result", () => {
    const best = applyLessonResult(emptyState(), "a", { errors: 0, correct: 8 }, now);
    const worse = applyLessonResult(best, "a", { errors: 5, correct: 3 }, now);
    expect(worse.lessons.a.stars).toBe(3);
  });

  test("stars improve on a better result", () => {
    const poor = applyLessonResult(emptyState(), "a", { errors: 5, correct: 3 }, now);
    const better = applyLessonResult(poor, "a", { errors: 0, correct: 8 }, now);
    expect(better.lessons.a.stars).toBe(3);
  });

  test("other lessons, srs and settings are kept", () => {
    const base = stateWith({
      lessons: { old: { stars: 2 } },
      srs: { "x:y": { box: 2, due: "2026-12-22" } },
      settings: { onboarded: true, voiceOk: true, accessCode: "abc" },
    });
    const next = applyLessonResult(base, "new", { errors: 0, correct: 4 }, now);
    expect(next.lessons.old).toEqual({ stars: 2 });
    expect(next.lessons.new).toEqual({ stars: 3 });
    expect(next.srs).toEqual(base.srs);
    expect(next.settings).toEqual(base.settings);
    expect(next.version).toBe(1);
  });
});

describe("applyLessonResult: streak", () => {
  test("streak uses local date at 00:30", () => {
    const state = stateWith({ streak: { count: 4, lastDay: "2026-12-20" } });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 5 },
      new Date(2026, 11, 21, 0, 30),
    );
    expect(next.streak.count).toBe(5);
    expect(next.streak.lastDay).toBe("2026-12-21");
  });

  test("first ever lesson starts the streak at 1", () => {
    const next = applyLessonResult(
      emptyState(),
      "a",
      { errors: 0, correct: 5 },
      new Date(2026, 11, 20, 9, 0),
    );
    expect(next.streak).toEqual({ count: 1, lastDay: "2026-12-20" });
  });

  test("a second lesson on the same day does not change the streak count", () => {
    const state = stateWith({ streak: { count: 3, lastDay: "2026-12-20" } });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 5 },
      new Date(2026, 11, 20, 23, 59),
    );
    expect(next.streak).toEqual({ count: 3, lastDay: "2026-12-20" });
  });

  test("a skipped day resets the streak to 1", () => {
    const state = stateWith({ streak: { count: 9, lastDay: "2026-12-18" } });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 5 },
      new Date(2026, 11, 20, 12, 0),
    );
    expect(next.streak).toEqual({ count: 1, lastDay: "2026-12-20" });
  });

  test("yesterday is computed across month and year boundaries", () => {
    const state = stateWith({ streak: { count: 2, lastDay: "2026-12-31" } });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 5 },
      new Date(2027, 0, 1, 8, 0),
    );
    expect(next.streak).toEqual({ count: 3, lastDay: "2027-01-01" });
  });

  test("a clock that went backwards resets the streak to 1", () => {
    const state = stateWith({ streak: { count: 6, lastDay: "2026-12-25" } });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 5 },
      new Date(2026, 11, 20, 12, 0),
    );
    expect(next.streak).toEqual({ count: 1, lastDay: "2026-12-20" });
  });
});

describe("applyLessonResult: daily goal", () => {
  test("daily xp is summed within the same day", () => {
    const morning = new Date(2026, 11, 20, 8, 0);
    const evening = new Date(2026, 11, 20, 21, 0);
    const first = applyLessonResult(emptyState(), "a", { errors: 0, correct: 5 }, morning);
    const second = applyLessonResult(first, "b", { errors: 0, correct: 5 }, evening);
    expect(second.daily).toEqual({ day: "2026-12-20", xp: 30 });
  });

  test("daily resets on a new day before adding", () => {
    const state = stateWith({
      xp: 100,
      daily: { day: "2026-12-20", xp: 25 },
      streak: { count: 1, lastDay: "2026-12-20" },
    });
    const next = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 4 },
      new Date(2026, 11, 21, 7, 0),
    );
    expect(next.daily).toEqual({ day: "2026-12-21", xp: 14 });
    expect(next.xp).toBe(114);
  });
});

describe("applyLessonResult: purity", () => {
  test("does not mutate the input state", () => {
    const state = stateWith({
      xp: 10,
      streak: { count: 2, lastDay: "2026-12-19" },
      daily: { day: "2026-12-19", xp: 12 },
      lessons: { a: { stars: 1 } },
    });
    const before = structuredClone(state);
    const result = applyLessonResult(
      state,
      "a",
      { errors: 0, correct: 6 },
      new Date(2026, 11, 20, 12, 0),
    );
    expect(state).toEqual(before);
    expect(result).not.toBe(state);
    expect(result.lessons).not.toBe(state.lessons);
    expect(result.streak).not.toBe(state.streak);
    expect(result.daily).not.toBe(state.daily);
  });
});

describe("applyReviewResult", () => {
  const now = new Date(2026, 11, 20, 10, 0);

  test("adds xp, streak and daily but no lesson stars", () => {
    const next = applyReviewResult(emptyState(), { correct: 6 }, now);
    expect(next.xp).toBe(16);
    expect(next.streak).toEqual({ count: 1, lastDay: "2026-12-20" });
    expect(next.daily).toEqual({ day: "2026-12-20", xp: 16 });
    expect(next.lessons).toEqual({});
  });

  test("keeps existing lesson stars untouched", () => {
    const state = stateWith({ lessons: { a: { stars: 3 } } });
    const next = applyReviewResult(state, { correct: 2 }, now);
    expect(next.lessons).toEqual({ a: { stars: 3 } });
  });

  test("continues the streak from yesterday and does not mutate input", () => {
    const state = stateWith({
      streak: { count: 7, lastDay: "2026-12-19" },
      daily: { day: "2026-12-19", xp: 40 },
    });
    const before = structuredClone(state);
    const next = applyReviewResult(state, { correct: 1 }, now);
    expect(state).toEqual(before);
    expect(next.streak).toEqual({ count: 8, lastDay: "2026-12-20" });
    expect(next.daily).toEqual({ day: "2026-12-20", xp: 11 });
  });
});

describe("isLevelUnlocked / levelStars", () => {
  const levels = [
    { id: 1, approved: true, lessonIds: ["l1a", "l1b"] },
    { id: 2, approved: true, lessonIds: ["l2a"] },
    { id: 3, approved: false, lessonIds: ["l3a"] },
  ];
  const passedL1 = stateWith({ lessons: { l1a: { stars: 1 }, l1b: { stars: 3 } } });

  test("level 1 is open when approved", () => {
    expect(isLevelUnlocked(levels, emptyState(), 1)).toBe(true);
  });

  test("level 1 is closed when not approved", () => {
    const closed = [{ id: 1, approved: false, lessonIds: ["l1a"] }];
    expect(isLevelUnlocked(closed, emptyState(), 1)).toBe(false);
  });

  test("level 2 stays closed while level 1 is not fully passed", () => {
    const partial = stateWith({ lessons: { l1a: { stars: 3 } } });
    expect(isLevelUnlocked(levels, emptyState(), 2)).toBe(false);
    expect(isLevelUnlocked(levels, partial, 2)).toBe(false);
  });

  test("level 2 opens when approved and every lesson of level 1 has a star", () => {
    expect(isLevelUnlocked(levels, passedL1, 2)).toBe(true);
  });

  test("a level that is not approved stays closed even if the previous one is passed", () => {
    const passedL2 = stateWith({
      lessons: { l1a: { stars: 3 }, l1b: { stars: 3 }, l2a: { stars: 3 } },
    });
    expect(isLevelUnlocked(levels, passedL2, 3)).toBe(false);
  });

  test("an unknown level is closed", () => {
    expect(isLevelUnlocked(levels, passedL1, 99)).toBe(false);
  });

  test("a level whose predecessor has no lessons is closed", () => {
    const broken = [
      { id: 1, approved: true, lessonIds: [] },
      { id: 2, approved: true, lessonIds: ["l2a"] },
    ];
    expect(isLevelUnlocked(broken, emptyState(), 2)).toBe(false);
  });

  test("levelStars is the minimum over lessons, 0 unless all are passed", () => {
    expect(levelStars(levels[0], emptyState())).toBe(0);
    expect(levelStars(levels[0], stateWith({ lessons: { l1a: { stars: 3 } } }))).toBe(0);
    expect(levelStars(levels[0], passedL1)).toBe(1);
    const allThree = stateWith({ lessons: { l1a: { stars: 3 }, l1b: { stars: 3 } } });
    expect(levelStars(levels[0], allThree)).toBe(3);
    expect(levelStars({ id: 9, approved: true, lessonIds: [] }, emptyState())).toBe(0);
  });
});

describe("currentStreak / dailyXp (what the map header shows)", () => {
  const noon = (day) => new Date(2026, 11, day, 12, 0);

  test("a streak that includes today or yesterday is still alive", () => {
    const state = stateWith({ streak: { count: 4, lastDay: "2026-12-20" } });
    expect(currentStreak(state, noon(20))).toBe(4);
    expect(currentStreak(state, noon(21))).toBe(4);
  });

  test("a streak older than yesterday has ended: shown as 0", () => {
    const state = stateWith({ streak: { count: 4, lastDay: "2026-12-20" } });
    expect(currentStreak(state, noon(22))).toBe(0);
    expect(currentStreak(state, noon(30))).toBe(0);
  });

  test("a new learner has no streak", () => {
    expect(currentStreak(emptyState(), noon(21))).toBe(0);
  });

  test("yesterday is judged by the local date at 00:30, not by UTC", () => {
    const state = stateWith({ streak: { count: 2, lastDay: "2026-12-20" } });
    expect(currentStreak(state, new Date(2026, 11, 21, 0, 30))).toBe(2);
  });

  test("dailyXp counts only XP earned today", () => {
    const state = stateWith({ daily: { day: "2026-12-20", xp: 25 } });
    expect(dailyXp(state, noon(20))).toBe(25);
    expect(dailyXp(state, noon(21))).toBe(0);
    expect(dailyXp(emptyState(), noon(21))).toBe(0);
  });
});
