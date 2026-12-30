/**
 * The estimate's quantity port (`ES-Q`): each question goes to the latest source that answers it,
 * a lazy source loads once on first use, and with no source the question is refused.
 */
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { TAKEOFF_QUANTITY_KINDS, type TakeoffQuantityKind } from '../../units/estimating'
import {
  type AgentQuantitySource,
  type AgentTakeoffQuantityKind,
  agentQuantitySource,
  answersQuantities,
  lazyAgentQuantitySource,
  NO_QUANTITY_SOURCE,
  registerAgentQuantitySource,
} from './quantities'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const rows = (designId: string): AgentQuantitySource => ({
  modelRows: async (_host, request) => ({
    designId,
    revisionId: 'r',
    recordKind: request.recordKind,
    rows: [],
  }),
})

describe('quantity port (ES-Q)', () => {
  it('keeps its takeoff quantity kinds equal to the estimating units’', () => {
    expectTypeOf<AgentTakeoffQuantityKind>().toEqualTypeOf<TakeoffQuantityKind>()
    expect([...TAKEOFF_QUANTITY_KINDS].sort()).toEqual(
      ['area', 'count', 'length', 'volume', 'wall-area'].sort(),
    )
  })

  it('refuses every question without a source', async () => {
    expect(answersQuantities('condition')).toBe(false)
    const port = agentQuantitySource()
    expect(await port.condition(null, { conditionId: 'c' })).toEqual({
      refusal: NO_QUANTITY_SOURCE,
    })
    expect(await port.markupParts(null, { markupIds: [] })).toEqual({
      refusal: NO_QUANTITY_SOURCE,
    })
    expect(await port.modelRows(null, { recordKind: 'wall' })).toEqual({
      refusal: NO_QUANTITY_SOURCE,
    })
  })

  it('routes each question to the latest source that answers it', async () => {
    const pdf: AgentQuantitySource = {
      condition: async () => ({ refusal: 'pdf answered' }),
    }
    cleanups.push(registerAgentQuantitySource(rows('first')))
    cleanups.push(registerAgentQuantitySource(pdf))
    const second = registerAgentQuantitySource(rows('second'))
    const port = agentQuantitySource()
    expect(await port.condition(null, { conditionId: 'c' })).toEqual({ refusal: 'pdf answered' })
    expect(await port.modelRows(null, { recordKind: 'wall' })).toMatchObject({ designId: 'second' })
    second()
    expect(await port.modelRows(null, { recordKind: 'wall' })).toMatchObject({ designId: 'first' })
    expect(await port.markupParts(null, { markupIds: [] })).toEqual({
      refusal: NO_QUANTITY_SOURCE,
    })
  })

  it('loads a lazy source once, on its first question, for the questions it names', async () => {
    let loads = 0
    const lazy = lazyAgentQuantitySource(async () => {
      loads++
      return rows('lazy')
    }, ['modelRows'])
    expect(lazy.condition).toBeUndefined()
    cleanups.push(registerAgentQuantitySource(lazy))
    expect(loads).toBe(0)
    const port = agentQuantitySource()
    await port.modelRows(null, { recordKind: 'slab' })
    expect(await port.modelRows(null, { recordKind: 'slab' })).toMatchObject({
      designId: 'lazy',
      recordKind: 'slab',
    })
    expect(loads).toBe(1)
    // A lazy source naming a question its loaded source does not answer refuses it.
    const wrong = lazyAgentQuantitySource(async () => rows('x'), ['condition'])
    expect(await wrong.condition!(null, { conditionId: 'c' })).toEqual({
      refusal: NO_QUANTITY_SOURCE,
    })
  })
})
