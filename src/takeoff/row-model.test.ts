import { describe, expect, it } from 'vitest'
import type { AgentTakeoffConditionInfo } from '../agent/core/quantities'
import type { TakeoffScope } from './contract/row'
import { elementSetup, handRow, type ScopedCondition, type TakeoffZoneSetInfo } from './row-model'

const scope: TakeoffScope = { id: 'pdf', kind: 'document' }
const condition = (id: string, setsNotUsed?: string[]) =>
  ({
    id,
    name: id,
    kind: 'count',
    folders: [],
    markupIds: [],
    ...(setsNotUsed ? { setsNotUsed } : {}),
  }) as unknown as AgentTakeoffConditionInfo
const scoped = (...conditions: AgentTakeoffConditionInfo[]): ScopedCondition[] =>
  conditions.map((entry) => ({ scope, condition: entry }))
const sets = [
  { id: 'scope', name: 'Scope', properties: [] },
  { id: 'column', name: 'Column type', properties: [] },
]

describe('sets limited to families (TK28)', () => {
  const shown = (conditions: ScopedCondition[]) =>
    elementSetup(conditions, new Map([['pdf', sets]])).sets.map((set) => set.name)

  it('a tab shows a set one of its conditions uses', () => {
    expect(shown(scoped(condition('deck', ['column'])))).toEqual(['Scope'])
    expect(shown(scoped(condition('deck', ['column']), condition('col')))).toEqual([
      'Scope',
      'Column type',
    ])
  })

  it('a condition with nothing limited sees every set (WB49)', () => {
    expect(shown(scoped(condition('unsorted')))).toEqual(['Scope', 'Column type'])
  })

  it('a hand row holds no value of a set it does not use, and says so', () => {
    const row = handRow(
      'project',
      { id: 'h', categories: { column: 'Gravity', scope: 'Base' } } as never,
      condition('deck', ['column']),
      sets,
    )
    expect(Object.keys(row.categories)).toEqual(['scope'])
    expect(row.setsNotUsed).toEqual(['column'])
  })
})

describe('a set’s Labor factor property (WE-4c, TK13)', () => {
  it('gives each value’s factor above 0, by value name', () => {
    const production: TakeoffZoneSetInfo = {
      id: 'production',
      name: 'Production',
      properties: [{ name: 'Labor factor', kind: 'number' }],
      values: [
        { name: 'Podium', properties: { 'Labor factor': 1.25 } },
        { name: 'Tower', properties: { 'labor factor': 0 } },
        { name: 'Basement' },
      ],
    }
    const [set] = elementSetup(scoped(condition('deck')), new Map([['pdf', [production]]])).sets
    expect(set.values).toEqual(['Podium', 'Tower', 'Basement'])
    expect(set.laborFactors).toEqual({ Podium: 1.25 })
  })
})
