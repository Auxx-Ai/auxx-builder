/**
 * Render-isolation tests for the ribbon shell (`HMD-2b` / `C5`):
 * - `RibbonChromeContext` stays stable when only tabs/actions change, while `afterRun` reads the
 *   latest session tab.
 * - `useRibbonModel` / `reuseRibbonModel` keep unchanged tab, group, and button entry references so
 *   `memo`-wrapped `RibbonGroup`, `RibbonEntryButton`, `RibbonItemButton`, `RibbonSplitButton`, and
 *   `RibbonMenuButton` skip re-render when sibling tabs or sibling buttons change.
 * - `RibbonBody` skips `RibbonFoldMeasurer.request()` (`ResizeObserver` unobserve/observe) when
 *   only button disabled/pressed state toggles, and calls it when layout changes.
 */
import { createElement, memo, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { RibbonPreferenceStore } from '../../../ui/ribbon-preference'
import type { ToolbarItem } from '../../actions/registry'
import type { LentRibbon } from './contracts'
import { Ribbon, useRibbonModel } from './ribbon'
import { useRibbonChrome } from './ribbon-context'

interface FakeNode {
  nodeType: number
  nodeName: string
  tagName?: string
  localName?: string
  namespaceURI?: string
  ownerDocument: FakeDocument
  parentNode: FakeNode | null
  childNodes: FakeNode[]
  firstChild: FakeNode | null
  lastChild: FakeNode | null
  nextSibling: FakeNode | null
  previousSibling: FakeNode | null
  attrs: Map<string, string>
  style: Record<string, unknown> & {
    setProperty: (name: string, value: string) => void
    removeProperty: (name: string) => void
  }
  dataset: Record<string, string>
  className: string
  textContent: string
  clientWidth: number
  scrollWidth: number
  offsetWidth: number
  scrollLeft: number
  appendChild: (child: FakeNode) => FakeNode
  insertBefore: (child: FakeNode, before: FakeNode | null) => FakeNode
  removeChild: (child: FakeNode) => FakeNode
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  removeAttribute: (name: string) => void
  hasAttribute: (name: string) => boolean
  addEventListener: () => void
  removeEventListener: () => void
  querySelector: (selector: string) => FakeNode | null
  querySelectorAll: (selector: string) => FakeNode[]
  getClientRects: () => unknown[]
  getBoundingClientRect: () => DOMRect
  closest: () => null
  contains: (target: FakeNode | null) => boolean
}

interface FakeDocument {
  nodeType: 9
  defaultView: FakeWindow
  activeElement: null
  documentElement: FakeNode
  body: FakeNode
  createElement: (tag: string) => FakeNode
  createElementNS: (ns: string, tag: string) => FakeNode
  createTextNode: (text: string) => FakeNode
  addEventListener: () => void
  removeEventListener: () => void
}

interface FakeWindow extends EventTarget {
  window: FakeWindow
  document: FakeDocument
  innerWidth: number
  ResizeObserver: new (
    cb: () => void,
  ) => {
    observe(el: Element): void
    unobserve(el: Element): void
    disconnect(): void
  }
  requestAnimationFrame: (cb: FrameRequestCallback) => number
  cancelAnimationFrame: (id: number) => void
  getSelection: () => null
  location: { href: string }
  HTMLIFrameElement: new () => object
  HTMLElement: new () => object
  Element: new () => object
}

function linkSiblings(parent: FakeNode) {
  const kids = parent.childNodes
  parent.firstChild = kids[0] ?? null
  parent.lastChild = kids[kids.length - 1] ?? null
  for (let i = 0; i < kids.length; i++) {
    kids[i].previousSibling = kids[i - 1] ?? null
    kids[i].nextSibling = kids[i + 1] ?? null
  }
}

function findMatching(root: FakeNode, attr: string, value?: string): FakeNode[] {
  const out: FakeNode[] = []
  const visit = (node: FakeNode) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        const has = child.attrs.has(attr)
        if (has && (value === undefined || child.attrs.get(attr) === value)) out.push(child)
        visit(child)
      }
    }
  }
  visit(root)
  return out
}

