// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { checkAnswer, hasLatin } from "../site/js/exercises.js";
import {
  HINT_TEXT,
  renderBuild,
  renderChoiceRuUz,
  renderChoiceUzRu,
  renderExercise,
  renderLetterSound,
  renderListen,
  renderPairs,
  renderRead,
  renderType,
} from "../site/js/ui/widgets.js";
import { mount } from "./app-helpers.js";

vi.mock("../site/js/speech.js", () => ({ speak: vi.fn(() => Promise.resolve()), hasRussianVoice: vi.fn() }));
const { speak } = await import("../site/js/speech.js");

/** An onAnswer that grades like the real lesson session. */
function grader(ex) {
  return vi.fn((response) => {
    if (ex.type === "type" && typeof response === "string" && hasLatin(response)) return { status: "hint", expected: ex.answer };
    return { status: checkAnswer(ex, response) ? "correct" : "wrong", expected: ex.answer };
  });
}

const choice = (type, over = {}) => ({
  type,
  itemId: "2-voda",
  prompt: "вода",
  answer: "suv",
  options: ["uy", "suv", "non", "choy"],
  ...over,
});

const buttons = (root, selector = "button") => [...root.querySelectorAll(selector)];
const byText = (root, text) => buttons(root).find((b) => b.textContent.trim() === text);

