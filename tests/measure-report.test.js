import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { REDACTED, redact, renderVariant, reportFileName, totalsOf, writeReport } from "../scripts/measure/report.js";
import { TABLE_HEADER } from "../scripts/measure/texts.js";
import { DEPLOYED_VARIANT, VARIANTS } from "../scripts/measure/variants.js";

// Made-up values. The one that has to look like a key to the pattern is put
// together here, so that no file holds anything shaped like a real key.
const SECRET = "test-key-not-real";
const CODE = "test-code-not-real";
const KEY_SHAPED = ["sk", "ant", "made-up-not-real_000"].join("-");

// ---- attempts as the brief records them -------------------------------------------

const block = (index, type, chars) => ({ index, type, chars, signature: type === "thinking" });

/** One attempt with a reply; `extra` replaces whole top-level fields. */
function attempt(extra = {}) {
  return {
    index: 1,
    kind: "scene-open",
    attempt: 1,
    sent: { mode: "scene", levelId: 2, knownWords: 68, messages: 1, lastUserText: "START" },
    http: { status: 200, headers: { "cf-ray": null, "content-type": "text/event-stream" } },
    upstream: null,
    timing: { firstByteMs: 900, firstThinkingMs: 1000, firstTextMs: 4100, totalMs: 6000 },
    stream: streamOf({ input: 1432, created: 1401, read: 0, output: 412, thinking: true, stopReason: "end_turn" }),
    client: { ok: true, text: "RU: Привет!\nUZ: Salom!\nFIX: -", errorCode: null, errorTextUz: null },
    parsed: { ru: "Привет!", uz: "Salom!", fix: "-", summary: "" },
    format: { ok: true, problems: [] },
    workerLog: [],
    ...extra,
  };
}

function streamOf({ input, created, read, output, thinking, stopReason }) {
  return {
    events: { message_start: 1 },
    blocks: thinking ? [block(0, "thinking", 120), block(1, "text", 60)] : [block(0, "text", 60)],
    stopReason,
    usage: { input_tokens: input, cache_creation_input_tokens: created, cache_read_input_tokens: read, output_tokens: output },
    model: "claude-sonnet-5-5",
    messageId: "msg_test_1",
    errors: [],
    aborted: false,
    raw: "",
  };
}

const failed = (extra = {}) =>
  attempt({
    http: { status: 502, headers: {} },
    timing: { firstByteMs: null, firstThinkingMs: null, firstTextMs: null, totalMs: 800 },
    stream: null,
    client: { ok: false, text: "", errorCode: "upstream", errorTextUz: "Ustoz hozir javob bera olmayapti." },
    parsed: null,
    format: null,
    ...extra,
  });

/** The three rows the brief shows. */
const BRIEF_ATTEMPTS = [
  attempt(),
  attempt({
    index: 9,
    kind: "scene-last",
    timing: { firstByteMs: 800, firstThinkingMs: 900, firstTextMs: 3000, totalMs: 9200 },
    stream: streamOf({ input: 2210, created: 0, read: 1401, output: 600, thinking: true, stopReason: "max_tokens" }),
    format: { ok: false, problems: ["no_summary"] },
  }),
  attempt({
    index: 10,
    kind: "ask",
    timing: { firstByteMs: 700, firstThinkingMs: null, firstTextMs: 1200, totalMs: 3400 },
    stream: streamOf({ input: 911, created: 880, read: 0, output: 180, thinking: false, stopReason: "end_turn" }),
    parsed: null,
  }),
];

const BRIEF_TABLE = [
  " №  ход                     HTTP  до текста   всего   вход  кэш зап/чт  выход  размышл.  конец        формат",
  " 1  сцена: начало            200      4.1 с   6.0 с   1432      1401/0    412  да        end_turn     ок",
  " 9  сцена: ответ 8, итог     200      3.0 с   9.2 с   2210      0/1401    600  да        max_tokens   нет SUMMARY",
  "10  вопрос 1                 200      1.2 с   3.4 с    911       880/0    180  нет       end_turn     ок",
];

const cells = (line) => line.trim().split(/\s{2,}/);
const render = (attempts, variant = VARIANTS[0]) => renderVariant({ variant, attempts, totals: totalsOf(attempts) });

// ---- redaction --------------------------------------------------------------------

