/**
 * Zone commands: zones set fields, any project field a zone can hold, at least one; the rules among
 * zones (per field) refuse every command that breaks them. Runs through the document's validation,
 * so it needs stream B's zone shape (`zoneFields`) in `markup-validation.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { REPEAT_FIELD_ID } from '../model/field'
import type { PdfZoneMarkup } from '../model/markup'
import {
  isZoneMarkup,
  ZONES_LAYER_ID,
  ZONES_OVERLAP_MESSAGE,
  zoneDrawingReadsMessage,
  zoneOwnColor,
} from '../model/zone'
import { zoneDrawColor, zoneFieldsLabel } from '../takeoff/zones'
import { runPdfCommand, type PdfHistory } from './history'
import { markupHistory, testId } from './test-fixtures'
import {
  addZoneMutation,
  adoptPastedZoneFields,
  removeZoneFieldValues,
  renameZoneChoiceValues,
  renameZoneMutation,
  setZoneColorMutation,
  setZoneFieldMutation,
  setZoneFieldsMutation,
  setZoneTintMutation,
  ZONE_NAME_BLANK_MESSAGE,
  ZONE_NEEDS_FIELD_MESSAGE,
  ZONE_TINT_MESSAGE,
  ZONE_WHICH_FIELD_MESSAGE,
  zoneNameTakenMessage,
} from './zones'

const at = { newId: testId, now: '2026-11-03T08:00:00.000Z' }
const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

const FIELDS: PdfField[] = [
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 0,
    choices: [
      { id: 'p1', name: 'Podium', color: '#e8590c' },
      { id: 'p2', name: 'Tower' },
    ],
  },
  { id: 'pour', name: 'Pour', kind: 'choice', order: 1, choices: [{ id: 'u3', name: 'Pour 3' }] },
  { id: 'clear', name: 'Clear height', kind: 'length', order: 2 },
  { id: 'thick', name: 'Thickness', kind: 'length', order: 3, drawingReads: true },
]

function withFields(): PdfHistory {
  const history = markupHistory()
  const committed = runPdfCommand(history, (candidate) => {
    candidate.records.fields = structuredClone(FIELDS)
  })
  expect(committed.status).toBe('committed')
  return history
}

const zones = (history: PdfHistory) => history.document.records.markups.filter(isZoneMarkup)
const zoneById = (history: PdfHistory, id: string) =>
  zones(history).find((zone) => zone.id === id) as PdfZoneMarkup
const fieldOf = (document: PdfDocument, id: string) =>
  document.records.fields?.find((field) => field.id === id)

function addZone(
  history: PdfHistory,
  zoneFields: Record<string, string | number>,
  x: number,
  extra: { name?: string; color?: string; pageId?: string } = {},
): string {
  let id = ''
  const result = runPdfCommand(
    history,
    addZoneMutation(
      { zoneFields, pageId: extra.pageId ?? 'page-1', loops: [square(x, 0, 40)], ...extra },
      { ...at, author: 'Ann', onAdded: (added) => (id = added) },
    ),
  )
  expect(result.status === 'committed' ? null : result).toBeNull()
  return id
}

const refusal = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  return result.status === 'committed'
    ? null
    : result.status === 'rejected'
      ? result.errors[0]
      : result.status
}

describe('adding a zone (F12)', () => {
  it('adds a zone of choices and numbers on the Zones layer, labelled by its choices', () => {
    const history = withFields()
    const id = addZone(history, { clear: 6000, pour: 'Pour 3', phase: 'Podium' }, 0)
    const zone = zoneById(history, id)
    expect(zone.layerId).toBe(ZONES_LAYER_ID)
    expect(Object.keys(zone.zoneFields!)).toEqual(['phase', 'pour', 'clear'])
    expect(zone.subject).toBe('Podium · Pour 3')
    expect(zoneFieldsLabel(history.document, zone)).toBe('Podium · Pour 3')
    expect('categories' in zone).toBe(false)
  })

  it('names a zone of numbers only by its typed name, and refuses one without', () => {
    const history = withFields()
    const id = addZone(history, { clear: 6000 }, 0, { name: 'High bay' })
    expect(zoneFieldsLabel(history.document, zoneById(history, id))).toBe('High bay')
    expect(
      refusal(
        history,
        addZoneMutation({
          zoneFields: { clear: 3000 },
          pageId: 'page-1',
          loops: [square(100, 0, 20)],
        }),
      ),
    ).toBe(ZONE_NAME_BLANK_MESSAGE)
  })

  it('refuses no field, a field the drawing reads and a choice taken on the page', () => {
    const history = withFields()
    addZone(history, { phase: 'Podium' }, 0)
    const add = (zoneFields: Record<string, string | number>) =>
      refusal(
        history,
        addZoneMutation({ zoneFields, pageId: 'page-1', loops: [square(100, 0, 20)] }),
      )
    expect(add({})).toBe(ZONE_NEEDS_FIELD_MESSAGE)
    expect(add({ thick: 200, phase: 'Tower' })).toBe(zoneDrawingReadsMessage('Thickness'))
    expect(add({ phase: 'podium' })).toBe(zoneNameTakenMessage('podium'))
  })

  it('makes a new name a choice of the field with a swatch (F16: no Used by)', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Basement' }, 0, { color: '#123456' })
    const basement = fieldOf(history.document, 'phase')?.choices?.find((c) => c.name === 'Basement')
    expect(basement).toMatchObject({ name: 'Basement', color: '#123456' })
    expect(basement?.usedBy).toBeUndefined()
    // The chosen color became the choice's swatch, so the zone has none of its own (D3).
    expect(zoneOwnColor(zoneById(history, id))).toBeNull()
    expect(zoneDrawColor(history.document, zoneById(history, id))).toBe('#123456')
  })

  it('keeps a chosen color as the zone’s own over a choice that has a swatch', () => {
    const history = withFields()
    const own = addZone(history, { phase: 'Podium' }, 0, { color: '#123456' })
    const swatch = addZone(history, { phase: 'Tower' }, 50)
    expect(zoneOwnColor(zoneById(history, own))).toBe('#123456')
    expect(zoneDrawColor(history.document, zoneById(history, swatch))).not.toBe('#123456')
  })

  it('refuses an overlap among zones of one field, not across fields', () => {
    const history = withFields()
    addZone(history, { phase: 'Podium' }, 0)
    expect(
      refusal(
        history,
        addZoneMutation({
          zoneFields: { phase: 'Tower' },
          pageId: 'page-1',
          loops: [square(20, 0, 40)],
        }),
      ),
    ).toBe(ZONES_OVERLAP_MESSAGE)
    addZone(history, { pour: 'Pour 3' }, 10)
  })
})

describe('setZoneFieldMutation (F12)', () => {
  it('sets and clears a field, never the last', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Podium' }, 0)
    expect(refusal(history, setZoneFieldMutation([id], 'clear', 6000, at))).toBeNull()
    expect(refusal(history, setZoneFieldMutation([id], REPEAT_FIELD_ID, 9, at))).toBeNull()
    expect(zoneById(history, id).zoneFields).toEqual({
      phase: 'Podium',
      clear: 6000,
      [REPEAT_FIELD_ID]: 9,
    })
    expect(refusal(history, setZoneFieldMutation([id], 'phase', null, at))).toBeNull()
    expect(refusal(history, setZoneFieldMutation([id], 'clear', null, at))).toBeNull()
    expect(refusal(history, setZoneFieldMutation([id], REPEAT_FIELD_ID, null, at))).toBe(
      ZONE_NEEDS_FIELD_MESSAGE,
    )
  })

  it('writes a choice as the field writes it and refuses one taken on the page', () => {
    const history = withFields()
    const a = addZone(history, { phase: 'Podium' }, 0)
    const b = addZone(history, { pour: 'Pour 3' }, 100)
    expect(refusal(history, setZoneFieldMutation([b], 'phase', 'tower', at))).toBeNull()
    expect(zoneById(history, b).zoneFields?.phase).toBe('Tower')
    expect(refusal(history, setZoneFieldMutation([a], 'phase', 'TOWER', at))).toBe(
      zoneNameTakenMessage('Tower'),
    )
  })

  it('refuses fields a zone cannot set and values of the wrong kind', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Podium' }, 0)
    expect(refusal(history, setZoneFieldMutation([id], 'thick', 200, at))).toBe(
      zoneDrawingReadsMessage('Thickness'),
    )
    expect(refusal(history, setZoneFieldMutation([id], 'clear', 'tall', at))).not.toBeNull()
    expect(refusal(history, setZoneFieldMutation([id], 'gone', 1, at))).not.toBeNull()
  })

  it('sets several fields as one undo step', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Podium' }, 0)
    expect(
      refusal(history, setZoneFieldsMutation([id], { clear: 3000, pour: 'Pour 3' }, at)),
    ).toBeNull()
    expect(zoneById(history, id).subject).toBe('Podium · Pour 3')
    history.undo()
    expect(zoneById(history, id).zoneFields).toEqual({ phase: 'Podium' })
  })
})

describe('renaming, color and tint', () => {
  it('renames a zone’s one choice, a zone of no choice’s name, and asks which of several', () => {
    const history = withFields()
    const one = addZone(history, { phase: 'Podium' }, 0)
    const numbers = addZone(history, { clear: 6000 }, 50, { name: 'High bay' })
    const two = addZone(history, { phase: 'Tower', pour: 'Pour 3' }, 100)
    expect(refusal(history, renameZoneMutation(one, 'Basement', at))).toBeNull()
    expect(zoneById(history, one).zoneFields?.phase).toBe('Basement')
    expect(refusal(history, renameZoneMutation(numbers, 'Office', at))).toBeNull()
    expect(zoneById(history, numbers).subject).toBe('Office')
    expect(refusal(history, renameZoneMutation(two, 'Pour 4', at))).toBe(ZONE_WHICH_FIELD_MESSAGE)
    expect(refusal(history, renameZoneMutation(two, 'Pour 4', at, 'pour'))).toBeNull()
    expect(zoneById(history, two).subject).toBe('Tower · Pour 4')
  })

  it('sets and resets a zone’s own color, and its tint', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Podium' }, 0)
    expect(refusal(history, setZoneColorMutation([id], '#ABCDEF', at))).toBeNull()
    expect(zoneOwnColor(zoneById(history, id))).toBe('#abcdef')
    expect(refusal(history, setZoneColorMutation([id], null, at))).toBeNull()
    expect(zoneDrawColor(history.document, zoneById(history, id))).toBe('#e8590c')
    expect(refusal(history, setZoneTintMutation([id], 2, at))).toBe(ZONE_TINT_MESSAGE)
    expect(refusal(history, setZoneTintMutation([id], 0.5, at))).toBeNull()
  })
})

describe('kept right by the field list', () => {
  it('takes a field off zones, deleting those it was the last of', () => {
    const history = withFields()
    const both = addZone(history, { phase: 'Podium', pour: 'Pour 3' }, 0)
    const only = addZone(history, { pour: 'Pour 3' }, 0, { pageId: 'page-2' })
    let gone: string[] = []
    runPdfCommand(history, (candidate) => {
      gone = removeZoneFieldValues(candidate, 'pour')
    })
    expect(gone).toEqual([only])
    expect(zoneById(history, both).zoneFields).toEqual({ phase: 'Podium' })
  })

  it('renames a choice on its zones, their labels following', () => {
    const history = withFields()
    const id = addZone(history, { phase: 'Podium' }, 0)
    runPdfCommand(history, (candidate) => {
      const choice = fieldOf(candidate, 'phase')!.choices!.find((c) => c.name === 'Podium')!
      choice.name = 'Base'
      renameZoneChoiceValues(candidate, 'phase', 'podium', 'Base')
    })
    expect(zoneById(history, id)).toMatchObject({ zoneFields: { phase: 'Base' }, subject: 'Base' })
  })

  it('adopts pasted zones’ fields by id, by name, or as a copy', () => {
    const history = withFields()
    const copied: PdfField[] = [
      { ...FIELDS[0], id: 'other-phase' },
      { id: 'level', name: 'Level', kind: 'choice', order: 0, choices: [{ id: 'l', name: 'L3' }] },
    ]
    const id = addZone(history, { phase: 'Podium' }, 0)
    runPdfCommand(history, (candidate) => {
      const zone = candidate.records.markups.find((markup) => markup.id === id) as PdfZoneMarkup
      zone.zoneFields = { 'other-phase': 'Tower', level: 'L3' }
      adoptPastedZoneFields(candidate, new Set([id]), copied, testId)
    })
    expect(zoneById(history, id).zoneFields).toEqual({ phase: 'Tower', level: 'L3' })
    expect(fieldOf(history.document, 'level')?.choices?.map((c) => c.name)).toEqual(['L3'])
  })
})
