/**
 * Earlier page versions, the slip sheet step, the read-only rule of versions and the places that
 * read only the current pages.
 */
import { describe, expect, it } from 'vitest'
import { removeCompareRunMutation } from '../commands/compare'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { deleteLayersMutation } from '../commands/layers'
import {
  deleteMarkupsMutation,
  SUPERSEDED_PAGE_MESSAGE,
  updateMarkupsMutation,
} from '../commands/markups'
import { deletePagesMutation } from '../commands/pages'
import { isCarriedForward, SLIP_SHEET_REFUSALS, slipSheetMutation } from '../commands/slip-sheet'
import { testMarkup, testRectangle } from '../commands/test-fixtures'
import { resolveLinkAction } from '../links/targets'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import type { PdfCalibration } from './calibration'
import { PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from './document'
import { createPdfDocument, defaultMeasureFormat } from './factory'
import type { PdfMarkup } from './markup'
import {
  allPageIds,
  currentPageIdOf,
  earlierVersions,
  isSupersededPage,
  pageVersionList,
  versionBanner,
  visiblePages,
  withEarlierVersions,
} from './page-versions'
import { parsePdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'

const AT = '2026-10-12T09:00:00.000Z'

/** Three sheets A-101 to A-103 on source pages 0 to 2 of a five-page source. */
function sheets(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Set.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
      label: `A-10${sourceIndex + 1}`,
    })),
    documentId: 'doc-1',
  })
  doc.pages.forEach((page, i) => (page.id = `page-${i + 1}`))
  return doc
}

const newPage = (id: string, sourceIndex: number, label = String(sourceIndex + 1)): PdfPage => ({
  id,
  sourceIndex,
  label,
  widthMm: 914.4,
  heightMm: 609.6,
  rotation: 0,
  scaleRegions: [],
})

const appendedSource = (doc: PdfDocument, pageCount: number) => ({
  ...doc.source,
  assetId: 'b'.repeat(64),
  pageCount,
})

const link = (id: string, pageId: string): PdfMarkup =>
  testMarkup(
    'link',
    {
      shape: 'rectangle',
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 8, rotationDeg: 0 },
      action: { kind: 'page', pageId: 'page-2' },
      appearance: 'hidden',
      hover: 'outline',
    },
    id,
    pageId,
  )

const cloud = (id: string, pageId: string): PdfMarkup => ({
  ...testMarkup(
    'cloud',
    {
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 40, y: 30 },
      ],
      arcLengthMm: 10,
    },
    id,
    pageId,
  ),
  compare: { runId: 'cmp-1', side: 'newer', change: 'added' },
})

const calibration = (id: string, pageId: string): PdfCalibration => ({
  id,
  pageId,
  region: null,
  ratio: 48,
  source: { kind: 'preset', presetId: 'arch-48' },
  format: defaultMeasureFormat('imperial'),
})

/** `sheets` with a rectangle, a link, a compare cloud and a page scale on A-101. */
function marked(): PdfDocument {
  const doc = sheets()
  doc.records.markups.push(
    { ...testRectangle('rect-1'), pageId: 'page-1' },
    link('link-1', 'page-1'),
    cloud('cloud-1', 'page-1'),
    { ...testRectangle('rect-2'), pageId: 'page-2' },
  )
  doc.records.calibrations.push(calibration('cal-1', 'page-1'))
  return doc
}

let ids = 0
const newId = () => `new-${++ids}`

/** A-101 replaced by source page 3, a new sheet A-104 (source page 4) after it. */
function slipped(doc = marked(), carryMarkups = true) {
  const history = new PdfHistory(doc)
  const result = runPdfCommand(
    history,
    slipSheetMutation({
      previousAssetId: doc.source.assetId,
      source: appendedSource(doc, 5),
      pages: [newPage('page-1b', 3), newPage('page-4', 4, 'A-104')],
      replacements: [{ oldPageId: 'page-1', newPageId: 'page-1b' }],
      additions: [{ newPageId: 'page-4', afterPageId: 'page-1' }],
      carryMarkups,
      options: { newId, now: AT },
    }),
  )
  return { history, result }
}

