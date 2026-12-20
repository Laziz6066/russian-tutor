// Shared test helpers for the screen (DOM) tests: a fake `app` and fake levels.

import { vi } from "vitest";
import { emptyState } from "../site/js/progress.js";

/** A level with `lessons` lessons ("<id>-1", ...). */
export function fakeLevel(id, { approved = true, lessons = 2 } = {}) {
  return {
    id,
    titleUz: `Bekat ${id}`,
    titleRu: `Станция ${id}`,
    approved,
    goalUz: `Maqsad ${id}.`,
    lessons: Array.from({ length: lessons }, (_, i) => ({
      id: `${id}-${i + 1}`,
      titleUz: `Dars ${id}.${i + 1}`,
      items: [],
      sentences: [],
    })),
  };
}

/**
 * The part of `app` the screens use, with spies. `setState` really updates
 * `app.state`, like the real one.
 * @param {{state?: object, levels?: object[]}} [options]
 */
export function fakeApp({ state = emptyState(), levels = [fakeLevel(1), fakeLevel(2)] } = {}) {
  const app = {
    state,
    levels,
    go: vi.fn(),
    back: vi.fn(),
    setState: vi.fn((next) => {
      app.state = next;
    }),
  };
  return app;
}

/** Puts a screen element into the page (focus and scrolling need a connected element). */
export function mount(element) {
  document.body.replaceChildren(element);
  return element;
}
