// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { TUTOR_ERRORS_UZ } from "../site/js/tutor-client.js";
import { canRecognize, speak } from "../site/js/speech.js";
import { answer, appWith, byText, fakeWorker, field, openTutor, say, sendButton, streams, tick, visible } from "./tutor-helpers.js";

vi.mock("../site/js/speech.js", () => ({
  speak: vi.fn(() => Promise.resolve()),
  canRecognize: vi.fn(() => false),
  recognizeOnce: vi.fn(),
  hasRussianVoice: vi.fn(),
}));

const OPENING = "RU: Здравствуйте! Как вас зовут?\nUZ: Salom! Ismingiz nima?\nFIX: -";
const SECOND = "RU: Очень приятно!\nUZ: Juda yoqimli!\nFIX: Aytish kerak: «Меня зовут Мадина».";
const SUMMARY_REPLY = "RU: Всего доброго!\nUZ: Xayr!\nFIX: -\n\nSUMMARY: Yaxshi ish qildingiz!\n- Salomlashishni takrorlang.\n- «Меня зовут» ni ishlating.";

beforeEach(() => {
  document.body.replaceChildren();
  canRecognize.mockReturnValue(false);
});

/** Opens the scene tab at level 2 and waits for the opening line. */
async function startedScene(worker, app = appWith()) {
  const screen = openTutor(app, worker);
  byText(screen, "button", "Boshlash").click();
  await vi.waitFor(() => expect(visible(screen, ".tcard")).toHaveLength(1));
  return screen;
}

const cards = (screen) => visible(screen, ".tcard");
/** Finished answers: the bubble that still waits for its text is not one. */
const replies = (screen) => visible(screen, ".tmsg--bot").filter((el) => !el.classList.contains("tmsg--waiting"));

describe("a scene", () => {
  test("the opening line is a card: RU with a speaker, UZ, and no FIX line when it is '-'; START is not shown", async () => {
    const screen = await startedScene(fakeWorker(answer.text(OPENING)));
    const [card] = cards(screen);

    expect(card.querySelector(".tcard__ru").textContent).toBe("Здравствуйте! Как вас зовут?");
    expect(card.querySelector(".tcard__ru").getAttribute("lang")).toBe("ru");
    expect(card.querySelector(".tcard__uz").textContent).toBe("Salom! Ismingiz nima?");
    expect(card.querySelector(".tcard__fix")).toBeNull();
    expect(card.querySelector("button.speaker")).not.toBeNull();
    expect(screen.textContent).not.toContain("START");
    expect(visible(screen, ".tmsg--user")).toHaveLength(0);
  });

  test("the speaker button says the Russian line aloud", async () => {
    const screen = await startedScene(fakeWorker(answer.text(OPENING)));
    cards(screen)[0].querySelector("button.speaker").click();
    expect(speak).toHaveBeenLastCalledWith("Здравствуйте! Как вас зовут?");
  });

  test("there is no speaker button when the phone has no Russian voice", async () => {
    const screen = await startedScene(fakeWorker(answer.text(OPENING)), appWith({ voiceOk: false }));
    expect(cards(screen)[0].querySelector("button.speaker")).toBeNull();
  });

  test("her answer is shown, the reply card follows, FIX shows when there is something to fix, and the history is sent", async () => {
    const worker = fakeWorker(answer.text(OPENING), answer.text(SECOND));
    const screen = await startedScene(worker);

    say(screen, "Меня зовут Мадина");
    await vi.waitFor(() => expect(cards(screen)).toHaveLength(2));

    expect(visible(screen, ".tmsg--user")[0].textContent).toBe("Меня зовут Мадина");
    expect(cards(screen)[1].querySelector(".tcard__fix-text").textContent).toBe("Aytish kerak: «Меня зовут Мадина».");
    expect(worker.bodies()[1].messages).toEqual([
      { role: "user", content: "START" },
      { role: "assistant", content: OPENING },
      { role: "user", content: "Меня зовут Мадина" },
    ]);
    expect(field(screen).value).toBe("");
  });

  test("under the replies stands the note that the tutor can be wrong", async () => {
    const screen = await startedScene(fakeWorker(answer.text(OPENING)));
    const note = [...screen.querySelectorAll(".tnote--ai")].find((el) => !el.closest("[hidden]") && !el.hidden);
    expect(note.textContent).toBe("Ustoz ba'zan xato qilishi mumkin");
  });

  test("the word list sent to the Worker holds the words of her finished lessons only", async () => {
    const worker = fakeWorker(answer.text(OPENING));
    await startedScene(worker);
    expect(worker.bodies()[0].knownWords.sort()).toEqual(["словоа", "словоая", "словоб", "словобя"].sort());
  });

  test("after her 8th answer the summary appears as its own block, the box closes and a new scene can start", async () => {
    const replies = [OPENING, ...Array(7).fill(SECOND), SUMMARY_REPLY].map((text) => answer.text(text));
    const worker = fakeWorker(...replies);
    const screen = await startedScene(worker);

    for (let n = 1; n <= 8; n += 1) {
      say(screen, `Ответ ${n}`);
      await vi.waitFor(() => expect(cards(screen)).toHaveLength(n + 1));
    }

    const summary = cards(screen)[8].querySelector(".tcard__summary");
    expect(summary.querySelector(".tcard__summary-title").textContent).toBe("Xulosa");
    expect([...summary.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Salomlashishni takrorlang.", "«Меня зовут» ni ishlating."]);
    expect(summary.textContent).toContain("Yaxshi ish qildingiz!");
    expect(visible(screen, "textarea.tinput__field")).toHaveLength(0);
    // The Worker counts her 8th answer from START: the last request still starts with a user message.
    const last = worker.bodies().at(-1).messages;
    expect(last[0].role).toBe("user");
    expect(last.at(-1)).toEqual({ role: "user", content: "Ответ 8" });
    expect(last.length % 2).toBe(1);
    expect(last.length).toBeLessThanOrEqual(16);

    byText(screen, "button", "Yangi sahna").click();
    expect(screen.querySelectorAll(".tlevel").length).toBeGreaterThan(0);
  });

  test("a new scene forgets the old chat", async () => {
    const worker = fakeWorker(answer.text(OPENING), answer.text(OPENING));
    const screen = await startedScene(worker);
    visible(screen, ".tscene__new")[0].click();
    expect(cards(screen)).toHaveLength(0);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalledTimes(2));
    expect(worker.bodies()[1].messages).toEqual([{ role: "user", content: "START" }]);
  });

  test("when the scene cannot open, the choice comes back with the error", async () => {
    const screen = openTutor(appWith(), fakeWorker(answer.status(502)));
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(visible(screen, ".tpick [role='alert']")).toHaveLength(1));
    expect(visible(screen, ".tpick [role='alert']")[0].textContent).toBe(TUTOR_ERRORS_UZ.upstream);
    expect(byText(screen, "button", "Boshlash")).toBeDefined();
  });
});

