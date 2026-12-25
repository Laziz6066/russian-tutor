import { describe, expect, test } from "vitest";
import { parseArgs } from "../scripts/measure/args.js";
import * as texts from "../scripts/measure/texts.js";
import { DEPLOYED_VARIANT, VARIANTS } from "../scripts/measure/variants.js";

const ORIGIN = "https://russian-tutor.example.workers.dev";
const [AS_IS, , , NO_THINKING] = VARIANTS;
const NAMES = VARIANTS.map((variant) => variant.name);

describe("parseArgs: what to run", () => {
  test("no option: local mode, level 2, every variant in order", () => {
    expect(parseArgs([])).toEqual({ kind: "run", options: { mode: "local", level: 2, variants: [...VARIANTS], origin: null } });
    expect(VARIANTS.map((variant) => variant.name)).toEqual(["as-is", "effort-low", "effort-medium", "no-thinking"]);
  });

  test("--rehearsal runs local mode's variants without the network", () => {
    expect(parseArgs(["--rehearsal"]).options).toMatchObject({ mode: "rehearsal", variants: [...VARIANTS], origin: null });
    expect(parseArgs(["--rehearsal", "--variants", "no-thinking"]).options.variants).toEqual([NO_THINKING]);
  });

  test("--worker takes the address as its origin and runs the deployed variant only", () => {
    for (const argv of [["--worker", `${ORIGIN}/`], [`--worker=${ORIGIN}`]]) {
      expect(parseArgs(argv)).toEqual({ kind: "run", options: { mode: "worker", level: 2, variants: [DEPLOYED_VARIANT], origin: ORIGIN } });
    }
  });

  test("--level and --variants, with a space or with =", () => {
    expect(parseArgs(["--level", "5", "--variants", "no-thinking,as-is"]).options).toMatchObject({ level: 5, variants: [NO_THINKING, AS_IS] });
    expect(parseArgs(["--level=10", "--variants=as-is"]).options).toMatchObject({ level: 10, variants: [AS_IS] });
  });

  test("--help (or -h) wins over everything else", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["--level", "99", "-h"])).toEqual({ kind: "help" });
  });
});

describe("parseArgs: usage errors", () => {
  test.each([
    [["--fast"], texts.unknownOption("--fast")],
    [["--rehearsal=yes"], texts.unknownOption("--rehearsal=yes")],
    [["now"], texts.extraArgument("now")],
    [["--level"], texts.missingValue("--level")],
    [["--level", "--rehearsal"], texts.missingValue("--level")],
    [["--level="], texts.missingValue("--level")],
    [["--worker"], texts.missingValue("--worker")],
    [["--variants"], texts.missingValue("--variants")],
    [["--level", "1"], texts.badLevel("1")],
    [["--level", "11"], texts.badLevel("11")],
    [["--level", "2.5"], texts.badLevel("2.5")],
    [["--level", "two"], texts.badLevel("two")],
    [["--level", "2", "--level", "3"], texts.repeatedOption("--level")],
    [["--rehearsal", "--rehearsal"], texts.repeatedOption("--rehearsal")],
    [["--worker", ORIGIN, "--rehearsal"], texts.WORKER_AND_REHEARSAL],
    [["--worker", ORIGIN, "--variants", "as-is"], texts.VARIANTS_WITH_WORKER],
    [["--worker", "http://russian-tutor.example.workers.dev"], texts.ADDRESS_NOT_HTTPS],
    [["--worker", "https://example.com"], texts.ADDRESS_NOT_WORKERS_DEV],
    [["--worker", `${ORIGIN}/chat`], texts.ADDRESS_HAS_EXTRA],
    [["--variants", "fast"], texts.unknownVariant("fast", NAMES)],
    [["--variants", "as-is,"], texts.emptyVariantName(NAMES)],
  ])("%j", (argv, message) => {
    expect(parseArgs(argv)).toEqual({ kind: "error", message });
  });
});
