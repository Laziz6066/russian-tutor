import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import {
  ContentFormatError,
  itemIndex,
  loadLevel,
  loadLevelIndex,
  toLevelMeta,
  validateLevel,
} from "../site/js/content.js";

const FIXTURE_URL = new URL("./fixtures/level-test.json", import.meta.url);
const CONTENT_DIR = new URL("../site/content/", import.meta.url);

const readFixture = () => JSON.parse(readFileSync(FIXTURE_URL, "utf8"));

/** Deep copy of the fixture, changed by `edit`. */
function broken(edit) {
  const level = readFixture();
  edit(level);
  return level;
}

const word = (level) => level.lessons[1].items[0];

describe("validateLevel", () => {
  test("the fixture level is valid", () => {
    expect(validateLevel(readFixture())).toEqual([]);
  });

  test("a duplicate item id is an error that names the id", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[2].items[0].id = "1-privet";
      }),
    );
    expect(errors.some((e) => e.includes("1-privet") && /duplicate/i.test(e))).toBe(true);
  });

  test("sentence words that do not add up to ru are an error", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[1].sentences[0].words = ["Привет", "дела"];
      }),
    );
    expect(errors.some((e) => e.includes("1-2") && /words/i.test(e))).toBe(true);
  });

  test("sentence words may differ from ru only by final punctuation", () => {
    const level = broken((l) => {
      l.lessons[2].sentences[0].words = ["Это", "моя", "мама."];
    });
    expect(validateLevel(level)).toEqual([]);
  });

  test("sound on a word is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).sound = "privet";
      }),
    );
    expect(errors.some((e) => e.includes("1-privet") && /sound/i.test(e))).toBe(true);
  });

  test("example on a word is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).example = { ru: "да", uz: "ha", tr: "da" };
      }),
    );
    expect(errors.some((e) => e.includes("1-privet") && /example/i.test(e))).toBe(true);
  });

  test("an item id without the level prefix is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).id = "2-privet";
      }),
    );
    expect(errors.some((e) => e.includes("2-privet") && /prefix/i.test(e))).toBe(true);
  });

  test("an item id that is not a latin slug is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).id = "1-Привет";
      }),
    );
    expect(errors.some((e) => e.includes("1-Привет"))).toBe(true);
  });

  test("a lesson id without the level number is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[3].id = "2-4";
      }),
    );
    expect(errors.some((e) => e.includes("2-4"))).toBe(true);
  });

  test("duplicate lesson ids are an error", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[3].id = "1-3";
      }),
    );
    expect(errors.some((e) => e.includes("1-3") && /duplicate/i.test(e))).toBe(true);
  });

  test("a level needs 4 to 6 lessons", () => {
    const few = broken((level) => {
      level.lessons = level.lessons.slice(0, 3);
    });
    expect(validateLevel(few).some((e) => /lessons/i.test(e))).toBe(true);
    const many = broken((level) => {
      const copy = level.lessons[3];
      level.lessons.push(
        { ...copy, id: "1-5", items: [{ ...copy.items[1], id: "1-voda-5" }], sentences: [] },
        { ...copy, id: "1-6", items: [{ ...copy.items[1], id: "1-voda-6" }], sentences: [] },
        { ...copy, id: "1-7", items: [{ ...copy.items[1], id: "1-voda-7" }], sentences: [] },
      );
    });
    expect(validateLevel(many).some((e) => /lessons/i.test(e))).toBe(true);
  });

  test("the level id must be an integer from 1 to 10", () => {
    for (const id of [0, 11, 1.5, "1", null]) {
      const errors = validateLevel(broken((level) => (level.id = id)));
      expect(errors.some((e) => /level id/i.test(e))).toBe(true);
    }
  });

  test("required level fields are checked", () => {
    const errors = validateLevel(
      broken((level) => {
        level.titleUz = "";
        delete level.titleRu;
        level.approved = "yes";
        level.goalUz = 5;
      }),
    );
    for (const field of ["titleUz", "titleRu", "approved", "goalUz"]) {
      expect(errors.some((e) => e.includes(field))).toBe(true);
    }
  });

  test("an unknown kind and missing item fields are errors", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[2].items[1].kind = "verb";
        delete level.lessons[2].items[2].tr;
        level.lessons[2].items[0].uz = "  ";
      }),
    );
    expect(errors.some((e) => e.includes("1-papa") && /kind/i.test(e))).toBe(true);
    expect(errors.some((e) => e.includes("1-brat") && e.includes("tr"))).toBe(true);
    expect(errors.some((e) => e.includes("1-mama") && e.includes("uz"))).toBe(true);
  });

  test("a lesson without items is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[0].items = [];
      }),
    );
    expect(errors.some((e) => e.includes("1-1") && /items/i.test(e))).toBe(true);
  });

  test("sentence fields are checked", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[1].sentences[0] = { ru: "Да.", uz: "", words: "Да" };
      }),
    );
    expect(errors.some((e) => e.includes("1-2") && e.includes("uz"))).toBe(true);
    expect(errors.some((e) => e.includes("1-2") && e.includes("words"))).toBe(true);
  });

  test("tr with Cyrillic and ru without Cyrillic are errors", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).tr = "приВЕТ";
        level.lessons[1].items[1].ru = "Spasibo";
      }),
    );
    expect(errors.some((e) => e.includes("1-privet") && e.includes("tr"))).toBe(true);
    expect(errors.some((e) => e.includes("1-spasibo") && e.includes("ru"))).toBe(true);
  });

  test("a typographic apostrophe in Uzbek text is an error", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[1].items[3].uz = "yo\u02bbq";
      }),
    );
    expect(errors.some((e) => e.includes("1-net") && /apostrophe/i.test(e))).toBe(true);
  });

  test("an item field containing '=' is an error (pairs use it as a separator)", () => {
    const errors = validateLevel(
      broken((level) => {
        word(level).uz = "sa=lom";
      }),
    );
    expect(errors.some((e) => e.includes("1-privet") && e.includes("="))).toBe(true);
  });

  test("an example needs ru, uz and tr", () => {
    const errors = validateLevel(
      broken((level) => {
        level.lessons[0].items[0].example = { ru: "арбуз" };
      }),
    );
    expect(errors.some((e) => e.includes("1-a") && /example/i.test(e))).toBe(true);
  });

  test("a letter must have sound and example", () => {
    const errors = validateLevel(
      broken((level) => {
        delete level.lessons[0].items[0].sound;
        delete level.lessons[0].items[1].example;
      }),
    );
    expect(errors.some((e) => e.includes("1-a") && e.includes("sound"))).toBe(true);
    expect(errors.some((e) => e.includes("1-o") && e.includes("example"))).toBe(true);
    expect(errors.some((e) => e.includes("1-m"))).toBe(false);
  });

  describe("lesson size", () => {
    const wordItems = (count) =>
      Array.from({ length: count }, (_, i) => ({
        id: `1-slovo-${i}`,
        kind: "word",
        ru: `Слово${i}`,
        uz: `soz ${i}`,
        tr: `SLOva ${i}`,
      }));
    const sentences = (count) =>
      Array.from({ length: count }, (_, i) => ({ ru: `Да ${i}`, uz: `Ha ${i}`, words: ["Да", String(i)] }));
    const sized = (itemCount, sentenceCount) =>
      validateLevel(
        broken((level) => {
          level.lessons[3].items = wordItems(itemCount);
          level.lessons[3].sentences = sentences(sentenceCount);
        }),
      );

    test("8 items with 3 sentences still fit in 12 exercises", () => {
      expect(sized(8, 3)).toEqual([]);
    });

    test("a lesson with items + sentences + 1 above 12 is an error", () => {
      const errors = sized(8, 4);
      expect(errors.some((e) => e.includes("1-4") && /12/.test(e))).toBe(true);
    });

    test("a lesson with more than 8 items is an error", () => {
      const errors = sized(9, 0);
      expect(errors.some((e) => e.includes("1-4") && /8 items/.test(e))).toBe(true);
      expect(sized(8, 0)).toEqual([]);
    });
  });

  test("never throws and never mutates, whatever it is given", () => {
    for (const garbage of [null, undefined, 5, "level", [], {}, { lessons: "x" }, { id: 1, lessons: [null, 3, {}] }]) {
      const errors = validateLevel(garbage);
      expect(Array.isArray(errors)).toBe(true);
      expect(errors.length).toBeGreaterThan(0);
    }
    const level = readFixture();
    Object.freeze(level);
    expect(() => validateLevel(level)).not.toThrow();
    expect(level).toEqual(readFixture());
  });
});

