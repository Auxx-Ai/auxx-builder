/**
 * The field list as pickers read it: Used by on the field and on each choice, the drawing kind,
 * objects against edges, and the zone's picker. Made-up fields and families.
 */
import { describe, expect, it } from 'vitest'
import {
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { markupHistory, T0 } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import {
  edgeLengthFieldId,
  MEASURE_FIELD_IDS,
  type PdfField,
  type PdfFieldContext,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder, PdfTakeoffKind } from '../model/takeoff'
import {
  choiceReachesMarkup,
  choicesInContext,
  fieldContextOf,
  fieldIsAreaOnly,
  fieldOf,
  fieldReachesMarkup,
  fieldsInContext,
  fieldsInList,
  fieldsNamingFamily,
  measureKeysOfKinds,
  usedByReachesFolder,
} from './field-list'

let n = 0
const nextId = () => `f-${++n}`

const family = (id: string, name: string, parentId: string | null = null): PdfTakeoffFolder =>
  ({ id, name, parentId, order: 0, family: { hiddenQuantities: [2] } }) as PdfTakeoffFolder
const plainFolder = (id: string, name: string): PdfTakeoffFolder =>
  ({ id, name, parentId: null, order: 0 }) as PdfTakeoffFolder

const PHASE: PdfField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 0,
  splitRows: true,
  choices: [
    { id: 'c-podium', name: 'Podium' },
    { id: 'c-tower', name: 'Tower', usedBy: ['walls'] },
  ],
}
const HEIGHT: PdfField = {
  id: 'height',
  name: 'Height',
  kind: 'length',
  order: 1,
  usedBy: ['walls'],
}
const DEPTH: PdfField = { id: 'depth', name: 'Depth', kind: 'length', order: 2, usedBy: ['decks'] }
const EDGE: PdfField = {
  id: 'edge',
  name: 'Edge',
  kind: 'choice',
  order: 3,
  several: 'tags',
  appliesTo: 'edges',
  choices: [{ id: 'c-slab', name: 'Slab edge' }],
}
const BAND: PdfField = {
  id: 'band',
  name: 'Thickness',
  kind: 'length',
  order: 4,
  drawingReads: true,
}
const VOLUME: PdfField = {
  id: 'volume',
  name: 'Volume',
  kind: 'number',
  order: 5,
  quantity: 'volume',
  default: { kind: 'formula', text: '[Area] * [Depth]' },
}
const BOTH: PdfField = { id: 'finish', name: 'Finish', kind: 'choice', order: 6, appliesTo: 'both' }

/** Walls › CIP, Decks and a plain folder; a condition of `kind` in each and one in none. */
function takeoff(kind: PdfTakeoffKind = 'measure-count') {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.takeoffFolders.push(
    family('walls', 'Walls'),
    family('cip', 'CIP', 'walls'),
    family('decks', 'Decks'),
    plainFolder('plain', 'Plain'),
  )
  document.records.fields = structuredClone([BOTH, VOLUME, BAND, EDGE, DEPTH, HEIGHT, PHASE])
  const objects: Record<string, PdfMarkup> = {}
  for (const [key, folderId] of [
    ['wall', 'cip'],
    ['deck', 'decks'],
    ['plain', 'plain'],
    ['loose', undefined],
  ] as const) {
    const type = {
      ...defaultMeasurementType(kind),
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
      nextId,
    ) as PdfMarkup
    objects[key] = markup
    document.records.markups.push(markup)
  }
  return { document, ...objects } as {
    document: PdfDocument
    wall: PdfMarkup
    deck: PdfMarkup
    plain: PdfMarkup
    loose: PdfMarkup
  }
}

const ids = (document: PdfDocument, context: Partial<PdfFieldContext>) =>
  fieldsInContext(document, { familyIds: [], kinds: [], target: 'objects', ...context }).map(
    (field) => field.id,
  )

