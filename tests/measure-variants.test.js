import { describe, expect, test } from "vitest";
import { DEPLOYED_VARIANT, VARIANTS, assertVariant, selectVariants } from "../scripts/measure/variants.js";

const variant = (extra = {}) => ({ name: "x", label: "проба", body: {}, headers: {}, ...extra });

describe("VARIANTS", () => {
  test("is exactly the list of the brief's addendum, in its order", () => {
    expect(VARIANTS).toEqual([
      { name: "as-is", label: "как сейчас", body: {}, headers: {} },
      { name: "effort-low", label: "effort low", body: { output_config: { effort: "low" } }, headers: {} },
      { name: "effort-medium", label: "effort medium", body: { output_config: { effort: "medium" } }, headers: {} },
      {
        name: "no-thinking",
        label: "без размышления, effort medium",
        body: { thinking: { type: "between_tools" }, output_config: { effort: "medium" } },
        headers: {},
      },
    ]);
  });

  test("every listed variant is valid and no header is patched", () => {
    expect(VARIANTS).toHaveLength(4);
    for (const listed of VARIANTS) {
      expect(() => assertVariant(listed)).not.toThrow();
      expect(Object.keys(listed.headers)).toEqual([]);
    }
  });

  test("the names are unique", () => {
    const names = VARIANTS.map((listed) => listed.name);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(names.length);
  });

  test("the list cannot be changed by a caller", () => {
    expect(Object.isFrozen(VARIANTS)).toBe(true);
    expect(Object.isFrozen(VARIANTS[1])).toBe(true);
    expect(Object.isFrozen(VARIANTS[1].body)).toBe(true);
    expect(Object.isFrozen(VARIANTS[1].body.output_config)).toBe(true);
    expect(Object.isFrozen(VARIANTS[3].body.thinking)).toBe(true);
    expect(Object.isFrozen(VARIANTS[0].headers)).toBe(true);
  });

  test("the run against a deployed Worker has its own name and changes nothing", () => {
    expect(DEPLOYED_VARIANT).toEqual({ name: "deployed", label: "развёрнутый Worker", body: {}, headers: {} });
    expect(Object.isFrozen(DEPLOYED_VARIANT)).toBe(true);
    expect(VARIANTS.map((listed) => listed.name)).not.toContain("deployed");
  });
});

describe("selectVariants", () => {
  test("without a list gives every variant in the listed order", () => {
    expect(selectVariants()).toEqual([...VARIANTS]);
    expect(selectVariants(undefined).map((chosen) => chosen.name)).toEqual(["as-is", "effort-low", "effort-medium", "no-thinking"]);
  });

  test("gives the named variants in the order they were asked for", () => {
    expect(selectVariants("no-thinking").map((chosen) => chosen.name)).toEqual(["no-thinking"]);
    expect(selectVariants("no-thinking,as-is").map((chosen) => chosen.name)).toEqual(["no-thinking", "as-is"]);
    expect(selectVariants("as-is")[0]).toBe(VARIANTS[0]);
  });

  test("allows spaces around a name and drops a repeated name", () => {
    expect(selectVariants(" as-is , no-thinking,as-is").map((chosen) => chosen.name)).toEqual(["as-is", "no-thinking"]);
  });

  test("an unknown name throws an error that names it", () => {
    expect(() => selectVariants("as-is,fast")).toThrow(/fast/);
    expect(() => selectVariants("deployed")).toThrow(/deployed/);
    expect(() => selectVariants("AS-IS")).toThrow(/AS-IS/);
  });

  test("the error says which names exist", () => {
    expect(() => selectVariants("fast")).toThrow(/as-is, effort-low, effort-medium, no-thinking/);
  });

  test.each([[""], ["  "], [","], ["as-is,,no-thinking"], ["as-is,"]])("an empty name is refused: %j", (csv) => {
    expect(() => selectVariants(csv)).toThrow(/Пустое имя варианта/);
  });

  test("a list that is not text is refused", () => {
    expect(() => selectVariants(true)).toThrow(/Пустое имя варианта/);
    expect(() => selectVariants(["as-is"])).toThrow(/Пустое имя варианта/);
  });

  test("checks the variants it gives out from the list it was given", () => {
    const list = [variant({ name: "bad", headers: { "x-api-key": "test-key-not-real" } })];
    expect(() => selectVariants("bad", list)).toThrow(/x-api-key/);
    expect(() => selectVariants(undefined, list)).toThrow(/x-api-key/);
  });
});

describe("assertVariant", () => {
  test("accepts a body patch and a patch of anthropic-version", () => {
    const patched = variant({ body: { thinking: { type: "between_tools" }, max_tokens: 900 }, headers: { "anthropic-version": "2023-06-01" } });
    expect(() => assertVariant(patched)).not.toThrow();
    expect(assertVariant(patched)).toBe(patched);
  });

  test.each([
    ["x-api-key"],
    ["X-Api-Key"],
    ["authorization"],
    ["content-type"],
    ["anthropic-beta"],
    ["Anthropic-Version"],
    ["anthropic-version "],
  ])("refuses the header %j", (header) => {
    expect(() => assertVariant(variant({ headers: { [header]: "v" } }))).toThrow(/only anthropic-version/);
  });

  test("refuses another header next to anthropic-version", () => {
    expect(() => assertVariant(variant({ headers: { "anthropic-version": "2023-06-01", "x-api-key": "v" } }))).toThrow(/x-api-key/);
  });

  test("the error names the variant and the header but not the header's value", () => {
    const error = (() => {
      try {
        assertVariant(variant({ name: "sneaky", headers: { "x-api-key": "test-key-not-real" } }));
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error.message).toContain("sneaky");
    expect(error.message).toContain("x-api-key");
    expect(error.message).not.toContain("test-key-not-real");
  });

  test("refuses a header value that is not a text", () => {
    expect(() => assertVariant(variant({ headers: { "anthropic-version": 20230601 } }))).toThrow(/anthropic-version/);
    expect(() => assertVariant(variant({ headers: { "anthropic-version": "" } }))).toThrow(/anthropic-version/);
  });

  test.each([
    ["null", null],
    ["a list", []],
    ["a text", "{}"],
    ["a number", 5],
    ["missing", undefined],
    ["a Map", new Map()],
    ["an object of a class", new (class Body {})()],
  ])("refuses a body that is not a plain object: %s", (_name, body) => {
    expect(() => assertVariant(variant({ body }))).toThrow(/body/);
  });

  test.each([
    ["null", null],
    ["a list", []],
    ["missing", undefined],
    ["a Headers object", new Headers()],
  ])("refuses headers that are not a plain object: %s", (_name, headers) => {
    expect(() => assertVariant(variant({ headers }))).toThrow(/headers/);
  });

  test("accepts a body made without a prototype", () => {
    const body = Object.assign(Object.create(null), { thinking: { type: "between_tools" } });
    expect(() => assertVariant(variant({ body }))).not.toThrow();
  });

  test.each([
    ["no name", { name: "" }],
    ["a name that is not text", { name: 5 }],
    ["no label", { label: undefined }],
  ])("refuses a variant with %s", (_name, extra) => {
    expect(() => assertVariant(variant(extra))).toThrow(/name|label/);
  });

  test.each([[null], [undefined], ["as-is"], [[]]])("refuses %j in place of a variant", (value) => {
    expect(() => assertVariant(value)).toThrow(/variant/);
  });
});
