// Safe progress storage: load/save that never throw, migration of saved
// data, and backup codes ("RT1:" + base64 of UTF-8 JSON).
// Any storage failure (Safari private mode, full disk, blocked access) must
// leave the game working with progress kept in memory by the caller.

import { STORAGE_KEY } from "./config.js";
import { emptyState } from "./progress.js";

/** Prefix of a backup code; the digit is the backup format version. */
const BACKUP_PREFIX = "RT1:";
const BAD_BACKUP = "bad_backup";
/** Whitespace plus zero-width and byte-order-mark characters. */
const INVISIBLE = /[\s\u200b-\u200f\u2060\ufeff]+/g;
const PROBE_KEY = `${STORAGE_KEY}.probe`;
/** Raw copy of progress that could not be read, so it can be recovered by hand. */
const CORRUPT_KEY = `${STORAGE_KEY}.corrupt`;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BOX = 5;
const BASE64_CHUNK = 0x8000;

const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value) => Number.isFinite(value) && value >= 0;
const isDay = (value) => typeof value === "string" && DAY_PATTERN.test(value);
const isSrsEntry = (value) =>
  isObject(value) &&
  Number.isInteger(value.box) &&
  value.box >= 1 &&
  value.box <= MAX_BOX &&
  isDay(value.due);
const isLesson = (value) => isObject(value) && isCount(value.stars);

/** @returns {{box: number, due: string}|null} a clean copy, or null if invalid */
const toSrsEntry = (value) => (isSrsEntry(value) ? { box: value.box, due: value.due } : null);
/** @returns {{stars: number}|null} a clean copy, or null if invalid */
const toLesson = (value) => (isLesson(value) ? { stars: value.stars } : null);

/**
 * Normalizes every entry of a map and drops the invalid ones. Built with
 * Object.fromEntries so an own key such as "__proto__" stays plain data.
 * @param {any} value
 * @param {(entry: any) => any|null} normalize
 * @returns {Object<string, any>}
 */
function pickEntries(value, normalize) {
  if (!isObject(value)) return {};
  const pairs = Object.entries(value)
    .map(([key, entry]) => [key, normalize(entry)])
    .filter(([, entry]) => entry !== null);
  return Object.fromEntries(pairs);
}

/**
 * Turns whatever was stored (or imported) into a valid ProgressState: known
 * fields only, missing or wrong-typed fields taken from `emptyState()`. An
 * unknown `version` or non-object input gives `emptyState()`. Never mutates
 * its input.
 * @param {any} raw
 * @returns {import("./progress.js").ProgressState}
 */
export function migrate(raw) {
  if (!isObject(raw) || raw.version !== 1) return emptyState();
  const base = emptyState();
  const streak = isObject(raw.streak) ? raw.streak : {};
  const daily = isObject(raw.daily) ? raw.daily : {};
  const settings = isObject(raw.settings) ? raw.settings : {};
  return {
    version: 1,
    xp: isCount(raw.xp) ? raw.xp : base.xp,
    streak: {
      count: isCount(streak.count) ? streak.count : base.streak.count,
      lastDay: isDay(streak.lastDay) ? streak.lastDay : base.streak.lastDay,
    },
    daily: {
      day: isDay(daily.day) ? daily.day : base.daily.day,
      xp: isCount(daily.xp) ? daily.xp : base.daily.xp,
    },
    lessons: pickEntries(raw.lessons, toLesson),
    srs: pickEntries(raw.srs, toSrsEntry),
    settings: {
      onboarded: typeof settings.onboarded === "boolean" ? settings.onboarded : base.settings.onboarded,
      voiceOk: typeof settings.voiceOk === "boolean" ? settings.voiceOk : base.settings.voiceOk,
      accessCode: typeof settings.accessCode === "string" ? settings.accessCode : base.settings.accessCode,
    },
  };
}

/**
 * localStorage cannot even be read in some browsers (Safari private mode
 * throws on the property access), so the lookup itself is guarded.
 * @returns {any}
 */
