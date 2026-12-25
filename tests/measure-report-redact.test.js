import { describe, expect, test } from "vitest";
import { REDACTED, redact } from "../scripts/measure/report.js";

// Made-up values. The one that has to look like a key to the pattern is put
// together here, so that no file holds anything shaped like a real key.
const SECRET = "test-key-not-real";
const CODE = "test-code-not-real";
const KEY_SHAPED = ["sk", "ant", "made-up-not-real_000"].join("-");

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

  test("a secret split across two deltas of a raw stream: the whole raw text is hidden", () => {
    const [head, tail] = [SECRET.slice(0, 7), SECRET.slice(7)];
    const raw = [head, tail].map((part) => `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: part } })}\n\n`).join("");
    expect(raw).not.toContain(SECRET);
    expect(redact({ stream: { raw } }, [SECRET])).toEqual({ stream: { raw: REDACTED } });
  });

  test("a key shape split across deltas of a raw stream: the whole raw text is hidden", () => {
    const [head, tail] = [KEY_SHAPED.slice(0, 10), KEY_SHAPED.slice(10)];
    const raw = [head, tail].map((text) => `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text } })}\r\n\r\n`).join("");
    expect(redact(raw, [])).toBe(REDACTED);
  });

  test("a raw stream without a secret in its deltas keeps its text; one secret inside one delta is replaced in place", () => {
    const clean = `data: ${JSON.stringify({ delta: { type: "text_delta", text: "RU: Привет!" } })}\n\n`;
    expect(redact(clean, [SECRET])).toBe(clean);
    const whole = `data: ${JSON.stringify({ delta: { type: "text_delta", text: `key ${SECRET}` } })}\n\n`;
    expect(redact(whole, [SECRET])).toBe(whole.replace(SECRET, REDACTED));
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
