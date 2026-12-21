// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { TUTOR_ERRORS_UZ } from "../site/js/tutor-client.js";
import { createTutorScreen } from "../site/js/ui/tutor.js";
import { mount } from "./app-helpers.js";
import { CODE, WORKER, answer, appWith, byText, fakeWorker, field, openTutor, say, tick, visible } from "./tutor-helpers.js";

vi.mock("../site/js/speech.js", () => ({
  speak: vi.fn(() => Promise.resolve()),
  canRecognize: vi.fn(() => false),
  recognizeOnce: vi.fn(),
  hasRussianVoice: vi.fn(),
}));

const OPENING = "RU: Здравствуйте! Как вас зовут?\nUZ: Salom! Ismingiz nima?\nFIX: -";

beforeEach(() => {
  document.body.replaceChildren();
});

describe("while the Worker is not set up", () => {
  test("the screen says so in Uzbek and sends nothing", () => {
    const app = appWith();
    const worker = fakeWorker();
    const screen = openTutor(app, worker, { workerUrl: "" });

    expect(screen.textContent).toContain(TUTOR_ERRORS_UZ.not_configured);
    expect(screen.querySelector("textarea")).toBeNull();
    expect(screen.querySelector("input")).toBeNull();
    expect(worker.fetchFn).not.toHaveBeenCalled();
  });

  test("it does not ask for the code first, and the way back works", () => {
    const app = appWith({ code: "" });
    const screen = openTutor(app, null, { workerUrl: "  " });

    expect(screen.querySelector("#tutor-code")).toBeNull();
    byText(screen, "button", "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalledTimes(1);
    expect(app.setState).not.toHaveBeenCalled();
  });

  test("the title is Ustoz and the back arrow leaves the screen", () => {
    const app = appWith();
    const screen = openTutor(app, null, { workerUrl: "" });
    expect(screen.querySelector("h1").textContent).toBe("Ustoz");
    screen.querySelector("button[aria-label='Orqaga']").click();
    expect(app.back).toHaveBeenCalledTimes(1);
  });
});

describe("the access code", () => {
  test("without a saved code the screen shows the code form and no chat", () => {
    const screen = openTutor(appWith({ code: "" }), fakeWorker());
    expect(screen.querySelector("#tutor-code")).not.toBeNull();
    expect(screen.querySelector("textarea")).toBeNull();
    expect(screen.querySelector("[role='tablist']")).toBeNull();
  });

  test("an empty code is not saved", () => {
    const app = appWith({ code: "" });
    const screen = openTutor(app, fakeWorker());
    screen.querySelector("#tutor-code").value = "   ";
    byText(screen, "button", "Saqlash").click();
    expect(app.setState).not.toHaveBeenCalled();
    expect(screen.querySelector("[role='alert']").textContent).toBe("Kodni kiriting.");
  });

  test("a code is saved trimmed, nothing else of the progress changes, and the chat opens", () => {
    const app = appWith({ code: "" });
    const before = app.state;
    const screen = openTutor(app, fakeWorker());
    screen.querySelector("#tutor-code").value = "  yangi-kod ";
    byText(screen, "button", "Saqlash").click();

    expect(app.setState).toHaveBeenCalledTimes(1);
    expect(app.state.settings.accessCode).toBe("yangi-kod");
    expect(app.state.lessons).toBe(before.lessons);
    expect(app.state.xp).toBe(before.xp);
    expect(screen.querySelector("#tutor-code")).toBeNull();
    expect(screen.querySelector("[role='tablist']")).not.toBeNull();
  });

  test("a saved code goes straight to the chat and is never put in the address", async () => {
    const worker = fakeWorker(answer.text(OPENING));
    const screen = openTutor(appWith(), worker);
    expect(screen.querySelector("#tutor-code")).toBeNull();
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalled());
    expect(worker.fetchFn.mock.calls[0][0]).toBe(`${WORKER}/chat`);
    expect(worker.fetchFn.mock.calls[0][0]).not.toContain(CODE);
    expect(worker.bodies()[0].code).toBe(CODE);
  });

  test("a wrong code brings the form back, filled with the code, with the error text", async () => {
    const worker = fakeWorker(answer.status(401));
    const screen = openTutor(appWith({ passed: [1] }), worker);
    say(screen, "Салом");
    await vi.waitFor(() => expect(screen.querySelector("#tutor-code")).not.toBeNull());

    expect(screen.querySelector("[role='alert']").textContent).toBe(TUTOR_ERRORS_UZ.code);
    expect(screen.querySelector("#tutor-code").value).toBe(CODE);
  });

  test("after a corrected code the chat is back with her message in the box, and the new code is used", async () => {
    const app = appWith({ passed: [1] });
    const worker = fakeWorker(answer.status(401), answer.text("Привет! Отлично."));
    const screen = openTutor(app, worker);
    say(screen, "Салом, спасибо");
    await vi.waitFor(() => expect(screen.querySelector("#tutor-code")).not.toBeNull());

    screen.querySelector("#tutor-code").value = "tuzatilgan";
    byText(screen, "button", "Saqlash").click();
    expect(app.state.settings.accessCode).toBe("tuzatilgan");
    expect(field(screen).value).toBe("Салом, спасибо");

    visible(screen, ".tinput__send")[0].click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalledTimes(2));
    expect(worker.bodies()[1].code).toBe("tuzatilgan");
    expect(worker.bodies()[1].messages).toEqual([{ role: "user", content: "Салом, спасибо" }]);
  });

  test("a wrong code while a scene opens: after the corrected code the choice is back, without the old error", async () => {
    const worker = fakeWorker(answer.status(401));
    const screen = openTutor(appWith(), worker);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(screen.querySelector("#tutor-code")).not.toBeNull());

    byText(screen, "button", "Saqlash").click();

    expect(screen.querySelector("#tutor-code")).toBeNull();
    expect(visible(screen, ".tlevel").length).toBeGreaterThan(0);
    expect(visible(screen, ".tpick [role='alert']")).toHaveLength(0);
    expect(visible(screen, ".tlevel[aria-pressed='true']")).toHaveLength(1);
  });

  test("the code never reaches the page text or the console", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const worker = fakeWorker(answer.status(401));
    const screen = openTutor(appWith({ passed: [1] }), worker);
    say(screen, "Салом");
    await vi.waitFor(() => expect(screen.querySelector("#tutor-code")).not.toBeNull());

    expect(screen.textContent).not.toContain(CODE);
    expect(JSON.stringify([errors.mock.calls, logs.mock.calls])).not.toContain(CODE);
    errors.mockRestore();
    logs.mockRestore();
  });
});

