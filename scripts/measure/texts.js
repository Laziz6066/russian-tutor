// Everything the measurement tool says on the console. The owner reads it, so
// it is Russian, and the wording is fixed: change a text here and nowhere else.
// Pure: no output happens in this module.

/** @typedef {"scene-open"|"scene-reply"|"scene-last"|"ask"} TurnKind */
/** @typedef {{requests: number, failed: number, cut: number, thinking: number, cached: number}} Totals */

// ---- banners and the hidden prompt ------------------------------------------------

export const BANNER_LOCAL =
  "Замер Ustoz. Режим: локальный. Код Worker работает на этом компьютере, запросы идут в Anthropic с вашим ключом.";
export const BANNER_REHEARSAL =
  "Репетиция замера. Сеть не используется, ключ не нужен: вместо Anthropic отвечает заготовка. Цифры ниже ненастоящие.";

/** @param {string} origin the address of the deployed Worker */
export const bannerWorker = (origin) => `Замер Ustoz. Режим: развёрнутый Worker ${origin}.`;

/**
 * @param {number} n requests when nothing fails
 * @param {number} max requests when every turn uses all its attempts
 */
export const requestsNotice = (n, max) => `Запросов к модели: ${n}. При сбоях возможны повторы, не больше ${max}.`;

/** @param {string} limit DAILY_LIMIT of worker/wrangler.toml */
export const quotaNotice = (limit) => `Каждый запрос через Worker расходует одно из ${limit} сообщений ученицы на сегодня (день по Ташкенту).`;

export const PROMPT_API_KEY = "Ключ Anthropic (ввод скрыт; вставьте ключ и нажмите Enter): ";
export const PROMPT_ACCESS_CODE = "Код доступа ученицы (ввод скрыт; вставьте код и нажмите Enter): ";
export const PROMPT_REHEARSAL = "Проверка скрытого ввода: наберите любое слово и нажмите Enter (на экране оно не появится): ";

/** @param {number} n the length of the value; the value itself is never shown */
export const secretAccepted = (n) => `Принято, длина: ${n}. Значение нигде не печатается и не сохраняется.`;

export const SECRET_EMPTY = "Пустое значение. Замер остановлен.";
/** @param {number} min the least length of a secret that redaction can hide without giving it away */
export const secretTooShort = (min) => `Значение короче ${min} символов: такое нельзя надёжно скрыть в выводе и в отчёте. Замер остановлен.`;
export const KEY_BAD_CHARACTERS =
  "В ключе есть пробел или знак не из латиницы, а ключ Anthropic состоит из латинских букв, цифр, «-» и «_». Замер остановлен.";
export const NOT_A_TERMINAL = "Скрытый ввод работает только в окне терминала. Запустите команду в PowerShell, без перенаправления ввода.";
export const PASTE_HINT = "Ctrl+V здесь не сработал. Вставьте правой кнопкой мыши или сочетанием Ctrl+Shift+V.";
export const CANCELLED = "Отменено.";

// ---- probes of a deployed Worker --------------------------------------------------

export const PROBES_HEADER = "Проверки без расхода лимита:";
export const NOT_A_WORKER = "Адрес не отвечает как Worker репетитора. Замер остановлен.";
/** Under a probe line or a table row whose answer came from Cloudflare, not from the Worker (the brief's addendum). */
export const CLOUDFLARE_BLOCK = "    Cloudflare отклонил запрос до Worker (проверка браузера, ошибка 1010).";

/** The names of the four probes (as the report stores them) and how the console calls them. */
export const PROBE_LABELS = Object.freeze({
  health: "/health",
  "preflight-site": "preflight с адреса сайта",
  "preflight-foreign": "preflight с чужого адреса",
  "wrong-code": "неверный код",
});

export const UNKNOWN = "—";
const PROBE_OK = "ок";
const PROBE_FAILED = "не прошла";

/**
 * One line under PROBES_HEADER.
 * @param {{name: string, ok: boolean, status: number|null}} probe `name` is a key of PROBE_LABELS
 */
export const probeLine = ({ name, ok, status }) =>
  `  ${PROBE_LABELS[name] ?? name}: ${ok ? PROBE_OK : PROBE_FAILED} (HTTP ${status ?? UNKNOWN})`;

