/**
 * Render-isolation tests for `RowSettingsTile` and `SettingsTile` (`HMD-2b` / `C5`):
 * - `MemoSettingsTile` skips re-render when unrelated toolbar or menu actions change.
 * - Changes to `settings`-homed or `help` actions still re-render `SettingsTile`.
 * - Opening `HelpMenuSearch` (via ⇧⌘/) reads the latest full `menus.actions` and `ribbon`, and
 *   receives live updates while open.
 */
import { createElement, type ReactElement, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppBarMenus, AppBarTitle } from '../../app-bar'
import type { LentRibbon } from './contracts'
import { RowSettingsTile } from './ribbon-row'

const spy = vi.hoisted(() => ({
  tileRenders: 0,
  searchProps: null as null | {
    actions: { id: string; disabled?: boolean; checked?: boolean }[]
    search?: { placeOf: (id: string) => unknown }
  },
}))

vi.mock('./workspace-tile', async (importOriginal) => {
  const orig = await importOriginal<typeof import('./workspace-tile')>()
  return {
    ...orig,
    TileRamp: () => {
      spy.tileRenders += 1
      return null
    },
  }
})

vi.mock('../help-menu-search', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../help-menu-search')>()
  return {
    ...orig,
    HelpMenuSearch: (props: typeof spy.searchProps) => {
      spy.searchProps = props
      return null
    },
  }
})

vi.mock('../../../ui/components/popover', () => ({
  Popover: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    createElement('div', { 'data-popover-open': String(!!open) }, children),
  PopoverAnchor: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  PopoverContent: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))

vi.mock('../../../ui/components/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  DropdownMenuTrigger: ({ children }: { children?: ReactNode }) =>
    createElement('button', { type: 'button' }, children),
  DropdownMenuContent: () => null,
  DropdownMenuItem: () => null,
  DropdownMenuCheckboxItem: () => null,
  DropdownMenuLabel: () => null,
  DropdownMenuSeparator: () => null,
  DropdownMenuSub: () => null,
  DropdownMenuSubContent: () => null,
  DropdownMenuSubTrigger: () => null,
  DropdownMenuRadioGroup: () => null,
  DropdownMenuRadioItem: () => null,
}))

function stubDom() {
  const noop = () => {}
  const win = new EventTarget() as EventTarget & Record<string, unknown>
  const makeEl = (tag: string) => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      ownerDocument: null,
      parentNode: null,
      childNodes: [] as unknown[],
      firstChild: null,
      lastChild: null,
      nextSibling: null,
      previousSibling: null,
      style: {},
      classList: { contains: () => false },
      textContent: '',
      setAttribute: noop,
      removeAttribute: noop,
      getAttribute: () => null,
      addEventListener: noop,
      removeEventListener: noop,
      appendChild(child: Record<string, unknown>) {
        ;(el.childNodes as unknown[]).push(child)
        return child
      },
      insertBefore(child: Record<string, unknown>) {
        ;(el.childNodes as unknown[]).push(child)
        return child
      },
      removeChild(child: Record<string, unknown>) {
        const kids = el.childNodes as unknown[]
        const idx = kids.indexOf(child)
        if (idx >= 0) kids.splice(idx, 1)
        return child
      },
    }
    return el
  }
  const doc: Record<string, unknown> = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    addEventListener: noop,
    removeEventListener: noop,
    documentElement: { ...makeEl('html'), dataset: {} },
    body: makeEl('body'),
    createElement: (tag: string) => {
      const el = makeEl(tag)
      el.ownerDocument = doc
      return el
    },
    createElementNS: (_ns: string, tag: string) => {
      const el = makeEl(tag)
      el.ownerDocument = doc
      return el
    },
    createTextNode: (text: string) => ({
      nodeType: 3,
      nodeName: '#text',
      ownerDocument: doc,
      parentNode: null,
      nodeValue: text,
      textContent: text,
    }),
  }
  ;(doc.documentElement as Record<string, unknown>).ownerDocument = doc
  ;(doc.body as Record<string, unknown>).ownerDocument = doc
  Object.assign(win, {
    window: win,
    document: doc,
    getSelection: () => null,
    location: { href: '' },
    HTMLIFrameElement: function HTMLIFrameElement() {},
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  })
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  const container = (doc.createElement as (tag: string) => Record<string, unknown>)('div')
  return { win, container }
}

const STRUCTURE = { menuEntries: () => [] }

