import { describe, expect, test, vi } from "vitest";
import { TUTOR_ERRORS_UZ, TutorError, parseTutorReply, streamChat, trimHistory } from "../site/js/tutor-client.js";

const URL_OK = "https://tutor.example.workers.dev";
const SECRET_CODE = "sir-kod-12345";
const encoder = new TextEncoder();

// ---- a fake Worker: a Response with an SSE body --------------------------------

const sse = (event, payload) => `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
const delta = (text) =>
  sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
const OPENING = sse("message_start", { type: "message_start", message: { id: "msg_1", role: "assistant" } });
const BLOCK_START = sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
const PING = sse("ping", { type: "ping" });
const CLOSING = sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" } }) + sse("message_stop", { type: "message_stop" });

/** A streamed body that delivers `chunks` (strings or bytes) one by one. */
function streamOf(chunks, { failAfter = false } = {}) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        const chunk = chunks[index];
        index += 1;
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      } else if (failAfter) {
        controller.error(new TypeError("network lost"));
      } else {
        controller.close();
      }
    },
  });
}

const okResponse = (chunks, options) =>
  new Response(streamOf(chunks, options), { status: 200, headers: { "content-type": "text/event-stream" } });
const statusResponse = (status) => new Response(JSON.stringify({ error: "x" }), { status });

/** Cuts bytes into pieces of `size`, so a cut can land inside a JSON string or a Cyrillic letter. */
function cutBytes(text, size) {
  const bytes = encoder.encode(text);
  const pieces = [];
  for (let i = 0; i < bytes.length; i += size) pieces.push(bytes.slice(i, i + size));
  return pieces;
}

const baseOptions = (fetchFn, extra = {}) => ({
  url: URL_OK,
  code: SECRET_CODE,
  mode: "ask",
  levelId: 3,
  knownWords: ["привет"],
  messages: [{ role: "user", content: "Salom nima degani?" }],
  fetchFn,
  ...extra,
});

const FULL_REPLY = "RU: Привет! Как вас зовут?\nUZ: Salom! Ismingiz nima?\nFIX: -";
const THREE_DELTAS = [delta("RU: Привет! Как "), delta("вас зовут?\nUZ: Salom! "), delta("Ismingiz nima?\nFIX: -")];

async function failureOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe("streamChat: reading the stream", () => {
  test("three deltas cut in the middle of the JSON and of Cyrillic letters assemble into the full text", async () => {
    const wire = OPENING + BLOCK_START + PING + THREE_DELTAS.join("") + CLOSING;
    const fetchFn = vi.fn(async () => okResponse(cutBytes(wire, 7)));
    const shown = [];

    const text = await streamChat(baseOptions(fetchFn, { onText: (soFar) => shown.push(soFar) }));

    expect(text).toBe(FULL_REPLY);
    expect(shown.at(-1)).toBe(FULL_REPLY);
    expect(shown).toHaveLength(3);
    for (let i = 1; i < shown.length; i += 1) expect(shown[i].startsWith(shown[i - 1])).toBe(true);
    expect(shown[0]).toBe("RU: Привет! Как ");
  });

  test("works with CRLF line ends, comments, and delta types that carry no text", async () => {
    const thinking = sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hm" } });
    const wire = (": keep-alive\n\n" + OPENING + thinking + delta("Salom") + CLOSING).replaceAll("\n", "\r\n");
    const fetchFn = async () => okResponse(cutBytes(wire, 5));

    expect(await streamChat(baseOptions(fetchFn))).toBe("Salom");
  });

  test("sends one POST to <url>/chat with the code, mode, level, words and messages in the body only", async () => {
    const fetchFn = vi.fn(async () => okResponse([delta("ok"), CLOSING]));
    const messages = [{ role: "user", content: "START" }];

    await streamChat(baseOptions(fetchFn, { url: `${URL_OK}/`, mode: "scene", levelId: 4, messages }));

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [target, init] = fetchFn.mock.calls[0];
    expect(target).toBe(`${URL_OK}/chat`);
    expect(target).not.toContain(SECRET_CODE);
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ code: SECRET_CODE, mode: "scene", levelId: 4, knownWords: ["привет"], messages });
  });

  test("a url that already ends in /chat is used as it is", async () => {
    const fetchFn = vi.fn(async () => okResponse([delta("ok"), CLOSING]));
    await streamChat(baseOptions(fetchFn, { url: `${URL_OK}/chat` }));
    expect(fetchFn.mock.calls[0][0]).toBe(`${URL_OK}/chat`);
  });

  test("passes the abort signal on to fetch", async () => {
    const fetchFn = vi.fn(async () => okResponse([delta("ok"), CLOSING]));
    const { signal } = new AbortController();
    await streamChat(baseOptions(fetchFn, { signal }));
    expect(fetchFn.mock.calls[0][1].signal).toBe(signal);
  });
});

describe("streamChat: errors", () => {
  test.each([
    [401, "code"],
    [429, "limit"],
    [502, "upstream"],
    [400, "bad_request"],
    [403, "origin"],
    [500, "upstream"],
    [404, "upstream"],
  ])("HTTP %i is a TutorError with code %s", async (status, code) => {
    const error = await failureOf(streamChat(baseOptions(async () => statusResponse(status))));
    expect(error).toBeInstanceOf(TutorError);
    expect(error.code).toBe(code);
  });

  test("a refused fetch is a network error", async () => {
    const error = await failureOf(streamChat(baseOptions(async () => Promise.reject(new TypeError("Failed to fetch")))));
    expect(error).toBeInstanceOf(TutorError);
    expect(error.code).toBe("network");
  });

  test("an empty, blank or missing url is not_configured and nothing is sent", async () => {
    for (const url of ["", "   ", undefined, null]) {
      const fetchFn = vi.fn();
      const error = await failureOf(streamChat(baseOptions(fetchFn, { url })));
      expect(error).toBeInstanceOf(TutorError);
      expect(error.code).toBe("not_configured");
      expect(fetchFn).not.toHaveBeenCalled();
    }
  });

  test("an `event: error` in the middle of the stream is a stream error; the text so far was still shown", async () => {
    const overloaded = sse("error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } });
    const fetchFn = async () => okResponse([OPENING, delta("RU: При"), overloaded, delta("never seen"), CLOSING]);
    const shown = [];

    const error = await failureOf(streamChat(baseOptions(fetchFn, { onText: (soFar) => shown.push(soFar) })));

    expect(error).toBeInstanceOf(TutorError);
    expect(error.code).toBe("stream");
    expect(shown).toEqual(["RU: При"]);
  });

  test("an error payload under another event name is a stream error as well", async () => {
    const wire = sse("message", { type: "error", error: { type: "api_error" } });
    const error = await failureOf(streamChat(baseOptions(async () => okResponse([delta("a"), wire]))));
    expect(error.code).toBe("stream");
  });

  test("a connection that breaks while reading is a stream error", async () => {
    const error = await failureOf(streamChat(baseOptions(async () => okResponse([delta("RU: При")], { failAfter: true }))));
    expect(error).toBeInstanceOf(TutorError);
    expect(error.code).toBe("stream");
  });

  test("a stream that ends without message_stop is cut off: a stream error, not a short reply", async () => {
    const error = await failureOf(streamChat(baseOptions(async () => okResponse([OPENING, delta("RU: При")]))));
    expect(error.code).toBe("stream");
  });

  test("a stream that finishes with no text at all is a stream error", async () => {
    const error = await failureOf(streamChat(baseOptions(async () => okResponse([OPENING, CLOSING]))));
    expect(error.code).toBe("stream");
  });

  test("the error never carries the access code", async () => {
    const error = await failureOf(streamChat(baseOptions(async () => statusResponse(401))));
    expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toContain(SECRET_CODE);
  });
});

describe("streamChat: abort", () => {
  /** A fetch whose stream waits for the caller and fails like a browser does when aborted. */
  function hangingFetch() {
    return async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(delta("RU: При")));
            init.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          },
        }),
        { status: 200 },
      );
  }

  test("aborting in the middle of the stream rejects with an AbortError, not a TutorError", async () => {
    const controller = new AbortController();
    const promise = streamChat(baseOptions(hangingFetch(), { signal: controller.signal, onText: () => controller.abort() }));

    const error = await failureOf(promise);

    expect(error).not.toBeInstanceOf(TutorError);
    expect(error.name).toBe("AbortError");
  });

  test("a fetch rejected by the abort is an AbortError, not a network error", async () => {
    const controller = new AbortController();
    const fetchFn = async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    };

    const error = await failureOf(streamChat(baseOptions(fetchFn, { signal: controller.signal })));

    expect(error).not.toBeInstanceOf(TutorError);
    expect(error.name).toBe("AbortError");
  });
});

describe("TUTOR_ERRORS_UZ", () => {
  const CODES = ["not_configured", "network", "code", "limit", "upstream", "stream", "bad_request", "origin"];

  test("has a short text for every error code", () => {
    for (const code of CODES) {
      expect(typeof TUTOR_ERRORS_UZ[code]).toBe("string");
      expect(TUTOR_ERRORS_UZ[code].length).toBeGreaterThan(10);
      expect(TUTOR_ERRORS_UZ[code].length).toBeLessThan(160);
    }
    expect(Object.keys(TUTOR_ERRORS_UZ).sort()).toEqual([...CODES].sort());
  });

  test("uses the plain ASCII apostrophe and no Cyrillic", () => {
    for (const text of Object.values(TUTOR_ERRORS_UZ)) {
      expect(text).not.toMatch(/[\u02bb\u02bc\u2018\u2019\u00b4`]/);
      expect(text).not.toMatch(/\p{Script=Cyrillic}/u);
    }
  });
});