// ---- one variant: the head line, the table, the totals ----------------------------

const VARIANT_DEPLOYED = "deployed";

/**
 * The line above the table of a variant.
 * @param {{name: string, label: string, body: object, headers: object}} variant
 */
export function variantHead({ name, label, body, headers }) {
  if (name === VARIANT_DEPLOYED) return `Вариант «${label}»: ответы настоящего Worker.`;
  const added = [
    ...(Object.keys(body ?? {}).length > 0 ? [JSON.stringify(body)] : []),
    ...(Object.keys(headers ?? {}).length > 0 ? [`заголовки ${JSON.stringify(headers)}`] : []),
  ];
  if (added.length === 0) return `Вариант «${label}»: запрос без изменений, как у Worker сегодня.`;
  return `Вариант «${label}»: в запрос добавлено ${added.join(", ")}.`;
}

/** The column titles of the table, in order. */
export const TABLE_TITLES = Object.freeze(["№", "ход", "HTTP", "до текста", "всего", "вход", "кэш зап/чт", "выход", "размышл.", "конец", "формат"]);

export const YES = "да";
export const NO = "нет";

/** The turn numbers of the conversation: 1 opens the scene, 2..9 are her answers 1..8, 10 and 11 are the questions. */
const FIRST_REPLY_INDEX = 2;
const FIRST_ASK_INDEX = 10;

const TURN_NAMES = Object.freeze({
  "scene-open": () => "сцена: начало",
  "scene-reply": (index) => `сцена: ответ ${index - FIRST_REPLY_INDEX + 1}`,
  "scene-last": () => "сцена: ответ 8, итог",
  ask: (index) => `вопрос ${index - FIRST_ASK_INDEX + 1}`,
});

/**
 * The name of a turn in the table. `index` is the turn number of the
 * conversation (1..11); a second or third attempt says so.
 * @param {{kind: TurnKind, index: number, attempt?: number}} turn
 */
export function turnName({ kind, index, attempt = 1 }) {
  const name = TURN_NAMES[kind]?.(index) ?? String(kind);
  return attempt > 1 ? `${name}, попытка ${attempt}` : name;
}

/** Problem code of the format check -> the words of the table. */
export const FORMAT_LABELS = Object.freeze({
  empty: "пустой ответ",
  preamble: "текст до RU:",
  no_uz: "нет UZ",
  no_fix: "нет FIX",
  no_summary: "нет SUMMARY",
  extra_summary: "лишний SUMMARY",
  markdown: "есть Markdown",
});

export const FORMAT_OK = "ок";

/**
 * The "формат" cell: "ок", or the problems in words. No check (an attempt
 * without a reply) is a dash.
 * @param {{ok: boolean, problems: string[]}|null|undefined} format
 */
export function formatCell(format) {
  if (!format) return UNKNOWN;
  if (format.ok || format.problems.length === 0) return FORMAT_OK;
  return format.problems.map((code) => FORMAT_LABELS[code] ?? code).join(", ");
}

const MS_PER_SECOND = 1000;

/** @param {number|null|undefined} ms */
export const seconds = (ms) => (typeof ms === "number" ? `${(ms / MS_PER_SECOND).toFixed(1)} с` : UNKNOWN);

/**
 * The line under a table row whose attempt got no reply.
 * @param {{code: string|null, status: number|null, upstream?: {status: number, type?: string, message?: string}|null}} failure
 *   `upstream` only when Anthropic itself answered with an error
 */
export function noReplyLine({ code, status, upstream = null }) {
  const line = `    нет ответа: ${code ?? UNKNOWN}, HTTP ${status ?? UNKNOWN}`;
  if (!upstream) return line;
  const details = upstream.type || upstream.message ? ` ${upstream.type ?? UNKNOWN}: ${upstream.message ?? UNKNOWN}` : "";
  return `${line}; Anthropic: ${upstream.status ?? UNKNOWN}${details}`;
}

/**
 * The line printed as soon as an attempt is done, while its variant still runs.
 * @param {{kind: TurnKind, index: number, attempt: number, ok: boolean, code?: string|null, totalMs: number|null}} attempt
 */
