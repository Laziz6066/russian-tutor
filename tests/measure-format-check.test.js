import { describe, expect, test } from "vitest";
import { FORMAT_CODES, formatProblems } from "../scripts/measure/format-check.js";

const CLEAN = "RU: Привет! Как вас зовут?\nUZ: Salom! Ismingiz nima?\nFIX: -";
const CLEAN_LAST = `${CLEAN}\nSUMMARY: Yaxshi suhbat bo'ldi.\nXato: «в Ташкент» emas, «в Ташкенте».`;

const scene = (text, extra = {}) => formatProblems({ kind: "scene-reply", text, expectSummary: false, ...extra });
const last = (text) => formatProblems({ kind: "scene-last", text, expectSummary: true });
const ask = (text) => formatProblems({ kind: "ask", text, expectSummary: false });

describe("formatProblems: a scene turn", () => {
  test("a clean reply has no problems", () => {
    expect(scene(CLEAN)).toEqual([]);
    expect(formatProblems({ kind: "scene-open", text: CLEAN, expectSummary: false })).toEqual([]);
  });

  test("a clean last reply with its summary has no problems", () => {
    expect(last(CLEAN_LAST)).toEqual([]);
  });

  test("a reply with a real correction is clean", () => {
    expect(scene("RU: Хорошо!\nUZ: Yaxshi!\nFIX: «в Ташкенте», не «в Ташкент».")).toEqual([]);
  });

  test.each([
    ["an empty text", ""],
    ["only white space", "  \n\t\n"],
    ["no text at all", undefined],
    ["null", null],
  ])("empty: %s", (_name, text) => {
    expect(scene(text)).toEqual(["empty"]);
    expect(last(text)).toEqual(["empty"]);
  });

  test("preamble: the first non-empty line does not start with RU:", () => {
    expect(scene(`Конечно, вот ответ.\n${CLEAN}`)).toEqual(["preamble"]);
    expect(scene(`\n\nUZ: Salom!\nRU: Привет!\nFIX: -`)).toEqual(["preamble"]);
  });

  test("blank lines before RU: are not a preamble", () => {
    expect(scene(`\n\n${CLEAN}`)).toEqual([]);
  });

  test("reads the labels the way the app does: any case, spaces around", () => {
    expect(scene("  ru : Привет!\nuz: Salom!\nfix: -")).toEqual([]);
  });

  test("no_uz: there is no UZ: text", () => {
    expect(scene("RU: Привет!\nFIX: -")).toEqual(["no_uz"]);
    expect(scene("RU: Привет!\nUZ:\nFIX: -")).toEqual(["no_uz"]);
  });

  test("no_fix: no line starts with FIX:", () => {
    expect(scene("RU: Привет!\nUZ: Salom!")).toEqual(["no_fix"]);
    expect(scene("RU: Привет!\nUZ: Salom! FIX: -")).toEqual(["no_fix"]);
  });

  test("an empty FIX: line is still a FIX: line", () => {
    expect(scene("RU: Привет!\nUZ: Salom!\nFIX:")).toEqual([]);
  });

  test("no_summary: the last scene turn has no SUMMARY: text", () => {
    expect(last(CLEAN)).toEqual(["no_summary"]);
    expect(last(`${CLEAN}\nSUMMARY:`)).toEqual(["no_summary"]);
  });

  test("extra_summary: another turn has a SUMMARY: text", () => {
    expect(scene(CLEAN_LAST)).toEqual(["extra_summary"]);
    expect(formatProblems({ kind: "scene-open", text: CLEAN_LAST, expectSummary: false })).toEqual(["extra_summary"]);
  });

  test("the summary is expected on the last scene turn when the caller does not say", () => {
    expect(formatProblems({ kind: "scene-last", text: CLEAN })).toEqual(["no_summary"]);
    expect(formatProblems({ kind: "scene-reply", text: CLEAN })).toEqual([]);
  });

  test.each([
    ["bold", "RU: **Привет!**\nUZ: Salom!\nFIX: -"],
    ["a heading", "RU: Привет!\nUZ: Salom!\nFIX: -\n# Итог"],
    ["a code fence", "RU: Привет!\nUZ: Salom!\nFIX: -\n```\nкод\n```"],
  ])("markdown: %s", (_name, text) => {
    expect(scene(text)).toEqual(["markdown"]);
  });

  test("a # inside a line and a single * are not Markdown", () => {
    expect(scene("RU: Номер #1 * да\nUZ: Raqam #1\nFIX: -")).toEqual([]);
  });

  test("a text without any label has every problem of a scene reply, in the fixed order", () => {
    expect(scene("Просто **текст**.")).toEqual(["preamble", "no_uz", "no_fix", "markdown"]);
    expect(last("Просто **текст**.")).toEqual(["preamble", "no_uz", "no_fix", "no_summary", "markdown"]);
  });
});

describe("formatProblems: a free question", () => {
  test("a plain answer has no problems; the scene labels are not expected", () => {
    expect(ask("«Spasibo» degani «rahmat». Masalan: Спасибо за помощь!")).toEqual([]);
  });

  test("empty", () => {
    expect(ask("")).toEqual(["empty"]);
    expect(ask("   ")).toEqual(["empty"]);
  });

  test("markdown", () => {
    expect(ask("**Spasibo** degani rahmat.")).toEqual(["markdown"]);
    expect(ask("# Javob\nRahmat.")).toEqual(["markdown"]);
    expect(ask("```\nспасибо\n```")).toEqual(["markdown"]);
  });

  test("a summary block in an answer is not a problem of an ask turn", () => {
    expect(ask(CLEAN_LAST)).toEqual([]);
  });
});

describe("FORMAT_CODES", () => {
  test("lists the codes of the brief in their order", () => {
    expect(FORMAT_CODES).toEqual(["empty", "preamble", "no_uz", "no_fix", "no_summary", "extra_summary", "markdown"]);
  });

  test("an unknown kind is refused", () => {
    expect(() => formatProblems({ kind: "scene", text: CLEAN })).toThrow(/kind/);
  });
});
