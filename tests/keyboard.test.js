// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { KEYBOARD_ROWS, createCyrillicKeyboard, listenToPhysicalKeys, releaseKeys, setKeyboardEnabled } from "../site/js/ui/keyboard.js";

const ALPHABET = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя";

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const keyButtons = (keyboard) => [...keyboard.querySelectorAll("button")];
const byLabel = (keyboard, label) => keyButtons(keyboard).find((b) => b.getAttribute("aria-label") === label || b.textContent === label);

describe("createCyrillicKeyboard", () => {
  test("has all 33 letters of the Russian alphabet, each exactly once, in 3 or 4 rows", () => {
    const letters = KEYBOARD_ROWS.join("");
    expect([...letters].sort()).toEqual([...ALPHABET].sort());
    expect(letters).toHaveLength(33);
    expect(KEYBOARD_ROWS.length).toBeGreaterThanOrEqual(3);
    expect(KEYBOARD_ROWS.length).toBeLessThanOrEqual(4);
  });

  test("keeps every row short enough to fit 360 px wide with room to tap (at most 9 keys)", () => {
    for (const row of KEYBOARD_ROWS) expect([...row].length).toBeLessThanOrEqual(9);
  });

  test("draws one button per letter plus a space and a backspace key", () => {
    const keyboard = createCyrillicKeyboard(() => {});
    const buttons = keyButtons(keyboard);
    expect(buttons).toHaveLength(33 + 2);
    expect(buttons.every((b) => b.getAttribute("type") === "button")).toBe(true);
    expect(keyboard.querySelectorAll(".kbd__row").length).toBe(KEYBOARD_ROWS.length + 1);
  });

  test("never contains a field, so the system keyboard cannot open", () => {
    const keyboard = createCyrillicKeyboard(() => {});
    expect(keyboard.querySelector("input, textarea, [contenteditable]")).toBeNull();
  });

  test("a letter key reports its letter; space and backspace report ' ' and 'Backspace'", () => {
    const onKey = vi.fn();
    const keyboard = createCyrillicKeyboard(onKey);
    byLabel(keyboard, "ё").click();
    byLabel(keyboard, "Probel").click();
    byLabel(keyboard, "O'chirish").click();
    expect(onKey.mock.calls.map(([key]) => key)).toEqual(["ё", " ", "Backspace"]);
  });

  test("letters are shown in lower case and marked as Russian text", () => {
    const keyboard = createCyrillicKeyboard(() => {});
    const letterKeys = keyButtons(keyboard).slice(0, 33);
    expect(letterKeys.map((b) => b.textContent).join("")).toBe(KEYBOARD_ROWS.join(""));
    expect(letterKeys.every((b) => b.getAttribute("lang") === "ru")).toBe(true);
  });

  test("setKeyboardEnabled(false) disables every key; true brings them back", () => {
    const onKey = vi.fn();
    const keyboard = createCyrillicKeyboard(onKey);
    setKeyboardEnabled(keyboard, false);
    expect(keyButtons(keyboard).every((b) => b.disabled)).toBe(true);
    byLabel(keyboard, "а").click();
    expect(onKey).not.toHaveBeenCalled();
    setKeyboardEnabled(keyboard, true);
    expect(keyButtons(keyboard).some((b) => b.disabled)).toBe(false);
  });
});

