// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vitest";
import { h, s } from "../site/js/ui/dom.js";

const EVIL_MARKUP = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

describe("h(): data stays text", () => {
  test("markup in a string child is shown as text, never parsed", () => {
    const p = h("p", {}, EVIL_MARKUP);
    expect(p.textContent).toBe(EVIL_MARKUP);
    expect(p.children).toHaveLength(0);
    expect(p.querySelector("img")).toBeNull();
    expect(p.querySelector("script")).toBeNull();
  });

  test("the props argument may be left out", () => {
    const p = h("p", "<b>x</b>");
    expect(p.textContent).toBe("<b>x</b>");
    expect(p.children).toHaveLength(0);
  });

  test("numbers, nested arrays and elements are appended; null/false/true are skipped", () => {
    const el = h("div", {}, 1, ["a", [h("i", {}, "b")]], null, undefined, false, true);
    expect(el.textContent).toBe("1ab");
    expect(el.querySelector("i")).not.toBeNull();
  });

  test("markup in an attribute value stays inside the attribute", () => {
    const el = h("div", { title: EVIL_MARKUP, "aria-label": EVIL_MARKUP });
    expect(el.getAttribute("title")).toBe(EVIL_MARKUP);
    expect(el.children).toHaveLength(0);
  });

  test("SVG text is text too", () => {
    const text = s("text", {}, EVIL_MARKUP);
    expect(text.textContent).toBe(EVIL_MARKUP);
    expect(text.children).toHaveLength(0);
  });

  test("class, dataset, style objects and value work", () => {
    const input = h("input", { class: "a b", dataset: { x: "1" }, style: { "--p": 0.5 }, value: "hi" });
    expect(input.className).toBe("a b");
    expect(input.dataset.x).toBe("1");
    expect(input.style.getPropertyValue("--p")).toBe("0.5");
    expect(input.value).toBe("hi");
  });
});

describe("h(): event handlers", () => {
  test("a function is attached as a listener", () => {
    const onclick = vi.fn();
    h("button", { onclick }).click();
    expect(onclick).toHaveBeenCalledOnce();
  });

  test("a string handler would become an inline script, so it throws", () => {
    expect(() => h("button", { onclick: "alert(1)" })).toThrow(TypeError);
    expect(() => h("img", { onerror: "alert(1)" })).toThrow(TypeError);
    expect(() => h("div", { onmouseover: EVIL_MARKUP })).toThrow(TypeError);
    expect(() => s("rect", { onload: "alert(1)" })).toThrow(TypeError);
  });

  test("an empty handler (null, undefined, false) is just skipped", () => {
    const el = h("button", { onclick: null, onfocus: undefined, onblur: false });
    expect(el.getAttributeNames()).toEqual([]);
  });
});

describe("h(): URL attributes", () => {
  const UNSAFE = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "  javascript:alert(1)",
    "\n\t javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    "\u0000 javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "DATA:text/html;base64,PHNjcmlwdD4=",
    "vbscript:msgbox(1)",
    " VBScript:msgbox(1)",
  ];

  test.each(["href", "src", "action", "formaction"])("%s rejects javascript:, data: and vbscript:", (name) => {
    for (const value of UNSAFE) {
      expect(() => h("a", { [name]: value }), `${name}=${JSON.stringify(value)}`).toThrow(TypeError);
    }
  });

  test("xlink:href on SVG is checked as well", () => {
    expect(() => s("use", { "xlink:href": "javascript:alert(1)" })).toThrow(TypeError);
    expect(() => s("a", { href: "data:image/svg+xml,<svg/>" })).toThrow(TypeError);
  });

  test("srcdoc is never allowed", () => {
    expect(() => h("iframe", { srcdoc: "<p>x</p>" })).toThrow(TypeError);
  });

  test("the prop name is checked in any letter case (setAttribute lowercases it)", () => {
    expect(() => h("a", { HREF: "javascript:alert(1)" })).toThrow(TypeError);
    expect(() => h("a", { Href: "data:text/html,<p>x</p>" })).toThrow(TypeError);
    expect(() => h("img", { SRC: "vbscript:msgbox(1)" })).toThrow(TypeError);
    expect(() => h("iframe", { SrcDoc: "<p>x</p>" })).toThrow(TypeError);
    expect(() => s("use", { "XLINK:HREF": "javascript:alert(1)" })).toThrow(TypeError);
    expect(() => s("use", { "xlink:Href": "javascript:alert(1)" })).toThrow(TypeError);
  });

  test("safe values under an upper-case name still work", () => {
    expect(h("a", { HREF: "https://example.com/" }).getAttribute("href")).toBe("https://example.com/");
  });

  test("ordinary links and addresses are fine", () => {
    for (const value of ["https://example.com/a?b=c", "http://localhost:8080/", "#top", "/path/x", "page.html", "mailto:a@b.uz", "tel:+998901234567"]) {
      expect(h("a", { href: value }).getAttribute("href")).toBe(value);
    }
    expect(h("img", { src: "icons/icon-192.png" }).getAttribute("src")).toBe("icons/icon-192.png");
  });

  test("the words javascript: in text or in non-URL attributes are harmless", () => {
    expect(h("p", {}, "javascript:alert(1)").textContent).toBe("javascript:alert(1)");
    expect(h("p", { title: "javascript:alert(1)" }).getAttribute("title")).toBe("javascript:alert(1)");
  });

  test("an unsafe value is not half-applied: the error comes before the element is used", () => {
    expect(() => h("a", { href: "javascript:alert(1)" }, "click")).toThrow(/href/);
  });
});
