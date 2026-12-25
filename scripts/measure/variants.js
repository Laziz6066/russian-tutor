// The variants of the upstream request that local mode can compare. Data only.
//
// `body` is merged into the JSON body the Worker sends to Anthropic (top-level
// keys, so a patch replaces a whole top-level value). `headers` may hold
// nothing but "anthropic-version": the header that carries the key must be
// impossible to touch from here, so any other header name is refused when a
// variant is checked.

import { emptyVariantName, unknownVariant } from "./texts.js";

/**
 * @typedef {{name: string, label: string, body: Record<string, unknown>, headers: Record<string, string>}} Variant
 *   `name` for --variants and the report, `label` (Russian) for the console
 */

const ALLOWED_HEADER = "anthropic-version";

function deepFreeze(value) {
  if (typeof value === "object" && value !== null) Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

/**
 * @type {readonly Variant[]} The variants of local mode, in the order they run (the brief's addendum):
 * the request as the Worker sends it today, effort low and medium (`output_config.effort`; the API's
 * default is high), and thinking turned off at effort medium.
 */
export const VARIANTS = deepFreeze([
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

/** @type {Variant} The one run of worker mode: the deployed Worker answers, nothing is patched. */
export const DEPLOYED_VARIANT = deepFreeze({ name: "deployed", label: "развёрнутый Worker", body: {}, headers: {} });

function isPlainObject(value) {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const isFilledText = (value) => typeof value === "string" && value !== "";

/**
 * Checks one variant before it is used. The error names the variant and the
 * offending header, never a header's value.
 * @param {Variant} variant
 * @returns {Variant} the same variant
 * @throws {Error} when it is not an object with a `name` and a `label`, when `body` or `headers` is not a
 *   plain object, or when `headers` has a key other than "anthropic-version" or a value that is not a text
 */
export function assertVariant(variant) {
  if (!isPlainObject(variant)) throw new Error("a variant must be a plain object");
  const { name, label, body, headers } = variant;
  if (!isFilledText(name)) throw new Error("a variant needs a name");
  const prefix = `variant "${name}"`;
  if (!isFilledText(label)) throw new Error(`${prefix}: a label is needed`);
  if (!isPlainObject(body)) throw new Error(`${prefix}: body must be a plain object`);
  if (!isPlainObject(headers)) throw new Error(`${prefix}: headers must be a plain object`);
  const refused = Object.keys(headers).filter((header) => header !== ALLOWED_HEADER);
  if (refused.length > 0) {
    throw new Error(`${prefix}: headers may hold only ${ALLOWED_HEADER}, not ${refused.map((header) => JSON.stringify(header)).join(", ")}`);
  }
  if (ALLOWED_HEADER in headers && !isFilledText(headers[ALLOWED_HEADER])) {
    throw new Error(`${prefix}: ${ALLOWED_HEADER} must be a text`);
  }
  return variant;
}

/**
 * The variants to run, each one checked with assertVariant.
 * @param {string} [csv] the value of --variants, e.g. "effort-low,as-is"; undefined means every variant
 * @param {readonly Variant[]} [list] the known variants (default VARIANTS)
 * @returns {Variant[]} all of `list` in its order, or the named ones in the order asked (a repeated name once)
 * @throws {Error} with a Russian message for the console: an unknown name (the message names it and
 *   lists the known names), an empty name, or a `csv` that is not a text
 */
export function selectVariants(csv, list = VARIANTS) {
  const known = list.map((variant) => variant.name);
  if (csv === undefined) return list.map(assertVariant);
  if (typeof csv !== "string") throw new Error(emptyVariantName(known));
  const names = csv.split(",").map((name) => name.trim());
  if (names.includes("")) throw new Error(emptyVariantName(known));
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined) throw new Error(unknownVariant(unknown, known));
  return [...new Set(names)].map((name) => assertVariant(list.find((variant) => variant.name === name)));
}