beforeEach(() => {
  document.body.replaceChildren();
  speak.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("choice exercises", () => {
  const cases = [
    ["letter-sound", renderLetterSound, { prompt: "А а", answer: "a", options: ["a", "o", "k", "m"] }, "Bu harf qanday o'qiladi?"],
    ["read", renderRead, { prompt: "мама", answer: "MAma", options: ["MAma", "maMA", "pAPa", "DOM"] }, "Bu so'z qanday o'qiladi?"],
    ["choice-ru-uz", renderChoiceRuUz, {}, "Bu so'z nima degani?"],
    ["choice-uz-ru", renderChoiceUzRu, { prompt: "suv", answer: "вода", options: ["вода", "дом", "кот", "чай"] }, "Ruschasini toping"],
  ];

  test.each(cases)("%s: shows the instruction, the prompt and one button per option", (type, render, over, instruction) => {
    const ex = choice(type, over);
    const el = mount(render(ex, grader(ex)));
    expect(el.querySelector(".ex__ask").textContent).toBe(instruction);
    expect(el.querySelector(".ex__prompt").textContent).toBe(ex.prompt);
    expect(buttons(el, ".opt").map((b) => b.textContent)).toEqual(ex.options);
  });

  test("the right option: reports it, turns turquoise, and every button is disabled", () => {
    const ex = choice("choice-ru-uz");
    const onAnswer = grader(ex);
    const el = mount(renderChoiceRuUz(ex, onAnswer));
    byText(el, "suv").click();
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer).toHaveBeenCalledWith("suv");
    expect(byText(el, "suv").classList.contains("opt--right")).toBe(true);
    expect(buttons(el, ".opt").every((b) => b.disabled)).toBe(true);
    expect(el.querySelector(".opt--wrong")).toBeNull();
  });

  test("a wrong option turns garnet and the right one is shown in turquoise", () => {
    const ex = choice("choice-ru-uz");
    const el = mount(renderChoiceRuUz(ex, grader(ex)));
    byText(el, "uy").click();
    expect(byText(el, "uy").classList.contains("opt--wrong")).toBe(true);
    expect(byText(el, "suv").classList.contains("opt--right")).toBe(true);
    expect(byText(el, "non").classList.contains("opt--right")).toBe(false);
  });

  test("after the first tap the other buttons do nothing", () => {
    const ex = choice("choice-ru-uz");
    const onAnswer = grader(ex);
    const el = mount(renderChoiceRuUz(ex, onAnswer));
    byText(el, "uy").click();
    byText(el, "suv").click();
    byText(el, "uy").click();
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  test("Russian options are marked as Russian text; Uzbek and sound options are not", () => {
    const ru = mount(renderChoiceUzRu(choice("choice-uz-ru", { prompt: "suv", answer: "вода", options: ["вода", "дом"] }), vi.fn()));
    expect(buttons(ru, ".opt").every((b) => b.getAttribute("lang") === "ru")).toBe(true);
    const uz = mount(renderChoiceRuUz(choice("choice-ru-uz"), vi.fn()));
    expect(buttons(uz, ".opt").some((b) => b.hasAttribute("lang"))).toBe(false);
  });

  test("a speaker button appears only when the exercise has speaker text, and speaks it on tap", () => {
    const quiet = mount(renderChoiceRuUz(choice("choice-ru-uz"), vi.fn()));
    expect(quiet.querySelector(".speaker")).toBeNull();
    const loud = mount(renderChoiceRuUz(choice("choice-ru-uz", { speak: "вода" }), vi.fn()));
    loud.querySelector(".speaker").click();
    expect(speak).toHaveBeenCalledWith("вода");
  });

  test("a long Uzbek gloss is a normal text node in the button (CSS wraps it)", () => {
    const long = "Iltimos, menga bir stakan issiq choy olib keling, rahmat";
    const ex = choice("choice-ru-uz", { options: [long, "suv"], answer: "suv" });
    const el = mount(renderChoiceRuUz(ex, vi.fn()));
    expect(byText(el, long)).toBeDefined();
  });
});

describe("listen", () => {
  test("shows a big speaker button instead of a prompt, and speaks on tap", () => {
    const ex = choice("listen", { prompt: "", speak: "вода" });
    const el = mount(renderListen(ex, grader(ex)));
    expect(el.querySelector(".ex__ask").textContent).toBe("Tinglang va ma'nosini toping");
    expect(el.querySelector(".ex__prompt")).toBeNull();
    el.querySelector(".speaker--big").click();
    expect(speak).toHaveBeenCalledWith("вода");
    byText(el, "suv").click();
    expect(el.querySelector(".opt--right")).not.toBeNull();
  });
});

describe("type", () => {
  const ex = { type: "type", itemId: "2-voda", prompt: "suv", answer: "вода" };
  const keyboardKey = (el, label) => buttons(el, ".kbd__key").find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
  const typeWith = (el, text) => [...text].forEach((letter) => keyboardKey(el, letter).click());
  const press = (key, init = {}) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  const shown = (el) => el.querySelector(".typed").textContent;
  const checkButton = (el) => el.querySelector(".ex__check");

  test("has no text field (the system keyboard cannot open); the answer line is a read-only textbox", () => {
    const el = mount(renderType(ex, grader(ex)));
    expect(el.querySelector("input, textarea, [contenteditable]")).toBeNull();
    const line = el.querySelector(".typed");
    expect(line.getAttribute("role")).toBe("textbox");
    expect(line.getAttribute("aria-readonly")).toBe("true");
    expect(el.querySelector(".ex__ask").textContent).toBe("Ruschasini yozing");
    expect(el.querySelector(".ex__prompt").textContent).toBe("suv");
  });

  test("the typed line is a polite live region, so a screen reader hears each letter as it is added", () => {
    const el = mount(renderType(ex, grader(ex)));
    expect(el.querySelector(".typed").getAttribute("aria-live")).toBe("polite");
  });

  test("the on-screen keys type, Backspace deletes, and 'Tekshirish' waits for something to check", () => {
    const el = mount(renderType(ex, grader(ex)));
    expect(checkButton(el).disabled).toBe(true);
    typeWith(el, "водк");
    expect(shown(el)).toBe("водк");
    keyboardKey(el, "O'chirish").click();
    expect(shown(el)).toBe("вод");
    expect(checkButton(el).disabled).toBe(false);
    keyboardKey(el, "O'chirish").click();
    keyboardKey(el, "O'chirish").click();
    keyboardKey(el, "O'chirish").click();
    keyboardKey(el, "O'chirish").click();
    expect(shown(el)).toBe("");
    expect(checkButton(el).disabled).toBe(true);
  });

  test("a right answer: onAnswer gets the text, the line turns turquoise, keys and button lock", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    typeWith(el, "вода");
    checkButton(el).click();
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer).toHaveBeenCalledWith("вода");
    expect(el.querySelector(".typed").classList.contains("typed--right")).toBe(true);
    expect(buttons(el, ".kbd__key").every((b) => b.disabled)).toBe(true);
    expect(checkButton(el).disabled).toBe(true);
  });

  test("a wrong answer turns the line garnet; typing and a second check do nothing more", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    typeWith(el, "вод");
    checkButton(el).click();
    expect(el.querySelector(".typed").classList.contains("typed--wrong")).toBe(true);
    press("а");
    press("Enter");
    expect(shown(el)).toBe("вод");
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  test("the physical keyboard types Cyrillic, deletes with Backspace and submits with Enter", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    for (const key of ["в", "о", "д", "ы"]) press(key);
    press("Backspace");
    press("а");
    expect(shown(el)).toBe("вода");
    press("Enter");
    expect(onAnswer).toHaveBeenCalledWith("вода");
    expect(el.querySelector(".typed--right")).not.toBeNull();
  });

  test("Latin letters from a physical keyboard: a hint, no error, nothing revealed, still editable", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    for (const key of ["v", "o", "d", "a"]) press(key);
    expect(shown(el)).toBe("voda");
    press("Enter");
    expect(onAnswer).toHaveBeenCalledWith("voda");
    expect(HINT_TEXT).toBe("Rus harflarida yozing");
    expect(el.querySelector(".typed__hint").textContent).toBe("Rus harflarida yozing");
    expect(el.querySelector(".typed--wrong, .typed--right")).toBeNull();
    expect(el.textContent).not.toContain("вода");
    expect(buttons(el, ".kbd__key").some((b) => b.disabled)).toBe(false);
    expect(checkButton(el).disabled).toBe(false);
    expect(shown(el)).toBe("voda");
  });

  test("after the hint she can correct the text; the hint goes away and the right answer is accepted", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    for (const key of ["v", "o", "d", "a"]) press(key);
    press("Enter");
    for (let i = 0; i < 4; i += 1) press("Backspace");
    expect(el.querySelector(".typed__hint").textContent).toBe("");
    typeWith(el, "вода");
    press("Enter");
    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith("вода");
    expect(el.querySelector(".typed--right")).not.toBeNull();
  });

  test("Enter with nothing typed does nothing", () => {
    const onAnswer = grader(ex);
    mount(renderType(ex, onAnswer));
    press("Enter");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  test("the answer line has a length limit, so a long text cannot break the layout", () => {
    const el = mount(renderType(ex, grader(ex)));
    for (let i = 0; i < 60; i += 1) press("а");
    expect(shown(el).length).toBeLessThanOrEqual(24);
    expect(shown(el).length).toBeGreaterThan(8);
  });

  test("when its screen leaves the page, the physical-keyboard listener goes with the next key", () => {
    const added = [];
    const removed = [];
    const realAdd = document.addEventListener.bind(document);
    const realRemove = document.removeEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") added.push(fn);
      realAdd(type, fn, options);
    });
    vi.spyOn(document, "removeEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") removed.push(fn);
      realRemove(type, fn, options);
    });
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    expect(added).toHaveLength(1);
    el.remove();
    press("а");
    expect(removed).toContain(added[0]);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  test("once the exercise locks, its keyboard listener is removed at once (not on some later key)", () => {
    const added = [];
    const removed = [];
    const realAdd = document.addEventListener.bind(document);
    const realRemove = document.removeEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") added.push(fn);
      realAdd(type, fn, options);
    });
    vi.spyOn(document, "removeEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") removed.push(fn);
      realRemove(type, fn, options);
    });
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    expect(added).toHaveLength(1);
    typeWith(el, "вод");
    expect(removed).toHaveLength(0);
    checkButton(el).click();
    expect(removed).toEqual(added);
    press("а");
    press("Enter");
    expect(shown(el)).toBe("вод");
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  test("a hint is not an answer: the listener stays, so the text can still be fixed", () => {
    const onAnswer = grader(ex);
    const el = mount(renderType(ex, onAnswer));
    for (const key of ["v", "o"]) press(key);
    press("Enter");
    expect(onAnswer).toHaveBeenCalledOnce();
    press("Backspace");
    press("Backspace");
    for (const key of ["в", "о"]) press(key);
    expect(shown(el)).toBe("во");
  });
});