describe("redact", () => {
  test("replaces every occurrence of a secret inside a longer text", () => {
    expect(redact(`key ${SECRET} and again ${SECRET}.`, [SECRET])).toBe(`key ${REDACTED} and again ${REDACTED}.`);
    expect(REDACTED).toBe("[скрыто]");
  });

  test("replaces every secret of the run", () => {
    expect(redact(`${SECRET}/${CODE}`, [SECRET, CODE])).toBe(`${REDACTED}/${REDACTED}`);
  });

  test("reaches texts anywhere inside objects and lists, and gives a new value", () => {
    const value = {
      upstream: { error: { type: "authentication_error", message: `invalid x-api-key ${SECRET}` } },
      stream: { raw: `data: {"text":"your key is ${SECRET}"}\n\n`, blocks: [{ chars: 5 }] },
      workerLog: ["fine", `leaked ${CODE}`],
      numbers: [1, 2.5, null, true],
    };
    const before = JSON.stringify(value);
    const result = redact(value, [SECRET, CODE]);
    const text = JSON.stringify(result);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(CODE);
    expect(result.upstream.error.message).toBe(`invalid x-api-key ${REDACTED}`);
    expect(result.workerLog).toEqual(["fine", `leaked ${REDACTED}`]);
    expect(result.numbers).toEqual([1, 2.5, null, true]);
    expect(result.stream.blocks).toEqual([{ chars: 5 }]);
    expect(JSON.stringify(value)).toBe(before);
    expect(result).not.toBe(value);
  });

  test("replaces anything shaped like an Anthropic key, also when it is not a secret of the run", () => {
    expect(redact(`x-api-key: ${KEY_SHAPED}.`, [])).toBe(`x-api-key: ${REDACTED}.`);
    expect(redact({ list: [`"${KEY_SHAPED}"`] }, [SECRET])).toEqual({ list: [`"${REDACTED}"`] });
    expect(redact(`${KEY_SHAPED} ${KEY_SHAPED}`)).toBe(`${REDACTED} ${REDACTED}`);
  });

  test("replaces a secret that is the name of a field", () => {
    expect(redact({ [SECRET]: 1, [`a ${KEY_SHAPED}`]: 2 }, [SECRET])).toEqual({ [REDACTED]: 1, [`a ${REDACTED}`]: 2 });
  });

  test("replaces the longer secret first when one holds the other", () => {
    expect(redact("x abcdef y abc", ["abc", "abcdef"])).toBe(`x ${REDACTED} y ${REDACTED}`);
  });

  test("a secret that is part of the replacement text does not nest", () => {
    expect(redact("скрыто и test-code-not-real", [CODE, "скрыто"])).toBe(`${REDACTED} и ${REDACTED}`);
  });

  test("takes a secret literally, whatever characters it has", () => {
    expect(redact("a.b a+b (x)[y] a.b", ["a.b", "(x)[y]"])).toBe(`${REDACTED} a+b ${REDACTED} ${REDACTED}`);
  });

  test("finds a secret in the escaped form it has inside JSON text", () => {
    const secret = 'pa"ss\\word\nnext';
    const raw = `data: ${JSON.stringify({ text: `echo ${secret}` })}`;
    expect(redact(raw, [secret])).toBe(`data: {"text":"echo ${REDACTED}"}`);
  });

  test("ignores empty and missing secrets", () => {
    expect(redact("abc", ["", null, undefined, 5])).toBe("abc");
    expect(redact("abc", undefined)).toBe("abc");
  });

  test("leaves values that are not text as they are", () => {
    expect(redact(5, [SECRET])).toBe(5);
    expect(redact(null, [SECRET])).toBeNull();
    expect(redact(undefined, [SECRET])).toBeUndefined();
    expect(redact(false, [SECRET])).toBe(false);
  });
});

// ---- totals -----------------------------------------------------------------------

