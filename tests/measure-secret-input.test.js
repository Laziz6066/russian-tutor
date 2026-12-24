import { describe, expect, test } from "vitest";
import { SecretInputError, readSecret } from "../scripts/measure/secret-input.js";
import { CANCELLED, NOT_A_TERMINAL, PASTE_HINT, SECRET_EMPTY } from "../scripts/measure/texts.js";

const PROMPT = "Секрет (ввод скрыт): ";
const MADE_UP = "test-key-not-real";

// ---- a fake terminal and a fake output ------------------------------------------

/** Stands in for process.stdin: the test "types" with send(). */
function fakeTerminal({ isTTY = true } = {}) {
  const listeners = new Map();
  const terminal = {
    isTTY,
    raw: false,
    flowing: false,
    rawCalls: [],
    setRawMode(on) {
      terminal.rawCalls.push(on);
      terminal.raw = on;
      return terminal;
    },
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return terminal;
    },
    off(event, listener) {
      listeners.set(event, (listeners.get(event) ?? []).filter((known) => known !== listener));
      return terminal;
    },
    resume() {
      terminal.flowing = true;
      return terminal;
    },
    pause() {
      terminal.flowing = false;
      return terminal;
    },
    count: (event) => (listeners.get(event) ?? []).length,
    total: () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0),
    /** Delivers one chunk as it is. */
    deliver(data) {
      for (const listener of [...(listeners.get("data") ?? [])]) listener(data);
    },
    /** Delivers one chunk as a terminal sends it: a string becomes UTF-8 bytes. */
    send(chunk) {
      terminal.deliver(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    },
    emit(event) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener();
    },
  };
  return terminal;
}

function fakeOutput() {
  const chunks = [];
  return { write: (text) => (chunks.push(text), true), text: () => chunks.join("") };
}

/** Starts a prompt; `typed` chunks are delivered one by one. */
function ask(typed = [], terminal = fakeTerminal()) {
  const stdout = fakeOutput();
  const promise = readSecret({ stdin: terminal, stdout, prompt: PROMPT });
  promise.catch(() => {});
  for (const chunk of typed) terminal.send(chunk);
  return { promise, stdout, terminal };
}

async function failureOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

/** Raw mode is off again, nothing listens, stdin is paused. */
function expectReleased(terminal) {
  expect(terminal.raw).toBe(false);
  expect(terminal.rawCalls).toEqual([true, false]);
  expect(terminal.total()).toBe(0);
  expect(terminal.flowing).toBe(false);
}

// ---- reading ----------------------------------------------------------------------

describe("readSecret: a value typed into a terminal", () => {
  test("switches raw mode on, shows the prompt and waits", () => {
    const { stdout, terminal } = ask();
    expect(terminal.rawCalls).toEqual([true]);
    expect(terminal.flowing).toBe(true);
    expect(terminal.count("data")).toBe(1);
    expect(stdout.text()).toBe(PROMPT);
  });

  test.each([
    ["a carriage return", "\r"],
    ["a line feed", "\n"],
  ])("%s ends the input", async (_name, lineEnd) => {
    const { promise, terminal } = ask([`${MADE_UP}${lineEnd}`]);
    await expect(promise).resolves.toBe(MADE_UP);
    expectReleased(terminal);
  });

  test("echoes nothing of the value: only the prompt and one line break", async () => {
    const { promise, stdout } = ask([MADE_UP, "\r"]);
    await promise;
    expect(stdout.text()).toBe(`${PROMPT}\n`);
    expect(stdout.text()).not.toContain(MADE_UP);
  });

  test("collects a value that arrives key by key", async () => {
    const { promise } = ask(["к", "о", "д", "-", "1", "\r"]);
    await expect(promise).resolves.toBe("код-1");
  });

  test("ignores text after the line end", async () => {
    const { promise } = ask(["value-one\r\nvalue-two\r"]);
    await expect(promise).resolves.toBe("value-one");
  });

  test("ignores chunks that arrive after the value was taken", async () => {
    const { promise, terminal } = ask(["value-one\r"]);
    terminal.send("more\r");
    await expect(promise).resolves.toBe("value-one");
  });

  test.each([
    ["0x7f", "\x7f"],
    ["0x08", "\x08"],
  ])("Backspace (%s) deletes the last character", async (_name, backspace) => {
    const { promise } = ask([`abcd${backspace}${backspace}x\r`]);
    await expect(promise).resolves.toBe("abx");
  });

  test("Backspace deletes a whole character, also one outside the basic plane", async () => {
    const { promise } = ask(["aя\x7f😀\x7fb\r"]);
    await expect(promise).resolves.toBe("ab");
  });

  test("Backspace on an empty value does nothing", async () => {
    const { promise } = ask(["\x7f\x7fok\r"]);
    await expect(promise).resolves.toBe("ok");
  });

  test("trims the white space around the value", async () => {
    const { promise } = ask([`  \t${MADE_UP}  \r`]);
    await expect(promise).resolves.toBe(MADE_UP);
  });

  test("reads a character that is split across two chunks", async () => {
    const bytes = Buffer.from("ключ€😀\r", "utf8");
    for (let cut = 1; cut < bytes.length; cut += 1) {
      const { promise } = ask([bytes.subarray(0, cut), bytes.subarray(cut)]);
      await expect(promise).resolves.toBe("ключ€😀");
    }
  });

  test("accepts chunks that are already strings (an input with an encoding set)", async () => {
    const { promise, terminal } = ask();
    terminal.deliver("аб");
    terminal.deliver("в\r");
    await expect(promise).resolves.toBe("абв");
  });
});

// ---- keys that are not part of the value ------------------------------------------

