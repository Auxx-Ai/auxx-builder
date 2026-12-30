/** Test fixtures for the markup commands (not shipped: imported by tests only). */
import type { PdfField, PdfFieldValues } from '../model/field'
import { plainNoteGeometry } from '../model/note'
import { createPdfDocument } from '../model/factory'
import {
  plainTextFrame,
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  defaultLineEnds,
  defaultMarkupStyle,
  defaultMarkupSubject,
  type PdfMarkup,
  type PdfMarkupGeometryMap,
  type PdfMarkupKind,
  type PdfZoneMarkup,
} from '../model/markup'
import { PdfHistory } from './history'

export const T0 = '2026-10-11T08:00:00.000Z'
export const T1 = '2026-10-11T09:00:00.000Z'

let counter = 0
export const testId = (): string => `id-${++counter}`

/**
 * A one-page A4 document (210 × 297 mm) with a second page, as a history, holding `markups`, and
 * `fields` when given.
 */
export function markupHistory(
  markups: PdfMarkup[] = [],
  options: { fields?: PdfField[] } = {},
): PdfHistory {
  const document = createPdfDocument({
    assetId: 'b'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [
      { sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 },
      { sourceIndex: 1, widthMm: 100, heightMm: 100, rotation: 0 },
    ],
    documentId: 'doc-1',
  })
  document.pages[0].id = 'page-1'
  document.pages[1].id = 'page-2'
  document.records.markups = markups
  if (options.fields) document.records.fields = options.fields
  return new PdfHistory(document)
}

export function testMarkup<K extends PdfMarkupKind>(
  kind: K,
  geometry: PdfMarkupGeometryMap[K],
  id = testId(),
  pageId = 'page-1',
): PdfMarkup {
  return {
    id,
    pageId,
    kind,
    geometry,
    subject: defaultMarkupSubject(kind),
    author: 'Ann',
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: DEFAULT_MARKUP_LAYER_ID,
    comments: [],
    createdAt: T0,
    modifiedAt: T0,
    locked: false,
    style: defaultMarkupStyle(kind),
  } as PdfMarkup
}

export const testLine = (id?: string) =>
  testMarkup(
    'line',
    { start: { x: 10, y: 10 }, end: { x: 50, y: 10 }, lineEnds: defaultLineEnds('line') },
    id,
  )
export const testRectangle = (id?: string) =>
  testMarkup(
    'rectangle',
    {
      box: { center: { x: 100, y: 100 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    },
    id,
  )
export const testTextBox = (id?: string) =>
  testMarkup(
    'text-box',
    {
      box: { center: { x: 60, y: 200 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
      ...plainTextFrame('Hi'),
      leaders: [],
    },
    id,
  )
export const testNote = (id?: string) =>
  testMarkup('note', plainNoteGeometry({ x: 20, y: 280 }, 'Check'), id)

/**
 * A zone markup of set `setId`: `outline` as its one loop, or `loops`. On the default layer, so a
 * fixture document needs no Zones layer.
 */
export function testZone(input: {
  id?: string
  /** Its one set and value; `categories` gives several (schema 74) in their place. */
  setId: string
  pageId?: string
  name: string
  categories?: Record<string, string>
  /**
   * takeoff-fields.md F12: the zone's field values by field id; absent: `categories`, or `setId`
   * read as a choice field's id with `name` its value.
   */
  zoneFields?: PdfFieldValues
  outline?: { x: number; y: number; bulge?: number }[]
  loops?: { x: number; y: number; bulge?: number }[][]
  /** Its own color (schema 73, D3); absent: none, its value's swatch. */
  color?: string
}): PdfZoneMarkup {
  const color = input.color ?? null
  return {
    ...testMarkup(
      'zone',
      { loops: input.loops ?? [input.outline ?? []] },
      input.id ?? testId(),
      input.pageId ?? 'page-1',
    ),
    subject: input.categories ? Object.values(input.categories).join(' · ') : input.name,
    style: { ...defaultMarkupStyle('zone'), strokeColor: color, fillColor: color },
    zoneFields: input.zoneFields ?? input.categories ?? { [input.setId]: input.name },
  } as PdfZoneMarkup
}