describe("totalsOf", () => {
  test("counts requests, attempts without a reply, cut replies, thinking and cache reads", () => {
    expect(totalsOf(BRIEF_ATTEMPTS)).toEqual({ requests: 3, failed: 0, cut: 1, thinking: 2, cached: 1 });
    const withFailures = [...BRIEF_ATTEMPTS, failed(), failed({ client: { ok: false, text: "", errorCode: "network", errorTextUz: "x" } })];
    expect(totalsOf(withFailures)).toEqual({ requests: 5, failed: 2, cut: 1, thinking: 2, cached: 1 });
  });

  test("an empty run is all zeros", () => {
    expect(totalsOf([])).toEqual({ requests: 0, failed: 0, cut: 0, thinking: 0, cached: 0 });
  });

  test("a hidden thinking block counts as thinking; a cache read of 0 does not count", () => {
    const hidden = attempt({ stream: { ...streamOf({ input: 1, created: 0, read: 0, output: 1, thinking: false, stopReason: "end_turn" }), blocks: [block(0, "redacted_thinking", 9)] } });
    expect(totalsOf([hidden])).toMatchObject({ thinking: 1, cached: 0 });
  });

  test("a failed attempt that still had a stream is counted by what the stream shows", () => {
    const broken = failed({ stream: streamOf({ input: 10, created: 0, read: 7, output: 600, thinking: true, stopReason: "max_tokens" }) });
    expect(totalsOf([broken])).toEqual({ requests: 1, failed: 1, cut: 1, thinking: 1, cached: 1 });
  });
});

// ---- the console block of one variant ---------------------------------------------

