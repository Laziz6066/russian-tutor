// Home screen: the Russian line of the metro. Header with streak, XP and the
// daily goal; a vertical line with one station per level, each with a
// bilingual sign (Uzbek on top, Russian below); the Takrorlash / Ustoz dock.

import { DAILY_GOAL_XP } from "../config.js";
import { currentStreak, dailyXp, localDay } from "../progress.js";
import { reviewQueue } from "../review-queue.js";
import { lockedHint, stationStates } from "../stations.js";
import { band } from "./band.js";
import { h } from "./dom.js";
import { chatIcon, checkIcon, chevronIcon, gearIcon, lockIcon, repeatIcon, starIcon, trainIcon } from "./icons.js";
import { openSheet } from "./sheet.js";

const MAX_DUE_SHOWN = 99;
const STARS_PER_LEVEL = 3;

const SOON_TEXT = "Bu bekat hali tayyor emas. Tez orada ochiladi.";
const STATUS_LABEL = { done: "Tugatilgan", current: "Joriy bekat", locked: "Yopiq", soon: "Tez orada" };

/**
 * @param {object} app
 * @returns {HTMLElement}
 */
export function render(app) {
  const now = new Date();
  const stations = stationStates(app.levels, app.state);
  return h(
    "div",
    { class: "screen map-screen" },
    header(app, now),
    h(
      "main",
      { class: "map" },
      lineTitle(),
      h("ol", { class: "line" }, stations.map((station, i) => stop(app, station, i))),
    ),
    dock(app, now),
  );
}

/**
 * Called by main.js once the map is in the page: puts the current station in
 * the middle of the screen, so "Siz shu yerdasiz" is not below the fold from
 * about station 6 on (also when coming back from a lesson). Instant, never
 * smooth, so it is fine with prefers-reduced-motion.
 * @param {HTMLElement} element the rendered map screen
 */
export function afterShow(element) {
  element.querySelector(".stop--current")?.scrollIntoView({ block: "center", behavior: "auto" });
}

function header(app, now) {
  return band(
    "map",
    h(
      "div",
      { class: "band__row" },
      h("div", { class: "brand" }, h("span", { class: "brand__name" }, "Ruscha"), h("span", { class: "brand__ru", lang: "ru" }, "Русский язык")),
      h("button", { class: "icon-btn icon-btn--light", type: "button", "aria-label": "Sozlamalar", onclick: () => app.go("settings") }, gearIcon()),
    ),
    h(
      "div",
      { class: "stats" },
      chip("🔥", currentStreak(app.state, now), "kun", "Ketma-ket kunlar"),
      chip(starIcon(18), app.state.xp, "XP", "Jami XP"),
    ),
    goalBar(dailyXp(app.state, now)),
  );
}

function chip(icon, value, unit, label) {
  return h(
    "div",
    { class: "chip", role: "group", "aria-label": `${label}: ${value} ${unit}` },
    h("span", { class: "chip__icon", "aria-hidden": "true" }, icon),
    h("strong", { class: "chip__value" }, String(value)),
    h("span", { class: "chip__unit" }, unit),
  );
}

function goalBar(earned) {
  const done = earned >= DAILY_GOAL_XP;
  const shown = Math.min(earned, DAILY_GOAL_XP);
  return h(
    "div",
    {
      class: done ? "goal goal--done" : "goal",
      role: "progressbar",
      "aria-label": "Bugungi maqsad",
      "aria-valuemin": 0,
      "aria-valuemax": DAILY_GOAL_XP,
      "aria-valuenow": shown,
    },
    h(
      "div",
      { class: "goal__top" },
      h("span", { class: "goal__label" }, done ? h("span", { class: "goal__check" }, checkIcon(14), "Maqsad bajarildi!") : "Bugungi maqsad"),
      h("span", { class: "goal__count" }, `${shown} / ${DAILY_GOAL_XP} XP`),
    ),
    h("div", { class: "goal__track" }, h("div", { class: "goal__fill", style: { "--p": shown / DAILY_GOAL_XP } })),
  );
}

function lineTitle() {
  return h(
    "div",
    { class: "line-title" },
    h("span", { class: "line-title__badge", "aria-hidden": "true" }, "R"),
    h("div", {}, h("h1", { class: "line-title__uz" }, "Rus tili liniyasi"), h("p", { class: "line-title__ru", lang: "ru" }, "Русская линия")),
  );
}

