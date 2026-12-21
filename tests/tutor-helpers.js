// Shared helpers for the tutor screen tests: a fake Worker (fetch that answers
// with an SSE stream), levels with progress, and small DOM helpers.

import { ReadableStream } from "node:stream/web";
import { vi } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { createTutorScreen } from "../site/js/ui/tutor.js";
import { fakeApp, mount } from "./app-helpers.js";

export const WORKER = "https://tutor.example.workers.dev";
export const CODE = "kod-12345";
const encoder = new TextEncoder();

const sse = (event, payload) => `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
const delta = (text) => sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
const STOP = sse("message_stop", { type: "message_stop" });

/** A reply of the tutor as the Worker streams it (in two pieces). */
export function wire(text) {
  const middle = Math.ceil(text.length / 2);
  return delta(text.slice(0, middle)) + delta(text.slice(middle)) + STOP;
}

const streamResponse = (body) => ({ ok: true, status: 200, body });
const textBody = (text) => new ReadableStream({ start: (controller) => (controller.enqueue(encoder.encode(wire(text))), controller.close()) });

/** The controls of the stream that `answer.open()` made last. */
export const streams = { last: null };

/** One answer of the fake Worker, for `fakeWorker`. */
export const answer = {
  text: (text) => () => streamResponse(textBody(text)),
  status: (status) => () => ({ ok: false, status, body: null }),
  network: () => () => {
    throw new TypeError("Failed to fetch");
  },
  /** A stream that stays open: the test pushes text and ends it. */
  open: () => (init) => {
    let controller;
    const body = new ReadableStream({ start: (c) => (controller = c) });
    init.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    streams.last = {
      push: (text) => controller.enqueue(encoder.encode(delta(text))),
      finish: () => (controller.enqueue(encoder.encode(STOP)), controller.close()),
      fail: (payload) => controller.enqueue(encoder.encode(sse("error", payload))),
      signal: init.signal,
    };
    return streamResponse(body);
  },
};

/**
 * A fetch that gives the scripted answers one by one. `bodies` collects the
 * parsed request bodies, `calls` the raw calls.
 */
export function fakeWorker(...answers) {
  const queue = [...answers];
  const fetchFn = vi.fn(async (url, init) => {
    const next = queue.shift();
    if (!next) throw new Error("the test did not expect another request");
    return next(init);
  });
  return { fetchFn, bodies: () => fetchFn.mock.calls.map(([, init]) => JSON.parse(init.body)) };
}

const word = (id, ru) => ({ id, kind: "word", ru, uz: "x", tr: "x" });

/** Levels 1..3, each with 2 lessons. Level n has the words "словоn" (letters only). */
export function levels() {
  const names = ["а", "б", "в"];
  return [1, 2, 3].map((id) => ({
    id,
    titleUz: `Bekat ${id}`,
    titleRu: `Станция ${id}`,
    approved: true,
    goalUz: "",
    lessons: [1, 2].map((n) => ({
      id: `${id}-${n}`,
      titleUz: `Dars ${id}.${n}`,
      items: [word(`${id}-w${n}`, `слово${names[id - 1]}${n === 1 ? "" : "я"}`)],
      sentences: [],
    })),
  }));
}

/** An app whose learner has passed every lesson of the levels in `passed`. */
export function appWith({ passed = [1, 2], code = CODE, voiceOk = true } = {}) {
  const lessons = Object.fromEntries(passed.flatMap((id) => [[`${id}-1`, { stars: 3 }], [`${id}-2`, { stars: 2 }]]));
  const state = { ...emptyState(), lessons, settings: { onboarded: true, voiceOk, accessCode: code } };
  return fakeApp({ state, levels: levels() });
}

/** Opens the tutor screen in the page with a fake Worker. */
export function openTutor(app, worker, { workerUrl = WORKER, location = { hostname: "user.github.io", search: "" } } = {}) {
  const screen = mount(createTutorScreen(app, { workerUrl, fetchFn: worker?.fetchFn, location }));
  return screen;
}

export const byText = (root, selector, text) => [...root.querySelectorAll(selector)].find((el) => el.textContent.trim() === text);
export const visible = (root, selector) => [...root.querySelectorAll(selector)].filter((el) => !el.closest("[hidden]") && !el.hidden);

/** The message box of the tab on screen. */
export const field = (screen) => visible(screen, "textarea.tinput__field")[0];

export function type(el, value) {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export const sendButton = (screen) => visible(screen, ".tinput__send")[0];

/** Types `text` into the box on screen and presses Yuborish. */
export function say(screen, text) {
  type(field(screen), text);
  sendButton(screen).click();
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