describe('PDF schema 10: page versions', () => {
  it('validates and round-trips a document with earlier versions', () => {
    expect(PDF_SCHEMA_VERSION).toBeGreaterThanOrEqual(10)
    const { history, result } = slipped()
    expect(result.status).toBe('committed')
    const doc = history.document
    expect(pdfDocumentErrors(doc)).toEqual([])
    expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
      status: 'ok',
      document: doc,
      upgraded: false,
    })
  })

  it('refuses broken version links atomically', () => {
    const doc = slipped().history.document
    const cases: Array<(d: Record<string, any>) => void> = [
      // An empty list is written as none.
      (d) => (d.pageVersions = []),
      // A current page cannot be superseded.
      (d) => (d.pages[0].supersededBy = 'page-2'),
      // A version needs its successor.
      (d) => delete d.pageVersions[0].supersededBy,
      // The successor does not exist.
      (d) => (d.pageVersions[0].supersededBy = 'gone'),
      // The successor does not name it back.
      (d) => delete d.pages[0].previousVersionId,
      // A previous version that is a current page.
      (d) => (d.pages[1].previousVersionId = 'page-3'),
      // A previous version that does not exist.
      (d) => (d.pages[2].previousVersionId = 'gone'),
      // Two pages on one source page across the order and the versions.
      (d) => (d.pageVersions[0].sourceIndex = 3),
      // A repeated id across both.
      (d) => (d.pageVersions[0].id = 'page-2'),
      // An unknown field on a version.
      (d) => (d.pageVersions[0].extra = 1),
    ]
    cases.forEach((change, index) => {
      const copy = structuredClone(doc) as Record<string, any>
      change(copy)
      expect(pdfDocumentErrors(copy), `case ${index}`).not.toEqual([])
    })
  })

  it('refuses a cycle of versions', () => {
    const doc = sheets() as Record<string, any>
    doc.pageVersions = [
      { ...newPage('v-1', 3), supersededBy: 'v-2', previousVersionId: 'v-2' },
      { ...newPage('v-2', 4), supersededBy: 'v-1', previousVersionId: 'v-1' },
    ]
    doc.source.pageCount = 5
    expect(pdfDocumentErrors(doc).join(' ')).toMatch(/cycle of versions/)
  })

  it('keeps markups and calibrations on earlier versions valid', () => {
    const doc = slipped().history.document
    expect(doc.records.markups.filter((m) => m.pageId === 'page-1').map((m) => m.id)).toEqual([
      'rect-1',
      'link-1',
      'cloud-1',
    ])
    expect(doc.records.calibrations.some((c) => c.pageId === 'page-1')).toBe(true)
  })
})

describe('page version helpers', () => {
  it('lists, finds and follows versions', () => {
    const doc = slipped().history.document
    expect(visiblePages(doc).map((p) => p.id)).toEqual(['page-1b', 'page-4', 'page-2', 'page-3'])
    expect([...allPageIds(doc)]).toContain('page-1')
    expect(isSupersededPage(doc, 'page-1')).toBe(true)
    expect(isSupersededPage(doc, 'page-1b')).toBe(false)
    expect(currentPageIdOf(doc, 'page-1')).toBe('page-1b')
    expect(currentPageIdOf(doc, 'page-2')).toBe('page-2')
    expect(currentPageIdOf(doc, 'gone')).toBeNull()
    expect(earlierVersions(doc, 'page-1b').map((p) => p.id)).toEqual(['page-1'])
    expect(earlierVersions(doc, 'page-2')).toEqual([])
    expect([...withEarlierVersions(doc, ['page-1b'])]).toEqual(['page-1b', 'page-1'])
  })

  it('lists versions latest first after a second slip sheet', () => {
    const { history } = slipped()
    const doc = history.document
    const result = runPdfCommand(
      history,
      slipSheetMutation({
        previousAssetId: doc.source.assetId,
        source: { ...appendedSource(doc, 6), assetId: 'c'.repeat(64) },
        pages: [newPage('page-1c', 5)],
        replacements: [{ oldPageId: 'page-1b', newPageId: 'page-1c' }],
        additions: [],
        carryMarkups: true,
        options: { newId, now: AT },
      }),
    )
    expect(result.status).toBe('committed')
    const next = history.document
    expect(earlierVersions(next, 'page-1c').map((p) => p.id)).toEqual(['page-1b', 'page-1'])
    expect(pageVersionList(next, 'page-1c').map((item) => [item.page.id, item.name])).toEqual([
      ['page-1b', 'Version 2 (A-101)'],
      ['page-1', 'Version 1 (A-101)'],
    ])
    expect(currentPageIdOf(next, 'page-1')).toBe('page-1c')
    expect(versionBanner(next, 'page-1')).toBe('Earlier version of A-101 (superseded)')
    expect(pdfDocumentErrors(next)).toEqual([])
  })
})

