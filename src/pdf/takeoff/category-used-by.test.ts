/**
 * Categories limited to families: for an object in another family a set does not exist. It takes no
 * value by hand, zone, view or default, it is not (No value) and its quantities stay whole. Made-up
 * numbers.
 */
import { describe, expect, it } from 'vitest'
import { reconcilePdfDocument } from '../commands/reconcile'
import { fieldNotUsedMessage, setFieldValueMutation } from '../commands/fields'
import { editFieldMutation } from '../commands/field-list'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { pdfDocumentErrors } from '../model/validation'
import { fileSheetQuery } from '../store/file-query'
import {
  categorySetAppliesToCondition,
  categorySetAppliesToMarkup,
  categorySetsForMarkups,
  markupCategoryValues,
} from './categories'
import { categoryValueReader } from './category-hide-isolate'
import { fieldReachesMarkup } from './field-list'
import { objectFieldNames } from './category-panel'
import { categoryUseInDocument } from './category-panel-scan'
import { countPointZoneNames, zoneCellSplit, zoneSplit } from './zone-split'

let n = 0
const id = () => `u-${++n}`

const family = (folderId: string, name: string, parentId: string | null = null) =>
  ({
    id: folderId,
    name,
    parentId,
    order: 0,
    family: { hiddenQuantities: [2] },
  }) as PdfTakeoffFolder

const tab = (folderId: string, name: string) =>
  ({ id: folderId, name, parentId: null, order: 0 }) as PdfTakeoffFolder

const SQUARE = [
  { x: 0, y: 0 },
  { x: 1000, y: 0 },
  { x: 1000, y: 1000 },
  { x: 0, y: 1000 },
]

/** Built on as a choice field: Used by on the field. */
const BUILT_ON: PdfField = {
  id: 'built',
  name: 'Built on',
  kind: 'choice',
  order: 0,
  splitRows: true,
  usedBy: ['walls'],
  choices: [
    { id: 'v-deck', name: 'Deck' },
    { id: 'v-mat', name: 'Mat' },
  ],
}
const PRODUCTION: PdfField = {
  id: 'prod',
  name: 'Production',
  kind: 'choice',
  order: 1,
  splitRows: true,
  choices: [{ id: 'v-podium', name: 'Podium' }],
}

/** Walls › CIP, Decks and a plain folder, a condition in each and one in none, each with an object. */
function takeoff(fields: readonly PdfField[] = [BUILT_ON, PRODUCTION]) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.takeoffFolders.push(
    family('walls', 'Walls'),
    family('cip', 'CIP', 'walls'),
    family('decks', 'Decks'),
    tab('plain', 'Plain'),
  )
  document.records.fields = structuredClone([...fields])
  const objects: Record<string, PdfMeasurementMarkup> = {}
  for (const [key, folderId] of [
    ['wall', 'cip'],
    ['deck', 'decks'],
    ['plain', 'plain'],
    ['loose', undefined],
  ] as const) {
    const type = {
      ...defaultMeasurementType('measure-count'),
      id: `type-${key}`,
      name: key,
      ...(folderId ? { folderId } : {}),
    }
    document.records.measurementTypes.push(type)
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: type.id,
        geometry: { points: [{ x: 500, y: 500 }] },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMeasurementMarkup
    objects[key] = markup
    document.records.markups.push(markup as PdfMarkup)
  }
  return { document, ...objects } as {
    document: PdfDocument
    wall: PdfMeasurementMarkup
    deck: PdfMeasurementMarkup
    plain: PdfMeasurementMarkup
    loose: PdfMeasurementMarkup
  }
}

const zoneOver = (document: PdfDocument, name = 'Deck') =>
  document.records.markups.push(testZone({ setId: 'built', name, outline: SQUARE }))

const names = (document: PdfDocument, markup: PdfMarkup, setId = 'built') =>
  markupCategoryValues(document, markup, setId).map((value) => value.name)

