import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { isDevRequest, loadAllLevels } from "../site/js/load-levels.js";

const CONTENT = new URL("../site/content/", import.meta.url);

/** Real content files, parsed fresh for each test. */
function realFiles() {
  const files = { "content/levels.json": JSON.parse(readFileSync(new URL("levels.json", CONTENT), "utf8")) };
  for (const entry of files["content/levels.json"]) {
    files[`content/${entry.file}`] = JSON.parse(readFileSync(new URL(entry.file, CONTENT), "utf8"));
  }
  return files;
}

/** fetch stand-in: serves the given path -> JSON map, 404 for anything else. */
function fakeFetch(files) {
  return async (path) => {
    if (!(path in files)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => structuredClone(files[path]) };
  };
}

describe("isDevRequest", () => {
  test("is on for ?dev=1 on localhost and 127.0.0.1", () => {
    expect(isDevRequest({ hostname: "localhost", search: "?dev=1" })).toBe(true);
    expect(isDevRequest({ hostname: "127.0.0.1", search: "?x=2&dev=1" })).toBe(true);
  });

  test("is never on for any other host", () => {
    for (const hostname of ["someone.github.io", "localhost.evil.com", "127.0.0.1.nip.io", "example.com", ""]) {
      expect(isDevRequest({ hostname, search: "?dev=1" })).toBe(false);
    }
  });

  test("needs exactly dev=1", () => {
    for (const search of ["", "?dev=0", "?dev=true", "?dev", "?xdev=1", "?dev=11"]) {
      expect(isDevRequest({ hostname: "localhost", search })).toBe(false);
    }
  });
});

describe("loadAllLevels", () => {
  test("loads every level of the index in order, all valid, with the approval of its file", async () => {
    const files = realFiles();
    const index = files["content/levels.json"];
    const { levels, problems } = await loadAllLevels(fakeFetch(files));
    expect(problems).toEqual([]);
    expect(levels).toHaveLength(index.length);
    expect(levels.map((level) => level.id)).toEqual(index.map((entry) => entry.id));
    // Expectations come from the fetched files, so flipping `approved` in the
    // shipped content (the launch step) cannot break this test.
    expect(levels.map((level) => level.approved)).toEqual(index.map((entry) => files[`content/${entry.file}`].approved));
    expect(levels.map((level) => level.lessons.length)).toEqual(
      index.map((entry) => files[`content/${entry.file}`].lessons.length),
    );
    expect(levels.some((level) => level.invalid !== undefined)).toBe(false);
  });

  test("dev mode treats every valid level as approved", async () => {
    const { levels } = await loadAllLevels(fakeFetch(realFiles()), { dev: true });
    expect(levels.every((level) => level.approved === true)).toBe(true);
  });

  test("approved flag from the file is kept outside dev mode", async () => {
    const files = realFiles();
    const entries = files["content/levels.json"];
    for (const entry of entries) files[`content/${entry.file}`].approved = entry.id === 1;
    const { levels } = await loadAllLevels(fakeFetch(files));
    expect(levels.map((level) => level.approved)).toEqual(entries.map((entry) => entry.id === 1));
  });

  test("an invalid level becomes a closed stub and is reported; the others load", async () => {
    const files = realFiles();
    files["content/level-03.json"].lessons = [];
    files["content/level-03.json"].approved = true;
    const { levels, problems } = await loadAllLevels(fakeFetch(files), { dev: true });
    const entry = files["content/levels.json"][2];
    expect(levels).toHaveLength(files["content/levels.json"].length);
    expect(levels[2]).toEqual({
      id: 3,
      titleUz: entry.titleUz,
      titleRu: entry.titleRu,
      approved: false,
      goalUz: "",
      lessons: [],
      invalid: true,
    });
    expect(levels[0].approved).toBe(true);
    expect(problems).toHaveLength(1);
    expect(problems[0].levelId).toBe(3);
    expect(problems[0].errors.length).toBeGreaterThan(0);
  });

  test("a file whose id does not match the index is invalid", async () => {
    const files = realFiles();
    files["content/level-02.json"] = files["content/level-05.json"];
    const { levels, problems } = await loadAllLevels(fakeFetch(files));
    expect(levels[1].invalid).toBe(true);
    expect(problems.map((problem) => problem.levelId)).toContain(2);
  });

  test("a missing level file rejects, so the caller can show a retry card", async () => {
    const files = realFiles();
    delete files["content/level-07.json"];
    await expect(loadAllLevels(fakeFetch(files))).rejects.toThrow("level-07.json");
  });

  test("a network error rejects", async () => {
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(loadAllLevels(offline)).rejects.toThrow();
  });
});
