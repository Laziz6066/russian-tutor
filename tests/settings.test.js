// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { exportBackup } from "../site/js/storage.js";
import { render } from "../site/js/ui/settings.js";
import { fakeApp, mount } from "./app-helpers.js";

/** A device that already finished onboarding, with an access code. */
const deviceState = () => ({
  ...emptyState(),
  xp: 5,
  settings: { onboarded: true, voiceOk: true, accessCode: "device-code" },
});
const backupWithXp = (xp) => exportBackup({ ...emptyState(), xp, lessons: { "2-1": { stars: 3 } } });

const buttonByText = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

function typeInto(field, value) {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Renders Settings, with the restore textarea filled and "Tiklash" pressed. */
function restoreWith(app, code) {
  const screen = mount(render(app));
  typeInto(screen.querySelector("#restore-code"), code);
  buttonByText(screen, "Tiklash").click();
  return screen;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe("restore from a backup code", () => {
  test("a bad code says 'Kod noto'g'ri' and never calls setState or go", () => {
    for (const bad of ["hello", "", "RT1:%%%", "RT1:" + btoa("not json")]) {
      const app = fakeApp({ state: deviceState() });
      const screen = restoreWith(app, bad);
      expect(screen.querySelector(".feedback").textContent).toBe("Kod noto'g'ri");
      expect(app.setState).not.toHaveBeenCalled();
      expect(app.go).not.toHaveBeenCalled();
    }
  });

  test("a good code only asks for confirmation; nothing changes until 'Ha, almashtirish'", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = restoreWith(app, backupWithXp(111));
    expect(screen.querySelector(".feedback").textContent).toContain("Davom etasizmi?");
    expect(app.setState).not.toHaveBeenCalled();
  });

  test("the confirmation is a group, and focus moves to 'Bekor qilish'", () => {
    const screen = restoreWith(fakeApp({ state: deviceState() }), backupWithXp(111));
    const card = screen.querySelector(".feedback .warn");
    expect(card.getAttribute("role")).toBe("group");
    expect(document.activeElement).toBe(buttonByText(screen, "Bekor qilish"));
  });

  test("'Ha, almashtirish' restores the progress and keeps this device's settings", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = restoreWith(app, backupWithXp(111));
    buttonByText(screen, "Ha, almashtirish").click();
    expect(app.setState).toHaveBeenCalledOnce();
    const next = app.setState.mock.calls[0][0];
    expect(next.xp).toBe(111);
    expect(next.lessons).toEqual({ "2-1": { stars: 3 } });
    expect(next.settings).toEqual({ onboarded: true, voiceOk: true, accessCode: "device-code" });
    expect(app.go).toHaveBeenCalledWith("settings", { restored: true }, { replace: true });
  });

  test("'Bekor qilish' closes the confirmation and changes nothing", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = restoreWith(app, backupWithXp(111));
    buttonByText(screen, "Bekor qilish").click();
    expect(screen.querySelector(".feedback").textContent).toBe("");
    expect(app.setState).not.toHaveBeenCalled();
  });

  test("editing the code after 'Tiklash' removes the confirmation, so the old code cannot be applied", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = restoreWith(app, backupWithXp(111));
    expect(buttonByText(screen, "Ha, almashtirish")).toBeDefined();
    typeInto(screen.querySelector("#restore-code"), backupWithXp(222));
    expect(screen.querySelector(".feedback").textContent).toBe("");
    expect(buttonByText(screen, "Ha, almashtirish")).toBeUndefined();
    expect(app.setState).not.toHaveBeenCalled();
  });

  test("after editing, 'Tiklash' confirms and restores what is on screen", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = restoreWith(app, backupWithXp(111));
    typeInto(screen.querySelector("#restore-code"), backupWithXp(222));
    buttonByText(screen, "Tiklash").click();
    buttonByText(screen, "Ha, almashtirish").click();
    expect(app.setState.mock.calls[0][0].xp).toBe(222);
  });

  test("editing also clears an old 'Kod noto'g'ri'", () => {
    const screen = restoreWith(fakeApp({ state: deviceState() }), "hello");
    expect(screen.querySelector(".feedback").textContent).toBe("Kod noto'g'ri");
    typeInto(screen.querySelector("#restore-code"), "RT1:");
    expect(screen.querySelector(".feedback").textContent).toBe("");
  });
});

describe("other settings", () => {
  test("the back button is the in-app back (no extra history entry)", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = mount(render(app));
    screen.querySelector('button[aria-label="Orqaga"]').click();
    expect(app.back).toHaveBeenCalledOnce();
    expect(app.go).not.toHaveBeenCalled();
  });

  test("the access code is saved trimmed through setState", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = mount(render(app));
    typeInto(screen.querySelector("#access-code"), "  abc123  ");
    buttonByText(screen, "Saqlash").click();
    expect(app.setState).toHaveBeenCalledOnce();
    expect(app.setState.mock.calls[0][0].settings).toEqual({ onboarded: true, voiceOk: true, accessCode: "abc123" });
  });

  test("the voice re-check opens the voice step with a way back to Settings", () => {
    const app = fakeApp({ state: deviceState() });
    const screen = mount(render(app));
    buttonByText(screen, "Ovozni qayta tekshirish").click();
    expect(app.go).toHaveBeenCalledWith("onboarding", { step: "voice", back: "settings" });
  });

  test("the backup code is shown and has no access code in it", () => {
    const screen = mount(render(fakeApp({ state: deviceState() })));
    const code = screen.querySelector('textarea[aria-label="Zaxira kodi"]').value;
    expect(code.startsWith("RT1:")).toBe(true);
    expect(atob(code.slice(4))).not.toContain("device-code");
  });
});
