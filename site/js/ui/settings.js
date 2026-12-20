// Settings: tutor access code, voice re-check, backup code (copy) and
// restore from a backup code (with confirmation).

import { exportBackup, importBackup, mergeImported } from "../storage.js";
import { topBar } from "./band.js";
import { h } from "./dom.js";

const BAD_CODE_TEXT = "Kod noto'g'ri";
const VOICE_TEXT = {
  true: "Rus ovozi ishlayapti.",
  false: "Rus ovozi yo'q. Tinglab bajariladigan topshiriqlar o'qish bilan almashtirilgan.",
  null: "Ovoz hali tekshirilmagan.",
};

const section = (title, ...children) =>
  h("section", { class: "card section" }, h("h2", { class: "section__title" }, title), ...children);

const button = (label, kind, onclick) => h("button", { class: `btn btn--${kind}`, type: "button", onclick }, label);

/** A message line that screen readers announce when its text changes. */
const messageLine = () => h("p", { class: "msg", role: "status", "aria-live": "polite" });

function show(line, text, kind = "ok") {
  line.className = `msg msg--${kind}`;
  line.textContent = text;
}

/**
 * @param {object} app
 * @param {{restored?: boolean}} [params]
 * @returns {HTMLElement}
 */
export function render(app, params = {}) {
  return h(
    "div",
    { class: "screen settings" },
    topBar("settings", "Sozlamalar", { label: "Orqaga", onClick: () => app.back() }),
    h(
      "main",
      { class: "settings__body" },
      params.restored ? h("p", { class: "msg msg--ok msg--box", role: "status" }, "Progress tiklandi.") : null,
      accessSection(app),
      voiceSection(app),
      backupSection(app),
      restoreSection(app),
    ),
  );
}

function accessSection(app) {
  const input = h("input", {
    class: "field",
    id: "access-code",
    type: "text",
    value: app.state.settings.accessCode,
    placeholder: "Kodni kiriting",
    autocomplete: "off",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
  });
  const line = messageLine();
  const save = () => {
    const accessCode = input.value.trim();
    app.setState({ ...app.state, settings: { ...app.state.settings, accessCode } });
    input.value = accessCode;
    show(line, accessCode ? "Kod saqlandi." : "Kod o'chirildi.");
  };
  return section(
    "Ustoz kodi",
    h("p", { class: "help" }, "Ustoz bo'limi shu kirish kodi bilan ochiladi. Kodni bir marta kiriting."),
    h("label", { class: "label", for: "access-code" }, "Kirish kodi"),
    input,
    button("Saqlash", "primary", save),
    line,
  );
}

function voiceSection(app) {
  const text = VOICE_TEXT[String(app.state.settings.voiceOk)] ?? VOICE_TEXT.null;
  return section(
    "Ovoz",
    h("p", { class: "help" }, text),
    button("Ovozni qayta tekshirish", "ghost", () => app.go("onboarding", { step: "voice", back: "settings" })),
  );
}

/** Selects all text of a field (setSelectionRange works on iPhone, select() does not). */
function selectAll(field) {
  field.focus();
  field.setSelectionRange(0, field.value.length);
}

function execCopy() {
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

function backupSection(app) {
  const code = exportBackup(app.state);
  const box = h("textarea", { class: "field field--code", readonly: true, rows: 4, "aria-label": "Zaxira kodi", spellcheck: "false" }, code);
  const line = messageLine();
  const manual = () => {
    selectAll(box);
    if (execCopy()) show(line, "Nusxa olindi!");
    else show(line, "Kod belgilandi. Belgilangan matnni bosib turing va «Copy»ni tanlang.", "warn");
  };
  // writeText must start inside the tap handler, before any await.
  const copy = () => {
    if (!navigator.clipboard?.writeText) {
      manual();
      return;
    }
    navigator.clipboard.writeText(code).then(() => show(line, "Nusxa olindi!"), manual);
  };
  return section(
    "Zaxira nusxa",
    h("p", { class: "help" }, "Bu kod bilan natijalaringizni boshqa telefonga o'tkazish mumkin. Kodni saqlab qo'ying, masalan, o'zingizga Telegramda yuboring."),
    box,
    button("Nusxa olish", "primary", copy),
    line,
  );
}

function restoreSection(app) {
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  const input = h("textarea", {
    class: "field field--code",
    id: "restore-code",
    rows: 3,
    placeholder: "RT1:...",
    autocomplete: "off",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    // A confirmation or an error belongs to the code that was on screen; editing makes it stale.
    oninput: () => feedback.replaceChildren(),
  });
  const restore = () => {
    let imported;
    try {
      imported = importBackup(input.value);
    } catch {
      feedback.replaceChildren(h("p", { class: "msg msg--error", role: "alert" }, BAD_CODE_TEXT));
      return;
    }
    showConfirmation(app, imported, feedback);
  };
  return section(
    "Progressni tiklash",
    h("p", { class: "help" }, "Zaxira kodini shu yerga qo'ying. Hozirgi progress kod ichidagi progress bilan almashtiriladi."),
    h("label", { class: "label", for: "restore-code" }, "Kodni kiritish"),
    input,
    button("Tiklash", "primary", restore),
    feedback,
  );
}

/**
 * "Replace the current progress?" with Yes / Cancel. Nothing changes until Yes.
 * Focus goes to the safe choice, so a stray Enter cancels instead of replacing.
 */
function showConfirmation(app, imported, feedback) {
  const replace = () => {
    app.setState(mergeImported(app.state, imported));
    app.go("settings", { restored: true }, { replace: true });
  };
  const cancel = button("Bekor qilish", "ghost", () => feedback.replaceChildren());
  feedback.replaceChildren(
    h(
      "div",
      { class: "card warn", role: "group", "aria-label": "Tasdiqlang" },
      h("p", { class: "warn__text" }, "Hozirgi progress o'chib, koddagi progress qo'yiladi. Davom etasizmi?"),
      h("div", { class: "ask__row" }, button("Ha, almashtirish", "danger", replace), cancel),
    ),
  );
  cancel.focus();
}
