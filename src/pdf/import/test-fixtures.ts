/**
 * Synthetic raw annotations for the import tests (modeled on the keys real Bluebeam files write; no
 * owner data). Geometry is in page mm, as the reader gives it.
 */
import type {
  PdfRawAnnotation,
  PdfRawAnnotationFile,
  PdfRawAnnotationPage,
  PdfRawMeasure,
  PdfRawNumberFormat,
} from '../../integrations/pdf/annotations'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'

/** An 11 × 17 in page (the formwork template's size). */
export const PAGE_VIEW: [number, number, number, number] = [0, 0, 1224, 792]
export const MM = 25.4 / 72
export const PAGE_WIDTH_MM = 1224 * MM
export const PAGE_HEIGHT_MM = 792 * MM
export const AT = '2026-10-12T10:00:00.000Z'

let refCounter = 100

/** A raw annotation with every field empty but those given; `keys` from the fields set. */
export function rawAnnotation(fields: Partial<PdfRawAnnotation> = {}): PdfRawAnnotation {
  const index = fields.index ?? 0
  const base: PdfRawAnnotation = {
    index,
    ref: `${refCounter++} 0 R`,
    subtype: 'Square',
    intent: null,
    nm: `nm-${refCounter}`,
    subject: null,
    author: 'Ann',
    contents: null,
    richText: null,
    defaultStyle: null,
    defaultAppearance: null,
    quadding: null,
    createdAt: AT,
    modifiedAt: AT,
    flags: 4,
    strokeColor: '#ff0000',
    interiorColor: null,
    opacity: 1,
    fillOpacity: null,
    blendMode: null,
    border: { widthMm: MM, style: 'S', dashMm: null },
    borderEffect: null,
    lineEnds: null,
    rect: { minX: 10, minY: 10, maxX: 30, maxY: 20 },
    rectDifferencesMm: null,
    line: null,
    vertices: null,
    inkList: null,
    quadPoints: null,
    calloutLine: null,
    leaderMm: null,
    rotationDeg: null,
    groupRotationDeg: null,
    inReplyTo: null,
    inReplyToRef: null,
    replyType: null,
    state: null,
    stateModel: null,
    popup: null,
    parent: null,
    optionalContent: null,
    appearance: {
      normal: `${refCounter + 5000} 0 R`,
      states: null,
      state: null,
      bbox: [0, 0, 10, 10],
      matrix: null,
    },
    measure: null,
    link: null,
    bluebeam: {
      measurementTypes: null,
      label: null,
      depth: null,
      depthUnit: null,
      patternName: null,
      lineStyleName: null,
      columnData: null,
      keys: {},
    },
    keys: [],
    serialized: {},
    ...fields,
  }
  if (!fields.keys) {
    const keys = ['Type', 'Subtype', 'Rect', 'NM', 'T', 'C', 'AP', 'P']
    if (base.subject) keys.push('Subj')
    if (base.contents) keys.push('Contents')
    if (base.intent) keys.push('IT')
    if (base.measure) keys.push('Measure')
    base.keys = [...keys, ...Object.keys(fields.serialized ?? {}).filter((k) => !keys.includes(k))]
  }
  return base
}

const format = (fields: Partial<PdfRawNumberFormat>): PdfRawNumberFormat => ({
  unit: null,
  factor: null,
  display: null,
  precision: null,
  fractionDisplay: null,
  thousands: null,
  decimal: null,
  prefix: null,
  suffix: null,
  labelPosition: null,
  ...fields,
})

/**
 * A Bluebeam-style rectilinear measure at `realMmPerPaperMm` (feet and inches to 1/8″, sq ft, cu
 * ft), as Revu writes `/D`.
 */
