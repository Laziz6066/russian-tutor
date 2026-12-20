// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { renderChoiceRuUz, renderPairs } from "../site/js/ui/widgets.js";
import { fit } from "../site/js/ui/widget-parts.js";
import { introCard } from "../site/js/ui/lesson-intro.js";
import { mount } from "./app-helpers.js";

vi.mock("../site/js/speech.js", () => ({ speak: vi.fn(() => Promise.resolve()), hasRussianVoice: vi.fn() }));

beforeEach(() => {
  document.body.replaceChildren();
});

describe("fit", () => {
  test("is the length of the longest word", () => {
    expect(fit("Хорошего дня")).toEqual({ "--len": 8 });
    expect(fit("собеседование")).toEqual({ "--len": 13 });
  });

  test("counts letters, not UTF-16 units, and never goes below 1", () => {
    expect(fit("a 😀😀😀")).toEqual({ "--len": 3 });
    expect(fit("")).toEqual({ "--len": 1 });
    expect(fit("  ")).toEqual({ "--len": 1 });
  });

  test("a long text of short words is sized by its longest word", () => {
    expect(fit("я хочу чай и кофе")).toEqual({ "--len": 4 });
  });
});

describe("big text carries --len for the CSS", () => {
  test("the prompt of a choice exercise", () => {
    const ex = { type: "choice-ru-uz", itemId: "x", prompt: "Хорошего дня", answer: "a", options: ["a", "b"] };
    const el = mount(renderChoiceRuUz(ex, vi.fn()));
    expect(el.querySelector(".ex__prompt").style.getPropertyValue("--len")).toBe("8");
  });

  test("each pair button, by its own word", () => {
    const ex = { type: "pairs", prompt: "", answer: ["испытательный=sinov", "дом=uy"] };
    const el = mount(renderPairs(ex, vi.fn()));
    const lens = [...el.querySelectorAll(".pair")].map((b) => [b.textContent, b.style.getPropertyValue("--len")]);
    expect(lens).toContainEqual(["испытательный", "13"]);
    expect(lens).toContainEqual(["дом", "3"]);
    expect(lens).toContainEqual(["sinov", "5"]);
  });

  test("the Russian word of an intro card", () => {
    const item = { id: "x", ru: "собеседование", tr: "sobesEdovanie", uz: "suhbat", kind: "word" };
    const el = mount(introCard(item, { index: 1, total: 2, canSpeak: false }));
    expect(el.querySelector(".intro__ru").style.getPropertyValue("--len")).toBe("13");
  });
});
