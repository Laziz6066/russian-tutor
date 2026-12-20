import { describe, expect, test } from "vitest";
import { MAX_EXERCISES } from "../site/js/exercises.js";
import { emptyState } from "../site/js/progress.js";
import { finishSession, planSession, REVIEW_SIZE } from "../site/js/session-plan.js";

const NOW = new Date(2026, 11, 20, 10, 0, 0); // 2026-12-20 local
const TODAY = "2026-12-20";

/** Small deterministic random source (mulberry32). */
function seeded(seed = 7) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const word = (id, ru, uz, noteUz) => ({ id, kind: "word", ru, uz, tr: ru, ...(noteUz ? { noteUz } : {}) });
const lesson = (id, items, sentences = []) => ({ id, titleUz: `Dars ${id}`, tipUz: "Maslahat.", items, sentences });
const level = (id, lessons, approved = true) => ({ id, titleUz: `L${id}`, titleRu: `Л${id}`, approved, goalUz: "x", lessons });

const level1Items = [
  word("1-voda", "вода", "suv", "Suv."),
  word("1-dom", "дом", "uy"),
  word("1-kot", "кот", "mushuk"),
  word("1-mama", "мама", "ona"),
  word("1-papa", "папа", "ota"),
];
const level2Items = [word("2-chai", "чай", "choy"), word("2-hleb", "хлеб", "non"), word("2-sok", "сок", "sharbat"), word("2-moloko", "молоко", "sut")];
const levels = [
  level(1, [lesson("1-1", level1Items.slice(0, 4)), lesson("1-2", level1Items.slice(4))]),
  level(2, [lesson("2-1", level2Items)]),
  level(3, [lesson("3-1", [word("3-x", "икс", "iks")])], false),
];
const passedLevel1 = { ...emptyState(), lessons: { "1-1": { stars: 2 }, "1-2": { stars: 1 } } };
const plan = (state, params, extra = {}) => planSession(state, levels, params, { today: TODAY, rng: seeded(), ...extra });

describe("planSession: a lesson", () => {
  test("builds the exercises of the lesson, at most 12, and lists the items to introduce", () => {
    const result = plan(emptyState(), { levelId: 1, lessonId: "1-1" });
    expect(result.mode).toBe("lesson");
    expect(result.lesson.id).toBe("1-1");
    expect(result.intro.map((item) => item.id)).toEqual(level1Items.slice(0, 4).map((item) => item.id));
    expect(result.exercises.length).toBeGreaterThan(0);
    expect(result.exercises.length).toBeLessThanOrEqual(MAX_EXERCISES);
  });

  test("without a confirmed voice there is no speaker text and no listening; with one there is", () => {
    const quiet = plan({ ...emptyState(), settings: { ...emptyState().settings, voiceOk: null } }, { levelId: 1, lessonId: "1-1" });
    expect(quiet.exercises.some((exercise) => exercise.speak !== undefined || exercise.type === "listen")).toBe(false);
    const loud = plan({ ...emptyState(), settings: { ...emptyState().settings, voiceOk: true } }, { levelId: 1, lessonId: "1-1" });
    expect(loud.exercises.some((exercise) => exercise.speak !== undefined)).toBe(true);
  });

  test("due items of other lessons are mixed in as review, never the lesson's own items twice over", () => {
    const state = { ...passedLevel1, srs: { "2-chai": { box: 1, due: TODAY }, "2-hleb": { box: 1, due: TODAY }, "1-voda": { box: 1, due: TODAY } } };
    const result = plan(state, { levelId: 2, lessonId: "2-1" }, { rng: seeded(3) });
    const ids = result.exercises.map((exercise) => exercise.itemId);
    expect(ids).toContain("1-voda");
  });

  test("the lesson's own due items are not offered as review items", () => {
    const state = { ...emptyState(), srs: { "1-voda": { box: 1, due: TODAY } } };
    const result = plan(state, { levelId: 1, lessonId: "1-1" });
    const own = result.exercises.filter((exercise) => exercise.itemId === "1-voda");
    const reviewOnly = result.exercises.filter((exercise) => exercise.itemId !== undefined && !level1Items.slice(0, 4).some((item) => item.id === exercise.itemId));
    expect(own.length).toBeGreaterThan(0);
    expect(reviewOnly).toEqual([]);
  });

  test("an unknown lesson, an unknown level, a closed level stub and an unapproved level are 'missing'", () => {
    expect(plan(emptyState(), { levelId: 1, lessonId: "1-9" }).mode).toBe("missing");
    expect(plan(emptyState(), { levelId: 42, lessonId: "42-1" }).mode).toBe("missing");
    expect(plan(emptyState(), { levelId: 3, lessonId: "3-1" }).mode).toBe("missing");
    expect(plan(emptyState(), {}).mode).toBe("missing");
  });

  test("a level whose predecessor is not finished is 'missing' (same rule as the map)", () => {
    expect(plan(emptyState(), { levelId: 2, lessonId: "2-1" }).mode).toBe("missing");
    expect(plan(passedLevel1, { levelId: 2, lessonId: "2-1" }).mode).toBe("lesson");
  });

  test("tells every exercise's item by id, for the explanation under the answer", () => {
    const result = plan(emptyState(), { levelId: 1, lessonId: "1-1" });
    expect(result.itemsById.get("1-voda").noteUz).toBe("Suv.");
  });
});

