// A guard for the day the site is connected to the tutor Worker: the address
// in site/js/config.js has to be a bare https origin that the page's
// Content-Security-Policy lets it call. A wrong value would not break a test
// anywhere else, it would only make the tutor fail on the learner's phone.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, test } from "vitest";
import { WORKER_URL } from "../site/js/config.js";

const INDEX_HTML = join(import.meta.dirname, "..", "site", "index.html");

/** A made-up Worker address of the expected shape. */
const EXAMPLE = "https://russian-tutor.example.workers.dev";

/** The connect-src of the real page, as the examples below need it. */
const PAGE_SOURCES = ["'self'", "https://*.workers.dev", "http://localhost:8787", "http://127.0.0.1:8787"];

/**
 * The connect-src sources of the Content-Security-Policy meta tag of a page.
 * @param {string} html
 * @returns {string[]} empty when the page has no policy or no connect-src
 */
function connectSources(html) {
  const window = new Window({
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  window.document.write(html);
  const policy = window.document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? "";
  const directives = policy.split(";").map((part) => part.trim().split(/\s+/));
  return directives.find(([name]) => name === "connect-src")?.slice(1) ?? [];
}

/** "https://*.workers.dev" or "https://*.workers.dev:8443": scheme, domain, port. */
const WILDCARD_SOURCE = /^([a-z][a-z0-9+.-]*:)\/\/\*\.([a-z0-9.-]+)(?::(\d+))?$/;

/**
 * Does one connect-src source allow an https origin? Only two shapes count:
 * the origin itself, and `scheme://*.domain[:port]`, which covers every
 * subdomain of the domain at any depth but not the domain itself. Anything
 * else ('self', a bare scheme, a source with a path) allows nothing here, so
 * the guard can only be too strict, never too loose.
 * @param {string} source
 * @param {URL} target a parsed https address
 * @returns {boolean}
 */
function sourceAllows(source, target) {
  if (source === target.origin) return true;
  const wildcard = WILDCARD_SOURCE.exec(source.toLowerCase());
  if (wildcard === null) return false;
  const [, scheme, domain, port = ""] = wildcard;
  // An https address on its default port has an empty `port`.
  const sourcePort = port === "443" ? "" : port;
  return scheme === target.protocol && target.hostname.endsWith(`.${domain}`) && sourcePort === target.port;
}

/**
 * Why a Worker address must not be shipped, or null when it may.
 * @param {unknown} url the value of WORKER_URL
 * @param {string[]} sources the connect-src sources of the page
 * @returns {string | null}
 */
function workerUrlProblem(url, sources) {
  if (typeof url !== "string") return "not a string";
  if (url === "") return null;
  if (!URL.canParse(url)) return "not a URL";
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") return "not https";
  if (parsed.username !== "" || parsed.password !== "") return "has credentials";
  if (parsed.pathname !== "/") return "has a path";
  if (parsed.search !== "") return "has a query";
  if (parsed.hash !== "") return "has a hash";
  if (url !== parsed.origin) return "not written as its origin";
  return sources.some((source) => sourceAllows(source, parsed)) ? null : "origin not in connect-src";
}

describe("connectSources", () => {
  const page = (policy) => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}" /></head><body></body></html>`;

  test("returns the sources of connect-src and nothing of the other directives", () => {
    const html = page("default-src 'self'; connect-src 'self' https://*.workers.dev http://localhost:8787; img-src 'self' data:");

    expect(connectSources(html)).toEqual(["'self'", "https://*.workers.dev", "http://localhost:8787"]);
  });

  test("survives line breaks and repeated spaces inside the policy", () => {
    const html = page("default-src 'self';\n   connect-src   'self'\n https://api.example.org ;");

    expect(connectSources(html)).toEqual(["'self'", "https://api.example.org"]);
  });

  test("is empty when the policy has no connect-src", () => {
    expect(connectSources(page("default-src 'self'; img-src 'self'"))).toEqual([]);
  });

  test("is empty when the page has no policy", () => {
    expect(connectSources("<!doctype html><html><head></head><body></body></html>")).toEqual([]);
  });
});

describe("workerUrlProblem", () => {
  test("an empty address is fine: the site is not connected yet", () => {
    expect(workerUrlProblem("", PAGE_SOURCES)).toBeNull();
    expect(workerUrlProblem("", [])).toBeNull();
  });

  test("a bare https origin under the wildcard source is fine", () => {
    expect(workerUrlProblem(EXAMPLE, PAGE_SOURCES)).toBeNull();
  });

  test("the wildcard source matches any subdomain depth", () => {
    expect(workerUrlProblem("https://tutor.workers.dev", PAGE_SOURCES)).toBeNull();
    expect(workerUrlProblem("https://a.b.c.workers.dev", PAGE_SOURCES)).toBeNull();
  });

  test("a value that is not a string is a problem", () => {
    expect(workerUrlProblem(undefined, PAGE_SOURCES)).toBe("not a string");
    expect(workerUrlProblem(null, PAGE_SOURCES)).toBe("not a string");
    expect(workerUrlProblem(new URL(EXAMPLE), PAGE_SOURCES)).toBe("not a string");
  });

  test("a value that does not parse as a URL is a problem", () => {
    expect(workerUrlProblem("not a url", PAGE_SOURCES)).toBe("not a URL");
    expect(workerUrlProblem("russian-tutor.example.workers.dev", PAGE_SOURCES)).toBe("not a URL");
  });

  test("plain http is a problem, also for an address the policy lists", () => {
    expect(workerUrlProblem("http://russian-tutor.example.workers.dev", PAGE_SOURCES)).toBe("not https");
    expect(workerUrlProblem("http://localhost:8787", PAGE_SOURCES)).toBe("not https");
  });

  test("credentials in the address are a problem", () => {
    expect(workerUrlProblem("https://user:secret@russian-tutor.example.workers.dev", PAGE_SOURCES)).toBe("has credentials");
    expect(workerUrlProblem("https://user@russian-tutor.example.workers.dev", PAGE_SOURCES)).toBe("has credentials");
  });

  test("a path is a problem: the client adds /chat itself", () => {
    expect(workerUrlProblem(`${EXAMPLE}/chat`, PAGE_SOURCES)).toBe("has a path");
    expect(workerUrlProblem(`${EXAMPLE}/chat/`, PAGE_SOURCES)).toBe("has a path");
  });

  test("a query or a hash is a problem", () => {
    expect(workerUrlProblem(`${EXAMPLE}?dev=1`, PAGE_SOURCES)).toBe("has a query");
    expect(workerUrlProblem(`${EXAMPLE}#top`, PAGE_SOURCES)).toBe("has a hash");
  });

  test.each([
    ["a trailing slash", `${EXAMPLE}/`],
    ["an empty query", `${EXAMPLE}?`],
    ["an empty hash", `${EXAMPLE}#`],
    ["the default port", `${EXAMPLE}:443`],
    ["capital letters in the host", "https://Russian-Tutor.example.workers.dev"],
    ["a space in front", ` ${EXAMPLE}`],
    ["a line break at the end", `${EXAMPLE}\n`],
  ])("%s is a problem: the address must be written exactly as its origin", (_name, url) => {
    expect(workerUrlProblem(url, PAGE_SOURCES)).toBe("not written as its origin");
  });

  test.each([
    ["another site", "https://example.com"],
    ["the wildcard's own domain", "https://workers.dev"],
    ["a domain that only ends like the wildcard's", "https://evil-workers.dev"],
    ["the wildcard's domain as a subdomain of another", "https://workers.dev.example.com"],
    ["a port the source does not name", `${EXAMPLE}:8443`],
  ])("%s is a problem: the page may not call it", (_name, url) => {
    expect(workerUrlProblem(url, PAGE_SOURCES)).toBe("origin not in connect-src");
  });

  test("an exact origin among the sources allows that origin only", () => {
    const sources = ["'self'", "https://api.example.org"];

    expect(workerUrlProblem("https://api.example.org", sources)).toBeNull();
    expect(workerUrlProblem("https://other.example.org", sources)).toBe("origin not in connect-src");
    expect(workerUrlProblem("https://sub.api.example.org", sources)).toBe("origin not in connect-src");
  });

  test("a wildcard source with a port allows that port only", () => {
    const sources = ["https://*.workers.dev:8443"];

    expect(workerUrlProblem(`${EXAMPLE}:8443`, sources)).toBeNull();
    expect(workerUrlProblem(EXAMPLE, sources)).toBe("origin not in connect-src");
  });

  test("a wildcard source of another scheme does not allow an https address", () => {
    expect(workerUrlProblem(EXAMPLE, ["http://*.workers.dev"])).toBe("origin not in connect-src");
  });

  test("'self' alone or no source at all allows nothing", () => {
    expect(workerUrlProblem(EXAMPLE, ["'self'"])).toBe("origin not in connect-src");
    expect(workerUrlProblem(EXAMPLE, [])).toBe("origin not in connect-src");
  });
});

describe("the real page and the real address", () => {
  const sources = connectSources(readFileSync(INDEX_HTML, "utf8"));

  test("the page's policy has room for a Worker address", () => {
    expect(workerUrlProblem(EXAMPLE, sources)).toBeNull();
  });

  test("WORKER_URL is empty or an address the page may call", () => {
    expect(workerUrlProblem(WORKER_URL, sources)).toBeNull();
  });
});
