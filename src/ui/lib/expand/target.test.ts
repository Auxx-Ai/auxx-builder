import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExpandChange } from './levels'
import { type ExpandPress, type ExpandSource, registerExpandScope } from './scope'
import {
  type ExpandElement,
  expandScopeElement,
  isExpandGridInputKey,
  noteFocusEvent,
  expandDialogOf,
  noteFocusPlace,
  notePointerPlace,
  resetExpandTargetForTests,
  runExpandCommand,
} from './target'

/** A little DOM: attributes, parents, and the attribute selectors the module asks for. */
class Fake implements ExpandElement {
  readonly children: Fake[] = []
  parent: Fake | null
  connected = true
  readonly document: { activeElement: unknown }
  constructor(
    readonly attributes: Record<string, string>,
    parent: Fake | null,
    document?: { activeElement: unknown },
  ) {
    this.parent = parent
    this.document = document ?? parent?.document ?? { activeElement: null }
    parent?.children.push(this)
  }
  /** `[name]`, `[name=value]`, `[a]:not([b])` and a tag name (the `tag` attribute here). */
  matches(selector: string) {
    return selector.split(',').some((part) => {
      const one = part.trim()
      if (/^[a-z]+$/.test(one)) return this.attributes.tag === one
      const [, has, value, not] =
        /\[([\w-]+)(?:="?([\w-]*)"?)?\](?::not\(\[([\w-]+)\]\))?/.exec(one) ?? []
      return (
        !!has &&
        has in this.attributes &&
        (value === undefined || this.attributes[has] === value) &&
        !(not && not in this.attributes)
      )
    })
  }
  closest(selector: string): Fake | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null)
  }
  querySelector(selector: string): Fake | null {
    for (const child of this.children) {
      const found = child.matches(selector) ? child : child.querySelector(selector)
      if (found) return found
    }
    return null
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null
  }
  hasAttribute(name: string) {
    return name in this.attributes
  }
  contains(other: ExpandElement | null) {
    for (let at = other as Fake | null; at; at = at.parent) if (at === this) return true
    return false
  }
  get isConnected(): boolean {
    return this.connected && (this.parent?.isConnected ?? true)
  }
  get ownerDocument() {
    return this.document
  }
  focus() {
    this.document.activeElement = this
    noteFocusPlace(this)
  }
}

const SCOPE = 'data-expand-scope'
const stops: (() => void)[] = []

/** A list source with folders `a` > `a1` and `b`, recording what it is asked to apply. */
function list(id: string, nodes?: ExpandSource['nodes']) {
  const applied: { change: ExpandChange; press: ExpandPress }[] = []
  const source: ExpandSource = {
    nodes:
      nodes ??
      (() => [
        { id: 'a', parentId: null, hasChildren: true, open: true },
        { id: 'a1', parentId: 'a', hasChildren: true, open: true },
        { id: 'b', parentId: null, hasChildren: true, open: true },
      ]),
    apply: (change, press) => applied.push({ change, press }),
  }
  stops.push(registerExpandScope(id, { current: source }))
  return { applied, source }
}

/** A section with a header and a body, a list in the body, a folder row and a leaf in the list. */
function sidebar(document = { activeElement: null as unknown }) {
  const root = new Fake({}, null, document)
  const section = new Fake({ [SCOPE]: 'section', 'data-expand-section': '' }, root)
  const header = new Fake({ 'data-expand-header': '' }, section)
  const body = new Fake({}, section)
  const blank = new Fake({}, body)
  const tree = new Fake({ [SCOPE]: 'tree' }, body)
  const folderLine = new Fake({ 'data-expand-row': 'a' }, tree)
  const folderButton = new Fake({}, folderLine)
  const leafButton = new Fake({}, tree)
  return { root, section, header, body, blank, tree, folderButton, leafButton }
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  resetExpandTargetForTests()
})

