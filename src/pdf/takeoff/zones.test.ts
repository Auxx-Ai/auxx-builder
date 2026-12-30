/**
 * Zone queries on fields: the label, the choices offered to a zone, the next value Draw zone
 * offers, colors. `zoneValueSets` lists the fields `fieldsInContext` gives the zone target (stream
 * H).
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldValues } from '../model/field'
import { defaultMarkupStyle, type PdfMarkup, type PdfZoneMarkup } from '../model/markup'
import { ZONE_COLORS } from '../model/zone'
import { markupHistory } from '../commands/test-fixtures'
import {
  addZoneChoice,
  fieldChoiceRows,
  firstZoneValue,
  nextZoneValue,
  renameCopiedZones,
  zoneDrawColor,
  zoneFieldsLabel,
  zoneNameTaken,
  zoneValueSets,
} from './zones'

const OUTLINE = [
  { x: 0, y: 0 },
  { x: 50, y: 0 },
  { x: 50, y: 50 },
]

const LEVELS: PdfField = {
  id: 's',
  name: 'Levels',
  kind: 'choice',
  order: 1,
  choices: ['Level 1', 'Level 2', 'Level 3'].map((name) => ({ id: name, name, color: '#112233' })),
}
const PHASE: PdfField = {
  id: 'p',
  name: 'Phase',
  kind: 'choice',
  order: 0,
  choices: [{ id: 'podium', name: 'Podium' }],
}

function zone(id: string, zoneFields: PdfFieldValues, pageId = 'page-1', subject = ''): PdfMarkup {
  return {
    id,
    pageId,
    kind: 'zone',
    geometry: { loops: [OUTLINE] },
    subject,
    author: 'Ann',
    statusId: 'none',
    layerId: 'zones',
    comments: [],
    createdAt: '',
    modifiedAt: '',
    locked: false,
    style: { ...defaultMarkupStyle('zone'), strokeColor: null, fillColor: null },
    zoneFields,
  } as unknown as PdfMarkup
}

/** Fields Levels and Phase, and zones of the Levels names given on `page-1`. */
function documentWith(...names: string[]): PdfDocument {
  const doc = structuredClone(markupHistory().document)
  doc.records.fields = [structuredClone(LEVELS), structuredClone(PHASE)]
  doc.records.markups = names.map((name, at) => zone(`z${at}`, { s: name }))
  return doc
}

describe('zoneFieldsLabel', () => {
  it('joins the choices in field order, and falls back to the typed name', () => {
    const doc = documentWith()
    const both = zone('a', { s: 'Level 2', p: ' Podium ', h: 6000 }) as PdfZoneMarkup
    expect(zoneFieldsLabel(doc, both)).toBe('Podium · Level 2')
    const numbers = zone('b', { h: 6000 }, 'page-1', 'High bay') as PdfZoneMarkup
    expect(zoneFieldsLabel(doc, numbers)).toBe('High bay')
  })
})

describe('firstZoneValue and nextZoneValue', () => {
  it('starts on the first choice not on the page', () => {
    expect(firstZoneValue(documentWith(), 's', 'page-1')).toBe('Level 1')
    expect(firstZoneValue(documentWith('Level 1'), 's', 'page-1')).toBe('Level 2')
    expect(firstZoneValue(documentWith('Level 1'), 's', 'page-2')).toBe('Level 1')
    expect(firstZoneValue(documentWith('Level 1', 'Level 2', 'Level 3'), 's', 'page-1')).toBe(
      'Zone 1',
    )
  })

  it('goes to the next choice free on the page, going round, else numbers on', () => {
    const before = documentWith('Level 2')
    expect(
      nextZoneValue(before, documentWith('Level 2', 'Level 1'), 's', 'page-1', 'Level 1'),
    ).toBe('Level 3')
    expect(nextZoneValue(documentWith(), documentWith('Bay 1'), 's', 'page-1', 'Bay 1')).toBe(
      'Bay 2',
    )
  })
})

describe('zoneValueSets', () => {
  it('lists each choice field with its choices, marking those taken on the page', () => {
    const doc = documentWith('Level 2')
    const sets = zoneValueSets(doc, ['page-1'])
    expect(sets.map((set) => set.id)).toEqual(['p', 's'])
    const taken = sets.flatMap((set) =>
      set.options.filter((option) => option.taken).map((option) => `${set.id}:${option.value}`),
    )
    expect(taken).toEqual(['s:Level 2'])
    expect(zoneValueSets(doc, ['page-1'], ['z0'])[1].options.some((o) => o.taken)).toBe(false)
  })
})

describe('swatches and colors', () => {
  it('gives a choice without a color the palette in turn, and a zone its first choice’s', () => {
    expect(fieldChoiceRows(PHASE)[0].color).toBe(ZONE_COLORS[0])
    const doc = documentWith()
    expect(zoneDrawColor(doc, zone('a', { s: 'Level 1' }) as PdfZoneMarkup)).toBe('#112233')
    expect(zoneDrawColor(doc, zone('b', { h: 1 }) as PdfZoneMarkup)).toBe(ZONE_COLORS[0])
  })

  it('adds a choice once, as the field writes it', () => {
    const doc = documentWith()
    expect(addZoneChoice(doc, 's', 'level 1')).toBe('Level 1')
    expect(addZoneChoice(doc, 's', ' Roof ', '#000000')).toBe('Roof')
    expect(doc.records.fields?.[0].choices?.at(-1)).toEqual({
      id: 's-choice-4',
      name: 'Roof',
      color: '#000000',
    })
  })
})

describe('renameCopiedZones', () => {
  it('moves a copy taken on its page to the next name, made a choice', () => {
    const doc = documentWith('Level 3')
    doc.records.markups.push(zone('copy', { s: 'Level 3' }, 'page-1', 'Level 3'))
    renameCopiedZones(doc, ['copy'])
    const copy = doc.records.markups.find((markup) => markup.id === 'copy') as PdfZoneMarkup
    expect(copy.zoneFields).toEqual({ s: 'Level 4' })
    expect(copy.subject).toBe('Level 4')
    expect(zoneNameTaken(doc, 's', 'page-1', 'level 4', 'copy')).toBe(false)
    expect(doc.records.fields?.[0].choices?.map((c) => c.name)).toContain('Level 4')
  })
})