function createFakeDom() {
  const observed: FakeNode[] = []
  const unobserved: FakeNode[] = []

  class FakeResizeObserver {
    observe(el: Element) {
      observed.push(el as unknown as FakeNode)
    }
    unobserve(el: Element) {
      unobserved.push(el as unknown as FakeNode)
    }
    disconnect() {}
  }

  const noop = () => {}
  const win = new EventTarget() as FakeWindow

  const makeNode = (tag: string, namespaceURI = 'http://www.w3.org/1999/xhtml'): FakeNode => {
    const attrs = new Map<string, string>()
    const dataset: Record<string, string> = {}
    const node: FakeNode = {
      nodeType: 1,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      localName: tag.toLowerCase(),
      namespaceURI,
      ownerDocument: doc,
      parentNode: null,
      childNodes: [],
      firstChild: null,
      lastChild: null,
      nextSibling: null,
      previousSibling: null,
      attrs,
      style: Object.assign(Object.create(null) as Record<string, unknown>, {
        setProperty(name: string, value: string) {
          ;(this as Record<string, unknown>)[name] = value
        },
        removeProperty(name: string) {
          delete (this as Record<string, unknown>)[name]
        },
      }),
      dataset,
      get className() {
        return attrs.get('class') ?? ''
      },
      set className(value: string) {
        attrs.set('class', value)
      },
      textContent: '',
      clientWidth: 1200,
      scrollWidth: 600,
      offsetWidth: 120,
      scrollLeft: 0,
      appendChild(child: FakeNode) {
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = node
        node.childNodes.push(child)
        linkSiblings(node)
        return child
      },
      insertBefore(child: FakeNode, before: FakeNode | null) {
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = node
        const idx = before ? node.childNodes.indexOf(before) : -1
        if (idx >= 0) node.childNodes.splice(idx, 0, child)
        else node.childNodes.push(child)
        linkSiblings(node)
        return child
      },
      removeChild(child: FakeNode) {
        const idx = node.childNodes.indexOf(child)
        if (idx >= 0) node.childNodes.splice(idx, 1)
        child.parentNode = null
        linkSiblings(node)
        return child
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, String(value))
        if (name.startsWith('data-')) {
          const camel = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
          dataset[camel] = String(value)
        }
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      hasAttribute(name: string) {
        return attrs.has(name)
      },
      addEventListener: noop,
      removeEventListener: noop,
      querySelector(selector: string) {
        return node.querySelectorAll(selector)[0] ?? null
      },
      querySelectorAll(selector: string) {
        const match = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(selector.trim())
        if (!match) return []
        return findMatching(node, match[1], match[2])
      },
      getClientRects: () => [{ width: 100, height: 30 }],
      getBoundingClientRect: () =>
        ({
          x: 0,
          y: 0,
          width: 100,
          height: 30,
          top: 0,
          left: 0,
          right: 100,
          bottom: 30,
          toJSON: () => ({}),
        }) as DOMRect,
      closest: () => null,
      contains(target: FakeNode | null) {
        let cur = target
        while (cur) {
          if (cur === node) return true
          cur = cur.parentNode
        }
        return false
      },
    }
    return node
  }

  const doc: FakeDocument = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    documentElement: null as unknown as FakeNode,
    body: null as unknown as FakeNode,
    createElement: (tag: string) => makeNode(tag),
    createElementNS: (ns: string, tag: string) => makeNode(tag, ns),
    createTextNode: (text: string) =>
      ({
        nodeType: 3,
        nodeName: '#text',
        ownerDocument: doc,
        parentNode: null,
        childNodes: [],
        firstChild: null,
        lastChild: null,
        nextSibling: null,
        previousSibling: null,
        nodeValue: text,
        textContent: text,
      }) as unknown as FakeNode,
    addEventListener: noop,
    removeEventListener: noop,
  }
  doc.documentElement = makeNode('html')
  doc.body = makeNode('body')

  Object.assign(win, {
    window: win,
    document: doc,
    innerWidth: 1400,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: noop,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    getSelection: () => null,
    location: { href: '' },
    HTMLIFrameElement: function HTMLIFrameElement() {},
    HTMLElement: function HTMLElement() {},
    Element: function Element() {},
  })

  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('HTMLElement', win.HTMLElement)
  vi.stubGlobal('Element', win.Element)
  vi.stubGlobal('CSS', { escape: (s: string) => s })

  const container = makeNode('div')
  doc.body.appendChild(container)
  return { container, observed, unobserved }
}

const memoryStore = () => {
  const map = new Map<string, string>()
  return new RibbonPreferenceStore(
    {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
    },
    () => {},
  )
}

let root: Root | null = null
let dom: ReturnType<typeof createFakeDom>

beforeEach(() => {
  dom = createFakeDom()
  root = createRoot(dom.container as unknown as Element)
})

afterEach(() => {
  flushSync(() => root?.unmount())
  root = null
})

const render = (element: ReactElement) => flushSync(() => root!.render(element))