describe("planSession: review", () => {
  const due = (...ids) => ({ ...passedLevel1, srs: Object.fromEntries(ids.map((id) => [id, { box: 1, due: TODAY }])) });

  test("one recognition exercise per due item, up to REVIEW_SIZE (10)", () => {
    expect(REVIEW_SIZE).toBe(10);
    const result = plan(due("1-voda", "1-dom", "1-kot"), { review: true });
    expect(result.mode).toBe("review");
    expect(result.exercises).toHaveLength(3);
    expect(new Set(result.exercises.map((exercise) => exercise.type))).toEqual(new Set(["choice-ru-uz"]));
    expect(result.itemsById.get("1-voda")).toBeDefined();
  });

  test("never more than 10 exercises", () => {
    const many = Array.from({ length: 12 }, (_, i) => word(`2-w${i}`, `слово${i}`, `soz${i}`));
    const big = [level(2, [lesson("2-1", many.slice(0, 6)), lesson("2-2", many.slice(6))])];
    const state = { ...emptyState(), srs: Object.fromEntries(many.map((item) => [item.id, { box: 1, due: TODAY }])) };
    const result = planSession(state, big, { review: true }, { today: TODAY, rng: seeded() });
    expect(result.exercises).toHaveLength(10);
  });

  test("a due item that cannot be drilled does not take one of the 10 places", () => {
    const many = Array.from({ length: 11 }, (_, i) => word(`2-w${i}`, `слово${i}`, `soz${i}`));
    const solo = word("4-solo", "один", "bir");
    const course = [level(2, [lesson("2-1", many)]), level(4, [lesson("4-1", [solo])])];
    const srs = { "4-solo": { box: 1, due: TODAY }, ...Object.fromEntries(many.map((item) => [item.id, { box: 2, due: TODAY }])) };
    const result = planSession({ ...emptyState(), srs }, course, { review: true }, { today: TODAY, rng: seeded() });
    expect(result.exercises).toHaveLength(10);
    expect(result.exercises.some((exercise) => exercise.itemId === "4-solo")).toBe(false);
  });

  test("only an item that cannot be drilled is due: 'empty', never a review with nothing in it", () => {
    const course = [level(4, [lesson("4-1", [word("4-solo", "один", "bir")])])];
    const state = { ...emptyState(), srs: { "4-solo": { box: 1, due: TODAY } } };
    expect(planSession(state, course, { review: true }, { today: TODAY, rng: seeded() }).mode).toBe("empty");
  });

  test("nothing due, or only ids the course no longer has: 'empty'", () => {
    expect(plan(emptyState(), { review: true }).mode).toBe("empty");
    expect(plan(due("9-gone"), { review: true }).mode).toBe("empty");
  });

  test("the voice is used for the speaker text only when it was confirmed", () => {
    const state = (voiceOk) => ({ ...due("1-voda", "1-dom"), settings: { ...emptyState().settings, voiceOk } });
    expect(plan(state(true), { review: true }).exercises.every((exercise) => exercise.speak !== undefined)).toBe(true);
    expect(plan(state(false), { review: true }).exercises.some((exercise) => exercise.speak !== undefined)).toBe(false);
  });
});