describe("readSecret: control keys", () => {
  test("Ctrl+C cancels", async () => {
    const { promise, stdout, terminal } = ask(["abc\x03"]);
    const error = await failureOf(promise);
    expect(error).toBeInstanceOf(SecretInputError);
    expect(error.code).toBe("cancelled");
    expect(error.message).toBe(CANCELLED);
    expect(stdout.text()).not.toContain("abc");
    expectReleased(terminal);
  });

  test("Ctrl+V that arrives as 0x16 prints the paste hint once and keeps waiting", async () => {
    const { promise, stdout, terminal } = ask(["\x16"]);
    expect(stdout.text()).toContain(PASTE_HINT);
    expect(terminal.count("data")).toBe(1);
    expect(terminal.raw).toBe(true);

    terminal.send("\x16");
    terminal.send("\x16pasted-value\r");
    await expect(promise).resolves.toBe("pasted-value");
    expect(stdout.text().split(PASTE_HINT)).toHaveLength(2);
  });

  test("shows the prompt again below the paste hint", () => {
    const { stdout } = ask(["\x16"]);
    expect(stdout.text()).toBe(`${PROMPT}\n${PASTE_HINT}\n${PROMPT}`);
  });

  test.each([
    ["arrow up", "\x1b[A"],
    ["arrow left", "\x1b[D"],
    ["Delete", "\x1b[3~"],
    ["Ctrl+arrow", "\x1b[1;5C"],
    ["F1 (SS3)", "\x1bOP"],
    ["Alt+x", "\x1bx"],
  ])("ignores the escape sequence of %s", async (_name, sequence) => {
    const { promise } = ask([`ab${sequence}cd\r`]);
    await expect(promise).resolves.toBe("abcd");
  });

  test("ignores an escape sequence that is split across chunks", async () => {
    const { promise } = ask(["ab\x1b", "[", "1;5", "Ccd\r"]);
    await expect(promise).resolves.toBe("abcd");
  });

  test("a lone Esc key does not swallow the key typed after it", async () => {
    const { promise } = ask(["\x1b", "secret-word\r"]);
    await expect(promise).resolves.toBe("secret-word");
  });

  test("Enter and Ctrl+C still work inside an unfinished escape sequence", async () => {
    const entered = ask(["ab\x1b[\r"]);
    await expect(entered.promise).resolves.toBe("ab");
    const cancelled = ask(["ab\x1b[\x03"]);
    expect((await failureOf(cancelled.promise)).code).toBe("cancelled");
  });

  test("ignores other control characters", async () => {
    const { promise } = ask(["a\x00b\x07c\x04d\r"]);
    await expect(promise).resolves.toBe("abcd");
  });
});

// ---- no value ---------------------------------------------------------------------

describe("readSecret: when there is no value", () => {
  test.each([
    ["nothing", "\r"],
    ["only white space", "   \t \r"],
    ["everything deleted again", "abc\x7f\x7f\x7f\r"],
  ])("an empty value (%s) is refused", async (_name, typed) => {
    const { promise, terminal } = ask([typed]);
    const error = await failureOf(promise);
    expect(error).toBeInstanceOf(SecretInputError);
    expect(error.code).toBe("empty");
    expect(error.message).toBe(SECRET_EMPTY);
    expectReleased(terminal);
  });

  test("an input that is not a terminal is refused before anything is read", async () => {
    const terminal = fakeTerminal({ isTTY: false });
    const { promise, stdout } = ask([], terminal);
    const error = await failureOf(promise);
    expect(error).toBeInstanceOf(SecretInputError);
    expect(error.code).toBe("not_a_terminal");
    expect(error.message).toBe(NOT_A_TERMINAL);
    expect(terminal.rawCalls).toEqual([]);
    expect(terminal.total()).toBe(0);
    expect(stdout.text()).toBe("");
  });

  test("an input without raw mode is not a terminal", async () => {
    const terminal = { ...fakeTerminal(), setRawMode: undefined };
    const error = await failureOf(readSecret({ stdin: terminal, stdout: fakeOutput(), prompt: PROMPT }));
    expect(error.code).toBe("not_a_terminal");
  });

  test("a terminal that refuses raw mode is released and reported as not a terminal", async () => {
    const terminal = fakeTerminal();
    terminal.setRawMode = () => {
      throw new Error("raw mode is not supported");
    };
    const stdout = fakeOutput();
    const error = await failureOf(readSecret({ stdin: terminal, stdout, prompt: PROMPT }));
    expect(error.code).toBe("not_a_terminal");
    expect(terminal.total()).toBe(0);
    expect(stdout.text()).toBe("");
  });

  test("an input that ends before Enter is a cancellation", async () => {
    const { promise, terminal } = ask(["abc"]);
    terminal.emit("end");
    const error = await failureOf(promise);
    expect(error.code).toBe("cancelled");
    expectReleased(terminal);
  });

  test("the error carries nothing of what was typed", async () => {
    const { promise } = ask([`${MADE_UP}\x03`]);
    const error = await failureOf(promise);
    expect(error).toBeInstanceOf(SecretInputError);
    expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toContain(MADE_UP);
  });

  test("raw mode is switched off even when the output fails", async () => {
    const terminal = fakeTerminal();
    let writes = 0;
    const stdout = {
      write() {
        writes += 1;
        if (writes > 1) throw new Error("the output is closed");
        return true;
      },
    };
    const promise = readSecret({ stdin: terminal, stdout, prompt: PROMPT });
    promise.catch(() => {});
    terminal.send("\x16");
    const error = await failureOf(promise);
    expect(error).toBeInstanceOf(Error);
    expectReleased(terminal);
  });
});
