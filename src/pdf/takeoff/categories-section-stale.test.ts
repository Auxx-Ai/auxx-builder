/**
 * While the answer on screen is stale, its rows act on nothing (`FCP` review): they name values and
 * objects the document may no longer hold. The section is rendered once by React's server renderer
 * with the row parts replaced by ones that write down what a press would run, and each is then run,
 * as the repository has no DOM test library. A press by keyboard runs the same handlers. Made-up
 * numbers.
 */
import { createElement, Fragment, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import {
  clearStickyFields,
  runFields,
  setStickyCategory,
  stickyFields,
} from '../tools/measure/chain/measure-tool-common'
import type { PdfPageStore } from '../workspace/page-store'
import { PdfCategoriesSection, type PdfCategoriesSectionProps } from './categories-section'
import { categoryPanelSets } from './category-panel'
import { NO_CATEGORY_FILTERS } from './category-filters'

/** What a press on each control would run, by a name for the failure message. */
const seen = vi.hoisted(() => ({
  presses: new Map<string, () => void>(),
  answer: null as unknown,
  stale: false,
  rename: null as ((key: string, name: string) => string | null) | null,
  startRename: null as unknown as (key: string, name: string) => void,
}))

vi.mock('./use-category-panel-sets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-category-panel-sets')>()),
  useCategoryPanelSets: () => ({ answer: seen.answer, stale: seen.stale }),
}))
vi.mock('../panel/sidebar-sections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../panel/sidebar-sections')>()),
  usePdfSidebarSectionOpen: () => [true, () => {}],
}))
vi.mock('../panel/section-row', () => ({
  SectionRow: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('../../ui/rename-input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/rename-input')>()),
  useRowRename: (rename: (key: string, name: string) => string | null) => {
    seen.rename = rename
    return { start: seen.startRename, row: () => null }
  },
}))
vi.mock('../../ui/components/tree-row', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/components/tree-row')>()),
  TreeRow: ({
    label,
    onRowClick,
    onDoubleClick,
    onClick,
    endActions,
    trailing,
    children,
  }: {
    label: string
    onRowClick?: () => void
    onDoubleClick?: () => void
    onClick?: () => void
    endActions?: ReactNode
    trailing?: ReactNode
    children?: ReactNode
  }) => {
    if (onRowClick) seen.presses.set(`${label}: row click`, onRowClick)
    if (onDoubleClick) seen.presses.set(`${label}: double click`, onDoubleClick)
    // A set's row opens and closes it, which reads nothing of the answer.
    if (onClick) seen.presses.set(`${label}: open`, onClick)
    return createElement(Fragment, null, endActions, trailing, children)
  },
  RowHoverActions: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('../../ui/row-menu', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/row-menu')>()),
  RowMenu: ({ children }: { children: ReactNode }) => children,
  RowContextMenu: ({ items, children }: { items: ReactNode; children: ReactNode }) =>
    createElement(Fragment, null, items, children),
  RowMenuSeparator: () => null,
  RowMenuItem: ({
    children,
    onSelect,
    disabled,
  }: {
    children: ReactNode
    onSelect: () => void
    disabled?: boolean
  }) => {
    if (!disabled)
      seen.presses.set(
        `menu: ${[children].flat().filter((part) => typeof part === 'string')}#${seen.presses.size}`,
        onSelect,
      )
    return null
  },
  RowMenuRename: ({ onSelect }: { onSelect: () => void }) => {
    seen.presses.set(`menu: Rename#${seen.presses.size}`, onSelect)
    return null
  },
}))
vi.mock('../../ui/components/icon-button', () => ({
  IconButton: ({ label, onClick }: { label: string; onClick?: (event: unknown) => void }) => {
    if (onClick)
      seen.presses.set(`button: ${label}`, () =>
        onClick({ stopPropagation() {}, currentTarget: { closest: () => null } }),
      )
    return null
  },
}))
vi.mock('../../ui/components/layer-toggles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/components/layer-toggles')>()),
  LockToggle: ({ name, onToggle }: { name: string; onToggle: () => void }) => {
    seen.presses.set(`lock: ${name}`, onToggle)
    return null
  },
  VisibilityToggle: ({
    name,
    onToggle,
  }: {
    name: string
    onToggle: (event: { altKey: boolean }) => void
  }) => {
    seen.presses.set(`eye: ${name}`, () => onToggle({ altKey: false }))
    return null
  },
}))
vi.mock('../../ui/components/popover', () => ({
  Popover: ({
    children,
    onOpenChange,
  }: {
    children: ReactNode
    onOpenChange: (open: boolean) => void
  }) => {
    seen.presses.set(`target#${seen.presses.size}`, () => onOpenChange(true))
    return children
  },
  PopoverTrigger: () => null,
  PopoverContent: () => null,
}))

