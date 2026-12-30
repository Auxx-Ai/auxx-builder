/**
 * Test fixtures for the Auxx data (not shipped): a source PDF of three pages and a document with a
 * markup of every kind, a takeoff condition and folder, a zone set and zone, a group, a custom
 * column with values, a link, a calibration, a saved scale, comments, a status and an earlier page
 * version with a markup of its own.
 */
import { plainNoteGeometry } from '../model/note'
import { createHash } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { type PdfFontSource } from '../../integrations/pdf/fonts'
import { testMarkup, testZone } from '../commands/test-fixtures'
import { branchOfLeader } from '../markups/geometry/leaders'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import { LINKS_LAYER_ID } from '../model/link'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  type PdfMarkup,
  type PdfMarkupKind,
  plainTextFrame,
} from '../model/markup'
import { customColumnKey } from '../model/markups-list'
import { fallbackMeasurementType } from '../model/measurement-type'
import { pdfDocumentErrors } from '../model/validation'
import { type PdfRawAnnotationFile, readPdfAnnotations } from '../../integrations/pdf/annotations'
import { exportPdfWithMarkups } from '../export/export-pdf'
import type { PdfMarkupExportOptions } from '../export/options'
import type { PdfPageSource } from '../model/factory'
import { appendSourcePages } from '../session/page-files'
import { restoreFromAuxxData } from './auxx-data'
import { sequentialIds } from './test-fixtures'
import { exportTestFonts } from '../export/test-fixtures'

export const auxxTestFonts: PdfFontSource = exportTestFonts

/** A 1 × 1 PNG. */
export const TEST_PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)
/** The PNG's asset id (SHA-256 hex, as the asset store keys it). */
export const PNG_ASSET = createHash('sha256').update(TEST_PNG).digest('hex')
export const SOURCE_ASSET = 'a'.repeat(64)

/** Three pages: A4, US letter (the earlier version of page 3) and A4 again. */
export async function auxxSourcePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.addPage([595.28, 841.89]).drawRectangle({ x: 50, y: 50, width: 100, height: 100 })
  pdf.addPage([612, 792]).drawCircle({ x: 300, y: 300, size: 40 })
  pdf.addPage([595.28, 841.89]).drawRectangle({ x: 60, y: 60, width: 80, height: 80 })
  return pdf.save()
}

const AT = (minute: number) => `2026-10-13T08:${String(minute).padStart(2, '0')}:00.000Z`