describe('useRibbonModel structural reuse', () => {
  it('keeps unchanged tab, group, and button entry references when a sibling button changes', () => {
    const wallRun1 = vi.fn()
    const wallRun2 = vi.fn()
    const doorRun1 = vi.fn()
    const doorRun2 = vi.fn()

    const makeRibbon = (opts: {
      wallDisabled?: boolean
      viewDisabled?: boolean
      wallRun?: () => void
      doorRun?: () => void
    }): LentRibbon => ({
      app: 'design',
      tabs: [
        {
          id: 'build',
          label: 'Build',
          contextual: false,
          groups: [
            { id: 'model', label: 'Model' },
            { id: 'openings', label: 'Openings' },
          ],
        },
        {
          id: 'view',
          label: 'View',
          contextual: false,
          groups: [{ id: 'show', label: 'Show' }],
        },
      ],
      actions: {
        toolbar: [
          {
            id: 'wall',
            tab: 'build',
            group: 'model',
            label: 'Wall',
            disabled: !!opts.wallDisabled,
            run: opts.wallRun ?? wallRun1,
          },
          {
            id: 'beam',
            tab: 'build',
            group: 'model',
            label: 'Beam',
            disabled: false,
            run: vi.fn(),
          },
          {
            id: 'door',
            tab: 'build',
            group: 'openings',
            label: 'Door',
            disabled: false,
            run: opts.doorRun ?? doorRun1,
          },
          {
            id: 'dims',
            tab: 'view',
            group: 'show',
            label: 'Dims',
            disabled: !!opts.viewDisabled,
            run: vi.fn(),
          },
        ],
        menu: [],
      },
    })

    const snapshots: ReturnType<typeof useRibbonModel>['model'][] = []
    function Probe({ ribbon }: { ribbon: LentRibbon }) {
      snapshots.push(useRibbonModel(ribbon).model)
      return null
    }

    render(createElement(Probe, { ribbon: makeRibbon({}) }))
    // Change only a button on the sibling `view` tab.
    render(createElement(Probe, { ribbon: makeRibbon({ viewDisabled: true, doorRun: doorRun2 }) }))
    expect(snapshots[1][0]).toBe(snapshots[0][0]) // `build` tab completely reused
    expect(snapshots[1][1]).not.toBe(snapshots[0][1]) // `view` tab updated
    // Reused button's handler calls the latest lent function.
    const doorEntry = snapshots[1][0].groups[1].buttons[0]
    expect(doorEntry.kind === 'item' && (doorEntry.item.run(), true)).toBe(true)
    expect(doorRun2).toHaveBeenCalledOnce()
    expect(doorRun1).not.toHaveBeenCalled()

    // Change only `wall` inside `build` › `model`.
    render(
      createElement(Probe, {
        ribbon: makeRibbon({ viewDisabled: true, wallDisabled: true, wallRun: wallRun2 }),
      }),
    )
    expect(snapshots[2][0]).not.toBe(snapshots[1][0]) // `build` tab changed
    expect(snapshots[2][1]).toBe(snapshots[1][1]) // `view` tab reused
    expect(snapshots[2][0].groups[1]).toBe(snapshots[1][0].groups[1]) // `openings` sibling group reused
    expect(snapshots[2][0].groups[0]).not.toBe(snapshots[1][0].groups[0]) // `model` group changed
    expect(snapshots[2][0].groups[0].buttons[0]).not.toBe(snapshots[1][0].groups[0].buttons[0]) // `wall` changed
    expect(snapshots[2][0].groups[0].buttons[1]).toBe(snapshots[1][0].groups[0].buttons[1]) // `beam` sibling reused
  })
})