describe('fieldsInContext: Used by (U1)', () => {
  it('lists every object field in list order with no family, no built-ins', () => {
    const { document } = takeoff()
    // TP1: Placement and Offset always exist, after the list until something sets them.
    expect(ids(document, {})).toEqual([
      'phase',
      'height',
      'depth',
      'band',
      'volume',
      'finish',
      PLACEMENT_FIELD_ID,
      OFFSET_FIELD_ID,
    ])
  })

  it('reaches a family on the list and every family under it', () => {
    const { document } = takeoff()
    expect(ids(document, { familyIds: ['cip'] })).toContain('height')
    expect(ids(document, { familyIds: ['cip'] })).not.toContain('depth')
    expect(ids(document, { familyIds: ['decks'] })).toContain('depth')
    expect(ids(document, { familyIds: ['decks'] })).not.toContain('height')
  })

  it('lists for several families only what reaches every one', () => {
    const { document } = takeoff()
    const both = ids(document, { familyIds: ['cip', 'decks'] })
    expect(both).not.toContain('height')
    expect(both).not.toContain('depth')
    expect(both).toContain('phase')
  })

  it('reaches a folder that gives nothing, as Unsorted (WB49)', () => {
    const { document } = takeoff()
    expect(ids(document, { familyIds: ['plain'] })).toEqual(
      expect.arrayContaining(['height', 'depth']),
    )
    expect(usedByReachesFolder(['walls'], document.records.takeoffFolders, undefined)).toBe(true)
  })

  it('counts a family that gives nothing yet as a family', () => {
    const folders = [
      family('walls', 'Walls'),
      { id: 'empty', name: 'Empty', parentId: null, order: 1, family: {} } as PdfTakeoffFolder,
      plainFolder('plain', 'Plain'),
    ]
    expect(usedByReachesFolder(['walls'], folders, 'empty')).toBe(false)
    expect(usedByReachesFolder(['empty'], folders, 'empty')).toBe(true)
    expect(usedByReachesFolder(['walls'], folders, 'plain')).toBe(true)
  })

  it('treats an empty list as every family', () => {
    const { document } = takeoff()
    document.records.fields!.find((field) => field.id === 'height')!.usedBy = []
    expect(ids(document, { familyIds: ['decks'] })).toContain('height')
  })

  it('is only what always exists with no fields yet', () => {
    const { document } = takeoff()
    document.records.fields = []
    expect(ids(document, {})).toEqual([PLACEMENT_FIELD_ID, OFFSET_FIELD_ID])
  })

  it('lists Repeat first with the measures, never on edges', () => {
    const { document } = takeoff()
    expect(ids(document, { measures: true })[0]).toBe(REPEAT_FIELD_ID)
    expect(ids(document, { target: 'zone', measures: true })[0]).toBe(REPEAT_FIELD_ID)
    expect(ids(document, { target: 'edges', measures: true })).not.toContain(REPEAT_FIELD_ID)
  })
})

describe('fieldsInContext: objects against edges', () => {
  it('lists edge fields on edges only, Repeat not among them', () => {
    const { document } = takeoff()
    expect(ids(document, { target: 'edges' })).toEqual(['edge', 'finish'])
    expect(ids(document, { target: 'objects' })).not.toContain('edge')
  })
})

describe('fieldsInContext: the drawing kind (U3)', () => {
  it('hides an area-only field on counts and Linears', () => {
    const { document } = takeoff()
    expect(fieldIsAreaOnly(VOLUME)).toBe(true)
    expect(ids(document, { kinds: ['measure-count'] })).not.toContain('volume')
    expect(ids(document, { kinds: ['measure-polylength'] })).not.toContain('volume')
    expect(ids(document, { kinds: ['measure-area'] })).toContain('volume')
    expect(ids(document, { kinds: ['measure-area', 'measure-count'] })).not.toContain('volume')
  })

  it('offers a field the drawing reads to the kinds whose conditions read it (F8)', () => {
    const { document } = takeoff()
    // Not read by any condition yet: every kind.
    expect(ids(document, { kinds: ['measure-count'] })).toContain('band')
    document.records.measurementTypes[0].drawFrom = { band: 'band' }
    expect(ids(document, { kinds: ['measure-polylength'] })).toContain('band')
    expect(ids(document, { kinds: ['measure-count'] })).not.toContain('band')
  })

  it('lists the measures of the kinds only when asked (F3)', () => {
    const { document } = takeoff()
    expect(ids(document, { kinds: ['measure-count'] })).not.toContain(MEASURE_FIELD_IDS.count)
    const count = ids(document, { kinds: ['measure-count'], measures: true })
    expect(count).toContain(MEASURE_FIELD_IDS.count)
    expect(count).not.toContain(MEASURE_FIELD_IDS.area)
    const line = ids(document, { kinds: ['measure-polylength'], measures: true })
    expect(line).toContain(MEASURE_FIELD_IDS.length)
    expect(line).not.toContain(MEASURE_FIELD_IDS.area)
    expect(measureKeysOfKinds(['measure-area'])).toContain('objectArea')
  })

  it('lists edge lengths by tag with the measures where the kinds have edges (F10)', () => {
    const { document } = takeoff()
    const slab = edgeLengthFieldId('edge', 'c-slab')
    expect(ids(document, { kinds: ['measure-area'], measures: true })).toContain(slab)
    expect(ids(document, { kinds: ['measure-count'], measures: true })).not.toContain(slab)
    expect(fieldOf(document, slab)?.name).toBe('Slab edge length')
  })
})