describe('slip sheet step', () => {
  it('replaces the sheet in place, keeps its label and adds the new sheet after it', () => {
    const { history } = slipped()
    const doc = history.document
    expect(doc.pages.map((p) => [p.id, p.label])).toEqual([
      ['page-1b', 'A-101'],
      ['page-4', 'A-104'],
      ['page-2', 'A-102'],
      ['page-3', 'A-103'],
    ])
    expect(doc.pages[0].previousVersionId).toBe('page-1')
    expect(doc.pageVersions).toEqual([{ ...sheets().pages[0], supersededBy: 'page-1b' }])
    expect(doc.source.assetId).toBe('b'.repeat(64))
  })

  it('carries markups forward at the same coordinates with new ids, without links and clouds', () => {
    const { history } = slipped()
    const doc = history.document
    const carried = doc.records.markups.filter((m) => m.pageId === 'page-1b')
    expect(carried).toHaveLength(1)
    const [copy] = carried
    const original = doc.records.markups.find((m) => m.id === 'rect-1') as PdfMarkup
    expect(copy.id).not.toBe('rect-1')
    expect(copy.geometry).toEqual(original.geometry)
    expect(copy.createdAt).toBe(AT)
    expect(isCarriedForward(link('l', 'page-1'))).toBe(false)
    expect(isCarriedForward(cloud('c', 'page-1'))).toBe(false)
    // The page scale comes along, so carried measurements keep their values.
    const scales = doc.records.calibrations.filter((c) => c.pageId === 'page-1b')
    expect(scales).toHaveLength(1)
    expect(scales[0].id).not.toBe('cal-1')
    expect(scales[0].ratio).toBe(48)
    // The originals stay on the old version.
    expect(doc.records.markups.filter((m) => m.pageId === 'page-1')).toHaveLength(3)
  })

  it('carries nothing when asked not to', () => {
    const { history } = slipped(marked(), false)
    const doc = history.document
    expect(doc.records.markups.filter((m) => m.pageId === 'page-1b')).toEqual([])
    expect(doc.records.calibrations.filter((c) => c.pageId === 'page-1b')).toEqual([])
  })

  it('is one undo step', () => {
    const before = marked()
    const { history } = slipped(structuredClone(before))
    expect(history.undo()).toBeTruthy()
    expect(history.document.pages).toEqual(before.pages)
    expect(history.document.pageVersions).toBeUndefined()
    expect(history.document.records).toEqual(before.records)
    expect(history.document.source).toEqual(before.source)
    expect(history.canUndo).toBe(false)
  })

  it('refuses a stale source, a page replaced twice, a gone page and an empty plan', () => {
    const doc = marked()
    const base = {
      previousAssetId: doc.source.assetId,
      source: appendedSource(doc, 5),
      pages: [newPage('n-1', 3), newPage('n-2', 4)],
      additions: [],
      carryMarkups: true,
    }
    const cases: [Parameters<typeof slipSheetMutation>[0], string][] = [
      [
        { ...base, previousAssetId: 'f'.repeat(64), replacements: [] },
        'The PDF changed while the pages were added; try again.',
      ],
      [
        {
          ...base,
          replacements: [
            { oldPageId: 'page-1', newPageId: 'n-1' },
            { oldPageId: 'page-1', newPageId: 'n-2' },
          ],
        },
        SLIP_SHEET_REFUSALS.twice,
      ],
      [
        { ...base, replacements: [{ oldPageId: 'gone', newPageId: 'n-1' }] },
        SLIP_SHEET_REFUSALS.replaced,
      ],
      [{ ...base, replacements: [] }, SLIP_SHEET_REFUSALS.nothing],
    ]
    for (const [input, message] of cases) {
      const history = new PdfHistory(structuredClone(doc))
      const result = runPdfCommand(history, slipSheetMutation(input))
      expect(result.status === 'rejected' && result.errors[0]).toBe(message)
      expect(history.canUndo).toBe(false)
    }
  })
})