describe("renderVariant", () => {
  test("prints the table of the brief, character for character", () => {
    const lines = render(BRIEF_ATTEMPTS);
    expect(lines.slice(1, 5)).toEqual(BRIEF_TABLE);
    expect(lines[1]).toBe(TABLE_HEADER);
  });

  test("starts with the head line of the variant and ends with the totals line", () => {
    const lines = render(BRIEF_ATTEMPTS);
    expect(lines[0]).toBe("Вариант «как сейчас»: запрос без изменений, как у Worker сегодня.");
    expect(lines.at(-1)).toBe("Итого: запросов 3, без ответа 0, обрезано лимитом 1, с размышлением 2, чтение из кэша в 1 из 3.");
    expect(lines).toHaveLength(6);
  });

  test("says what a variant adds to the request", () => {
    expect(render([], VARIANTS[1])[0]).toBe('Вариант «без размышления»: в запрос добавлено {"thinking":{"type":"between_tools"}}.');
    const both = { name: "x", label: "проба", body: { max_tokens: 900 }, headers: { "anthropic-version": "2024-01-01" } };
    expect(render([], both)[0]).toBe('Вариант «проба»: в запрос добавлено {"max_tokens":900}, заголовки {"anthropic-version":"2024-01-01"}.');
  });

  test("has its own head line for the deployed Worker", () => {
    expect(render([], DEPLOYED_VARIANT)[0]).toBe("Вариант «развёрнутый Worker»: ответы настоящего Worker.");
  });

  test("uses the totals it is given and counts them itself when there are none", () => {
    const given = renderVariant({ variant: VARIANTS[0], attempts: BRIEF_ATTEMPTS, totals: { requests: 7, failed: 6, cut: 5, thinking: 4, cached: 3 } });
    expect(given.at(-1)).toBe("Итого: запросов 7, без ответа 6, обрезано лимитом 5, с размышлением 4, чтение из кэша в 3 из 7.");
    const counted = renderVariant({ variant: VARIANTS[0], attempts: BRIEF_ATTEMPTS });
    expect(counted.at(-1)).toBe(render(BRIEF_ATTEMPTS).at(-1));
  });

  test("names every turn; a repeated attempt says which one it is", () => {
    const turns = [
      attempt({ index: 1, kind: "scene-open" }),
      attempt({ index: 2, kind: "scene-reply" }),
      attempt({ index: 8, kind: "scene-reply" }),
      attempt({ index: 8, kind: "scene-reply", attempt: 2 }),
      attempt({ index: 9, kind: "scene-last", attempt: 3 }),
      attempt({ index: 10, kind: "ask" }),
      attempt({ index: 11, kind: "ask", attempt: 2 }),
    ];
    const names = render(turns).slice(2, -1).map((line) => cells(line)[1]);
    expect(names).toEqual([
      "сцена: начало",
      "сцена: ответ 1",
      "сцена: ответ 7",
      "сцена: ответ 7, попытка 2",
      "сцена: ответ 8, итог, попытка 3",
      "вопрос 1",
      "вопрос 2, попытка 2",
    ]);
  });

  test("shows a dash for every number it does not know", () => {
    const lines = render([failed({ index: 3, kind: "scene-reply", http: { status: null, headers: {} }, timing: { firstByteMs: null, firstThinkingMs: null, firstTextMs: null, totalMs: null } })]);
    expect(cells(lines[2])).toEqual(["3", "сцена: ответ 2", "—", "—", "—", "—", "—", "—", "—", "—", "—"]);
  });

  test("shows a dash for one side of the cache column when only the other is known", () => {
    const half = attempt({ stream: { ...streamOf({ input: 5, created: 0, read: 0, output: 1, thinking: false, stopReason: "end_turn" }), usage: { input_tokens: 5, cache_read_input_tokens: 12 } } });
    expect(cells(render([half])[2]).slice(5, 8)).toEqual(["5", "—/12", "—"]);
  });

  test("prints a line under an attempt that got no reply", () => {
    const lines = render([attempt(), failed({ index: 2, kind: "scene-reply", http: { status: 401, headers: {} }, client: { ok: false, text: "", errorCode: "code", errorTextUz: "x" } })]);
    expect(lines[3].startsWith(" 2  сцена: ответ 1")).toBe(true);
    expect(lines[4]).toBe("    нет ответа: code, HTTP 401");
    expect(lines).toHaveLength(6);
  });

  test("adds what Anthropic answered when the upstream failed", () => {
    const upstream = { url: "https://api.anthropic.com/v1/messages", status: 529, sent: {}, headers: {}, error: { type: "overloaded_error", message: "Overloaded" } };
    const lines = render([failed({ upstream })]);
    expect(lines[3]).toBe("    нет ответа: upstream, HTTP 502; Anthropic: 529 overloaded_error: Overloaded");
  });

  test("an upstream that answered well, or whose error could not be read, adds no made-up details", () => {
    const fine = { url: "u", status: 200, sent: {}, headers: {}, error: null };
    expect(render([failed({ upstream: fine, client: { ok: false, text: "", errorCode: "stream", errorTextUz: "x" }, http: { status: 200, headers: {} } })])[3]).toBe("    нет ответа: stream, HTTP 200");
    const unread = { url: "u", status: 500, sent: {}, headers: {}, error: null };
    expect(render([failed({ upstream: unread })])[3]).toBe("    нет ответа: upstream, HTTP 502; Anthropic: 500");
  });

  test("a request that never got an answer has no HTTP status", () => {
    const lines = render([failed({ http: { status: null, headers: {} }, client: { ok: false, text: "", errorCode: "network", errorTextUz: "x" } })]);
    expect(lines[3]).toBe("    нет ответа: network, HTTP —");
  });

  test("lists the format problems in words", () => {
    const all = ["empty", "preamble", "no_uz", "no_fix", "no_summary", "extra_summary", "markdown"];
    const lines = render([attempt({ format: { ok: false, problems: all } })]);
    expect(cells(lines[2]).at(-1)).toBe("пустой ответ, текст до RU:, нет UZ, нет FIX, нет SUMMARY, лишний SUMMARY, есть Markdown");
  });

  test("keeps the columns aligned when a cell is wider than in the brief", () => {
    const wide = [
      ...BRIEF_ATTEMPTS,
      attempt({ index: 9, kind: "scene-last", attempt: 3, timing: { firstByteMs: 1, firstThinkingMs: null, firstTextMs: 100000, totalMs: 119900 }, stream: streamOf({ input: 123456, created: 1234567, read: 1234567, output: 1234567, thinking: true, stopReason: "pause_turn_or_longer" }) }),
    ];
    const rows = render(wide).slice(1, -1);
    const lastCellStart = (line) => line.lastIndexOf("  ") + 2;
    expect(new Set(rows.map(lastCellStart)).size).toBe(1);
    expect(rows[0].slice(lastCellStart(rows[0]))).toBe("формат");
    expect(cells(rows[4])).toEqual(["9", "сцена: ответ 8, итог, попытка 3", "200", "100.0 с", "119.9 с", "123456", "1234567/1234567", "1234567", "да", "pause_turn_or_longer", "ок"]);
    for (const row of rows) expect(row).toBe(row.trimEnd());
  });

  test("an empty run still has the head line, the table header and the totals", () => {
    expect(render([])).toEqual([
      "Вариант «как сейчас»: запрос без изменений, как у Worker сегодня.",
      TABLE_HEADER,
      "Итого: запросов 0, без ответа 0, обрезано лимитом 0, с размышлением 0, чтение из кэша в 0 из 0.",
    ]);
  });

  test("does not change the attempts it is given", () => {
    const before = JSON.stringify(BRIEF_ATTEMPTS);
    render(BRIEF_ATTEMPTS);
    expect(JSON.stringify(BRIEF_ATTEMPTS)).toBe(before);
  });
});

