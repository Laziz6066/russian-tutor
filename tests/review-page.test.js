// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { loadReviewData, renderReview, showReview } from "../site/js/review-page.js";

// Not `new URL(..., import.meta.url)`: Vite rewrites that pattern in the browser-like environment.
const CONTENT = join(import.meta.dirname, "..", "site", "content");
const readJson = (name) => JSON.parse(readFileSync(join(CONTENT, name), "utf8"));

const index = readJson("levels.json");
const levelFiles = Object.fromEntries(index.map((entry) => [`content/${entry.file}`, readJson(entry.file)]));
const files = { "content/levels.json": index, ...levelFiles };

/** fetch stand-in: path -> JSON map, 404 for anything else. */
const fakeFetch = (map) => async (path) =>
  path in map ? { ok: true, status: 200, json: async () => structuredClone(map[path]) } : { ok: false, status: 404, json: async () => ({}) };

const count = (level, field) => level.lessons.reduce((total, lesson) => total + lesson[field].length, 0);
const section = (root, id) => root.querySelector(`section[data-level="${id}"]`);
const cells = (row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent);

let root;
beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement("main");
  document.body.append(root);
});

describe("loadReviewData", () => {
  test("loads the index and every level file", async () => {
    const rows = await loadReviewData(fakeFetch(files));
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.error === null && row.level.id === row.entry.id)).toBe(true);
  });

  test("a level file that is missing becomes an error for that level only", async () => {
    const { "content/level-03.json": _gone, ...rest } = files;
    const rows = await loadReviewData(fakeFetch(rest));
    expect(rows[2].level).toBeNull();
    expect(rows[2].error).toContain("level-03.json");
    expect(rows.filter((row) => row.error === null)).toHaveLength(9);
  });

  test("a level file that is not JSON becomes an error for that level only", async () => {
    const broken = async (path) =>
      path === "content/level-02.json"
        ? { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token"); } }
        : fakeFetch(files)(path);
    const rows = await loadReviewData(broken);
    expect(rows[1].error).toContain("level-02.json");
    expect(rows.filter((row) => row.error === null)).toHaveLength(9);
  });

  test("the index itself failing rejects", async () => {
    await expect(loadReviewData(fakeFetch({}))).rejects.toThrow("levels.json");
  });
});

describe("renderReview with the real content", () => {
  let page;
  beforeEach(async () => {
    page = renderReview(await loadReviewData(fakeFetch(files)));
    root.append(page);
  });

  test("shows all 10 levels in order, with both titles", () => {
    const sections = [...page.querySelectorAll("section[data-level]")];
    expect(sections.map((el) => el.dataset.level)).toEqual(index.map((entry) => String(entry.id)));
    for (const entry of index) {
      const heading = section(page, entry.id).querySelector("h2").textContent;
      expect(heading).toContain(entry.titleUz);
      expect(heading).toContain(entry.titleRu);
    }
  });

  test("has one item row per item and one sentence row per sentence, in every level", () => {
    for (const entry of index) {
      const level = levelFiles[`content/${entry.file}`];
      const el = section(page, entry.id);
      expect(el.querySelectorAll("tr.review-item-row")).toHaveLength(count(level, "items"));
      expect(el.querySelectorAll("tr.review-sentence-row")).toHaveLength(count(level, "sentences"));
    }
  });

  test("an item row reads Rus | O'zbek | tr | Izoh", () => {
    const items = levelFiles["content/level-02.json"].lessons.flatMap((lesson) => lesson.items);
    const index = items.findIndex((candidate) => candidate.noteUz);
    const row = section(page, 2).querySelectorAll("tr.review-item-row")[index];
    const item = items[index];
    expect(cells(row)).toEqual([item.ru, item.uz, item.tr, item.noteUz]);
  });

  test("the table head is Rus | O'zbek | tr | Izoh", () => {
    const heads = [...section(page, 1).querySelector("table thead tr").querySelectorAll("th")].map((th) => th.textContent);
    expect(heads).toEqual(["Rus", "O'zbek", "tr", "Izoh"]);
  });

  test("a letter shows its sound and its example word in the Izoh column", () => {
    const letter = levelFiles["content/level-01.json"].lessons[0].items[0];
    const row = section(page, 1).querySelector("tr.review-item-row");
    const note = cells(row)[3];
    expect(note).toContain(letter.noteUz);
    expect(note).toContain(letter.sound);
    expect(note).toContain(letter.example.ru);
    expect(note).toContain(letter.example.uz);
    expect(note).toContain(letter.example.tr);
  });

  test("shows every lesson's tipUz and every sentence's Russian and Uzbek", () => {
    for (const entry of index) {
      const level = levelFiles[`content/${entry.file}`];
      const text = section(page, entry.id).textContent;
      for (const lesson of level.lessons) {
        if (lesson.tipUz) expect(text).toContain(lesson.tipUz);
        for (const sentence of lesson.sentences) {
          expect(text).toContain(sentence.ru);
          expect(text).toContain(sentence.uz);
        }
      }
    }
  });

  test("shows each level's goalUz", () => {
    for (const entry of index) {
      expect(section(page, entry.id).textContent).toContain(levelFiles[`content/${entry.file}`].goalUz);
    }
  });

  test("shows the approved status of each level in words", () => {
    for (const entry of index) {
      const badge = section(page, entry.id).querySelector(".badge");
      const approved = levelFiles[`content/${entry.file}`].approved;
      expect(badge.textContent).toContain(approved ? "approved: да" : "approved: нет");
      expect(badge.classList.contains(approved ? "badge--open" : "badge--closed")).toBe(true);
    }
  });

  test("has the owner's header line and no link except jumps inside the page", () => {
    expect(page.textContent).toContain("Проверьте узбекский текст. Чтобы открыть уровень ученице, скажите Claude „ок“ на уровень.");
    const links = [...page.querySelectorAll("a")];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.getAttribute("href")).toMatch(/^#level-\d+$/);
  });
});

