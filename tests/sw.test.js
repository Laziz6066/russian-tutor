import { afterEach, describe, expect, test, vi } from "vitest";
import { loadServiceWorker, requestFor } from "./sw-helpers.js";

// The name of the app cache, read from site/sw.js itself: a release bumps it (rt-v1 -> rt-v2 ...)
// and the tests must follow, so no fixture spells it out.
const CACHE = loadServiceWorker().cacheName();
// A cache left behind by an older release. It can never be the current one (see the format test).
const STALE_CACHE = "rt-v0";

const ok = (body = "network") => new Response(body, { status: 200 });
const serving = (map) => async (url) => (url in map ? new Response(map[url], { status: 200 }) : new Response("missing", { status: 404 }));
const text = async (response) => response.text();

describe("install", () => {
  test("precaches every listed file as an absolute URL, skipping the HTTP cache, and takes over at once", async () => {
    const sw = loadServiceWorker({ network: async () => ok() });
    await sw.install();

    const cache = sw.caches.stores.get(sw.cacheName());
    expect([...cache.keys()].sort()).toEqual(sw.precache().map((path) => sw.url(path)).sort());
    expect(sw.networkCalls.length).toBe(sw.precache().length);
    expect(sw.networkCalls.every((call) => call.requestCache === "reload")).toBe(true);
    expect(sw.worker.skippedWaiting).toBe(true);
  });

  test("fails (and does not take over) when one listed file answers 404, like the real addAll", async () => {
    const sw = loadServiceWorker({
      network: async (url) => (url.endsWith("js/main.js") ? new Response("missing", { status: 404 }) : ok()),
    });
    await expect(sw.install()).rejects.toThrow("js/main.js answered 404");
    expect(sw.worker.skippedWaiting).toBe(false);
  });

  test("the cache name is rt-v<number> and is not the stale name the activate test uses", () => {
    expect(CACHE).toMatch(/^rt-v\d+$/);
    expect(CACHE).not.toBe(STALE_CACHE);
  });
});

describe("activate", () => {
  test("deletes older rt- caches, keeps the current one and other apps' caches, and claims the page", async () => {
    const sw = loadServiceWorker({
      caches: { [STALE_CACHE]: {}, [CACHE]: {}, "other-app-v3": {}, "workbox-precache": {} },
    });
    expect(sw.caches.stores.has(STALE_CACHE)).toBe(true);
    await sw.activate();
    expect(sw.caches.stores.has(STALE_CACHE)).toBe(false);
    expect([...sw.caches.stores.keys()].sort()).toEqual(["other-app-v3", CACHE, "workbox-precache"].sort());
    expect(sw.worker.claimed).toBe(true);
  });
});

describe("requests the worker must never touch", () => {
  const sw = loadServiceWorker();

  test.each([
    ["the tutor Worker (POST)", "https://tutor.someone.workers.dev/chat", "POST"],
    ["the tutor Worker (GET)", "https://tutor.someone.workers.dev/health", "GET"],
    ["the dev Worker on localhost:8787", "http://localhost:8787/chat", "POST"],
    ["the dev Worker on 127.0.0.1:8787", "http://127.0.0.1:8787/chat", "POST"],
    ["the Anthropic API", "https://api.anthropic.com/v1/messages", "POST"],
    ["any other site", "https://example.com/x.js", "GET"],
  ])("%s", async (_name, url, method) => {
    const { handled } = await sw.dispatchFetch(requestFor(url, { method }));
    expect(handled).toBe(false);
  });

  test("a POST to the site's own origin", async () => {
    const { handled } = await sw.dispatchFetch(requestFor(sw.url("content/levels.json"), { method: "POST" }));
    expect(handled).toBe(false);
  });

  test("a page of the same origin outside the app's folder (another project on github.io)", async () => {
    const { handled } = await sw.dispatchFetch(requestFor("https://learner.github.io/other-project/app.js"));
    expect(handled).toBe(false);
  });

  test("the owner's review.html (a navigation that is not the app)", async () => {
    const { handled } = await sw.dispatchFetch(requestFor(sw.url("review.html"), { mode: "navigate" }));
    expect(handled).toBe(false);
  });

  test("nothing was fetched or stored for any of them", () => {
    expect(sw.networkCalls).toEqual([]);
    expect(sw.caches.stores.size).toBe(0);
  });
});