// ---- the report file --------------------------------------------------------------

describe("reportFileName", () => {
  test("is built from the local date and time of the clock and the mode", () => {
    expect(reportFileName(new Date(2026, 11, 25, 9, 5, 7), "local")).toBe("tutor-20261225-090507-local.json");
    expect(reportFileName(new Date(2027, 0, 2, 23, 59, 0), "worker")).toBe("tutor-20270102-235900-worker.json");
    expect(reportFileName(new Date(2026, 11, 25, 0, 0, 0), "rehearsal")).toBe("tutor-20261225-000000-rehearsal.json");
  });

  test("refuses a mode it does not know and a date that is not one", () => {
    expect(() => reportFileName(new Date(2026, 11, 25), "remote")).toThrow(/remote/);
    expect(() => reportFileName(new Date("nonsense"), "local")).toThrow(Error);
    expect(() => reportFileName("2026-12-25", "local")).toThrow(Error);
  });
});

describe("writeReport", () => {
  function fakeFs() {
    const calls = [];
    return {
      calls,
      mkdirSync: (path, options) => calls.push(["mkdir", path, options]),
      writeFileSync: (path, text, encoding) => calls.push(["write", path, text, encoding]),
    };
  }
  const NAME = "tutor-20261225-090507-local.json";
  const DATA = { tool: "measure-tutor", version: 1, rehearsal: false, variants: [{ name: "as-is", attempts: [attempt()] }] };

  test("creates the folder, then writes the file, and returns the absolute path", () => {
    const fs = fakeFs();
    const dir = resolve("some", "docs", "measurements");
    const path = writeReport({ dir, name: NAME, data: DATA, fs });
    expect(path).toBe(join(dir, NAME));
    expect(isAbsolute(path)).toBe(true);
    expect(fs.calls.map(([what]) => what)).toEqual(["mkdir", "write"]);
    expect(fs.calls[0]).toEqual(["mkdir", dir, { recursive: true }]);
    expect(fs.calls[1][1]).toBe(path);
    expect(fs.calls[1][3]).toBe("utf8");
  });

  test("makes a relative folder absolute", () => {
    const fs = fakeFs();
    const path = writeReport({ dir: "docs/measurements", name: NAME, data: DATA, fs });
    expect(path).toBe(resolve("docs/measurements", NAME));
  });

  test("writes JSON with two spaces that parses back to the data", () => {
    const fs = fakeFs();
    writeReport({ dir: "x", name: NAME, data: DATA, fs });
    const text = fs.calls[1][2];
    expect(JSON.parse(text)).toEqual(DATA);
    expect(text).toBe(`${JSON.stringify(DATA, null, 2)}\n`);
    expect(text.startsWith('{\n  "tool": "measure-tutor"')).toBe(true);
  });

  test("the file never holds a secret of the run or anything shaped like a key", () => {
    const fs = fakeFs();
    const leaking = { note: `echo ${SECRET}`, nested: [{ raw: `data: ${KEY_SHAPED} ${CODE}` }] };
    writeReport({ dir: "x", name: NAME, data: leaking, fs, secrets: [SECRET, CODE] });
    const text = fs.calls[1][2];
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(KEY_SHAPED);
    expect(JSON.parse(text)).toEqual({ note: `echo ${REDACTED}`, nested: [{ raw: `data: ${REDACTED} ${REDACTED}` }] });
  });

  test("refuses a name that would leave the folder", () => {
    expect(() => writeReport({ dir: "x", name: "../outside.json", data: DATA, fs: fakeFs() })).toThrow(/file name/);
    expect(() => writeReport({ dir: "x", name: "sub/inside.json", data: DATA, fs: fakeFs() })).toThrow(/file name/);
    expect(() => writeReport({ dir: "x", name: "", data: DATA, fs: fakeFs() })).toThrow(/file name/);
  });

  test("writes a real file into a folder that does not exist yet", () => {
    const root = mkdtempSync(join(tmpdir(), "measure-report-test-"));
    try {
      const dir = join(root, "docs", "measurements");
      const path = writeReport({ dir, name: NAME, data: DATA });
      expect(path).toBe(join(dir, NAME));
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(DATA);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
