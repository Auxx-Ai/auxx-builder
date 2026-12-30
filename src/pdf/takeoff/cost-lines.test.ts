/** The Cost tile's lines on a page (`ES-3`). */
import { describe, expect, it } from 'vitest'
import type { EstimateCostLine } from '../../shell/estimate-link'
import { conditionCosts, costLineMarkups, costLinesOnPage } from './cost-lines'

const document = {
  records: {
    markups: [
      { id: 'm1', pageId: 'p1', typeId: 'slab' },
      { id: 'm2', pageId: 'p2', typeId: 'slab' },
      { id: 'm3', pageId: 'p2', typeId: 'wall' },
      { id: 'note', pageId: 'p1' },
    ],
  },
} as never

const line = (lineId: string, markupIds: string[], conditionIds: string[]): EstimateCostLine => ({
  lineId,
  description: lineId,
  unit: 'sf',
  quantity: 1,
  total: 1,
  state: 'inSync',
  markupIds,
  conditionIds,
  category: '',
  counted: true,
})

describe('Cost tile lines', () => {
  const view = {
    lines: [
      line('by-markup-1', ['m1'], ['slab']),
      line('by-markup-2', ['m2'], ['slab']),
      line('by-condition', [], ['wall']),
    ],
  }

  it('keeps the lines whose markups, or whose conditions’ objects, are on the page', () => {
    expect(costLinesOnPage(view, document, 'p1').map((l) => l.lineId)).toEqual(['by-markup-1'])
    expect(costLinesOnPage(view, document, 'p2').map((l) => l.lineId)).toEqual([
      'by-markup-2',
      'by-condition',
    ])
    expect(costLinesOnPage(view, document, null)).toEqual([])
    expect(costLinesOnPage(view, document, 'p1', true)).toHaveLength(3)
  })

  it('names the objects of a line on the page', () => {
    expect(costLineMarkups(view.lines[0], document, 'p1')).toEqual(['m1'])
    expect(costLineMarkups(view.lines[2], document, 'p2')).toEqual(['m3'])
    expect(costLineMarkups(line('x', [], ['slab']), document, null, true)).toEqual(['m1', 'm2'])
  })

  it('gives the $ per condition of the counted lines, adding up to the running total (TK-5)', () => {
    const costs = conditionCosts({
      lines: [
        { ...line('slab-1', ['m1'], ['slab']), total: 100 },
        { ...line('shared', [], ['slab', 'wall']), total: 50 },
        { ...line('exercise', ['m3'], ['wall']), total: 999, counted: false },
      ],
    })
    expect(costs.byCondition.get('slab')).toBe(125)
    expect(costs.byCondition.get('wall')).toBe(25)
    expect(costs.total).toBe(150)
  })
})
