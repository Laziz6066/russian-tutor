// Tiny element builder. Text always goes in as text nodes and attributes via
// setAttribute, so data can never become markup (no innerHTML anywhere).

const SVG_NS = "http://www.w3.org/2000/svg";

const isProps = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Node);

/** Sets one prop: onclick handlers, dataset, style objects, plain attributes. */
function setProp(el, name, value) {
  if (value === null || value === undefined || value === false) return;
  if (name.startsWith("on") && typeof value === "function") {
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
