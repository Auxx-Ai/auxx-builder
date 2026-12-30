/**
 * A level's Floor or Reference, Up to, height and deduct: defaults, skipping, disciplines, a tower
 * and a podium repointed, a typed height, merge and Unmerge, and what a saved file may hold.
 */
import { describe, expect, it } from 'vitest'
import { mergeProjectLevels, unmergeProjectLevel } from './level-merge'
import { createProjectDocument, readProjectDocument } from './project-document'
import {
  defaultUpToLevel,
  type LevelsEdit,
  levelHeight,
  levelUpTo,
  type ProjectLevel,
  type ProjectLevelElevation,
  projectLevelsErrors,
  setLevelDeductAbove,
  setLevelElevation,
  setLevelHeight,
  setLevelRole,
  setLevelUpTo,
} from './project-levels'
import type { SetDiscipline } from './set-disciplines'

const FT = 304.8

const level = (
  id: string,
  order: number,
  elevations: Partial<Record<SetDiscipline, number>> = {},
  extra: Partial<ProjectLevel> = {},
): ProjectLevel => {
  const list = Object.entries(elevations).map(
    ([discipline, feet]): ProjectLevelElevation => ({
      discipline: discipline as SetDiscipline,
      elevationMm: feet * FT,
      source: 'user',
    }),
  )
  return {
    id,
    name: id.toUpperCase(),
    order,
    ...(list.length && { elevations: list }),
    status: 'confirmed',
    ...extra,
  }
}

const done = (edit: LevelsEdit): ProjectLevel[] => {
  if ('refusal' in edit) throw new Error(edit.refusal)
  return edit
}

/** L1 12 ft, L2 22 ft, L3 32 ft, structural; a footing below; the roof above is a Reference. */
const building = () => [
  level('footing', 0, { structural: -2 }, { role: 'reference' }),
  level('l1', 1, { structural: 0 }),
  level('l2', 2, { structural: 12 }),
  level('l3', 3, { structural: 22 }),
  level('roof', 4, { structural: 32 }, { role: 'reference' }),
]

describe('Up to (PLV10)', () => {
  it('defaults to the next floor up, skipping Reference levels', () => {
    const levels = building()
    expect(defaultUpToLevel(levels, 'l1')?.id).toBe('l2')
    expect(levelUpTo(levels, 'l2')?.id).toBe('l3')
    expect(levelUpTo(levels, 'l3')).toBeNull()
    const between = [...levels, level('l4', 5, { structural: 42 })]
    expect(levelUpTo(between, 'l3')?.id).toBe('l4')
    expect(levelUpTo(levels, 'footing')).toBeNull()
  })

  it('skips a rejected level, which the live list no longer holds', () => {
    const live = [level('l12', 0, { structural: 120 }), level('l14', 2, { structural: 130 })]
    expect(levelUpTo(live, 'l12')?.id).toBe('l14')
    expect(levelHeight(live, 'l12', 'structural').heightMm).toBeCloseTo(10 * FT)
  })

  it('repoints a tower and a podium, each to its own floor', () => {
    const job = [
      level('l2-podium', 0, { structural: 14 }, { name: 'L2 Podium' }),
      level('l2-tower', 1, { structural: 20 }, { name: 'L2 Tower' }),
      level('l3-podium', 2, { structural: 28 }, { name: 'L3 Podium' }),
      level('l3-tower', 3, { structural: 30 }, { name: 'L3 Tower' }),
      level('l4-tower', 4, { structural: 40 }, { name: 'L4 Tower' }),
    ]
    // The defaults run across the parts, with no warning (PLV6).
    expect(levelHeight(job, 'l2-podium', 'structural').heightMm).toBeCloseTo(6 * FT)
    const fixed = done(
      setLevelUpTo(done(setLevelUpTo(job, 'l2-podium', 'l3-podium')), 'l2-tower', 'l3-tower'),
    )
    expect(levelHeight(fixed, 'l2-podium', 'structural')).toMatchObject({
      heightMm: expect.closeTo(14 * FT),
      upTo: { name: 'L3 Podium' },
    })
    expect(levelHeight(fixed, 'l2-tower', 'structural').heightMm).toBeCloseTo(10 * FT)
    // Back to the default.
    expect(levelUpTo(done(setLevelUpTo(fixed, 'l2-tower', null)), 'l2-tower')?.id).toBe('l3-podium')
  })

  it('may run up to a Reference by hand, never to itself or a level not listed', () => {
    const levels = building()
    expect(levelUpTo(done(setLevelUpTo(levels, 'l3', 'roof')), 'l3')?.id).toBe('roof')
    expect(setLevelUpTo(levels, 'l3', 'l3')).toHaveProperty('refusal')
    expect(setLevelUpTo(levels, 'l3', 'nowhere')).toHaveProperty('refusal')
    expect(setLevelUpTo(levels, 'footing', 'l1')).toHaveProperty('refusal')
    // One since rejected or removed reads as the default again.
    const gone = levels.map((each) =>
      each.id === 'l1' ? { ...each, upToLevelId: 'level-gone' } : each,
    )
    expect(levelUpTo(gone, 'l1')?.id).toBe('l2')
  })
})

