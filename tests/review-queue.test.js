import { describe, expect, test } from "vitest";
import { buildReviewDrill } from "../site/js/exercises.js";
import { emptyState } from "../site/js/progress.js";
import { drillQueue, isDrillable, reviewPool, reviewQueue } from "../site/js/review-queue.js";

const TODAY = "2026-12-20";
const word = (id, ru, uz) => ({ id, kind: "word", ru, uz, tr: ru });
const letter = (id, ru, sound) => ({
  id,
  kind: "letter",
  ru,
  uz: `${sound} harfi`,
  tr: sound,
  sound,
  example: { ru: "там", uz: "u yerda", tr: "tam" },
});

const letters = [letter("1-a", "А а", "a"), letter("1-k", "К к", "k"), letter("1-m", "М м", "m"), letter("1-o", "О о", "o")];
const words = [word("2-voda", "вода", "suv"), word("2-dom", "дом", "uy"), word("2-kot", "кот", "mushuk"), word("2-mama", "мама", "ona")];

const lesson = (id, items) => ({ id, titleUz: id, items, sentences: [] });
const level = (id, items) => ({ id, titleUz: `L${id}`, titleRu: `Л${id}`, approved: true, goalUz: "", lessons: [lesson(`${id}-1`, items)] });
const stub = (id) => ({ id, titleUz: `L${id}`, titleRu: `Л${id}`, approved: false, goalUz: "", lessons: [], invalid: true });

const levels = [level(1, letters), level(2, words), stub(3)];
const stateWith = (srs) => ({ ...emptyState(), srs });
const due = (box, day = TODAY) => ({ box, due: day });

