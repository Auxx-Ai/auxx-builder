import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../components/tooltip'
import {
  closeSelectionFilterPopover,
  getSelectionFilterPopoverState,
  openSelectionFilterPopover,
  SelectionFilterButton,
} from './filter-popover'
import {
  allTreeItems,
  buildSelectionTree,
  checkState,
  defaultExpanded,
  filterSelectionTree,
} from './model'
import { SelectionMenuFooter, SelectionTree } from './selection-tree'
import type { SelectionTreeKind } from './types'

const MIXED_KINDS: readonly SelectionTreeKind<'common' | 'wall' | 'beam'>[] = [
  { value: 'common', label: 'Common (4)' },
  {
    value: 'wall',
    label: 'Walls (2)',
    iconId: 'wall',
    items: [
      { id: 'w1', label: 'Wall 1', group: 'Generic 200 mm' },
      { id: 'w2', label: 'Wall 2', group: 'Concrete 300 mm' },
    ],
  },
  {
    value: 'beam',
    label: 'Beams (2)',
    iconId: 'beam',
    items: [
      { id: 'b1', label: 'Beam 1' },
      { id: 'b2', label: 'Beam 2' },
    ],
  },
]

describe('SelectionTree unified model', () => {
  it('computes tri-state for Common across all kinds and hides Common while searching', () => {
    const tree = buildSelectionTree(MIXED_KINDS)
    const items = allTreeItems(tree)
    expect(items.map((item) => item.id)).toEqual(['w1', 'w2', 'b1', 'b2'])

    expect(checkState(items, new Set(['w1', 'w2', 'b1', 'b2']))).toBe(true)
    expect(checkState(items, new Set(['w1', 'b1']))).toBe('indeterminate')
    expect(checkState(items, new Set())).toBe(false)

    // Blank query preserves Common and leaves multi-kind tree collapsed.
    const blank = filterSelectionTree(tree, '   ')
    expect(blank.kinds.map((k) => k.value)).toEqual(['common', 'wall', 'beam'])
    expect([...defaultExpanded(tree)]).toEqual(['common'])

    // Non-blank query omits Common (no items) and expands matching kinds and types.
    const filtered = filterSelectionTree(tree, 'wall 2')
    expect(filtered.kinds.map((k) => k.value)).toEqual(['wall'])
    expect(filtered.kinds[0].items.map((i) => i.id)).toEqual(['w2'])
    expect(filtered.expanded.has('wall')).toBe(true)
    expect(filtered.expanded.has('wall\u0000Concrete 300 mm')).toBe(true)
  })
})

describe('SelectionTree unified rendering', () => {
  it('renders checkboxes, active category focus, and hover Only buttons on kind rows', () => {
    const html = renderToStaticMarkup(
      createElement(SelectionTree<'common' | 'wall' | 'beam'>, {
        mode: 'unified',
        kinds: MIXED_KINDS,
        value: 'wall',
        selected: new Set(['w1', 'b1', 'b2']),
        onChoose: vi.fn(),
        onToggle: vi.fn(),
        onOnly: vi.fn(),
      }),
    )

    // Common row has indeterminate checkbox (3 of 4 selected) and no Only button.
    expect(html).toContain('data-selection-tree-common=""')
    expect(html).toContain('aria-label="Common (4)"')
    expect(html).toContain('data-state="indeterminate"')

    // Wall row is the active chosen category with indeterminate checkbox and an Only button.
    expect(html).toContain('data-selection-tree-kind="wall"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-label="Only Walls (2)"')

    // Beam row is fully checked and has an Only button; Common does not.
    expect(html).toContain('data-selection-tree-kind="beam"')
    expect(html).toContain('aria-label="Only Beams (2)"')
    expect(html).not.toContain('aria-label="Only Common (4)"')
  })

  it('omits kind Only buttons when only one kind has items', () => {
    const singleKind: readonly SelectionTreeKind<'common' | 'wall'>[] = [
      { value: 'common', label: 'Common (1)' },
      { value: 'wall', label: 'Walls (1)', items: [{ id: 'w1', label: 'Wall 1' }] },
    ]
    const html = renderToStaticMarkup(
      createElement(SelectionTree<'common' | 'wall'>, {
        mode: 'unified',
        kinds: singleKind,
        value: 'wall',
        selected: new Set(['w1']),
        onChoose: vi.fn(),
        onToggle: vi.fn(),
        onOnly: vi.fn(),
      }),
    )
    expect(html).not.toContain('data-selection-tree-only')
  })

  it('renders SelectionMenuFooter actions with tree keyboard nav hooks', () => {
    const html = renderToStaticMarkup(
      createElement(SelectionMenuFooter, {
        count: 2,
        deletion: { allowed: true },
        onDelete: vi.fn(),
        onClear: vi.fn(),
      }),
    )
    expect(html).toContain('data-selection-tree-nav')
    expect(html).toContain('Delete selected')
    expect(html).toContain('Clear selection')
  })
})

describe('SelectionFilterPopover store and button', () => {
  afterEach(() => {
    closeSelectionFilterPopover()
  })

  it('opens, toggles closed on repeat call, switches scope, and respects scoped close', () => {
    expect(getSelectionFilterPopoverState()).toBeNull()

    openSelectionFilterPopover('builder')
    expect(getSelectionFilterPopoverState()).toMatchObject({ scope: 'builder', open: true })

    // Repeat call for the same scope toggles it closed.
    openSelectionFilterPopover('builder')
    expect(getSelectionFilterPopoverState()).toBeNull()

    // Opening another scope replaces the active scope.
    openSelectionFilterPopover('builder')
    openSelectionFilterPopover('pdf')
    expect(getSelectionFilterPopoverState()).toMatchObject({ scope: 'pdf', open: true })

    // Closing a different scope leaves the open scope intact.
    closeSelectionFilterPopover('builder')
    expect(getSelectionFilterPopoverState()).toMatchObject({ scope: 'pdf', open: true })

    closeSelectionFilterPopover('pdf')
    expect(getSelectionFilterPopoverState()).toBeNull()
  })

  it('renders SelectionFilterButton with the Filter command hook and shortcut', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(SelectionFilterButton, {
          ids: ['w1', 'b1'],
          kinds: MIXED_KINDS,
          value: 'common',
          onChoose: vi.fn(),
          onToggle: vi.fn(),
          onOnly: vi.fn(),
        }),
      ),
    )
    expect(html).toContain('data-selection-command="filter-selection"')
    expect(html).toContain('aria-keyshortcuts="FS"')
    expect(html).toContain('Filter')
  })
})