describe('the list an element belongs to', () => {
  it('is the nearest one', () => {
    const { tree, leafButton, root } = sidebar()
    expect(expandScopeElement(leafButton)).toBe(tree)
    expect(expandScopeElement(root)).toBeNull()
  })

  it('in a section, the section on its header and the inner list in its body', () => {
    const { section, header, blank, tree } = sidebar()
    expect(expandScopeElement(header)).toBe(section)
    expect(expandScopeElement(blank)).toBe(tree)
  })

  it('is the section in a body with no inner list', () => {
    const section = new Fake({ [SCOPE]: 's', 'data-expand-section': '' }, null)
    const row = new Fake({}, new Fake({}, section))
    expect(expandScopeElement(row)).toBe(section)
  })

  it('takes no nested section for an inner list', () => {
    const section = new Fake({ [SCOPE]: 'outer', 'data-expand-section': '' }, null)
    const body = new Fake({}, section)
    new Fake({ [SCOPE]: 'nested', 'data-expand-section': '' }, body)
    expect(expandScopeElement(body)).toBe(section)
  })
})

describe('whichever happened last', () => {
  it('has no target before anything happened', () => {
    list('tree')
    expect(runExpandCommand('collapse-level')).toBe(false)
  })

  it('points at the whole list, whatever row the pointer is on', () => {
    const { folderButton } = sidebar()
    const { applied } = list('tree')
    notePointerPlace(folderButton)
    expect(runExpandCommand('collapse-all')).toBe(true)
    expect(applied[0]?.press).toEqual({ command: 'collapse-all', rootId: null })
    expect(applied[0]?.change.close).toEqual(['a', 'a1', 'b'])
  })

  it('takes a focused row with children as its subtree, a focused leaf as the whole list', () => {
    const { folderButton, leafButton } = sidebar()
    const { applied } = list('tree')
    folderButton.focus()
    runExpandCommand('collapse-all')
    expect(applied[0]?.change.close).toEqual(['a', 'a1'])
    leafButton.focus()
    runExpandCommand('collapse-all')
    expect(applied[1]?.change.close).toEqual(['a', 'a1', 'b'])
  })

  it('goes from the focus to a later pointer move and back', () => {
    const one = sidebar()
    const two = sidebar()
    const other = new Fake({ [SCOPE]: 'other' }, two.root)
    const inside = new Fake({}, other)
    const tree = list('tree')
    const moved = list('other')
    one.leafButton.focus()
    notePointerPlace(inside)
    runExpandCommand('expand-all')
    runExpandCommand('collapse-all')
    expect(tree.applied).toEqual([])
    expect(moved.applied).toHaveLength(1)
    one.leafButton.focus()
    runExpandCommand('collapse-all')
    expect(tree.applied).toHaveLength(1)
  })

  it('has no target over what is no list', () => {
    const { root } = sidebar()
    const { applied } = list('tree')
    notePointerPlace(root)
    expect(runExpandCommand('collapse-all')).toBe(false)
    expect(applied).toEqual([])
  })

  it('reads a focus lost to nothing as gone, and goes to the pointer', () => {
    const { leafButton, section, header } = sidebar()
    const { applied } = list('tree')
    const opened = list('section', () => [
      { id: 'section', parentId: null, hasChildren: true, open: true },
    ])
    notePointerPlace(header)
    leafButton.focus()
    leafButton.document.activeElement = section
    runExpandCommand('collapse-level')
    expect(applied).toEqual([])
    expect(opened.applied).toHaveLength(1)
  })

  it('keeps the list when the row under the pointer or the focus has gone', () => {
    const { folderButton, leafButton, tree } = sidebar()
    const { applied } = list('tree')
    notePointerPlace(leafButton)
    leafButton.connected = false
    expect(runExpandCommand('collapse-all')).toBe(true)
    folderButton.focus()
    folderButton.connected = false
    expect(runExpandCommand('collapse-all')).toBe(true)
    // The whole list, not the subtree of a row that is not there.
    expect(applied[1]?.press.rootId).toBeNull()
    tree.connected = false
    expect(runExpandCommand('collapse-all')).toBe(false)
  })

  it('reads each element in its own document (a tile window)', () => {
    const main = sidebar({ activeElement: null })
    const tile = sidebar({ activeElement: null })
    const { applied } = list('tree')
    main.leafButton.focus()
    tile.folderButton.focus()
    expect(main.leafButton.document.activeElement).toBe(main.leafButton)
    runExpandCommand('collapse-all')
    expect(applied[0]?.change.close).toEqual(['a', 'a1'])
  })
})