export function progressLine({ kind, index, attempt, ok, code = null, totalMs }) {
  const outcome = ok ? "ответ" : `нет ответа (${code ?? UNKNOWN})`;
  return `  ${turnName({ kind, index, attempt })}: ${outcome} за ${seconds(totalMs)}`;
}

/** @param {Totals} totals */
export const totalsLine = ({ requests, failed, cut, thinking, cached }) =>
  `Итого: запросов ${requests}, без ответа ${failed}, обрезано лимитом ${cut}, с размышлением ${thinking}, чтение из кэша в ${cached} из ${requests}.`;

// ---- the end of a run -------------------------------------------------------------

/** @param {string} path the absolute path of the report file */
export const reportLine = (path) => `Отчёт: ${path}`;
export const NO_SECRETS_IN_REPORT = "Секретов в отчёте нет: только статусы, счётчики, время и тексты ответов.";

// ---- usage errors of --variants ---------------------------------------------------

/**
 * @param {string} name
 * @param {string[]} known
 */
export const unknownVariant = (name, known) => `Неизвестный вариант «${name}». Есть: ${known.join(", ")}.`;

/** @param {string[]} known */
export const emptyVariantName = (known) => `Пустое имя варианта. Есть: ${known.join(", ")}.`;

// ---- the command line -------------------------------------------------------------

/**
 * What --help prints, and what follows a usage error.
 * @param {readonly {name: string, label: string}[]} variants the variants of local mode, in their order
 */
export const usageText = (variants) =>
  [
    "Использование:",
    "  node scripts/measure-tutor.js                      локальный режим: Worker работает здесь, запросы идут в Anthropic с вашим ключом (платно)",
    "  node scripts/measure-tutor.js --worker <адрес>     развёрнутый Worker (https://<имя>.<поддомен>.workers.dev); каждый запрос расходует сообщение ученицы на сегодня",
    "  node scripts/measure-tutor.js --rehearsal          репетиция: без сети и без настоящего секрета, отвечает заготовка",
    "Параметры:",
    "  --level N        уровень сцены, 2..10 (по умолчанию 2)",
    "  --variants a,b   только локальный режим: какие варианты запустить (по умолчанию все по порядку)",
    "  --help           эта справка",
    "Варианты локального режима:",
    ...variants.map(({ name, label }) => `  ${name.padEnd(13)}  ${label}`),
    "Число запросов печатается до ввода секрета. Отчёт пишется в docs/measurements/ в папке репозитория.",
  ].join("\n");

/** @param {string} option */
export const unknownOption = (option) => `Неизвестный параметр «${option}».`;
/** @param {string} option */
export const missingValue = (option) => `После ${option} нужно значение.`;
/** @param {string} option */
export const repeatedOption = (option) => `Параметр ${option} указан дважды.`;
/** @param {string} text the value given to --level */
export const badLevel = (text) => `Уровень сцены — целое число от 2 до 10, а не «${text}».`;
/** @param {string} argument */
export const extraArgument = (argument) => `Лишний аргумент «${argument}».`;
export const WORKER_AND_REHEARSAL = "--worker и --rehearsal вместе не указываются.";
export const VARIANTS_WITH_WORKER = "--variants работает только в локальном режиме, без --worker.";

// The problems of a --worker address. They do not repeat the address.
export const ADDRESS_NOT_URL = "Адрес Worker не читается как адрес.";
export const ADDRESS_NOT_HTTPS = "Адрес Worker должен начинаться с https://.";
export const ADDRESS_NOT_WORKERS_DEV = "Адрес Worker должен оканчиваться на .workers.dev.";
export const ADDRESS_HAS_CREDENTIALS = "В адресе Worker не должно быть имени пользователя или пароля.";
export const ADDRESS_HAS_EXTRA = "Адрес Worker нужен без пути, параметров и порта: https://<имя>.<поддомен>.workers.dev";

/** @param {string} message why the report file could not be written */
export const reportFailed = (message) => `Отчёт не записан: ${message}`;
/** @param {string} message what broke the run */
export const runFailed = (message) => `Замер прерван из-за ошибки: ${message}`;
