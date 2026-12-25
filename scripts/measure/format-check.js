// Does a reply keep the format the app parses? The labels are read by the
// app's own parser (site/js/tutor-client.js), so a reply that passes here is
// one the tutor screen shows as intended.
//
//   formatProblems({ kind, text }) -> string[]   problem codes, [] when clean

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
  // no_uz is what the app shows: its parser finds no UZ text. That is also the
  // case when the RU: line is empty or the labels are bold: the app then shows
  // the whole reply as RU (preamble or markdown names the bold labels).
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
 * (the first non-empty line does not start with `RU:`), `no_uz` (the app's
 * parser finds no `UZ:` text, as the learner would see it), `no_fix` (no line
 * starts with `FIX:`), `no_summary` (the last scene turn has no `SUMMARY:`
 * text), `extra_summary` (another scene turn has one), `markdown`. Ask turns:
 * `empty`, `markdown`.
 *
 * @param {{kind: TurnKind, text: string|null|undefined}} reply
 * @returns {FormatCode[]} in the order of FORMAT_CODES
 * @throws {Error} when `kind` is not a TurnKind
 */
export function formatProblems({ kind, text }) {
  const isScene = SCENE_KINDS.has(kind);
  if (!isScene && kind !== ASK_KIND) throw new Error(`formatProblems: unknown kind ${JSON.stringify(kind)}`);
  const reply = typeof text === "string" ? text : "";
  if (reply.trim() === "") return ["empty"];
  return [...(isScene ? sceneProblems(reply, kind === LAST_SCENE_KIND) : []), ...(hasMarkdown(reply) ? ["markdown"] : [])];
}
