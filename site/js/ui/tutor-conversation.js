// One conversation with the tutor: the messages shown, the history that is
// sent, and the request that is running. Shared by the scene tab and the
// question tab; they differ only in how a reply is drawn.
//
// A turn that fails leaves no trace in the chat: her message goes back into
// the box, the error is written under the chat, and the history is what it was
// before. The history lives in memory for this visit only. Nothing here
// touches lessons or progress.

import { TUTOR_ERRORS_UZ, TutorError, trimHistory } from "../tutor-client.js";
import { h } from "./dom.js";
import { aiNote, errorNote, isNearEnd, pendingBubble, scrollToEnd, setBubbleText, userBubble } from "./tutor-chat.js";
import { createInputBar } from "./tutor-input.js";

/** @typedef {{role: "user"|"assistant", content: string}} Message */

const UNEXPECTED = "upstream";

/** True if the stream stopped because we cancelled it (leaving the screen, a new scene), not because it failed. */
const wasCancelled = (run, error) => run.signal.aborted || error?.name === "AbortError";

/**
 * @param {{
 *   lang: string, placeholder: string,
 *   request: (call: {messages: Message[], onText: (soFar: string) => void, signal: AbortSignal}) => Promise<string>,
 *   renderReply: (text: string) => HTMLElement,
 *   isAlive: () => boolean,
 *   onCodeError: () => void,
 *   onReply?: (reply: string) => void,
 * }} options
 *   request: sends the chat (the screen adds url, code, mode, level and words);
 *   isAlive: false once the screen has been left, which cancels the request;
 *   onCodeError: the Worker did not accept the access code;
 *   onReply: a reply has arrived and is on screen.
 */
export function createConversation({ lang, placeholder, request, renderReply, isAlive, onCodeError, onReply = () => {} }) {
  /** @type {Message[]} */
  let history = [];
  /** @type {AbortController|null} */
  let running = null;

  const log = h("div", { class: "tlog", role: "log", "aria-live": "polite", "aria-relevant": "additions" });
  const note = aiNote();
  const bar = createInputBar({ lang, placeholder, onSend: (text) => send(text) });
  const foot = h("div", { class: "tfoot" }, note, bar.element);

  /** The turn is over (finished, failed or cancelled): the box is open again. */
  function settle() {
    running = null;
    bar.setBusy(false);
    log.removeAttribute("aria-busy");
  }

  /** Cancels the request that is running, if any. A cancelled turn is not an error. */
  function abort() {
    running?.abort();
    settle();
  }

  const clearErrors = () => log.querySelectorAll(".tnote--error").forEach((el) => el.remove());

  /** Takes the turn back: her message is in the box again and the error is shown. */
  function fail(error, { userEl, replyEl, text, hidden }) {
    userEl?.remove();
    replyEl.remove();
    if (!hidden) bar.setText(text);
    const code = error instanceof TutorError ? error.code : UNEXPECTED;
    if (!(error instanceof TutorError)) console.error("Tutor: unexpected error", error?.name);
    log.append(errorNote(TUTOR_ERRORS_UZ[code]));
    scrollToEnd();
    if (code === "code") onCodeError();
    return { ok: false, code };
  }

  /**
   * Sends her message (or the hidden START of a scene) and shows the reply as
   * it arrives.
   * @param {string} text
   * @param {{hidden?: boolean}} [options] hidden: the message is not shown in the chat
   * @returns {Promise<{ok: true, reply: string}|{ok: false, code?: string, cancelled?: boolean}>}
   */
  async function send(text, { hidden = false } = {}) {
    abort();
    const run = new AbortController();
    running = run;
    const pending = [...history, { role: "user", content: text }];
    const userEl = hidden ? null : userBubble(text, lang);
    const replyEl = pendingBubble();
    clearErrors();
    log.setAttribute("aria-busy", "true");
    log.append(...(userEl ? [userEl, replyEl] : [replyEl]));
    bar.setText("");
    bar.setBusy(true);
    scrollToEnd();

    const onText = (soFar) => {
      if (!isAlive()) {
        run.abort();
        return;
      }
      const follow = isNearEnd();
      setBubbleText(replyEl, soFar);
      if (follow) scrollToEnd();
    };

    let reply;
    try {
      reply = await request({ messages: trimHistory(pending), onText, signal: run.signal });
    } catch (error) {
      if (!isAlive() || wasCancelled(run, error)) {
        userEl?.remove();
        replyEl.remove();
        return { ok: false, cancelled: true };
      }
      if (running === run) settle();
      return fail(error, { userEl, replyEl, text, hidden });
    }
    if (!isAlive() || run.signal.aborted) return { ok: false, cancelled: true };
    settle();
    history = [...pending, { role: "assistant", content: reply }];
    replyEl.replaceWith(renderReply(reply));
    note.hidden = false;
    scrollToEnd();
    onReply(reply);
    return { ok: true, reply };
  }

  /** Starts over: cancels what is running and forgets everything. */
  function reset() {
    abort();
    history = [];
    log.replaceChildren();
    note.hidden = true;
    bar.setText("");
  }

  return {
    log,
    foot,
    bar,
    send,
    reset,
    abort,
    /** @returns {Message[]} a copy of what was said so far */
    getHistory: () => history.map((message) => ({ ...message })),
  };
}
