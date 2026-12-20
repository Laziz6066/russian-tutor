// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";
import { soon } from "../site/js/ui/soon.js";
import { fakeApp, mount } from "./app-helpers.js";

describe("soon placeholder", () => {
  test("shows 'Tez orada' and both back controls use the in-app back", () => {
    const app = fakeApp();
    const screen = mount(soon("Dars").render(app));
    expect(screen.textContent).toContain("Tez orada");
    screen.querySelector('button[aria-label="Xaritaga qaytish"]').click();
    [...screen.querySelectorAll("button")].find((b) => b.textContent === "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalledTimes(2);
    expect(app.go).not.toHaveBeenCalled();
  });
});
