// Does a reply keep the format the app parses? The labels are read by the
// app's own parser (site/js/tutor-client.js), so a reply that passes here is
// one the tutor screen shows as intended.
//
//   formatProblems({ kind, text, expectSummary }) -> string[]   problem codes, [] when clean

import { parseTutorReply } from "../../site/js/tutor-client.js";

/** @typedef {"scene-open"|"scene-reply"|"scene-last"|"ask"} TurnKind */
/** @typedef {"empty"|"preamble"|"no_uz"|"no_fix"|"no_summary"|"extra_summary"|"markdown"} FormatCode */

/** Every problem code, in the order formatProblems lists them. */
export const FORMAT_CODES = Object.freeze(["empty", "preamble", "no_uz", "no_fix", "no_summary", "extra_summary", "markdown"]);

const SCENE_KINDS = new Set(["scene-open", "scene-reply", "scene-last"]);
const LAST_SCENE_KIND = "scene-last";
const ASK_KIND = "ask";

// The same reading of a label as the app's parser: any case, spaces around.
const STARTS_WITH_RU = /^\s*RU\s*:/i;
const FIX_LINE = /^\s*FIX\s*:/i;
const BOLD = "**";
const CODE_FENCE = "```";
const HEADING = "#";

const linesOf = (text) => text.split(/\r?\n/);

/** `**`, a line that starts with `#`, or a code fence. */
const hasMarkdown = (text) => text.includes(BOLD) || text.includes(CODE_FENCE) || linesOf(text).some((line) => line.startsWith(HEADING));

/** The problems of the three-line format of a scene reply. */
function sceneProblems(text, expectSummary) {
  const lines = linesOf(text);
  const firstLine = lines.find((line) => line.trim() !== "") ?? "";
  const parsed = parseTutorReply(text);
  const hasSummary = parsed.summary !== "";
  return [
    ...(STARTS_WITH_RU.test(firstLine) ? [] : ["preamble"]),
    ...(parsed.uz === "" ? ["no_uz"] : []),
    ...(lines.some((line) => FIX_LINE.test(line)) ? [] : ["no_fix"]),
    ...(expectSummary && !hasSummary ? ["no_summary"] : []),
    ...(!expectSummary && hasSummary ? ["extra_summary"] : []),
  ];
}

/**
 * The format problems of one reply.
 *
 * Scene turns: `empty` (no text; nothing else is reported then), `preamble`
 * (the first non-empty line does not start with `RU:`), `no_uz` (no `UZ:`
 * text), `no_fix` (no line starts with `FIX:`), `no_summary` (a summary was
 * expected and there is no `SUMMARY:` text), `extra_summary` (a summary was
 * not expected and there is one), `markdown`. Ask turns: `empty`, `markdown`.
 *
 * @param {{kind: TurnKind, text: string|null|undefined, expectSummary?: boolean}} reply
 *   `expectSummary` (scene turns only): default true for "scene-last", false otherwise
 * @returns {FormatCode[]} in the order of FORMAT_CODES
 * @throws {Error} when `kind` is not a TurnKind
 */
export function formatProblems({ kind, text, expectSummary = kind === LAST_SCENE_KIND }) {
  const isScene = SCENE_KINDS.has(kind);
  if (!isScene && kind !== ASK_KIND) throw new Error(`formatProblems: unknown kind ${JSON.stringify(kind)}`);
  const reply = typeof text === "string" ? text : "";
  if (reply.trim() === "") return ["empty"];
  return [...(isScene ? sceneProblems(reply, expectSummary) : []), ...(hasMarkdown(reply) ? ["markdown"] : [])];
}
