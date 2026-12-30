/**
 * Tests: a feature hook rendered under React DOM into a stand-in container, as
 * `src/scene/use-kernel-ready.test.ts` does (the component returns `null`, so React DOM needs no
 * real DOM). `rerender` renders again with new props; `unmount` ends it.
 */
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'

function stubDom() {
  const noop = () => {}
  const win: Record<string, unknown> = {
    addEventListener: noop,
    removeEventListener: noop,
    getSelection: () => null,
    location: { href: '' },
    HTMLIFrameElement: function HTMLIFrameElement() {},
  }
  const doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    addEventListener: noop,
    removeEventListener: noop,
    documentElement: {},
    body: null,
  }
  win.document = doc
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  return {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: doc,
    addEventListener: noop,
    removeEventListener: noop,
    childNodes: [],
    firstChild: null,
    lastChild: null,
    textContent: '',
    appendChild: noop,
    removeChild: noop,
  }
}

export function renderFeatureHook<P>(hook: (props: P) => unknown, props: P) {
  const root = createRoot(stubDom() as unknown as Element)
  const Host = (next: { props: P }) => {
    hook(next.props)
    return null
  }
  const render = (next: P) => flushSync(() => root.render(createElement(Host, { props: next })))
  render(props)
  return { rerender: render, unmount: () => flushSync(() => root.unmount()) }
}