describe('fieldsInContext: a zone (F8, F12)', () => {
  it('lists every object field but those the drawing reads, whatever the families', () => {
    const { document } = takeoff()
    expect(
      ids(document, { target: 'zone', familyIds: ['decks'], kinds: ['measure-count'] }),
      // TP1: a zone may set Offset, and never Placement.
    ).toEqual(['phase', 'height', 'depth', 'volume', 'finish', OFFSET_FIELD_ID])
  })

  it('never lists measures', () => {
    const { document } = takeoff()
    expect(ids(document, { target: 'zone', measures: true })).not.toContain(MEASURE_FIELD_IDS.area)
  })
})

describe('choicesInContext (U2)', () => {
  const names = (document: PdfDocument, context: Partial<PdfFieldContext>) =>
    choicesInContext(document, document.records.fields!.find((f) => f.id === 'phase')!, {
      familyIds: [],
      kinds: [],
      target: 'objects',
      ...context,
    }).map((choice) => choice.name)

  it('offers a choice of its own Used by only to its families', () => {
    const { document } = takeoff()
    expect(names(document, { familyIds: ['cip'] })).toEqual(['Podium', 'Tower'])
    expect(names(document, { familyIds: ['decks'] })).toEqual(['Podium'])
    expect(names(document, {})).toEqual(['Podium', 'Tower'])
  })

  it('offers every choice in a zone', () => {
    const { document } = takeoff()
    expect(names(document, { target: 'zone', familyIds: ['decks'] })).toEqual(['Podium', 'Tower'])
  })
})

describe('fieldContextOf', () => {
  it('reads the families and kinds of the selection; a loose markup narrows nothing', () => {
    const { document, wall, deck, loose } = takeoff()
    expect(fieldContextOf(document, [wall, deck, loose], 'objects')).toEqual({
      familyIds: ['cip', 'decks'],
      kinds: ['measure-count'],
      target: 'objects',
    })
  })

  it('narrows nothing for a zone', () => {
    const { document, wall } = takeoff()
    expect(fieldContextOf(document, [wall], 'zone')).toEqual({
      familyIds: [],
      kinds: [],
      target: 'zone',
    })
  })
})

describe('fieldReachesMarkup (U5)', () => {
  it('says whether a held value counts', () => {
    const { document, wall, deck, loose } = takeoff()
    expect(fieldReachesMarkup(document, wall, 'height')).toBe(true)
    expect(fieldReachesMarkup(document, deck, 'height')).toBe(false)
    expect(fieldReachesMarkup(document, loose, 'height')).toBe(true)
  })

  it('never says no for a built-in or a field that is gone', () => {
    const { document, deck } = takeoff()
    expect(fieldReachesMarkup(document, deck, REPEAT_FIELD_ID)).toBe(true)
    expect(fieldReachesMarkup(document, deck, MEASURE_FIELD_IDS.area)).toBe(true)
    expect(fieldReachesMarkup(document, deck, 'gone')).toBe(true)
  })

  it('reads a choice’s own Used by', () => {
    const { document, wall, deck } = takeoff()
    const tower = PHASE.choices![1]
    expect(choiceReachesMarkup(document, wall, tower)).toBe(true)
    expect(choiceReachesMarkup(document, deck, tower)).toBe(false)
  })
})

describe('fieldOf and the family side (U1)', () => {
  it('finds project fields and built-ins', () => {
    const { document } = takeoff()
    expect(fieldOf(document, 'height')?.name).toBe('Height')
    expect(fieldOf(document, REPEAT_FIELD_ID)?.name).toBe('Repeat')
    expect(fieldOf(document, MEASURE_FIELD_IDS.objectArea)?.name).toBe('Object Area')
    expect(fieldOf(document, 'gone')).toBeUndefined()
    expect(fieldOf(document, edgeLengthFieldId('edge', 'gone'))).toBeUndefined()
  })

  it('lists the fields naming a family or one above it', () => {
    const { document } = takeoff()
    expect(fieldsNamingFamily(document, 'cip').map((field) => field.id)).toEqual(['height'])
    expect(fieldsNamingFamily(document, 'decks').map((field) => field.id)).toEqual(['depth'])
  })
})

