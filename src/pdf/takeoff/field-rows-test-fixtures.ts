/**
 * Hand-built data for the Rows tests ("The Concrete template's setup" and the test cases): what a
 * template would ship, as data only. Nothing in the system knows these words; that they run here
 * with no system change is what OP2 asks.
 */
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldRow, PdfFieldValues } from '../model/field'
import { REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType } from '../model/measurement-type'
import { testZone } from '../commands/test-fixtures'

/** Feet and inches in mm; one square and cubic foot in mm² and mm³. */
export const FT = 304.8
export const IN = 25.4
export const SF = FT * FT
export const CF = FT * FT * FT

/** `Opening sizes`, all ordinary data (the plan's table). */
export const OPENING_SIZES: PdfField = {
  id: 'opening-sizes',
  name: 'Opening sizes',
  kind: 'rows',
  order: 10,
  variables: [
    {
      id: 'type',
      name: 'Type',
      kind: 'choice',
      showInRow: true,
      choices: [
        { id: 'door', name: 'Door', brings: { 'w-sides': 1, 'h-sides': 2 } },
        { id: 'window', name: 'Window', brings: { 'w-sides': 2, 'h-sides': 2 } },
        {
          id: 'd1',
          name: 'D1',
          brings: { w: 3 * FT, h: 7 * FT, 'w-sides': 1, 'h-sides': 2 },
        },
      ],
    },
    {
      id: 'shape',
      name: 'Shape',
      kind: 'choice',
      showInRow: true,
      default: { kind: 'constant', value: 'Rect' },
      choices: [
        { id: 'rect', name: 'Rect' },
        { id: 'round', name: 'Round' },
      ],
    },
    { id: 'w', name: 'W', kind: 'length', showInRow: true },
    { id: 'h', name: 'H', kind: 'length', showInRow: true },
    { id: 'w-sides', name: 'W sides', kind: 'number', default: { kind: 'constant', value: 2 } },
    { id: 'h-sides', name: 'H sides', kind: 'number', default: { kind: 'constant', value: 2 } },
    {
      id: 'area',
      name: 'Area',
      kind: 'number',
      quantity: 'area',
      readOnly: true,
      total: true,
      showInRow: true,
      default: {
        kind: 'formula',
        text: 'if([Shape] = "Round", pi * [W] * [W] / 4, [W] * [H])',
      },
    },
    {
      id: 'buck',
      name: 'Buck',
      kind: 'number',
      quantity: 'length',
      readOnly: true,
      total: true,
      default: {
        kind: 'formula',
        text: 'if([Shape] = "Round", pi * [W], [W sides] * [W] + [H sides] * [H])',
      },
    },
    {
      id: 'volume',
      name: 'Volume',
      kind: 'number',
      quantity: 'volume',
      readOnly: true,
      total: true,
      default: { kind: 'formula', text: '[Area] * [Thickness]' },
    },
    // Total off: reads only inside a row (test case 18).
    { id: 'note', name: 'Note', kind: 'number' },
  ],
}

const row = (id: string, values: PdfFieldValues): PdfFieldRow => ({ id, values })

/** The plan's three rows: 3 Door 3' × 7', 2 Window 4' × 4', 1 Round 2'. */
export const THREE_ROWS: readonly PdfFieldRow[] = [
  row('r-door', { [REPEAT_FIELD_ID]: 3, type: 'Door', w: 3 * FT, h: 7 * FT }),
  row('r-window', { [REPEAT_FIELD_ID]: 2, type: 'Window', w: 4 * FT, h: 4 * FT }),
  row('r-round', { shape: 'Round', w: 2 * FT }),
]

