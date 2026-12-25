// Local mode: the real Worker module (worker/src/index.js) runs inside this
// Node process. The tool builds its env (the key the owner typed, an access
// code made for the run, the measurement origin, the real QuotaCounter over
// memory) and, for the length of one Worker call, replaces globalThis.fetch so
// it sees the Worker's one outgoing request and can patch it for a variant.
//
//   createLocalTarget({ worker, realFetch, apiKey, accessCode }) -> Target
//   localEnv({ apiKey, accessCode })                            -> the Worker's env
//   memoryQuota()                                               -> env.QUOTA
//
// The replaced fetch lets through exactly one address, the Messages API; any
// other is refused without calling the real fetch. It never records a request
// header except the API version. The Worker's console.error lines are kept for
// the report and not printed. What was replaced is always restored.

import { QuotaCounter } from "../../worker/src/quota.js";
import { pickHeaders, withHeaders } from "./http.js";
import { assertVariant } from "./variants.js";

/**
 * @typedef {import("./variants.js").Variant} Variant
 * @typedef {{url: string, status: number|null, sent: object|null, headers: Record<string, string|null>, error: {type: string|null, message: string|null}|null}} UpstreamFacts
 * @typedef {{upstream: UpstreamFacts|null, workerLog: string[]|null}} LegFacts
 * @typedef {{fetchFn: (url: string, init?: RequestInit) => Promise<Response>, end: () => Promise<LegFacts>}} Leg one attempt
 * @typedef {{mode: "local"|"worker", url: string, code: string, begin: (variant: Variant) => Leg}} Target
 */

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
/** The origin of local mode's requests: the Worker allows it and nothing else. */
export const LOCAL_ORIGIN = "https://measure.invalid";
/** The address the client is given in local mode; the request never leaves this process. */
const LOCAL_WORKER_URL = "https://worker.measure.invalid";
const LOCAL_DAILY_LIMIT = "150";

const UPSTREAM_HEADERS = ["request-id", "retry-after", "cf-ray"];
const UPSTREAM_HEADER_PREFIXES = ["anthropic-ratelimit-"];
const VERSION_HEADER = "anthropic-version";

/** @returns {{idFromName: (name: string) => string, get: () => {fetch: (url: string, init: RequestInit) => Promise<Response>}}} */
export function memoryQuota() {
  const data = new Map();
  const kv = { get: (key) => data.get(key), put: (key, value) => void data.set(key, value), delete: (key) => data.delete(key) };
  const counter = new QuotaCounter({ storage: { kv } });
  return {
    idFromName: (name) => `memory:${name}`,
    get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) }),
  };
}

/**
 * The env of the in-process Worker.
 * @param {{apiKey: string, accessCode: string}} secrets
 */
export function localEnv({ apiKey, accessCode }) {
  return { ANTHROPIC_API_KEY: apiKey, ACCESS_CODE: accessCode, ALLOWED_ORIGINS: LOCAL_ORIGIN, DAILY_LIMIT: LOCAL_DAILY_LIMIT, QUOTA: memoryQuota() };
}

const isEmpty = (object) => Object.keys(object).length === 0;

/** The address of a fetch call as text: a string, a URL or a Request. */
function addressOf(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return typeof input?.url === "string" ? input.url : String(input);
}

/** The body with the variant's top-level keys merged in; unchanged (the same text) when there is nothing to merge. */
function patchBody(body, patch) {
  if (isEmpty(patch)) return body;
  return JSON.stringify({ ...JSON.parse(String(body)), ...patch });
}

const patchHeaders = (headers, patch) => (isEmpty(patch) ? headers : withHeaders({ headers }, patch).headers);

/** What the report says about the request: never a header value but the API version. */
function sentFacts(body, headers, variant) {
  let parsed = {};
  try {
    parsed = JSON.parse(String(body));
  } catch {
    // Not JSON: only the version and the patch are known.
  }
  return {
    model: parsed?.model ?? null,
    max_tokens: parsed?.max_tokens ?? null,
    anthropicVersion: new Headers(headers ?? {}).get(VERSION_HEADER),
    bodyKeys: Object.keys(parsed ?? {}),
    patched: [...Object.keys(variant.body), ...Object.keys(variant.headers)],
  };
}

/** {type, message} of an error answer ({error: {type, message}}), read from a copy. */
async function readError(copy) {
  try {
    const text = await copy.text();
    try {
      const { error } = JSON.parse(text);
      return { type: error?.type ?? null, message: error?.message ?? null };
    } catch {
      return { type: null, message: text };
    }
  } catch {
    return { type: null, message: null };
  }
}

/** The fetch the Worker sees during one call. `record` receives the upstream facts. */
function upstreamFetch({ realFetch, variant, signal, record }) {
  return async (input, init = {}) => {
    const url = addressOf(input);
    if (url !== ANTHROPIC_MESSAGES_URL) {
      record({ url, status: null, sent: null, headers: {}, error: { type: "refused", message: "the measurement lets through only the Messages API" } });
      throw new TypeError("measure-tutor: this address is not allowed");
    }
    const body = patchBody(init.body, variant.body);
    const headers = patchHeaders(init.headers, variant.headers);
    const sent = sentFacts(body, headers, variant);
    let response;
    try {
      response = await realFetch(url, { ...init, body, headers, signal });
    } catch (error) {
      record({ url, status: null, sent, headers: {}, error: { type: "fetch_failed", message: error?.message ?? null } });
      throw error;
    }
    const error = response.ok ? null : await readError(response.clone());
    record({ url, status: response.status, sent, headers: pickHeaders(response.headers, UPSTREAM_HEADERS, UPSTREAM_HEADER_PREFIXES), error });
    return response;
  };
}

/** Runs `call` with globalThis.fetch and console.error replaced, and always puts them back. */
async function withReplacedGlobals({ fetch, onLog }, call) {
  const savedFetch = globalThis.fetch;
  const savedError = console.error;
  globalThis.fetch = fetch;
  console.error = (...parts) => onLog(parts.map(String).join(" "));
  try {
    return await call();
  } finally {
    globalThis.fetch = savedFetch;
    console.error = savedError;
  }
}

/**
 * @param {{worker: {fetch: (request: Request, env: object, ctx: object) => Promise<Response>}, realFetch: typeof fetch, apiKey: string, accessCode: string}} options
 *   `worker`: the default export of worker/src/index.js; `realFetch`: the fetch that reaches Anthropic (or the rehearsal's stand-in)
 * @returns {Target}
 */
export function createLocalTarget({ worker, realFetch, apiKey, accessCode }) {
  const env = localEnv({ apiKey, accessCode });
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
  const begin = (variant) => {
    assertVariant(variant);
    let upstream = null;
    const workerLog = [];
    const fetchFn = async (url, init) => {
      const request = new Request(url, withHeaders(init, { origin: LOCAL_ORIGIN }));
      const replaced = upstreamFetch({ realFetch, variant, signal: init?.signal, record: (facts) => (upstream = facts) });
      return withReplacedGlobals({ fetch: replaced, onLog: (line) => workerLog.push(line) }, () => worker.fetch(request, env, ctx));
    };
    return { fetchFn, end: async () => ({ upstream, workerLog: [...workerLog] }) };
  };
  return { mode: "local", url: LOCAL_WORKER_URL, code: accessCode, begin };
}
