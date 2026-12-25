// The tool's own reading of one streamed answer: what the stream held and
// when. It reads its own branch of the response body (ReadableStream.tee), so
// the real client reads the other branch undisturbed.
//
//   meterStream(stream, { clock, startedAt }) -> Promise<StreamFacts>   never rejects
//
// The stream of the Messages API may hold things nobody here has seen yet:
// unknown event types are counted, unknown fields are kept or passed over, and
// nothing in the data can make the meter fail. It has its own small SSE parser
// (the one of the client is not exported), which survives a chunk that ends
// anywhere: inside a multi-byte character, between \r and \n. It stops
// reading at message_stop, the end of an answer, even if the body stays open.

/**
 * @typedef {{index: number|null, type: string, chars: number, signature: boolean}} BlockFacts
 *   one content block: `chars` is the length of its text, thinking, tool input or hidden data
 * @typedef {{
 *   events: Record<string, number>,
 *   blocks: BlockFacts[],
 *   stopReason: string|null,
 *   usage: Record<string, unknown>,
 *   model: string|null,
 *   messageId: string|null,
 *   errors: {type: string|null, message: string|null}[],
 *   aborted: boolean,
 *   raw: string,
 *   firstByteMs: number|null,
 *   firstThinkingMs: number|null,
 *   firstTextMs: number|null,
 *   endMs: number
 * }} StreamFacts
 *   `events`: how many events of each type. `usage`: message_start's usage with
 *   message_delta's on top, merged one level deep (so the final
 *   `output_tokens_details.thinking_tokens` joins the earlier details). `errors`: the
 *   error events. `aborted`: the stream broke (or could not be read) before its
 *   end. `raw`: the whole text read. The marks are milliseconds after
 *   `startedAt`, null for what did not happen: the first byte, the first thinking
 *   block or thinking delta, the first non-empty text; `endMs` is when the stream
 *   ended, broke, or gave its message_stop.
 */

