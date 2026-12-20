// What the metro map shows for each level. Pure: no DOM, no storage.

import { toLevelMeta } from "./content.js";
import { isLevelUnlocked, levelStars } from "./progress.js";

/**
 * soon    - not approved by the owner yet ("Tez orada")
 * locked  - approved, but the previous level is not finished
 * current - open, not finished: this is where the learner is
 * done    - every lesson has at least one star
 * @typedef {"soon"|"locked"|"current"|"done"} StationStatus
 */

/**
 * @param {import("./load-levels.js").MapLevel[]} levels
 * @param {import("./progress.js").ProgressState} state
 * @returns {{level: import("./load-levels.js").MapLevel, status: StationStatus, stars: number}[]}
 */
export function stationStates(levels, state) {
  const metas = levels.map(toLevelMeta);
  return levels.map((level, i) => {
    const stars = levelStars(metas[i], state);
    return { level, status: statusOf(metas, state, i, stars), stars };
  });
}

/** @returns {StationStatus} */
function statusOf(metas, state, index, stars) {
  const meta = metas[index];
  if (!meta.approved) return "soon";
  if (!isLevelUnlocked(metas, state, meta.id)) return "locked";
  return stars >= 1 ? "done" : "current";
}

/**
 * Uzbek hint for a locked station: which one to finish first.
 * @param {{id: number, titleUz: string}[]} levels
 * @param {number} levelId
 * @returns {string}
 */
export function lockedHint(levels, levelId) {
  const previous = levels.find((level) => level.id === levelId - 1);
  if (!previous) return "Avval oldingi bekatni tugating.";
  return `Avval «${previous.titleUz}» bekatini tugating.`;
}
