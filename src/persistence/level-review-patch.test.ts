import { describe, expect, it } from 'vitest'
import { applyLevelReviewPatch, levelReviewPatch } from './level-review-patch'
import {
  createProjectDocument,
  patchProjectDocument,
  type ProjectDocument,
} from './project-document'
import type { ProjectLevel } from './project-levels'

const level = (id: string, name: string, order: number, more: Partial<ProjectLevel> = {}) =>
  ({ id, name, order, status: 'proposed', ...more }) as ProjectLevel
const base = createProjectDocument({ name: 'Review', documentId: 'project-1' })
const withLevels = (levels: ProjectLevel[], from: ProjectDocument = base) =>
  patchProjectDocument(from, { levels })

/** A draft's action worked out on `before`, replayed on `newer`, which another edit saved since. */
const replay = (before: ProjectDocument, after: ProjectDocument, newer: ProjectDocument) =>
  applyLevelReviewPatch(newer, levelReviewPatch(before, after))

describe('a draft replayed at OK on a project the Drawing index changed meanwhile', () => {
  const before = withLevels([level('a', 'A', 0), level('b', 'B', 1)])
  const confirmed = withLevels(
    [level('a', 'A', 0, { status: 'confirmed' }), level('b', 'B', 1, { status: 'confirmed' })],
    before,
  )
  const elevations = [{ discipline: 'structural', elevationMm: 3000, source: 'user' }]

  it('keeps a rename and an elevation saved since, and still confirms', () => {
    const newer = withLevels(
      [level('a', 'A2', 0, { elevations } as Partial<ProjectLevel>), level('b', 'B', 1)],
      before,
    )
    const next = replay(before, confirmed, newer).levels!
    expect(next[0]).toMatchObject({ name: 'A2', elevations, status: 'confirmed' })
    expect(next[1]).toMatchObject({ name: 'B', status: 'confirmed' })
  })

  it('keeps a value both changed as the newer edit left it', () => {
    const renamedHere = withLevels([level('a', 'HERE', 0), level('b', 'B', 1)], before)
    const newer = withLevels([level('a', 'THERE', 0), level('b', 'B', 1)], before)
    expect(replay(before, renamedHere, newer).levels?.[0]?.name).toBe('THERE')
  })

  it('does not bring back a level removed since, nor a proposal rejected since', () => {
    const newer = withLevels([level('b', 'B', 0)], before)
    expect(replay(before, confirmed, newer).levels?.map((each) => each.id)).toEqual(['b'])
    const added = withLevels([...before.levels!, level('c', 'C', 2)], before)
    const rejected = patchProjectDocument(before, { rejectedLevels: [{ id: 'c', name: 'C' }] })
    expect(replay(before, added, rejected).levels?.map((each) => each.id)).toEqual(['a', 'b'])
  })

  it('a proposal saved on both sides keeps the newer values and is confirmed', () => {
    const added = withLevels(
      [...before.levels!, level('c', 'C', 2, { status: 'confirmed' })],
      before,
    )
    const newer = withLevels(
      [...before.levels!, level('c', 'C', 2, { elevations } as Partial<ProjectLevel>)],
      before,
    )
    expect(replay(before, added, newer).levels?.[2]).toMatchObject({
      elevations,
      status: 'confirmed',
    })
  })

  it('keeps a grid saved since', () => {
    const grid = (status: 'proposed' | 'confirmed', angleDeg: number) =>
      ({ status, origin: null, families: [{ angleDeg, lines: [] }] }) as never
    const here = patchProjectDocument(before, { grid: grid('confirmed', 0) })
    const newer = patchProjectDocument(before, { grid: grid('proposed', 30) })
    expect(replay(before, here, newer).grid).toEqual(grid('proposed', 30))
  })

  it('does not undo a view placed since: one finding per entry and field, the newer', () => {
    const finding = (id: string, value: string) =>
      ({
        id,
        kind: 'classification',
        field: 'level',
        value,
        entry: { documentId: 'd', pageId: 'p', entryId: 'v1' },
      }) as never
    const here = patchProjectDocument(before, { findings: [finding('mine', 'a')] })
    const newer = patchProjectDocument(before, { findings: [finding('theirs', 'b')] })
    expect(replay(before, here, newer).findings).toEqual([finding('theirs', 'b')])
  })

  it('on the project it was worked out on, gives exactly the action’s result, order too', () => {
    const after = withLevels([level('b', 'B', 0), level('a', 'A', 1)], before)
    expect(replay(before, after, before).levels).toEqual(after.levels)
  })
})
