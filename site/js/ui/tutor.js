// The Ustoz screen: the AI tutor. Two tabs, "Sahna" (a role-play scene) and
// "Savol berish" (free questions). Before the first message she enters the
// access code once; a wrong code brings the form back. While the Worker is not
// set up the screen only says so. The tutor can fail in many ways; every
// failure is shown here in Uzbek and never reaches the lessons: this screen
// writes only the access code into the saved progress.

import { WORKER_URL } from "../config.js";
import { TUTOR_ERRORS_UZ, streamChat } from "../tutor-client.js";
import { askLevelId, knownWordsFor, resolveWorkerUrl, sceneLevels } from "../tutor-context.js";
import { isDevRequest } from "../load-levels.js";
import { topBar } from "./band.js";
import { h } from "./dom.js";
import { createAskPanel } from "./tutor-ask.js";
import { createScenePanel } from "./tutor-scene.js";

const TEXT = {
  title: "Ustoz",
  back: "Orqaga",
  tabs: "Ustoz bo'limlari",
  scene: "Sahna",
  ask: "Savol berish",
  codeTitle: "Kirish kodi",
  codeHelp: "Ustoz bilan gaplashish uchun kirish kodini kiriting. Kodni bir marta kiriting, u shu telefonda saqlanadi.",
  codeLabel: "Kirish kodi",
  codePlaceholder: "Kodni kiriting",
  codeEmpty: "Kodni kiriting.",
  save: "Saqlash",
  toMap: "Xaritaga qaytish",
};

/**
 * The screen with its parts injected, so tests can run it without a network.
 * @param {object} app
 * @param {{workerUrl?: string, fetchFn?: typeof fetch, location?: {hostname: string, search: string}}} [deps]
 * @returns {HTMLElement}
 */
export function createTutorScreen(app, deps = {}) {
  const here = deps.location ?? globalThis.location;
  const workerUrl = deps.workerUrl ?? resolveWorkerUrl(here, WORKER_URL);
  const main = h("main", { class: "tutor__main" });
  const screen = h("div", { class: "screen tutor" }, topBar("tutor", TEXT.title, { label: TEXT.back, onClick: leave }), main);
  /** @type {{abort: () => void}[]} */
  const panels = [];

  /** One request to the Worker; the panels add the mode, level and messages. */
  const ask = (call) =>
    streamChat({ url: workerUrl, code: accessCode(), knownWords: knownWordsFor(app.levels, app.state), fetchFn: deps.fetchFn, ...call });

  function accessCode() {
    return app.state.settings.accessCode.trim();
  }

  function leave() {
    panels.forEach((panel) => panel.abort());
    app.back();
  }

  if (typeof workerUrl !== "string" || workerUrl.trim() === "") {
    main.append(notConfigured(leave));
    return screen;
  }

  const showCode = (message = "") => main.replaceChildren(codeForm({ initial: accessCode(), message, onSave: saveCode }));
  const common = { ask, isAlive: () => screen.isConnected, onCodeError: () => showCode(TUTOR_ERRORS_UZ.code) };
  const levels = sceneLevels(app.levels, app.state, { dev: isDevRequest(here) });
  const scene = createScenePanel({ ...common, app, levels, canSpeak: app.state.settings.voiceOk !== false });
  const questions = createAskPanel({ ...common, levelId: askLevelId(app.levels, app.state) });
  panels.push(scene, questions);
  const chat = tabbed(scene, questions, levels.length > 0 ? "scene" : "ask");
  const showChat = () => main.replaceChildren(chat);

  /** Keeps the code (the only thing this screen writes to the saved progress) and opens the chat. */
  function saveCode(code) {
    app.setState({ ...app.state, settings: { ...app.state.settings, accessCode: code } });
    showChat();
  }

  if (accessCode() === "") showCode();
  else showChat();
  return screen;
}

/** Route entry: the screen for the real page. */
export function render(app) {
  return createTutorScreen(app);
}

/** Two tabs over two panels; only the chosen panel is shown, the other keeps its chat. */
function tabbed(scene, questions, first) {
  const entries = [
    { id: "scene", label: TEXT.scene, panel: scene.element },
    { id: "ask", label: TEXT.ask, panel: questions.element },
  ];
  const buttons = entries.map((entry) =>
    h("button", { class: "ttab", type: "button", role: "tab", id: `tutor-tab-${entry.id}`, "aria-controls": entry.panel.id, onclick: () => choose(entry.id) }, entry.label),
  );
  function choose(id) {
    entries.forEach((entry, index) => {
      entry.panel.hidden = entry.id !== id;
      buttons[index].setAttribute("aria-selected", String(entry.id === id));
    });
  }
  choose(first);
  return h("div", { class: "tutor__chat" }, h("div", { class: "ttabs", role: "tablist", "aria-label": TEXT.tabs }, buttons), scene.element, questions.element);
}

/** Shown until the Worker address is set (before the Worker is deployed). */
function notConfigured(onBack) {
  return h(
    "div",
    { class: "tutor__center" },
    h("div", { class: "card tutor__card" }, h("h2", { class: "step-title" }, TEXT.title), h("p", { class: "lead", role: "status" }, TUTOR_ERRORS_UZ.not_configured)),
    h("button", { class: "btn btn--primary", type: "button", onclick: onBack }, TEXT.toMap),
  );
}

/**
 * The access code form. `message` (an error from the Worker) shows above it;
 * the field holds the code she has now, so she can fix it instead of retyping.
 * @param {{initial: string, message: string, onSave: (code: string) => void}} options
 */
function codeForm({ initial, message, onSave }) {
  const line = h("p", { class: "msg msg--error", role: "alert" }, message);
  const input = h("input", {
    class: "field",
    id: "tutor-code",
    type: "text",
    value: initial,
    placeholder: TEXT.codePlaceholder,
    maxlength: 128,
    autocomplete: "off",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    enterkeyhint: "done",
  });
  const save = () => {
    const code = input.value.trim();
    if (code === "") line.textContent = TEXT.codeEmpty;
    else onSave(code);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") save();
  });
  return h(
    "div",
    { class: "tutor__center" },
    h(
      "section",
      { class: "card section tutor__card" },
      h("h2", { class: "section__title" }, TEXT.codeTitle),
      line,
      h("p", { class: "help" }, TEXT.codeHelp),
      h("label", { class: "label", for: "tutor-code" }, TEXT.codeLabel),
      input,
      h("button", { class: "btn btn--primary", type: "button", onclick: save }, TEXT.save),
    ),
  );
}
