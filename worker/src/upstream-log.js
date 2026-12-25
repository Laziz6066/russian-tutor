// The log lines of a failed Anthropic call, for `npx wrangler tail` and Workers
// Logs. They say why Anthropic refused (spend limit, credit, location, overload,
// bad request ...), never what the learner wrote and never a secret:
//
//   upstream status 529 overloaded_error request-id=req_123 colo=FRA: Overloaded
//   upstream status 502 - request-id=- colo=FRA (no JSON error body)
//   upstream fetch failed: TypeError
//
// The error type, the request id, the colo and the error name are logged only
// when they are plain tokens and not a secret or anything key-shaped, else "-". The message is redacted, put on one line
// and cut to 200 characters.

const MAX_ERROR_BODY = 4096; // bytes of an upstream error body that are read
const ERROR_BODY_WAIT_MS = 1000; // an error body that stalls longer is cancelled
const MAX_LOGGED_MESSAGE = 200; // characters (code points) of the message
const LOG_TOKEN_PATTERN = /^[A-Za-z0-9_.-]{1,80}$/;
const ANTHROPIC_KEY_PATTERN = /sk-ant-[A-Za-z0-9_-]+/g;
const LINE_BREAK_PATTERN = /\r\n|[\r\n\u2028\u2029]/g;
const REDACTED = "[redacted]";

/** True for a secret of this Worker or anything shaped like an Anthropic key: such a value is never a log token. */
const isSecretLike = (value, env) =>
  value === env.ANTHROPIC_API_KEY || value === env.ACCESS_CODE || /^sk-ant-/.test(value);

const logToken = (value, env = {}) =>
  typeof value === "string" && LOG_TOKEN_PATTERN.test(value) && !isSecretLike(value, env) ? value : "-";

function decodeBytes(chunks, size) {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes.subarray(0, MAX_ERROR_BODY));
}

/**
 * At most MAX_ERROR_BODY bytes of an upstream error body as text, "" when it
 * breaks. Whatever is left unread (more bytes, or a stream that stalls past
 * ERROR_BODY_WAIT_MS) is cancelled, so no upstream body is left open.
 */
async function readErrorBody(body) {
  if (!body) return "";
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  let timer;
  const stalled = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ stalled: true }), ERROR_BODY_WAIT_MS);
  });
  try {
    while (size < MAX_ERROR_BODY) {
      const step = await Promise.race([reader.read(), stalled]);
      if (step.done) return decodeBytes(chunks, size);
      if (step.stalled) break;
      chunks.push(step.value);
      size += step.value.byteLength;
    }
    reader.cancel().catch(() => {});
    return decodeBytes(chunks, size);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/** The {type, message} of Anthropic's {"error": {...}} body, or null when the text is not such JSON. */
function parseErrorBody(text) {
  try {
    const { error } = JSON.parse(text) ?? {};
    const isObject = typeof error === "object" && error !== null && !Array.isArray(error);
    return isObject ? { type: error.type, message: error.message } : null;
  } catch {
    return null;
  }
}

/**
 * The upstream message made safe for a log line: the key, the access code and
 * anything that looks like an Anthropic key become [redacted] (before the cut,
 * so a key cannot be half logged), line breaks become spaces, 200 characters.
 */
function logMessage(message, env) {
  if (typeof message !== "string") return "-";
  let text = message;
  for (const secret of [env.ANTHROPIC_API_KEY, env.ACCESS_CODE]) {
    if (typeof secret === "string" && secret !== "") text = text.split(secret).join(REDACTED);
  }
  text = text.replace(ANTHROPIC_KEY_PATTERN, REDACTED).replace(LINE_BREAK_PATTERN, " ");
  return Array.from(text).slice(0, MAX_LOGGED_MESSAGE).join("");
}

/**
 * Logs one line saying why Anthropic refused a call: status, error type,
 * request id, colo of the incoming request and the message. Reads the body
 * (at most 4096 bytes) and leaves none of it open.
 */
export async function logUpstreamError(upstream, env, colo) {
  const error = parseErrorBody(await readErrorBody(upstream.body));
  const head = [
    `upstream status ${upstream.status}`,
    logToken(error?.type, env),
    `request-id=${logToken(upstream.headers.get("request-id"), env)}`,
    `colo=${logToken(colo, env)}`,
  ].join(" ");
  console.error(error ? `${head}: ${logMessage(error.message, env)}` : `${head} (no JSON error body)`);
}

/** Logs a thrown upstream fetch by the error's name only: its message may carry anything. */
export function logFetchFailure(error) {
  console.error(`upstream fetch failed: ${logToken(error?.name)}`);
}
