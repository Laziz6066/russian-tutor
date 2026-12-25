// Two small helpers for requests and answers. Pure: nothing is sent here.
//
//   withHeaders(init, extra)               -> a copy of a fetch init with more headers
//   pickHeaders(headers, names, prefixes)  -> only the answer headers the report may keep

/**
 * A copy of a fetch init with `extra` headers added; the init given is not
 * changed. Header names come out in lower case, and `extra` wins.
 * @param {RequestInit|undefined} init
 * @param {Record<string, string>} extra
 * @returns {RequestInit & {headers: Record<string, string>}}
 */
export function withHeaders(init, extra) {
  const headers = Object.fromEntries(new Headers(init?.headers ?? {}));
  return { ...(init ?? {}), headers: { ...headers, ...extra } };
}

/**
 * The headers of an answer that the report keeps: each of `names` (null when
 * absent) and every header whose name starts with one of `prefixes`. Nothing
 * else gets through.
 * @param {Headers|undefined|null} headers
 * @param {string[]} names
 * @param {string[]} [prefixes]
 * @returns {Record<string, string|null>}
 */
export function pickHeaders(headers, names, prefixes = []) {
  const named = names.map((name) => [name, headers?.get?.(name) ?? null]);
  const prefixed = headers ? [...headers].filter(([name]) => prefixes.some((prefix) => name.startsWith(prefix))) : [];
  return Object.fromEntries([...named, ...prefixed]);
}