describe('whom a field applies to (TK28, U1)', () => {
  it('reaches a family on the list and every folder under it', () => {
    const { document, wall, deck } = takeoff()
    const field = document.records.fields![0]
    expect(categorySetAppliesToMarkup(document, field, wall)).toBe(true)
    expect(categorySetAppliesToMarkup(document, field, deck)).toBe(false)
    expect(categorySetAppliesToCondition(document, field, 'type-wall')).toBe(true)
    expect(categorySetAppliesToCondition(document, field, 'type-deck')).toBe(false)
  })

  it('applies with no family, no condition, or a plain folder (WB49)', () => {
    const { document, plain, loose } = takeoff()
    const field = document.records.fields![0]
    expect(categorySetAppliesToMarkup(document, field, plain)).toBe(true)
    expect(categorySetAppliesToMarkup(document, field, loose)).toBe(true)
    expect(categorySetAppliesToCondition(document, field, null)).toBe(true)
    expect(categorySetAppliesToCondition(document, field, undefined)).toBe(true)
  })

  it('applies to every family with an empty or absent list', () => {
    const { document, deck } = takeoff()
    expect(categorySetAppliesToMarkup(document, { usedBy: [] }, deck)).toBe(true)
    expect(categorySetAppliesToMarkup(document, {}, deck)).toBe(true)
  })

  it('lists the object fields that apply to every markup given', () => {
    const { document, wall, deck } = takeoff()
    const ids = (markups: PdfMarkup[]) =>
      categorySetsForMarkups(document, markups).map((field) => field.id)
    expect(ids([wall])).toEqual(['built', 'prod'])
    expect(ids([deck])).toEqual(['prod'])
    expect(ids([wall, deck])).toEqual(['prod'])
  })
})

describe('values of a field that does not apply (TK28, U5)', () => {
  it('gives no value by hand, by zone or by default, and keeps what it holds', () => {
    const { document, wall, deck } = takeoff()
    zoneOver(document)
    deck.fields = { built: 'Mat' }
    document.records.measurementTypes.find((type) => type.id === 'type-deck')!.fieldDefaults = {
      built: { kind: 'constant', value: 'Mat' },
    }
    expect(names(document, wall)).toEqual(['Deck'])
    expect(names(document, deck)).toEqual([])
    expect(deck.fields).toEqual({ built: 'Mat' })
  })

  it('keeps the object whole, one part with no value', () => {
    const { document, deck } = takeoff()
    zoneOver(document)
    const parts = zoneSplit(document, deck, 'built')!.parts
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ name: null, zoneId: null, origin: null, notUsed: true })
    expect(parts[0].share).toBeCloseTo(1)
    expect(countPointZoneNames(document, deck as never, 'built')).toEqual([null])
  })

  it('splits by two fields with the one that applies still clipping', () => {
    const { document, deck } = takeoff()
    zoneOver(document)
    document.records.markups.push(testZone({ setId: 'prod', name: 'Podium', outline: SQUARE }))
    const cells = zoneCellSplit(document, deck, ['built', 'prod'])!.parts
    expect(cells).toHaveLength(1)
    expect(cells[0].zones[0]).toMatchObject({ name: null, notUsed: true })
    expect(cells[0].zones[1]).toMatchObject({ name: 'Podium' })
    expect(cells[0].share).toBeCloseTo(1)
  })

  it('is not (No value), in the panel, its counts or hide and isolate', () => {
    const { document, wall, deck } = takeoff()
    expect(objectFieldNames(document, wall, 'built')).toEqual([null])
    expect(objectFieldNames(document, deck, 'built')).toEqual([])
    const none = categoryUseInDocument(document, 'built').find((use) => use.name === null)
    expect(none?.objects.map((object) => object.id)).toContain(wall.id)
    expect(none?.objects.map((object) => object.id)).not.toContain(deck.id)
    const read = categoryValueReader(document)
    expect(read(wall, 'built')).toEqual([null])
    expect(read(deck, 'built')).toEqual([])
  })

  it('leaves the Summary’s lines of the field out, and the condition’s total whole', () => {
    // takeoff-fields.md U1: the Summary breaks down by the field Built on, used by Walls.
    const { document, wall, deck } = takeoff()
    zoneOver(document)
    const query = fileSheetQuery(document)
    const objects = query.objects({})
    const lines = query.split({ kind: 'field', fieldId: 'built' }, objects)
    const held = lines.flatMap((line) => line.objects.map((object) => object.markup.id))
    expect(held).toContain(wall.id)
    expect(held).not.toContain(deck.id)
    expect(query.totals('type-deck', {})?.objectCount).toBe(1)
  })

  it('counts a held value again when the object moves back', () => {
    const { document, deck } = takeoff()
    deck.fields = { built: 'Mat' }
    expect(names(document, deck)).toEqual([])
    document.records.measurementTypes.find((type) => type.id === 'type-deck')!.folderId = 'walls'
    expect(names(document, deck)).toEqual(['Mat'])
  })
})

