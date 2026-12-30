import { describe, expect, it } from 'vitest'
import {
  changeIdsCollector,
  changeIdsOf,
  editEnvelope,
  withChangeIds,
  withEditEnvelope,
} from './edit-envelope'
import type { AgentChangeCounts } from './types'

const counts = (): AgentChangeCounts => {
  const ids = changeIdsCollector()
  ids.push('created', 'polygon', 'm1')
  ids.push('created', 'polygon', 'm2')
  ids.push('deleted', 'measurementTypes', 't1')
  return withChangeIds(
    { created: { polygon: 2 }, changed: {}, deleted: { measurementTypes: 1 }, total: 3 },
    ids,
  )
}

describe('the edit envelope (C7)', () => {
  it('carries ids beside the counts without changing their JSON', () => {
    const change = counts()
    expect(JSON.parse(JSON.stringify(change))).toEqual({
      created: { polygon: 2 },
      changed: {},
      deleted: { measurementTypes: 1 },
      total: 3,
    })
    expect(changeIdsOf(change)?.created).toEqual({ polygon: ['m1', 'm2'] })
    expect(changeIdsOf({ created: {}, changed: {}, deleted: {}, total: 0 })).toBeNull()
  })

  it('answers ids per kind, the owner and the undo step of a committed edit', () => {
    const envelope = editEnvelope({
      changed: true,
      changes: counts(),
      step: 'Agent: Create area',
      owner: { where: 'pdf', setId: null },
    })
    expect(envelope).toEqual({
      changed: true,
      dryRun: false,
      created: { polygon: ['m1', 'm2'] },
      updated: {},
      deleted: { measurementTypes: ['t1'] },
      notes: [],
      owner: { where: 'pdf', setId: null },
      undoScope: { scope: 'document', undo: 'undo', step: 'Agent: Create area' },
    })
  })

  it('has nothing to undo for a dry run or an edit that changed nothing', () => {
    expect(editEnvelope({ changed: true, dryRun: true, changes: counts() }).undoScope).toBeNull()
    expect(editEnvelope({ changed: false, step: 'Agent: x' })).toMatchObject({
      changed: false,
      created: {},
      undoScope: null,
    })
  })

  it('keeps the tool’s own fields, its notes first and its own owner', () => {
    const envelope = editEnvelope({
      changed: true,
      changes: counts(),
      step: 'Agent: x',
      owner: { where: 'pdf', setId: null },
      notes: ['an ended tool', 'own'],
    })
    expect(
      withEditEnvelope(
        { markupIds: ['m1'], notes: ['own'], owner: { where: 'set', setId: 'p1' } },
        envelope,
      ),
    ).toMatchObject({
      markupIds: ['m1'],
      notes: ['own', 'an ended tool'],
      owner: { where: 'set', setId: 'p1' },
      created: { polygon: ['m1', 'm2'] },
    })
  })
})
