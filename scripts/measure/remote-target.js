// Worker mode: the deployed Worker at an address the owner gives
// (--worker https://<name>.<subdomain>.workers.dev). The access code he types
// goes into the body of the chat requests to that address and nowhere else.
//
//   checkWorkerAddress(text)                                   -> {origin, problem}
//   siteOriginOf(wranglerToml)                                 -> the site origin
//   runProbes({ origin, siteOrigin, fetchFn, wrongCode })      -> four checks that cost no quota
//   createRemoteTarget({ origin, siteOrigin, accessCode, fetchFn }) -> Target
//
// A browser sets the Origin header itself; Node's fetch sends the one the
// caller gives, so every request here carries the site's origin (the first
// entry of ALLOWED_ORIGINS in worker/wrangler.toml), except the probe that
// checks that a foreign origin is refused.

import { withHeaders } from "./http.js";
import { ADDRESS_HAS_CREDENTIALS, ADDRESS_HAS_EXTRA, ADDRESS_NOT_HTTPS, ADDRESS_NOT_URL, ADDRESS_NOT_WORKERS_DEV } from "./texts.js";

/** @typedef {import("./local-target.js").Target} Target */
/** @typedef {{name: "health"|"preflight-site"|"preflight-foreign"|"wrong-code", ok: boolean, status: number|null}} Probe */

const WORKERS_DEV = ".workers.dev";
/** An origin no Worker of the tutor allows. */
export const FOREIGN_ORIGIN = "https://measure.invalid";
const PROBE_TIME_LIMIT_MS = 30_000;
const CHAT_PATH = "/chat";

const refused = (problem) => ({ origin: null, problem });

/**
 * Is this a bare https address of a workers.dev Worker? A trailing slash is
 * allowed; a path, a query, a hash, a port or credentials are not.
 * @param {unknown} text the value of --worker
 * @returns {{origin: string, problem: null}|{origin: null, problem: string}} `problem` is a Russian line for the console
 */
export function checkWorkerAddress(text) {
  if (typeof text !== "string" || !URL.canParse(text.trim())) return refused(ADDRESS_NOT_URL);
  const raw = text.trim();
  const url = new URL(raw);
  if (url.protocol !== "https:") return refused(ADDRESS_NOT_HTTPS);
  if (url.username !== "" || url.password !== "" || raw.includes("@")) return refused(ADDRESS_HAS_CREDENTIALS);
  const host = url.hostname;
  if (!host.endsWith(WORKERS_DEV) || host.length === WORKERS_DEV.length) return refused(ADDRESS_NOT_WORKERS_DEV);
  if (url.pathname !== "/" || url.port !== "" || /[?#]/.test(raw)) return refused(ADDRESS_HAS_EXTRA);
  return { origin: url.origin, problem: null };
}

/**
 * The site's origin: the first entry of ALLOWED_ORIGINS in worker/wrangler.toml.
 * @param {string} wranglerToml the text of the file
 * @returns {string}
 * @throws {Error} when the file has no ALLOWED_ORIGINS or its first entry is not an address
 */
export function siteOriginOf(wranglerToml) {
  const list = /^\s*ALLOWED_ORIGINS\s*=\s*"([^"]*)"/m.exec(String(wranglerToml))?.[1];
  const first = list?.split(",")[0]?.trim() ?? "";
  if (!URL.canParse(first)) throw new Error("worker/wrangler.toml: ALLOWED_ORIGINS has no usable first entry");
  return new URL(first).origin;
}

/** Sends one probe; a failure to connect gives status null. Bodies are read and thrown away. */
async function send(fetchFn, url, init, judge) {
  try {
    const response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(PROBE_TIME_LIMIT_MS) });
    const text = await response.text().catch(() => "");
    return { ok: judge(response, text), status: response.status };
  } catch {
    return { ok: false, status: null };
  }
}

const jsonOf = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** The four probes in order; each is a name, a request and how its answer is judged. */
function probeList({ origin, siteOrigin, wrongCode }) {
  const chat = `${origin}${CHAT_PATH}`;
  const preflight = (from) => ({ method: "OPTIONS", headers: { origin: from, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
  const wrongBody = { code: wrongCode, mode: "ask", levelId: 1, knownWords: [], messages: [{ role: "user", content: "Salom" }] };
  return [
    ["health", `${origin}/health`, { method: "GET" }, (answer, text) => answer.status === 200 && jsonOf(text)?.ok === true],
    ["preflight-site", chat, preflight(siteOrigin), (answer) => answer.status === 204 && answer.headers.get("access-control-allow-origin") === siteOrigin],
    ["preflight-foreign", chat, preflight(FOREIGN_ORIGIN), (answer) => answer.status === 403],
    [
      "wrong-code",
      chat,
      { method: "POST", headers: { origin: siteOrigin, "content-type": "application/json" }, body: JSON.stringify(wrongBody) },
      (answer, text) => answer.status === 401 && jsonOf(text)?.error === "code",
    ],
  ];
}

/**
 * The checks before the conversation. None reaches the model or takes from
 * the daily quota: the Worker refuses before both. When /health fails the
 * address is not the tutor's Worker and the other probes are not sent.
 * @param {{origin: string, siteOrigin: string, fetchFn: typeof fetch, wrongCode: string}} options
 *   `wrongCode`: a random value made for the run, never the real code
 * @returns {Promise<Probe[]>}
 */
export async function runProbes({ origin, siteOrigin, fetchFn, wrongCode }) {
  const results = [];
  for (const [name, url, init, judge] of probeList({ origin, siteOrigin, wrongCode })) {
    const result = { name, ...(await send(fetchFn, url, init, judge)) };
    results.push(result);
    if (name === "health" && !result.ok) break;
  }
  return results;
}

/**
 * @param {{origin: string, siteOrigin: string, accessCode: string, fetchFn: typeof fetch}} options
 *   `origin`: from checkWorkerAddress; `fetchFn`: the real fetch
 * @returns {Target} its legs send only to <origin>/chat, with the site origin; they record no upstream facts and no Worker log
 */
export function createRemoteTarget({ origin, siteOrigin, accessCode, fetchFn }) {
  const endpoint = `${origin}${CHAT_PATH}`;
  const begin = () => ({
    fetchFn: async (url, init) => {
      if (String(url) !== endpoint) throw new TypeError("measure-tutor: this address is not the Worker's chat");
      return fetchFn(endpoint, withHeaders(init, { origin: siteOrigin }));
    },
    end: async () => ({ upstream: null, workerLog: null }),
  });
  return { mode: "worker", url: origin, code: accessCode, begin };
}