describe("listenToPhysicalKeys", () => {
  const press = (key, init = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    document.dispatchEvent(event);
    return event;
  };
  const owner = () => {
    const element = document.createElement("div");
    document.body.append(element);
    return element;
  };

  test("passes Cyrillic and Latin letters (lower-cased), space, Backspace and Enter on", () => {
    const onKey = vi.fn(() => true);
    listenToPhysicalKeys(owner(), onKey);
    for (const key of ["в", "О", "v", "D", " ", "Backspace", "Enter"]) press(key);
    expect(onKey.mock.calls.map(([key]) => key)).toEqual(["в", "о", "v", "d", " ", "Backspace", "Enter"]);
  });

  test("ignores digits, arrows, function and modifier keys", () => {
    const onKey = vi.fn(() => true);
    listenToPhysicalKeys(owner(), onKey);
    for (const key of ["1", "ArrowLeft", "F5", "Shift", "Tab", "Escape", "?"]) press(key);
    expect(onKey).not.toHaveBeenCalled();
  });

  test("leaves browser shortcuts alone (Ctrl, Meta, Alt)", () => {
    const onKey = vi.fn(() => true);
    listenToPhysicalKeys(owner(), onKey);
    press("c", { ctrlKey: true });
    press("r", { metaKey: true });
    press("d", { altKey: true });
    expect(onKey).not.toHaveBeenCalled();
  });

  test("prevents the browser's own action only for a key the screen used", () => {
    const used = vi.fn(() => true);
    const stop = listenToPhysicalKeys(owner(), used);
    expect(press(" ").defaultPrevented).toBe(true);
    stop();
    const ignored = vi.fn(() => false);
    listenToPhysicalKeys(owner(), ignored);
    expect(press("Enter").defaultPrevented).toBe(false);
  });

  test("a held-down Enter is not repeated", () => {
    const onKey = vi.fn(() => true);
    listenToPhysicalKeys(owner(), onKey);
    press("Enter", { repeat: true });
    expect(onKey).not.toHaveBeenCalled();
    press("Backspace", { repeat: true });
    expect(onKey).toHaveBeenCalledOnce();
  });

  test("stop() removes the listener", () => {
    const onKey = vi.fn(() => true);
    const stop = listenToPhysicalKeys(owner(), onKey);
    stop();
    press("а");
    expect(onKey).not.toHaveBeenCalled();
  });

  test("removes itself on the first key after its screen left the page: no listener leaks", () => {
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
    const onKey = vi.fn(() => true);
    const element = owner();
    listenToPhysicalKeys(element, onKey);
    expect(added).toHaveLength(1);
    element.remove();
    press("а");
    expect(onKey).not.toHaveBeenCalled();
    expect(removed).toEqual(added);
    press("б");
    expect(onKey).not.toHaveBeenCalled();
  });

  test("releaseKeys(owner) stops that owner's listener at once, while its screen is still on the page", () => {
    const onKey = vi.fn(() => true);
    const element = owner();
    listenToPhysicalKeys(element, onKey);
    press("а");
    expect(onKey).toHaveBeenCalledOnce();
    releaseKeys(element);
    press("б");
    expect(onKey).toHaveBeenCalledOnce();
  });

  test("releaseKeys leaves the listeners of other owners alone and ignores an owner that has none", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const one = owner();
    listenToPhysicalKeys(one, first);
    listenToPhysicalKeys(owner(), second);
    releaseKeys(document.createElement("div"));
    releaseKeys(one);
    releaseKeys(one);
    press("в");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  describe("when a control has the keyboard focus", () => {
    const pressOn = (target, key, init = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const withButton = () => {
      const element = owner();
      const exit = document.createElement("button");
      exit.textContent = "Chiqish";
      document.body.append(exit);
      return { element, exit };
    };

    test("Enter and Space on another button belong to that button: not passed on, not cancelled", () => {
      const onKey = vi.fn(() => true);
      const { element, exit } = withButton();
      listenToPhysicalKeys(element, onKey);
      expect(pressOn(exit, "Enter").defaultPrevented).toBe(false);
      expect(pressOn(exit, " ").defaultPrevented).toBe(false);
      expect(onKey).not.toHaveBeenCalled();
    });

    test("letters and Backspace still type while a button has focus", () => {
      const onKey = vi.fn(() => true);
      const { element, exit } = withButton();
      listenToPhysicalKeys(element, onKey);
      for (const key of ["в", "Backspace"]) pressOn(exit, key);
      expect(onKey.mock.calls.map(([key]) => key)).toEqual(["в", "Backspace"]);
    });

    test("Enter and Space on an on-screen key still go to the exercise (it has focus after a mouse click)", () => {
      const onKey = vi.fn(() => true);
      const element = owner();
      const keyboard = createCyrillicKeyboard(() => {});
      element.append(keyboard);
      listenToPhysicalKeys(element, onKey);
      const event = pressOn(byLabel(keyboard, "а"), "Enter");
      pressOn(byLabel(keyboard, "а"), " ");
      expect(onKey.mock.calls.map(([key]) => key)).toEqual(["Enter", " "]);
      expect(event.defaultPrevented).toBe(true);
    });

    test("a held-down Enter is cancelled, so it cannot press a focused key again and again", () => {
      const onKey = vi.fn(() => true);
      const element = owner();
      const keyboard = createCyrillicKeyboard(() => {});
      element.append(keyboard);
      listenToPhysicalKeys(element, onKey);
      expect(pressOn(document.body, "Enter", { repeat: true }).defaultPrevented).toBe(true);
      expect(pressOn(byLabel(keyboard, "а"), "Enter", { repeat: true }).defaultPrevented).toBe(true);
      expect(onKey).not.toHaveBeenCalled();
    });
  });
});