describe('a window coming back', () => {
  it('leaves the pointer’s list the target when nothing in it holds the focus', () => {
    const { folderButton } = sidebar({ activeElement: null })
    const { applied } = list('tree')
    const body = {}
    notePointerPlace(folderButton)
    noteFocusEvent({ document: { activeElement: body, body } } as unknown as EventTarget)
    expect(runExpandCommand('collapse-all')).toBe(true)
    expect(applied[0]?.press.rootId).toBeNull()
  })

  it('counts as a focus change when an element in it holds the focus', () => {
    const { folderButton, leafButton } = sidebar({ activeElement: null })
    const { applied } = list('tree')
    notePointerPlace(leafButton)
    folderButton.document.activeElement = folderButton
    noteFocusEvent({
      document: { activeElement: folderButton, body: {} },
    } as unknown as EventTarget)
    runExpandCommand('collapse-all')
    expect(applied[0]?.press.rootId).toBe('a')
  })
})

describe('a section', () => {
  const sectionSource = (open: boolean) => () => [
    { id: 'section', parentId: null, hasChildren: true, open },
  ]

  it('takes one level on its header, and never from its body', () => {
    const { header, blank } = sidebar()
    const inner = list('tree')
    const section = list('section', sectionSource(true))
    notePointerPlace(blank)
    runExpandCommand('collapse-level')
    runExpandCommand('collapse-all')
    expect(section.applied).toEqual([])
    expect(inner.applied).toHaveLength(2)
    notePointerPlace(header)
    runExpandCommand('collapse-level')
    expect(section.applied[0]?.change).toEqual({ open: [], close: ['section'] })
  })

  it('stops at the inner list: with no level there the press is not the section’s', () => {
    const { blank } = sidebar()
    list('tree', () => [{ id: 'empty', parentId: null, hasChildren: false, open: true }])
    const section = list('section', sectionSource(true))
    notePointerPlace(blank)
    expect(runExpandCommand('collapse-level')).toBe(false)
    expect(section.applied).toEqual([])
  })
})

describe('what a press answers', () => {
  it('takes the key at the end of the list, with nothing to do', () => {
    const { folderButton } = sidebar()
    const { applied } = list('tree')
    notePointerPlace(folderButton)
    expect(runExpandCommand('expand-level')).toBe(true)
    expect(applied).toEqual([])
  })

  it('leaves the key with no source for the element', () => {
    const { folderButton } = sidebar()
    notePointerPlace(folderButton)
    expect(runExpandCommand('collapse-all')).toBe(false)
  })

  it('asks a grid for its row: the active cell, not the DOM', () => {
    const grid = new Fake({ [SCOPE]: 'grid' }, null)
    const input = new Fake({}, grid)
    const { source, applied } = list('grid')
    source.focusedRow = vi.fn(() => 'a')
    input.focus()
    runExpandCommand('collapse-all')
    expect(applied[0]?.change.close).toEqual(['a', 'a1'])
    source.focusedRow = () => 'leaf or nothing'
    runExpandCommand('collapse-all')
    expect(applied[1]?.press.rootId).toBeNull()
  })
})