const documentNamed = (value: string): PdfDocument => {
  const document = structuredClone(markupHistory().document)
  document.records.fields = [
    {
      id: 'production',
      name: 'Production',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'c', name: value }],
    },
  ]
  return document
}

const sheetsOf = (ids: readonly string[]) =>
  ({
    fieldUse: () => [
      {
        name: 'Old',
        objects: ids.map((id, order) => ({ id, pageId: 'p1', order })),
        edgeLengthMm: 0,
      },
      { name: null, objects: [{ id: 'unsorted', pageId: 'p1', order: 9 }], edgeLengthMm: 0 },
    ],
    records: async () => [],
    markups: () => [],
    pages: () => [],
  }) as unknown as SheetQuery

/** Spies on every way out of the rows; `extras` replaces any of them. */
const propsOf = (document: PdfDocument, extras: Partial<PdfCategoriesSectionProps> = {}) => {
  const editField = vi.fn(() => ({ ok: true }))
  const props = {
    document,
    sheets: sheetsOf(['old-1']),
    cascades: { editField } as unknown as SheetStoreCascades,
    pageStore: {
      getPage: () => 'p1',
      getPresentation: () => 'p1',
      subscribe: () => () => {},
      publish: () => {},
    } as unknown as PdfPageStore,
    presentationId: 't',
    filters: NO_CATEGORY_FILTERS,
    onFiltersChange: vi.fn(),
    colorBy: undefined,
    onColorBy: vi.fn(),
    onPatternBy: vi.fn(),
    sticky: {},
    onSticky: vi.fn(),
    onSelectMarkups: vi.fn(),
    onManage: vi.fn(),
    onMessage: vi.fn(),
    onHideIsolateCategory: vi.fn(),
    // (No value) hidden: its row has Show, a value's Hide and Isolate, and each Show all.
    visibility: {
      modeOf: (_setId: string, value: string | null) => (value === null ? ('hide' as const) : null),
      setEye: vi.fn(),
    },
    locks: { isLocked: () => false, setLocked: vi.fn() },
    onLocatePage: vi.fn(),
    onFlashObjects: vi.fn(),
    onLocateEnd: vi.fn(),
    locateStepRef: { current: null },
    ...extras,
  } satisfies PdfCategoriesSectionProps
  return { props, editField }
}

const mount = (props: PdfCategoriesSectionProps, stale: boolean, answerOf: PdfDocument) => {
  seen.presses.clear()
  seen.stale = stale
  seen.answer = {
    sets: categoryPanelSets(props.sheets, answerOf),
    scanned: new Set(['production']),
  }
  renderToStaticMarkup(createElement(PdfCategoriesSection, props))
}

const pressAll = (except: RegExp = /: open$/) => {
  const pressed: string[] = []
  for (const [name, press] of seen.presses) {
    if (except.test(name)) continue
    press()
    pressed.push(name)
  }
  return pressed
}

const OUTS = [
  'onSticky',
  'onSelectMarkups',
  'onManage',
  'onColorBy',
  'onPatternBy',
  'onHideIsolateCategory',
] as const

beforeEach(() => {
  seen.startRename = vi.fn()
})
afterEach(clearStickyFields)