describe("free questions", () => {
  function askTab(worker, app = appWith({ passed: [1, 2] })) {
    const screen = openTutor(app, worker);
    byText(screen, "[role='tab']", "Savol berish").click();
    return screen;
  }

  test("a question goes out in ask mode with the level she has reached, the answer is plain text with its line breaks", async () => {
    const worker = fakeWorker(answer.text("«Spasibo» — rahmat.\nMisol: Спасибо!\nSalom"));
    const screen = askTab(worker);

    say(screen, "Spasibo nima degani?");
    await vi.waitFor(() => expect(replies(screen)).toHaveLength(1));

    const [body] = worker.bodies();
    expect(body.mode).toBe("ask");
    expect(body.levelId).toBe(2);
    expect(body.messages).toEqual([{ role: "user", content: "Spasibo nima degani?" }]);
    expect(replies(screen)[0].textContent).toBe("«Spasibo» — rahmat.\nMisol: Спасибо!\nSalom");
    expect(visible(screen, ".tnote--ai")[0].textContent).toBe("Ustoz ba'zan xato qilishi mumkin");
  });

  test("the level is 1 for a learner who has finished no lesson", async () => {
    const worker = fakeWorker(answer.text("Ha."));
    const screen = askTab(worker, appWith({ passed: [] }));
    say(screen, "Salom");
    await vi.waitFor(() => expect(worker.fetchFn).toHaveBeenCalled());
    expect(worker.bodies()[0].levelId).toBe(1);
    expect(worker.bodies()[0].knownWords).toEqual([]);
  });

  test("whatever the model writes stays text: tags, handlers and links are not built into the page", async () => {
    const evil = '<img src=x onerror="window.pwned=1"><script>window.pwned=2</script><a href="javascript:alert(1)">x</a>';
    const worker = fakeWorker(answer.text(evil), answer.text(`RU: ${evil}\nUZ: ${evil}\nFIX: ${evil}`));
    const screen = askTab(worker, appWith());

    say(screen, "salom");
    await vi.waitFor(() => expect(replies(screen)).toHaveLength(1));
    expect(replies(screen)[0].textContent).toBe(evil);

    byText(screen, "[role='tab']", "Sahna").click();
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(cards(screen)).toHaveLength(1));
    expect(cards(screen)[0].querySelector(".tcard__ru").textContent).toBe(evil);

    expect(screen.querySelector("img")).toBeNull();
    expect(screen.querySelector("script")).toBeNull();
    expect(screen.querySelector("a")).toBeNull();
    expect(window.pwned).toBeUndefined();
  });

  test("a long chat sends at most the last 15 messages, starting and ending with her", async () => {
    const worker = fakeWorker(...Array.from({ length: 12 }, (_, i) => answer.text(`Javob ${i + 1}`)));
    const screen = askTab(worker);

    for (let n = 1; n <= 12; n += 1) {
      say(screen, `Savol ${n}`);
      await vi.waitFor(() => expect(replies(screen)).toHaveLength(n));
    }

    for (const { messages } of worker.bodies()) {
      expect(messages.length).toBeLessThanOrEqual(16);
      expect(messages[0].role).toBe("user");
      expect(messages.at(-1).role).toBe("user");
      messages.forEach((message, i) => expect(message.role).toBe(i % 2 === 0 ? "user" : "assistant"));
    }
    expect(worker.bodies().at(-1).messages.at(-1).content).toBe("Savol 12");
  });
});

