import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { canRecognize, hasRussianVoice, recognizeOnce, speak } from "../site/js/speech.js";

const RU_VOICE = { lang: "ru-RU", name: "Milena" };
const EN_VOICE = { lang: "en-US", name: "Samantha" };

/** speechSynthesis stand-in that records the calls made to it. */
function fakeSynth({ voices = [], speakThrows = false } = {}) {
  const listeners = new Map();
  const synth = {
    calls: [],
    voices,
    getVoices: () => synth.voices,
    cancel: () => synth.calls.push("cancel"),
    speak: (utterance) => {
      synth.calls.push("speak");
      synth.utterance = utterance;
      if (speakThrows) throw new Error("speak failed");
    },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    emit: (type) => listeners.get(type)?.(),
  };
  return synth;
}

class FakeUtterance {
  constructor(text) {
    this.text = text;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("hasRussianVoice", () => {
  test("is false when speechSynthesis does not exist", async () => {
    await expect(hasRussianVoice()).resolves.toBe(false);
  });

  test("is true at once when a Russian voice is installed", async () => {
    vi.stubGlobal("speechSynthesis", fakeSynth({ voices: [EN_VOICE, RU_VOICE] }));
    await expect(hasRussianVoice()).resolves.toBe(true);
  });

  test("accepts the underscore form ru_RU used by Android", async () => {
    vi.stubGlobal("speechSynthesis", fakeSynth({ voices: [{ lang: "ru_RU" }] }));
    await expect(hasRussianVoice()).resolves.toBe(true);
  });

  test("waits for voiceschanged when the list starts empty", async () => {
    const synth = fakeSynth();
    vi.stubGlobal("speechSynthesis", synth);
    const answer = hasRussianVoice();
    synth.voices = [RU_VOICE];
    synth.emit("voiceschanged");
    await expect(answer).resolves.toBe(true);
  });

  test("is false after 1.5 s when no Russian voice ever shows up", async () => {
    const synth = fakeSynth({ voices: [EN_VOICE] });
    vi.stubGlobal("speechSynthesis", synth);
    const answer = hasRussianVoice();
    synth.emit("voiceschanged");
    await vi.advanceTimersByTimeAsync(1500);
    await expect(answer).resolves.toBe(false);
  });

  test("a throwing speechSynthesis gives false", async () => {
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => {
        throw new Error("blocked");
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    const answer = hasRussianVoice();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(answer).resolves.toBe(false);
  });
});

describe("speak", () => {
  test("never rejects without speechSynthesis", async () => {
    await expect(speak("Привет")).resolves.toBeUndefined();
  });

  test("never rejects when the browser throws", async () => {
    vi.stubGlobal("speechSynthesis", fakeSynth({ speakThrows: true }));
    await expect(speak("Привет")).resolves.toBeUndefined();
  });

  test("cancels the current speech first, then speaks Russian slowly", async () => {
    const synth = fakeSynth({ voices: [EN_VOICE, RU_VOICE] });
    vi.stubGlobal("speechSynthesis", synth);
    const done = speak("Привет!");
    expect(synth.calls).toEqual(["cancel", "speak"]);
    expect(synth.utterance.text).toBe("Привет!");
    expect(synth.utterance.lang).toBe("ru-RU");
    expect(synth.utterance.rate).toBe(0.85);
    expect(synth.utterance.voice).toBe(RU_VOICE);
    synth.utterance.onend();
    await expect(done).resolves.toBeUndefined();
  });

  test("without a Russian voice it still speaks, with the default voice", async () => {
    const synth = fakeSynth({ voices: [EN_VOICE] });
    vi.stubGlobal("speechSynthesis", synth);
    const done = speak("Привет");
    expect(synth.calls).toEqual(["cancel", "speak"]);
    expect(synth.utterance.voice).toBeUndefined();
    synth.utterance.onerror();
    await expect(done).resolves.toBeUndefined();
  });

  test("resolves by itself if the browser never reports the end", async () => {
    vi.stubGlobal("speechSynthesis", fakeSynth());
    const done = speak("Привет");
    await vi.advanceTimersByTimeAsync(10000);
    await expect(done).resolves.toBeUndefined();
  });

  test("empty text is ignored", async () => {
    const synth = fakeSynth();
    vi.stubGlobal("speechSynthesis", synth);
    await expect(speak("   ")).resolves.toBeUndefined();
    await expect(speak(undefined)).resolves.toBeUndefined();
    expect(synth.calls).toEqual([]);
  });
});

describe("recognition", () => {
  class FakeRecognition {
    static last = null;
    constructor() {
      FakeRecognition.last = this;
    }
    start() {
      this.started = true;
    }
    abort() {
      this.aborted = true;
    }
  }

  test("canRecognize is false without the API and true with a prefixed one", () => {
    expect(canRecognize()).toBe(false);
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    expect(canRecognize()).toBe(true);
  });

  test("recognizeOnce resolves with the heard text in Russian mode", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    const recognition = FakeRecognition.last;
    expect(recognition.lang).toBe("ru-RU");
    expect(recognition.started).toBe(true);
    recognition.onresult({ results: [[{ transcript: "добрый день" }]] });
    recognition.onend();
    await expect(heard).resolves.toBe("добрый день");
  });

  test("recognizeOnce rejects with the error code", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    FakeRecognition.last.onerror({ error: "not-allowed" });
    await expect(heard).rejects.toThrow("not-allowed");
  });

  test("recognizeOnce rejects when unsupported", async () => {
    await expect(recognizeOnce()).rejects.toThrow("unsupported");
  });

  test("recognizeOnce aborts and rejects with timeout when the browser never answers", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    const outcome = expect(heard).rejects.toThrow("timeout");
    await vi.advanceTimersByTimeAsync(9999);
    expect(FakeRecognition.last.aborted).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    expect(FakeRecognition.last.aborted).toBe(true);
  });

  test("on timeout, speech already heard is still returned", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    FakeRecognition.last.onresult({ results: [[{ transcript: "здравствуйте" }]] });
    await vi.advanceTimersByTimeAsync(10000);
    await expect(heard).resolves.toBe("здравствуйте");
    expect(FakeRecognition.last.aborted).toBe(true);
  });

  test("a normal end cancels the timeout: no abort afterwards", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    FakeRecognition.last.onresult({ results: [[{ transcript: "да" }]] });
    FakeRecognition.last.onend();
    await expect(heard).resolves.toBe("да");
    await vi.advanceTimersByTimeAsync(20000);
    expect(FakeRecognition.last.aborted).toBeUndefined();
  });

  test("an error cancels the timeout too", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = recognizeOnce();
    FakeRecognition.last.onerror({ error: "no-speech" });
    await expect(heard).rejects.toThrow("no-speech");
    await vi.advanceTimersByTimeAsync(20000);
    expect(FakeRecognition.last.aborted).toBeUndefined();
  });
});
