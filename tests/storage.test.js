import { describe, expect, test, vi } from "vitest";
import { STORAGE_KEY } from "../site/js/config.js";
import { emptyState } from "../site/js/progress.js";
import {
  createStore,
  exportBackup,
  importBackup,
  mergeImported,
  migrate,
  requestPersist,
} from "../site/js/storage.js";

const CORRUPT_KEY = `${STORAGE_KEY}.corrupt`;

/** In-memory stand-in for localStorage. */
function memoryBackend(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

/** Backend that throws on every call, like Safari private mode or a full disk. */
function throwingBackend() {
  const boom = () => {
    throw new Error("SecurityError");
  };
  return { getItem: boom, setItem: boom, removeItem: boom };
}

/** Runs `fn` with globalThis.localStorage temporarily replaced, then restores it. */
function withGlobalLocalStorage(descriptor, fn) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", descriptor);
  try {
    fn();
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
}

function sampleState() {
  return {
    version: 1,
    xp: 120,
    streak: { count: 4, lastDay: "2026-12-19" },
    daily: { day: "2026-12-19", xp: 25 },
    lessons: { "l1-1": { stars: 3 }, "l1-2": { stars: 2 } },
    srs: { privet: { box: 3, due: "2026-12-23" } },
    settings: { onboarded: true, voiceOk: true, accessCode: "secret-code" },
  };
}

describe("createStore", () => {
  test("save/load survive throwing storage", () => {
    const store = createStore(throwingBackend());
    expect(() => store.load()).not.toThrow();
    expect(store.load()).toEqual(emptyState());
    expect(() => store.save(sampleState())).not.toThrow();
    expect(store.save(sampleState())).toBe(false);
    expect(store.available).toBe(false);
  });

  test("createStore(undefined) without a working localStorage is unavailable", () => {
    withGlobalLocalStorage({ value: undefined, configurable: true, writable: true }, () => {
      const store = createStore(undefined);
      expect(store.available).toBe(false);
      expect(store.load()).toEqual(emptyState());
      expect(store.save(emptyState())).toBe(false);
    });
  });

  test("survives localStorage whose property access throws", () => {
    const getter = {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    };
    withGlobalLocalStorage(getter, () => {
      const store = createStore();
      expect(store.available).toBe(false);
      expect(store.load()).toEqual(emptyState());
    });
  });

  test("with no argument it uses globalThis.localStorage", () => {
    const backend = memoryBackend();
    withGlobalLocalStorage({ value: backend, configurable: true, writable: true }, () => {
      const store = createStore();
      expect(store.available).toBe(true);
      expect(store.save(sampleState())).toBe(true);
      expect(backend.data.has(STORAGE_KEY)).toBe(true);
    });
  });

  test("a working backend is available and round-trips state", () => {
    const backend = memoryBackend();
    const store = createStore(backend);
    expect(store.available).toBe(true);
    expect(store.save(sampleState())).toBe(true);
    expect(JSON.parse(backend.data.get(STORAGE_KEY))).toEqual(sampleState());
    expect(store.load()).toEqual(sampleState());
  });

  test("the availability probe leaves no key behind", () => {
    const backend = memoryBackend();
    createStore(backend);
    expect([...backend.data.keys()]).toEqual([]);
  });

  test("an empty backend loads the empty state", () => {
    expect(createStore(memoryBackend()).load()).toEqual(emptyState());
  });

  test("broken JSON under the key loads the empty state", () => {
    const store = createStore(memoryBackend({ [STORAGE_KEY]: "{not json" }));
    expect(store.load()).toEqual(emptyState());
  });

  test("non-object JSON under the key loads the empty state", () => {
    expect(createStore(memoryBackend({ [STORAGE_KEY]: "42" })).load()).toEqual(emptyState());
    expect(createStore(memoryBackend({ [STORAGE_KEY]: "null" })).load()).toEqual(emptyState());
  });

  test("unreadable stored text is copied to the corrupt key before the empty state", () => {
    const backend = memoryBackend({ [STORAGE_KEY]: "{not json" });
    expect(createStore(backend).load()).toEqual(emptyState());
    expect(backend.data.get(CORRUPT_KEY)).toBe("{not json");
    expect(backend.data.get(STORAGE_KEY)).toBe("{not json");
  });

  test("a stored state with an unknown version is copied to the corrupt key", () => {
    const raw = JSON.stringify({ ...sampleState(), version: 2 });
    const backend = memoryBackend({ [STORAGE_KEY]: raw });
    expect(createStore(backend).load()).toEqual(emptyState());
    expect(backend.data.get(CORRUPT_KEY)).toBe(raw);
  });

  test("readable and missing progress leaves no corrupt copy", () => {
    const readable = memoryBackend({ [STORAGE_KEY]: JSON.stringify(sampleState()) });
    createStore(readable).load();
    expect(readable.data.has(CORRUPT_KEY)).toBe(false);
    const empty = memoryBackend();
    createStore(empty).load();
    expect(empty.data.has(CORRUPT_KEY)).toBe(false);
  });

  test("load still returns the empty state when the corrupt copy cannot be written", () => {
    const backend = memoryBackend({ [STORAGE_KEY]: "{not json" });
    const realSet = backend.setItem;
    const store = createStore(backend);
    backend.setItem = (key, value) => {
      if (key === CORRUPT_KEY) throw new Error("QuotaExceededError");
      realSet(key, value);
    };
    expect(() => store.load()).not.toThrow();
    expect(store.load()).toEqual(emptyState());
  });

  test("an old object without srs is migrated on load", () => {
    const old = { version: 1, xp: 50, lessons: { a: { stars: 1 } } };
    const store = createStore(memoryBackend({ [STORAGE_KEY]: JSON.stringify(old) }));
    const loaded = store.load();
    expect(loaded.srs).toEqual({});
    expect(loaded.xp).toBe(50);
    expect(loaded.lessons).toEqual({ a: { stars: 1 } });
  });

  test("save returns false when only setItem throws", () => {
    const backend = memoryBackend();
    const store = createStore(backend);
    backend.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(store.save(sampleState())).toBe(false);
  });

  test("save does not mutate the given state", () => {
    const state = sampleState();
    const snapshot = JSON.parse(JSON.stringify(state));
    createStore(memoryBackend()).save(state);
    expect(state).toEqual(snapshot);
  });
});

describe("migrate", () => {
  test("adds missing srs", () => {
    const { srs: _omitted, ...withoutSrs } = sampleState();
    expect(migrate(withoutSrs).srs).toEqual({});
  });

  test("keeps a complete valid state unchanged", () => {
    expect(migrate(sampleState())).toEqual(sampleState());
  });

  test("migrating the empty state gives the empty state", () => {
    expect(migrate(emptyState())).toEqual(emptyState());
  });

  test("fills missing nested fields from the empty state", () => {
    const migrated = migrate({ version: 1, settings: { onboarded: true } });
    expect(migrated.settings).toEqual({ onboarded: true, voiceOk: null, accessCode: "" });
    expect(migrated.streak).toEqual({ count: 0, lastDay: null });
    expect(migrated.daily).toEqual({ day: null, xp: 0 });
  });

  test("accepts null lastDay and daily.day", () => {
    const migrated = migrate({
      ...emptyState(),
      streak: { count: 0, lastDay: null },
      daily: { day: null, xp: 0 },
    });
    expect(migrated.streak.lastDay).toBeNull();
    expect(migrated.daily.day).toBeNull();
  });

  test("an unknown version gives the empty state", () => {
    expect(migrate({ ...sampleState(), version: 2 })).toEqual(emptyState());
    expect(migrate({ ...sampleState(), version: undefined })).toEqual(emptyState());
  });

  test("non-object input gives the empty state", () => {
    for (const raw of [null, undefined, 7, "text", true, [1, 2]]) {
      expect(migrate(raw)).toEqual(emptyState());
    }
  });

  test("drops unknown extra fields", () => {
    const migrated = migrate({ ...sampleState(), hacked: true, settings: { ...sampleState().settings, extra: 1 } });
    expect(migrated).not.toHaveProperty("hacked");
    expect(migrated.settings).not.toHaveProperty("extra");
  });

  test("replaces fields of the wrong type with defaults", () => {
    const migrated = migrate({ version: 1, xp: "lots", lessons: [], srs: "no", streak: 5 });
    expect(migrated.xp).toBe(0);
    expect(migrated.lessons).toEqual({});
    expect(migrated.srs).toEqual({});
    expect(migrated.streak).toEqual({ count: 0, lastDay: null });
  });

  test("drops srs and lesson entries with an invalid shape", () => {
    const migrated = migrate({
      ...sampleState(),
      srs: {
        ok: { box: 2, due: "2026-12-21" },
        badBox: { box: 9, due: "2026-12-21" },
        badDue: { box: 2, due: "tomorrow" },
        notObject: 5,
      },
      lessons: { good: { stars: 2 }, bad: "x" },
    });
    expect(migrated.srs).toEqual({ ok: { box: 2, due: "2026-12-21" } });
    expect(migrated.lessons).toEqual({ good: { stars: 2 } });
  });

  test("keeps only known fields inside srs and lesson entries", () => {
    const migrated = migrate({
      ...sampleState(),
      srs: { w: { box: 2, due: "2026-12-21", extra: 1 } },
      lessons: { l: { stars: 3, extra: 1 } },
    });
    expect(migrated.srs.w).toEqual({ box: 2, due: "2026-12-21" });
    expect(migrated.lessons.l).toEqual({ stars: 3 });
  });

  test("a __proto__ key from JSON stays plain data", () => {
    const raw = JSON.parse('{"version":1,"srs":{"__proto__":{"box":2,"due":"2026-12-21"}}}');
    const migrated = migrate(raw);
    expect(Object.keys(migrated.srs)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(migrated.srs)).toBe(Object.prototype);
  });

  test("does not mutate the input", () => {
    const raw = { version: 1, xp: 5, settings: { onboarded: true } };
    const snapshot = JSON.parse(JSON.stringify(raw));
    migrate(raw);
    expect(raw).toEqual(snapshot);
  });
});

describe("exportBackup / importBackup", () => {
  test("export has the RT1: prefix and no access code", () => {
    const code = exportBackup(sampleState());
    expect(code.startsWith("RT1:")).toBe(true);
    expect(code).not.toContain("secret-code");
    const json = new TextDecoder().decode(
      Uint8Array.from(atob(code.slice(4)), (c) => c.charCodeAt(0)),
    );
    expect(JSON.parse(json).settings).not.toHaveProperty("accessCode");
  });

  test("round trip equals the state without accessCode", () => {
    const state = sampleState();
    const restored = importBackup(exportBackup(state));
    expect(restored).toEqual({ ...state, settings: { ...state.settings, accessCode: "" } });
  });

  test("import never takes the access code from a backup", () => {
    const withCode = { ...sampleState() };
    const json = JSON.stringify(withCode);
    const code = `RT1:${btoa(json)}`;
    expect(importBackup(code).settings.accessCode).toBe("");
  });

  test("export does not mutate the given state", () => {
    const state = sampleState();
    exportBackup(state);
    expect(state).toEqual(sampleState());
  });

  test("Cyrillic and o' survive the encoding", () => {
    const state = {
      ...sampleState(),
      srs: {
        "привет": { box: 2, due: "2026-12-21" },
        "o'zbek g'oya": { box: 1, due: "2026-12-20" },
        "съешь ещё этих мягких булок": { box: 5, due: "2027-01-03" },
      },
    };
    const restored = importBackup(exportBackup(state));
    expect(restored.srs).toEqual(state.srs);
  });

  test("importBackup rejects garbage and keeps state", () => {
    const backend = memoryBackend();
    const store = createStore(backend);
    store.save(sampleState());
    const before = backend.data.get(STORAGE_KEY);

    expect(() => importBackup("hello")).toThrow("bad_backup");
    expect(() => importBackup("RT1:%%%")).toThrow("bad_backup");
    expect(backend.data.get(STORAGE_KEY)).toBe(before);
    expect(store.load()).toEqual(sampleState());
  });

  test("rejects valid base64 that is not JSON", () => {
    expect(() => importBackup(`RT1:${btoa("not json")}`)).toThrow("bad_backup");
  });

  test("rejects base64 that is not UTF-8", () => {
    expect(() => importBackup(`RT1:${btoa("\xff\xfe\xfd")}`)).toThrow("bad_backup");
  });

  test("rejects JSON that is not an object with version 1", () => {
    const encode = (value) => `RT1:${btoa(JSON.stringify(value))}`;
    expect(() => importBackup(encode([1, 2]))).toThrow("bad_backup");
    expect(() => importBackup(encode("text"))).toThrow("bad_backup");
    expect(() => importBackup(encode(null))).toThrow("bad_backup");
    expect(() => importBackup(encode({ version: 2 }))).toThrow("bad_backup");
    expect(() => importBackup(encode({ xp: 1 }))).toThrow("bad_backup");
  });

  test("rejects empty, whitespace and non-string input", () => {
    for (const value of ["", "RT1:", "   ", null, undefined, 5]) {
      expect(() => importBackup(value)).toThrow("bad_backup");
    }
  });

  test("tolerates surrounding whitespace around a valid code", () => {
    const code = exportBackup(sampleState());
    expect(importBackup(`  ${code}\n`).xp).toBe(120);
  });

  test("whitespace and line breaks inside a pasted code are ignored", () => {
    const code = exportBackup(sampleState());
    const wrapped = code.replace(/(.{12})/g, "$1\n").replace(/(.{5})/g, "$1 ");
    expect(wrapped).toMatch(/\s/);
    expect(importBackup(wrapped)).toEqual(importBackup(code));
    expect(importBackup(`RT\n1:  ${code.slice(4)}`).xp).toBe(120);
  });

  test("zero-width characters inside a pasted code are ignored", () => {
    const code = exportBackup(sampleState());
    const invisible = ["\u200b", "\u200c", "\u200d", "\u200e", "\u200f", "\u2060", "\ufeff"];
    const dirty = [...code].map((char, i) => (i % 6 === 0 ? char + invisible[(i / 6) % invisible.length] : char)).join("");
    expect(dirty.length).toBeGreaterThan(code.length);
    expect(importBackup(dirty)).toEqual(importBackup(code));
    expect(importBackup(`\ufeffRT1:\u200b${code.slice(4)}`).xp).toBe(120);
  });

  test("the thrown error is an Error with message bad_backup", () => {
    expect.assertions(2);
    try {
      importBackup("hello");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe("bad_backup");
    }
  });
});

describe("mergeImported", () => {
  const imported = () => ({
    ...sampleState(),
    xp: 900,
    lessons: { "2-1": { stars: 3 } },
    settings: { onboarded: false, voiceOk: null, accessCode: "" },
  });
  const current = () => ({
    ...sampleState(),
    settings: { onboarded: true, voiceOk: false, accessCode: "device-code" },
  });

  test("takes the progress from the backup", () => {
    const merged = mergeImported(current(), imported());
    expect(merged.xp).toBe(900);
    expect(merged.lessons).toEqual({ "2-1": { stars: 3 } });
    expect(merged.streak).toEqual(imported().streak);
    expect(merged.srs).toEqual(imported().srs);
  });

  test("keeps the access code, voice check and onboarding of this device", () => {
    const merged = mergeImported(current(), imported());
    expect(merged.settings).toEqual({ onboarded: true, voiceOk: false, accessCode: "device-code" });
  });

  test("a restored backup keeps this device's empty voice check too", () => {
    const device = { ...current(), settings: { onboarded: true, voiceOk: null, accessCode: "" } };
    const backup = { ...imported(), settings: { onboarded: true, voiceOk: true, accessCode: "" } };
    expect(mergeImported(device, backup).settings.voiceOk).toBeNull();
  });

  test("does not mutate either argument", () => {
    const now = current();
    const backup = imported();
    mergeImported(now, backup);
    expect(now).toEqual(current());
    expect(backup).toEqual(imported());
  });

  test("works on a real backup code", () => {
    const merged = mergeImported(current(), importBackup(exportBackup(sampleState())));
    expect(merged.xp).toBe(120);
    expect(merged.settings.accessCode).toBe("device-code");
  });
});

describe("requestPersist", () => {
  test("is false when the Storage API is missing", async () => {
    await expect(requestPersist()).resolves.toBe(false);
  });

  test("returns the browser answer", async () => {
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    try {
      await expect(requestPersist()).resolves.toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("errors become false", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        persist: () => Promise.reject(new Error("denied")),
      },
    });
    try {
      await expect(requestPersist()).resolves.toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("synchronous throws become false", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        persist: () => {
          throw new Error("denied");
        },
      },
    });
    try {
      await expect(requestPersist()).resolves.toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
