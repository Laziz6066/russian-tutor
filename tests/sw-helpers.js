// Runs site/sw.js in a bare `vm` context with a fake CacheStorage, fetch and
// worker global, so its behaviour can be tested without a browser.

import { readFileSync } from "node:fs";
import vm from "node:vm";

const SW_SOURCE = readFileSync(new URL("../site/sw.js", import.meta.url), "utf8");

const keyOf = (request) => (typeof request === "string" ? request : request.url);

/**
 * The part of the Cache API the service worker uses, backed by a Map.
 * Like the real one, `addAll` rejects when any answer is not OK, and `match`
 * does not find an entry whose response has a `Vary` header unless the caller
 * passes `ignoreVary` (the worst case: the stored request differs in a varied header).
 */
function fakeCache(entries, fetchFn, matchCalls) {
  return {
    entries,
    async put(request, response) {
      entries.set(keyOf(request), response);
    },
    async match(request, options) {
      matchCalls.push({ key: keyOf(request), options });
      const found = entries.get(keyOf(request));
      if (found === undefined) return undefined;
      if (found.headers.has("vary") && options?.ignoreVary !== true) return undefined;
      return found.clone();
    },
    async addAll(requests) {
      const responses = await Promise.all(requests.map((request) => fetchFn(request)));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed !== -1) throw new TypeError(`addAll: ${keyOf(requests[failed])} answered ${responses[failed].status}`);
      requests.forEach((request, i) => entries.set(keyOf(request), responses[i]));
    },
  };
}

function fakeCacheStorage(initial, fetchFn, matchCalls) {
  const stores = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return fakeCache(stores.get(name), fetchFn, matchCalls);
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
}

/** A fetch-event request: Node's Request cannot have mode "navigate", so this is a plain object. */
export function requestFor(url, { method = "GET", mode = "cors" } = {}) {
  return { url, method, mode };
}

/**
 * @param {object} [options]
 * @param {string} [options.origin]
 * @param {string} [options.scopePath]
 * @param {Record<string, Record<string, Response>>} [options.caches] existing caches: name -> url -> response
 * @param {(url: string, init: object|undefined) => Promise<Response>} [options.network] default: offline
 */
export function loadServiceWorker({
  origin = "https://learner.github.io",
  scopePath = "/russian-tutor/",
  caches: initialCaches = {},
  network = async () => {
    throw new TypeError("Failed to fetch");
  },
} = {}) {
  const listeners = {};
  const networkCalls = [];
  const fetchFn = async (request, init) => {
    networkCalls.push({ url: keyOf(request), init, requestCache: request.cache });
    return network(keyOf(request), init);
  };
  const matchCalls = [];
  const cacheStorage = fakeCacheStorage(initialCaches, fetchFn, matchCalls);
  const worker = {
    location: new URL(`${origin}${scopePath}sw.js`),
    addEventListener: (type, listener) => {
      listeners[type] = listener;
    },
    skipWaiting: () => {
      worker.skippedWaiting = true;
      return Promise.resolve();
    },
    clients: {
      claim: () => {
        worker.claimed = true;
        return Promise.resolve();
      },
    },
    skippedWaiting: false,
    claimed: false,
  };
  const context = vm.createContext({
    self: worker,
    caches: cacheStorage,
    fetch: fetchFn,
    Request,
    Response,
    URL,
    console,
    // Looked up at call time, so tests can install fake timers after loading.
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
  });
  vm.runInContext(SW_SOURCE, context, { filename: "sw.js" });

  async function lifecycle(type) {
    const waits = [];
    listeners[type]({ waitUntil: (promise) => waits.push(Promise.resolve(promise)) });
    await Promise.all(waits);
  }

  /**
   * @param {object} request
   * @param {{settle?: boolean}} [options] settle: also wait for everything the worker passed to
   *   waitUntil (default). With `settle: false` that is returned as `background` instead.
   * @returns {Promise<{handled: boolean, response: Response|null, background: Promise<unknown>}>}
   *   rejects when the handler's promise rejects
   */
  async function dispatchFetch(request, { settle = true } = {}) {
    let answer;
    const waits = [];
    listeners.fetch({
      request,
      respondWith: (promise) => {
        answer = Promise.resolve(promise);
      },
      waitUntil: (promise) => waits.push(Promise.resolve(promise)),
    });
    const handled = answer !== undefined;
    const response = handled ? await answer : null;
    const background = Promise.all(waits);
    if (settle) await background;
    return { handled, response, background };
  }

  return {
    install: () => lifecycle("install"),
    activate: () => lifecycle("activate"),
    dispatchFetch,
    worker,
    caches: cacheStorage,
    networkCalls,
    /** Every cache.match(key, options) the worker made. */
    matchCalls,
    /** The PRECACHE array of the worker (a copy). */
    precache: () => [...vm.runInContext("PRECACHE", context)],
    cacheName: () => vm.runInContext("CACHE", context),
    url: (path) => new URL(path, `${origin}${scopePath}`).href,
  };
}
