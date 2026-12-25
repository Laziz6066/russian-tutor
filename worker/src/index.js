// Cloudflare Worker: the only server of the game. It proxies the Anthropic
// Messages API (streaming) for the in-game tutor, so the API key never
// reaches the browser. Secrets come only from `env` (ANTHROPIC_API_KEY,
// ACCESS_CODE) and are never logged or put into a response.
//
// Logs: a refused upstream call logs one line with its status, Anthropic's
// error type, the request id, the colo and the redacted error message
// (upstream-log.js); a thrown fetch logs only the error's name. The other
// lines are fixed texts (a missing secret, a broken quota counter). Nothing is
// logged on success, and what the learner writes is never logged.
//
//   POST /chat    {code, mode, levelId, knownWords, messages} -> SSE stream
//   OPTIONS /chat CORS preflight
//   GET /health   {ok: true}
//
// Errors are JSON {error}: 403 origin, 401 code, 400 bad_request, 429 limit,
// 502 upstream. Order of checks: origin, JSON, access code, body shape, key,
// daily quota (QuotaCounter Durable Object), upstream. A request that fails an
// earlier check never costs quota.

import { tashkentDay } from "./limits.js";
import { buildSystemPrompt, SUMMARY_NOTICE } from "./prompt.js";
import { logFetchFailure, logUpstreamError } from "./upstream-log.js";

// The counter class has to be exported from the main module for Cloudflare to find it.
export { QuotaCounter } from "./quota.js";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MODEL = "claude-sonnet-5-5";
const MAX_TOKENS = 600;

const DEFAULT_DAILY_LIMIT = 150;
const MAX_BODY_SIZE = 64 * 1024;
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 800;
const MAX_KNOWN_WORDS = 150;
const MAX_WORD_CHARS = 40;
const MIN_LEVEL = 1;
const MAX_LEVEL = 10;
const MIN_SCENE_LEVEL = 2; // level 1 is the alphabet: it has no scene

const MODES = ["scene", "ask"];
// Known words are Russian items from the game (letters, spaces, . , ! ? … - —).
// Anything else is refused, so the list cannot carry instructions into the prompt.
const KNOWN_WORD_PATTERN = /^[А-Яа-яЁё .,!?…\-—]+$/;
const SCENE_REPLIES = 8; // her reply number at which a scene ends with a summary
const QUOTA_OBJECT_NAME = "daily"; // one counter for the whole service

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

const corsHeaders = (origin) => ({ "access-control-allow-origin": origin, vary: "Origin" });

/**
 * The origin (scheme://host[:port], lower case, no path or trailing slash) of a
 * URL string, or null when it does not parse or has no usable origin ("null":
 * file:, data:, the string "null" itself).
 */