describe("pairs", () => {
  const ex = { type: "pairs", prompt: "", answer: ["вода=suv", "дом=uy", "кот=mushuk", "мама=ona"] };
  const side = (el, name) => buttons(el, `.pairs__col--${name} .pair`);
  const find = (list, text) => list.find((b) => b.textContent.trim() === text);
  const tapPair = (el, left, right) => {
    find(side(el, "left"), left).click();
    find(side(el, "right"), right).click();
  };

  test("two columns: the Russian words and their Uzbek meanings", () => {
    const el = mount(renderPairs(ex, grader(ex)));
    expect(el.querySelector(".ex__ask").textContent).toBe("Juftlarni toping");
    expect(side(el, "left").map((b) => b.textContent).sort()).toEqual(["вода", "дом", "кот", "мама"].sort());
    expect(side(el, "right").map((b) => b.textContent).sort()).toEqual(["mushuk", "ona", "suv", "uy"]);
    expect(side(el, "left").every((b) => b.getAttribute("lang") === "ru")).toBe(true);
  });

  test("a right pair stays marked and is disabled; the answer goes in once all pairs are found", () => {
    const onAnswer = grader(ex);
    const el = mount(renderPairs(ex, onAnswer));
    tapPair(el, "вода", "suv");
    expect(el.querySelectorAll(".pair--done")).toHaveLength(2);
    expect(onAnswer).not.toHaveBeenCalled();
    tapPair(el, "дом", "uy");
    tapPair(el, "кот", "mushuk");
    tapPair(el, "мама", "ona");
    expect(onAnswer).toHaveBeenCalledOnce();
    expect([...onAnswer.mock.calls[0][0]].sort()).toEqual([...ex.answer].sort());
    expect(onAnswer.mock.results[0].value.status).toBe("correct");
  });

  test("a wrong pair flashes garnet, clears the choice, and makes the whole exercise wrong at the end", () => {
    vi.useFakeTimers();
    const onAnswer = grader(ex);
    const el = mount(renderPairs(ex, onAnswer));
    tapPair(el, "вода", "uy");
    expect(el.querySelectorAll(".pair--bad")).toHaveLength(2);
    expect(el.querySelectorAll(".pair--sel")).toHaveLength(0);
    expect(el.querySelectorAll(".pair--done")).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(el.querySelectorAll(".pair--bad")).toHaveLength(0);
    tapPair(el, "вода", "suv");
    tapPair(el, "дом", "uy");
    tapPair(el, "кот", "mushuk");
    tapPair(el, "мама", "ona");
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer.mock.calls[0][0]).toContain("вода=uy");
    expect(onAnswer.mock.results[0].value.status).toBe("wrong");
  });

  test("a tap selects, a second tap on the same button deselects, either column can go first", () => {
    const el = mount(renderPairs(ex, grader(ex)));
    const left = side(el, "left")[0];
    left.click();
    expect(left.classList.contains("pair--sel")).toBe(true);
    left.click();
    expect(left.classList.contains("pair--sel")).toBe(false);
    const onAnswer = grader(ex);
    const again = mount(renderPairs(ex, onAnswer));
    find(side(again, "right"), "suv").click();
    find(side(again, "left"), "вода").click();
    expect(again.querySelectorAll(".pair--done")).toHaveLength(2);
  });

  test("a pair is split at the first '=' only", () => {
    const odd = { type: "pairs", prompt: "", answer: ["да=ha=ha", "нет=yo'q", "дом=uy", "кот=mushuk"] };
    const el = mount(renderPairs(odd, grader(odd)));
    expect(side(el, "right").map((b) => b.textContent)).toContain("ha=ha");
    expect(side(el, "left").map((b) => b.textContent)).toContain("да");
  });
});