describe('earlier versions are read-only', () => {
  it('refuses edits and deletes of their markups', () => {
    const { history } = slipped()
    const before = structuredClone(history.document)
    for (const mutate of [
      updateMarkupsMutation(['rect-1'], { statusId: 'accepted' }),
      deleteMarkupsMutation(['rect-1']),
      updateMarkupsMutation(['rect-1'], { style: { opacity: 0.5 } }),
    ]) {
      const result = runPdfCommand(history, mutate)
      expect(result.status === 'rejected' && result.errors[0]).toBe(SUPERSEDED_PAGE_MESSAGE)
    }
    expect(history.document).toEqual(before)
  })

  it('refuses a markup added on a version', () => {
    const { history } = slipped()
    const result = runPdfCommand(history, (candidate) => {
      candidate.records.markups.push({ ...testRectangle('added'), pageId: 'page-1' })
    })
    expect(result.status === 'rejected' && result.errors[0]).toBe(SUPERSEDED_PAGE_MESSAGE)
  })

  it('lets document-wide edits through: deleting a layer moves version markups too', () => {
    const doc = marked()
    doc.layers.push({ id: 'extra', name: 'Extra', visible: true })
    doc.records.markups[0].layerId = 'extra'
    const { history } = slipped(doc)
    const result = runPdfCommand(history, deleteLayersMutation(['extra']))
    expect(result.status).toBe('committed')
  })

  it('deletes a sheet with its earlier versions and their markups', () => {
    const { history } = slipped()
    const result = runPdfCommand(history, deletePagesMutation(['page-1b']))
    expect(result.status).toBe('committed')
    const doc = history.document
    expect(doc.pageVersions).toBeUndefined()
    expect(doc.records.markups.some((m) => m.pageId === 'page-1')).toBe(false)
    expect(doc.records.calibrations.some((c) => c.pageId === 'page-1')).toBe(false)
  })

  it('leaves compare clouds on versions when a run is removed', () => {
    const doc = marked()
    doc.records.markups.push(cloud('cloud-2', 'page-2'))
    const { history } = slipped(doc)
    const result = runPdfCommand(history, removeCompareRunMutation('cmp-1'))
    expect(result.status).toBe('committed')
    expect(history.document.records.markups.map((m) => m.id)).toContain('cloud-1')
    expect(history.document.records.markups.map((m) => m.id)).not.toContain('cloud-2')
  })
})

describe('current pages only', () => {
  it('leaves version markups out of the Markups List', () => {
    const doc = slipped().history.document
    const listed = markupsListEntriesInDocument(doc).map((entry) => entry.markup.pageId)
    expect(listed).not.toContain('page-1')
    expect(listed).toContain('page-1b')
  })

  it('follows a link to a replaced sheet to its current version', () => {
    const doc = slipped().history.document
    const follow = resolveLinkAction(doc, { kind: 'page', pageId: 'page-1' }, {
      has: () => false,
    } as never)
    expect(follow).toMatchObject({ kind: 'page', pageId: 'page-1b' })
  })
})
