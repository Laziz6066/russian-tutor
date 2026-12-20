// The lesson screen: intro cards, then the exercises one by one, then the end
// screen. The same screen runs a review (Takrorlash): no intro, no stars.
//
//   renderLesson(app, {levelId, lessonId})   a lesson
//   renderLesson(app, {review: true})        a review of due items
//
// Progress is saved once, when the last exercise has been answered (not when
// "Davom etish" is pressed after it, and never for a lesson that was closed
// half-way). What a play-through contains and what it saves is in
// session-plan.js; this file only draws it.

import { createLessonSession } from "../lesson-session.js";
import { currentStreak, localDay, starsFor, xpFor } from "../progress.js";
import { finishSession, planSession } from "../session-plan.js";
import { band, topBar } from "./band.js";
import { h } from "./dom.js";
import { closeIcon } from "./icons.js";
import { releaseKeys } from "./keyboard.js";
import { endView } from "./lesson-end.js";
import { introActions, introCard } from "./lesson-intro.js";
import { verdictPanel } from "./lesson-verdict.js";
import { renderExercise } from "./widgets.js";

/**
 * A tap this soon (ms) after a screen appears is ignored. On a phone the
 * second tap of a double tap on "Davom etish" would otherwise land on the
 * exercise that has just taken its place and could answer it by accident.
 * Chiqish is exempt: leaving is never held back.
 */
export const INPUT_DELAY_MS = 300;

/** Runs `action` the first time only: a double tap on a back button must not go back twice. */
function once(action) {
  let done = false;
  return (...args) => {
    if (done) return undefined;
    done = true;
    return action(...args);
  };
}

const MESSAGES = {
  empty: {
    title: "Takrorlash",
    lead: "Hozircha takrorlaydigan so'z yo'q.",
    note: "Dars o'tganingizdan keyin so'zlar shu yerda paydo bo'ladi.",
  },
  missing: { title: "Dars", lead: "Bu dars topilmadi.", note: "" },
};

/**
 * @param {object} app
 * @param {{levelId?: number, lessonId?: string, review?: boolean}} [params]
 * @returns {HTMLElement}
 */
export function renderLesson(app, params = {}) {
  const plan = planSession(app.state, app.levels, params, { today: localDay(new Date()) });
  if (plan.mode === "empty" || plan.mode === "missing") return messageScreen(app, MESSAGES[plan.mode]);
  return lessonScreen(app, plan);
}

/** Route entry for the review screen. */
export const renderReview = (app) => renderLesson(app, { review: true });

function messageScreen(app, { title, lead, note }) {
  const goBack = once(() => app.back());
  return h(
    "div",
    { class: "screen soon" },
    topBar("lesson-msg", title, { label: "Xaritaga qaytish", onClick: goBack }),
    h(
      "main",
      { class: "soon__body" },
      h("div", { class: "card soon__card" }, h("p", { class: "lead" }, lead), note ? h("p", { class: "note" }, note) : null),
      h("button", { class: "btn btn--primary", type: "button", onclick: goBack }, "Xaritaga qaytish"),
    ),
  );
}

/** The bar at the top of a lesson: how many exercises are done. */
function progressBar(total) {
  const fill = h("div", { class: "lprog__fill" });
  const track = h("div", { class: "lprog", role: "progressbar", "aria-label": "Jarayon", "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": 0 }, fill);
  return {
    element: track,
    set(done) {
      track.setAttribute("aria-valuenow", String(done));
      fill.style.setProperty("--p", String(total === 0 ? 0 : done / total));
    },
  };
}

function lessonScreen(app, plan) {
  const session = createLessonSession(plan.exercises);
  const lessonId = plan.mode === "lesson" ? plan.lesson.id : null;
  const canSpeak = app.state.settings.voiceOk !== false;
  const progress = progressBar(plan.exercises.length);
  const body = h("main", { class: "lesson__body" });
  const foot = h("div", { class: "lesson__foot" });
  const close = h("button", { class: "icon-btn icon-btn--light lesson__close", type: "button", "aria-label": "Chiqish", onclick: () => leave() }, closeIcon());
  const top = band("lesson", h("div", { class: "lesson__row" }, close, progress.element));
  const screen = h("div", { class: `screen lesson lesson--${plan.mode}` }, top, body, foot);
  let saved = false;
  let summary = null;
  /** The view on screen; a typing exercise in it owns a keyboard listener. */
  let shown = null;

  let inputOpensAt = 0;

  /** From now on, taps are ignored for INPUT_DELAY_MS. */
  const armInputGuard = () => {
    inputOpensAt = Date.now() + INPUT_DELAY_MS;
  };

  // One place for the whole screen: a click is stopped before it reaches any button.
  screen.addEventListener(
    "click",
    (event) => {
      if (Date.now() >= inputOpensAt || close.contains(event.target)) return;
      event.stopPropagation();
      event.preventDefault();
    },
    true,
  );

  /** Goes back to the map, once; the exercise on screen stops listening to the keyboard first. */
  const leave = once(() => {
    releaseKeys(shown);
    app.back();
  });

  function show(view, actions = []) {
    armInputGuard();
    releaseKeys(shown);
    shown = view;
    body.replaceChildren(view);
    foot.replaceChildren(...actions);
    window.scrollTo(0, 0);
  }

  function showIntro(index) {
    const total = plan.intro.length;
    const view = introCard(plan.intro[index], { index, total, tipUz: plan.lesson.tipUz, canSpeak });
    const actions = introActions({
      index,
      total,
      onPrev: () => showIntro(index - 1),
      onNext: () => (index === total - 1 ? showExercise() : showIntro(index + 1)),
    });
    show(view, actions);
  }

  const answeredCount = () => {
    const { correct, errors } = session.result();
    return correct + errors;
  };

  function showExercise() {
    const exercise = session.current();
    progress.set(answeredCount());
    show(renderExercise(exercise, (response) => answer(exercise, response)));
  }

  /** The grader the widgets call. A hint (Latin letters) changes nothing else. */
  function answer(exercise, response) {
    const result = session.answer(response);
    if (result.status === "hint") return result;
    saveIfFinished();
    progress.set(answeredCount());
    const note = plan.itemsById.get(exercise.itemId)?.noteUz;
    const panel = verdictPanel({ ex: exercise, result, note, onContinue: once(next) });
    armInputGuard();
    foot.replaceChildren(panel);
    panel.querySelector("[data-focus]")?.focus({ preventScroll: true });
    panel.scrollIntoView?.({ block: "nearest" });
    return result;
  }

  /** Saves the result as soon as the last exercise is answered. */
  function saveIfFinished() {
    const result = session.result();
    if (saved || result.correct + result.errors < result.total) return;
    saved = true;
    const now = new Date();
    const progressed = finishSession(app.state, { lessonId, result, now });
    app.setState(progressed);
    summary = {
      stars: lessonId === null ? null : starsFor(result.errors),
      xp: xpFor(result.correct),
      streak: currentStreak(progressed, now),
      correct: result.correct,
      total: result.total,
    };
  }

  function next() {
    if (session.next() !== null) showExercise();
    else showEnd();
  }

  function showEnd() {
    progress.set(plan.exercises.length);
    const view = endView(summary, leave);
    show(view);
    view.querySelector("[data-focus]")?.focus({ preventScroll: true });
  }

  if (plan.mode === "lesson") showIntro(0);
  else showExercise();
  return screen;
}
