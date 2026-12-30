/**
 * Stand-in windows for unit tests of the app window layer (`src/app-windows/`; Vitest runs in Node,
 * with no DOM): each is its own `EventTarget` with its own document and its own `HTMLElement`-like
 * class, so a test sees what another window's objects look like (no shared prototype, `instanceof`
 * false). Only the members the app window layer reads are there.
 */

const XHTML = 'http://www.w3.org/1999/xhtml'

export interface FakeElement {
  readonly nodeType: 1
  readonly nodeName: string
  readonly localName: string
  readonly namespaceURI: string
  readonly ownerDocument: FakeDocument
  isContentEditable: boolean
}

export interface FakeDocument extends EventTarget {
  readonly nodeType: 9
  readonly nodeName: '#document'
  readonly defaultView: FakeWindow | null
  readonly ownerDocument: null
  readonly body: FakeElement
  createElement(tag: string, namespace?: string): FakeElement
}

export interface FakeWindow extends EventTarget {
  readonly window: FakeWindow
  readonly document: FakeDocument
  /** This window's own element class, as `win.HTMLElement` is. */
  readonly HTMLElement: new () => object
}

/** A window with its document; `detached` gives a document without a window. */
export function fakeWindow(): FakeWindow {
  class OwnHTMLElement {}
  const win = new EventTarget() as FakeWindow & { window: FakeWindow; document: FakeDocument }
  const doc = fakeDocument(win, OwnHTMLElement)
  Object.assign(win, { window: win, document: doc, HTMLElement: OwnHTMLElement })
  return win
}

/** A document with no window, as `document.implementation.createHTMLDocument` gives. */
export function detachedDocument(): FakeDocument {
  return fakeDocument(null, class {})
}

function fakeDocument(view: FakeWindow | null, Element: new () => object): FakeDocument {
  const doc = new EventTarget() as FakeDocument
  const createElement = (tag: string, namespace = XHTML): FakeElement =>
    Object.assign(new Element(), {
      nodeType: 1 as const,
      nodeName: tag.toUpperCase(),
      localName: tag,
      namespaceURI: namespace,
      ownerDocument: doc,
      isContentEditable: false,
    })
  Object.assign(doc, {
    nodeType: 9,
    nodeName: '#document',
    defaultView: view,
    ownerDocument: null,
    createElement,
  })
  Object.assign(doc, { body: createElement('body') })
  return doc
}

/** A stand-in seen as the DOM type it fakes. */
export const asDom = <T>(value: object): T => value as unknown as T