describe('height (PLV11, PLV12, PLV19)', () => {
  it('is the Up to level’s elevation less this level’s, and says so', () => {
    expect(levelHeight(building(), 'l2', 'structural')).toEqual({
      heightMm: 10 * FT,
      source: 'calculated',
      upTo: { id: 'l3', name: 'L3' },
      discipline: 'structural',
    })
  })

  it('reads the discipline asked for, never subtracting across two', () => {
    const levels = [
      level('a', 0, { architectural: 0, structural: 1 }),
      level('b', 1, { architectural: 10, structural: 12 }),
    ]
    expect(levelHeight(levels, 'a', 'architectural')).toMatchObject({
      heightMm: 10 * FT,
      discipline: 'architectural',
    })
    expect(levelHeight(levels, 'a', 'structural')).toMatchObject({
      heightMm: 11 * FT,
      discipline: 'structural',
    })
    const crossed = [level('a', 0, { architectural: 0 }), level('b', 1, { structural: 12 })]
    expect(levelHeight(crossed, 'a', 'structural')).toMatchObject({
      heightMm: null,
      reason: 'no-shared-elevation',
      upTo: { id: 'b' },
    })
  })

  it('falls back to structural, then another discipline both levels share', () => {
    const levels = [
      level('a', 0, { architectural: 0, structural: 1 }),
      level('b', 1, { architectural: 10, structural: 12 }),
    ]
    for (const discipline of [null, undefined, 'mechanical'] as const)
      expect(levelHeight(levels, 'a', discipline)).toMatchObject({ discipline: 'structural' })
    const sharedOther = [
      level('a', 0, { architectural: 0, mechanical: 2, structural: 1 }),
      level('b', 1, { architectural: 10, mechanical: 11 }),
    ]
    expect(levelHeight(sharedOther, 'a', 'electrical')).toMatchObject({
      heightMm: 10 * FT,
      discipline: 'architectural',
    })
  })

  it('is blank at the top, with no elevation, and when the Up to level is not above', () => {
    const levels = building()
    expect(levelHeight(levels, 'l3')).toMatchObject({ heightMm: null, reason: 'top' })
    expect(levelHeight([level('a', 0), level('b', 1)], 'a')).toMatchObject({
      heightMm: null,
      reason: 'no-shared-elevation',
    })
    expect(levelHeight(done(setLevelUpTo(levels, 'l2', 'l1')), 'l2')).toMatchObject({
      heightMm: null,
      reason: 'not-above',
      upTo: { id: 'l1' },
    })
  })

  it('takes a typed height for every discipline, at the top too, and can go back', () => {
    const typed = done(setLevelHeight(building(), 'l3', 11 * FT))
    for (const discipline of ['structural', 'architectural', null] as const)
      expect(levelHeight(typed, 'l3', discipline)).toEqual({ heightMm: 11 * FT, source: 'typed' })
    expect(levelHeight(done(setLevelHeight(typed, 'l3', null)), 'l3').heightMm).toBeNull()
    expect(setLevelHeight(typed, 'l3', -1)).toEqual({ refusal: 'A height cannot be negative.' })
  })

  it('follows an elevation edited, and reads the two ends as given', () => {
    const moved = done(setLevelElevation(building(), 'l3', 'structural', 23 * FT))
    expect(levelHeight(moved, 'l2', 'structural').heightMm).toBeCloseTo(11 * FT)
  })
})