describe('Used by, as edited', () => {
  const run = (document: PdfDocument, mutation: ReturnType<typeof editFieldMutation>) => {
    const candidate = structuredClone(document)
    mutation(candidate, document)
    reconcilePdfDocument(document, candidate)
    return candidate
  }

  it('refuses a value by hand on an object it does not apply to, and allows clearing', () => {
    const { document, deck } = takeoff()
    const onDeck = { kind: 'markups', ids: [deck.id] } as const
    expect(() => run(document, setFieldValueMutation(onDeck, 'built', 'Mat'))).toThrow(
      fieldNotUsedMessage('Built on'),
    )
    deck.fields = { built: 'Mat' }
    const cleared = run(document, setFieldValueMutation(onDeck, 'built', null))
    const after = cleared.records.markups.find((markup) => markup.id === deck.id)
    expect((after as PdfMeasurementMarkup).fields).toBeUndefined()
  })

  it('sets the list, clears it on nothing, and refuses a folder that is gone', () => {
    const { document } = takeoff()
    const field = (next: PdfDocument) => next.records.fields![0]
    expect(field(run(document, editFieldMutation('built', { usedBy: ['decks'] }))).usedBy).toEqual([
      'decks',
    ])
    expect(field(run(document, editFieldMutation('built', { usedBy: [] }))).usedBy).toBeUndefined()
    expect(
      field(run(document, editFieldMutation('built', { usedBy: undefined }))).usedBy,
    ).toBeUndefined()
    expect(() => run(document, editFieldMutation('built', { usedBy: ['nope'] }))).toThrow(
      /no longer/,
    )
  })

  it('drops a deleted family, keeping a field’s last one so it does not reach every family', () => {
    // takeoff-fields.md U1: Used by lives on the field.
    const { document, deck } = takeoff([{ ...BUILT_ON, usedBy: ['walls', 'decks'] }])
    const candidate = structuredClone(document)
    candidate.records.takeoffFolders = candidate.records.takeoffFolders.filter(
      (folder) => folder.id !== 'decks',
    )
    candidate.records.measurementTypes.find((type) => type.id === 'type-deck')!.folderId = 'cip'
    reconcilePdfDocument(document, candidate)
    expect(candidate.records.fields![0].usedBy).toEqual(['walls'])

    const last = structuredClone(candidate)
    last.records.fields![0].usedBy = ['decks-2']
    last.records.takeoffFolders.push(family('decks-2', 'Decks 2'))
    const gone = structuredClone(last)
    gone.records.takeoffFolders = gone.records.takeoffFolders.filter(
      (folder) => folder.id !== 'decks-2',
    )
    reconcilePdfDocument(last, gone)
    expect(gone.records.fields![0].usedBy).toEqual(['decks-2'])
    const kept = gone.records.markups.find((markup) => markup.id === deck.id)!
    expect(fieldReachesMarkup(gone, kept, 'built')).toBe(false)
  })

  it('keeps ids of folders a member PDF does not show, and saves as a valid document', () => {
    const { document } = takeoff()
    document.records.fields![0].usedBy = ['walls', 'not-shown-here']
    expect(pdfDocumentErrors(document)).toEqual([])
    const candidate = structuredClone(document)
    candidate.records.fields![0].name = 'Host'
    reconcilePdfDocument(document, candidate)
    expect(candidate.records.fields![0].usedBy).toEqual(['walls', 'not-shown-here'])
  })

  it('refuses a list that is not one of ids', () => {
    const { document } = takeoff()
    const bad = (usedBy: unknown) => {
      const copy = structuredClone(document)
      ;(copy.records.fields![0] as { usedBy?: unknown }).usedBy = usedBy
      return pdfDocumentErrors(copy).join()
    }
    expect(bad('walls')).toMatch(/Used by/)
    expect(bad(['walls', 'walls'])).toMatch(/Used by/)
    expect(bad([1])).toMatch(/Used by/)
    expect(bad([])).toBe('')
  })
})