function defaultBackend() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** True if a value can be written and removed. */
function canWrite(backend) {
  try {
    backend.setItem(PROBE_KEY, "1");
    backend.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Keeps the raw unreadable text under CORRUPT_KEY; a failure here is ignored. */
function keepCorruptCopy(backend, text) {
  try {
    backend.setItem(CORRUPT_KEY, text);
  } catch {
    // Nothing more can be done: the learner starts from an empty state anyway.
  }
}

/**
 * Reads the stored progress. Text that is not valid JSON, or whose version is
 * unknown, is copied aside first and then reported as the empty state.
 * @param {any} backend
 * @returns {import("./progress.js").ProgressState}
 */
function readState(backend) {
  const text = backend.getItem(STORAGE_KEY);
  if (text === null) return emptyState();
  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed) && parsed.version === 1) return migrate(parsed);
  } catch {
    // Bad JSON: handled below, like an unknown version.
  }
  keepCorruptCopy(backend, text);
  return emptyState();
}

/**
 * Progress store over a localStorage-like backend (getItem/setItem/removeItem).
 * Without an argument it uses `globalThis.localStorage`. No method throws.
 * @param {any} [backend]
 * @returns {{load: () => import("./progress.js").ProgressState,
 *            save: (state: import("./progress.js").ProgressState) => boolean,
 *            available: boolean}}
 */
export function createStore(backend) {
  const target = backend === undefined ? defaultBackend() : backend;
  return {
    available: canWrite(target),
    load() {
      try {
        return readState(target);
      } catch {
        return emptyState();
      }
    },
    save(state) {
      try {
        target.setItem(STORAGE_KEY, JSON.stringify(state));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** @param {string} text @returns {string} base64 of the UTF-8 bytes of `text` */
function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
}

/** @param {string} base64 @returns {string} the UTF-8 text; throws on invalid input */
function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * Backup code for the state: "RT1:" + base64(UTF-8 JSON). The access code is
 * left out so a backup can be shared safely.
 * @param {import("./progress.js").ProgressState} state
 * @returns {string}
 */
export function exportBackup(state) {
  const { accessCode: _accessCode, ...settings } = state.settings ?? {};
  return BACKUP_PREFIX + toBase64(JSON.stringify({ ...state, settings }));
}

/**
 * Restores a state from a backup code. Anything that is not a valid code
 * throws Error("bad_backup"), so the caller can keep the current progress.
 * The access code is never taken from a backup.
 * @param {string} code
 * @returns {import("./progress.js").ProgressState}
 */
export function importBackup(code) {
  try {
    // Messengers wrap long codes and may add invisible characters, so all
    // whitespace and zero-width characters are dropped.
    const compact = typeof code === "string" ? code.replace(INVISIBLE, "") : "";
    if (!compact.startsWith(BACKUP_PREFIX)) throw new Error(BAD_BACKUP);
    const parsed = JSON.parse(fromBase64(compact.slice(BACKUP_PREFIX.length)));
    if (!isObject(parsed) || parsed.version !== 1) throw new Error(BAD_BACKUP);
    const restored = migrate(parsed);
    return { ...restored, settings: { ...restored.settings, accessCode: "" } };
  } catch {
    throw new Error(BAD_BACKUP);
  }
}

/**
 * Progress for a restored backup: everything from `imported`, except the
 * settings that belong to this device (access code, voice check result,
 * onboarding done), which stay as they are in `current`. Pure.
 * @param {import("./progress.js").ProgressState} current
 * @param {import("./progress.js").ProgressState} imported
 * @returns {import("./progress.js").ProgressState}
 */
export function mergeImported(current, imported) {
  const { accessCode, voiceOk, onboarded } = current.settings;
  return { ...imported, settings: { ...imported.settings, accessCode, voiceOk, onboarded } };
}

/**
 * Asks the browser not to evict our data. Resolves to false when the API is
 * missing, refused or throws.
 * @returns {Promise<boolean>}
 */
export async function requestPersist() {
  try {
    return (await navigator.storage?.persist?.()) === true;
  } catch {
    return false;
  }
}