describe("parseTutorReply", () => {
  test("splits the three lines of a full reply", () => {
    expect(parseTutorReply("RU: Здравствуйте! Как вас зовут?\nUZ: Salom! Ismingiz nima?\nFIX: Ismingiz to'g'ri.")).toEqual({
      ru: "Здравствуйте! Как вас зовут?",
      uz: "Salom! Ismingiz nima?",
      fix: "Ismingiz to'g'ri.",
      summary: "",
    });
  });

  test("keeps '-' as the fix when there is nothing to fix", () => {
    expect(parseTutorReply("RU: Привет!\nUZ: Salom!\nFIX: -").fix).toBe("-");
    expect(parseTutorReply("RU: Привет!\nUZ: Salom!\nFIX: —").fix).toBe("-");
    expect(parseTutorReply("RU: Привет!\nUZ: Salom!\nFIX:").fix).toBe("-");
  });

  test("an incomplete reply (stream stopped early) gives the lines it has", () => {
    expect(parseTutorReply("RU: Привет!")).toEqual({ ru: "Привет!", uz: "", fix: "-", summary: "" });
    expect(parseTutorReply("RU: Привет!\nUZ: Salom!")).toEqual({ ru: "Привет!", uz: "Salom!", fix: "-", summary: "" });
  });

  test("text without any of the lines goes whole into ru", () => {
    expect(parseTutorReply("Просто текст без формата.\nВторая строка.")).toEqual({
      ru: "Просто текст без формата.\nВторая строка.",
      uz: "",
      fix: "-",
      summary: "",
    });
    expect(parseTutorReply("")).toEqual({ ru: "", uz: "", fix: "-", summary: "" });
  });

  test("labels are found in any letter case, with spaces around the colon", () => {
    const reply = parseTutorReply("ru : Привет!\nUz: Salom!\nfix :  -");
    expect(reply).toEqual({ ru: "Привет!", uz: "Salom!", fix: "-", summary: "" });
  });

  test("a line without a label continues the line above it; CRLF is fine", () => {
    const reply = parseTutorReply("RU: Привет!\r\nUZ: Salom!\r\nFIX: Yozing:\r\n«Меня зовут Ali».");
    expect(reply.fix).toBe("Yozing:\n«Меня зовут Ali».");
    expect(reply.ru).toBe("Привет!");
  });

  test("a SUMMARY block after the three lines is returned separately, with its tips", () => {
    const text = [
      "RU: Всего доброго!",
      "UZ: Xayr, omad!",
      "FIX: -",
      "",
      "SUMMARY: Yaxshi ish qildingiz!",
      "- Salomlashishni takrorlang.",
      "- «Меня зовут» ni ishlating.",
    ].join("\n");

    const reply = parseTutorReply(text);

    expect(reply.ru).toBe("Всего доброго!");
    expect(reply.uz).toBe("Xayr, omad!");
    expect(reply.fix).toBe("-");
    expect(reply.summary).toBe("Yaxshi ish qildingiz!\n- Salomlashishni takrorlang.\n- «Меня зовут» ni ishlating.");
  });

  test("a SUMMARY whose first line is empty still gets its tips", () => {
    const reply = parseTutorReply("RU: Пока!\nUZ: Xayr!\nFIX: -\n\nSUMMARY:\n- Birinchi.\n- Ikkinchi.");
    expect(reply.summary).toBe("- Birinchi.\n- Ikkinchi.");
    expect(reply.fix).toBe("-");
  });

  test("a reply without SUMMARY has an empty summary", () => {
    expect(parseTutorReply("RU: Да.\nUZ: Ha.\nFIX: -").summary).toBe("");
  });

  test("model text is returned as plain strings, never interpreted", () => {
    const reply = parseTutorReply('RU: <img src=x onerror="alert(1)">\nUZ: <b>x</b>\nFIX: -');
    expect(reply.ru).toBe('<img src=x onerror="alert(1)">');
    expect(reply.uz).toBe("<b>x</b>");
  });
});