const DEFAULT_EVENT = "message";
const ERROR_EVENT = "error";
const UNKNOWN_BLOCK = "unknown";
const STOP_EVENT = "message_stop";
/** The block types that are the model's thinking. */
export const THINKING_BLOCKS = new Set(["thinking", "redacted_thinking"]);
/** The fields of a block or of a delta whose length counts as the block's characters. */
const CHAR_FIELDS = ["text", "thinking", "partial_json", "data"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const textOrNull = (value) => (typeof value === "string" ? value : null);

/**
 * Server-sent events from text chunks. A line ends with \n, \r\n or \r; a
 * chunk may end anywhere, so an unfinished line waits. Calls
 * onEvent(name, data) at every blank line that closes an event with data.
 * @param {(name: string, data: string) => void} onEvent
 */
function createSseParser(onEvent) {
  let buffer = "";
  let name = "";
  let data = [];
  let skipLineFeed = false;
  const dispatch = () => {
    if (data.length > 0) onEvent(name, data.join("\n"));
    name = "";
    data = [];
  };
  const readLine = (line) => {
    if (line === "") return dispatch();
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") name = value;
    else if (field === "data") data.push(value);
    return undefined;
  };
  return {
    push(chunk) {
      // The \n of a \r\n that was cut in two belongs to the line already read.
      buffer += skipLineFeed && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
      if (chunk !== "") skipLineFeed = false;
      let end = buffer.search(/[\r\n]/);
      while (end >= 0) {
        const isCrLf = buffer[end] === "\r" && buffer[end + 1] === "\n";
        skipLineFeed = buffer[end] === "\r" && end === buffer.length - 1;
        readLine(buffer.slice(0, end));
        buffer = buffer.slice(end + (isCrLf ? 2 : 1));
        end = buffer.search(/[\r\n]/);
      }
    },
    /** The stream ended cleanly: a last event without its blank line still counts. */
    end() {
      if (buffer !== "") readLine(buffer);
      buffer = "";
      dispatch();
    },
  };
}

/** The length of what a block or a delta carries. */
const charsOf = (part) => CHAR_FIELDS.reduce((sum, field) => sum + (typeof part[field] === "string" ? part[field].length : 0), 0);
const hasSignature = (part) => typeof part.signature === "string" && part.signature !== "";

/**
 * The content blocks of one stream, by index. Marks the first thinking and the
 * first non-empty text in `facts`; `now()` is the time of the chunk being read.
 */
function createBlockTable(facts, now) {
  const blocks = new Map();
  return {
    /** The block an event is about; a block that never started is kept as "unknown". */
    at(payload) {
      const index = Number.isInteger(payload.index) ? payload.index : null;
      if (!blocks.has(index)) blocks.set(index, { index, type: UNKNOWN_BLOCK, chars: 0, signature: false });
      return blocks.get(index);
    },
    /** Adds what `part` (a block as it starts, or a delta) carries. */
    add(block, part) {
      const isThinking = THINKING_BLOCKS.has(block.type) || typeof part.thinking === "string";
      const hasText = typeof part.text === "string" && part.text !== "";
      block.chars += charsOf(part);
      block.signature = block.signature || hasSignature(part);
      if (isThinking) facts.firstThinkingMs ??= now();
      if (hasText) facts.firstTextMs ??= now();
    },
    /** Copies of the blocks, in the order they were first seen. */
    list: () => [...blocks.values()].map((block) => ({ ...block })),
  };
}

/** `later` on top of `earlier`, one level deep: a field that is an object on both sides is merged too. */
function mergeOneLevel(earlier, later) {
  const merged = { ...earlier };
  for (const [key, value] of Object.entries(later)) {
    merged[key] = isObject(value) && isObject(earlier[key]) ? { ...earlier[key], ...value } : value;
  }
  return merged;
}

/** What each known event type adds to `facts`. Every payload is an object; its fields may be anything. */
function eventHandlers(facts, blocks) {
  const mergeUsage = (usage) => {
    if (isObject(usage)) facts.usage = mergeOneLevel(facts.usage, usage);
  };
  return {
    message_start(payload) {
      const message = isObject(payload.message) ? payload.message : {};
      facts.model = textOrNull(message.model) ?? facts.model;
      facts.messageId = textOrNull(message.id) ?? facts.messageId;
      facts.stopReason = textOrNull(message.stop_reason) ?? facts.stopReason;
      mergeUsage(message.usage);
    },
    content_block_start(payload) {
      const started = isObject(payload.content_block) ? payload.content_block : {};
      const block = blocks.at(payload);
      block.type = textOrNull(started.type) ?? block.type;
      blocks.add(block, started);
    },
    content_block_delta(payload) {
      blocks.add(blocks.at(payload), isObject(payload.delta) ? payload.delta : {});
    },
    message_delta(payload) {
      const delta = isObject(payload.delta) ? payload.delta : {};
      facts.stopReason = textOrNull(delta.stop_reason) ?? facts.stopReason;
      mergeUsage(payload.usage);
    },
    error(payload) {
      const error = isObject(payload.error) ? payload.error : {};
      facts.errors.push({ type: textOrNull(error.type), message: textOrNull(error.message) });
    },
  };
}

/** Collects the facts of one stream, event by event. `now()` is the time of the chunk being read. */
function createCollector(now) {
  const events = new Map();
  const facts = { stopReason: null, usage: {}, model: null, messageId: null, errors: [], firstThinkingMs: null, firstTextMs: null };
  const blocks = createBlockTable(facts, now);
  const handlers = eventHandlers(facts, blocks);
  return {
    /** One event of the stream: its name and its data as text. */
    add(name, data) {
      let payload = null;
      try {
        payload = JSON.parse(data);
      } catch {
        // Not JSON: the event is counted under its name; an error keeps its text (below).
      }
      const type = isObject(payload) && typeof payload.type === "string" ? payload.type : name || DEFAULT_EVENT;
      events.set(type, (events.get(type) ?? 0) + 1);
      if (!isObject(payload)) {
        if (type === ERROR_EVENT) facts.errors.push({ type: null, message: data });
      } else if (type === ERROR_EVENT || name === ERROR_EVENT) {
        handlers.error(payload);
      } else if (Object.hasOwn(handlers, type)) {
        handlers[type](payload);
      }
    },
    /** A message_stop was read: the answer is complete. */
    stopped: () => events.has(STOP_EVENT),
    /** What was collected so far. */
    result: () => ({ ...facts, events: Object.fromEntries(events), blocks: blocks.list() }),
  };
}

/**
 * Reads the body chunk by chunk, to its end or until `isComplete()` says the
 * answer is whole (the rest is cancelled, not awaited). Resolves false when it broke on the way.
 */
async function readAll(stream, onChunk, isComplete) {
  let reader = null;
  try {
    reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return true;
      onChunk(value);
      if (isComplete()) {
        // A tee branch settles its cancel only when the other branch cancels too: do not wait for it.
        reader.cancel().catch(() => {});
        return true;
      }
    }
  } catch {
    // Broken, cancelled by the time limit, or already taken by another reader:
    // the caller reports it as `aborted` together with what was seen.
    reader?.cancel().catch(() => {});
    return false;
  } finally {
    reader?.releaseLock();
  }
}

/**
 * Reads one streamed answer to its end and says what it held and when.
 * Never rejects: a stream that breaks resolves with `aborted: true` and with
 * everything that was seen before the break.
 *
 * @param {ReadableStream<Uint8Array>|null|undefined} stream the meter's own branch of the body; null when there is no body
 * @param {{clock: () => number, startedAt?: number}} options `clock` gives milliseconds;
 *   `startedAt` is its value when the request was sent (default: now)
 * @returns {Promise<StreamFacts>}
 */
export async function meterStream(stream, { clock, startedAt = clock() }) {
  const since = () => clock() - startedAt;
  const decoder = new TextDecoder();
  let chunkAt = 0;
  let firstByteMs = null;
  let raw = "";
  const collector = createCollector(() => chunkAt);
  const parser = createSseParser(collector.add);
  const take = (text) => {
    raw += text;
    parser.push(text);
  };
  const onChunk = (value) => {
    chunkAt = since();
    const isText = typeof value === "string";
    if ((isText ? value.length : value.byteLength) > 0) firstByteMs ??= chunkAt;
    take(isText ? value : decoder.decode(value, { stream: true }));
  };

  const finished = stream ? await readAll(stream, onChunk, collector.stopped) : true;
  const endMs = since();
  chunkAt = endMs;
  take(decoder.decode());
  if (finished) parser.end();
  const { events, blocks, stopReason, usage, model, messageId, errors, firstThinkingMs, firstTextMs } = collector.result();
  return { events, blocks, stopReason, usage, model, messageId, errors, aborted: !finished, raw, firstByteMs, firstThinkingMs, firstTextMs, endMs };
}
