import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GUIDE_AGENT_LIMITS } from '../../config/agent-policy'
import {
  agentActivity,
  clearAgentActivity,
  guideEntriesRead,
  recordAgentActivity,
  subscribeAgentActivity,
} from './activity'
import { batchOperationRefusal } from './refusals'
import { shapeItems } from './rows'
import { orderedInputValue, type ValueOrderField } from './value-order'
import { AUXX_WINDOW_API_DESCRIPTION, installAgentWindowApi } from './window-api'

describe('refusals name the next step (C9)', () => {
  it('a batch operation: which one, that nothing changed, and what to do', () => {
    const reason = batchOperationRefusal(2, 'delete_markups', 'There is no markup "m9"')
    expect(reason).toMatch(/^Operation 2 \(delete_markups\): There is no markup "m9"\. /)
    expect(reason).toMatch(/Nothing in the batch was changed: fix or leave out operation 2/)
    expect(batchOperationRefusal(0, 'x', 'Done.')).toMatch(/^Operation 0 \(x\): Done\. Nothing/)
  })
})

describe('window.auxx', () => {
  it('installs with its description and is gone after remove', () => {
    const target = {} as Window
    const remove = installAgentWindowApi(target)
    expect(target.auxx?.description).toBe(AUXX_WINDOW_API_DESCRIPTION)
    expect(AUXX_WINDOW_API_DESCRIPTION).toMatch(/window\.auxx\.tools\(\) is a function/)
    expect(AUXX_WINDOW_API_DESCRIPTION).toMatch(/dev server.*reloads/)
    expect(AUXX_WINDOW_API_DESCRIPTION).toMatch(/desktop MCP/)
    remove()
    expect(target.auxx).toBeUndefined()
  })
})

describe('shapeItems (IL-53)', () => {
  const items = [
    { id: 'a', name: 'Wall 1', level: 'L1' },
    { id: 'b', name: 'Wall 2', center: { x: 1, y: 2 } },
  ]

  it('returns items as-is, filters fields, and shapes compact rows', () => {
    expect(shapeItems('records', items, {})).toEqual({ records: items })
    expect(shapeItems('records', items, { fields: ['name', 'level'] })).toEqual({
      records: [{ name: 'Wall 1', level: 'L1' }, { name: 'Wall 2' }],
    })
    expect(shapeItems('records', items, { compact: true })).toEqual({
      columns: ['id', 'name', 'level', 'center'],
      rows: [
        ['a', 'Wall 1', 'L1', null],
        ['b', 'Wall 2', null, { x: 1, y: 2 }],
      ],
    })
    expect(shapeItems('records', items, { fields: ['id'], compact: true })).toEqual({
      columns: ['id'],
      rows: [['a'], ['b']],
    })
  })
})

describe('orderedInputValue', () => {
  const field = (over: Partial<ValueOrderField> = {}): ValueOrderField => ({
    name: 'Clear height',
    kind: 'number',
    ...over,
  })

  it('follows precedence order and ignores removed places or mismatched category kinds', () => {
    const category = { value: 14, origin: 'zone' as const }
    expect(orderedInputValue({ field: field(), own: 9, category })).toEqual({
      value: 9,
      origin: 'markup',
    })
    expect(orderedInputValue({ field: field({ default: 5 }), category })).toEqual({
      value: 14,
      origin: 'zone',
    })
    expect(orderedInputValue({ field: field({ default: 5 }) })).toEqual({
      value: 5,
      origin: 'default',
    })
    expect(orderedInputValue({ field: field({ default: 5 }), defaultFrom: 'family' })).toEqual({
      value: 5,
      origin: 'family',
    })
    expect(orderedInputValue({ field: field(), assemblyDefault: 3 })).toEqual({
      value: 3,
      origin: 'assembly',
    })
    expect(orderedInputValue({ field: field() })).toEqual({ value: null, origin: null })
    expect(orderedInputValue({ field: field({ default: 5 }), places: [] } as never)).toEqual({
      value: 5,
      origin: 'default',
    })
    expect(
      orderedInputValue({
        field: field({ default: 5 }),
        category: { value: 'High bay', origin: 'category' },
      }),
    ).toEqual({ value: 5, origin: 'default' })
  })
})

describe('the agent activity log (TG-2)', () => {
  beforeEach(() => clearAgentActivity())
  afterEach(() => clearAgentActivity())

  it('records events with times, tells listeners, lists read entries, and caps at limit', () => {
    let calls = 0
    const stop = subscribeAgentActivity(() => calls++)
    const at = new Date('2026-10-16T10:00:00Z')
    recordAgentActivity(
      { kind: 'guide-entries', entries: [{ id: 'CON-4', title: 'Slab edges' }] },
      { documentId: 'pdf-a', now: at },
    )
    recordAgentActivity({
      kind: 'guide-block',
      tool: 'create_measurement',
      entries: [
        { id: 'CON-4', title: 'Slab edges' },
        { id: 'CON-10', title: 'Edge forms' },
      ],
    })
    recordAgentActivity({ kind: 'checklist-resolved', itemId: 'concrete:CON-8', status: 'found' })
    expect(agentActivity()).toHaveLength(3)
    expect(agentActivity()[0]).toMatchObject({
      kind: 'guide-entries',
      at: at.toISOString(),
      documentId: 'pdf-a',
    })
    expect(guideEntriesRead()).toEqual(['CON-4', 'CON-10'])
    expect(calls).toBe(3)
    stop()
    clearAgentActivity()
    expect(agentActivity()).toEqual([])
    expect(calls).toBe(3)

    for (let i = 0; i < GUIDE_AGENT_LIMITS.maxActivityEvents + 5; i++)
      recordAgentActivity({ kind: 'phase-set', target: `set-${i}`, phase: 'DD' })
    const events = agentActivity()
    expect(events).toHaveLength(GUIDE_AGENT_LIMITS.maxActivityEvents)
    expect(events[0]).toMatchObject({ target: 'set-5' })
  })
})
