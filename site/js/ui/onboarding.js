// First run. Step 1: how to add the app to the iPhone home screen (skipped
// when already running from it). Step 2: check that the phone speaks Russian.
// The same voice step is reused from Settings (params.step === "voice").

import { speak, hasRussianVoice } from "../speech.js";
import { band } from "./band.js";
import { h } from "./dom.js";
import { installDiagram } from "./install-diagram.js";
import { speakerIcon } from "./icons.js";

const TEST_PHRASE = "Привет!";

/** True when launched from the home screen (iOS or any PWA display mode). */
function isStandalone() {
  try {
    return navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

const btn = (label, kind, onclick, extra = {}) =>
  h("button", { class: `btn btn--${kind}`, type: "button", onclick, ...extra }, label);

/**
 * @param {object} app
 * @param {{step?: "install"|"voice", back?: string}} [params]
 * @returns {HTMLElement}
 */
export function render(app, params = {}) {
  const content = h("div", { class: "onboarding__content" });
  const showVoice = () => content.replaceChildren(...voiceStep(app, params));
  const showInstall = () => content.replaceChildren(...installStep(showVoice));
  const startWithVoice = params.step === "voice" || isStandalone();
  (startWithVoice ? showVoice : showInstall)();
  return h("div", { class: "screen onboarding" }, hero(app, params), content);
}

function hero(app, params) {
  const fromSettings = params.back === "settings";
  return band(
    "onb",
    fromSettings
      ? h("button", { class: "back-link", type: "button", onclick: () => app.back("settings") }, "‹ Sozlamalar")
      : null,
    h(
      "div",
      { class: "hero" },
      h("p", { class: "hero__brand" }, "Rus tili"),
      h("h1", { class: "hero__title", tabindex: -1, "data-focus": "" }, fromSettings ? "Ovozni tekshirish" : "Xush kelibsiz!"),
      h("p", { class: "hero__sub" }, "Rus tilini noldan o'rganamiz. Har kuni bir oz."),
    ),
  );
}

/* ---------- step 1: install ---------- */

function installStep(next) {
  const steps = [
    ["Safari pastidagi ", h("strong", {}, "«Ulashish»"), " tugmasini bosing. Ko'rinmasa, «•••» tugmasini bosib, «Ulashish»ni tanlang."],
    ["Ro'yxatni pastga suring va ", h("strong", {}, "«Bosh ekranga qo'shish»"), "ni tanlang."],
    [h("strong", {}, "«Qo'shish»"), "ni bosing. Keyin ilovani bosh ekrandagi belgidan oching."],
  ];
  return [
    h("h2", { class: "step-title" }, "Ilovani bosh ekranga qo'shing"),
    h("p", { class: "lead" }, "Shunda u oddiy ilova kabi ochiladi va natijalaringiz yaxshiroq saqlanadi."),
    h("div", { class: "card diagram-card" }, installDiagram()),
    h("ol", { class: "steps" }, steps.map((parts) => h("li", {}, h("span", {}, ...parts)))),
    h("p", { class: "note" }, "Bosh ekrandagi belgidan ochganingizdan so'ng, shu yerdan davom etamiz."),
    btn("Keyin", "primary", next),
  ];
}

/* ---------- step 2: voice check ---------- */

/**
 * status.voice: "checking" until the phone answers, then "yes" or "no".
 * status.played: the learner pressed "Tinglash". status.answer: "no" when
 * she said she heard nothing.
 *
 * The phone's voice list can be empty or late even when it speaks Russian, so
 * "Tinglash" and "Eshitdingizmi?" never depend on it: her ear decides.
 */
function voiceStep(app, params) {
  const view = h("div", { class: "voice" });
  let status = { voice: "checking", played: false, answer: null };
  const update = (changes) => {
    status = { ...status, ...changes };
    view.replaceChildren(...voiceView(status, actions));
  };
  const check = () => hasRussianVoice().then((ok) => update({ voice: ok ? "yes" : "no" }));
  const actions = {
    listen: () => {
      speak(TEST_PHRASE);
      update({ played: true, answer: null });
      check(); // she may have just installed a voice
    },
    heard: () => finishOnboarding(app, params, true),
    notHeard: () => update({ answer: "no" }),
    later: () => finishOnboarding(app, params, false),
  };
  update({});
  check();
  return [view];
}

function voiceView(status, actions) {
  const missing = status.voice === "no" || status.answer === "no";
  const listen = h(
    "button",
    { class: `btn btn--${missing ? "primary" : "accent btn--big"}`, type: "button", onclick: actions.listen },
    speakerIcon(24),
    status.played ? "Qayta tinglash" : "Tinglash",
  );
  const parts = [h("h2", { class: "step-title" }, "Ovozni tekshiramiz")];
  if (missing) {
    parts.push(missingVoiceCard(), listen);
  } else {
    parts.push(
      h("p", { class: "lead" }, "Rus so'zlarini telefon ovozi aytib beradi. «Tinglash» tugmasini bosing."),
      listen,
      h("p", { class: "note" }, "Telefon ovozini balandroq qiling va «Ovozsiz» rejimini o'chiring."),
    );
  }
  if (status.played && status.answer !== "no") parts.push(question(actions));
  if (missing) parts.push(btn("Keyinroq sozlayman", "ghost", actions.later));
  return parts;
}

function question(actions) {
  return h(
    "div",
    { class: "card ask", role: "group", "aria-label": "Eshitdingizmi?" },
    h("p", { class: "ask__q" }, "Eshitdingizmi?"),
    h("div", { class: "ask__row" }, btn("Ha", "primary", actions.heard), btn("Yo'q", "ghost", actions.notHeard)),
  );
}

function missingVoiceCard() {
  return h(
    "div",
    { class: "card warn" },
    h("h3", { class: "warn__title" }, "Rus ovozi topilmadi"),
    h("p", {}, "Telefoningizga rus ovozini qo'shing:"),
    h(
      "ol",
      { class: "steps steps--small" },
      h("li", {}, h("span", {}, "Sozlamalar: ", h("strong", {}, "Settings → Accessibility → Spoken Content → Voices → Russian"))),
      h("li", {}, h("span", {}, "Rus tilida: ", h("span", { lang: "ru" }, "Настройки → Универсальный доступ → Устный контент → Голоса → Русский"))),
      h("li", {}, h("span", {}, "Biror ovozni yuklab oling (Wi-Fi kerak), so'ng shu yerga qaytib, «Qayta tinglash»ni bosing.")),
    ),
    h("p", { class: "warn__text" }, "Ovoz bo'lmaguncha, tinglab bajariladigan topshiriqlar o'qish topshiriqlari bilan almashtiriladi."),
  );
}

/** Saves the result of the voice check and leaves onboarding. */
function finishOnboarding(app, params, voiceOk) {
  const { settings } = app.state;
  app.setState({ ...app.state, settings: { ...settings, onboarded: true, voiceOk } });
  if (params.back === "settings") app.back("settings");
  else app.go("map", {}, { replace: true });
}