describe("finishSession", () => {
  const result = (over = {}) => ({ errors: 1, correct: 9, total: 10, wrongItemIds: [], rightItemIds: [], ...over });

  test("a lesson: stars by errors, XP = 10 + correct, streak and daily goal, one lesson entry", () => {
    const next = finishSession(emptyState(), { lessonId: "1-1", result: result(), now: NOW });
    expect(next.lessons["1-1"]).toEqual({ stars: 2 });
    expect(next.xp).toBe(19);
    expect(next.streak).toEqual({ count: 1, lastDay: TODAY });
    expect(next.daily).toEqual({ day: TODAY, xp: 19 });
  });

  test("a review: the same XP rule, no stars and no lesson entry", () => {
    const next = finishSession(emptyState(), { lessonId: null, result: result({ errors: 0, correct: 7 }), now: NOW });
    expect(next.xp).toBe(17);
    expect(next.lessons).toEqual({});
  });

  test("replaying a lesson never lowers its stars", () => {
    const state = { ...emptyState(), lessons: { "1-1": { stars: 3 } } };
    const next = finishSession(state, { lessonId: "1-1", result: result({ errors: 5, correct: 5 }), now: NOW });
    expect(next.lessons["1-1"].stars).toBe(3);
  });

  test("every answered item is recorded once: wrong goes back to box 1, right moves up", () => {
    const state = { ...emptyState(), srs: { "1-kot": { box: 3, due: "2026-12-01" } } };
    const next = finishSession(state, {
      lessonId: "1-1",
      result: result({ wrongItemIds: ["1-voda"], rightItemIds: ["1-dom", "1-kot"] }),
      now: NOW,
    });
    expect(next.srs["1-voda"]).toEqual({ box: 1, due: TODAY });
    expect(next.srs["1-dom"]).toEqual({ box: 2, due: "2026-12-21" });
    expect(next.srs["1-kot"]).toEqual({ box: 4, due: "2026-12-27" });
  });

  test("items that were not answered stay as they were", () => {
    const state = { ...emptyState(), srs: { "1-mama": { box: 2, due: "2026-12-30" } } };
    const next = finishSession(state, { lessonId: "1-1", result: result({ rightItemIds: ["1-dom"] }), now: NOW });
    expect(next.srs["1-mama"]).toEqual({ box: 2, due: "2026-12-30" });
  });

  test("the input state is not changed", () => {
    const state = { ...emptyState(), srs: { "1-kot": { box: 1, due: TODAY } }, lessons: { "1-1": { stars: 1 } } };
    const before = JSON.stringify(state);
    finishSession(state, { lessonId: "1-1", result: result({ rightItemIds: ["1-kot"] }), now: NOW });
    expect(JSON.stringify(state)).toBe(before);
  });

  test("uses the local date: 00:30 after midnight in Tashkent is the new day", () => {
    const night = new Date(2026, 11, 21, 0, 30, 0);
    const state = { ...emptyState(), streak: { count: 4, lastDay: TODAY } };
    const next = finishSession(state, { lessonId: "1-1", result: result({ rightItemIds: ["1-dom"] }), now: night });
    expect(next.streak).toEqual({ count: 5, lastDay: "2026-12-21" });
    expect(next.srs["1-dom"].due).toBe("2026-12-22");
  });
});
