import { describe, expect, it } from 'vitest'
import {
  addLibraryPatternToDesign,
  applyLibraryUpdate,
  existingLibraryCopy,
  libraryPatternErrors,
  libraryUpdates,
  patternRevision,
  saveToLibraryEntry,
  type LibraryPattern,
} from './pattern-library'
import {
  FILL_PATTERN_ID_PREFIX,
  LINE_PATTERN_ID_PREFIX,
  fillPatternErrors,
  linePatternErrors,
  type FillPatternDefinition,
  type LinePatternDefinition,
} from './patterns'

const fill = (over: Partial<FillPatternDefinition> = {}): FillPatternDefinition => ({
  id: 'fill-pattern-1',
  name: 'Brick',
  target: 'model',
  families: [{ angleRad: 0, originMm: { x: 0, y: 0 }, offsetMm: 75, shiftMm: 0, dashesMm: [] }],
  ...over,
})
const line = (over: Partial<LinePatternDefinition> = {}): LinePatternDefinition => ({
  id: 'line-pattern-1',
  name: 'Dash',
  segments: [
    { kind: 'dash', lengthMm: 3 },
    { kind: 'gap', lengthMm: 1.5 },
  ],
  ...over,
})

describe('patternRevision', () => {
  it('ignores ids, Revit source, origin and key order', () => {
    const a = fill()
    const reordered = {
      families: a.families,
      target: a.target,
      name: a.name,
      id: 'fill-pattern-9',
      revitElementId: 42,
      origin: { libraryId: 'library-pattern-x', revision: 'r0' },
    } as FillPatternDefinition
    expect(patternRevision(reordered)).toBe(patternRevision(a))
  })

  it('changes with the name and the geometry, and differs between kinds', () => {
    const base = patternRevision(fill())
    expect(patternRevision(fill({ name: 'Brick 2' }))).not.toBe(base)
    const moved = fill()
    moved.families[0].offsetMm = 76
    expect(patternRevision(moved)).not.toBe(base)
    expect(patternRevision(fill({ solid: true, families: [] }))).not.toBe(base)
    expect(patternRevision(line({ name: 'Brick' }))).not.toBe(base)
  })
})

describe('addLibraryPatternToDesign', () => {
  const entry = saveToLibraryEntry(fill(), 'Masonry', { now: 1, id: 'library-pattern-brick' })

  it('copies the geometry under a free id and name, with the origin', () => {
    const records = {
      fillPatterns: { 'fill-pattern-1': fill(), 'fill-pattern-2': fill({ name: 'brick 2' }) },
      linePatterns: { 'fill-pattern-3': line() },
    }
    const insert = addLibraryPatternToDesign(records, entry)
    if (insert.collection !== 'fillPatterns' || entry.kind !== 'fill')
      throw new Error('expected a fill pattern')
    const { record } = insert
    expect(record.id.startsWith(`${FILL_PATTERN_ID_PREFIX}-`)).toBe(true)
    expect(Object.values(records).some((c) => Object.hasOwn(c, record.id))).toBe(false)
    expect(record.name).toBe('Brick 3')
    expect(record.origin).toEqual({ libraryId: entry.id, revision: entry.revision })
    expect(record.families).toEqual(fill().families)
    expect(record.families).not.toBe(entry.definition.families)
    const { origin: _origin, ...saved } = record
    expect(fillPatternErrors(saved)).toEqual([])
  })

  it('makes line records in an empty design with the library name', () => {
    const lineEntry = saveToLibraryEntry(line(), '', { now: 1, id: 'library-pattern-dash' })
    const { collection, record } = addLibraryPatternToDesign({}, lineEntry)
    expect(collection).toBe('linePatterns')
    expect(record.id.startsWith(`${LINE_PATTERN_ID_PREFIX}-`)).toBe(true)
    expect(record.name).toBe('Dash')
    const { origin: _origin, ...saved } = record
    expect(linePatternErrors(saved)).toEqual([])
  })

  it('finds an existing copy at the same revision only', () => {
    const { record } = addLibraryPatternToDesign({}, entry)
    const records = { fillPatterns: { [record.id]: record } }
    expect(existingLibraryCopy(records, entry)).toBe(record.id)
    const edited = saveToLibraryEntry(fill({ name: 'Brick wide' }), 'Masonry', {
      now: 2,
      id: entry.id,
    })
    expect(existingLibraryCopy(records, edited)).toBeUndefined()
  })
})

describe('libraryUpdates', () => {
  const v1 = saveToLibraryEntry(fill(), '', { now: 1, id: 'library-pattern-brick' })
  const copy = addLibraryPatternToDesign({}, v1).record
  const records = {
    fillPatterns: { [copy.id]: copy, 'fill-pattern-own': fill({ id: 'fill-pattern-own' }) },
  }

  it('lists copies whose library entry has a new revision', () => {
    const changed = fill()
    changed.families[0].angleRad = Math.PI / 4
    const v2 = saveToLibraryEntry(changed, '', { now: 2, id: v1.id })
    expect(libraryUpdates(records, [v2])).toEqual([
      {
        collection: 'fillPatterns',
        recordId: copy.id,
        libraryId: v1.id,
        fromRevision: v1.revision,
        pattern: v2,
      },
    ])
  })

  it('lists nothing when unchanged, removed from the library or of the other kind', () => {
    expect(libraryUpdates(records, [v1])).toEqual([])
    expect(libraryUpdates(records, [])).toEqual([])
    const otherKind = saveToLibraryEntry(line(), '', { now: 2, id: v1.id })
    expect(libraryUpdates(records, [otherKind])).toEqual([])
  })

  it('an applied update keeps the id and name and takes the geometry and revision', () => {
    const v2 = saveToLibraryEntry(fill({ name: 'Other', solid: true, families: [] }), '', {
      now: 2,
      id: v1.id,
    })
    const updated = applyLibraryUpdate({ ...copy, name: 'Mine' }, v2)
    expect(updated).toMatchObject({ id: copy.id, name: 'Mine', solid: true, families: [] })
    expect(updated.origin.revision).toBe(v2.revision)
    expect(libraryUpdates({ fillPatterns: { [copy.id]: updated } }, [v2])).toEqual([])
  })
})

describe('saveToLibraryEntry and libraryPatternErrors', () => {
  it('saves a copy back over its source entry and makes a valid entry', () => {
    const copy = { ...fill(), origin: { libraryId: 'library-pattern-src', revision: 'r1' } }
    const entry = saveToLibraryEntry(copy, ' Tiles ', { now: 5 })
    expect(entry).toMatchObject({ id: 'library-pattern-src', kind: 'fill', group: 'Tiles' })
    expect(entry.definition).not.toHaveProperty('id')
    expect(libraryPatternErrors(entry)).toEqual([])
  })

  it('refuses a tampered revision or invalid geometry', () => {
    const entry = saveToLibraryEntry(line(), '', { now: 5 })
    expect(libraryPatternErrors({ ...entry, revision: 'r0' })).not.toEqual([])
    const bad = {
      ...entry,
      definition: { ...entry.definition, segments: [] },
    } as unknown as LibraryPattern
    expect(libraryPatternErrors(bad)).not.toEqual([])
    expect(libraryPatternErrors({ ...entry, extra: 1 })).not.toEqual([])
  })
})
