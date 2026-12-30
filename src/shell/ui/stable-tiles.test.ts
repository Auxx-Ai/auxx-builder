/**
 * The ribbon's model, the settings tile and the command search across an app's renders (`CC-6`
 * round 2): an app lends a new title, menus and ribbon on every render (a commit that changes no
 * action included); the tile and the closed search render again only when what they show changes.
 * React DOM renders into a stand-in container; the tile and the dialog are counting stand-ins.
 */
import { createElement, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppBarMenus, AppBarTitle } from '../app-bar'
import { FramePaletteDialog } from './frame-palette'
import type { LentRibbon } from './ribbon/contracts'
import { useRibbonModel } from './ribbon/ribbon'
import { RowSettingsTile } from './ribbon/ribbon-row'

const seen = vi.hoisted(() => ({
  settings: 0,
  palette: 0,
  settingsProps: null as null | {
    title?: { onSettings?: () => void }
    menus?: { actions: { id: string; disabled?: boolean; run: () => void }[] }
  },
}))

vi.mock('./ribbon/settings-tile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ribbon/settings-tile')>()),
  SettingsTile: (props: typeof seen.settingsProps) => {
    seen.settings += 1
    seen.settingsProps = props
    return null
  },
}))
vi.mock('./application-menu', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./application-menu')>()),
  CommandPaletteDialog: () => {
    seen.palette += 1
    return null
  },
}))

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

let root: Root | null = null
beforeEach(() => {
  seen.settings = 0
  seen.palette = 0
  seen.settingsProps = null
  root = createRoot(stubDom() as unknown as Element)
})
afterEach(() => {
  flushSync(() => root?.unmount())
  root = null
})
const render = (element: ReactElement) => flushSync(() => root!.render(element))

/** One render's lent values, every object and handler new, as an app builds them. */
function lent(
  options: { deleteDisabled?: boolean; helpDisabled?: boolean; onSettings?: () => void } = {},
) {
  const menu = [
    {
      id: 'delete',
      label: 'Delete',
      menu: 'Edit',
      disabled: !!options.deleteDisabled,
      run: vi.fn(),
    },
    { id: 'copy', label: 'Copy', menu: 'Edit', run: vi.fn() },
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      menu: 'Help',
      home: 'help',
      disabled: !!options.helpDisabled,
      run: vi.fn(),
    },
  ]
  const title: AppBarTitle = {
    name: 'Garage',
    hasDocument: true,
    editable: true,
    onRename: () => null,
    onSettings: options.onSettings ?? vi.fn(),
    fileStatus: createElement('span', null, 'Saved'),
  }
  const menus = {
    actions: menu,
    menus: ['Edit'],
    structure: STRUCTURE,
    paletteOpen: false,
    onPaletteOpenChange: vi.fn(),
  } as unknown as AppBarMenus
  const ribbon: LentRibbon = {
    app: 'design',
    tabs: [{ id: 'modify', label: 'Modify', contextual: false, groups: [{ id: 'g', label: 'G' }] }],
    actions: { toolbar: [], menu: menu as unknown as LentRibbon['actions']['menu'] },
    docksEnd: createElement('span', null, 'View'),
  }
  const palette = { title: 'Search commands', description: 'Find', render: () => null }
  return { title, menus, ribbon, palette }
}
const STRUCTURE = { menuEntries: () => [] }

const tile = (values: ReturnType<typeof lent>) =>
  createElement(RowSettingsTile, {
    kind: 'design',
    title: values.title,
    menus: values.menus,
    ribbon: values.ribbon,
  })

describe('the settings tile across renders (CC11)', () => {
  it('does not render again for values that read the same; its handlers are the latest', () => {
    render(tile(lent()))
    expect(seen.settings).toBe(1)
    const onSettings = vi.fn()
    render(tile(lent({ onSettings })))
    render(tile(lent({ onSettings })))
    expect(seen.settings).toBe(1)
    seen.settingsProps!.title!.onSettings!()
    expect(onSettings).toHaveBeenCalledOnce()
  })

  it('renders again when a settings/help action changes, and ignores unrelated Edit actions', () => {
    render(tile(lent()))
    render(tile(lent({ deleteDisabled: true })))
    expect(seen.settings).toBe(1)
    render(tile(lent({ helpDisabled: true })))
    expect(seen.settings).toBe(2)
    expect(seen.settingsProps!.menus!.actions[0]).toMatchObject({
      id: 'shortcuts',
      disabled: true,
    })
  })
})

describe('the command search across renders (CC11)', () => {
  const dialog = (open: boolean, values = lent()) =>
    createElement(FramePaletteDialog, {
      open,
      onOpenChange: vi.fn(),
      palette: values.palette,
      ribbon: values.ribbon,
    })

  it('is not rendered again while it stays closed; open, it follows every render', () => {
    render(dialog(false))
    render(dialog(false))
    render(dialog(false))
    expect(seen.palette).toBe(1)
    render(dialog(true))
    render(dialog(true))
    expect(seen.palette).toBe(3)
    render(dialog(false))
    expect(seen.palette).toBe(4)
    render(dialog(false))
    expect(seen.palette).toBe(4)
  })
})

describe('the ribbon model across renders (CC11)', () => {
  /** A lent ribbon with one button on the open tab, rebuilt as an app does on each render. */
  const ribbonOf = (disabled: boolean, run = vi.fn()): LentRibbon => ({
    app: 'design',
    tabs: [{ id: 'modify', label: 'Modify', contextual: false, groups: [{ id: 'g', label: 'G' }] }],
    actions: {
      toolbar: [{ id: 'delete', tab: 'modify', group: 'g', label: 'Delete', disabled, run }],
      menu: [],
    },
    docksEnd: createElement('span', null, 'View'),
  })
  const models: ReturnType<typeof useRibbonModel>['model'][] = []
  function Probe({ ribbon }: { ribbon: LentRibbon }) {
    models.push(useRibbonModel(ribbon).model)
    return null
  }

  it('keeps the model (and the open tab the button row memoizes on) until a button changes', () => {
    models.length = 0
    render(createElement(Probe, { ribbon: ribbonOf(false) }))
    const run = vi.fn()
    render(createElement(Probe, { ribbon: ribbonOf(false, run) }))
    expect(models[1]).toBe(models[0])
    const button = models[1][0].groups[0].buttons[0]
    expect(button.kind === 'item' && (button.item.run(), true)).toBe(true)
    expect(run).toHaveBeenCalledOnce()
    render(createElement(Probe, { ribbon: ribbonOf(true) }))
    expect(models[2]).not.toBe(models[1])
    const changed = models[2][0].groups[0].buttons[0]
    expect(changed.kind === 'item' && changed.item.disabled).toBe(true)
  })
})
