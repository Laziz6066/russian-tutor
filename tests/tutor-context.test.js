import { describe, expect, test } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { askLevelId, knownWordsFor, resolveWorkerUrl, sceneLevels } from "../site/js/tutor-context.js";

/** Digits are not allowed in a known word, so the test words end in a letter. */
const SUFFIX = "абвгдежзик";

/** A level with `lessonCount` lessons; every lesson has the given Russian items. */
function level(id, { approved = true, lessonCount = 2, words = [`слово${SUFFIX[id - 1]}`] } = {}) {
  return {
    id,
    titleUz: `Bekat ${id}`,
    titleRu: `Станция ${id}`,
    approved,
    goalUz: "",
    lessons: Array.from({ length: lessonCount }, (_, i) => ({
      id: `${id}-${i + 1}`,
      titleUz: `Dars ${id}.${i + 1}`,
      items: words.map((ru, n) => ({ id: `${id}-w${i}-${n}`, kind: "word", ru, uz: "x", tr: "x" })),
      sentences: [],
    })),
  };
}

const LEVELS = Array.from({ length: 10 }, (_, i) => level(i + 1));

/** Progress where every lesson of the given levels has `stars`. */
function passed(levelIds, stars = 2, levels = LEVELS) {
  const lessons = {};
  for (const l of levels.filter((entry) => levelIds.includes(entry.id))) {
    for (const lesson of l.lessons) lessons[lesson.id] = { stars };
  }
  return { ...emptyState(), lessons };
}

