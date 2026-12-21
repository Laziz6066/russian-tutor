// review.html: the owner reads all the Uzbek text of the course here before a
// level is opened to the learner. For every level: its status, goal, and per
// lesson a tip, a table of items (Rus | O'zbek | tr | Izoh) and a table of
// sentences. Everything is shown as text (h()), nothing is validated or
// changed: what is in the JSON files is what the page shows.

import { h } from "./ui/dom.js";

const INDEX_PATH = "content/levels.json";

/**
 * @typedef {Object} ReviewRow
 * @property {{id: number, file: string, titleUz: string, titleRu: string}} entry
 * @property {any|null} level the parsed level file, null when it could not be loaded
 * @property {string|null} error why it could not be loaded
 */

async function fetchJson(fetchFn, path) {
  let response;
  try {
    response = await fetchFn(path);
  } catch (cause) {
    throw new Error(`Could not load ${path}: ${cause?.message ?? "network error"}`, { cause });
  }
  if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status})`);
  try {
    return await response.json();
  } catch (cause) {
    throw new Error(`Could not load ${path}: the file is not valid JSON`, { cause });
  }
}

/**
 * The level index and every level file. A level file that cannot be loaded
 * becomes an `error` on its row; the index failing rejects.
 * @param {typeof fetch} fetchFn
 * @returns {Promise<ReviewRow[]>}
 */
export async function loadReviewData(fetchFn) {
  const entries = await fetchJson(fetchFn, INDEX_PATH);
  if (!Array.isArray(entries)) throw new Error(`${INDEX_PATH} must contain a list of levels`);
  return Promise.all(
    entries.map(async (entry) => {
      try {
        return { entry, level: await fetchJson(fetchFn, `content/${entry.file}`), error: null };
      } catch (error) {
        return { entry, level: null, error: error.message };
      }
    }),
  );
}

// ---------- rendering ----------

const text = (value) => (value === undefined || value === null ? "" : String(value));

function asList(value, name) {
  if (!Array.isArray(value)) throw new Error(`"${name}" is not a list`);
  return value;
}

/** A table cell; `label` is shown in front of the value in the stacked phone layout. */
function cell(label, value, lang) {
  const content = typeof value === "object" && value !== null ? value : text(value);
  return h("td", { "data-label": label, lang, class: content === "" ? "is-empty" : null }, content);
}

/** Izoh: the note, and for a letter its sound and example word. */
function noteCell(item) {
  const lines = [];
  if (text(item.noteUz) !== "") lines.push(h("p", text(item.noteUz)));
  if (item.kind === "letter") {
    lines.push(h("p", { class: "review__letter" }, `Tovush: ${text(item.sound)}`));
    const example = item.example ?? {};
    lines.push(h("p", { class: "review__letter" }, `Misol: ${text(example.ru)} \u2014 ${text(example.uz)} (${text(example.tr)})`));
  }
  return cell("Izoh", lines.length === 0 ? "" : h("div", lines), "uz");
}

function itemRow(item) {
  return h(
    "tr",
    { class: "review-item-row", dataset: { kind: text(item.kind) } },
    cell("Rus", item.ru, "ru"),
    cell("O'zbek", item.uz, "uz"),
    cell("tr", item.tr, "uz"),
    noteCell(item),
  );
}

function sentenceRow(sentence) {
  return h("tr", { class: "review-sentence-row" }, cell("Rus", sentence.ru, "ru"), cell("O'zbek", sentence.uz, "uz"));
}

function table(kind, heads, rows) {
  return h(
    "table",
    { class: `review-table review-table--${kind}` },
    h("thead", h("tr", heads.map((name) => h("th", { scope: "col" }, name)))),
    h("tbody", rows),
  );
}

function lessonBlock(lesson) {
  const items = asList(lesson.items, "items");
  const sentences = asList(lesson.sentences, "sentences");
  return h(
    "article",
    { class: "lesson" },
    h("h3", { class: "lesson__title", lang: "uz" }, `${text(lesson.id)} \u00b7 ${text(lesson.titleUz)}`),
    text(lesson.tipUz) === ""
      ? null
      : h("p", { class: "lesson__tip", lang: "uz" }, h("span", { class: "label" }, "tipUz"), " ", text(lesson.tipUz)),
    table("items", ["Rus", "O'zbek", "tr", "Izoh"], items.map(itemRow)),
    sentences.length === 0 ? null : table("sentences", ["Rus", "O'zbek"], sentences.map(sentenceRow)),
  );
}

function statusBadge(level) {
  return level.approved === true
    ? h("span", { class: "badge badge--open" }, "approved: да \u2014 уровень открыт ученице")
    : h("span", { class: "badge badge--closed" }, "approved: нет \u2014 уровень закрыт («Tez orada»)");
}

function levelStats(level) {
  const lessons = asList(level.lessons, "lessons");
  const total = (field) => lessons.reduce((sum, lesson) => sum + asList(lesson[field], field).length, 0);
  return `Уроков: ${lessons.length} \u00b7 Элементов: ${total("items")} \u00b7 Предложений: ${total("sentences")}`;
}

function levelHeading(entry, level) {
  const titleUz = text(level?.titleUz ?? entry.titleUz);
  const titleRu = text(level?.titleRu ?? entry.titleRu);
  return h("h2", { class: "level__title" }, `${text(entry.id)} \u00b7 `, h("span", { lang: "uz" }, titleUz), " ", h("span", { class: "level__ru", lang: "ru" }, titleRu));
}

function errorLine(message) {
  return h("p", { class: "level__error", role: "alert" }, message);
}

function levelBody(level) {
  return [
    h("div", { class: "level__meta" }, statusBadge(level), h("span", { class: "level__stats" }, levelStats(level))),
    text(level.goalUz) === ""
      ? null
      : h("p", { class: "level__goal", lang: "uz" }, h("span", { class: "label" }, "goalUz"), " ", text(level.goalUz)),
    asList(level.lessons, "lessons").map(lessonBlock),
  ];
}

/** One level; whatever is wrong with it stays inside its own section. */
function levelSection({ entry, level, error }) {
  let body;
  if (error !== null) {
    body = errorLine(`Не удалось загрузить: ${error}`);
  } else {
    try {
      body = levelBody(level);
    } catch (problem) {
      body = errorLine(`Не удалось показать уровень ${text(entry.file)}: ${problem.message}`);
    }
  }
  return h("section", { class: "level", id: `level-${entry.id}`, dataset: { level: text(entry.id) } }, levelHeading(entry, level), body);
}

/**
 * The whole page body.
 * @param {ReviewRow[]} rows
 * @returns {HTMLElement}
 */
export function renderReview(rows) {
  return h(
    "div",
    { class: "review__body" },
    h(
      "header",
      { class: "review__head" },
      h("h1", "Проверка содержания"),
      h("p", { class: "review__lead" }, "Проверьте узбекский текст. Чтобы открыть уровень ученице, скажите Claude „ок“ на уровень."),
    ),
    // Outside the header: a sticky bar stays only inside its parent.
    h("nav", { class: "review__jump", "aria-label": "Уровни" }, rows.map(({ entry }) => h("a", { href: `#level-${entry.id}` }, text(entry.id)))),
    rows.map(levelSection),
  );
}

/**
 * Loads everything and fills `root`.
 * @param {HTMLElement} root
 * @param {typeof fetch} fetchFn
 */
export async function showReview(root, fetchFn) {
  let rows;
  try {
    rows = await loadReviewData(fetchFn);
  } catch (error) {
    console.error("Review page: could not load the course", error);
    root.replaceChildren(h("p", { class: "review__error", role: "alert" }, `Не удалось загрузить список уровней: ${error.message}`));
    return;
  }
  try {
    root.replaceChildren(renderReview(rows));
  } catch (error) {
    console.error("Review page: could not show the course", error);
    root.replaceChildren(h("p", { class: "review__error", role: "alert" }, `Не удалось показать страницу: ${error.message}`));
  }
}

const root = document.getElementById("review");
if (root !== null) showReview(root, (path) => fetch(path, { cache: "no-cache" }));
