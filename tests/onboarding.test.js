// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { render } from "../site/js/ui/onboarding.js";
import { fakeApp, mount } from "./app-helpers.js";

vi.mock("../site/js/speech.js", () => ({
  speak: vi.fn(() => Promise.resolve()),
  hasRussianVoice: vi.fn(),
}));
const { speak, hasRussianVoice } = await import("../site/js/speech.js");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const buttonByText = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
const VOICE_STEP = { step: "voice" };

async function openVoiceStep({ voiceList, params = VOICE_STEP, app = fakeApp() }) {
  hasRussianVoice.mockResolvedValue(voiceList);
  const screen = mount(render(app, params));
  await flush();
  return { app, screen };
}

beforeEach(() => {
  document.body.replaceChildren();
  speak.mockClear();
  hasRussianVoice.mockReset();
});

describe("install step", () => {
  test("is the first screen in a normal browser tab; 'Keyin' leads to the voice check", async () => {
    hasRussianVoice.mockResolvedValue(true);
    const screen = mount(render(fakeApp(), {}));
    expect(screen.textContent).toContain("Ilovani bosh ekranga qo'shing");
    buttonByText(screen, "Keyin").click();
    await flush();
    expect(screen.textContent).toContain("Ovozni tekshiramiz");
  });
});

describe("voice check", () => {
  test("a phone with a Russian voice: Tinglash speaks 'Привет!', then 'Ha' sets voiceOk and opens the map", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: true });
    expect(screen.querySelector(".ask")).toBeNull();
    buttonByText(screen, "Tinglash").click();
    expect(speak).toHaveBeenCalledWith("Привет!");
    expect(screen.querySelector(".ask__q").textContent).toBe("Eshitdingizmi?");
    buttonByText(screen, "Ha").click();
    expect(app.setState.mock.calls[0][0].settings).toEqual({ onboarded: true, voiceOk: true, accessCode: "" });
    expect(app.go).toHaveBeenCalledWith("map", {}, { replace: true });
  });

  test("an empty voice list still offers 'Tinglash' and 'Eshitdingizmi?', next to the instructions", async () => {
    const { screen } = await openVoiceStep({ voiceList: false });
    expect(screen.querySelector(".warn__title").textContent).toBe("Rus ovozi topilmadi");
    buttonByText(screen, "Tinglash").click();
    expect(speak).toHaveBeenCalledWith("Привет!");
    expect(screen.querySelector(".ask__q").textContent).toBe("Eshitdingizmi?");
  });

  test("the first button reads 'Tinglash' until she has listened once, then 'Qayta tinglash'", async () => {
    const { screen } = await openVoiceStep({ voiceList: false });
    expect(buttonByText(screen, "Qayta tinglash")).toBeUndefined();
    expect(buttonByText(screen, "Tinglash")).toBeDefined();
    buttonByText(screen, "Tinglash").click();
    expect(buttonByText(screen, "Tinglash")).toBeUndefined();
    expect(buttonByText(screen, "Qayta tinglash")).toBeDefined();
  });

  test("an empty voice list but she hears Russian: 'Ha' sets voiceOk true (listening exercises stay)", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: false });
    buttonByText(screen, "Tinglash").click();
    buttonByText(screen, "Ha").click();
    expect(app.setState.mock.calls[0][0].settings.voiceOk).toBe(true);
    expect(app.go).toHaveBeenCalledWith("map", {}, { replace: true });
  });

  test("'Yo'q' shows the instructions and the warning; 'Keyinroq sozlayman' sets voiceOk false", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: true });
    buttonByText(screen, "Tinglash").click();
    buttonByText(screen, "Yo'q").click();
    expect(screen.querySelector(".warn__title").textContent).toBe("Rus ovozi topilmadi");
    expect(screen.textContent).toContain("o'qish topshiriqlari bilan almashtiriladi");
    expect(screen.querySelector(".ask")).toBeNull();
    buttonByText(screen, "Keyinroq sozlayman").click();
    expect(app.setState.mock.calls[0][0].settings).toEqual({ onboarded: true, voiceOk: false, accessCode: "" });
  });

  test("after 'Yo'q' the replay button speaks again and asks again", async () => {
    const { screen } = await openVoiceStep({ voiceList: true });
    buttonByText(screen, "Tinglash").click();
    buttonByText(screen, "Yo'q").click();
    speak.mockClear();
    buttonByText(screen, "Qayta tinglash").click();
    expect(speak).toHaveBeenCalledWith("Привет!");
    expect(screen.querySelector(".ask__q")).not.toBeNull();
  });

  test("the result is stored with the device's other settings (access code kept)", async () => {
    const state = { ...emptyState(), settings: { onboarded: false, voiceOk: null, accessCode: "kept" } };
    const { app, screen } = await openVoiceStep({ voiceList: true, app: fakeApp({ state }) });
    buttonByText(screen, "Tinglash").click();
    buttonByText(screen, "Ha").click();
    expect(app.setState.mock.calls[0][0].settings.accessCode).toBe("kept");
  });
});

describe("voice check opened from Settings", () => {
  const FROM_SETTINGS = { step: "voice", back: "settings" };

  test("finishing returns with the in-app back, not a new history entry", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: true, params: FROM_SETTINGS });
    buttonByText(screen, "Tinglash").click();
    buttonByText(screen, "Ha").click();
    expect(app.back).toHaveBeenCalledWith("settings");
    expect(app.go).not.toHaveBeenCalled();
  });

  test("'Keyinroq sozlayman' also goes back", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: false, params: FROM_SETTINGS });
    buttonByText(screen, "Keyinroq sozlayman").click();
    expect(app.setState.mock.calls[0][0].settings.voiceOk).toBe(false);
    expect(app.back).toHaveBeenCalledWith("settings");
  });

  test("the back link in the header goes back too", async () => {
    const { app, screen } = await openVoiceStep({ voiceList: true, params: FROM_SETTINGS });
    screen.querySelector(".back-link").click();
    expect(app.back).toHaveBeenCalledWith("settings");
    expect(app.setState).not.toHaveBeenCalled();
  });
});

describe("brand", () => {
  test("the welcome screen names the app \"Rus tili\"", () => {
    const screen = mount(render(fakeApp()));
    expect(screen.querySelector(".hero__brand").textContent).toBe("Rus tili");
  });
});
