// The "Savol berish" tab: free questions about Russian, asked in Uzbek.
// The answer is plain text (line breaks kept).

import { h } from "./dom.js";
import { askReply } from "./tutor-chat.js";
import { createConversation } from "./tutor-conversation.js";

const PLACEHOLDER = "Savolingizni yozing…";
const HINT = "Rus tili haqida o'zbekcha so'rang: so'zlar, gaplar, grammatika, talaffuz. Masalan: «Spasibo» nima degani?";

/**
 * @param {{
 *   ask: (call: object) => Promise<string>, levelId: number,
 *   isAlive: () => boolean, onCodeError: () => void,
 * }} options
 *   ask: sends one chat request (the screen adds the Worker address, code and words)
 * @returns {{element: HTMLElement, abort: () => void}}
 */
export function createAskPanel({ ask, levelId, isAlive, onCodeError }) {
  const conversation = createConversation({
    lang: "uz",
    placeholder: PLACEHOLDER,
    request: (call) => ask({ mode: "ask", levelId, ...call }),
    renderReply: askReply,
    isAlive,
    onCodeError,
  });
  const element = h(
    "section",
    { class: "tpanel", role: "tabpanel", id: "tutor-panel-ask", "aria-labelledby": "tutor-tab-ask" },
    h("p", { class: "tintro" }, HINT),
    conversation.log,
    conversation.foot,
  );
  return { element, abort: conversation.abort };
}