describe("what she sees while the answer comes", () => {
  test("the text appears as it streams, as plain text, and the box is closed meanwhile", async () => {
    const worker = fakeWorker(answer.open());
    const screen = openTutor(appWith({ passed: [1] }), worker);
    say(screen, "Salom");
    await vi.waitFor(() => expect(streams.last).not.toBeNull());

    expect(visible(screen, ".tmsg--waiting")).toHaveLength(1);
    expect(sendButton(screen).disabled).toBe(true);
    expect(field(screen).readOnly).toBe(true);

    streams.last.push("Assalomu ");
    await vi.waitFor(() => expect(visible(screen, ".tmsg--bot")[0].textContent).toBe("Assalomu "));
    expect(visible(screen, ".tmsg--waiting")).toHaveLength(0);
    streams.last.push("alaykum");
    await vi.waitFor(() => expect(visible(screen, ".tmsg--bot")[0].textContent).toBe("Assalomu alaykum"));

    streams.last.finish();
    await vi.waitFor(() => expect(field(screen).readOnly).toBe(false));
    expect(visible(screen, ".tmsg--bot")[0].textContent).toBe("Assalomu alaykum");
  });

  test("in a scene the streamed text is plain until the reply is complete, then it becomes the card", async () => {
    const worker = fakeWorker(answer.open());
    const screen = openTutor(appWith(), worker);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(streams.last).not.toBeNull());

    streams.last.push("RU: Здравствуйте!\nUZ: Sal");
    await vi.waitFor(() => expect(visible(screen, ".tmsg--bot")[0].textContent).toBe("RU: Здравствуйте!\nUZ: Sal"));
    expect(cards(screen)).toHaveLength(0);

    streams.last.push("om!\nFIX: -");
    streams.last.finish();
    await vi.waitFor(() => expect(cards(screen)).toHaveLength(1));
    expect(cards(screen)[0].querySelector(".tcard__uz").textContent).toBe("Salom!");
  });
});

