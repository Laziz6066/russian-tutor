import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// Level 3 ("Raqamlar va pul") teaches every ten and every hundred. A word taught
// here must not be taught again in another level: content-unique.test.js forbids
// the same text in two items, and a later level would otherwise repeat it.

const CONTENT_DIR = new URL("../site/content/", import.meta.url);
const LEVEL_THREE = "level-03.json";

const TENS_AND_HUNDREDS = [
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот",
];

const readJson = (name) => JSON.parse(readFileSync(new URL(name, CONTENT_DIR), "utf8"));
const itemsOf = (level) => level.lessons.flatMap((lesson) => lesson.items);
const lowerRu = (items) => items.map((item) => item.ru.toLowerCase());

describe("level 3 teaches every ten and hundred", () => {
  const levelThreeWords = lowerRu(itemsOf(readJson(LEVEL_THREE)));

  test.each(TENS_AND_HUNDREDS)("level 3 has an item «%s»", (word) => {
    expect(levelThreeWords).toContain(word);
  });
});

describe("no other level repeats those words", () => {
  const otherLevels = readJson("levels.json").filter((entry) => entry.file !== LEVEL_THREE);

  test("the scan covers the other levels", () => {
    expect(otherLevels.length).toBeGreaterThan(0);
  });

  test("no item of another level has one of those Russian words as its text", () => {
    const repeats = otherLevels.flatMap((entry) =>
      itemsOf(readJson(entry.file))
        .filter((item) => TENS_AND_HUNDREDS.includes(item.ru.toLowerCase()))
        .map((item) => `${item.id} repeats «${item.ru}»`),
    );
    expect(repeats).toEqual([]);
  });
});
