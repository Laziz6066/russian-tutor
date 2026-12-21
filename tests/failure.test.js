// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vitest";
import { FAILURE_TEXT, failureCard } from "../site/js/ui/failure.js";

describe("failureCard", () => {
  test("a load failure talks about the connection", () => {
    const card = failureCard("load", () => {});
    expect(card.textContent).toContain("Yuklab bo'lmadi");
    expect(card.textContent).toContain("Internetni tekshiring");
  });

  test("a crash does not blame the internet", () => {
    const card = failureCard("crash", () => {});
    expect(card.textContent).toContain("Xatolik yuz berdi");
    expect(card.textContent).toContain("Qayta urinib ko'ring.");
    expect(card.textContent).not.toContain("Internet");
  });

  test("both texts use the ASCII apostrophe", () => {
    for (const { title, text } of Object.values(FAILURE_TEXT)) {
      expect(title + text).not.toMatch(/[\u02bb\u02bc\u2018\u2019]/);
    }
  });

  test("the retry button calls back", () => {
    const retry = vi.fn();
    const card = failureCard("crash", retry);
    const button = card.querySelector("button");
    expect(button.textContent).toBe("Qayta urinish");
    button.click();
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe("brand", () => {
  test("the failure card names the app \"Rus tili\"", () => {
    expect(failureCard("load", () => {}).querySelector(".hero__brand").textContent).toBe("Rus tili");
  });
});
