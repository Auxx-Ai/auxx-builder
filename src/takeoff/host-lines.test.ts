/** The host tab's read-only lines and the checks (WB45, WB55), and that no sum reads them. */
import { describe, expect, it } from 'vitest'
import type { EstimateHostCheck, EstimateWorkItems } from '../shell/estimate-link'
import type { TakeoffElement } from './contract/reader'
import type { TakeoffTemplateTable } from './contract/template'
import { hostChecksOfElement, hostCheckWords, hostLinesOf, hostViewOf } from './host-lines'
import { amountsByElementAndValue, pricedByElement, savedTableOf } from './summary-model'
import type { TakeoffUndoTarget } from './contract/write-port'
import { TakeoffUndoList } from './undo-list'

const element = (id: string, label: string, conditions: string[]): TakeoffElement => ({
  id,
  label,
  selector: { conditions: conditions.map((conditionId) => ({ scopeId: 'pdf', conditionId })) },
  revision: 'r',
  rowCount: conditions.length,
  standing: [],
  totals: [],
})

const walls = element('walls', 'Walls', ['w1', 'w2'])
const decks = element('decks', 'Decks', ['d1'])
const misc = element('misc', 'Misc', ['c1'])
const elements = [walls, decks, misc]

const bid: EstimateWorkItems = {
  bidId: 'b',
  revision: 'r',
  currency: 'USD',
  sets: ['Area'],
  direct: 1000,
  checks: [],
  items: [
    {
      key: 'member:a-deck:m1',
      name: 'Deck forms',
      unit: 'sf',
      assemblyId: 'a-deck',
      memberId: 'm1',
      totals: [{ scopeId: 'pdf', conditionId: 'd1', quantity: 500, amount: 700 }],
    },
    {
      key: 'member:a-wall:m9',
      name: 'Templates, on Deck',
      unit: 'lf',
      code: 'SH.006',
      assemblyId: 'a-wall',
      memberId: 'm9',
      host: { code: 'DK', assemblyIds: ['a-deck', 'a-deck-2'] },
      totals: [
        { scopeId: 'pdf', conditionId: 'w1', quantity: 60, amount: 120 },
        { scopeId: 'pdf', conditionId: 'w2', quantity: 40, amount: 80 },
      ],
    },
    {
      key: 'member:a-misc:m3',
      name: 'Curb templates, on Deck',
      unit: 'lf',
      assemblyId: 'a-misc',
      memberId: 'm3',
      host: { code: 'DK', assemblyIds: ['a-deck'] },
      totals: [{ scopeId: 'pdf', conditionId: 'c1', quantity: 10, amount: 100 }],
    },
  ],
  cells: [
    {
      itemKey: 'member:a-wall:m9',
      scopeId: 'pdf',
      conditionId: 'w1',
      values: { Area: 'Tower' },
      quantity: 60,
      amount: 120,
    },
    {
      itemKey: 'member:a-wall:m9',
      scopeId: 'pdf',
      conditionId: 'w2',
      values: { Area: 'Podium' },
      quantity: 40,
      amount: 80,
    },
  ],
  hostChecks: [
    {
      scopeId: 'pdf',
      conditionId: 'w2',
      kind: 'no-host',
      name: 'Wall template',
      unit: 'lf',
      quantity: 4,
    },
    {
      scopeId: 'pdf',
      conditionId: 'w1',
      kind: 'nothing',
      name: 'Wall template',
      unit: 'lf',
      quantity: 0,
    },
    { scopeId: 'pdf', conditionId: 'd1', kind: 'no-host', name: 'Other', unit: 'ea', quantity: 1 },
  ],
}