describe("trimHistory", () => {
  const turn = (i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `m${i}` });
  /** user, assistant, ..., user: `count` messages (count is odd) */
  const history = (count) => Array.from({ length: count }, (_, i) => turn(i));

  test("a short history is returned unchanged", () => {
    const messages = history(7);
    expect(trimHistory(messages)).toEqual(messages);
  });

  test("keeps the last messages and never starts with an assistant message", () => {
    for (const count of [15, 17, 19]) {
      const trimmed = trimHistory(history(count), 16);
      expect(trimmed[0].role).toBe("user");
      expect(trimmed.at(-1).role).toBe("user");
      expect(trimmed.length % 2).toBe(1);
      expect(trimmed.length).toBeLessThanOrEqual(16);
      expect(trimmed.at(-1).content).toBe(`m${count - 1}`);
    }
  });

  test("a 17-message history loses its first user message and the assistant message after it", () => {
    const trimmed = trimHistory(history(17), 16);
    expect(trimmed).toHaveLength(15);
    expect(trimmed[0].content).toBe("m2");
  });

  test("alternation is kept", () => {
    const trimmed = trimHistory(history(19));
    trimmed.forEach((message, i) => expect(message.role).toBe(i % 2 === 0 ? "user" : "assistant"));
  });

  test("honours another max and does not change its input", () => {
    const messages = history(9);
    const copy = structuredClone(messages);
    const trimmed = trimHistory(messages, 4);
    expect(trimmed.map((m) => m.content)).toEqual(["m6", "m7", "m8"]);
    expect(messages).toEqual(copy);
  });

  test("an empty history stays empty", () => {
    expect(trimHistory([])).toEqual([]);
  });
});