describe("the two tabs", () => {
  test("the tabs are Sahna and Savol berish; the scene tab is first when a scene is open to her", () => {
    const screen = openTutor(appWith(), fakeWorker());
    const tabs = [...screen.querySelectorAll("[role='tab']")];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Sahna", "Savol berish"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  });

  test("with no finished level the screen opens on the question tab", () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker());
    expect(byText(screen, "[role='tab']", "Savol berish").getAttribute("aria-selected")).toBe("true");
    expect(visible(screen, "textarea.tinput__field")).toHaveLength(1);
  });

  test("switching tabs shows the other panel and keeps the first chat", async () => {
    const worker = fakeWorker(answer.text(OPENING));
    const screen = openTutor(appWith(), worker);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(screen.textContent).toContain("Здравствуйте!"));

    byText(screen, "[role='tab']", "Savol berish").click();
    expect(visible(screen, ".tcard")).toHaveLength(0);
    expect(field(screen).getAttribute("lang")).toBe("uz");

    byText(screen, "[role='tab']", "Sahna").click();
    expect(visible(screen, ".tcard")).toHaveLength(1);
    expect(field(screen).getAttribute("lang")).toBe("ru");
  });
});

describe("choosing a scene", () => {
  test("lists only the finished levels 2..10, the newest first and already chosen", () => {
    const screen = openTutor(appWith({ passed: [1, 2, 3] }), fakeWorker());
    const buttons = [...screen.querySelectorAll(".tlevel")];
    expect(buttons.map((b) => b.querySelector(".tlevel__uz").textContent)).toEqual(["Bekat 3", "Bekat 2"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(buttons[1].querySelector(".tlevel__ru").textContent).toBe("Станция 2");
  });

  test("tapping a station chooses it and the scene starts with that level and START", async () => {
    const worker = fakeWorker(answer.text(OPENING));
    const screen = openTutor(appWith({ passed: [1, 2, 3] }), worker);
    screen.querySelectorAll(".tlevel")[1].click();
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalledTimes(1));

    const [body] = worker.bodies();
    expect(body.mode).toBe("scene");
    expect(body.levelId).toBe(2);
    expect(body.messages).toEqual([{ role: "user", content: "START" }]);
  });

  test("with no finished level 2..10 a short message points back to the map, and Savol berish still works", () => {
    const app = appWith({ passed: [1] });
    const screen = openTutor(app, fakeWorker());
    byText(screen, "[role='tab']", "Sahna").click();
    expect(screen.querySelector(".tlevel")).toBeNull();
    expect(visible(screen, ".tpick__empty")[0].textContent).toContain("2-bekat");
    byText(screen, "button", "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalledTimes(1);
  });

  test("a closed level that has stars from a backup is not offered", () => {
    const app = appWith({ passed: [1, 2] });
    app.levels[1] = { ...app.levels[1], approved: false };
    const screen = openTutor(app, fakeWorker());
    expect(screen.querySelector(".tlevel")).toBeNull();
  });
});

describe("the dev override of the Worker address", () => {
  function startScene(location) {
    const worker = fakeWorker(answer.text(OPENING));
    const screen = mount(createTutorScreen(appWith({ passed: [1, 2] }), { fetchFn: worker.fetchFn, location }));
    return { worker, screen };
  }

  test("with ?dev=1 on localhost the local Worker is called and the unfinished level 3 is offered too", async () => {
    const { worker, screen } = startScene({ hostname: "localhost", search: "?dev=1&worker=http://localhost:8787" });
    expect([...screen.querySelectorAll(".tlevel__uz")].map((el) => el.textContent)).toEqual(["Bekat 3", "Bekat 2"]);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalled());
    expect(worker.fetchFn.mock.calls[0][0]).toBe("http://localhost:8787/chat");
  });

  test("without ?dev=1 the parameter is ignored: the configured (empty) address means not set up", async () => {
    const { worker, screen } = startScene({ hostname: "localhost", search: "?worker=http://localhost:8787" });
    await tick();
    expect(screen.textContent).toContain(TUTOR_ERRORS_UZ.not_configured);
    expect(worker.fetchFn).not.toHaveBeenCalled();
  });

  test("a non-local address in ?worker= is ignored even with ?dev=1", async () => {
    const { worker, screen } = startScene({ hostname: "localhost", search: "?dev=1&worker=https://evil.example.com" });
    expect(screen.textContent).toContain(TUTOR_ERRORS_UZ.not_configured);
    expect(worker.fetchFn).not.toHaveBeenCalled();
  });
});