describe("when something goes wrong", () => {
  const CASES = [
    ["429", answer.status(429), "limit"],
    ["502", answer.status(502), "upstream"],
    ["400", answer.status(400), "bad_request"],
    ["no network", answer.network(), "network"],
  ];

  test.each(CASES)("%s: Uzbek text from TUTOR_ERRORS_UZ, her message is back in the box, the chat has no trace of it", async (_name, fail, code) => {
    const worker = fakeWorker(fail, answer.text("Yaxshi."));
    const screen = openTutor(appWith({ passed: [1] }), worker);

    say(screen, "Salom, ustoz");
    await vi.waitFor(() => expect(visible(screen, ".tnote--error")).toHaveLength(1));

    expect(visible(screen, ".tnote--error")[0].textContent).toBe(TUTOR_ERRORS_UZ[code]);
    expect(field(screen).value).toBe("Salom, ustoz");
    expect(visible(screen, ".tmsg--user")).toHaveLength(0);
    expect(visible(screen, ".tmsg--bot")).toHaveLength(0);
    expect(sendButton(screen).disabled).toBe(false);

    sendButton(screen).click();
    await vi.waitFor(() => expect(replies(screen)).toHaveLength(1));
    expect(worker.bodies()[1].messages).toEqual([{ role: "user", content: "Salom, ustoz" }]);
    expect(visible(screen, ".tnote--error")).toHaveLength(0);
  });

  test("an error event in the middle of the stream shows the stream text and takes the partial answer back", async () => {
    const worker = fakeWorker(answer.open());
    const screen = openTutor(appWith({ passed: [1] }), worker);
    say(screen, "Salom");
    await vi.waitFor(() => expect(streams.last).not.toBeNull());
    streams.last.push("Assalomu al");
    await vi.waitFor(() => expect(visible(screen, ".tmsg--bot")[0].textContent).toBe("Assalomu al"));

    streams.last.fail({ type: "error", error: { type: "overloaded_error" } });
    await vi.waitFor(() => expect(visible(screen, ".tnote--error")).toHaveLength(1));

    expect(visible(screen, ".tnote--error")[0].textContent).toBe(TUTOR_ERRORS_UZ.stream);
    expect(visible(screen, ".tmsg--bot")).toHaveLength(0);
    expect(field(screen).value).toBe("Salom");
  });

  test("a failed reply is not part of the history that is sent next", async () => {
    const worker = fakeWorker(answer.text("Birinchi."), answer.status(502), answer.text("Ikkinchi."));
    const screen = openTutor(appWith({ passed: [1] }), worker);
    say(screen, "bir");
    await vi.waitFor(() => expect(replies(screen)).toHaveLength(1));
    say(screen, "ikki");
    await vi.waitFor(() => expect(visible(screen, ".tnote--error")).toHaveLength(1));
    sendButton(screen).click();
    await vi.waitFor(() => expect(replies(screen)).toHaveLength(2));

    expect(worker.bodies()[2].messages).toEqual([
      { role: "user", content: "bir" },
      { role: "assistant", content: "Birinchi." },
      { role: "user", content: "ikki" },
    ]);
  });

  test("an error never changes the saved progress", async () => {
    const app = appWith({ passed: [1] });
    const before = structuredClone(app.state);
    const worker = fakeWorker(answer.status(429), answer.network());
    const screen = openTutor(app, worker);
    say(screen, "Salom");
    await vi.waitFor(() => expect(visible(screen, ".tnote--error")).toHaveLength(1));
    sendButton(screen).click();
    await vi.waitFor(() => expect(visible(screen, ".tnote--error")[0].textContent).toBe(TUTOR_ERRORS_UZ.network));

    expect(app.setState).not.toHaveBeenCalled();
    expect(app.state).toEqual(before);
  });
});

describe("leaving the screen", () => {
  test("the back arrow cancels the running request and shows no error", async () => {
    const app = appWith({ passed: [1] });
    const screen = openTutor(app, fakeWorker(answer.open()));
    say(screen, "Salom");
    await vi.waitFor(() => expect(streams.last).not.toBeNull());
    const { signal } = streams.last;

    screen.querySelector("button[aria-label='Orqaga']").click();
    await tick();

    expect(signal.aborted).toBe(true);
    expect(app.back).toHaveBeenCalledTimes(1);
    expect(screen.querySelector(".tnote--error")).toBeNull();
  });

  test("when the screen is no longer in the page, the next piece of text cancels the request", async () => {
    const screen = openTutor(appWith({ passed: [1] }), fakeWorker(answer.open()));
    say(screen, "Salom");
    await vi.waitFor(() => expect(streams.last).not.toBeNull());
    const { signal } = streams.last;

    screen.remove();
    streams.last.push("Salom!");
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    await tick();

    expect(screen.querySelector(".tnote--error")).toBeNull();
  });

  test("a new scene while the old one is still opening cancels the old request", async () => {
    const worker = fakeWorker(answer.open(), answer.text(OPENING));
    const screen = openTutor(appWith(), worker);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(streams.last).not.toBeNull());
    const { signal } = streams.last;

    visible(screen, ".tscene__new")[0].click();
    expect(signal.aborted).toBe(true);
    byText(screen, "button", "Boshlash").click();
    await vi.waitFor(() => expect(cards(screen)).toHaveLength(1));
    expect(visible(screen, ".tnote--error")).toHaveLength(0);
  });
});
