// Small helpers for requests and answers. Pure: nothing is sent here.
//
//   withHeaders(init, extra)                          -> a copy of a fetch init with more headers
//   pickHeaders(headers, names, prefixes)             -> only the answer headers the report may keep
//   isWorkerContentType(contentType)                  -> JSON or SSE, what the Worker answers with
//   isCloudflareBlock({ status, contentType, text })  -> Cloudflare's error 1010 in the Worker's place

/**
 * A copy of a fetch init with `extra` headers added; the init given is not
 * changed. Header names come out in lower case, and `extra` wins.
 * @param {RequestInit|undefined} init
 * @param {Record<string, string>} extra
 * @returns {RequestInit & {headers: Record<string, string>}}
 */
export function withHeaders(init, extra) {
  const headers = Object.fromEntries(new Headers(init?.headers ?? {}));
  return { ...(init ?? {}), headers: { ...headers, ...extra } };
}

/**
 * The headers of an answer that the report keeps: each of `names` (null when
 * absent) and every header whose name starts with one of `prefixes`. Nothing
 * else gets through.
 * @param {Headers|undefined|null} headers
 * @param {string[]} names
 * @param {string[]} [prefixes]
 * @returns {Record<string, string|null>}
 */
export function pickHeaders(headers, names, prefixes = []) {
  const named = names.map((name) => [name, headers?.get?.(name) ?? null]);
  const prefixed = headers ? [...headers].filter(([name]) => prefixes.some((prefix) => name.startsWith(prefix))) : [];
  return Object.fromEntries([...named, ...prefixed]);
}

/** The two kinds of answer the Worker gives. */
const WORKER_CONTENT_TYPES = ["application/json", "text/event-stream"];
const BLOCK_CODE = "1010";
const BLOCK_STATUS = 403;
const HTML = "text/html";

const typeOf = (contentType) => String(contentType ?? "").trim().toLowerCase();

/**
 * @param {string|null|undefined} contentType
 * @returns {boolean} the answer is JSON or server-sent events
 */
export const isWorkerContentType = (contentType) => WORKER_CONTENT_TYPES.some((type) => typeOf(contentType).startsWith(type));

function parsesAsJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Did Cloudflare answer instead of the Worker (its browser check, error 1010)?
 * Yes when the answer is neither JSON nor SSE and its body names 1010, or it
 * is a 403 HTML page (the brief's addendum).
 * @param {{status: number, contentType: string|null|undefined, text: string}} answer `text`: the body
 * @returns {boolean}
 */
export function isCloudflareBlock({ status, contentType, text }) {
  if (isWorkerContentType(contentType) || parsesAsJson(text)) return false;
  return String(text).includes(BLOCK_CODE) || (status === BLOCK_STATUS && typeOf(contentType).startsWith(HTML));
}