describe("toLevelMeta / itemIndex", () => {
  test("toLevelMeta returns exactly {id, approved, lessonIds}", () => {
    expect(toLevelMeta(readFixture())).toEqual({
      id: 1,
      approved: true,
      lessonIds: ["1-1", "1-2", "1-3", "1-4"],
    });
  });

  test("an unapproved level stays unapproved", () => {
    expect(toLevelMeta({ ...readFixture(), approved: false }).approved).toBe(false);
  });

  test("itemIndex maps every item id to its item", () => {
    const level = readFixture();
    const index = itemIndex([level]);
    const ids = level.lessons.flatMap((lesson) => lesson.items.map((item) => item.id));
    expect([...index.keys()].sort()).toEqual([...ids].sort());
    expect(index.get("1-voda").ru).toBe("Вода");
    expect(index.get("1-a").kind).toBe("letter");
  });

  test("itemIndex of no levels is empty", () => {
    expect(itemIndex([]).size).toBe(0);
  });
});

/** Fake fetch answering from a map of path -> response init. */
function fakeFetch(routes) {
  return vi.fn(async (path) => {
    const route = routes[path];
    if (!route) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: route.ok ?? true, status: route.status ?? 200, json: async () => route.body };
  });
}

describe("loadLevelIndex / loadLevel", () => {
  const entry = { id: 1, file: "level-01.json", titleUz: "Sinov", titleRu: "Тест" };

  test("loadLevelIndex fetches the relative content/levels.json", async () => {
    const fetchFn = fakeFetch({ "content/levels.json": { body: [entry] } });
    await expect(loadLevelIndex(fetchFn)).resolves.toEqual([entry]);
    expect(fetchFn).toHaveBeenCalledWith("content/levels.json");
  });

  test("loadLevel fetches content/<file>", async () => {
    const level = readFixture();
    const fetchFn = fakeFetch({ "content/level-01.json": { body: level } });
    await expect(loadLevel(entry, fetchFn)).resolves.toEqual(level);
    expect(fetchFn).toHaveBeenCalledWith("content/level-01.json");
  });

  test("a non-OK response throws a clear Error", async () => {
    const fetchFn = fakeFetch({});
    await expect(loadLevelIndex(fetchFn)).rejects.toThrow(/content\/levels\.json.*404/);
    await expect(loadLevel(entry, fetchFn)).rejects.toThrow(/content\/level-01\.json.*404/);
  });

  test("a body that is not valid JSON throws a clear Error", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    }));
    await expect(loadLevelIndex(fetchFn)).rejects.toThrow(/content\/levels\.json/);
  });

  test("bad JSON and a non-object level are ContentFormatError, network and HTTP failures are not", async () => {
    const badJson = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    }));
    await expect(loadLevel(entry, badJson)).rejects.toBeInstanceOf(ContentFormatError);
    const notAnObject = fakeFetch({ "content/level-01.json": { body: [1, 2] } });
    await expect(loadLevel(entry, notAnObject)).rejects.toBeInstanceOf(ContentFormatError);
    await expect(loadLevel(entry, fakeFetch({}))).rejects.not.toBeInstanceOf(ContentFormatError);
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(loadLevel(entry, offline)).rejects.not.toBeInstanceOf(ContentFormatError);
  });

  test("an index that is not an array throws", async () => {
    const fetchFn = fakeFetch({ "content/levels.json": { body: { id: 1 } } });
    await expect(loadLevelIndex(fetchFn)).rejects.toThrow(/content\/levels\.json/);
  });

  test("a network failure propagates as an Error", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(loadLevelIndex(fetchFn)).rejects.toThrow();
  });
});

