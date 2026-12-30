import { describe, expect, it } from 'vitest'
import {
  copyName,
  createGuideDocument,
  duplicateGuideDocument,
  type GuideDocument,
  guideDocumentErrors,
  newProjectGuideState,
  type PlacedGuide,
  setDefaultGuide,
  sortedGuides,
  takeoffGuideStateErrors,
} from '.'

const now = new Date('2026-10-27T12:00:00.000Z')
const guide = (
  name: string,
  discipline: string,
  options: { default?: boolean; modifiedAt?: string } = {},
): GuideDocument => ({
  ...createGuideDocument({ name, discipline, now }),
  ...(options.default && { default: true as const }),
  ...(options.modifiedAt && { modifiedAt: options.modifiedAt }),
})
const placed = (g: GuideDocument, orgId: string | null = null): PlacedGuide => ({ guide: g, orgId })

describe('a new project’s guides (PG8)', () => {
  it('start from the default guide of each discipline, in settings order', () => {
    const highRise = guide('Concrete – high-rise', 'concrete', { default: true })
    const tiltUp = guide('Concrete – tilt-up', 'concrete')
    const rebar = guide('Rebar', 'rebar', { default: true })
    const state = newProjectGuideState([placed(rebar), placed(tiltUp), placed(highRise)], null, now)
    expect(state.used).toEqual([
      { guideId: highRise.documentId, discipline: 'concrete', addedAt: now.toISOString() },
      { guideId: rebar.documentId, discipline: 'rebar', addedAt: now.toISOString() },
    ])
    expect(takeoffGuideStateErrors(state, 'State', { project: true })).toEqual([])
  })

  it('is an empty, resolved list without defaults (PG12: no starter, no other guide)', () => {
    const state = newProjectGuideState([placed(guide('Concrete', 'concrete'))], null, now)
    expect(state).toEqual({ used: [] })
    expect(newProjectGuideState([], null, now)).toEqual({ used: [] })
  })

  it('takes only the named workspace’s defaults', () => {
    const local = guide('Mine', 'concrete', { default: true })
    const team = guide('Team', 'concrete', { default: true })
    const other = guide('Other team', 'rebar', { default: true })
    const all = [placed(local), placed(team, 'org-1'), placed(other, 'org-2')]
    expect(newProjectGuideState(all, 'org-1', now).used?.map((u) => u.guideId)).toEqual([
      team.documentId,
    ])
    // On this device: this device's default first, then any other workspace's for the rest.
    expect(newProjectGuideState(all, null, now).used?.map((u) => u.guideId)).toEqual([
      local.documentId,
      other.documentId,
    ])
  })

  it('takes the newest of two defaults of one discipline in other workspaces', () => {
    const older = guide('Older', 'concrete', { default: true, modifiedAt: '2026-10-01T00:00:00Z' })
    const newer = guide('Newer', 'concrete', { default: true, modifiedAt: '2026-10-20T00:00:00Z' })
    const used = newProjectGuideState([placed(older, 'a'), placed(newer, 'b')], null, now).used
    expect(used?.map((u) => u.guideId)).toEqual([newer.documentId])
  })
})

describe('the Takeoff guides page (PG7)', () => {
  it('sorts by discipline, then name', () => {
    const rows = [guide('B', 'rebar'), guide('Z', 'concrete'), guide('A', 'concrete')].map((g) => ({
      guide: g,
    }))
    expect(sortedGuides(rows).map((r) => r.guide.name)).toEqual(['A', 'Z', 'B'])
  })

  it('switches the default of a discipline, clearing the other guide (one save each)', () => {
    const a = guide('A', 'concrete', { default: true })
    const b = guide('B', 'concrete')
    const rebar = guide('R', 'rebar', { default: true })
    const changed = setDefaultGuide([a, b, rebar], b, true, now)
    expect(changed.map((g) => [g.name, !!g.default])).toEqual([
      ['A', false],
      ['B', true],
    ])
    // Off: none of the discipline is the default.
    expect(setDefaultGuide([a, b], a, false, now).map((g) => [g.name, !!g.default])).toEqual([
      ['A', false],
    ])
  })

  it('names copies and duplicates a guide as a new guide, never the default', () => {
    expect(copyName('Concrete', ['Concrete'])).toBe('Concrete copy')
    expect(copyName('Concrete', ['Concrete copy', 'Concrete copy 2'])).toBe('Concrete copy 3')
    const source: GuideDocument = {
      ...guide('Concrete', 'concrete', { default: true }),
      starter: { id: 'concrete-starter', version: 3 },
      version: 8,
      overrides: [{ id: 'CON-1', off: true }],
    }
    const copy = duplicateGuideDocument(source, 'Concrete copy', now)
    expect(copy.documentId).not.toBe(source.documentId)
    expect(copy).toMatchObject({
      name: 'Concrete copy',
      discipline: 'concrete',
      version: 1,
      parentRevisionId: null,
      starter: { id: 'concrete-starter', version: 3 },
      overrides: [{ id: 'CON-1', off: true }],
    })
    expect(copy.default).toBeUndefined()
    expect(guideDocumentErrors(copy)).toEqual([])
  })
})
