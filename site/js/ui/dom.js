// Tiny element builder. Text always goes in as text nodes and attributes via
// setAttribute, so data can never become markup (no innerHTML anywhere).
// Two attribute routes that would still run script are closed: an `on*` prop
// must be a function (a string would become an inline handler), and URL
// attributes may not hold javascript:, data: or vbscript: addresses. Both
// throw, so a mistake is loud instead of silently unsafe.

const SVG_NS = "http://www.w3.org/2000/svg";

const EVENT_PROP = /^on[a-z]+$/i;
/** Attributes that take an address (or, for srcdoc, a whole document). */
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formaction", "xlink:href"]);
const NEVER_ALLOWED = new Set(["srcdoc"]);
const UNSAFE_SCHEME = /^(?:javascript|data|vbscript):/;
/** Browsers ignore control characters and whitespace around and inside a scheme. */
const IGNORED_BY_URL_PARSER = /[\u0000-\u0020\u007f-\u009f]+/g;

const isProps = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Node);

/** True if a URL attribute value could run script when followed or loaded. */
function isUnsafeUrl(value) {
  return UNSAFE_SCHEME.test(String(value).replace(IGNORED_BY_URL_PARSER, "").toLowerCase());
}

/**
 * Throws for the props that must never be set from data. The name is compared
 * in lower case: setAttribute lowercases it, so `HREF` and `SrcDoc` are the
 * same attributes as `href` and `srcdoc`.
 */
function assertSafeProp(name, value) {
  if (EVENT_PROP.test(name) && typeof value !== "function") {
    throw new TypeError(`h(): "${name}" must be a function, not a string (inline handlers are not allowed)`);
  }
  const attribute = name.toLowerCase();
  if (NEVER_ALLOWED.has(attribute)) throw new TypeError(`h(): "${name}" is not allowed`);
  if (URL_ATTRIBUTES.has(attribute) && isUnsafeUrl(value)) {
    throw new TypeError(`h(): unsafe URL in "${name}" (javascript:, data: and vbscript: are not allowed)`);
  }
}

/** Sets one prop: onclick handlers, dataset, style objects, plain attributes. */
function setProp(el, name, value) {
  if (value === null || value === undefined || value === false) return;
  assertSafeProp(name, value);
  if (EVENT_PROP.test(name)) {
    el.addEventListener(name.slice(2).toLowerCase(), value);
  } else if (name === "dataset") {
    Object.assign(el.dataset, value);
  } else if (name === "style" && isProps(value)) {
    for (const [key, css] of Object.entries(value)) el.style.setProperty(key, String(css));
  } else if (name === "value" && "value" in el) {
    el.value = String(value);
  } else {
    el.setAttribute(name, value === true ? "" : String(value));
  }
}

function build(el, props, children) {
  for (const [name, value] of Object.entries(props)) setProp(el, name, value);
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || typeof child === "boolean") continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/**
 * h("button", {class: "btn", onclick: fn}, "Text", otherElement)
 * The props object may be left out: h("p", "Text").
 * @param {string} tag
 * @param {Object|string|Node|Array|null} [props]
 * @param {...(string|number|Node|null|undefined|false|Array)} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const hasProps = isProps(props);
  return build(document.createElement(tag), hasProps ? props : {}, hasProps ? children : [props, ...children]);
}

/** Same as h(), for SVG elements (needs the SVG namespace). */
export function s(tag, props, ...children) {
  const hasProps = isProps(props);
  return build(document.createElementNS(SVG_NS, tag), hasProps ? props : {}, hasProps ? children : [props, ...children]);
}
