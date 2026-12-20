import { describe, expect, test } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { lockedHint, stationStates } from "../site/js/stations.js";

/** A level with the given number of lessons ("<id>-1" ...). */
function level(id, { approved = true, lessons = 2, invalid = false } = {}) {
  return {
    id,
    titleUz: `Bekat ${id}`,
    titleRu: `Станция ${id}`,
    approved,
    goalUz: "Maqsad.",
    lessons: Array.from({ length: lessons }, (_, i) => ({ id: `${id}-${i + 1}`, items: [], sentences: [] })),
    ...(invalid ? { invalid: true } : {}),
  };
}

const withStars = (...entries) => ({
  ...emptyState(),
  lessons: Object.fromEntries(entries.map(([id, stars]) => [id, { stars }])),
});

const statuses = (levels, state) => stationStates(levels, state).map((station) => station.status);

describe("stationStates", () => {
  test("nothing approved: every station is soon", () => {
    const levels = [level(1, { approved: false }), level(2, { approved: false })];
    expect(statuses(levels, emptyState())).toEqual(["soon", "soon"]);
  });

  test("first approved level is the current one, the next is locked", () => {
    const levels = [level(1), level(2), level(3, { approved: false })];
    expect(statuses(levels, emptyState())).toEqual(["current", "locked", "soon"]);
  });

  test("passing every lesson of a level completes it and opens the next", () => {
    const levels = [level(1), level(2), level(3)];
    const state = withStars(["1-1", 3], ["1-2", 2]);
    expect(statuses(levels, state)).toEqual(["done", "current", "locked"]);
  });

  test("one lesson left keeps the level current", () => {
    const levels = [level(1), level(2)];
    expect(statuses(levels, withStars(["1-1", 3]))).toEqual(["current", "locked"]);
  });

  test("level stars are the minimum over its lessons", () => {
    const levels = [level(1), level(2)];
    const stations = stationStates(levels, withStars(["1-1", 3], ["1-2", 1]));
    expect(stations.map((station) => station.stars)).toEqual([1, 0]);
  });

  test("an invalid stub is soon and keeps the levels after it closed", () => {
    const levels = [level(1, { approved: false, lessons: 0, invalid: true }), level(2)];
    expect(statuses(levels, emptyState())).toEqual(["soon", "locked"]);
  });

  test("each station carries its level", () => {
    const levels = [level(1), level(2)];
    expect(stationStates(levels, emptyState()).map((station) => station.level.id)).toEqual([1, 2]);
  });

  test("does not change its inputs", () => {
    const levels = [level(1), level(2)];
    const state = withStars(["1-1", 3]);
    const before = JSON.stringify([levels, state]);
    stationStates(levels, state);
    expect(JSON.stringify([levels, state])).toBe(before);
  });
});

describe("lockedHint", () => {
  test("names the level that has to be finished first", () => {
    const levels = [level(1), level(2)];
    expect(lockedHint(levels, 2)).toBe("Avval «Bekat 1» bekatini tugating.");
  });

  test("falls back to a generic text when there is no previous level", () => {
    expect(lockedHint([level(1)], 1)).toBe("Avval oldingi bekatni tugating.");
    expect(lockedHint([level(1)], 7)).toBe("Avval oldingi bekatni tugating.");
  });
});
