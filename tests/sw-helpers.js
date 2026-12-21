// Runs site/sw.js in a bare `vm` context with a fake CacheStorage, fetch and
// worker global, so its behaviour can be tested without a browser.

import { readFileSync } from "node:fs";
import vm from "node:vm";

const SW_SOURCE = readFileSync(new URL("../site/sw.js", import.meta.url), "utf8");

const keyOf = (request) => (typeof request === "string" ? request : request.url);

/** The part of the Cache API the service worker uses, backed by a Map. */
function fakeCache(entries, fetchFn) {
  return {
    entries,
    async put(request, response) {
      entries.set(keyOf(request), response);
    },
    async match(request) {
      const found = entries.get(keyOf(request));
      return found === undefined ? undefined : found.clone();
    },
    async addAll(requests) {
      const responses = await Promise.all(requests.map((request) => fetchFn(request)));
      requests.forEach((request, i) => entries.set(keyOf(request), responses[i]));
    },
  };
}

function fakeCacheStorage(initial, fetchFn) {
  const stores = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return fakeCache(stores.get(name), fetchFn);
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
  const cacheStorage = fakeCacheStorage(initialCaches, fetchFn);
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
  });
  vm.runInContext(SW_SOURCE, context, { filename: "sw.js" });

  async function lifecycle(type) {
    const waits = [];
    listeners[type]({ waitUntil: (promise) => waits.push(Promise.resolve(promise)) });
    await Promise.all(waits);
  }

  /** @returns {Promise<{handled: boolean, response: Response|null}>} rejects when the handler's promise rejects */
  async function dispatchFetch(request) {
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
    await Promise.all(waits);
    return { handled, response };
  }

  return {
    install: () => lifecycle("install"),
    activate: () => lifecycle("activate"),
    dispatchFetch,
    worker,
    caches: cacheStorage,
    networkCalls,
    /** The PRECACHE array of the worker (a copy). */
    precache: () => [...vm.runInContext("PRECACHE", context)],
    cacheName: () => vm.runInContext("CACHE", context),
    url: (path) => new URL(path, `${origin}${scopePath}`).href,
  };
}