/** The document of `auxxSourcePdf` with every record kind (valid; throws otherwise). */
export function auxxFixtureDocument(): PdfDocument {
  let n = 0
  const id = () => `id-${++n}`
  const document = createPdfDocument(
    {
      assetId: SOURCE_ASSET,
      fileName: 'A-101 Floor plans.pdf',
      byteLength: 1,
      pageCount: 3,
      pages: [
        { sourceIndex: 0, widthMm: 210.0016, heightMm: 297.0011, rotation: 0 },
        { sourceIndex: 1, widthMm: 215.9, heightMm: 279.4, rotation: 0 },
        { sourceIndex: 2, widthMm: 210.0016, heightMm: 297.0011, rotation: 90 },
      ],
      documentId: 'doc-auxx',
    },
    id,
  )
  const [a, v, c] = document.pages
  a.id = 'page-a'
  v.id = 'page-v'
  c.id = 'page-c'
  // Page 3 replaced page 2 (a slip sheet): page 2 is an earlier version.
  c.previousVersionId = 'page-v'
  v.supersededBy = 'page-c'
  document.pages = [a, c]
  document.pageVersions = [v]
  document.layers.push({ id: LINKS_LAYER_ID, name: 'Links', visible: true })
  document.layers.push({ id: 'layer-red', name: 'Redlines', visible: false })

  document.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-a',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal-a',
    ),
  ]
  document.records.savedScales = [
    { id: 'scale-1', name: 'Site', ratio: 200, format: defaultMeasureFormat('metric') },
  ]
  // A condition in a folder (takeoff).
  document.records.takeoffFolders = [{ id: 'folder-1', name: 'Walls', parentId: null, order: 0 }]
  const area = fallbackMeasurementType(document.records.measurementTypes, 'measure-area')!
  document.records.measurementTypes.push({
    ...structuredClone(area),
    id: 'cond-slab',
    name: 'Slab',
    folderId: 'folder-1',
    order: 0,
  })
  // A beam with a Height and a Deduct, and the with-waste columns (pdfSchemaVersion 22).
  const linear = fallbackMeasurementType(document.records.measurementTypes, 'measure-polylength')!
  document.records.measurementTypes.push({
    ...structuredClone(linear),
    id: 'cond-beam',
    name: 'Beam',
    folderId: 'folder-1',
    order: 1,
    quantities: { ...structuredClone(linear.quantities), heightMm: 600, deductMm: 203.2 },
  })
  document.records.takeoffSummary.columns.push({ id: 'quantity1-waste', widthPx: null })
  document.records.fields = [
    {
      id: 'zs',
      name: 'Phases',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'zs-phase-1', name: 'Phase 1' }],
    },
  ]
  document.records.groups = [{ id: 'g1', pageId: 'page-a', name: 'Walls', rotationDeg: 0 }]
  document.records.markupsList = {
    ...document.records.markupsList,
    customColumns: [{ id: 'col-cost', name: 'Cost', kind: 'text' }],
    columns: [
      ...document.records.markupsList.columns,
      { id: customColumnKey('col-cost'), widthPx: null },
      { id: 'volume-waste', widthPx: null },
    ],
  }

  const box = (x: number, y: number, rotationDeg = 0) => ({
    center: { x, y },
    widthMm: 40,
    heightMm: 20,
    rotationDeg,
  })
  const plain: [PdfMarkupKind, unknown][] = [
    [
      'pen',
      {
        strokes: [
          [
            { x: 10, y: 10 },
            { x: 20, y: 15 },
            { x: 30, y: 12 },
          ],
        ],
        // The strokes as drawn with their Smoothing (schema 44).
        drawn: {
          strokes: [
            [
              { x: 10, y: 10 },
              { x: 15, y: 13.1 },
              { x: 20, y: 15 },
              { x: 25, y: 12.4 },
              { x: 30, y: 12 },
            ],
          ],
          straight: [[3]],
          smoothing: 40,
          mmPerPixel: 0.2,
        },
      },
    ],
    [
      'highlighter',
      {
        strokes: [
          [
            { x: 40, y: 10 },
            { x: 80, y: 10 },
          ],
        ],
      },
    ],
    [
      'text-markup',
      {
        variant: 'highlight',
        quads: [
          [
            { x: 10, y: 40 },
            { x: 40, y: 40 },
            { x: 40, y: 44 },
            { x: 10, y: 44 },
          ],
        ],
        text: 'Door',
        note: null,
      },
    ],
    ['line', { start: { x: 10, y: 60 }, end: { x: 60, y: 70 }, lineEnds: ['none', 'none'] }],
    ['arrow', { start: { x: 70, y: 60 }, end: { x: 120, y: 60 }, lineEnds: ['none', 'open'] }],
    [
      'polyline',
      {
        points: [
          { x: 10, y: 80 },
          { x: 30, y: 90 },
          { x: 50, y: 80 },
        ],
      },
    ],
    [
      'polygon',
      {
        points: [
          { x: 60, y: 80 },
          { x: 90, y: 80 },
          { x: 75, y: 100 },
        ],
      },
    ],
    ['rectangle', { box: box(40, 130, 30), cloudy: false, arcLengthMm: 10 }],
    ['ellipse', { box: box(100, 130), cloudy: true, arcLengthMm: 6 }],
    [
      'cloud',
      {
        points: [
          { x: 140, y: 80 },
          { x: 190, y: 80 },
          { x: 190, y: 110 },
          { x: 140, y: 110 },
        ],
        arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM,
      },
    ],
    ['text-box', { box: box(50, 180), ...plainTextFrame('Check the slab'), leaders: [] }],
    [
      'callout',
      {
        box: box(130, 180),
        ...plainTextFrame('Move door'),
        leaders: [
          branchOfLeader(box(130, 180), { knee: { x: 170, y: 160 }, tip: { x: 180, y: 140 } }),
        ],
      },
    ],
    [
      'note',
      {
        ...plainNoteGeometry({ x: 20, y: 280 }, 'Ask the owner'),
        popup: { box: { x: 30, y: 280, widthMm: 60, heightMm: 40 }, open: true },
      },
    ],
    [
      'stamp',
      {
        box: box(150, 230),
        source: { kind: 'custom', name: 'Logo', assetId: PNG_ASSET, mediaType: 'image/png' },
      },
    ],
    [
      'image',
      {
        box: box(60, 230),
        assetId: PNG_ASSET,
        mediaType: 'image/png',
        pixelWidth: 1,
        pixelHeight: 1,
      },
    ],
  ]
  const markups: PdfMarkup[] = plain.map(([kind, geometry], index) => {
    const markup = testMarkup(kind, geometry as never, `m-${kind}`, 'page-a')
    markup.createdAt = AT(index)
    markup.modifiedAt = AT(index + 20)
    return markup
  })
  const byKind = (kind: string) => markups.find((m) => m.kind === kind)!
  byKind('line').groupId = 'g1'
  byKind('arrow').groupId = 'g1'
  byKind('rectangle').customValues = { 'col-cost': '1200' }
  byKind('rectangle').statusId = 'accepted'
  byKind('polygon').layerId = 'layer-red'
  byKind('note').comments = [
    { id: 'c-1', author: 'Bob', text: 'Done', createdAt: '2026-10-13T09:00:00.000Z' },
  ]
  byKind('ellipse').locked = true
  // A markup type (schema 43): the cloud follows it with an own fill.
  document.records.markupTypes = [
    { id: 'mt-wet', kind: 'cloud', name: 'Wet area', style: { strokeColor: '#ff0000' } },
  ]
  Object.assign(byKind('cloud'), {
    markupTypeId: 'mt-wet',
    ownStyle: ['fillColor'],
    subject: 'Wet area',
  })
  byKind('cloud').style.fillColor = '#00ffff'

  const link = testMarkup(
    'link',
    {
      shape: 'rectangle',
      box: box(150, 40),
      action: { kind: 'page', pageId: 'page-c' },
      appearance: 'hidden',
      hover: 'outline',
    } as never,
    'm-link',
    'page-a',
  )
  link.layerId = LINKS_LAYER_ID
  markups.push(link)
  markups.push(
    testZone({
      id: 'm-zone',
      setId: 'zs',
      pageId: 'page-a',
      name: 'Phase 1',
      outline: [
        { x: 5, y: 5 },
        { x: 200, y: 5 },
        { x: 200, y: 290 },
        { x: 5, y: 290 },
      ],
    }),
  )
  const measure = <K extends 'measure-length' | 'measure-area' | 'measure-count'>(
    kind: K,
    geometry: unknown,
    markupId: string,
    typeId?: string,
  ) =>
    createMeasurementMarkup(
      document,
      {
        kind,
        pageId: 'page-a',
        geometry: geometry as never,
        author: 'Ann',
        at: AT(50),
        ...(typeId ? { typeId } : {}),
      },
      () => markupId,
    ) as PdfMarkup
  markups.push(
    measure(
      'measure-length',
      { a: { x: 20, y: 200 }, b: { x: 120, y: 200 }, offsetMm: 8 },
      'm-len',
    ),
    measure(
      'measure-area',
      {
        loops: [
          [
            { x: 80, y: 240 },
            { x: 140, y: 240 },
            { x: 140, y: 270 },
            { x: 80, y: 270 },
          ],
        ],
      },
      'm-area',
      'cond-slab',
    ),
    measure(
      'measure-count',
      {
        points: [
          { x: 150, y: 20 },
          { x: 160, y: 20 },
          { x: 170, y: 20 },
        ],
      },
      'm-count',
    ),
  )
  // Markups of the current page 3 and of its earlier version.
  markups.push(
    testMarkup(
      'rectangle',
      { box: box(60, 60), cloudy: false, arcLengthMm: 10 },
      'm-on-c',
      'page-c',
    ),
    testMarkup(
      'rectangle',
      { box: box(80, 80), cloudy: false, arcLengthMm: 10 },
      'm-on-v',
      'page-v',
    ),
  )
  document.records.markups = markups
  const errors = pdfDocumentErrors(document)
  if (errors.length) throw new Error(errors.join(' '))
  return document
}

