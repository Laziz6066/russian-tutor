// What a run leaves behind: the console block of a variant (head line, table,
// totals) and the report file. Nothing here prints; the caller writes the
// lines to its output.
//
// Every text that is printed or written has to pass redact() first. The lines
// of renderVariant are NOT redacted here (they can hold an error message of
// the upstream): the caller redacts them with the secrets of the run.
// writeReport redacts what it writes itself.

import * as nodeFs from "node:fs";
import { basename, resolve } from "node:path";
import { TABLE_TITLES, UNKNOWN, YES, NO, formatCell, noReplyLine, seconds, totalsLine, turnName, variantHead } from "./texts.js";

/**
 * @typedef {{requests: number, failed: number, cut: number, thinking: number, cached: number}} Totals
 * @typedef {object} Attempt one attempt as the brief records it; read here:
 *   `index`, `kind`, `attempt`, `http.status`, `upstream.status`, `upstream.error`, `timing.firstTextMs`,
 *   `timing.totalMs`, `stream.blocks`, `stream.stopReason`, `stream.usage`, `client.ok`, `client.errorCode`, `format`
 */

// ---- redaction --------------------------------------------------------------------

/** What stands in place of a secret. */
export const REDACTED = "[скрыто]";

/** Anything shaped like an Anthropic key: the prefix and the key characters after it. */
const KEY_SHAPE = "sk-ant-[A-Za-z0-9_-]+";

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A text as it stands inside JSON text (quotes and backslashes escaped). */
const jsonForm = (text) => JSON.stringify(text).slice(1, -1);

/** One pattern for every secret (the longest first, also in its JSON form) and for the key shape. */
function secretPattern(secrets) {
  const texts = (Array.isArray(secrets) ? secrets : []).filter((secret) => typeof secret === "string" && secret !== "");
  const forms = [...new Set(texts.flatMap((secret) => [secret, jsonForm(secret)]))].sort((a, b) => b.length - a.length);
  return new RegExp([...forms.map(escapeRegExp), KEY_SHAPE].join("|"), "g");
}

function redactWith(value, pattern) {
  if (typeof value === "string") return value.replace(pattern, REDACTED);
  if (Array.isArray(value)) return value.map((item) => redactWith(item, pattern));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(pattern, REDACTED), redactWith(item, pattern)]));
}

/**
 * A copy of `value` without secrets: in every text, anywhere inside objects
 * and lists (field names too), each occurrence of each secret, however short,
 * and anything shaped like an Anthropic key becomes REDACTED. The value given
 * is not changed. Empty and non-text entries of `secrets` are ignored.
 * @template T
 * @param {T} value a text, or JSON-like data
 * @param {(string|null|undefined)[]} [secrets] the secrets of this run
 * @returns {T}
 */
export function redact(value, secrets = []) {
  return redactWith(value, secretPattern(secrets));
}

// ---- totals -----------------------------------------------------------------------

const CUT_REASON = "max_tokens";
const THINKING_BLOCKS = new Set(["thinking", "redacted_thinking"]);

const hasThinking = (attempt) => (attempt.stream?.blocks ?? []).some((block) => THINKING_BLOCKS.has(block.type));
const count = (attempts, test) => attempts.filter(test).length;

/**
 * The totals of one variant.
 * @param {Attempt[]} attempts
 * @returns {Totals} `requests`: all attempts; `failed`: without a reply (`client.ok` is not true);
 *   `cut`: stop reason "max_tokens"; `thinking`: at least one thinking block; `cached`: cache_read_input_tokens above 0
 */
export function totalsOf(attempts) {
  return {
    requests: attempts.length,
    failed: count(attempts, (attempt) => attempt.client?.ok !== true),
    cut: count(attempts, (attempt) => attempt.stream?.stopReason === CUT_REASON),
    thinking: count(attempts, hasThinking),
    cached: count(attempts, (attempt) => attempt.stream?.usage?.cache_read_input_tokens > 0),
  };
}

// ---- the table --------------------------------------------------------------------

const COLUMN_GAP = "  ";
/** The least width of each column and the side its cells are padded on (the layout of the brief). */
const COLUMNS = Object.freeze([
  { width: 2, pad: "start" },
  { width: 22, pad: "end" },
  { width: 4, pad: "start" },
  { width: 9, pad: "start" },
  { width: 6, pad: "start" },
  { width: 5, pad: "start" },
  { width: 10, pad: "start" },
  { width: 5, pad: "start" },
  { width: 8, pad: "end" },
  { width: 11, pad: "end" },
  { width: 0, pad: "end" },
]);

const numberCell = (value) => (typeof value === "number" ? String(value) : UNKNOWN);

