// The "Sahna" tab: a role-play. She picks a level she has finished, the tutor
// opens the scene (the hidden message START) and she answers in Russian.
// After her 8th answer the tutor adds a summary and the scene is over.

import { TUTOR_ERRORS_UZ, parseTutorReply } from "../tutor-client.js";
import { h } from "./dom.js";
import { errorNote, sceneReply } from "./tutor-chat.js";
import { createConversation } from "./tutor-conversation.js";

/** The first message of a scene. It is not shown in the chat. */
const START = "START";
/** Her answer number at which the tutor ends the scene (the Worker counts the same way). */
export const SCENE_REPLIES = 8;
const PLACEHOLDER = "Ruscha javob yozing…";

const TEXT = {
  title: "Sahnani tanlang",
  lead: "Ustoz rus tilida rol o'ynaydi, siz ruscha javob yozasiz. Sakkizta javobdan keyin ustoz xulosa beradi.",
  levels: "Bekatlar",
  begin: "Boshlash",
  again: "Yangi sahna",
  noneTitle: "Sahnalar hali yopiq",
  none: "Sahna ochish uchun avval 2-bekatning barcha darslarini tugating. «Savol berish» bo'limi hozir ham ishlaydi.",
  toMap: "Xaritaga qaytish",
};

/** @returns {string} what the header says: the station and how many answers she has given */
const headline = (level, replies) => `${level.titleUz} · ${replies} / ${SCENE_REPLIES}`;

/**
 * @param {{
 *   app: {back: () => void}, levels: object[], canSpeak: boolean,
 *   ask: (call: object) => Promise<string>,
 *   isAlive: () => boolean, onCodeError: () => void,
 * }} options
 *   levels: the levels she may practise (sceneLevels)
 * @returns {{element: HTMLElement, abort: () => void}}
 */
export function createScenePanel({ app, levels, canSpeak, ask, isAlive, onCodeError }) {
  /** The scene on screen, or null while she is choosing. */
  let level = null;
  let selectedId = levels.at(-1)?.id ?? null;

  const conversation = createConversation({
    lang: "ru",
    placeholder: PLACEHOLDER,
    request: (call) => ask({ mode: "scene", levelId: level.id, ...call }),
    renderReply: (text) => sceneReply(parseTutorReply(text), { canSpeak }),
    isAlive,
    onCodeError,
    onReply: afterReply,
  });
  const headText = h("p", { class: "tscene__title" });
  const newScene = h("button", { class: "btn btn--ghost tscene__new", type: "button", onclick: () => showPicker() }, TEXT.again);
  const again = h("button", { class: "btn btn--accent tscene__again", type: "button", hidden: true, onclick: () => showPicker() }, TEXT.again);
  conversation.foot.append(again);
  const picker = h("div", { class: "tpick" });
  const chat = h("div", { class: "tscene", hidden: true }, h("div", { class: "tscene__head" }, headText, newScene), conversation.log, conversation.foot);
  const element = h("section", { class: "tpanel", role: "tabpanel", id: "tutor-panel-scene", "aria-labelledby": "tutor-tab-scene" }, picker, chat);

  /** Her answers so far (the hidden START is not one of them). */
  const learnerReplies = () => Math.max(0, conversation.getHistory().filter((message) => message.role === "user").length - 1);

  function afterReply(reply) {
    const replies = learnerReplies();
    headText.textContent = headline(level, replies);
    const over = parseTutorReply(reply).summary !== "" || replies >= SCENE_REPLIES;
    conversation.bar.element.hidden = over;
    again.hidden = !over;
  }

  async function start(chosen) {
    level = chosen;
    conversation.reset();
    conversation.bar.element.hidden = false;
    again.hidden = true;
    headText.textContent = headline(chosen, 0);
    picker.hidden = true;
    chat.hidden = false;
    const result = await conversation.send(START, { hidden: true });
    if (result.ok || result.cancelled) return;
    // A wrong code has its own form (the screen shows it); the choice must not keep its old error.
    showPicker(result.code === "code" ? "" : TUTOR_ERRORS_UZ[result.code]);
  }

  function showPicker(errorText = "") {
    conversation.reset();
    level = null;
    chat.hidden = true;
    picker.hidden = false;
    picker.replaceChildren(...(levels.length === 0 ? emptyView() : chooser(errorText)));
  }

  function emptyView() {
    return [
      h(
        "div",
        { class: "card tpick__empty" },
        h("h2", { class: "step-title" }, TEXT.noneTitle),
        h("p", { class: "lead" }, TEXT.none),
        h("button", { class: "btn btn--primary", type: "button", onclick: () => app.back() }, TEXT.toMap),
      ),
    ];
  }

  function chooser(errorText) {
    // The newest station first: it is the one she most likely wants, and it is already chosen.
    const newestFirst = [...levels].reverse();
    const buttons = newestFirst.map((entry) => levelButton(entry, () => select(entry.id)));
    const select = (id) => {
      selectedId = id;
      buttons.forEach((button, index) => button.setAttribute("aria-pressed", String(newestFirst[index].id === id)));
    };
    select(selectedId);
    const begin = h("button", { class: "btn btn--primary", type: "button", onclick: () => start(levels.find((entry) => entry.id === selectedId)) }, TEXT.begin);
    return [
      h("h2", { class: "step-title" }, TEXT.title),
      h("p", { class: "lead" }, TEXT.lead),
      h("div", { class: "tpick__list", role: "group", "aria-label": TEXT.levels }, buttons),
      // The error sits with the button, which stays in view, not at the end of a long list.
      h("div", { class: "tpick__foot" }, errorText === "" ? null : errorNote(errorText), begin),
    ];
  }

  showPicker();
  return { element, abort: conversation.abort };
}

/** One station in the list: its number on a sign, the Uzbek and the Russian name. */
function levelButton(level, onClick) {
  return h(
    "button",
    { class: "tlevel", type: "button", "aria-pressed": "false", onclick: onClick },
    h("span", { class: "tlevel__num", "aria-hidden": "true" }, level.id),
    h("span", { class: "tlevel__text" }, h("strong", { class: "tlevel__uz" }, level.titleUz), h("span", { class: "tlevel__ru", lang: "ru" }, level.titleRu)),
  );
}