describe('a Linear’s edges list what a segment can hold (pdf-linear-segment-values.md)', () => {
  const WASTE: PdfField = {
    id: FIXED_INPUT_IDS.wastePercent,
    name: 'Waste',
    kind: 'number',
    order: 7,
  }
  const BOOK_WASTE: PdfField = {
    id: 'book-waste',
    name: 'Book waste',
    kind: 'number',
    order: 8,
    templateLink: { bookId: 'book', templateId: FIXED_INPUT_IDS.wastePercent },
  }
  const LOCKED: PdfField = { id: 'read', name: 'Read', kind: 'number', order: 9, readOnly: true }
  const OBJECT_TAGS: PdfField = {
    id: 'object-tags',
    name: 'Object tags',
    kind: 'choice',
    order: 10,
    several: 'tags',
    choices: [],
  }
  const listed = (kinds: string[], measures = false) => {
    const { document } = takeoff()
    document.records.fields!.push(WASTE, BOOK_WASTE, LOCKED, OBJECT_TAGS)
    return fieldsInContext(document, { familyIds: [], kinds, target: 'edges', measures }).map(
      (field) => field.id,
    )
  }

  it('adds object fields, not Thickness, Waste, read-only fields or tags kept off edges', () => {
    const ids = listed(['measure-polylength'])
    expect(ids).toEqual(expect.arrayContaining(['phase', 'height', 'depth', 'finish', 'edge']))
    for (const id of ['band', WASTE.id, BOOK_WASTE.id, LOCKED.id, OBJECT_TAGS.id, 'volume'])
      expect(ids).not.toContain(id)
  })

  it('leaves Area and Perimeter edges, and a mix with them, as they were', () => {
    for (const kinds of [['measure-perimeter'], ['measure-polylength', 'measure-area']])
      expect(listed(kinds)).toEqual(['edge', 'finish'])
    // VF16: Side slope is a value on an area's edge, before anything sets it.
    expect(listed(['measure-area'])).toEqual(['edge', 'finish', SIDE_SLOPE_FIELD_ID])
  })

  it('offers Repeat and keeps the measures with `measures`', () => {
    const ids = listed(['measure-polylength'], true)
    expect(ids[0]).toBe(REPEAT_FIELD_ID)
    expect(ids).toContain(MEASURE_FIELD_IDS.length)
    expect(listed(['measure-area'], true)).not.toContain(REPEAT_FIELD_ID)
  })
})

describe('fieldsInList (the Fields dialog sidebar)', () => {
  const folders = [family('walls', 'Walls'), family('decks', 'Decks'), plainFolder('misc', 'Misc')]
  const calculated: PdfField = {
    id: 'volume',
    name: 'Volume',
    kind: 'number',
    order: 3,
    default: { kind: 'formula', text: '[Area] * [Depth]' },
  }
  const fromBook: PdfField = {
    id: 'mix',
    name: 'Mix',
    kind: 'choice',
    order: 4,
    templateLink: { bookId: 'book', templateId: 'mix' },
  } as PdfField
  const all = [PHASE, HEIGHT, DEPTH, calculated, fromBook]
  const ids = (found: readonly PdfField[]) => found.map((field) => field.id)

  it('lists everything in order with no search and no filter', () => {
    expect(ids(fieldsInList(all, folders, '  ', 'all'))).toEqual(ids(all))
  })

  it("finds a field by its name or a choice's name, in any case", () => {
    expect(ids(fieldsInList(all, folders, 'HEI', 'all'))).toEqual(['height'])
    expect(ids(fieldsInList(all, folders, ' tower ', 'all'))).toEqual(['phase'])
    expect(fieldsInList(all, folders, 'nothing', 'all')).toEqual([])
  })

  it('keeps what a family gets: the fields naming it and those of every family', () => {
    expect(ids(fieldsInList(all, folders, '', 'family:walls'))).toEqual([
      'phase',
      'height',
      'volume',
      'mix',
    ])
    expect(ids(fieldsInList(all, folders, '', 'family:decks'))).toEqual([
      'phase',
      'depth',
      'volume',
      'mix',
    ])
  })

  it("filters by setup: calculated, from the cost book, the project's own", () => {
    expect(ids(fieldsInList(all, folders, '', 'calculated'))).toEqual(['volume'])
    expect(ids(fieldsInList(all, folders, '', 'book'))).toEqual(['mix'])
    expect(ids(fieldsInList(all, folders, '', 'own'))).toEqual([
      'phase',
      'height',
      'depth',
      'volume',
    ])
  })

  it('takes the search and the filter together', () => {
    expect(ids(fieldsInList(all, folders, 'dep', 'family:walls'))).toEqual([])
    expect(ids(fieldsInList(all, folders, 'dep', 'family:decks'))).toEqual(['depth'])
  })
})