function cacheCell(usage) {
  const written = usage?.cache_creation_input_tokens;
  const read = usage?.cache_read_input_tokens;
  return written === undefined && read === undefined ? UNKNOWN : `${numberCell(written)}/${numberCell(read)}`;
}

/** The cells of one attempt, in the order of TABLE_TITLES. */
function rowCells(attempt) {
  const { stream, timing } = attempt;
  return [
    numberCell(attempt.index),
    turnName(attempt),
    numberCell(attempt.http?.status),
    seconds(timing?.firstTextMs),
    seconds(timing?.totalMs),
    numberCell(stream?.usage?.input_tokens),
    cacheCell(stream?.usage),
    numberCell(stream?.usage?.output_tokens),
    stream ? (hasThinking(attempt) ? YES : NO) : UNKNOWN,
    stream?.stopReason ?? UNKNOWN,
    formatCell(attempt.format),
  ];
}

/** Lines of the table: every column as wide as its widest cell, and no narrower than in the brief. */
function alignRows(rows) {
  const widths = COLUMNS.map((column, at) => Math.max(column.width, ...rows.map((cells) => cells[at].length)));
  const pad = (cell, at) => (COLUMNS[at].pad === "start" ? cell.padStart(widths[at]) : cell.padEnd(widths[at]));
  return rows.map((cells) => cells.map(pad).join(COLUMN_GAP).trimEnd());
}

const isSuccess = (status) => status >= 200 && status < 300;

/** The line under the row of an attempt without a reply; what Anthropic answered only when it refused. */
function failureLine(attempt) {
  const { upstream } = attempt;
  const refused = upstream && (upstream.error || !isSuccess(upstream.status));
  return noReplyLine({
    code: attempt.client?.errorCode ?? null,
    status: attempt.http?.status ?? null,
    upstream: refused ? { status: upstream.status, type: upstream.error?.type, message: upstream.error?.message } : null,
  });
}

/**
 * The console block of one variant: the head line, the table header, one row
 * per attempt (an attempt without a reply has a "нет ответа" line under its
 * row) and the totals line. Not redacted: pass the lines through redact().
 * @param {{variant: {name: string, label: string, body: object, headers: object}, attempts: Attempt[], totals?: Totals}} run
 *   `totals` default: totalsOf(attempts)
 * @returns {string[]} the lines, without line ends
 */
export function renderVariant({ variant, attempts, totals = totalsOf(attempts) }) {
  const [header, ...rows] = alignRows([[...TABLE_TITLES], ...attempts.map(rowCells)]);
  const body = attempts.flatMap((attempt, at) => (attempt.client?.ok === true ? [rows[at]] : [rows[at], failureLine(attempt)]));
  return [variantHead(variant), header, ...body, totalsLine(totals)];
}

// ---- the report file --------------------------------------------------------------

const REPORT_MODES = Object.freeze(["local", "worker", "rehearsal"]);
const JSON_INDENT = 2;
const two = (number) => String(number).padStart(2, "0");

/**
 * The name of the report file: tutor-<YYYYMMDD>-<HHMMSS>-<mode>.json, in local time.
 * @param {Date} date the start of the run, from the injected clock
 * @param {"local"|"worker"|"rehearsal"} mode
 * @returns {string}
 * @throws {Error} for an unknown mode or a value that is not a valid Date
 */
export function reportFileName(date, mode) {
  if (!REPORT_MODES.includes(mode)) throw new Error(`reportFileName: unknown mode ${JSON.stringify(mode)}`);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error("reportFileName: a valid Date is needed");
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `tutor-${day}-${time}-${mode}.json`;
}

/**
 * Writes the report: creates the folder, then the file (JSON, two spaces, a
 * line end). What is written is redact(data, secrets), so the file holds no
 * secret of the run and nothing shaped like a key even when the caller forgot.
 * @param {{
 *   dir: string, name: string, data: unknown,
 *   fs?: {mkdirSync: (path: string, options: {recursive: boolean}) => unknown, writeFileSync: (path: string, text: string, encoding: string) => unknown},
 *   secrets?: (string|null|undefined)[]
 * }} report `dir` may be relative to the current folder; `name` is a bare file name (reportFileName); `fs` default node:fs
 * @returns {string} the absolute path of the file
 * @throws {Error} when `name` is not a bare file name, or when the folder or the file cannot be written
 */
export function writeReport({ dir, name, data, fs = nodeFs, secrets = [] }) {
  if (typeof name !== "string" || name === "" || basename(name) !== name) {
    throw new Error("writeReport: a bare file name is needed");
  }
  const folder = resolve(dir);
  const path = resolve(folder, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path, `${JSON.stringify(redact(data, secrets), null, JSON_INDENT)}\n`, "utf8");
  return path;
}