describe("renderReview with trouble", () => {
  test("a level that failed to load shows an error line and the others still render", async () => {
    const { "content/level-03.json": _gone, ...rest } = files;
    const page = renderReview(await loadReviewData(fakeFetch(rest)));
    expect(section(page, 3).querySelector(".level__error").textContent).toContain("level-03.json");
    expect(section(page, 3).querySelector("table")).toBeNull();
    expect(section(page, 4).querySelectorAll("tr.review-item-row").length).toBeGreaterThan(0);
  });

  test("a level with an unexpected shape is reported, not a blank page", () => {
    const page = renderReview([
      { entry: index[0], level: { id: 1, titleUz: "X", titleRu: "Y", approved: true, lessons: "nope" }, error: null },
      { entry: index[1], level: levelFiles["content/level-02.json"], error: null },
    ]);
    expect(section(page, 1).querySelector(".level__error")).not.toBeNull();
    expect(section(page, 2).querySelectorAll("tr.review-item-row").length).toBeGreaterThan(0);
  });

  test("text from the files is shown as text, never as markup", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const level = structuredClone(levelFiles["content/level-02.json"]);
    level.lessons[0].items[0].uz = evil;
    level.lessons[0].tipUz = evil;
    const page = renderReview([{ entry: index[1], level, error: null }]);
    expect(page.querySelector("img")).toBeNull();
    expect(page.textContent).toContain(evil);
  });
});

describe("showReview", () => {
  test("fills the page", async () => {
    await showReview(root, fakeFetch(files));
    expect(root.querySelectorAll("section[data-level]")).toHaveLength(10);
  });

  test("a levels.json entry that is not an object: the error line replaces \"Загрузка…\", it does not stay", async () => {
    root.replaceChildren(document.createElement("p"));
    root.firstChild.textContent = "Загрузка…";
    await showReview(root, fakeFetch({ "content/levels.json": [null] }));
    expect(root.textContent).not.toContain("Загрузка");
    expect(root.querySelector(".review__error").textContent).toContain("Не удалось");
    expect(root.querySelectorAll("section[data-level]")).toHaveLength(0);
  });

  test("entries that are objects without a file or id still draw, each as an error section", async () => {
    await showReview(root, fakeFetch({ "content/levels.json": [{}, 7] }));
    expect(root.querySelector(".review__error")).toBeNull();
    const sections = root.querySelectorAll("section.level");
    expect(sections).toHaveLength(2);
    for (const section of sections) expect(section.querySelector(".level__error")).not.toBeNull();
  });

  test("when levels.json cannot be loaded, says so", async () => {
    await showReview(root, fakeFetch({}));
    expect(root.querySelector(".review__error").textContent).toContain("levels.json");
    expect(root.querySelectorAll("section[data-level]")).toHaveLength(0);
  });
});
