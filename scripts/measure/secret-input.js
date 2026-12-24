// The hidden prompt: reads one secret from a terminal without showing it. The
// value is returned to the caller and goes nowhere else: it is never written
// to the output, never put into an error and never kept in this module.
//
//   readSecret({ stdin, stdout, prompt }) -> Promise<string>
//
// Written to the output: the prompt, the paste hint (at most once, with the
// prompt again below it) and one line break when the input ends. The rest is the
// caller's: on success it may print texts.secretAccepted(value.length), on a
// SecretInputError it prints error.message (the Russian text) and stops.

import { StringDecoder } from "node:string_decoder";
import { CANCELLED, NOT_A_TERMINAL, PASTE_HINT, SECRET_EMPTY } from "./texts.js";

/** @typedef {"not_a_terminal"|"cancelled"|"empty"} SecretInputCode */

const MESSAGES = Object.freeze({ not_a_terminal: NOT_A_TERMINAL, cancelled: CANCELLED, empty: SECRET_EMPTY });

/** Why no secret was read. `message` is the Russian console text of the reason. */
export class SecretInputError extends Error {
  /** @param {SecretInputCode} code */
  constructor(code) {
    super(MESSAGES[code]);
    this.name = "SecretInputError";
    /** @type {SecretInputCode} */
    this.code = code;
  }
}

const CTRL_C = "\x03";
const BACKSPACE = "\b";
const CTRL_V = "\x16";
const ESCAPE = "\x1b";
const DELETE = "\x7f";
const CSI_OPENER = "[";
const SS3_OPENER = "O";
const FIRST_PRINTABLE = " ";
/** A control sequence ends with one character of "@".."~". */
const CSI_FINAL = /[@-~]/;

const isControl = (char) => char < FIRST_PRINTABLE || char === DELETE;

/**
 * @typedef {{chars: string[], state: "text"|"escape"|"csi"|"ss3", escapeIsOld: boolean}} KeyState
 *   `chars`: the value so far; `state`: whether an escape sequence is open;
 *   `escapeIsOld`: the open Esc came at the end of an earlier chunk
 */

/** One key while no escape sequence is open. Returns "more", "done", "cancel" or "paste". */
function typeKey(keys, char) {
  if (char === "\r" || char === "\n") return "done";
  if (char === CTRL_C) return "cancel";
  if (char === CTRL_V) return "paste";
  if (char === ESCAPE) {
    keys.state = "escape";
    keys.escapeIsOld = false;
  } else if (char === DELETE || char === BACKSPACE) {
    keys.chars.pop();
  } else if (!isControl(char)) {
    keys.chars.push(char);
  }
  return "more";
}

/**
 * One key inside an escape sequence: swallowed, unless it is a control key
 * (Enter, Ctrl+C), which ends the sequence and counts. A lone Esc from an
 * earlier chunk does not swallow the key typed after it.
 */
function sequenceKey(keys, char) {
  if (keys.state === "escape") {
    const wasOld = keys.escapeIsOld;
    keys.state = char === CSI_OPENER ? "csi" : char === SS3_OPENER ? "ss3" : "text";
    if (keys.state === "text" && (wasOld || isControl(char))) return typeKey(keys, char);
    return "more";
  }
  if (isControl(char)) {
    keys.state = "text";
    return typeKey(keys, char);
  }
  if (keys.state === "ss3" || CSI_FINAL.test(char)) keys.state = "text";
  return "more";
}

/**
 * The keys of one prompt, character by character.
 * `take(char)` returns "more", "done" (Enter), "cancel" (Ctrl+C) or "paste" (Ctrl+V).
 * An escape sequence (an arrow key) may arrive in pieces; a lone Esc key is
 * told from one by where the chunk ended.
 */