describe('a Reference (PLV9) and Deduct above (PLV13)', () => {
  it('reads an absent role as a Floor, with no deduct', () => {
    const plain = level('l1', 0, { structural: 0 })
    expect(plain.role).toBeUndefined()
    expect(projectLevelsErrors([plain])).toEqual([])
  })

  it('has no height or deduct, and setting one drops them', () => {
    const valued = done(
      setLevelDeductAbove(
        done(setLevelHeight(done(setLevelUpTo(building(), 'l2', 'l3')), 'l2', 3000)),
        'l2',
        200,
      ),
    )
    expect(valued[2]).toMatchObject({ upToLevelId: 'l3', heightMm: 3000, deductAboveMm: 200 })
    const reference = done(setLevelRole(valued, 'l2', 'reference'))
    expect(reference[2].role).toBe('reference')
    expect(reference[2]).not.toHaveProperty('heightMm')
    expect(reference[2]).not.toHaveProperty('deductAboveMm')
    expect(reference[2]).not.toHaveProperty('upToLevelId')
    expect(levelHeight(reference, 'l2')).toMatchObject({ heightMm: null, reason: 'reference' })
    // It leaves the defaults of the floors below.
    expect(levelUpTo(reference, 'l1')?.id).toBe('l3')
    expect(setLevelHeight(reference, 'l2', 1)).toHaveProperty('refusal')
    expect(setLevelDeductAbove(reference, 'l2', 1)).toHaveProperty('refusal')
    expect(done(setLevelRole(reference, 'l2', 'floor'))[2]).not.toHaveProperty('role')
  })

  it('refuses a negative deduct', () => {
    expect(setLevelDeductAbove(building(), 'l1', -1)).toHaveProperty('refusal')
    expect(done(setLevelDeductAbove(building(), 'l1', 0))[1].deductAboveMm).toBe(0)
  })
})

describe('merge and Unmerge', () => {
  const NOW = new Date('2026-11-05T12:00:00.000Z')
  const listOf = (change: ReturnType<typeof mergeProjectLevels>) => {
    if ('refusal' in change) throw new Error(change.refusal)
    return change.levels
  }

  it('follows an Up to naming a merged level to its survivor, and Unmerge gives it back', () => {
    const levels = [
      level('l1', 0, { structural: 0 }, { upToLevelId: 'b8' }),
      level('b8', 1, { structural: 10 }),
      level('p8', 2, { structural: 12 }),
    ]
    const merged = listOf(mergeProjectLevels({ levels }, { into: 'p8', levels: ['b8'], now: NOW }))
    expect(merged.find((each) => each.id === 'l1')?.upToLevelId).toBe('b8')
    expect(levelUpTo(merged, 'l1')?.id).toBe('p8')
    expect(levelHeight(merged, 'l1', 'structural').heightMm).toBeCloseTo(12 * FT)
    const back = listOf(unmergeProjectLevel({ levels: merged }, { level: 'p8', from: 'b8' }))
    expect(levelUpTo(back, 'l1')?.id).toBe('b8')
    expect(levelHeight(back, 'l1', 'structural').heightMm).toBeCloseTo(10 * FT)
  })

  it('gives a survivor the values it lacks, and Unmerge restores both as they were', () => {
    const levels = [
      level(
        'b8',
        0,
        { structural: 10 },
        { heightMm: 3000, deductAboveMm: 200, upToLevelId: 'top' },
      ),
      level('p8', 1, { structural: 10 }, { deductAboveMm: 300 }),
      level('top', 2, { structural: 20 }),
    ]
    const merged = listOf(mergeProjectLevels({ levels }, { into: 'p8', levels: ['b8'], now: NOW }))
    const survivor = merged.find((each) => each.id === 'p8')
    expect(survivor).toMatchObject({ heightMm: 3000, deductAboveMm: 300, upToLevelId: 'top' })
    expect(survivor?.mergedFrom?.[0]).toMatchObject({
      heightMm: 3000,
      deductAboveMm: 200,
      upToLevelId: 'top',
      added: { values: ['upToLevelId', 'heightMm'] },
    })
    const back = listOf(unmergeProjectLevel({ levels: merged }, { level: 'p8', from: 'b8' }))
    expect(back.find((each) => each.id === 'b8')).toMatchObject({
      heightMm: 3000,
      deductAboveMm: 200,
      upToLevelId: 'top',
    })
    const after = back.find((each) => each.id === 'p8')
    expect(after).toMatchObject({ deductAboveMm: 300 })
    expect(after).not.toHaveProperty('heightMm')
    expect(after).not.toHaveProperty('upToLevelId')
  })

  it('does not let a survivor run up to itself, or a Reference take a height', () => {
    const levels = [
      level('a', 0, { structural: 0 }, { upToLevelId: 'b' }),
      level('b', 1, { structural: 10 }, { heightMm: 3000 }),
      level('c', 2, { structural: 20 }),
    ]
    const intoB = listOf(mergeProjectLevels({ levels }, { into: 'b', levels: ['a'], now: NOW }))
    expect(intoB.find((each) => each.id === 'b')).not.toHaveProperty('upToLevelId')
    // A level merged into the one it ran up to: the default again.
    const intoA = listOf(mergeProjectLevels({ levels }, { into: 'a', levels: ['b'], now: NOW }))
    expect(levelUpTo(intoA, 'a')?.id).toBe('c')
    const reference = [
      level('a', 0, {}, { heightMm: 3000 }),
      level('b', 1, {}, { role: 'reference' }),
    ]
    const merged = listOf(
      mergeProjectLevels({ levels: reference }, { into: 'b', levels: ['a'], now: NOW }),
    )
    expect(merged[0]).not.toHaveProperty('heightMm')
    expect(projectLevelsErrors(merged)).toEqual([])
  })
})