/** The object's fields the plan's formulas read beside the rows. */
export const OBJECT_FIELDS: readonly PdfField[] = [
  { id: 'thickness', name: 'Thickness', kind: 'length', order: 0 },
  { id: 'height', name: 'Height', kind: 'length', order: 1 },
  // A constant 0, not blank: a blank in the object's own formula blanks it (a note for `OP-4`).
  {
    id: 'openings',
    name: 'Openings',
    kind: 'number',
    quantity: 'area',
    order: 2,
    default: { kind: 'constant', value: 0 },
  },
  {
    id: 'volume-field',
    name: 'Volume',
    kind: 'number',
    quantity: 'volume',
    order: 3,
    default: {
      kind: 'formula',
      text: '[Length] * [Thickness] * [Height] - [Openings] * [Thickness] - [Opening sizes · Volume]',
    },
  },
  {
    id: 'row-area',
    name: 'Row opening area',
    kind: 'number',
    quantity: 'area',
    order: 4,
    readOnly: true,
    default: { kind: 'formula', text: '[Opening sizes · Area]' },
  },
  {
    id: 'row-buck',
    name: 'Row buck length',
    kind: 'number',
    quantity: 'length',
    order: 5,
    readOnly: true,
    default: { kind: 'formula', text: '[Opening sizes · Buck]' },
  },
]

let next = 0
const newId = () => `f${++next}`

/** 1:100: 1 paper mm is 100 real mm. */
export const RATIO = 100

/** A wide page at 1:100, `fields` listed, a family "Walls" with a Band (Linear), Mat, Pier, Curb. */
export function rowsDocument(fields: readonly PdfField[]): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'd'.repeat(64),
    fileName: 'Rows.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 2000, heightMm: 2000, rotation: 0 }],
  })
  doc.records.calibrations.push(
    createCalibration(
      {
        pageId: doc.pages[0].id,
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      newId,
    ),
  )
  doc.records.fields = structuredClone([...fields])
  doc.records.takeoffFolders.push({
    id: 'walls',
    name: 'Walls',
    parentId: null,
    order: 0,
    // A family holds at least one value (`conditionFamilyErrors`); this one moves no quantity.
    family: { scheduleKinds: ['deck'] },
  })
  doc.records.measurementTypes.push(
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'band',
      name: 'Band',
      folderId: 'walls',
    },
    { ...defaultMeasurementType('measure-area'), id: 'mat', name: 'Mat', folderId: 'walls' },
    { ...defaultMeasurementType('measure-count'), id: 'pier', name: 'Pier', folderId: 'walls' },
    { ...defaultMeasurementType('measure-perimeter'), id: 'curb', name: 'Curb', folderId: 'walls' },
  )
  return doc
}

/** A takeoff object of condition `typeId`, holding `fields` by hand. */
export function takeoffObject<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  typeId: string,
  geometry: PdfMeasurementGeometryMap[K],
  fields?: PdfFieldValues,
): PdfMarkup {
  const made = createMeasurementMarkup(
    doc,
    { kind, typeId, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-11-05T00:00:00Z' },
    newId,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

/** A straight Linear along y from x = 0, `feet` long in real feet. */
export const straightLine = (feet: number, y = 50) => ({
  points: [
    { x: 0, y },
    { x: (feet * FT) / RATIO, y },
  ],
})

/** A rectangle in real feet, as a loop on the page. */
export const rectangleLoop = (widthFeet: number, depthFeet: number) => {
  const w = (widthFeet * FT) / RATIO
  const d = (depthFeet * FT) / RATIO
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: d },
    { x: 0, y: d },
  ]
}

/** A zone over a rectangle of the page, giving `zoneFields`. */
export function zoneOver(
  doc: PdfDocument,
  id: string,
  outline: { x: number; y: number }[],
  zoneFields: PdfFieldValues,
): PdfZoneMarkup {
  const made = {
    ...testZone({ id, setId: 'none', pageId: doc.pages[0].id, name: id, categories: {}, outline }),
    zoneFields,
  }
  doc.records.markups.push(made)
  return made
}

/** Zones cutting a line along y = 50 at `feet` from its start: A to the left, B to the right. */
export function zonesCutAt(doc: PdfDocument, feet: number): void {
  const at = (feet * FT) / RATIO
  const box = (from: number, to: number) => [
    { x: from, y: 0 },
    { x: to, y: 0 },
    { x: to, y: 1000 },
    { x: from, y: 1000 },
  ]
  zoneOver(doc, 'zone-a', box(-10, at), { phase: 'A' })
  zoneOver(doc, 'zone-b', box(at, 1900), { phase: 'B' })
}

/** The choice field those zones set. */
export const PHASE: PdfField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 20,
  choices: [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ],
}
