import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { PAIR_SEPARATOR, buildExercises, checkAnswer, hasLatin, normalize } from "../site/js/exercises.js";

const level = JSON.parse(readFileSync(new URL("./fixtures/level-test.json", import.meta.url), "utf8"));
const lessonById = (id) => level.lessons.find((lesson) => lesson.id === id);
const allItems = level.lessons.flatMap((lesson) => lesson.items);
const itemById = (id) => allItems.find((item) => item.id === id);

/** Small seeded PRNG (mulberry32): the same seed gives the same sequence. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const build = (lessonId, options = {}) =>
  buildExercises(lessonById(lessonId), {
    hasVoice: true,
    reviewItems: [],
    rng: seeded(7),
    poolItems: allItems,
    ...options,
  });

const CHOICE_TYPES = ["choice-ru-uz", "choice-uz-ru", "listen", "letter-sound", "read"];
const choices = (exercises) => exercises.filter((ex) => CHOICE_TYPES.includes(ex.type));
const norm = (text) => normalize(text);

describe("normalize / hasLatin", () => {
  test("lowercases, folds yo, trims, collapses spaces and drops punctuation", () => {
    expect(normalize("  Ёлка,  «Привет»! ")).toBe("елка привет");
    expect(normalize("Как   дела?")).toBe("как дела");
    expect(normalize("кто-то; что:")).toBe("ктото что");
    expect(normalize('"да".')).toBe("да");
  });

  test("handles non-breaking spaces and decomposed letters", () => {
    expect(normalize("как\u00a0дела")).toBe("как дела");
    expect(normalize("кра\u0438\u0306")).toBe(normalize("край"));
  });

  test("hasLatin", () => {
    expect(hasLatin("voda")).toBe(true);
    expect(hasLatin("вода a")).toBe(true);
    expect(hasLatin("вода")).toBe(false);
    expect(hasLatin("")).toBe(false);
    expect(hasLatin("123 !")).toBe(false);
  });
});

describe("checkAnswer normalization", () => {
  const ex = { type: "type", itemId: "1-voda", prompt: "suv", answer: "вода" };

  test("case, spaces and punctuation are not mistakes", () => {
    for (const response of ["Вода", " вода. ", "ВОДА!", "вода"]) {
      expect(checkAnswer(ex, response)).toBe(true);
    }
  });

  test("yo and ye are equivalent", () => {
    const yolka = { type: "type", prompt: "archa", answer: "ёлка" };
    expect(checkAnswer(yolka, "ёлка")).toBe(true);
    expect(checkAnswer(yolka, "елка")).toBe(true);
    expect(checkAnswer({ ...yolka, answer: "елка" }, "Ёлка")).toBe(true);
  });

  test("a different word, empty text and non-strings are wrong", () => {
    expect(checkAnswer(ex, "вода2")).toBe(false);
    expect(checkAnswer(ex, "")).toBe(false);
    expect(checkAnswer(ex, undefined)).toBe(false);
    expect(checkAnswer(ex, ["вода"])).toBe(false);
  });

  test("choice answers compare the chosen option text", () => {
    const choice = { type: "choice-ru-uz", prompt: "Вода", answer: "suv", options: ["suv", "non", "ona", "ota"] };
    expect(checkAnswer(choice, "suv")).toBe(true);
    expect(checkAnswer(choice, "non")).toBe(false);
  });

  test("build compares the words in order", () => {
    const sentence = { type: "build", prompt: "Salom", answer: ["Привет,", "как", "дела"] };
    expect(checkAnswer(sentence, ["Привет,", "как", "дела"])).toBe(true);
    expect(checkAnswer(sentence, ["привет", "как", "дела"])).toBe(true);
    expect(checkAnswer(sentence, ["как", "Привет,", "дела"])).toBe(false);
    expect(checkAnswer(sentence, ["Привет,", "как"])).toBe(false);
    expect(checkAnswer(sentence, "Привет, как дела")).toBe(false);
  });

  test("pairs are right only when every attempt is a right pair", () => {
    const pairs = { type: "pairs", prompt: "", answer: ["вода=suv", "мама=ona", "папа=ota", "брат=aka"] };
    const clean = ["вода=suv", "мама=ona", "папа=ota", "брат=aka"];
    expect(checkAnswer(pairs, clean)).toBe(true);
    expect(checkAnswer(pairs, ["мама=ona", "брат=aka", "папа=ota", "вода=suv"])).toBe(true);
    expect(checkAnswer(pairs, ["вода=suv", "мама=ota", "мама=ona", "папа=ota", "брат=aka"])).toBe(false);
    expect(checkAnswer(pairs, ["вода=suv", "мама=ona"])).toBe(false);
    expect(checkAnswer(pairs, [])).toBe(false);
    expect(checkAnswer(pairs, "вода=suv")).toBe(false);
  });
});

describe("buildExercises", () => {
  test("hasVoice: false gives no listen and no speak", () => {
    for (const lesson of level.lessons) {
      const exercises = build(lesson.id, { hasVoice: false });
      expect(exercises.some((ex) => ex.type === "listen")).toBe(false);
      expect(exercises.some((ex) => "speak" in ex)).toBe(false);
    }
  });

  test("hasVoice: true adds listen for word lessons, with speak = the Russian text", () => {
    const exercises = build("1-2", { hasVoice: true });
    const listen = exercises.filter((ex) => ex.type === "listen");
    expect(listen.length).toBeGreaterThan(0);
    for (const ex of listen) {
      expect(ex.speak).toBe(itemById(ex.itemId).ru);
      expect(ex.prompt).toBe("");
      expect(ex.answer).toBe(itemById(ex.itemId).uz);
    }
  });

  test("a lesson never has more than 12 exercises", () => {
    const big = {
      id: "1-9",
      titleUz: "Katta",
      items: Array.from({ length: 6 }, (_, i) => ({
        id: `1-w${i}`,
        kind: "word",
        ru: `Слово${"абвгде"[i]}`,
        uz: `soz${i}`,
        tr: `SLOva${i}`,
      })),
      sentences: [0, 1, 2, 3].map((i) => ({ ru: `Раз${i} два`, uz: `bir${i}`, words: [`Раз${i}`, "два"] })),
    };
    const reviewItems = allItems.slice(0, 5);
    for (let seed = 1; seed <= 20; seed += 1) {
      const exercises = buildExercises(big, { hasVoice: true, reviewItems, rng: seeded(seed), poolItems: allItems });
      expect(exercises.length).toBeLessThanOrEqual(12);
    }
    for (const lesson of level.lessons) {
      expect(build(lesson.id, { reviewItems: allItems }).length).toBeLessThanOrEqual(12);
    }
  });

  test("each choice has 4 unique options including the answer", () => {
    for (const lesson of level.lessons) {
      for (let seed = 1; seed <= 10; seed += 1) {
        const exercises = build(lesson.id, { rng: seeded(seed), reviewItems: [itemById("1-voda")] });
        expect(choices(exercises).length).toBeGreaterThan(0);
        for (const ex of choices(exercises)) {
          expect(ex.options).toHaveLength(4);
          expect(new Set(ex.options.map(norm)).size).toBe(4);
          expect(ex.options.map(norm)).toContain(norm(ex.answer));
        }
      }
    }
  });

  test("distractors are the same kind of text as the answer", () => {
    const letterSounds = allItems.filter((item) => item.kind === "letter").map((item) => item.sound);
    const letterReads = allItems.filter((item) => item.example).map((item) => item.example.tr);
    const wordUz = allItems.filter((item) => item.kind !== "letter").map((item) => item.uz);
    const wordRu = allItems.filter((item) => item.kind !== "letter").map((item) => item.ru);
    const allowed = {
      "letter-sound": letterSounds,
      read: letterReads,
      "choice-ru-uz": wordUz,
      listen: wordUz,
      "choice-uz-ru": wordRu,
    };
    for (const lesson of level.lessons) {
      for (const ex of choices(build(lesson.id))) {
        for (const option of ex.options) expect(allowed[ex.type]).toContain(option);
      }
    }
  });

  test("distractors come from the same lesson first", () => {
    const exercises = build("1-2", { poolItems: allItems });
    const lessonUz = lessonById("1-2").items.map((item) => item.uz);
    for (const ex of exercises.filter((e) => e.type === "choice-ru-uz")) {
      for (const option of ex.options) expect(lessonUz).toContain(option);
    }
  });

  test("without poolItems it uses the lesson only, with at least 2 options", () => {
    const exercises = build("1-3", { poolItems: undefined });
    const picks = choices(exercises);
    expect(picks.length).toBeGreaterThan(0);
    for (const ex of picks) {
      expect(ex.options.length).toBeGreaterThanOrEqual(2);
      expect(ex.options.length).toBeLessThanOrEqual(4);
      expect(ex.options.map(norm)).toContain(norm(ex.answer));
    }
  });

  test("a choice without any distractor is left out", () => {
    const lonely = { id: "1-8", titleUz: "Yolg'iz", items: [allItems.find((i) => i.id === "1-voda")], sentences: [] };
    const exercises = buildExercises(lonely, { hasVoice: true, reviewItems: [], rng: seeded(3) });
    expect(choices(exercises)).toEqual([]);
  });

  test("the same rng gives the same order and content", () => {
    for (const lesson of level.lessons) {
      const first = build(lesson.id, { rng: seeded(42) });
      const second = build(lesson.id, { rng: seeded(42) });
      expect(second).toEqual(first);
    }
  });

  test("a different rng shuffles differently", () => {
    const orders = new Set();
    for (let seed = 1; seed <= 8; seed += 1) {
      orders.add(JSON.stringify(build("1-2", { rng: seeded(seed) }).map((ex) => [ex.type, ex.itemId])));
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  test("Math.random is not used when rng is given", () => {
    const spy = vi.spyOn(Math, "random");
    try {
      build("1-2");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test("rng defaults to Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    try {
      const exercises = buildExercises(lessonById("1-2"), { hasVoice: false, reviewItems: [], poolItems: allItems });
      expect(exercises.length).toBeGreaterThan(0);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test("letters give letter-sound and read exercises", () => {
    const exercises = build("1-1");
    const sounds = exercises.filter((ex) => ex.type === "letter-sound");
    const reads = exercises.filter((ex) => ex.type === "read");
    expect(sounds.map((ex) => ex.itemId).sort()).toEqual(["1-a", "1-m", "1-o"]);
    expect(reads.map((ex) => ex.itemId).sort()).toEqual(["1-a", "1-m", "1-o"]);
    for (const ex of sounds) {
      const letter = itemById(ex.itemId);
      expect(ex.prompt).toBe(letter.ru);
      expect(ex.answer).toBe(letter.sound);
    }
    for (const ex of reads) {
      const letter = itemById(ex.itemId);
      expect(ex.prompt).toBe(letter.example.ru);
      expect(ex.answer).toBe(letter.example.tr);
    }
    expect(exercises.some((ex) => ["choice-ru-uz", "type", "pairs"].includes(ex.type))).toBe(false);
  });

  test("words give choice-ru-uz and choice-uz-ru with the right prompt and answer", () => {
    const exercises = build("1-3");
    const ruUz = exercises.filter((ex) => ex.type === "choice-ru-uz");
    const uzRu = exercises.filter((ex) => ex.type === "choice-uz-ru");
    expect(ruUz.length).toBeGreaterThan(0);
    expect(uzRu.length).toBeGreaterThan(0);
    for (const ex of ruUz) {
      expect(ex.prompt).toBe(itemById(ex.itemId).ru);
      expect(ex.answer).toBe(itemById(ex.itemId).uz);
      expect(ex.speak).toBe(itemById(ex.itemId).ru);
    }
    for (const ex of uzRu) {
      expect(ex.prompt).toBe(itemById(ex.itemId).uz);
      expect(ex.answer).toBe(itemById(ex.itemId).ru);
      expect("speak" in ex).toBe(false);
    }
  });

  test("every item of a lesson is practised at least once", () => {
    for (const lesson of level.lessons) {
      const practised = new Set(build(lesson.id).map((ex) => ex.itemId));
      for (const item of lesson.items) expect(practised.has(item.id)).toBe(true);
    }
  });

  test("type: only words of at most 8 letters, at most 2 per lesson", () => {
    const longWord = { id: "1-dlinnoe", kind: "word", ru: "Достопримечательность", uz: "diqqatga sazovor joy", tr: "dastaprimiCHAtelnast" };
    const lesson = { ...lessonById("1-2"), items: [...lessonById("1-2").items, longWord] };
    for (let seed = 1; seed <= 15; seed += 1) {
      const exercises = buildExercises(lesson, { hasVoice: true, reviewItems: [], rng: seeded(seed), poolItems: allItems });
      const typed = exercises.filter((ex) => ex.type === "type");
      expect(typed.length).toBeLessThanOrEqual(2);
      for (const ex of typed) {
        const item = itemById(ex.itemId) ?? longWord;
        expect(item.kind).toBe("word");
        expect([...item.ru].length).toBeLessThanOrEqual(8);
        expect(ex.prompt).toBe(item.uz);
        expect(ex.answer).toBe(item.ru);
      }
    }
    expect(build("1-2").some((ex) => ex.type === "type")).toBe(true);
  });

  test("a phrase is never typed", () => {
    for (let seed = 1; seed <= 15; seed += 1) {
      const typed = build("1-4", { rng: seeded(seed) }).filter((ex) => ex.type === "type");
      expect(typed.some((ex) => ex.itemId === "1-ne-ponimayu")).toBe(false);
    }
  });

  test("pairs appear once when the lesson has at least 4 items, and never below", () => {
    for (const lesson of level.lessons) {
      const pairs = build(lesson.id).filter((ex) => ex.type === "pairs");
      expect(pairs).toHaveLength(lesson.items.length >= 4 ? 1 : 0);
    }
    const [pair] = build("1-2").filter((ex) => ex.type === "pairs");
    expect(pair.answer.length).toBeGreaterThanOrEqual(4);
    for (const entry of pair.answer) {
      const [ru, uz] = entry.split(PAIR_SEPARATOR);
      expect(lessonById("1-2").items.some((item) => item.ru === ru && item.uz === uz)).toBe(true);
    }
    expect(new Set(pair.answer).size).toBe(pair.answer.length);
  });

  test("the pair separator is a single '='", () => {
    expect(PAIR_SEPARATOR).toBe("=");
  });

  test("pairs keep both E and YO (they differ as letters)", () => {
    const letter = (id, ru, sound, example) => ({
      id: `1-${id}`,
      kind: "letter",
      ru,
      uz: `${ru} harfi`,
      tr: sound,
      sound,
      example: { ru: example, uz: "misol", tr: "miSOL" },
    });
    const lesson = {
      id: "1-7",
      titleUz: "E va YO",
      items: [letter("e", "Е", "ye", "если"), letter("yo", "Ё", "yo", "ёлка"), letter("a", "А", "a", "арбуз"), letter("o", "О", "o", "окно")],
      sentences: [],
    };
    for (let seed = 1; seed <= 5; seed += 1) {
      const [pair] = buildExercises(lesson, { hasVoice: false, reviewItems: [], rng: seeded(seed) }).filter(
        (ex) => ex.type === "pairs",
      );
      expect([...pair.answer].sort()).toEqual([`А${PAIR_SEPARATOR}a`, `Е${PAIR_SEPARATOR}ye`, `О${PAIR_SEPARATOR}o`, `Ё${PAIR_SEPARATOR}yo`].sort());
    }
  });

  test("build: one exercise per sentence with shuffled words", () => {
    for (const lesson of level.lessons) {
      const builds = build(lesson.id).filter((ex) => ex.type === "build");
      expect(builds).toHaveLength(lesson.sentences.length);
      builds.forEach((ex) => {
        const sentence = lesson.sentences.find((s) => s.uz === ex.prompt);
        expect(ex.answer).toEqual(sentence.words);
        expect([...ex.options].sort()).toEqual([...sentence.words].sort());
        expect(ex.options).not.toEqual(ex.answer);
      });
    }
  });

  test("up to 3 review items become choice-ru-uz exercises", () => {
    const reviewItems = [itemById("1-voda"), itemById("1-hleb"), itemById("1-mama"), itemById("1-papa"), itemById("1-brat")];
    const exercises = build("1-2", { reviewItems });
    const review = exercises.filter((ex) => ex.type === "choice-ru-uz" && reviewItems.some((r) => r.id === ex.itemId));
    expect(review.map((ex) => ex.itemId).sort()).toEqual(["1-hleb", "1-mama", "1-voda"]);
    for (const ex of review) {
      expect(ex.options).toHaveLength(4);
      expect(ex.answer).toBe(itemById(ex.itemId).uz);
    }
  });

  test("review items already in the lesson are not repeated, and an empty list adds nothing", () => {
    const inLesson = lessonById("1-2").items[0];
    const withReview = build("1-2", { reviewItems: [inLesson] });
    const without = build("1-2", { reviewItems: [] });
    expect(withReview.filter((ex) => ex.type === "choice-ru-uz" && ex.itemId === inLesson.id)).toHaveLength(
      without.filter((ex) => ex.type === "choice-ru-uz" && ex.itemId === inLesson.id).length,
    );
  });

  test("new material is not squeezed out by review", () => {
    const lesson = lessonById("1-2");
    const exercises = build("1-2", { reviewItems: allItems.filter((i) => i.kind !== "letter").slice(5, 9) });
    const practised = new Set(exercises.map((ex) => ex.itemId));
    for (const item of lesson.items) expect(practised.has(item.id)).toBe(true);
  });

  test("does not mutate its inputs", () => {
    const frozen = structuredClone(lessonById("1-2"));
    const pool = structuredClone(allItems);
    const review = structuredClone([itemById("1-voda")]);
    const deepFreeze = (value) => {
      if (value && typeof value === "object") {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
      }
      return value;
    };
    deepFreeze(frozen);
    deepFreeze(pool);
    deepFreeze(review);
    expect(() =>
      buildExercises(frozen, { hasVoice: true, reviewItems: review, rng: seeded(5), poolItems: pool }),
    ).not.toThrow();
  });

  test("returned exercises do not share arrays with the lesson", () => {
    const lesson = structuredClone(lessonById("1-2"));
    const exercises = buildExercises(lesson, { hasVoice: true, reviewItems: [], rng: seeded(5), poolItems: allItems });
    const sentenceExercise = exercises.find((ex) => ex.type === "build");
    sentenceExercise.answer.push("лишнее");
    expect(lesson.sentences[0].words).toEqual(["Привет,", "как", "дела"]);
  });

  test("a lesson with no items and no sentences gives an empty list", () => {
    expect(buildExercises({ id: "1-0", titleUz: "Bo'sh", items: [], sentences: [] }, { hasVoice: true, reviewItems: [], rng: seeded(1) })).toEqual([]);
  });

  test("every answer is accepted by checkAnswer", () => {
    for (const lesson of level.lessons) {
      for (const ex of build(lesson.id)) expect(checkAnswer(ex, ex.answer)).toBe(true);
    }
  });
});