describe("build", () => {
  const ex = { type: "build", prompt: "Mening ismim Ali", answer: ["Меня", "зовут", "Али"], options: ["зовут", "Али", "Меня"] };
  const bank = (el) => buttons(el, ".build__bank .tok");
  const line = (el) => buttons(el, ".build__line .tok");
  const check = (el) => el.querySelector(".ex__check");

  test("shows the Uzbek sentence, the word bank and an empty line", () => {
    const el = mount(renderBuild(ex, grader(ex)));
    expect(el.querySelector(".ex__ask").textContent).toBe("Rus tilida gap tuzing");
    expect(el.querySelector(".ex__prompt").textContent).toBe("Mening ismim Ali");
    expect(bank(el).map((b) => b.textContent)).toEqual(["зовут", "Али", "Меня"]);
    expect(line(el)).toHaveLength(0);
    expect(check(el).disabled).toBe(true);
  });

  test("a bank word moves to the line; a word on the line goes back; 'Tekshirish' needs every word placed", () => {
    const el = mount(renderBuild(ex, grader(ex)));
    byText(el, "Меня").click();
    byText(el, "зовут").click();
    expect(line(el).map((b) => b.textContent)).toEqual(["Меня", "зовут"]);
    expect(bank(el).map((b) => b.textContent)).toEqual(["Али"]);
    expect(check(el).disabled).toBe(true);
    line(el)[1].click();
    expect(line(el).map((b) => b.textContent)).toEqual(["Меня"]);
    expect(bank(el).map((b) => b.textContent)).toEqual(["зовут", "Али"]);
    byText(el, "зовут").click();
    byText(el, "Али").click();
    expect(check(el).disabled).toBe(false);
  });

  test("checking sends the words in the order she chose and locks everything", () => {
    const onAnswer = grader(ex);
    const el = mount(renderBuild(ex, onAnswer));
    for (const word of ["Меня", "зовут", "Али"]) byText(el, word).click();
    check(el).click();
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer).toHaveBeenCalledWith(["Меня", "зовут", "Али"]);
    expect(el.querySelector(".build__line").classList.contains("build__line--right")).toBe(true);
    expect(buttons(el, ".tok").every((b) => b.disabled)).toBe(true);
    expect(check(el).disabled).toBe(true);
  });

  test("a wrong order turns the line garnet", () => {
    const el = mount(renderBuild(ex, grader(ex)));
    for (const word of ["зовут", "Меня", "Али"]) byText(el, word).click();
    check(el).click();
    expect(el.querySelector(".build__line").classList.contains("build__line--wrong")).toBe(true);
  });

  test("two identical words are two separate tokens", () => {
    const twice = { type: "build", prompt: "x", answer: ["да", "да", "нет"], options: ["нет", "да", "да"] };
    const onAnswer = grader(twice);
    const el = mount(renderBuild(twice, onAnswer));
    const yes = bank(el).filter((b) => b.textContent === "да");
    expect(yes).toHaveLength(2);
    yes[0].click();
    expect(bank(el).filter((b) => b.textContent === "да")).toHaveLength(1);
    bank(el).find((b) => b.textContent === "да").click();
    bank(el).find((b) => b.textContent === "нет").click();
    check(el).click();
    expect(onAnswer).toHaveBeenCalledWith(["да", "да", "нет"]);
  });
});

describe("renderExercise", () => {
  test("picks the renderer by exercise type for all 8 types", () => {
    const exercises = [
      choice("letter-sound"),
      choice("read"),
      choice("choice-ru-uz"),
      choice("choice-uz-ru"),
      choice("listen", { speak: "вода" }),
      { type: "type", prompt: "suv", answer: "вода" },
      { type: "pairs", prompt: "", answer: ["a=1", "b=2", "c=3", "d=4"] },
      { type: "build", prompt: "x", answer: ["a", "b"], options: ["b", "a"] },
    ];
    for (const ex of exercises) {
      const el = renderExercise(ex, vi.fn());
      expect(el.getAttribute("data-type")).toBe(ex.type);
    }
  });

  test("an unknown type is a loud error, not a blank screen", () => {
    expect(() => renderExercise({ type: "dance", prompt: "", answer: "" }, vi.fn())).toThrow(/dance/);
  });
});
