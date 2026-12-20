// Thin wrapper over the browser speech APIs. Speech is a nice extra, never a
// requirement: nothing here may throw into the game. On iPhone the first
// speak() must run inside a tap handler (an iOS rule), so speak() starts the
// utterance synchronously, before any await.

const LANG = "ru-RU";
/** A little slower than normal: the learner copies this pronunciation. */
const RATE = 0.85;
const VOICES_WAIT_MS = 1500;
/** The browser sometimes never reports the end of an utterance (iOS). */
const SPEAK_FALLBACK_MS = 10000;
/** Some browsers fire neither `end` nor `error` for a stuck microphone session. */
const RECOGNITION_TIMEOUT_MS = 10000;

/** @returns {SpeechSynthesis|null} */
function synth() {
  try {
    return globalThis.speechSynthesis ?? null;
  } catch {
    return null;
  }
}

/** Android reports "ru_RU", browsers "ru-RU". */
const isRussian = (voice) => String(voice?.lang ?? "").toLowerCase().startsWith("ru");

/** @returns {SpeechSynthesisVoice|undefined} */
function findRussianVoice(speechSynthesis) {
  try {
    return speechSynthesis.getVoices().find(isRussian);
  } catch {
    return undefined;
  }
}

/**
 * True if the device has a Russian voice. The voice list is often empty at
 * first and filled later, so this waits for `voiceschanged` for up to 1.5 s.
 * Resolves false when there is no speechSynthesis at all.
 * @returns {Promise<boolean>}
 */
export function hasRussianVoice() {
  const speechSynthesis = synth();
  if (!speechSynthesis) return Promise.resolve(false);
  if (findRussianVoice(speechSynthesis)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      clearTimeout(timer);
      try {
        speechSynthesis.removeEventListener("voiceschanged", onChange);
      } catch {
        // Nothing to clean up.
      }
      resolve(findRussianVoice(speechSynthesis) !== undefined);
    };
    const onChange = () => {
      if (findRussianVoice(speechSynthesis)) finish();
    };
    timer = setTimeout(finish, VOICES_WAIT_MS);
    try {
      speechSynthesis.addEventListener("voiceschanged", onChange);
    } catch {
      finish();
    }
  });
}

/**
 * Says `text` in Russian. Stops whatever is being said first. Never throws
 * or rejects; resolves when the speech ends (or fails, or after 10 s).
 * @param {string} text
 * @returns {Promise<void>}
 */
export function speak(text) {
  return new Promise((resolve) => {
    try {
      const speechSynthesis = synth();
      const clean = String(text ?? "").trim();
      if (!speechSynthesis || clean === "" || typeof SpeechSynthesisUtterance === "undefined") {
        resolve();
        return;
      }
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = LANG;
      utterance.rate = RATE;
      const voice = findRussianVoice(speechSynthesis);
      if (voice) utterance.voice = voice;
      const timer = setTimeout(resolve, SPEAK_FALLBACK_MS);
      const finish = () => {
        clearTimeout(timer);
        resolve();
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      speechSynthesis.speak(utterance);
    } catch {
      resolve();
    }
  });
}

/** @returns {(new () => any)|null} */
function recognitionClass() {
  return globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition ?? null;
}

/** True if the browser can turn speech into text. */
export function canRecognize() {
  return recognitionClass() !== null;
}

/**
 * Listens once and resolves with the recognized Russian text ("" if nothing
 * was heard). Rejects with Error("unsupported"), with an Error whose message
 * is the browser's error code ("not-allowed", "no-speech", ...), or with
 * Error("timeout") when the browser reports nothing for 10 s (the session
 * is aborted first; speech that was already heard is returned instead).
 * @returns {Promise<string>}
 */
export function recognizeOnce() {
  return new Promise((resolve, reject) => {
    const Recognition = recognitionClass();
    if (Recognition === null) {
      reject(new Error("unsupported"));
      return;
    }
    let timer = null;
    try {
      const recognition = new Recognition();
      let heard = "";
      const settle = (done) => {
        clearTimeout(timer);
        done();
      };
      recognition.lang = LANG;
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        heard = Array.from(event.results, (result) => result[0].transcript).join(" ").trim();
      };
      recognition.onerror = (event) => settle(() => reject(new Error(event?.error || "speech_error")));
      recognition.onend = () => settle(() => resolve(heard));
      timer = setTimeout(() => {
        try {
          recognition.abort();
        } catch {
          // The session is dropped below either way.
        }
        if (heard) resolve(heard);
        else reject(new Error("timeout"));
      }, RECOGNITION_TIMEOUT_MS);
      recognition.start();
    } catch (error) {
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error("speech_error"));
    }
  });
}
