import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { normalize } from "../site/js/exercises.js";

// Regression guard for hand-edited translations. A choice exercise shows one
// item's meaning with several options; if two word/phrase items normalize to the
// same `uz` (or the same `ru`), such an exercise can have two right answers.
// Items of kind "letter" are not part of the check.

const CONTENT_DIR = new URL("../site/content/", import.meta.url);
const CHECKED_KINDS = ["word", "phrase"];

const readJson = (name) => JSON.parse(readFileSync(new URL(name, CONTENT_DIR), "utf8"));

/**
 * Pairs of items whose `field` is the same text once normalized the way answers
 * are compared (case, ё/е, punctuation, spaces).
 * @param {{id: string, kind: string}[]} items
 * @param {"ru"|"uz"} field
 * @returns {string[]} one readable line per collision, naming both ids and the text
 */
function findCollisions(items, field) {
  const firstSeen = new Map();
  const found = [];
  for (const item of items.filter((candidate) => CHECKED_KINDS.includes(candidate.kind))) {
    const key = normalize(item[field]);
    const first = firstSeen.get(key);
    if (first) found.push(`${first.id} and ${item.id} have the same ${field}: "${key}"`);
    else firstSeen.set(key, item);
  }
  return found;
}

describe("findCollisions (the guard itself)", () => {
  const items = [
    { id: "x-a", kind: "word", ru: "Ёлка", uz: "archa" },
    { id: "x-b", kind: "phrase", ru: "елка!", uz: "Archa." },
    { id: "x-c", kind: "word", ru: "дом", uz: "uy" },
    { id: "x-d", kind: "letter", ru: "дом", uz: "uy" },
  ];

  test("reports two items whose text differs only in case, ё/е or punctuation, naming both ids", () => {
    expect(findCollisions(items, "ru")).toEqual(['x-a and x-b have the same ru: "елка"']);
    expect(findCollisions(items, "uz")).toEqual(['x-a and x-b have the same uz: "archa"']);
  });

  test("ignores letters and reports nothing for distinct texts", () => {
    expect(findCollisions(items.slice(2), "ru")).toEqual([]);
  });
});

describe("shipped lesson items", () => {
  const index = readJson("levels.json");
  const items = index.flatMap((entry) =>
    readJson(entry.file).lessons.flatMap((lesson) => lesson.items),
  );

  test("the scan reads the words and phrases of every level in levels.json", () => {
    expect(index.length).toBeGreaterThan(0);
    expect(items.filter((item) => CHECKED_KINDS.includes(item.kind)).length).toBeGreaterThan(0);
  });

  test("no two words or phrases share the same Russian text (across all levels)", () => {
    expect(findCollisions(items, "ru")).toEqual([]);
  });

  test("no two words or phrases share the same Uzbek text (across all levels)", () => {
    expect(findCollisions(items, "uz")).toEqual([]);
  });
});