function originOf(text) {
  try {
    const { origin } = new URL(text);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The request's Origin value if it is one of the origins in the ALLOWED_ORIGINS
 * list, else null. Both sides are reduced to their origin first, so case, a
 * trailing slash, a path or spaces in the owner's entry do not matter; an entry
 * that is not a URL is ignored.
 */
function allowedOrigin(request, env) {
  const origin = request.headers.get("origin");
  const wanted = origin ? originOf(origin) : null;
  if (!wanted) return null;
  const allowed = String(env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((entry) => originOf(entry.trim()))
    .filter(Boolean);
  return allowed.includes(wanted) ? origin : null;
}

function dailyLimit(env) {
  const raw = String(env.DAILY_LIMIT ?? "").trim();
  return /^\d+$/.test(raw) ? Number(raw) : DEFAULT_DAILY_LIMIT;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/**
 * Compares the access code in constant time: both codes are hashed to 32
 * bytes first, so neither the content nor the length of the real code leaks
 * through timing. Fails closed when ACCESS_CODE is not configured.
 */
async function codeMatches(given, expected) {
  if (typeof expected !== "string" || expected === "") {
    console.error("ACCESS_CODE is not set");
    return false;
  }
  const [a, b] = await Promise.all([sha256(typeof given === "string" ? given : ""), sha256(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

/**
 * The request body as text, or null if it is longer than MAX_BODY_SIZE bytes.
 * The stream is counted in bytes while it is read and cancelled as soon as the
 * limit is passed, so a chunked body without content-length cannot be buffered
 * whole.
 */
async function readBodyText(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_SIZE) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_SIZE) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** The parsed JSON object of the request, or null when it is too big, not JSON or not an object. */
async function readJsonBody(request) {
  const text = await readBodyText(request);
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownWords(value) {
  return (
    Array.isArray(value) &&
    value.length <= MAX_KNOWN_WORDS &&
    value.every(
      (word) => typeof word === "string" && word.length >= 1 && word.length <= MAX_WORD_CHARS && KNOWN_WORD_PATTERN.test(word),
    )
  );
}

/** Cuts text to `max` UTF-16 units, never leaving half of an emoji at the end. */
function truncate(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * Messages must alternate user, assistant, user, ... and end on a user turn
 * (so there are at most 19). Her own messages are capped at 800 characters
 * (400 above that). A tutor reply may be longer (600 tokens), and once it is in
 * the history it must not block the chat: it is cut to 800 characters instead.
 * Returns a clean copy with only role and content, or null.
 */
function cleanMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) return null;
  const clean = [];
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    const role = i % 2 === 0 ? "user" : "assistant";
    if (!isPlainObject(message) || message.role !== role) return null;
    const { content } = message;
    if (typeof content !== "string" || content.trim() === "") return null;
    if (role === "user" && content.length > MAX_MESSAGE_CHARS) return null;
    clean.push({ role, content: role === "user" ? content : truncate(content, MAX_MESSAGE_CHARS) });
  }
  return clean[clean.length - 1].role === "user" ? clean : null;
}

/** Checks the shape of a chat request. Returns the cleaned fields or null. */
function validateChat(body) {
  const { mode, levelId, knownWords } = body;
  if (!MODES.includes(mode)) return null;
  if (!Number.isInteger(levelId) || levelId < MIN_LEVEL || levelId > MAX_LEVEL) return null;
  if (mode === "scene" && levelId < MIN_SCENE_LEVEL) return null;
  if (!isKnownWords(knownWords)) return null;
  const messages = cleanMessages(body.messages);
  if (!messages) return null;
  return { mode, levelId, knownWords: [...knownWords], messages };
}

/** Her real replies: the user messages, not counting a leading START opener. */
function learnerReplyCount(messages) {
  const users = messages.filter((message) => message.role === "user").length;
  return messages[0].content === "START" ? users - 1 : users;
}

/**
 * The system blocks: the cached prompt, and on her 8th reply of a scene a
 * second block without cache_control that asks for the summary.
 */
function buildSystem({ mode, levelId, knownWords, messages }) {
  const system = [
    { type: "text", text: buildSystemPrompt({ mode, levelId, knownWords }), cache_control: { type: "ephemeral" } },
  ];
  if (mode === "scene" && learnerReplyCount(messages) === SCENE_REPLIES) {
    system.push({ type: "text", text: SUMMARY_NOTICE });
  }
  return system;
}

/**
 * Asks Anthropic for a streamed answer. Returns the upstream Response, or null
 * on any failure. A failure logs one line (upstream-log.js: a refused call says
 * why, a thrown fetch gives only the error's name). Nothing is logged on success.
 */
async function callAnthropic(env, chat, colo) {
  let upstream;
  try {
    upstream = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        stream: true,
        system: buildSystem(chat),
        messages: chat.messages,
      }),
    });
  } catch (error) {
    logFetchFailure(error);
    return null;
  }
  if (!upstream.ok) {
    await logUpstreamError(upstream, env, colo);
    return null;
  }
  return upstream;
}

/**
 * Takes one message from today's quota in the QuotaCounter Durable Object.
 * Returns "ok", "limit" (today's quota is used up) or "error" (the counter is
 * unusable: fail closed, no free messages). Nothing but a fixed line is logged.
 */
async function takeDailyQuota(env) {
  try {
    const counter = env.QUOTA.get(env.QUOTA.idFromName(QUOTA_OBJECT_NAME));
    const answer = await counter.fetch("https://quota.internal/take", {
      method: "POST",
      body: JSON.stringify({ day: tashkentDay(new Date()), limit: dailyLimit(env) }),
    });
    if (!answer.ok) throw new Error("quota counter answered with an error status");
    const { allowed } = await answer.json();
    if (typeof allowed !== "boolean") throw new Error("quota counter answered with an unexpected body");
    return allowed ? "ok" : "limit";
  } catch {
    console.error("quota counter failed");
    return "error";
  }
}

async function handleChat(request, env) {
  const origin = allowedOrigin(request, env);
  if (!origin) return jsonResponse(403, { error: "origin" });
  const cors = corsHeaders(origin);
  const fail = (status, error) => jsonResponse(status, { error }, cors);

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad_request");
  if (!(await codeMatches(body.code, env.ACCESS_CODE))) return fail(401, "code");
  const chat = validateChat(body);
  if (!chat) return fail(400, "bad_request");

  if (typeof env.ANTHROPIC_API_KEY !== "string" || env.ANTHROPIC_API_KEY === "") {
    console.error("ANTHROPIC_API_KEY is not set");
    return fail(502, "upstream");
  }
  const quota = await takeDailyQuota(env);
  if (quota === "error") return fail(502, "upstream");
  if (quota === "limit") return fail(429, "limit");

  const upstream = await callAnthropic(env, chat, request.cf?.colo);
  if (!upstream) return fail(502, "upstream");
  return new Response(upstream.body, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-store", ...cors },
  });
}

function handlePreflight(request, env) {
  const origin = allowedOrigin(request, env);
  if (!origin) return jsonResponse(403, { error: "origin" });
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(origin),
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}

const methodNotAllowed = (allow) => jsonResponse(405, { error: "method_not_allowed" }, { allow });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") {
      return request.method === "GET" ? jsonResponse(200, { ok: true }) : methodNotAllowed("GET");
    }
    if (pathname === "/chat") {
      if (request.method === "OPTIONS") return handlePreflight(request, env);
      if (request.method === "POST") return handleChat(request, env);
      return methodNotAllowed("POST, OPTIONS");
    }
    return jsonResponse(404, { error: "not_found" });
  },
};
