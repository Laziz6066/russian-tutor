import { describe, expect, test } from "vitest";
import { loadServiceWorker, requestFor } from "./sw-helpers.js";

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

  test("the cache is called rt-v1", () => {
    expect(loadServiceWorker().cacheName()).toBe("rt-v1");
  });
});

describe("activate", () => {
  test("deletes older rt- caches, keeps the current one and other apps' caches, and claims the page", async () => {
    const sw = loadServiceWorker({
      caches: { "rt-v0": {}, "rt-v1": {}, "other-app-v3": {}, "workbox-precache": {} },
    });
    await sw.activate();
    expect([...sw.caches.stores.keys()].sort()).toEqual(["other-app-v3", "rt-v1", "workbox-precache"]);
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
    await sw.caches.open("rt-v1").then((cache) => cache.put(url(sw), new Response("old")));

    const { handled, response } = await sw.dispatchFetch(requestFor(url(sw)));

    expect(handled).toBe(true);
    expect(await text(response)).toBe("fresh");
    expect(await text(sw.caches.stores.get("rt-v1").get(url(sw)))).toBe("fresh");
  });

  test("asks the network to revalidate instead of trusting the HTTP cache", async () => {
    const sw = loadServiceWorker({ network: async () => ok() });
    await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    expect(sw.networkCalls[0].init).toEqual({ cache: "no-cache" });
  });

  test.each(files)("%s: offline, the cached copy is served", async (path) => {
    const sw = loadServiceWorker({ caches: { "rt-v1": {} } });
    sw.caches.stores.get("rt-v1").set(sw.url(path), new Response("from cache"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url(path)));
    expect(await text(response)).toBe("from cache");
  });

  test("offline with nothing cached, the request fails like it would without a worker", async () => {
    const sw = loadServiceWorker();
    await expect(sw.dispatchFetch(requestFor(sw.url("js/never-cached.js")))).rejects.toThrow("Failed to fetch");
  });

  test("a server error falls back to the cached copy", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("boom", { status: 503 }), caches: { "rt-v1": {} } });
    sw.caches.stores.get("rt-v1").set(sw.url("js/main.js"), new Response("good copy"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("js/main.js")));
    expect(await text(response)).toBe("good copy");
  });

  test("a server error is passed on when nothing is cached, and is not stored", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("gone", { status: 404 }) });
    const { response } = await sw.dispatchFetch(requestFor(sw.url("js/gone.js")));
    expect(response.status).toBe(404);
    expect(sw.caches.stores.get("rt-v1")?.size ?? 0).toBe(0);
  });

  test("a partial (206) answer is passed on but never stored", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("part", { status: 206 }) });
    const { response } = await sw.dispatchFetch(requestFor(sw.url("content/level-01.json")));
    expect(response.status).toBe(206);
    expect(sw.caches.stores.get("rt-v1")?.size ?? 0).toBe(0);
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
    const sw = loadServiceWorker({ caches: { "rt-v1": {} } });
    sw.caches.stores.get("rt-v1").set(shell(sw), new Response("<html>shell</html>"));
    const { handled, response } = await sw.dispatchFetch(requestFor(sw.url(path), { mode: "navigate" }));
    expect(handled).toBe(true);
    expect(await text(response)).toBe("<html>shell</html>");
  });

  test("online, the network page is shown and the cached shell is refreshed", async () => {
    const sw = loadServiceWorker({ network: async () => ok("<html>new</html>"), caches: { "rt-v1": {} } });
    sw.caches.stores.get("rt-v1").set(shell(sw), new Response("<html>old</html>"));
    const { response } = await sw.dispatchFetch(requestFor(sw.url("?dev=1"), { mode: "navigate" }));
    expect(await text(response)).toBe("<html>new</html>");
    expect(await text(sw.caches.stores.get("rt-v1").get(shell(sw)))).toBe("<html>new</html>");
    expect([...sw.caches.stores.get("rt-v1").keys()]).toEqual([shell(sw)]);
  });
});

describe("cache first: icons and Google fonts", () => {
  test("an icon already in the cache never touches the network", async () => {
    const sw = loadServiceWorker({ network: async () => ok("new icon"), caches: { "rt-v1": {} } });
    sw.caches.stores.get("rt-v1").set(sw.url("icons/icon-192.png"), new Response("cached icon"));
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
    expect(sw.caches.stores.get("rt-v1")?.size ?? 0).toBe(0);
  });
});
