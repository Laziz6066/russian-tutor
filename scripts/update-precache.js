// Writes the PRECACHE list of site/sw.js from the real file tree, so it
// cannot drift from what is on disk.
//
//   node scripts/update-precache.js            rewrite the list in site/sw.js
//   node scripts/update-precache.js --check    change nothing; exit 1 if the list is out of date
//
// tests/sw-precache.test.js runs the same check, so a forgotten update fails `npm test`.

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const SITE = join(ROOT, "site");

const SINGLE_FILES = ["index.html", "manifest.webmanifest"];
const FOLDERS = ["css", "js", "content", "icons"];
/** On disk but not part of the learner's app: the owner's review page only. */
const NOT_PRECACHED = ["js/review-page.js", "css/review.css"];

const LIST_PATTERN = /(\/\/ PRECACHE:BEGIN[^\n]*\n)[\s\S]*?(\/\/ PRECACHE:END)/;

const posix = (path) => path.split("\\").join("/");

/** Files below `dir`, as paths relative to `base` with forward slashes. */
function filesUnder(base, dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(base, path) : [posix(relative(base, path))];
  });
}

/**
 * Every file the app needs offline, relative to site/, sorted.
 * @param {string} [siteDir]
 * @returns {string[]}
 */
export function buildPrecache(siteDir = SITE) {
  const files = [...SINGLE_FILES, ...FOLDERS.flatMap((folder) => filesUnder(siteDir, join(siteDir, folder)))];
  return files.filter((file) => !NOT_PRECACHED.includes(file)).sort();
}

/**
 * The service worker source with its PRECACHE list replaced.
 * @param {string} source
 * @param {string[]} files
 * @returns {string}
 */
export function renderServiceWorker(source, files) {
  if (!LIST_PATTERN.test(source)) throw new Error("sw.js has no PRECACHE:BEGIN / PRECACHE:END markers");
  const list = `const PRECACHE = [\n${files.map((file) => `  ${JSON.stringify(file)},\n`).join("")}];\n`;
  return source.replace(LIST_PATTERN, (_match, begin, end) => `${begin}${list}${end}`);
}

/**
 * What to do besides regenerating the list, for the console.
 * @param {string} source site/sw.js
 * @returns {string}
 */
export function releaseReminder(source) {
  const current = source.match(/const CACHE = ("[^"]*")/)?.[1] ?? "(not found)";
  return `Reminder: bump CACHE in site/sw.js (now ${current}) on every release. If sw.js stays byte-for-byte the same, installed copies never update.`;
}

function main(args) {
  const swPath = join(SITE, "sw.js");
  const current = readFileSync(swPath, "utf8");
  const files = buildPrecache();
  const next = renderServiceWorker(current, files);
  if (next === current) {
    console.log(`PRECACHE is up to date (${files.length} files).`);
    console.log(releaseReminder(current));
    return 0;
  }
  if (args.includes("--check")) {
    console.error("PRECACHE in site/sw.js is out of date; run: node scripts/update-precache.js");
    return 1;
  }
  writeFileSync(swPath, next);
  console.log(`PRECACHE updated (${files.length} files).`);
  console.log(releaseReminder(next));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
