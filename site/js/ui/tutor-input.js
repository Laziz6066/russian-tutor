// The message box of the tutor chat. By default she types with the phone's own
// keyboard (a 16 px field, so iOS does not zoom). A button switches to the
// on-screen Russian keys: then the field is read-only with inputmode "none",
// so the phone's keyboard stays closed. The microphone button exists only
// where the browser can recognise speech. At most 800 characters (the
// Worker's limit), with a counter near the limit.

import { canRecognize, recognizeOnce } from "../speech.js";
import { h } from "./dom.js";
import { keyboardIcon, micIcon, sendIcon } from "./icons.js";
import { createCyrillicKeyboard, setKeyboardEnabled } from "./keyboard.js";
import { isNearEnd, scrollToEnd } from "./tutor-chat.js";

export const MAX_MESSAGE_CHARS = 800;
/** The counter appears from this length on. */
const COUNTER_FROM = 700;

const SEND_LABEL = "Yuborish";
const KEYBOARD_LABEL = "Rus klaviaturasi";
const MIC_LABEL = "Gapirish";
const LISTENING_TEXT = "Tinglanmoqda…";
const MIC_MESSAGES = {
  timeout: "Eshitilmadi. Qayta urinib ko'ring.",
  "no-speech": "Hech narsa eshitilmadi. Qayta urinib ko'ring.",
  "not-allowed": "Mikrofonga ruxsat berilmagan. Brauzer sozlamalaridan ruxsat bering.",
  "service-not-allowed": "Mikrofonga ruxsat berilmagan. Brauzer sozlamalaridan ruxsat bering.",
  unsupported: "Bu qurilmada mikrofon ishlamaydi.",
};
const MIC_FAILED = "Mikrofon ishlamadi. Qayta urinib ko'ring.";

/**
 * Text cut to the message limit. The Worker counts UTF-16 units (JavaScript's
 * `length`), so the same count is used here; an emoji is never cut in half.
 */
function clip(text) {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  const cut = text.slice(0, MAX_MESSAGE_CHARS);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * @param {{lang: string, placeholder: string, onSend: (text: string) => void}} options
 * @returns {{element: HTMLElement, getText: () => string, setText: (text: string) => void,
 *   setBusy: (busy: boolean) => void, focus: () => void}}
 */
export function createInputBar({ lang, placeholder, onSend }) {
  let busy = false;
  let listening = false;
  let onScreen = false;

  const field = h("textarea", {
    class: "field tinput__field",
    rows: 2,
    lang,
    placeholder,
    "aria-label": placeholder,
    maxlength: MAX_MESSAGE_CHARS,
    enterkeyhint: "send",
    autocomplete: "off",
    autocapitalize: "sentences",
    autocorrect: "off",
    spellcheck: "false",
    onkeydown: (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      submit();
    },
    oninput: () => {
      // The browser enforces maxlength for typing; this covers anything that slips past it.
      if (field.value.length > MAX_MESSAGE_CHARS) field.value = clip(field.value);
      refresh();
    },
  });
  const counter = h("p", { class: "tinput__count", hidden: true, "aria-hidden": "true" });
  const status = h("p", { class: "tinput__status", role: "status", "aria-live": "polite" });
  const keys = createCyrillicKeyboard(onKey);
  keys.hidden = true;
  const toggle = h("button", { class: "icon-btn tinput__tool", type: "button", "aria-label": KEYBOARD_LABEL, "aria-pressed": "false", onclick: toggleKeyboard }, keyboardIcon());
  const mic = canRecognize()
    ? h("button", { class: "icon-btn tinput__tool", type: "button", "aria-label": MIC_LABEL, "aria-pressed": "false", onclick: listen }, micIcon())
    : null;
  const send = h("button", { class: "btn btn--primary tinput__send", type: "button", onclick: submit }, sendIcon(), SEND_LABEL);
  const element = h(
    "div",
    { class: "tinput" },
    field,
    counter,
    h("div", { class: "tinput__bar" }, toggle, mic, send),
    status,
    keys,
  );

  /** The send button, the counter and the keys follow the text and the busy state. */
  function refresh() {
    const { length } = field.value;
    send.disabled = busy || field.value.trim() === "";
    counter.hidden = length < COUNTER_FROM;
    counter.textContent = `${length} / ${MAX_MESSAGE_CHARS}`;
    counter.classList.toggle("tinput__count--full", length >= MAX_MESSAGE_CHARS);
    setKeyboardEnabled(keys, !busy);
  }

  function setText(text) {
    field.value = clip(text);
    refresh();
  }

  function submit() {
    const text = clip(field.value).trim();
    if (busy || text === "") return;
    onSend(text);
  }

  /** A key of the on-screen keyboard: a letter or space at the end, or Backspace. */
  function onKey(key) {
    if (busy) return;
    setText(key === "Backspace" ? [...field.value].slice(0, -1).join("") : field.value + key);
  }

  function toggleKeyboard() {
    const follow = isNearEnd();
    onScreen = !onScreen;
    keys.hidden = !onScreen;
    field.readOnly = onScreen;
    if (onScreen) field.setAttribute("inputmode", "none");
    else field.removeAttribute("inputmode");
    toggle.setAttribute("aria-pressed", String(onScreen));
    if (onScreen) field.blur();
    else field.focus();
    // The message box changed its height: keep the newest message above it.
    if (follow) scrollToEnd();
  }

  function say(text) {
    status.textContent = text;
  }

  async function listen() {
    if (listening || busy) return;
    listening = true;
    mic.setAttribute("aria-pressed", "true");
    say(LISTENING_TEXT);
    try {
      const heard = await recognizeOnce();
      if (heard === "") {
        say(MIC_MESSAGES["no-speech"]);
      } else {
        const before = field.value.trimEnd();
        setText(before === "" ? heard : `${before} ${heard}`);
        say("");
      }
    } catch (error) {
      say(MIC_MESSAGES[error?.message] ?? MIC_FAILED);
    } finally {
      listening = false;
      mic.setAttribute("aria-pressed", "false");
    }
  }

  refresh();
  return {
    element,
    getText: () => field.value,
    setText,
    focus: () => field.focus(),
    /** While a reply is coming the box is read-only and Yuborish is off. */
    setBusy(value) {
      busy = value;
      field.readOnly = value || onScreen;
      element.classList.toggle("tinput--busy", value);
      refresh();
    },
  };
}
