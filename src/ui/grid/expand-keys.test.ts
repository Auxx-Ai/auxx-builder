import { describe, expect, it, vi } from 'vitest'
import { expandChange } from '../lib/expand/levels'
import { applyGridExpandChange, gridExpandNodes, treeKeyStep, treeParentIndex } from './expand-keys'
import type { GridRow } from './types'

const row = (id: string, kind: GridRow['kind'], depth: number, extra: Partial<GridRow> = {}) =>
  ({ id, kind, depth, values: {}, ...extra }) as GridRow
const group = (id: string, depth: number, expanded?: boolean) =>
  row(id, 'group-header', depth, {
    groupKey: `key-${id}`,
    ...(expanded === undefined ? {} : { expanded }),
  })

describe('a table’s rows as levels', () => {
  const rows = [
    group('g', 0),
    group('h', 1),
    row('l', 'line', 2, { expandable: true, expanded: true }),
    row('c', 'child', 3),
    row('m', 'line', 2, { expandable: true }),
    row('n', 'line', 2),
    row('foot-h', 'group-footer', 1),
    group('i', 1, false),
    row('foot-g', 'group-footer', 0),
  ]

  it('takes group headers and expandable lines, nested by depth', () => {
    expect(gridExpandNodes(rows)).toEqual([
      { id: 'g', parentId: null, hasChildren: true, open: true },
      { id: 'h', parentId: 'g', hasChildren: true, open: true },
      { id: 'l', parentId: 'h', hasChildren: true, open: true },
      { id: 'm', parentId: 'h', hasChildren: true, open: false },
      { id: 'i', parentId: 'g', hasChildren: true, open: false },
    ])
  })

  it('counts a group that opened on nothing as no level', () => {
    const nodes = gridExpandNodes([group('empty', 0), row('foot', 'group-footer', 0)])
    expect(nodes[0]).toMatchObject({ hasChildren: false, open: true })
    const line = gridExpandNodes([row('l', 'line', 0, { expandable: true, expanded: true })])
    expect(line[0]).toMatchObject({ hasChildren: false })
  })

  it('takes the host’s word for a closed row', () => {
    const nodes = gridExpandNodes([group('shut', 0, false)], { hasChildren: () => false })
    expect(nodes[0]?.hasChildren).toBe(false)
  })

  it('leaves out what the host has no toggle for', () => {
    expect(gridExpandNodes(rows, { groups: false }).map((node) => node.id)).toEqual(['l', 'm'])
    expect(gridExpandNodes(rows, { lines: false }).map((node) => node.id)).toEqual(['g', 'h', 'i'])
  })

  it('applies a level through the toggles', () => {
    const onToggleGroup = vi.fn()
    const onToggleRow = vi.fn()
    const change = expandChange(gridExpandNodes(rows), 'expand-level')
    expect(change.open).toEqual(['i'])
    applyGridExpandChange(rows, change, { onToggleGroup, onToggleRow })
    expect(onToggleGroup.mock.calls).toEqual([['key-i']])
    applyGridExpandChange(rows, { open: ['m'], close: ['l'] }, { onToggleGroup, onToggleRow })
    expect(onToggleRow.mock.calls.map(([each]) => each.id)).toEqual(['l', 'm'])
  })
})

describe('tree keys on the first column (ECS6)', () => {
  const rows = [
    group('g', 0),
    row('open', 'line', 1, { expandable: true, expanded: true }),
    row('member', 'line', 2),
    row('closed', 'line', 1, { expandable: true }),
    row('leaf', 'line', 1),
    row('foot', 'group-footer', 0),
  ]
  const both = { groups: true, lines: true }

  it('← on a leaf selects its parent line, then the group header above it', () => {
    expect(treeParentIndex(rows, 2)).toBe(1)
    expect(treeKeyStep(rows, 2, true, both)).toEqual({ kind: 'parent', index: 1 })
    expect(treeKeyStep(rows, 4, true, both)).toEqual({ kind: 'parent', index: 0 })
  })

  it('← on a closed row selects its parent; → opens it', () => {
    expect(treeKeyStep(rows, 3, true, both)).toEqual({ kind: 'parent', index: 0 })
    expect(treeKeyStep(rows, 3, false, both)).toEqual({ kind: 'toggle' })
  })

  it('← closes an open row; → on an open row or a leaf moves to the next cell', () => {
    expect(treeKeyStep(rows, 1, true, both)).toEqual({ kind: 'toggle' })
    expect(treeKeyStep(rows, 1, false, both)).toBeNull()
    expect(treeKeyStep(rows, 4, false, both)).toBeNull()
    expect(treeKeyStep(rows, 0, false, both)).toBeNull()
  })

  it('← on a top row has nowhere to go; a host without line toggles treats lines as leaves', () => {
    expect(treeKeyStep(rows, 0, true, { groups: false, lines: true })).toBeNull()
    expect(treeKeyStep(rows, 0, true, both)).toEqual({ kind: 'toggle' })
    expect(treeKeyStep(rows, 1, true, { groups: true, lines: false })).toEqual({
      kind: 'parent',
      index: 0,
    })
    expect(treeKeyStep(rows, 3, false, { groups: true, lines: false })).toBeNull()
  })
})