describe('saved data (project schema 53)', () => {
  const project = (levels: unknown[]) => ({
    ...createProjectDocument({ name: 'Project' }),
    levels,
  })
  const base = { id: 'a', name: 'A', order: 0, status: 'confirmed' }

  it('reads the new fields back', () => {
    const levels = [
      { ...base, upToLevelId: 'b', heightMm: 3000, deductAboveMm: 200 },
      { ...base, id: 'b', name: 'B', order: 1, role: 'reference' },
    ]
    expect(readProjectDocument(project(levels))).toMatchObject({ status: 'read' })
  })

  it.each([
    ['a role of another word', { role: 'floor' }],
    ['a role not text', { role: 1 }],
    ['an Up to of no id', { upToLevelId: '' }],
    ['an Up to of itself', { upToLevelId: 'a' }],
    ['a negative height', { heightMm: -1 }],
    ['a height not a number', { heightMm: '10' }],
    ['a height not finite', { heightMm: Number.POSITIVE_INFINITY }],
    ['a negative deduct', { deductAboveMm: -1 }],
    ['a Reference with a height', { role: 'reference', heightMm: 1 }],
    ['a Reference with a deduct', { role: 'reference', deductAboveMm: 1 }],
    ['a Reference with an Up to', { role: 'reference', upToLevelId: 'b' }],
    ['a field of no name', { floorHeight: 1 }],
  ])('refuses the whole file for %s', (_, extra) => {
    expect(projectLevelsErrors([{ ...base, ...extra }])).not.toEqual([])
    expect(readProjectDocument(project([{ ...base, ...extra }]))).toMatchObject({
      status: 'refused',
    })
  })

  it('validates a merged level’s values too', () => {
    const merge = { id: 'old', name: 'OLD', at: '2026-11-05T00:00:00.000Z' }
    const valid = { ...merge, heightMm: 1, added: { values: ['heightMm'] } }
    expect(projectLevelsErrors([{ ...base, mergedFrom: [valid] }])).toEqual([])
    for (const bad of [
      { ...merge, heightMm: -1 },
      { ...merge, role: 'floor' },
      { ...merge, role: 'reference', deductAboveMm: 1 },
      { ...merge, added: { values: ['name'] } },
    ])
      expect(projectLevelsErrors([{ ...base, mergedFrom: [bad] }])).not.toEqual([])
  })
})