describe("reviewQueue", () => {
  test("returns item objects for the due ids, weakest box first", () => {
    const state = stateWith({ "2-voda": due(3), "1-a": due(1), "2-dom": due(2) });
    const queue = reviewQueue(state, levels, TODAY, 10);
    expect(queue.map((item) => item.id)).toEqual(["1-a", "2-dom", "2-voda"]);
    expect(queue[0]).toBe(letters[0]);
  });

  test("an id that no loaded level contains is dropped and does not use up a slot of the limit", () => {
    const state = stateWith({ "9-gone": due(1, "2026-12-01"), "2-voda": due(2), "2-dom": due(2) });
    expect(reviewQueue(state, levels, TODAY, 2).map((item) => item.id)).toEqual(["2-dom", "2-voda"]);
  });

  test("items of a closed (invalid) level stub are not in the queue", () => {
    const state = stateWith({ "3-x": due(1), "2-voda": due(2) });
    expect(reviewQueue(state, levels, TODAY, 10).map((item) => item.id)).toEqual(["2-voda"]);
  });

  test("items that are not due yet are left out; the limit is respected", () => {
    const state = stateWith({ "2-voda": due(2, "2026-12-21"), "2-dom": due(2), "2-kot": due(2), "2-mama": due(2) });
    const ids = reviewQueue(state, levels, TODAY, 2).map((item) => item.id);
    expect(ids).toHaveLength(2);
    expect(ids).not.toContain("2-voda");
  });

  test("an empty SRS or a limit of 0 gives an empty queue; the state is not changed", () => {
    expect(reviewQueue(emptyState(), levels, TODAY, 10)).toEqual([]);
    const state = stateWith({ "2-voda": due(1) });
    const before = JSON.stringify(state);
    expect(reviewQueue(state, levels, TODAY, 0)).toEqual([]);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe("drillQueue: only what review mode can build an exercise for", () => {
  // A level with one item has no second option for it, so review mode would drop it.
  const solo = word("4-solo", "один", "bir");
  const withSolo = [...levels, level(4, [solo])];
  const soundless = letter("5-q", "Щ щ", "");
  const withSoundless = [...withSolo, level(5, [soundless, letters[0]])];

  test("isDrillable: a word needs a second option from its own level; a letter needs its sound", () => {
    expect(isDrillable(words[0], withSolo)).toBe(true);
    expect(isDrillable(letters[0], withSolo)).toBe(true);
    expect(isDrillable(solo, withSolo)).toBe(false);
    expect(isDrillable(soundless, withSoundless)).toBe(false);
  });

  test("an item the drill would drop is not in the queue, and does not use up a place of the limit", () => {
    const state = stateWith({ "4-solo": due(1), "5-q": due(1), "2-voda": due(2), "2-dom": due(2), "2-kot": due(3) });
    expect(reviewQueue(state, withSoundless, TODAY, 10).map((item) => item.id)).toContain("4-solo");
    expect(drillQueue(state, withSoundless, TODAY, 10).map((item) => item.id)).toEqual(["2-dom", "2-voda", "2-kot"]);
    expect(drillQueue(state, withSoundless, TODAY, 2).map((item) => item.id)).toEqual(["2-dom", "2-voda"]);
  });

  test("only unbuildable items due: the queue is empty (the dock must not offer a review)", () => {
    expect(drillQueue(stateWith({ "4-solo": due(1) }), withSolo, TODAY, 99)).toEqual([]);
  });

  test("every item of the queue gets an exercise when the drill is built for the queue", () => {
    const state = stateWith({ "4-solo": due(1), "1-a": due(1), "2-voda": due(2), "2-mama": due(2) });
    const queue = drillQueue(state, withSolo, TODAY, 10);
    const drill = buildReviewDrill(queue, { poolItems: reviewPool(queue, withSolo), rng: () => 0.3 });
    expect(drill.map((exercise) => exercise.itemId)).toEqual(queue.map((item) => item.id));
    expect(queue).toHaveLength(3);
  });

  test("a limit of 0 or an empty SRS gives nothing; the state is not changed", () => {
    expect(drillQueue(emptyState(), levels, TODAY, 10)).toEqual([]);
    const state = stateWith({ "2-voda": due(1) });
    const before = JSON.stringify(state);
    expect(drillQueue(state, levels, TODAY, 0)).toEqual([]);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe("reviewPool", () => {
  test("is every item of the levels that hold a due item, and nothing from the other levels", () => {
    const pool = reviewPool([words[0]], levels);
    expect(pool.map((item) => item.id).sort()).toEqual(words.map((item) => item.id).sort());
  });

  test("a level that holds none of the due items does not leak in (it may not be approved yet)", () => {
    const other = { ...level(4, [word("4-x", "икс", "iks")]), approved: false };
    expect(reviewPool([words[0]], [...levels, other]).map((item) => item.id)).not.toContain("4-x");
  });
});

describe("buildReviewDrill", () => {
  const rng = () => 0.3;

  test("a word becomes choice-ru-uz with the Uzbek as the answer; a letter becomes letter-sound", () => {
    const drill = buildReviewDrill([words[0], letters[0]], { poolItems: [...words, ...letters], rng });
    expect(drill.map((exercise) => exercise.type)).toEqual(["choice-ru-uz", "letter-sound"]);
    expect(drill[0]).toMatchObject({ itemId: "2-voda", prompt: "вода", answer: "suv" });
    expect(drill[1]).toMatchObject({ itemId: "1-a", prompt: "А а", answer: "a" });
  });

  test("keeps the order of the queue and offers the answer among the options", () => {
    const drill = buildReviewDrill([words[2], words[0], words[1]], { poolItems: words, rng });
    expect(drill.map((exercise) => exercise.itemId)).toEqual(["2-kot", "2-voda", "2-dom"]);
    for (const exercise of drill) {
      expect(exercise.options).toContain(exercise.answer);
      expect(exercise.options.length).toBeGreaterThanOrEqual(2);
    }
  });

  test("an item with fewer than 2 possible options is dropped, the rest stay", () => {
    const drill = buildReviewDrill([words[0]], { poolItems: [], rng });
    expect(drill).toEqual([]);
    expect(buildReviewDrill([words[0], words[1]], { poolItems: [], rng })).toHaveLength(2);
  });

  test("the speaker text is only attached when the phone speaks Russian", () => {
    const quiet = buildReviewDrill([words[0]], { poolItems: words, rng });
    const loud = buildReviewDrill([words[0]], { poolItems: words, rng, hasVoice: true });
    expect(quiet[0].speak).toBeUndefined();
    expect(loud[0].speak).toBe("вода");
  });

  test("no exercise of a drill is a listening, typing or other game type", () => {
    const drill = buildReviewDrill([...words, ...letters], { poolItems: [...words, ...letters], rng, hasVoice: true });
    expect(new Set(drill.map((exercise) => exercise.type))).toEqual(new Set(["choice-ru-uz", "letter-sound"]));
  });
});
