import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asDom, detachedDocument, type FakeWindow, fakeWindow } from '../test-support/fake-windows'
import {
  isDocument,
  isElement,
  isHTMLElement,
  isHTMLTag,
  isInputLike,
  isNode,
  isWindow,
} from './dom-guards'
import { ownerDocument, ownerWindow } from './owner'
import { MAIN_TILE_WINDOW } from './tile-window-context'

let main: FakeWindow
let tile: FakeWindow

beforeEach(() => {
  main = fakeWindow()
  tile = fakeWindow()
  vi.stubGlobal('window', main)
})
afterEach(() => vi.unstubAllGlobals())

describe('ownerWindow and ownerDocument', () => {
  it("give a node's own window and document, not the main one", () => {
    const element = tile.document.createElement('div')
    expect(ownerWindow(asDom(element))).toBe(tile)
    expect(ownerDocument(asDom(element))).toBe(tile.document)
    expect(ownerWindow(asDom(tile.document))).toBe(tile)
    expect(ownerDocument(asDom(tile.document))).toBe(tile.document)
    expect(ownerWindow(asDom(tile))).toBe(tile)
    expect(ownerDocument(asDom(tile))).toBe(tile.document)
  })

  it("follow an event's view, then its target", () => {
    const keydown = Object.assign(new Event('keydown'), { view: tile })
    expect(ownerWindow(keydown)).toBe(tile)
    const element = tile.document.createElement('canvas')
    const pointer = new Event('pointermove')
    Object.defineProperty(pointer, 'target', { value: element })
    expect(ownerWindow(pointer)).toBe(tile)
    expect(ownerDocument(pointer)).toBe(tile.document)
    const onWindow = new Event('blur')
    tile.dispatchEvent(onWindow)
    expect(ownerWindow(onWindow)).toBe(tile)
  })

  it('fall back to the main window, and keep a detached document', () => {
    expect(ownerWindow(null)).toBe(main)
    expect(ownerDocument(undefined)).toBe(main.document)
    const detached = detachedDocument()
    const element = detached.createElement('div')
    expect(ownerWindow(asDom(element))).toBe(main)
    expect(ownerDocument(asDom(element))).toBe(detached)
  })

  it('read the main window lazily for the default tile window', () => {
    expect(MAIN_TILE_WINDOW.window).toBe(main)
    expect(MAIN_TILE_WINDOW.document).toBe(main.document)
  })
})

describe('DOM guards', () => {
  it("accept another window's objects, which instanceof refuses", () => {
    const element = tile.document.createElement('div')
    expect(element instanceof main.HTMLElement).toBe(false)
    expect(isNode(element)).toBe(true)
    expect(isElement(element)).toBe(true)
    expect(isHTMLElement(element)).toBe(true)
    expect(isDocument(tile.document)).toBe(true)
    expect(isElement(tile.document)).toBe(false)
    expect(isWindow(tile)).toBe(true)
    expect(isWindow(tile.document)).toBe(false)
  })

  it('tell tags, namespaces and typed-text targets apart', () => {
    const doc = tile.document
    expect(isHTMLTag(doc.createElement('input'), 'input')).toBe(true)
    expect(isHTMLTag(doc.createElement('input'), 'textarea')).toBe(false)
    expect(isHTMLElement(doc.createElement('svg', 'http://www.w3.org/2000/svg'))).toBe(false)
    expect(isElement(doc.createElement('svg', 'http://www.w3.org/2000/svg'))).toBe(true)
    for (const tag of ['input', 'textarea', 'select'])
      expect(isInputLike(doc.createElement(tag))).toBe(true)
    const editable = Object.assign(doc.createElement('div'), { isContentEditable: true })
    expect(isInputLike(editable)).toBe(true)
    expect(isInputLike(doc.createElement('button'))).toBe(false)
  })

  it('refuse values that are not DOM objects', () => {
    for (const value of [null, undefined, 1, 'div', {}, { nodeType: 1 }]) {
      expect(isNode(value)).toBe(false)
      expect(isWindow(value)).toBe(false)
    }
  })
})
