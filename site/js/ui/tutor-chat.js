// The pieces of the tutor chat that are drawn: the learner's bubble, the
// tutor's bubble while it is typing, a scene card (RU + speaker, UZ, FIX), the
// scene summary, and the notes under the chat. Everything the model wrote is
// untrusted: it only ever goes in as a text child of h(), never as markup.

import { h } from "./dom.js";
import { speakerButton } from "./widget-parts.js";

export const AI_NOTE = "Ustoz ba'zan xato qilishi mumkin";
const WAITING_TEXT = "Ustoz yozmoqda…";
const FIX_LABEL = "To'g'rilash";
const SUMMARY_LABEL = "Xulosa";
const NO_FIX = "-";
const TIP_PREFIX = /^[-•]\s+/;
/** How close to the end of the page (px) she must be for new text to scroll along. */
const FOLLOW_DISTANCE = 160;

/**
 * The learner's own message.
 * @param {string} text
 * @param {string} lang "ru" or "uz"
 */
export const userBubble = (text, lang) => h("div", { class: "tmsg tmsg--user" }, h("p", { class: "tmsg__text", lang }, text));

/** The tutor's bubble before and while its text arrives; the text is plain until the reply is complete. */
export function pendingBubble() {
  return h("div", { class: "tmsg tmsg--bot tmsg--waiting" }, h("p", { class: "tmsg__text" }, WAITING_TEXT));
}

/** Shows the reply so far in a bubble made by pendingBubble(). */
export function setBubbleText(bubble, text) {
  bubble.classList.remove("tmsg--waiting");
  bubble.querySelector(".tmsg__text").textContent = text;
}

/** A finished answer to a free question: plain text, line breaks kept (CSS pre-wrap). */
export const askReply = (text) => h("div", { class: "tmsg tmsg--bot" }, h("p", { class: "tmsg__text" }, text));

/**
 * The summary of a scene: its lines, with the "- " tips as a list.
 * @param {string} summary
 */
function summaryBlock(summary) {
  const lines = summary.split("\n").map((line) => line.trim()).filter(Boolean);
  const tips = lines.filter((line) => TIP_PREFIX.test(line)).map((line) => line.replace(TIP_PREFIX, ""));
  const lead = lines.filter((line) => !TIP_PREFIX.test(line));
  return h(
    "section",
    { class: "tcard__summary", "aria-label": SUMMARY_LABEL },
    h("h3", { class: "tcard__summary-title" }, SUMMARY_LABEL),
    lead.map((line) => h("p", { class: "tcard__summary-text" }, line)),
    tips.length > 0 ? h("ul", { class: "tcard__tips" }, tips.map((tip) => h("li", {}, tip))) : null,
  );
}

/**
 * One reply of a role-play scene.
 * @param {{ru: string, uz: string, fix: string, summary: string}} reply from parseTutorReply
 * @param {{canSpeak: boolean}} options the speaker button needs a Russian voice
 */
export function sceneReply({ ru, uz, fix, summary }, { canSpeak }) {
  return h(
    "article",
    { class: "tcard" },
    h("div", { class: "tcard__head" }, h("p", { class: "tcard__ru", lang: "ru" }, ru), canSpeak && ru !== "" ? speakerButton(ru) : null),
    uz === "" ? null : h("p", { class: "tcard__uz" }, uz),
    fix === NO_FIX ? null : h("div", { class: "tcard__fix" }, h("p", { class: "tcard__label" }, FIX_LABEL), h("p", { class: "tcard__fix-text" }, fix)),
    summary === "" ? null : summaryBlock(summary),
  );
}

/** A line under the chat that tells her what went wrong. */
export const errorNote = (text) => h("p", { class: "tnote tnote--error", role: "alert" }, text);

/** "Ustoz ba'zan xato qilishi mumkin": shown from the first reply on. */
export const aiNote = () => h("p", { class: "tnote tnote--ai", hidden: true }, AI_NOTE);

/** True if she is at (or near) the end of the page, so new text should scroll along. */
export function isNearEnd() {
  const root = document.documentElement;
  return root.scrollHeight - window.scrollY - window.innerHeight < FOLLOW_DISTANCE;
}

/** Scrolls to the end of the page, where the newest message is. */
export function scrollToEnd() {
  window.scrollTo?.({ top: document.documentElement.scrollHeight });
}