describe('a grid’s hidden input', () => {
  const key = (target: unknown, extra = {}) => ({
    target: target as EventTarget,
    defaultPrevented: false,
    ...extra,
  })
  const input = (attributes: Record<string, string>, around: Record<string, string>) =>
    new Fake(attributes, new Fake(around, null))

  it('lets the keys through in a grid that takes them', () => {
    expect(isExpandGridInputKey(key(input({ 'data-grid-input': '' }, { [SCOPE]: 'g' })))).toBe(true)
  })

  it('leaves a plain [ or ] to an editable active cell, not ⌘[ or a read-only cell', () => {
    const editable = input(
      { 'data-grid-input': '', 'data-grid-input-editable': '' },
      { [SCOPE]: 'g' },
    )
    expect(isExpandGridInputKey(key(editable, { key: '[' }))).toBe(false)
    expect(isExpandGridInputKey(key(editable, { key: ']' }))).toBe(false)
    expect(isExpandGridInputKey(key(editable, { key: '[', metaKey: true }))).toBe(true)
    expect(isExpandGridInputKey(key(editable, { key: ']', ctrlKey: true }))).toBe(true)
    const readOnly = input({ 'data-grid-input': '' }, { [SCOPE]: 'g' })
    expect(isExpandGridInputKey(key(readOnly, { key: '[' }))).toBe(true)
  })

  it('leaves any other unmodified key to an editable cell, as the bindings match by code', () => {
    const editable = input(
      { 'data-grid-input': '', 'data-grid-input-editable': '' },
      { [SCOPE]: 'g' },
    )
    // `ü` is the key of `[` on a German layout; a rebound key is a plain letter.
    expect(isExpandGridInputKey(key(editable, { key: 'ü', code: 'BracketLeft' }))).toBe(false)
    expect(isExpandGridInputKey(key(editable, { key: 'k' }))).toBe(false)
  })

  it('takes no key for the section around a grid without the keys', () => {
    const inSection = input(
      { 'data-grid-input': '' },
      { [SCOPE]: 'section', 'data-expand-section': '' },
    )
    expect(isExpandGridInputKey(key(inSection, { key: '[' }))).toBe(false)
  })

  it('keeps every other input, a grid without the keys, a dialog and a composition', () => {
    expect(isExpandGridInputKey(key(input({}, { [SCOPE]: 'g' })))).toBe(false)
    expect(isExpandGridInputKey(key(input({ 'data-grid-input': '' }, {})))).toBe(false)
    const inside = new Fake({ 'data-grid-input': '' }, new Fake({ [SCOPE]: 'g' }, null))
    inside.closest = (selector: string) => (selector.includes('role=dialog') ? inside : inside)
    expect(isExpandGridInputKey(key(inside))).toBe(false)
    const plain = input({ 'data-grid-input': '' }, { [SCOPE]: 'g' })
    expect(isExpandGridInputKey(key(plain, { isComposing: true }))).toBe(false)
    expect(isExpandGridInputKey(key(plain, { defaultPrevented: true }))).toBe(false)
    expect(isExpandGridInputKey(key(null))).toBe(false)
  })
})

describe('a press in a dialog', () => {
  /** The page with a list, and a dialog over it with a list, a search field and a popover. */
  function page() {
    const root = new Fake({}, null)
    const behind = new Fake({ [SCOPE]: 'behind' }, root)
    const behindRow = new Fake({}, behind)
    const dialog = new Fake({ role: 'dialog' }, root)
    const table = new Fake({ [SCOPE]: 'table' }, dialog)
    const cell = new Fake({ tag: 'button' }, table)
    const search = new Fake({ tag: 'input' }, dialog)
    const popover = new Fake({ role: 'dialog' }, root)
    const swatch = new Fake({ tag: 'button' }, popover)
    const menu = new Fake({ role: 'menu' }, dialog)
    const item = new Fake({ role: 'menuitem' }, menu)
    return { behindRow, dialog, table, cell, search, popover, swatch, item }
  }
  const key = (target: unknown, extra = {}) => ({
    target: target as EventTarget,
    defaultPrevented: false,
    ...extra,
  })

  it('belongs to the dialog it was pressed in, not to a field, a menu or a taken key', () => {
    const { dialog, cell, search, item, popover, swatch, behindRow } = page()
    expect(expandDialogOf(key(cell))).toBe(dialog)
    expect(expandDialogOf(key(swatch))).toBe(popover)
    expect(expandDialogOf(key(search))).toBeNull()
    expect(expandDialogOf(key(item))).toBeNull()
    expect(expandDialogOf(key(cell, { defaultPrevented: true }))).toBeNull()
    expect(expandDialogOf(key(cell, { isComposing: true }))).toBeNull()
    // Outside a dialog the app's own handler has the key.
    expect(expandDialogOf(key(behindRow))).toBeNull()
  })

  it('acts on a list of that dialog only, never on one behind it', () => {
    const { dialog, popover, cell, behindRow } = page()
    const table = list('table')
    const behind = list('behind')
    notePointerPlace(cell)
    expect(runExpandCommand('collapse-all', dialog)).toBe(true)
    expect(table.applied).toHaveLength(1)
    // An open popover is a dialog of its own: the table under it is out of reach.
    expect(runExpandCommand('collapse-all', popover)).toBe(false)
    notePointerPlace(behindRow)
    expect(runExpandCommand('collapse-all', dialog)).toBe(false)
    expect(behind.applied).toHaveLength(0)
    expect(runExpandCommand('collapse-all')).toBe(true)
    expect(behind.applied).toHaveLength(1)
  })
})
