/**
 * `useEditor` under React DOM, rendered into a stand-in container as the FE-4a benchmark does:
 * the components return `null`, so React DOM needs no real DOM.
 */
import { createElement, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEditorRuntime, type EditorRuntime } from '../core/runtime'
import {
  EditorRuntimeProvider,
  useEditor,
  useEditorRuntime,
  useEditorRuntimeInstance,
} from './use-editor'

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
  return {
    win,
    container: {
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
    },
  }
}

let dom: ReturnType<typeof stubDom>
let root: Root | null = null
beforeEach(() => {
  dom = stubDom()
  root = createRoot(dom.container as unknown as Element)
})
afterEach(() => {
  flushSync(() => root?.unmount())
  root = null
})

const render = (tree: ReactNode) => flushSync(() => root!.render(tree))

describe('useEditor', () => {
  it('re-renders a reader only when the node it reads changes', () => {
    const runtime = createEditorRuntime({ dev: false })
    const renders = { message: 0, selected: 0 }
    const seen: { message?: string; selected?: string | null } = {}
    function Message() {
      seen.message = useEditor(useEditorRuntime().feedback.message)
      renders.message += 1
      return null
    }
    function Selected() {
      seen.selected = useEditor(runtime.selection.selected)
      renders.selected += 1
      return null
    }
    render(
      createElement(
        EditorRuntimeProvider,
        { runtime },
        createElement(Message),
        createElement(Selected),
      ),
    )
    expect(renders).toEqual({ message: 1, selected: 1 })

    flushSync(() => runtime.feedback.setMessage('Saved.'))
    expect(renders).toEqual({ message: 2, selected: 1 })
    expect(seen.message).toBe('Saved.')

    // A selection with the same last item: the derived value is unchanged.
    flushSync(() => runtime.selection.setSelection(['a']))
    flushSync(() => runtime.selection.setSelection(['b', 'a']))
    expect(renders).toEqual({ message: 2, selected: 2 })
    expect(seen.selected).toBe('a')
  })

  it('re-renders a selector reader only when the selected part changes', () => {
    const runtime = createEditorRuntime({ dev: false })
    let renders = 0
    let count = 0
    function Count() {
      count = useEditor(runtime.selection.selection, (ids) => ids.length)
      renders += 1
      return null
    }
    render(createElement(Count))
    flushSync(() => runtime.selection.setSelection(['a']))
    flushSync(() => runtime.selection.setSelection(['b']))
    expect(count).toBe(1)
    expect(renders).toBe(2)
  })
})

describe('useEditorRuntimeInstance', () => {
  it('keeps one runtime across renders, exposed while mounted', () => {
    const runtimes: EditorRuntime[] = []
    function Editor(_props: { tick: number }) {
      runtimes.push(useEditorRuntimeInstance({ dev: true }))
      return null
    }
    render(createElement(Editor, { tick: 1 }))
    render(createElement(Editor, { tick: 2 }))
    expect(runtimes[1]).toBe(runtimes[0])
    expect(dom.win.editor).toBe(runtimes[0])
    flushSync(() => root!.unmount())
    root = null
    expect('editor' in dom.win).toBe(false)
  })
})