function stop(app, station, index) {
  const { level, status, stars } = station;
  const label = `${level.titleUz}, ${level.titleRu}. ${STATUS_LABEL[status]}${status === "done" ? `, ${stars} / 3 yulduz` : ""}`;
  return h(
    "li",
    { class: `stop stop--${status}`, style: { "--i": index } },
    h(
      "button",
      { class: "stop__btn", type: "button", "aria-label": label, onclick: () => onStation(app, station) },
      h("span", { class: "stop__dot", "aria-hidden": "true" }, dotContent(status, level.id)),
      status === "current" ? h("span", { class: "stop__train", "aria-hidden": "true" }, trainIcon()) : null,
      sign(station),
    ),
  );
}

function dotContent(status, levelId) {
  if (status === "locked") return lockIcon(16);
  return h("span", { class: "stop__num" }, String(levelId));
}

function sign({ level, status, stars }) {
  return h(
    "span",
    { class: "sign" },
    status === "current" ? h("span", { class: "sign__here", "aria-hidden": "true" }, "Siz shu yerdasiz") : null,
    h(
      "span",
      { class: "sign__names" },
      h("span", { class: "sign__uz" }, level.titleUz),
      h("span", { class: "sign__ru", lang: "ru" }, level.titleRu),
    ),
    h("span", { class: "sign__meta", "aria-hidden": "true" }, signMeta(status, stars)),
  );
}

function signMeta(status, stars) {
  if (status === "done") return starRow(stars);
  if (status === "current") return h("span", { class: "sign__go" }, chevronIcon(18));
  if (status === "soon") return h("span", { class: "sign__soon" }, "Tez orada");
  return null;
}

/** Three stars, `filled` of them lit. */
function starRow(filled) {
  return h(
    "span",
    { class: "stars" },
    Array.from({ length: STARS_PER_LEVEL }, (_, i) => starIcon(16, i < filled)),
  );
}

function onStation(app, { level, status }) {
  const text = (message) => [h("p", { class: "sheet__text" }, message)];
  let children;
  if (status === "soon") children = text(SOON_TEXT);
  else if (status === "locked") children = text(lockedHint(app.levels, level.id));
  else children = levelSheetBody(app, level);
  openSheet({ title: level.titleUz, subtitle: level.titleRu, children });
}

function levelSheetBody(app, level) {
  const rows = level.lessons.map((lesson, i) => {
    const stars = app.state.lessons[lesson.id]?.stars ?? 0;
    return h(
      "li",
      {},
      h(
        "button",
        {
          class: "lesson-row",
          type: "button",
          onclick: () => app.go("lesson", { levelId: level.id, lessonId: lesson.id }),
        },
        h("span", { class: "lesson-row__num", "aria-hidden": "true" }, String(i + 1)),
        h("span", { class: "lesson-row__title" }, lesson.titleUz),
        h("span", { class: "lesson-row__stars", role: "img", "aria-label": `${stars} / 3 yulduz` }, starRow(stars)),
        h("span", { class: "lesson-row__go", "aria-hidden": "true" }, chevronIcon(16)),
      ),
    );
  });
  return [h("p", { class: "sheet__text" }, level.goalUz), h("h3", { class: "sheet__section" }, "Darslar"), h("ul", { class: "lesson-list" }, rows)];
}

function dock(app, now) {
  const dueCount = reviewQueue(app.state, app.levels, localDay(now), MAX_DUE_SHOWN).length;
  const countText = dueCount >= MAX_DUE_SHOWN ? `${MAX_DUE_SHOWN}+ ta so'z` : `${dueCount} ta so'z`;
  return h(
    "nav",
    { class: "dock", "aria-label": "Asosiy amallar" },
    h(
      "button",
      { class: "dock__btn dock__btn--review", type: "button", disabled: dueCount === 0, onclick: () => app.go("review") },
      repeatIcon(24),
      h("span", { class: "dock__text" }, h("strong", {}, "Takrorlash"), h("small", {}, dueCount > 0 ? countText : "Hozircha yo'q")),
    ),
    h(
      "button",
      { class: "dock__btn dock__btn--tutor", type: "button", onclick: () => app.go("tutor") },
      chatIcon(24),
      h("span", { class: "dock__text" }, h("strong", {}, "Ustoz"), h("small", {}, "Savol berish")),
    ),
  );
}