describe('the rows of a Categories answer', () => {
  it('while it is current, reach each action: the check on the stale case below', () => {
    const document = documentNamed('Old')
    const { props } = propsOf(document)
    mount(props, false, document)
    pressAll()
    for (const out of OUTS) expect(props[out], out).toHaveBeenCalled()
    expect(props.visibility.setEye).toHaveBeenCalled()
    expect(props.locks.setLocked).toHaveBeenCalled()
    expect(seen.startRename).toHaveBeenCalled()
    expect(props.onLocatePage).not.toHaveBeenCalled()
  })

  it('while it is stale, every action of a value, (No value) and a set does nothing', () => {
    const document = documentNamed('Old')
    const { props } = propsOf(document)
    mount(props, true, document)
    const pressed = pressAll()
    // The rows are on screen as they were, with the same controls.
    expect(pressed.length).toBeGreaterThan(15)
    for (const out of OUTS) expect(props[out], out).not.toHaveBeenCalled()
    expect(props.visibility.setEye).not.toHaveBeenCalled()
    expect(props.locks.setLocked).not.toHaveBeenCalled()
    expect(props.onMessage).not.toHaveBeenCalled()
    expect(seen.startRename).not.toHaveBeenCalled()
    expect(props.onLocatePage).not.toHaveBeenCalled()
  })

  it('a target opens nothing while stale, and does when current', () => {
    const document = documentNamed('Old')
    const places = (stale: boolean) => {
      const stepRef = { current: { step: vi.fn(), close: vi.fn() } }
      const { props } = propsOf(document, { locateStepRef: stepRef })
      mount(props, stale, document)
      for (const [name, press] of seen.presses) if (name.startsWith('target')) press()
      return stepRef.current.close
    }
    expect(places(true)).not.toHaveBeenCalled()
    expect(places(false)).toHaveBeenCalled()
  })

  it('a set still opens and closes while stale, which is how a scan is asked for', () => {
    const document = documentNamed('Old')
    const { props } = propsOf(document)
    mount(props, true, document)
    expect([...seen.presses.keys()]).toContain('Production: open')
  })

  it('the same controls show either way', () => {
    const document = documentNamed('Old')
    const { props } = propsOf(document)
    mount(props, false, document)
    const live = [...seen.presses.keys()]
    mount(props, true, document)
    expect([...seen.presses.keys()]).toEqual(live)
  })
})

describe('a rename, on a large project, with the old answer still on screen', () => {
  const before = documentNamed('Old')
  const after = documentNamed('New')

  it('a click on the old row gives new takeoff no phantom value', () => {
    const run = (stale: boolean) => {
      clearStickyFields()
      const { props } = propsOf(after, {
        onSticky: (setId, name) => setStickyCategory(after, setId, name),
      })
      mount(props, stale, before)
      seen.presses.get('Old: row click')?.()
      return runFields(after, 'measure-area', undefined)
    }
    // Live rows would write it: what this guards against.
    expect(run(false)).toEqual({ production: 'Old' })
    expect(run(true)).toEqual({})
    expect(stickyFields(after)).toEqual({})
  })

  it('the pin does the same', () => {
    const { props } = propsOf(after, {
      onSticky: (setId, name) => setStickyCategory(after, setId, name),
    })
    mount(props, true, before)
    seen.presses.get('button: Use Old for new takeoff')?.()
    expect(runFields(after, 'measure-area', undefined)).toEqual({})
  })

  it('Rename on the old row reports nothing and changes nothing', () => {
    const { props, editField } = propsOf(after)
    mount(props, true, before)
    const refusal = seen.rename?.('production\nOld', 'Newer')
    expect(refusal).toMatch(/updating/)
    expect(editField).not.toHaveBeenCalled()
    expect(props.onSticky).not.toHaveBeenCalled()
  })

  it('a rename taken while current follows the sticky value, which the stale gate leaves alone', () => {
    const { props, editField } = propsOf(before, { sticky: { production: 'Old' } })
    mount(props, false, before)
    expect(seen.rename?.('production\nOld', 'New')).toBeNull()
    expect(editField).toHaveBeenCalledTimes(1)
    expect(props.onSticky).toHaveBeenCalledWith('production', 'New')
  })

  it('Select cannot pick objects that no longer hold the value', () => {
    const { props } = propsOf(after, { sheets: sheetsOf(['no-longer-holds']) })
    mount(props, true, before)
    pressAll()
    expect(props.onSelectMarkups).not.toHaveBeenCalled()
  })
})