function createKeyReader() {
  /** @type {KeyState} */
  const keys = { chars: [], state: "text", escapeIsOld: false };
  return {
    take: (char) => (keys.state === "text" ? typeKey(keys, char) : sequenceKey(keys, char)),
    /** A chunk ended: an Esc that is still open was a key of its own. */
    chunkEnded() {
      if (keys.state === "escape") keys.escapeIsOld = true;
    },
    /** The value, trimmed. The collected characters are dropped. */
    finish() {
      const value = keys.chars.join("").trim();
      keys.chars.length = 0;
      return value;
    },
  };
}

const isTerminal = (stdin) => Boolean(stdin?.isTTY) && typeof stdin.setRawMode === "function";

/**
 * The listener for the bytes of the terminal. `finish(step)` is called once,
 * with "done", "cancel" or the error of a failed write.
 */
function createDataHandler({ keys, stdout, prompt, finish }) {
  const decoder = new StringDecoder("utf8");
  let hintShown = false;
  let open = true;
  const close = (step) => {
    open = false;
    finish(step);
  };
  const showPasteHint = () => {
    if (hintShown) return;
    hintShown = true;
    stdout.write(`\n${PASTE_HINT}\n${prompt}`);
  };
  return (chunk) => {
    if (!open) return;
    try {
      for (const char of typeof chunk === "string" ? chunk : decoder.write(chunk)) {
        const step = keys.take(char);
        if (step === "paste") showPasteHint();
        else if (step !== "more") return void close(step);
      }
      keys.chunkEnded();
    } catch (error) {
      close(error);
    }
  };
}

/** What a prompt that ended without a value rejects with. */
const failureOf = (step) => (step instanceof Error ? step : new SecretInputError(step === "done" ? "empty" : "cancelled"));

/**
 * Reads one secret from a terminal, hidden.
 *
 * Raw mode is on while it waits and nothing typed is echoed. Enter (\r or \n)
 * ends the input and what follows it is ignored; Backspace (0x7f, 0x08)
 * deletes a character; Ctrl+C cancels; Ctrl+V that arrives as 0x16 prints the
 * paste hint once and keeps waiting; escape sequences and other control
 * characters are ignored; the value is trimmed. Raw mode is switched off, the
 * listeners are removed and stdin is paused again in every outcome.
 *
 * @param {{
 *   stdin: {isTTY?: boolean, setRawMode?: (on: boolean) => unknown, on: Function, off: Function, resume: Function, pause: Function},
 *   stdout: {write: (text: string) => unknown},
 *   prompt: string
 * }} io `stdin` like process.stdin, `stdout` like process.stdout
 * @returns {Promise<string>} the value, never empty
 * @throws {SecretInputError} code "not_a_terminal" (stdin is not a terminal; nothing was written or read),
 *   "cancelled" (Ctrl+C, or the input ended before Enter), "empty" (nothing but white space)
 */
export function readSecret({ stdin, stdout, prompt }) {
  return new Promise((resolve, reject) => {
    if (!isTerminal(stdin)) return void reject(new SecretInputError("not_a_terminal"));
    const keys = createKeyReader();
    let settled = false;
    const release = () => {
      try {
        stdin.setRawMode(false);
      } finally {
        for (const [event, listener] of listeners) stdin.off(event, listener);
        stdin.pause();
      }
    };
    const finish = (step) => {
      if (settled) return;
      settled = true;
      const value = keys.finish();
      try {
        release();
        if (!(step instanceof Error)) stdout.write("\n");
      } catch (error) {
        return void reject(error);
      }
      if (step === "done" && value !== "") resolve(value);
      else reject(failureOf(step));
    };
    const onEnd = () => finish("cancel");
    const listeners = [["data", createDataHandler({ keys, stdout, prompt, finish })], ["end", onEnd], ["close", onEnd]];
    try {
      stdin.setRawMode(true);
    } catch {
      return void reject(new SecretInputError("not_a_terminal"));
    }
    try {
      for (const [event, listener] of listeners) stdin.on(event, listener);
      stdin.resume();
      stdout.write(prompt);
    } catch (error) {
      finish(error);
    }
  });
}
