// Guards the PRECACHE list in site/sw.js: a file added to css/, js/ or
// content/ without being listed would work online but be missing offline.
// After adding or removing a site file run `node scripts/update-precache.js`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { buildPrecache, releaseReminder } from "../scripts/update-precache.js";
import { loadServiceWorker } from "./sw-helpers.js";

const SITE = fileURLToPath(new URL("../site/", import.meta.url));
const CHECKED_DIRS = ["css", "js", "content", "icons"];

/** Files under those folders that the learner's app does not need offline. */
const NOT_PRECACHED = [
  "js/review-page.js", // the owner's content-review page (review.html) only
  "css/review.css", // same
];

const posix = (path) => path.split("\\").join("/");

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [posix(relative(SITE, path))];
  });
}

/** What is wrong with a PRECACHE list, as readable lines (empty when fine). */
function findPrecacheProblems(precache, siteFiles, notPrecached) {
  const problems = [];
  for (const file of siteFiles) {
    if (!precache.includes(file) && !notPrecached.includes(file)) problems.push(`missing from PRECACHE: ${file}`);
  }
  for (const file of precache) {
    if (!siteFiles.includes(file)) problems.push(`listed but does not exist: ${file}`);
  }
  for (const file of notPrecached) {
    if (precache.includes(file)) problems.push(`excluded but listed: ${file}`);
  }
  return problems;
}

const onDisk = () => ["index.html", "manifest.webmanifest", ...CHECKED_DIRS.flatMap((dir) => filesUnder(join(SITE, dir)))];

describe("findPrecacheProblems (the guard itself)", () => {
  const files = ["index.html", "js/a.js", "js/review-page.js"];

  test("accepts a complete list", () => {
    expect(findPrecacheProblems(["index.html", "js/a.js"], files, ["js/review-page.js"])).toEqual([]);
  });

  test("reports a missing file, a ghost entry and an excluded file that was listed", () => {
    expect(findPrecacheProblems(["index.html", "js/ghost.js", "js/review-page.js"], files, ["js/review-page.js"])).toEqual([
      "missing from PRECACHE: js/a.js",
      "listed but does not exist: js/ghost.js",
      "excluded but listed: js/review-page.js",
    ]);
  });
});

describe("site/sw.js PRECACHE", () => {
  const precache = loadServiceWorker().precache();

  test("lists every file of the app and nothing that does not exist", () => {
    expect(findPrecacheProblems(precache, onDisk(), NOT_PRECACHED)).toEqual([]);
  });

  test("covers the pieces the app cannot start without", () => {
    for (const file of ["index.html", "manifest.webmanifest", "js/main.js", "css/app.css", "content/levels.json", "icons/apple-touch-icon.png"]) {
      expect(precache).toContain(file);
    }
    for (const entry of JSON.parse(readFileSync(join(SITE, "content/levels.json"), "utf8"))) {
      expect(precache).toContain(`content/${entry.file}`);
    }
  });

  test("covers every stylesheet and script that index.html loads", () => {
    const html = readFileSync(join(SITE, "index.html"), "utf8");
    const local = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]).filter((path) => !/^(https?:|data:|#)/.test(path));
    expect(local.length).toBeGreaterThan(10);
    for (const path of local) expect(precache).toContain(path);
  });

  test("keeps the owner's review page out of the learner's cache", () => {
    expect(precache).not.toContain("review.html");
    for (const file of NOT_PRECACHED) expect(precache).not.toContain(file);
  });

  test("has relative paths only, no duplicates", () => {
    expect(new Set(precache).size).toBe(precache.length);
    for (const file of precache) expect(file).not.toMatch(/^(\/|\.\.|[a-z]+:)/i);
  });

  test("is exactly what scripts/update-precache.js generates (run it after changing site files)", () => {
    expect(precache).toEqual(buildPrecache(SITE));
  });
});

describe("release routine", () => {
  const source = readFileSync(join(SITE, "sw.js"), "utf8");

  test("sw.js tells whoever releases to bump CACHE every time, then regenerate the list", () => {
    const header = source.slice(0, source.indexOf("const CACHE"));
    expect(header).toMatch(/bump `CACHE` on every release/);
    expect(header).toContain("node scripts/update-precache.js");
  });

  test("the generator reminds of it and names the current cache", () => {
    const reminder = releaseReminder(source);
    expect(reminder).toMatch(/bump CACHE .* on every release/i);
    expect(reminder).toContain('"rt-v1"');
    expect(releaseReminder('const CACHE = "rt-v7";')).toContain('"rt-v7"');
  });
});