describe('Ribbon memoization, RibbonChromeContext, and ResizeObserver gating', () => {
  it('skips re-rendering untouched RibbonGroup/RibbonItemButton, keeps chrome stable, and gates measurer.request()', () => {
    const iconRenders: Record<string, number> = { wall: 0, beam: 0, door: 0, dims: 0 }
    const makeIcon = (id: string) =>
      function TrackedIcon() {
        iconRenders[id] += 1
        return null
      }
    const WallIcon = makeIcon('wall')
    const BeamIcon = makeIcon('beam')
    const DoorIcon = makeIcon('door')
    const DimsIcon = makeIcon('dims')

    let chromeRenders = 0
    let lastChrome: ReturnType<typeof useRibbonChrome> | null = null
    const ChromeProbe = memo(function ChromeProbe() {
      chromeRenders += 1
      lastChrome = useRibbonChrome()
      return null
    })
    const stableStart = createElement(ChromeProbe)
    const store = memoryStore()

    const buildRibbon = (opts: {
      wallDisabled?: boolean
      wallPressed?: boolean
      wallLabel?: string
      viewDisabled?: boolean
      extraGroup?: boolean
    }): LentRibbon => ({
      app: 'design',
      tabs: [
        {
          id: 'build',
          label: 'Build',
          contextual: false,
          groups: [
            { id: 'model', label: 'Model' },
            { id: 'openings', label: 'Openings' },
            ...(opts.extraGroup ? [{ id: 'extra', label: 'Extra' }] : []),
          ],
        },
        {
          id: 'view',
          label: 'View',
          contextual: false,
          groups: [{ id: 'show', label: 'Show' }],
        },
      ],
      actions: {
        toolbar: [
          {
            id: 'wall',
            tab: 'build',
            group: 'model',
            label: opts.wallLabel ?? 'Wall',
            icon: WallIcon,
            disabled: !!opts.wallDisabled,
            pressed: !!opts.wallPressed,
            run: vi.fn(),
          },
          {
            id: 'beam',
            tab: 'build',
            group: 'model',
            label: 'Beam',
            icon: BeamIcon,
            disabled: false,
            run: vi.fn(),
          },
          {
            id: 'door',
            tab: 'build',
            group: 'openings',
            label: 'Door',
            icon: DoorIcon,
            disabled: false,
            run: vi.fn(),
          },
          ...(opts.extraGroup
            ? [
                {
                  id: 'stair',
                  tab: 'build',
                  group: 'extra',
                  label: 'Stair',
                  disabled: false,
                  run: vi.fn(),
                } satisfies ToolbarItem,
              ]
            : []),
          {
            id: 'dims',
            tab: 'view',
            group: 'show',
            label: 'Dims',
            icon: DimsIcon,
            disabled: !!opts.viewDisabled,
            run: vi.fn(),
          },
        ],
        menu: [],
      },
    })

    const draw = (ribbon: LentRibbon) =>
      render(
        createElement(
          TooltipProvider,
          null,
          createElement(Ribbon, { ribbon, store, start: stableStart }),
        ),
      )

    const bodyUnobserveCount = () =>
      dom.unobserved.filter((el) => el.className.includes('ribbon-body-row')).length
    const bodyObserveCount = () =>
      dom.observed.filter((el) => el.className.includes('ribbon-body-row')).length

    // 1. Initial mount
    draw(buildRibbon({}))
    expect(iconRenders).toEqual({ wall: 1, beam: 1, door: 1, dims: 0 })
    expect(chromeRenders).toBe(1)
    const initialChrome = lastChrome
    expect(bodyObserveCount()).toBe(1)
    expect(bodyUnobserveCount()).toBe(0)

    // 2. Sibling tab (`view`) button changes -> `build` body, groups, buttons, chrome, and measurer all skip!
    draw(buildRibbon({ viewDisabled: true }))
    expect(iconRenders).toEqual({ wall: 1, beam: 1, door: 1, dims: 0 })
    expect(chromeRenders).toBe(1)
    expect(lastChrome).toBe(initialChrome)
    expect(bodyUnobserveCount()).toBe(0)

    // 3. `wall` disabled + pressed toggles on the active tab ->
    //    `wall` updates, while sibling button `beam`, sibling group `openings` (`door`),
    //    `RibbonChromeContext`, and `measurer.request()` ALL skip!
    draw(buildRibbon({ viewDisabled: true, wallDisabled: true, wallPressed: true }))
    expect(iconRenders).toEqual({ wall: 2, beam: 1, door: 1, dims: 0 })
    expect(chromeRenders).toBe(1)
    expect(bodyUnobserveCount()).toBe(0)
    const wallBtn = dom.container.querySelector('[data-ribbon-button="wall"]')
    expect(wallBtn?.getAttribute('aria-disabled')).toBe('true')
    expect(wallBtn?.getAttribute('aria-pressed')).toBe('true')

    // 4. Relabeling `wall` changes layout signature -> `measurer.request()` runs!
    draw(
      buildRibbon({
        viewDisabled: true,
        wallDisabled: true,
        wallPressed: true,
        wallLabel: 'Curtain Wall',
      }),
    )
    expect(iconRenders).toEqual({ wall: 3, beam: 1, door: 1, dims: 0 })
    expect(bodyUnobserveCount()).toBe(1)
    expect(bodyObserveCount()).toBe(2)

    // 5. Adding a group changes layout signature -> `measurer.request()` runs again,
    //    while untouched `model` and `openings` groups still skip re-render!
    draw(
      buildRibbon({
        viewDisabled: true,
        wallDisabled: true,
        wallPressed: true,
        wallLabel: 'Curtain Wall',
        extraGroup: true,
      }),
    )
    expect(iconRenders).toEqual({ wall: 3, beam: 1, door: 1, dims: 0 })
    expect(bodyUnobserveCount()).toBe(2)
    expect(bodyObserveCount()).toBe(3)
  })
})