describe("network first: JS, CSS, content, manifest", () => {
  const files = ["js/main.js", "css/app.css", "content/level-01.json", "content/levels.json", "manifest.webmanifest"];

  test.each(files)("%s: online, the network answer wins and refreshes the cache", async (path) => {
    const url = (sw) => sw.url(path);
    const sw = loadServiceWorker({ network: async () => ok("fresh") });
    await sw.caches.open(CACHE).then((cache) => cache.put(url(sw), new Response("old")));

    const { handled, response } = await sw.dispatchFetch(requestFor(url(sw)));

    expect(handled).toBe(true);
    expect(await text(response)).toBe("fresh");
    expect(await text(sw.caches.stores.get(CACHE).get(url(sw)))).toBe("fresh");
  });

  test("asks the network to revalidate instead of trusting the HTTP cache", async () => {
    const sw = loadServiceWorker({ network: async () => ok() });
    await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    expect(sw.networkCalls[0].init).toEqual({ cache: "no-cache" });
  });

  test.each(files)("%s: offline, the cached copy is served", async (path) => {
    const sw = loadServiceWorker({ caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url(path), new Response("from cache"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url(path)));
    expect(await text(response)).toBe("from cache");
  });

  test("offline with nothing cached, the request fails like it would without a worker", async () => {
    const sw = loadServiceWorker();
    await expect(sw.dispatchFetch(requestFor(sw.url("js/never-cached.js")))).rejects.toThrow("Failed to fetch");
  });

  test("a server error falls back to the cached copy", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("boom", { status: 503 }), caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("js/main.js"), new Response("good copy"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    expect(await text(response)).toBe("good copy");
  });

  test("a server error is passed on when nothing is cached, and is not stored", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("gone", { status: 404 }) });
    const { response } = await sw.dispatchFetch(requestFor(sw.url("js/gone.js")));
    expect(response.status).toBe(404);
    expect(sw.caches.stores.get(CACHE)?.size ?? 0).toBe(0);
  });

  test("a partial (206) answer is passed on but never stored", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("part", { status: 206 }) });
    const { response } = await sw.dispatchFetch(requestFor(sw.url("content/level-01.json")));
    expect(response.status).toBe(206);
    expect(sw.caches.stores.get(CACHE)?.size ?? 0).toBe(0);
  });
});

