// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { canRecognize, recognizeOnce } from "../site/js/speech.js";
import { answer, appWith, fakeWorker, field, openTutor, sendButton, tick, type, visible } from "./tutor-helpers.js";

vi.mock("../site/js/speech.js", () => ({
  speak: vi.fn(() => Promise.resolve()),
  canRecognize: vi.fn(() => false),
  recognizeOnce: vi.fn(),
  hasRussianVoice: vi.fn(),
}));

beforeEach(() => {
  document.body.replaceChildren();
  canRecognize.mockReturnValue(false);
});

describe("the message box", () => {
  test("the phone's keyboard is the default: a 16px-class field with the right language, limited to 800 characters", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    const box = field(screen);
    expect(box.tagName).toBe("TEXTAREA");
    expect(box.getAttribute("lang")).toBe("uz");
    expect(box.getAttribute("maxlength")).toBe("800");
    expect(box.readOnly).toBe(false);
    expect(box.hasAttribute("inputmode")).toBe(false);
    expect(visible(screen, ".kbd")).toHaveLength(0);
  });

  test("Yuborish is off for an empty box", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    expect(sendButton(screen).disabled).toBe(true);
    type(field(screen), "   ");
    expect(sendButton(screen).disabled).toBe(true);
    type(field(screen), "ha");
    expect(sendButton(screen).disabled).toBe(false);
  });

  test("the switch opens the on-screen Russian keys: the box is read-only with inputmode none, and keys type into it", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    const toggle = visible(screen, "button[aria-label='Rus klaviaturasi']")[0];
    toggle.click();
    const box = visible(screen, "textarea.tinput__field")[0];
    expect(box.readOnly).toBe(true);
    expect(box.getAttribute("inputmode")).toBe("none");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    const key = (label) => [...visible(screen, ".kbd__key")].find((el) => el.textContent === label);
    key("п").click();
    key("р").click();
    key("и").click();
    key("Probel").click();
    key("в").click();
    expect(box.value).toBe("при в");
    visible(screen, ".kbd__key--back")[0].click();
    expect(box.value).toBe("при ");

    toggle.click();
    expect(box.readOnly).toBe(false);
    expect(box.hasAttribute("inputmode")).toBe(false);
    expect(visible(screen, ".kbd")).toHaveLength(0);
  });

  test("the box takes at most 800 characters and shows a counter near the limit", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    const count = () => visible(screen, ".tinput__count")[0];
    type(field(screen), "а".repeat(650));
    expect(count()).toBeUndefined();
    type(field(screen), "а".repeat(720));
    expect(count().textContent).toBe("720 / 800");
    type(field(screen), "а".repeat(900));
    expect(field(screen).value).toHaveLength(800);
    expect(count().textContent).toBe("800 / 800");
  });

  test("the on-screen keys stop at 800 characters", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    type(field(screen), "а".repeat(799));
    visible(screen, "button[aria-label='Rus klaviaturasi']")[0].click();
    const key = [...visible(screen, ".kbd__key")].find((el) => el.textContent === "б");
    key.click();
    key.click();
    expect(field(screen).value).toHaveLength(800);
  });

  test("Enter sends, Shift+Enter does not", async () => {
    const worker = fakeWorker(answer.text("Ha."));
    const screen = openTutor(appWith({ passed: [1] }), worker);
    type(field(screen), "salom");
    field(screen).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
    await tick();
    expect(worker.fetchFn).not.toHaveBeenCalled();
    field(screen).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalledTimes(1));
  });

  test("a message longer than the limit can never be sent", async () => {
    const worker = fakeWorker(answer.text("Ha."));
    const screen = openTutor(appWith({ passed: [1] }), worker);
    type(field(screen), "x".repeat(800));
    sendButton(screen).click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalled());
    expect(worker.bodies()[0].messages[0].content.length).toBeLessThanOrEqual(800);
  });
});

describe("the microphone", () => {
  const micButton = (screen) => visible(screen, "button[aria-label='Gapirish']")[0];

  test("there is no microphone button where the browser cannot recognise speech", () => {
    canRecognize.mockReturnValue(false);
    expect(micButton(openTutor(appWith({ passed: [1] }), fakeWorker()))).toBeUndefined();
  });

  test("the heard words are added to the box", async () => {
    canRecognize.mockReturnValue(true);
    recognizeOnce.mockResolvedValueOnce("добрый день");
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    type(field(screen), "Привет,");
    micButton(screen).click();
    await vi.waitFor(() => expect(field(screen).value).toBe("Привет, добрый день"));
    expect(micButton(screen).getAttribute("aria-pressed")).toBe("false");
  });

  test("a timeout is a gentle 'try again', not a hard error", async () => {
    canRecognize.mockReturnValue(true);
    recognizeOnce.mockRejectedValueOnce(new Error("timeout"));
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    micButton(screen).click();
    await vi.waitFor(() => expect(visible(screen, ".tinput__status")[0].textContent).toBe("Eshitilmadi. Qayta urinib ko'ring."));
    expect(visible(screen, ".tnote--error")).toHaveLength(0);
    expect(field(screen).value).toBe("");
  });

  test("a refused permission says so, and nothing is heard says so", async () => {
    canRecognize.mockReturnValue(true);
    recognizeOnce.mockRejectedValueOnce(new Error("not-allowed")).mockResolvedValueOnce("");
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    micButton(screen).click();
    await vi.waitFor(() => expect(visible(screen, ".tinput__status")[0].textContent).toContain("ruxsat berilmagan"));
    micButton(screen).click();
    await vi.waitFor(() => expect(visible(screen, ".tinput__status")[0].textContent).toBe("Hech narsa eshitilmadi. Qayta urinib ko'ring."));
  });
});
