/**
 * WE36: a hosted part's row takes the work items worked out on its host's tab
 * (`AgentMarkupPart.hostedWorkItems`) over the formulas of its own condition, in its measures and
 * its cells, and a correction still stands over them. The port's side is
 * `tests/scenarios/we-1d-hosted-rows.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { AgentMarkupPart, AgentTakeoffConditionInfo } from '../agent/core/quantities'
import { type TakeoffScope, takeoffRowId } from './contract/row'
import { takeoffWorkItemRows } from './contract/work-items'
import { measuredRow } from './row-model'

const SCOPE: TakeoffScope = { id: 'pdf-1', kind: 'document' }
const info = (id: string, name: string) =>
  ({ id, name, kind: 'area', folders: [], markupIds: [] }) as unknown as AgentTakeoffConditionInfo
const CONDITIONS = [info('wall', 'Wall 16'), info('blockouts', 'Blockouts')]

const cell = (fieldId: string, name: string, value: number | null) => ({
  fieldId,
  name,
  kind: 'number' as const,
  quantity: 'volume' as const,
  value,
  origin: 'default' as const,
  formula: '([Length] * [Height] - [Openings]) * [Thickness]',
})

const blockout = (extra: Partial<AgentMarkupPart> = {}): AgentMarkupPart => ({
  markupId: 'hole-1',
  conditionId: 'blockouts',
  pageId: 'page-1',
  zones: [],
  quantities: [],
  measures: [{ name: 'Area', quantity: 'area', value: 20 }],
  // Its own condition's reading: no Thickness, so nothing.
  formulas: [{ name: 'Wall concrete', quantity: 'volume', value: null }],
  fields: [cell('wi-concrete', 'Wall concrete', null)],
  hostConditionId: 'wall',
  hostedWorkItems: [
    { name: 'Wall concrete', quantity: 'volume', value: -26.67 },
    { name: 'Bucks', quantity: 'length', value: 18 },
  ],
  ...extra,
})

const rowOf = (part: AgentMarkupPart, corrections: Parameters<typeof measuredRow>[4] = []) =>
  measuredRow('project-1', SCOPE, part, CONDITIONS[1], corrections, CONDITIONS)

describe('a hosted part’s row (WE36)', () => {
  it('reads the work items worked out on its host’s tab, over its own condition’s', () => {
    const row = rowOf(blockout())
    expect(row.hostCondition).toEqual({ id: 'wall', name: 'Wall 16' })
    expect(row.measures['Wall concrete']).toMatchObject({ value: -26.67 })
    expect(row.measures.Bucks).toMatchObject({ value: 18 })
    // Its own drawing stays its own.
    expect(row.measures.Area).toMatchObject({ value: 20 })
    expect(row.fields?.['wi-concrete']).toMatchObject({
      value: -26.67,
      formula: expect.any(String),
    })
  })

  it('a work item the host leaves blank is blank on the row, not its own condition’s value', () => {
    const row = rowOf(
      blockout({
        formulas: [{ name: 'Wall concrete', quantity: 'volume', value: 5 }],
        hostedWorkItems: [{ name: 'wall concrete', quantity: 'volume', value: null }],
      }),
    )
    expect(row.measures['Wall concrete']).toBeUndefined()
    expect(row.measures['wall concrete']).toMatchObject({ value: null })
  })

  it('a correction of the work item stands over the host’s value', () => {
    const rowId = takeoffRowId({ kind: 'measured', scope: SCOPE, markupId: 'hole-1', zones: [] })
    const row = rowOf(blockout(), [
      { rowId, measure: 'Wall concrete', value: -20, at: '2026-11-09T12:00:00.000Z' },
    ])
    expect(row.measures['Wall concrete']?.value).toBe(-20)
  })

  it('a part on no host keeps its own condition’s values', () => {
    const row = rowOf(blockout({ hostConditionId: undefined }))
    expect(row.hostCondition).toBeUndefined()
    expect(row.measures['Wall concrete']).toMatchObject({ value: null })
    expect(row.measures.Bucks).toBeUndefined()
    expect(row.hostGone).toBeUndefined()
  })

  it('a part whose condition’s host is deleted is marked so, and gives no work item (WB-T15)', () => {
    // keepHostReferences keeps the condition's host; the port names none on the part.
    const blockouts = {
      ...CONDITIONS[1],
      hostConditionId: 'wall-gone',
    } as AgentTakeoffConditionInfo
    const part = blockout({ hostConditionId: undefined, hostedWorkItems: undefined })
    const row = measuredRow('project-1', SCOPE, part, blockouts, [], CONDITIONS)
    expect(row.hostCondition).toBeUndefined()
    expect(row.hostGone).toBe(true)
    const item = {
      fieldIds: ['wi-concrete'],
      name: 'Wall concrete',
      quantity: 'volume',
      workItem: {},
    }
    expect(takeoffWorkItemRows([item] as never, [row], { elementId: 'blockouts' })[0].rows).toEqual(
      [],
    )
    // A host that is there is no gone host, nor is a condition that never had one.
    const hosted = { ...CONDITIONS[1], hostConditionId: 'wall' } as AgentTakeoffConditionInfo
    expect(measuredRow('project-1', SCOPE, part, hosted, [], CONDITIONS).hostGone).toBeUndefined()
  })

  it('sums with its host’s rows to the deduction, a negative row counting (WE20, WE27)', () => {
    const wall = measuredRow(
      'project-1',
      SCOPE,
      {
        markupId: 'wall-1',
        conditionId: 'wall',
        pageId: 'page-1',
        zones: [],
        quantities: [],
        formulas: [{ name: 'Wall concrete', quantity: 'volume', value: 1333.33 }],
      },
      CONDITIONS[0],
      [],
      CONDITIONS,
    )
    const [concrete] = takeoffWorkItemRows(
      [{ fieldIds: ['wi-concrete'], name: 'Wall concrete', quantity: 'volume', workItem: {} }],
      [wall, rowOf(blockout())],
      { elementId: 'walls' },
    )
    expect(concrete.rows.map((row) => row.quantity)).toEqual([1333.33, -26.67])
    expect(concrete.total).toBeCloseTo(1333.33 - 26.67, 9)
  })
})