describe("app navigation", () => {
  const shell = (sw) => sw.url("index.html");

  test.each([
    ["the folder", ""],
    ["index.html", "index.html"],
    ["the folder with ?dev=1", "?dev=1"],
    ["a dev request with a worker address", "?dev=1&worker=http://localhost:8788"],
  ])("offline, %s opens the cached index.html", async (_name, path) => {
    const sw = loadServiceWorker({ caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(shell(sw), new Response("<html>shell</html>"));
    const { handled, response } = await sw.dispatchFetch(requestFor(sw.url(path), { mode: "navigate" }));
    expect(handled).toBe(true);
    expect(await text(response)).toBe("<html>shell</html>");
  });

  test("online, the network page is shown and the cached shell is refreshed", async () => {
    const sw = loadServiceWorker({ network: async () => ok("<html>new</html>"), caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(shell(sw), new Response("<html>old</html>"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("?dev=1"), { mode: "navigate" }));
    expect(await text(response)).toBe("<html>new</html>");
    expect(await text(sw.caches.stores.get(CACHE).get(shell(sw)))).toBe("<html>new</html>");
    expect([...sw.caches.stores.get(CACHE).keys()]).toEqual([shell(sw)]);
  });
});

describe("app navigation, freshness", () => {
  test("fetches index.html by address and asks the network to revalidate (GitHub Pages allows 10 minutes of HTTP caching)", async () => {
    const sw = loadServiceWorker({ network: async () => ok("<html>new</html>") });
    await sw.dispatchFetch(requestFor(sw.url("?dev=1"), { mode: "navigate" }));
    expect(sw.networkCalls).toEqual([{ url: sw.url("index.html"), init: { cache: "no-cache" }, requestCache: undefined }]);
  });
});

describe("cached copies that carry a Vary header (GitHub Pages sends Vary: Accept-Encoding)", () => {
  const varied = (body) => new Response(body, { headers: { vary: "Accept-Encoding" } });

  test("a file is still found offline", async () => {
    const sw = loadServiceWorker({ caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("js/main.js"), varied("varied copy"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    expect(await text(response)).toBe("varied copy");
  });

  test("the app page is still found offline", async () => {
    const sw = loadServiceWorker({ caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("index.html"), varied("<html>varied</html>"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url(""), { mode: "navigate" }));
    expect(await text(response)).toBe("<html>varied</html>");
  });

  test("every lookup in the cache ignores Vary", async () => {
    const sw = loadServiceWorker({ network: async () => ok(), caches: { [CACHE]: {} } });
    await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    await sw.dispatchFetch(requestFor(sw.url(""), { mode: "navigate" }));
    expect(sw.matchCalls.length).toBeGreaterThan(0);
    expect(sw.matchCalls.every((call) => call.options?.ignoreVary === true)).toBe(true);
  });
});

describe("network first on a weak connection (4 s, then the cached copy)", () => {
  afterEach(() => vi.useRealTimers());

  /** A network that answers after `ms` of (fake) time. */
  const answeringAfter = (ms, body) => () => new Promise((resolve) => setTimeout(() => resolve(ok(body)), ms));
  const neverAnswering = () => new Promise(() => {});

  function withCachedMain(network) {
    const sw = loadServiceWorker({ network, caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("js/main.js"), new Response("cached copy"));
    return sw;
  }

  /** Starts a request for js/main.js and records the moment it is answered. */
  function startRequest(sw) {
    const state = { answered: false };
    const pending = sw.dispatchFetch(requestFor(sw.url("js/main.js")), { settle: false }).then((result) => {
      state.answered = true;
      return result;
    });
    return { state, pending };
  }

  test("a network that never answers: the cached copy comes at 4000 ms, not before", async () => {
    vi.useFakeTimers();
    const sw = withCachedMain(neverAnswering);
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(3999);
    expect(state.answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await text((await pending).response)).toBe("cached copy");
  });

  test("a network that answers at 3999 ms wins, and the timer is cleaned up", async () => {
    vi.useFakeTimers();
    const sw = withCachedMain(answeringAfter(3999, "fresh"));
    const { pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(3999);
    const result = await pending;
    expect(await text(result.response)).toBe("fresh");
    await result.background;
    expect(vi.getTimerCount()).toBe(0);
    expect(await text(sw.caches.stores.get(CACHE).get(sw.url("js/main.js")))).toBe("fresh");
  });

  test("after the cached copy was served, the late network answer still refreshes the cache", async () => {
    vi.useFakeTimers();
    const sw = withCachedMain(answeringAfter(6000, "late fresh"));
    const { pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(await text(result.response)).toBe("cached copy");
    expect(await text(sw.caches.stores.get(CACHE).get(sw.url("js/main.js")))).toBe("cached copy");

    await vi.advanceTimersByTimeAsync(2000);
    await result.background;
    expect(await text(sw.caches.stores.get(CACHE).get(sw.url("js/main.js")))).toBe("late fresh");
  });

  test("the late answer is handed to waitUntil before the page got its answer (the worker must not be stopped early)", async () => {
    vi.useFakeTimers();
    const sw = withCachedMain(answeringAfter(6000, "late fresh"));
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(state.answered).toBe(true);
    let backgroundDone = false;
    result.background.then(() => {
      backgroundDone = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(backgroundDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result.background;
    expect(backgroundDone).toBe(true);
  });

  test("with no cached copy the worker waits for the network as long as it takes", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: answeringAfter(10_000, "slow fresh") });
    const pending = sw.dispatchFetch(requestFor(sw.url("js/main.js")), { settle: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await text((await pending).response)).toBe("slow fresh");
  });

  test("a network that fails at once gives the cached copy at once, without waiting for the timer", async () => {
    vi.useFakeTimers();
    const sw = withCachedMain(() => Promise.reject(new TypeError("Failed to fetch")));
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.answered).toBe(true);
    expect(await text((await pending).response)).toBe("cached copy");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("the app page gets the same 4 s rule", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: neverAnswering, caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("index.html"), new Response("<html>shell</html>"));
    const pending = sw.dispatchFetch(requestFor(sw.url(""), { mode: "navigate" }), { settle: false });
    await vi.advanceTimersByTimeAsync(4000);
    expect(await text((await pending).response)).toBe("<html>shell</html>");
  });
});

describe("cache first: icons and Google fonts", () => {
  test("an icon already in the cache never touches the network", async () => {
    const sw = loadServiceWorker({ network: async () => ok("new icon"), caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(sw.url("icons/icon-192.png"), new Response("cached icon"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("icons/icon-192.png")));
    expect(await text(response)).toBe("cached icon");
    expect(sw.networkCalls).toEqual([]);
  });

  test.each([
    ["the font stylesheet", "https://fonts.googleapis.com/css2?family=Nunito:wght@400&display=swap"],
    ["a font file", "https://fonts.gstatic.com/s/nunito/v26/abc.woff2"],
  ])("%s: fetched once, then served from the cache offline", async (_name, url) => {
    let online = true;
    const sw = loadServiceWorker({
      network: async () => {
        if (!online) throw new TypeError("Failed to fetch");
        return ok("font bytes");
      },
    });
    const first = await sw.dispatchFetch(requestFor(url));
    expect(first.handled).toBe(true);
    expect(await text(first.response)).toBe("font bytes");

    online = false;
    const second = await sw.dispatchFetch(requestFor(url));
    expect(await text(second.response)).toBe("font bytes");
  });

  test("a failed font answer is not stored", async () => {
    const sw = loadServiceWorker({ network: serving({}) });
    await sw.dispatchFetch(requestFor("https://fonts.gstatic.com/s/missing.woff2"));
    expect(sw.caches.stores.get(CACHE)?.size ?? 0).toBe(0);
  });
});

describe("the font stylesheet never blocks the app (a connection that hangs: lie-fi)", () => {
  const STYLESHEET = "https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap";
  const FONT_FILE = "https://fonts.gstatic.com/s/nunito/v26/abc.woff2";

  afterEach(() => vi.useRealTimers());

  /** A network that answers after `ms` of (fake) time. */
  const answeringAfter = (ms, response) => () => new Promise((resolve) => setTimeout(() => resolve(response()), ms));
  const neverAnswering = () => new Promise(() => {});
  const css = (body = "@font-face{}") => new Response(body, { status: 200, headers: { "Content-Type": "text/css; charset=utf-8" } });

  /** Starts a request and records the moment it is answered. */
  function startRequest(sw, url = STYLESHEET) {
    const state = { answered: false };
    const pending = sw.dispatchFetch(requestFor(url), { settle: false }).then((result) => {
      state.answered = true;
      return result;
    });
    return { state, pending };
  }

  const storedCount = (sw) => sw.caches.stores.get(CACHE)?.size ?? 0;

  async function expectEmptyStylesheet(response) {
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(await text(response)).toBe("");
  }

  test("nothing cached, a network that never answers: nothing at 3999 ms, an empty stylesheet at 4000 ms, nothing stored", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: neverAnswering });
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(3999);
    expect(state.answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { handled, response } = await pending;
    expect(handled).toBe(true);
    await expectEmptyStylesheet(response);
    expect(storedCount(sw)).toBe(0);
  });

  test("nothing cached, the network answers 200 at 3999 ms: that answer is passed on and stored, and the timer is cleaned up", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: answeringAfter(3999, () => css("real css")) });
    const { pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(3999);
    const result = await pending;
    expect(await text(result.response)).toBe("real css");
    await result.background;
    expect(vi.getTimerCount()).toBe(0);
    expect(await text(sw.caches.stores.get(CACHE).get(STYLESHEET))).toBe("real css");
  });

  test("nothing cached, offline (the fetch fails at once): an empty stylesheet at once, nothing stored, no timer left", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker();
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.answered).toBe(true);
    await expectEmptyStylesheet((await pending).response);
    expect(storedCount(sw)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each([404, 500, 206])("nothing cached, the server answers %i: an empty stylesheet at once, nothing stored", async (status) => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: async () => new Response("not css", { status }) });
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.answered).toBe(true);
    await expectEmptyStylesheet((await pending).response);
    expect(storedCount(sw)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("nothing cached, the network answers 200 after 6000 ms: the page got the empty stylesheet at 4000 ms, the real one is cached at 6000 ms", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: answeringAfter(6000, () => css("late css")) });
    const { pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    await expectEmptyStylesheet(result.response);
    expect(storedCount(sw)).toBe(0);

    await vi.advanceTimersByTimeAsync(2000);
    await result.background;
    expect(await text(sw.caches.stores.get(CACHE).get(STYLESHEET))).toBe("late css");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("the late answer is handed to waitUntil before the page got its answer (the worker must not be stopped early)", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: answeringAfter(6000, () => css("late css")) });
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(state.answered).toBe(true);
    let backgroundDone = false;
    result.background.then(() => {
      backgroundDone = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(backgroundDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result.background;
    expect(backgroundDone).toBe(true);
  });

  test("a cached copy is served at once without any network call, even when the network would hang", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: neverAnswering, caches: { [CACHE]: {} } });
    sw.caches.stores.get(CACHE).set(STYLESHEET, css("cached css"));
    const { state, pending } = startRequest(sw);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.answered).toBe(true);
    expect(await text((await pending).response)).toBe("cached css");
    expect(sw.networkCalls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a cached copy with a Vary header (Google sends Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site, Accept-Encoding) is still found", async () => {
    const sw = loadServiceWorker({ caches: { [CACHE]: {} } });
    const vary = "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site, Accept-Encoding";
    sw.caches.stores.get(CACHE).set(STYLESHEET, new Response("varied css", { headers: { vary } }));
    const { response } = await sw.dispatchFetch(requestFor(STYLESHEET));
    expect(await text(response)).toBe("varied css");
    expect(sw.networkCalls).toEqual([]);
  });

  test("a font file with nothing cached and a network that never answers is still pending after 10 000 ms (plain cache first)", async () => {
    vi.useFakeTimers();
    const sw = loadServiceWorker({ network: neverAnswering });
    const { state } = startRequest(sw, FONT_FILE);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.answered).toBe(false);
    expect(sw.networkCalls.map((call) => call.url)).toEqual([FONT_FILE]);
  });
});
