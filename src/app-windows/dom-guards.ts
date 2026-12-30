/**
 * DOM type checks that hold across windows (tile windows brief, "No cross-realm `instanceof`"):
 * `node instanceof HTMLElement` is false for an element of a tile window, whose `HTMLElement` is
 * another object. These read `nodeType`, `namespaceURI` and `tagName`, which every window shares.
 * The set is what `docs/tasks/tile-windows/inventory.md` found in `src`; add a guard here before
 * writing a new `instanceof` against a DOM class.
 */

const ELEMENT_NODE = 1
const DOCUMENT_NODE = 9
const XHTML = 'http://www.w3.org/1999/xhtml'

/** A DOM node of any window. */
export function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Node).nodeType === 'number' &&
    typeof (value as Node).nodeName === 'string'
  )
}

/** An element (HTML, SVG, MathML) of any window. */
export function isElement(value: unknown): value is Element {
  return isNode(value) && value.nodeType === ELEMENT_NODE
}

/** An HTML element of any window. */
export function isHTMLElement(value: unknown): value is HTMLElement {
  return isElement(value) && value.namespaceURI === XHTML
}

/** An HTML element with this tag (`'input'`, `'canvas'`, …) of any window. */
export function isHTMLTag<K extends keyof HTMLElementTagNameMap>(
  value: unknown,
  tag: K,
): value is HTMLElementTagNameMap[K] {
  return isHTMLElement(value) && value.localName === tag
}

/** A document of any window. */
export function isDocument(value: unknown): value is Document {
  return isNode(value) && value.nodeType === DOCUMENT_NODE
}

/** A window (the main window or a tile window). */
export function isWindow(value: unknown): value is Window {
  return typeof value === 'object' && value !== null && (value as Window).window === value
}

/**
 * An element that takes typed text: an input, a text area, a select or editable content. Keys
 * typed into one belong to it, not to the app's shortcuts.
 */
export function isInputLike(value: unknown): value is HTMLElement {
  if (!isHTMLElement(value)) return false
  const tag = value.localName
  return tag === 'input' || tag === 'textarea' || tag === 'select' || value.isContentEditable
}

const SVG = 'http://www.w3.org/2000/svg'

/**
 * A control drawn in an SVG overlay over the canvas (a datum grip, its 3D/2D tag or head
 * checkbox): a focusable SVG element (its own `tabindex`, as an `SvgHandle` grip has) or one
 * inside a `role="button"` or `role="checkbox"`. While one has focus, Tab moves focus between
 * controls instead of cycling the canvas's picks.
 */
export function isSvgControl(value: unknown): value is Element {
  return (
    isElement(value) &&
    value.namespaceURI === SVG &&
    (value.hasAttribute('tabindex') || value.closest('[role=button],[role=checkbox]') !== null)
  )
}
