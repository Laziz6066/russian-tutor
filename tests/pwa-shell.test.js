// The installable shell: manifest, icons and the head of index.html and
// review.html (CSP, noindex, no inline script). All addresses are relative
// because the site is served from https://<user>.github.io/russian-tutor/.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, test } from "vitest";
import { buildPrecache } from "../scripts/update-precache.js";

const SITE = join(import.meta.dirname, "..", "site");
const read = (path) => readFileSync(join(SITE, path));
const readText = (path) => read(path).toString("utf8");

/** Width and height from the PNG header (bytes 16-23 of the file). */
function pngSize(buffer) {
  const signature = buffer.subarray(0, 8).toString("hex");
  expect(signature).toBe("89504e470d0a1a0a");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** The page as a DOM, without loading its stylesheets or scripts. */
function parseHtml(path) {
  const window = new Window({
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  window.document.write(readText(path));
  return window.document;
}

/** "a 'self'; b x y" -> {a: ["'self'"], b: ["x", "y"]} */
function parsePolicy(content) {
  return Object.fromEntries(
    content
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0] !== "")
      .map(([name, ...values]) => [name, values]),
  );
}

const policyOf = (doc) => parsePolicy(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute("content"));

describe("manifest.webmanifest", () => {
  const manifest = JSON.parse(readText("manifest.webmanifest"));

  test("has the values the brief asks for", () => {
    expect(manifest).toMatchObject({
      name: "Rus tili \u2014 Yo'l",
      short_name: "Rus tili",
      display: "standalone",
      start_url: "./",
      scope: "./",
      lang: "uz",
      orientation: "portrait",
    });
  });

  test("uses the palette: cobalt theme and background", () => {
    expect(manifest.theme_color).toBe("#1d3f8f");
    expect(manifest.background_color).toBe("#1d3f8f");
  });

  test("lists the 192 and 512 icons plus a maskable 512, all relative and the right size", () => {
    const byPurpose = (purpose) => manifest.icons.filter((icon) => (icon.purpose ?? "any") === purpose);
    expect(byPurpose("any").map((icon) => icon.sizes).sort()).toEqual(["192x192", "512x512"]);
    expect(byPurpose("maskable").map((icon) => icon.sizes)).toEqual(["512x512"]);
    for (const icon of manifest.icons) {
      expect(icon.src).not.toMatch(/^(\/|[a-z]+:)/i);
      expect(icon.type).toBe("image/png");
      const [width, height] = icon.sizes.split("x").map(Number);
      expect(pngSize(read(icon.src))).toEqual({ width, height });
    }
  });
});

describe("icons", () => {
  test("the iPhone home-screen icon is 180x180 (iOS ignores the manifest icons)", () => {
    expect(pngSize(read("icons/apple-touch-icon.png"))).toEqual({ width: 180, height: 180 });
  });
});

describe("index.html", () => {
  const doc = parseHtml("index.html");

  test("links the manifest, the PNG icons and the iPhone icon with relative addresses", () => {
    expect(doc.querySelector('link[rel="manifest"]').getAttribute("href")).toBe("manifest.webmanifest");
    expect(doc.querySelector('link[rel="apple-touch-icon"]').getAttribute("href")).toBe("icons/apple-touch-icon.png");
    expect(doc.querySelector('link[rel="icon"]').getAttribute("href")).toMatch(/^icons\/.+\.png$/);
  });

  test("allows the Worker and Google Fonts, runs only its own scripts", () => {
    const policy = policyOf(doc);
    expect(policy["script-src"]).toEqual(["'self'"]);
    expect(policy["connect-src"]).toEqual(expect.arrayContaining(["'self'", "https://*.workers.dev", "http://localhost:8787", "http://127.0.0.1:8787"]));
    expect(policy["style-src"]).toEqual(expect.arrayContaining(["'self'", "https://fonts.googleapis.com"]));
    expect(policy["font-src"]).toEqual(["https://fonts.gstatic.com"]);
    expect(policy["manifest-src"]).toEqual(["'self'"]);
    expect(policy["worker-src"]).toEqual(["'self'"]);
    expect(policy["base-uri"]).toEqual(["'self'"]);
    expect(policy["form-action"]).toEqual(["'none'"]);
  });

  test("is not for search engines", () => {
    expect(doc.querySelector('meta[name="robots"]').getAttribute("content")).toBe("noindex, nofollow");
  });

  test("has no inline script and no inline event handler", () => {
    for (const script of doc.querySelectorAll("script")) expect(script.getAttribute("src")).toBeTruthy();
    for (const element of doc.querySelectorAll("*")) {
      for (const name of element.getAttributeNames()) expect(name).not.toMatch(/^on/i);
    }
  });

  test("loads the font stylesheet as a normal link that the service worker can cache (CORS, not opaque)", () => {
    const fonts = doc.querySelector('link[href^="https://fonts.googleapis.com/css2"]');
    expect(fonts.getAttribute("rel")).toBe("stylesheet");
    expect(fonts.getAttribute("crossorigin")).toBe("anonymous");
    expect(fonts.hasAttribute("media")).toBe(false);
  });

  test("preloads every module of the app in one round, before the main script (a slow connection finds the import graph level by level otherwise)", () => {
    const preloads = [...doc.querySelectorAll('link[rel="modulepreload"]')];
    const preloaded = new Set(preloads.map((link) => link.getAttribute("href")));
    const modules = buildPrecache().filter((file) => file.startsWith("js/"));

    const missing = modules.filter((file) => !preloaded.has(file));
    const unknown = [...preloaded].filter((href) => !modules.includes(href));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
    expect(preloads.length).toBe(modules.length);

    const order = [...doc.querySelectorAll("link, script")];
    const mainScript = order.findIndex((element) => element.getAttribute("src") === "js/main.js");
    expect(mainScript).toBeGreaterThan(-1);
    for (const link of preloads) expect(order.indexOf(link)).toBeLessThan(mainScript);
  });

  test("uses relative addresses for its own files", () => {
    for (const element of doc.querySelectorAll("link[href], script[src]")) {
      const address = element.getAttribute("href") ?? element.getAttribute("src");
      if (/^(https:\/\/fonts\.|data:)/.test(address)) continue;
      expect(address).not.toMatch(/^(\/|[a-z]+:)/i);
    }
  });
});

describe("review.html", () => {
  const doc = parseHtml("review.html");

  test("has its own strict policy, no Worker access, and is not for search engines", () => {
    const policy = policyOf(doc);
    expect(policy["script-src"]).toEqual(["'self'"]);
    expect(policy["connect-src"]).toEqual(["'self'"]);
    expect(policy["form-action"]).toEqual(["'none'"]);
    expect(doc.querySelector('meta[name="robots"]').getAttribute("content")).toBe("noindex, nofollow");
  });

  test("runs one external module script and nothing inline", () => {
    const scripts = [...doc.querySelectorAll("script")];
    expect(scripts.map((script) => script.getAttribute("src"))).toEqual(["js/review-page.js"]);
    expect(scripts[0].getAttribute("type")).toBe("module");
    for (const element of doc.querySelectorAll("*")) {
      for (const name of element.getAttributeNames()) expect(name).not.toMatch(/^on/i);
    }
  });

  test("does not link to the game and is not installable as an app", () => {
    for (const link of doc.querySelectorAll("a[href]")) expect(link.getAttribute("href")).toMatch(/^#/);
    expect(doc.querySelector('link[rel="manifest"]')).toBeNull();
  });
});
