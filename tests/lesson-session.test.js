import { describe, expect, test } from "vitest";
import { createLessonSession } from "../site/js/lesson-session.js";

const choice = (itemId, answer) => ({
  type: "choice-ru-uz",
  itemId,
  prompt: itemId,
  answer,
  options: [answer, "x1", "x2", "x3"],
});
const typed = (itemId, answer) => ({ type: "type", itemId, prompt: "suv", answer });
const sentence = { type: "build", prompt: "Salom", answer: ["Привет", "мир"], options: ["мир", "Привет"] };
const pairs = { type: "pairs", prompt: "", answer: ["а=a", "б=b"] };

describe("createLessonSession", () => {
  test("a right answer counts as correct, a wrong one as an error", () => {
    const session = createLessonSession([choice("1-a", "suv"), choice("1-b", "non")]);
    expect(session.answer("suv")).toEqual({ status: "correct", expected: "suv" });
    session.next();
    expect(session.answer("zzz")).toEqual({ status: "wrong", expected: "non" });
    expect(session.result()).toMatchObject({ correct: 1, errors: 1, total: 2 });
  });

  test("current walks through the exercises and ends with null", () => {
    const exercises = [choice("1-a", "suv"), choice("1-b", "non")];
    const session = createLessonSession(exercises);
    expect(session.current()).toBe(exercises[0]);
    session.answer("suv");
    expect(session.next()).toBe(exercises[1]);
    expect(session.current()).toBe(exercises[1]);
    session.answer("non");
    expect(session.next()).toBeNull();
    expect(session.current()).toBeNull();
  });

  test("an empty session has no current exercise and an empty result", () => {
    const session = createLessonSession([]);
    expect(session.current()).toBeNull();
    expect(session.result()).toEqual({ errors: 0, correct: 0, total: 0, wrongItemIds: [], rightItemIds: [] });
  });

  test("answering the same exercise twice counts once and returns the first status", () => {
    const session = createLessonSession([choice("1-a", "suv")]);
    const first = session.answer("zzz");
    const second = session.answer("suv");
    expect(first.status).toBe("wrong");
    expect(second).toEqual(first);
    expect(session.result()).toMatchObject({ correct: 0, errors: 1 });
    session.answer("zzz");
    expect(session.result().errors).toBe(1);
  });

  test("latin input is a hint, not an error", () => {
    const session = createLessonSession([typed("1-voda", "вода")]);
    const hint = session.answer("voda");
    expect(hint.status).toBe("hint");
    expect(session.result()).toMatchObject({ errors: 0, correct: 0, wrongItemIds: [], rightItemIds: [] });
    expect(session.current().itemId).toBe("1-voda");
  });

  test("after a hint the learner can still answer, and only that answer counts", () => {
    const session = createLessonSession([typed("1-voda", "вода"), choice("1-b", "non")]);
    expect(session.answer("voda").status).toBe("hint");
    expect(session.answer("voda").status).toBe("hint");
    expect(session.next().itemId).toBe("1-voda");
    expect(session.answer("Вода").status).toBe("correct");
    expect(session.result()).toMatchObject({ correct: 1, errors: 0 });
  });

  test("a wrong Cyrillic answer to a type exercise is an error, not a hint", () => {
    const session = createLessonSession([typed("1-voda", "вода")]);
    expect(session.answer("мама").status).toBe("wrong");
    expect(session.result().errors).toBe(1);
  });

  test("latin is only a hint for type exercises", () => {
    const session = createLessonSession([choice("1-a", "suv")]);
    expect(session.answer("suv").status).toBe("correct");
  });

  test("build and pairs are checked with their own formats", () => {
    const session = createLessonSession([sentence, pairs]);
    expect(session.answer(["Привет", "мир"]).status).toBe("correct");
    session.next();
    expect(session.answer(["а=a", "а=b", "б=b"]).status).toBe("wrong");
    expect(session.result()).toMatchObject({ correct: 1, errors: 1, total: 2 });
  });

  test("next does not skip an exercise that has not been answered", () => {
    const exercises = [choice("1-a", "suv"), choice("1-b", "non")];
    const session = createLessonSession(exercises);
    expect(session.next()).toBe(exercises[0]);
    expect(session.current()).toBe(exercises[0]);
    expect(session.result().total).toBe(2);
  });

  test("answering when the session is finished throws", () => {
    const session = createLessonSession([choice("1-a", "suv")]);
    session.answer("suv");
    session.next();
    expect(() => session.answer("suv")).toThrow();
  });

  test("result lists wrong and right item ids once each, never in both lists", () => {
    const session = createLessonSession([
      choice("1-a", "suv"),
      choice("1-b", "non"),
      choice("1-a", "suv"),
      choice("1-c", "ona"),
      sentence,
      choice("1-b", "non"),
    ]);
    const responses = ["suv", "zzz", "zzz", "ona", ["Привет", "мир"], "non"];
    for (const response of responses) {
      session.answer(response);
      session.next();
    }
    expect(session.result()).toEqual({
      errors: 2,
      correct: 4,
      total: 6,
      wrongItemIds: ["1-b", "1-a"],
      rightItemIds: ["1-c"],
    });
  });

  test("result works mid-session", () => {
    const session = createLessonSession([choice("1-a", "suv"), choice("1-b", "non")]);
    session.answer("suv");
    expect(session.result()).toEqual({ errors: 0, correct: 1, total: 2, wrongItemIds: [], rightItemIds: ["1-a"] });
  });

  test("the caller's list is not changed and later changes do not leak in", () => {
    const exercises = [choice("1-a", "suv")];
    const session = createLessonSession(exercises);
    exercises.push(choice("1-b", "non"));
    expect(session.result().total).toBe(1);
  });

  test("expected is a copy for array answers", () => {
    const session = createLessonSession([sentence]);
    const { expected } = session.answer(["мир"]);
    expected.push("лишнее");
    expect(sentence.answer).toEqual(["Привет", "мир"]);
  });
});