function makeValues(
  opts: {
    editDisabled?: boolean
    toolbarDisabled?: boolean
    settingsDisabled?: boolean
    helpDisabled?: boolean
    editChecked?: boolean
  } = {},
) {
  const menu = [
    {
      id: 'delete',
      label: 'Delete',
      menu: 'Edit',
      disabled: !!opts.editDisabled,
      ...(opts.editChecked !== undefined ? { checked: opts.editChecked } : {}),
      run: vi.fn(),
    },
    {
      id: 'prefs',
      label: 'Preferences',
      menu: 'File',
      home: 'settings' as const,
      disabled: !!opts.settingsDisabled,
      run: vi.fn(),
    },
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      menu: 'Help',
      disabled: !!opts.helpDisabled,
      run: vi.fn(),
    },
  ]
  const title: AppBarTitle = {
    name: 'Garage',
    hasDocument: true,
    editable: true,
    onRename: () => null,
    onSettings: vi.fn(),
  }
  const menus = {
    actions: menu,
    menus: ['Edit', 'File', 'Help'],
    structure: STRUCTURE,
    paletteOpen: false,
    onPaletteOpenChange: vi.fn(),
  } as unknown as AppBarMenus
  const ribbon: LentRibbon = {
    app: 'design',
    tabs: [
      { id: 'build', label: 'Build', contextual: false, groups: [{ id: 'model', label: 'Model' }] },
    ],
    actions: {
      toolbar: [
        {
          id: 'wall',
          tab: 'build',
          group: 'model',
          label: 'Wall',
          disabled: !!opts.toolbarDisabled,
          run: vi.fn(),
        },
      ],
      menu: menu as unknown as LentRibbon['actions']['menu'],
    },
  }
  return { title, menus, ribbon }
}

let root: Root | null = null
let win: EventTarget

beforeEach(() => {
  spy.tileRenders = 0
  spy.searchProps = null
  const env = stubDom()
  win = env.win
  root = createRoot(env.container as unknown as Element)
})

afterEach(() => {
  flushSync(() => root?.unmount())
  root = null
})

const render = (element: ReactElement) => flushSync(() => root!.render(element))

describe('RowSettingsTile filtering and live Search help', () => {
  it('skips MemoSettingsTile re-render on unrelated menu/toolbar changes, updates on settings/help, and exposes latest actions when search opens', () => {
    const draw = (opts: Parameters<typeof makeValues>[0] = {}) => {
      const { title, menus, ribbon } = makeValues(opts)
      render(createElement(RowSettingsTile, { kind: 'design', title, menus, ribbon }))
    }

    draw()
    expect(spy.tileRenders).toBe(1)
    expect(spy.searchProps).toBeNull()

    // Unrelated Edit menu action + Build toolbar action change -> MemoSettingsTile must skip!
    draw({ editDisabled: true, toolbarDisabled: true })
    expect(spy.tileRenders).toBe(1)

    // Settings-homed action changes -> MemoSettingsTile updates.
    draw({ editDisabled: true, toolbarDisabled: true, settingsDisabled: true })
    expect(spy.tileRenders).toBe(2)

    // Help menu action changes -> MemoSettingsTile updates.
    draw({ editDisabled: true, toolbarDisabled: true, settingsDisabled: true, helpDisabled: true })
    expect(spy.tileRenders).toBe(3)

    // Another unrelated change before opening Search help -> MemoSettingsTile skips again.
    draw({
      editDisabled: true,
      editChecked: true,
      toolbarDisabled: false,
      settingsDisabled: true,
      helpDisabled: true,
    })
    expect(spy.tileRenders).toBe(3)

    // Open Search help via ⇧⌘/: HelpMenuSearch mounts and sees the latest full actions + ribbon!
    flushSync(() => {
      const event = Object.assign(new Event('keydown'), {
        key: '?',
        code: 'Slash',
        shiftKey: true,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
      })
      win.dispatchEvent(event)
    })
    expect(spy.searchProps).not.toBeNull()
    expect(spy.searchProps!.actions.find((a) => a.id === 'delete')).toMatchObject({
      id: 'delete',
      disabled: true,
      checked: true,
    })
    expect(spy.searchProps!.search?.placeOf('wall')).toMatchObject({ path: 'Build › Model' })

    // While Search help is open, an unrelated action toggle still updates HelpMenuSearch live.
    draw({
      editDisabled: false,
      editChecked: false,
      toolbarDisabled: false,
      settingsDisabled: true,
      helpDisabled: true,
    })
    expect(spy.searchProps!.actions.find((a) => a.id === 'delete')).toMatchObject({
      id: 'delete',
      disabled: false,
      checked: false,
    })
  })
})