describe("shipped content", () => {
  const files = existsSync(CONTENT_DIR)
    ? readdirSync(CONTENT_DIR).filter((name) => /^level-.*\.json$/.test(name))
    : [];
  const levels = files.map((name) => ({
    name,
    level: JSON.parse(readFileSync(new URL(name, CONTENT_DIR), "utf8")),
  }));

  test("every site/content/level-*.json passes validateLevel", () => {
    for (const { name, level } of levels) {
      expect({ name, errors: validateLevel(level) }).toEqual({ name, errors: [] });
    }
  });

  test("level ids and item ids are unique across all level files", () => {
    const levelIds = levels.map(({ level }) => level.id);
    expect(new Set(levelIds).size).toBe(levelIds.length);
    const itemIds = levels.flatMap(({ level }) =>
      level.lessons.flatMap((lesson) => lesson.items.map((item) => item.id)),
    );
    expect(new Set(itemIds).size).toBe(itemIds.length);
  });

  describe("levels.json index", () => {
    const index = JSON.parse(readFileSync(new URL("levels.json", CONTENT_DIR), "utf8"));

    test("lists levels 1..10 in order", () => {
      expect(index.map((entry) => entry.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    test("every entry has a title in both languages and a unique level-NN.json file", () => {
      for (const entry of index) {
        expect(entry.file).toBe(`level-${String(entry.id).padStart(2, "0")}.json`);
        expect(entry.titleUz.trim()).not.toBe("");
        expect(entry.titleRu.trim()).not.toBe("");
      }
      expect(new Set(index.map((entry) => entry.file)).size).toBe(index.length);
    });

    test("every index entry has a level file that matches it", () => {
      const byFile = new Map(levels.map(({ name, level }) => [name, level]));
      for (const entry of index) {
        const level = byFile.get(entry.file);
        expect(level, `missing level file ${entry.file}`).toBeDefined();
        expect({ file: entry.file, id: level.id, titleUz: level.titleUz, titleRu: level.titleRu }).toEqual({
          file: entry.file,
          id: entry.id,
          titleUz: entry.titleUz,
          titleRu: entry.titleRu,
        });
      }
      for (const { name } of levels) {
        expect(index.some((entry) => entry.file === name)).toBe(true);
      }
    });
  });
});
