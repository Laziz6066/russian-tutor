// The app has one name, "Rus tili", on every surface: the browser title, the
// iPhone home-screen label, the manifest and the screens. The old working
// name "Ruscha" must not come back as a name. (Words that merely contain it
// are not the name: "Ruscha javob yozing" and "Ruschasini yozing" say "in Russian".)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const SITE = join(import.meta.dirname, "..", "site");
const APP_NAME = "Rus tili";
const OLD_NAME = /\bRuscha\b(?! javob)/;
const TEXT_FILES = /\.(html|js|css|webmanifest)$/;

const read = (path) => readFileSync(join(SITE, path), "utf8");

/** All text files under site/ except the lesson content. */
function sourceFiles(dir = SITE) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "content" ? [] : sourceFiles(path);
    return TEXT_FILES.test(name) ? [path] : [];
  });
}

describe("one app name", () => {
  const indexHtml = read("index.html");
  const manifest = JSON.parse(read("manifest.webmanifest"));

  test("the browser title is the full name", () => {
    expect(indexHtml.match(/<title>([^<]*)<\/title>/)[1]).toBe("Rus tili \u2014 Yo'l");
  });

  test("the iPhone home-screen label is the short name", () => {
    expect(indexHtml).toContain(`<meta name="apple-mobile-web-app-title" content="${APP_NAME}" />`);
  });

  test("the manifest agrees: short name, and a full name that starts with it", () => {
    expect(manifest.short_name).toBe(APP_NAME);
    expect(manifest.name.startsWith(APP_NAME)).toBe(true);
    expect(manifest.name).toBe(indexHtml.match(/<title>([^<]*)<\/title>/)[1]);
  });

  test("the old name appears nowhere in the app's own files", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(40);
    const offenders = files.filter((file) => OLD_NAME.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  test("the exception for \"in Russian\" phrases is real, so the scan above is not trivially empty", () => {
    expect("Ruschasini yozing").not.toMatch(OLD_NAME);
    expect("Ruscha javob yozing\u2026").not.toMatch(OLD_NAME);
    expect("Ruscha").toMatch(OLD_NAME);
    expect("/* Ruscha: tokens */").toMatch(OLD_NAME);
  });
});