/** The asset bytes of the fixture: the source and the PNG. */
export function auxxAssetBytes(source: Uint8Array) {
  return async (id: string): Promise<Uint8Array | null> =>
    id === SOURCE_ASSET ? source : id === PNG_ASSET ? TEST_PNG : null
}

const NOW = new Date('2026-10-13T12:00:00.000Z')

/** Exports with annotations and Auxx data, as Save writes a PDF. */
export async function saveWithAuxx(
  document: PdfDocument,
  source: Uint8Array,
  options: Partial<PdfMarkupExportOptions> = {},
): Promise<Uint8Array> {
  return exportPdfWithMarkups(document, source, {
    mode: 'annotations',
    includeAuxxData: true,
    fonts: auxxTestFonts,
    assetBytes: auxxAssetBytes(source),
    now: NOW,
    ...options,
  })
}

/** The file's pages as the session's reader gives them (from the raw reader's frames). */
export const filePagesOf = (raw: PdfRawAnnotationFile): PdfPageSource[] =>
  raw.pages.map((page) => ({
    sourceIndex: page.pageIndex,
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    rotation: page.rotation,
  }))

/** Reads a saved file as an open does (`restoreFromAuxxData`). */
export async function reopen(bytes: Uint8Array, prefix = 'r') {
  const raw = await readPdfAnnotations(bytes)
  return restoreFromAuxxData({
    raw,
    bytes,
    source: {
      assetId: 'f'.repeat(64),
      fileName: 'A-101 Floor plans.pdf',
      byteLength: bytes.length,
    },
    filePages: filePagesOf(raw),
    now: NOW,
    newId: sequentialIds(prefix),
  })
}

/**
 * A saved file reopened: the restored document, its source (the file with the earlier versions'
 * pages appended, as the session makes it) and its files.
 */
export async function reopenedSource(saved: Uint8Array) {
  const reopened = await reopen(saved)
  if (reopened.status !== 'restored') throw new Error(`Not restored: ${reopened.status}`)
  const versions = reopened.pageVersions
  const bytes = versions
    ? (
        await appendSourcePages(
          saved,
          Array.from({ length: versions.count }, (_, i) => ({
            kind: 'copy' as const,
            from: versions.bytes,
            sourceIndex: i,
          })),
        )
      ).bytes
    : saved
  const files = new Map(reopened.assets.map((asset) => [asset.assetId, asset.bytes]))
  return {
    document: reopened.document,
    bytes,
    assetBytes: async (id: string) => files.get(id) ?? null,
  }
}
