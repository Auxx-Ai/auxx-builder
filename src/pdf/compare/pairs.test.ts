import { describe, expect, it } from 'vitest'
import { pairComparePages } from './pairs'

const pages = (prefix: string, labels: string[]) =>
  labels.map((label, i) => ({ id: `${prefix}${i}`, label }))

const ids = (result: ReturnType<typeof pairComparePages>) => ({
  pairs: result.pairs.map((p) => [p.older.id, p.newer.id, p.by]),
  unmatchedOlder: result.unmatchedOlder.map((p) => p.id),
  unmatchedNewer: result.unmatchedNewer.map((p) => p.id),
})

describe('pairComparePages', () => {
  it('pairs by label first, whatever the order', () => {
    const result = pairComparePages(
      pages('o', ['A-201', 'A-202', 'A-203']),
      pages('n', ['A-203', ' a-201 ', 'A-202']),
    )
    expect(ids(result)).toEqual({
      pairs: [
        ['o2', 'n0', 'label'],
        ['o0', 'n1', 'label'],
        ['o1', 'n2', 'label'],
      ],
      unmatchedOlder: [],
      unmatchedNewer: [],
    })
  })

  it('pairs the rest by order and lists what remains', () => {
    const result = pairComparePages(
      pages('o', ['A-201', 'OLD-1', 'OLD-2', 'OLD-3']),
      pages('n', ['NEW-1', 'A-201', 'NEW-2']),
    )
    expect(ids(result)).toEqual({
      pairs: [
        ['o1', 'n0', 'order'],
        ['o0', 'n1', 'label'],
        ['o2', 'n2', 'order'],
      ],
      unmatchedOlder: ['o3'],
      unmatchedNewer: [],
    })
  })

  it('pairs repeated labels in page order and lists extra newer pages', () => {
    const result = pairComparePages(pages('o', ['1', '1']), pages('n', ['1', '1', '1']))
    expect(ids(result)).toEqual({
      pairs: [
        ['o0', 'n0', 'label'],
        ['o1', 'n1', 'label'],
      ],
      unmatchedOlder: [],
      unmatchedNewer: ['n2'],
    })
  })
})
