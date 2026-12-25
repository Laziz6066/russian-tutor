import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { askLevelId, knownWordsFor } from "../site/js/tutor-context.js";
import {
  LEARNER_LINES,
  QUESTIONS,
  START,
  buildScenario,
  loadCourse,
  progressUpTo,
} from "../scripts/measure/scenario.js";

const SITE = resolve(import.meta.dirname, "..", "site");
const readText = (path) => readFileSync(path, "utf8");
const course = () => loadCourse({ siteDir: SITE, readText });

describe("the scripted lines", () => {
  test("her eight lines and the two questions are the brief's, word for word", () => {
    expect(LEARNER_LINES).toEqual([
      "Здравствуйте! Меня зовут Мадина.",
      "Хорошо, спасибо. А вы?",
      "Я из Ташкента.",
      "Я живу в Ташкент.",
      "Я немного говорю по-русски.",
      "Spasibo",
      "Я не понимаю. Повторите, пожалуйста.",
      "Спасибо! До свидания.",
    ]);
    expect(QUESTIONS).toEqual(["«Spasibo» nima degani?", "«Pozhaluysta» nima degani?"]);
    expect(START).toBe("START");
    expect(Object.isFrozen(LEARNER_LINES) && Object.isFrozen(QUESTIONS)).toBe(true);
  });
});

describe("loadCourse", () => {
  test("reads every level of site/content with the app's own loader", async () => {
    const levels = await course();
    expect(levels.map((level) => level.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(levels.every((level) => level.invalid !== true && level.lessons.length > 0)).toBe(true);
  });

  test("a level file that cannot be read fails loudly", async () => {
    const readFailing = (path) => {
      if (path.endsWith("level-03.json")) throw new Error("ENOENT: level-03.json");
      return readText(path);
    };
    await expect(loadCourse({ siteDir: SITE, readText: readFailing })).rejects.toThrow(/level-03\.json/);
  });
});

describe("progressUpTo", () => {
  test("gives every lesson of levels 1..L one star and nothing else", async () => {
    const levels = await course();
    const state = progressUpTo(levels, 2);
    const ids = levels.filter((level) => level.id <= 2).flatMap((level) => level.lessons.map((lesson) => lesson.id));
    expect(Object.keys(state)).toEqual(["lessons"]);
    expect(Object.keys(state.lessons).sort()).toEqual([...ids].sort());
    expect(Object.values(state.lessons).every((entry) => JSON.stringify(entry) === '{"stars":1}')).toBe(true);
  });
});

describe("buildScenario", () => {
  test("level 2 sends the real 68 known words, and its questions go as level 2", async () => {
    const levels = await course();
    const scenario = buildScenario(levels, 2);
    const state = progressUpTo(levels, 2);
    expect(scenario.levelId).toBe(2);
    expect(scenario.knownWords).toEqual(knownWordsFor(levels, state));
    expect(scenario.knownWords).toHaveLength(68);
    expect(scenario.askLevelId).toBe(askLevelId(levels, state));
    expect(scenario.askLevelId).toBe(2);
  });

  test("a higher level knows more words", async () => {
    const levels = await course();
    expect(buildScenario(levels, 3).knownWords.length).toBeGreaterThan(68);
    expect(buildScenario(levels, 10).knownWords.length).toBeLessThanOrEqual(150);
  });

  test("the eleven turns: the opener, her eight answers, two questions", async () => {
    const { turns } = buildScenario(await course(), 4);
    expect(turns.map((turn) => [turn.index, turn.kind, turn.mode, turn.levelId])).toEqual([
      [1, "scene-open", "scene", 4],
      ...[2, 3, 4, 5, 6, 7, 8].map((index) => [index, "scene-reply", "scene", 4]),
      [9, "scene-last", "scene", 4],
      [10, "ask", "ask", 4],
      [11, "ask", "ask", 4],
    ]);
    expect(turns.map((turn) => turn.text)).toEqual([START, ...LEARNER_LINES, ...QUESTIONS]);
  });

  test("the scenario cannot be changed by its user", async () => {
    const scenario = buildScenario(await course(), 2);
    expect(Object.isFrozen(scenario) && Object.isFrozen(scenario.turns) && Object.isFrozen(scenario.turns[0])).toBe(true);
    expect(Object.isFrozen(scenario.knownWords)).toBe(true);
  });

  test.each([1, 11, 2.5, "2", null])("level %s is refused", async (levelId) => {
    const levels = await course();
    expect(() => buildScenario(levels, levelId)).toThrow(RangeError);
  });
});
