import { describe, expect, it } from 'vitest'
import {
  type ExpandCommand,
  expandChange,
  type ExpandNode,
  expandNodesFromDepth,
  expandRootOf,
  hasExpandLevels,
  isEmptyExpandChange,
  NO_EXPAND_CHANGE,
  withExpandChange,
} from './levels'

const node = (
  id: string,
  parentId: string | null,
  open = true,
  hasChildren = true,
): ExpandNode => ({
  id,
  parentId,
  hasChildren,
  open,
})

/** a > a1 > a2 > leaf-free rows; b > b1; c, an empty folder marked expandable. */
const tree = (closed: readonly string[] = []) =>
  [
    node('a', null),
    node('a1', 'a'),
    node('a2', 'a1'),
    node('b', null),
    node('b1', 'b'),
    node('c', null, true, false),
  ].map((row) => ({ ...row, open: !closed.includes(row.id) }))

/** Presses `commands` in turn, as a host would apply each change. */
function press(nodes: ExpandNode[], ...commands: ExpandCommand[]) {
  let now = nodes
  for (const command of commands) {
    const change = expandChange(now, command)
    now = now.map((row) => ({
      ...row,
      open: (row.open || change.open.includes(row.id)) && !change.close.includes(row.id),
    }))
  }
  return now.filter((row) => row.hasChildren && !row.open).map((row) => row.id)
}

describe('one level', () => {
  it('closes the deepest open level among the visible rows, then the next', () => {
    expect(expandChange(tree(), 'collapse-level')).toEqual({ open: [], close: ['a2'] })
    expect(press(tree(), 'collapse-level', 'collapse-level')).toEqual(['a1', 'a2', 'b1'])
    expect(press(tree(), 'collapse-level', 'collapse-level', 'collapse-level')).toEqual([
      'a',
      'a1',
      'a2',
      'b',
      'b1',
    ])
  })

  it('opens the shallowest closed level among the visible rows, then the next', () => {
    const closed = ['a', 'a1', 'a2', 'b', 'b1']
    expect(expandChange(tree(closed), 'expand-level')).toEqual({ open: ['a', 'b'], close: [] })
    expect(press(tree(closed), 'expand-level', 'expand-level')).toEqual(['a2'])
    expect(press(tree(closed), 'expand-level', 'expand-level', 'expand-level')).toEqual([])
  })

  it('reads only what shows: an open row inside a closed one is no level', () => {
    expect(expandChange(tree(['a']), 'collapse-level')).toEqual({ open: [], close: ['b1'] })
    expect(expandChange(tree(['a', 'a2']), 'expand-level')).toEqual({ open: ['a'], close: [] })
  })

  it('counts no row without children, so a press never appears to do nothing', () => {
    // `c` is open at the top and `b1` is open one down: the press closes b1, not c.
    const empty = [node('b', null), node('b1', 'b'), node('c', null, false, false)]
    expect(expandChange(empty, 'expand-level')).toEqual(NO_EXPAND_CHANGE)
    expect(expandChange(empty, 'collapse-level')).toEqual({ open: [], close: ['b1'] })
    expect(expandChange([node('c', null, true, false)], 'collapse-level').close).toEqual([])
  })

  it('does nothing at the ends', () => {
    expect(isEmptyExpandChange(expandChange(tree(), 'expand-level'))).toBe(true)
    const shut = tree(['a', 'a1', 'a2', 'b', 'b1'])
    expect(isEmptyExpandChange(expandChange(shut, 'collapse-level'))).toBe(true)
  })
})

describe('everything', () => {
  it('closes and opens every row, those inside closed rows too', () => {
    expect(expandChange(tree(['a']), 'collapse-all').close).toEqual(['a1', 'a2', 'b', 'b1'])
    expect(expandChange(tree(['a', 'a2']), 'expand-all').open).toEqual(['a', 'a2'])
  })
})

describe('a row with its subtree', () => {
  it('acts on the row and what is under it, the row its top level', () => {
    expect(expandChange(tree(), 'collapse-level', 'a').close).toEqual(['a2'])
    expect(expandChange(tree(['a2']), 'collapse-level', 'a1').close).toEqual(['a1'])
    expect(expandChange(tree(['a', 'a1', 'b']), 'expand-level', 'a').open).toEqual(['a'])
    expect(expandChange(tree(['a1', 'b']), 'expand-level', 'a').open).toEqual(['a1'])
    expect(expandChange(tree(), 'collapse-all', 'a1').close).toEqual(['a1', 'a2'])
    expect(expandChange(tree(['a', 'a2', 'b']), 'expand-all', 'a').open).toEqual(['a', 'a2'])
  })

  it('ignores whether the rows above the root are open', () => {
    expect(expandChange(tree(['a']), 'collapse-level', 'a1').close).toEqual(['a2'])
  })

  it('takes a focused row with children; a leaf or an unknown row leaves the whole list', () => {
    expect(expandRootOf(tree(), 'a1')).toBe('a1')
    expect(expandRootOf(tree(), 'c')).toBeNull()
    expect(expandRootOf(tree(), 'nothing')).toBeNull()
    expect(expandRootOf(tree(), null)).toBeNull()
  })
})

describe('the shape of a list', () => {
  it('nests a flat list by depth, in display order', () => {
    const row = (id: string, depth: number) => ({ id, depth, hasChildren: true, open: true })
    expect(
      expandNodesFromDepth([row('g', 0), row('h', 1), row('l', 3), row('i', 1), row('j', 0)]).map(
        (each) => each.parentId,
      ),
    ).toEqual([null, 'g', 'h', 'g', null])
  })

  it('reads a parent left out of the list as the top level, and survives a loop', () => {
    expect(expandChange([node('x', 'gone')], 'collapse-level').close).toEqual(['x'])
    const loop = [node('p', 'q'), node('q', 'p')]
    expect(expandChange(loop, 'collapse-all').close).toEqual(['p', 'q'])
  })

  it('knows a list with no level', () => {
    expect(hasExpandLevels([node('c', null, true, false)])).toBe(false)
    expect(hasExpandLevels(tree())).toBe(true)
  })
})

describe('a host set', () => {
  it('applies a change to a collapsed set and to an open set', () => {
    const change = { open: ['a'], close: ['b'] }
    expect([...withExpandChange(new Set(['a', 'c']), 'collapsed', change)]).toEqual(['c', 'b'])
    expect([...withExpandChange(new Set(['b', 'c']), 'open', change)]).toEqual(['c', 'a'])
  })

  it('keeps the same set when nothing changes', () => {
    const set = new Set(['b'])
    expect(withExpandChange(set, 'collapsed', { open: ['a'], close: ['b'] })).toBe(set)
  })
})