export function imperialMeasure(realMmPerPaperMm: number, ratioText = ''): PdfRawMeasure {
  return {
    subtype: 'RL',
    ratioText,
    realMmPerPaperMm,
    formats: {
      X: [
        format({
          unit: 'ft',
          factor: (realMmPerPaperMm * MM) / 304.8,
          display: 'D',
          precision: 100,
        }),
      ],
      D: [
        format({ unit: 'ft', factor: 1, display: 'D', precision: 1 }),
        format({ unit: 'in', factor: 12, display: 'F', precision: 8, suffix: '-' }),
      ],
      A: [format({ unit: 'sq ft', factor: 1, display: 'D', precision: 100 })],
      V: [format({ unit: 'cu ft', factor: 1, display: 'D', precision: 10 })],
    },
    origin: null,
    cyx: null,
    extra: {},
    ref: null,
  }
}

/** A metric measure (mm, m²). */
export function metricMeasure(realMmPerPaperMm: number): PdfRawMeasure {
  return {
    subtype: 'RL',
    ratioText: `1:${realMmPerPaperMm}`,
    realMmPerPaperMm,
    formats: {
      X: [format({ unit: 'mm', factor: realMmPerPaperMm * MM, display: 'D', precision: 1 })],
      A: [format({ unit: 'sq m', factor: 1, display: 'D', precision: 100 })],
    },
    origin: null,
    cyx: null,
    extra: {},
    ref: null,
  }
}

/** A page with these annotations (indexes set in order). */
export function rawPage(
  annotations: PdfRawAnnotation[],
  fields: Partial<PdfRawAnnotationPage> = {},
): PdfRawAnnotationPage {
  annotations.forEach((a, index) => {
    a.index = index
  })
  return {
    pageIndex: 0,
    frame: { view: PAGE_VIEW, userUnit: 1 },
    widthMm: PAGE_WIDTH_MM,
    heightMm: PAGE_HEIGHT_MM,
    rotation: 0,
    annotations,
    groups: [],
    viewports: [],
    skipped: [],
    unreadable: false,
    ...fields,
  }
}

export function rawFile(
  pages: PdfRawAnnotationPage[],
  fields: Partial<PdfRawAnnotationFile> = {},
): PdfRawAnnotationFile {
  return {
    pageCount: pages.length,
    pages,
    columns: [],
    sequences: null,
    annotationCount: pages.reduce((n, p) => n + p.annotations.length, 0),
    ...fields,
  }
}

/** A new document of `pageCount` 11 × 17 in pages with ids `page-1`, … */
export function importDocument(pageCount = 1): PdfDocument {
  let n = 0
  const document = createPdfDocument(
    {
      assetId: 'a'.repeat(64),
      fileName: 'Template.pdf',
      byteLength: 10,
      pageCount,
      pages: Array.from({ length: pageCount }, (_, sourceIndex) => ({
        sourceIndex,
        widthMm: PAGE_WIDTH_MM,
        heightMm: PAGE_HEIGHT_MM,
        rotation: 0,
      })),
    },
    () => `doc-${++n}`,
  )
  document.pages.forEach((page, i) => {
    page.id = `page-${i + 1}`
  })
  return document
}

/** Sequential ids `id-1`, `id-2`, … */
export function sequentialIds(prefix = 'id'): () => string {
  let n = 0
  return () => `${prefix}-${++n}`
}

/** A Letter page in mm (the PDF-5 links fixture, `tests/fixtures/pdf/pdf5.ts`). */
const LETTER_MM = { widthMm: 612 * MM, heightMm: 792 * MM }

/** A document of the links fixture: three Letter pages, ids `page-1` … in source order. */
export function linksDocument(pageCount = 3): PdfDocument {
  let n = 0
  const document = createPdfDocument(
    {
      assetId: 'b'.repeat(64),
      fileName: 'links.pdf',
      byteLength: 10,
      pageCount,
      pages: Array.from({ length: pageCount }, (_, sourceIndex) => ({
        sourceIndex,
        ...LETTER_MM,
        rotation: 0,
      })),
    },
    () => `doc-${++n}`,
  )
  document.pages.forEach((page, i) => {
    page.id = `page-${i + 1}`
  })
  return document
}