describe('a host tab’s lines', () => {
  it('reads one line per item and owner, spread over the block’s set', () => {
    const lines = hostLinesOf(bid, decks, elements, [], 'Area')
    expect(lines.map((line) => [line.fromLabel, line.total, line.amount])).toEqual([
      ['Walls', 100, 200],
      ['Misc', 10, 100],
    ])
    expect(lines[0].cells).toEqual({ Tower: 60, Podium: 40 })
    expect(lines[1].cells).toEqual({})
  })

  it('shows on one tab only, and on none that holds no assembly on the code', () => {
    const second = element('more', 'More decks', ['d2'])
    const both = [decks, second, walls, misc]
    const held: EstimateWorkItems = {
      ...bid,
      items: [
        ...bid.items,
        {
          key: 'member:a-deck-2:m1',
          name: 'Forms',
          unit: 'sf',
          assemblyId: 'a-deck-2',
          totals: [{ scopeId: 'pdf', conditionId: 'd2', quantity: 5, amount: 0 }],
        },
      ],
    }
    expect(hostLinesOf(held, second, both, [], null)).toEqual([])
    expect(hostLinesOf(held, decks, both, [], null)).toHaveLength(2)
    expect(hostLinesOf(held, walls, both, [], null)).toEqual([])
  })

  it('leaves out work a tab owns itself', () => {
    const together = [element('all', 'All', ['w1', 'w2', 'd1', 'c1'])]
    expect(hostLinesOf(bid, together[0], together, [], null)).toEqual([])
  })

  it('touches no total, and a saved table keeps the item on its owner', () => {
    const before = pricedByElement(bid, elements)
    expect(before.byElement.get('decks')).toBe(700)
    expect(before.byElement.get('walls')).toBe(200)
    expect(before.total).toBe(1000)
    expect(amountsByElementAndValue(bid, elements, 'Area').byElement.get('decks')?.total).toBe(700)
    const table: TakeoffTemplateTable = {
      id: 't',
      label: 'Templates',
      value: { kind: 'workItem', workItem: { id: 'm9', name: 'A name since changed' } },
      rows: { kind: 'element' },
    }
    const view = savedTableOf(table, {
      elements,
      conditionName: () => null,
      bid,
      categories: null,
      system: undefined,
      axisName: () => '',
    })
    if (view.status !== 'table') throw new Error(view.status)
    expect(view.rows.map((row) => [row.label, row.total])).toEqual([['Walls', 100]])
  })
})

describe('the checks', () => {
  it('belong to the tab that owns the work, in words', () => {
    const checks = hostChecksOfElement(bid, walls)
    expect(checks).toHaveLength(2)
    expect(hostChecksOfElement(null, walls)).toEqual([])
    expect(hostCheckWords(checks, ({ conditionId }) => conditionId)).toEqual([
      'No Built on: w2. Set it, by a zone or on the row, so the work prices under its host’s code.',
      'No Wall template anywhere on w1. A plan cannot know the first level, so check these.',
    ])
  })

  it('give an assembly’s own check by its row’s name, shared code naming nothing', () => {
    const made: EstimateHostCheck[] = ['w1', 'w2'].map((conditionId) => ({
      scopeId: 'pdf',
      conditionId,
      kind: 'formula',
      name: 'Two prices on one row',
      unit: '',
      quantity: 1,
    }))
    expect(hostCheckWords(made, ({ conditionId }) => conditionId)).toEqual([
      'Two prices on one row: w1, w2. Check these rows.',
    ])
  })

  it('reach the agent’s read with the lines', () => {
    expect(hostViewOf(bid, decks, elements, [])).toMatchObject({
      hostLines: [
        { pricedOn: 'Walls', quantity: 100, amount: 200, code: 'SH.006' },
        { pricedOn: 'Misc', quantity: 10, amount: 100 },
      ],
      checks: [{ conditionId: 'd1' }],
    })
    expect(hostViewOf(bid, misc, elements, [])).toEqual({})
  })
})

describe('undo-list', () => {
  const write = (label: string): TakeoffUndoTarget => ({
    kind: 'project',
    projectId: 'p',
    label,
    lifetime: 'until-reload',
  })

  describe('the workbook’s undo list', () => {
    it('walks writes in order, newest first, and redoes them', async () => {
      const moves: [string, boolean][] = []
      const list = new TakeoffUndoList(async (target, redo) => {
        moves.push([target.label, redo])
        return { ok: true }
      })
      list.push([write('First')])
      list.push([write('Second')])
      await list.undo()
      await list.undo()
      await list.redo()
      expect(moves).toEqual([
        ['Second', false],
        ['First', false],
        ['First', true],
      ])
    })

    it('a write refused as moved on stays to try again; one gone leaves', async () => {
      let code: 'conflict' | 'gone' = 'conflict'
      const list = new TakeoffUndoList(async () => ({
        ok: false,
        refusal: { code, message: 'No.' },
      }))
      list.push([write('Edit')])
      await list.undo()
      expect(list.canUndo).toBe(true)
      code = 'gone'
      await list.undo()
      expect(list.canUndo).toBe(false)
    })
  })
})