describe("sceneLevels", () => {
  test("offers only the levels 2..10 whose lessons all have a star", () => {
    const state = passed([1, 2, 3]);
    expect(sceneLevels(LEVELS, state).map((l) => l.id)).toEqual([2, 3]);
  });

  test("level 1 (the alphabet) has no scene, even when finished", () => {
    expect(sceneLevels(LEVELS, passed([1]))).toEqual([]);
  });

  test("a level with one lesson still open is not offered", () => {
    const state = passed([2]);
    delete state.lessons["2-2"];
    expect(sceneLevels(LEVELS, state)).toEqual([]);
  });

  test("a level that is not approved is not offered", () => {
    const levels = [level(1), level(2, { approved: false })];
    expect(sceneLevels(levels, passed([2], 3, levels))).toEqual([]);
  });

  test("a closed stub without lessons is not offered", () => {
    const levels = [level(1), { id: 2, titleUz: "x", titleRu: "x", approved: false, goalUz: "", lessons: [], invalid: true }];
    expect(sceneLevels(levels, emptyState())).toEqual([]);
  });

  test("in dev mode every level 2..10 is offered, even with no progress", () => {
    expect(sceneLevels(LEVELS, emptyState(), { dev: true }).map((l) => l.id)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test("returns the levels in map order and does not change its input", () => {
    const state = passed([3, 2, 4]);
    const before = structuredClone(state);
    expect(sceneLevels(LEVELS, state).map((l) => l.id)).toEqual([2, 3, 4]);
    expect(state).toEqual(before);
  });
});

describe("askLevelId", () => {
  test("is 1 when nothing has been passed", () => {
    expect(askLevelId(LEVELS, emptyState())).toBe(1);
  });

  test("is the highest level that has a passed lesson, even a single one", () => {
    const state = passed([1, 2]);
    state.lessons["3-1"] = { stars: 1 };
    expect(askLevelId(LEVELS, state)).toBe(3);
  });

  test("ignores lessons with 0 stars and ids that are not in the course", () => {
    const state = passed([1]);
    state.lessons["4-1"] = { stars: 0 };
    state.lessons["99-1"] = { stars: 3 };
    expect(askLevelId(LEVELS, state)).toBe(1);
  });
});

describe("knownWordsFor", () => {
  test("collects the Russian text of items of passed lessons only", () => {
    const state = passed([1]);
    state.lessons["2-1"] = { stars: 1 };
    const words = knownWordsFor(LEVELS, state);
    expect(words).toContain("словоа");
    expect(words).toContain("словоб");
    expect(words).not.toContain("словов");
  });

  test("a lesson that is not passed adds nothing", () => {
    const levels = [level(1, { lessonCount: 2, words: ["да"] })];
    levels[0].lessons[1].items[0].ru = "нет";
    expect(knownWordsFor(levels, { ...emptyState(), lessons: { "1-1": { stars: 3 } } })).toEqual(["да"]);
  });

  test("removes duplicates", () => {
    const levels = [level(1, { words: ["привет", "пока"] }), level(2, { words: ["привет"] })];
    const words = knownWordsFor(levels, passed([1, 2], 3, levels));
    expect(words.filter((w) => w === "привет")).toHaveLength(1);
    expect(words).toHaveLength(2);
  });

  test("keeps at most 150, from the most recent levels first", () => {
    const many = (prefix) => Array.from({ length: 100 }, (_, i) => `${prefix}${"а".repeat(i % 5)}${"б".repeat(Math.floor(i / 5) + 1)}`);
    const levels = [level(1, { lessonCount: 1, words: many("к") }), level(2, { lessonCount: 1, words: many("м") })];
    const words = knownWordsFor(levels, passed([1, 2], 3, levels));
    expect(words).toHaveLength(150);
    expect(words.filter((w) => w.startsWith("м"))).toHaveLength(100);
    expect(words.filter((w) => w.startsWith("к"))).toHaveLength(50);
  });

  test("drops what the Worker would refuse: other characters, empty, longer than 40", () => {
    const levels = [level(1, { words: ["привет", "hello", "ответ 2", "", "   ", "а".repeat(41), "а".repeat(40), "Как дела?", "Сколько стоит?"] })];
    const words = knownWordsFor(levels, passed([1], 3, levels));
    expect(words).toEqual(expect.arrayContaining(["привет", "а".repeat(40), "Как дела?", "Сколько стоит?"]));
    expect(words).not.toContain("hello");
    expect(words).not.toContain("ответ 2");
    expect(words).not.toContain("");
    expect(words).not.toContain("а".repeat(41));
    expect(words.every((w) => /^[А-Яа-яЁё .,!?…\-—]+$/.test(w) && w.length >= 1 && w.length <= 40)).toBe(true);
  });

  test("is empty without progress", () => {
    expect(knownWordsFor(LEVELS, emptyState())).toEqual([]);
  });
});

describe("resolveWorkerUrl", () => {
  const CONFIGURED = "https://tutor.example.workers.dev";
  const at = (host, search) => ({ hostname: host, search });

  test("without ?dev=1 the configured address is used and ?worker= is ignored", () => {
    expect(resolveWorkerUrl(at("localhost", "?worker=http://localhost:8787"), CONFIGURED)).toBe(CONFIGURED);
    expect(resolveWorkerUrl(at("user.github.io", "?dev=1&worker=http://localhost:8787"), CONFIGURED)).toBe(CONFIGURED);
  });

  test("with ?dev=1 on localhost a local worker address overrides it", () => {
    expect(resolveWorkerUrl(at("localhost", "?dev=1&worker=http://localhost:8787"), "")).toBe("http://localhost:8787");
    expect(resolveWorkerUrl(at("127.0.0.1", "?dev=1&worker=http://127.0.0.1:8787/"), CONFIGURED)).toBe("http://127.0.0.1:8787");
  });

  test("a worker address that is not local is ignored, also in dev mode", () => {
    for (const worker of [
      "https://evil.example.com",
      "http://evil.example.com:8787",
      "http://localhost.evil.com",
      "http://localhost@evil.com",
      "https://localhost:8787",
      "http://192.168.1.5:8787",
      "javascript:alert(1)",
      "localhost:8787",
      "",
      "not a url",
    ]) {
      expect(resolveWorkerUrl(at("localhost", `?dev=1&worker=${encodeURIComponent(worker)}`), CONFIGURED)).toBe(CONFIGURED);
    }
  });

  test("without any override the configured address is used, empty included", () => {
    expect(resolveWorkerUrl(at("localhost", "?dev=1"), "")).toBe("");
    expect(resolveWorkerUrl(at("localhost", ""), CONFIGURED)).toBe(CONFIGURED);
  });
});
