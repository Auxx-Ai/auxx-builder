/**
 * Paste aligned to levels: the source view from the base point, the target levels with the covering
 * view first, a paste from a 1/8" plan onto a 1/4" one keeping real size and given the scale,
 * paper-size boxes (PL3, PL6), copies already there skipped (PL8), unaligned targets refused (PL7),
 * and the clipboard's version 6.
 */
import { describe, expect, it } from 'vitest'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { setScaleMutation } from '../commands/calibrations'
import { transformedMarkup } from '../commands/markups'
import { testTextBox, testMarkup, testRectangle } from '../commands/test-fixtures'
import type { DocumentIndex, IndexedSheet, IndexedView } from '../drawing-index/index-view'
import { readLevelNavigation } from '../drawing-index/level-navigation'
import { createMeasurementMarkup, createPdfDocument, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfTextFrameGeometry } from '../model/markup'
import {
  markupClipboard,
  parseMarkupClipboard,
  pastedMarkupsOnPage,
  pasteMarkupsMutation,
  placementScaleMutation,
  PDF_MARKUP_CLIPBOARD_VERSION,
} from './clipboard'
import {
  clipboardSourceView,
  pasteSourceView,
  pasteToViewsPlan,
  pasteViewTargets,
  pasteViewsMessage,
  preselectedViews,
} from './paste-views'
import {
  COPY_IMAGE_REASONS,
  copyableImageAsset,
  copyImageReason,
  writeImageToClipboard,
} from './copy-image'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const NUMBERS: [string, number][] = [
  ['1', 0],
  ['2', 6000],
  ['3', 12000],
]
const LETTERS: [string, number][] = [
  ['A', 0],
  ['B', 7000],
]
const SCALES: Record<number, string> = { 48: '1/4" = 1\'-0"', 96: '1/8" = 1\'-0"' }

/** A plan of the grid at `ratio`, the grid's origin at page mm `at`; `aligned: false` reads no grid. */
function plan(
  id: string,
  title: string,
  ratio: number,
  at: { x: number; y: number },
  aligned = true,
) {
  const page = (x: number, y: number) => ({ x: at.x + x / ratio, y: at.y + y / ratio })
  const crossings = NUMBERS.flatMap(([n, x]) =>
    LETTERS.map(([l, y]) => ({ grids: [n, l] as [string, string], point: page(x, y) })),
  )
  const far = page(12000, 7000)
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind: 'plan',
    planType: 'framing',
    level: /LEVEL (\d+)/.exec(title)?.[0] ?? null,
    scale: SCALES[ratio],
    boxMm: box(at.x - 10, at.y - 10, far.x + 10, far.y + 10),
    confidence: 'high',
    coverage: null,
    ...(aligned
      ? {
          grids: {
            names: [...NUMBERS.map(([n]) => n), ...LETTERS.map(([l]) => l)],
            families: [
              { angleDeg: 90, names: NUMBERS.map(([n]) => n) },
              { angleDeg: 0, names: LETTERS.map(([l]) => l) },
            ],
            crossings,
            range: null,
          },
        }
      : {}),
  } as IndexedView
}

const sheet = (pageId: string, number: string, views: IndexedView[]): IndexedSheet => ({
  entryId: `sheet:${pageId}`,
  pageId,
  pageNumber: 1,
  sourceIndex: 0,
  sheetNumber: number,
  title: '',
  discipline: 'structural',
  scale: null,
  confidence: 'high',
  titleBlockMm: null,
  views,
})

/** S-104 at 1/8", S-105 at 1/4", S-106 unaligned (no grids read). */
const indexes = (): DocumentIndex[] => [
  {
    documentId: 'pdf-s',
    name: 'pdf-s',
    pageCount: 3,
    indexedPages: 3,
    state: 'current',
    sheets: [
      sheet('s4', 'S-104', [plan('v4', 'LEVEL 4 FRAMING PLAN', 96, { x: 100, y: 100 })]),
      sheet('s5', 'S-105', [plan('v5', 'LEVEL 5 FRAMING PLAN', 48, { x: 50, y: 50 })]),
      sheet('s6', 'S-106', [plan('v6', 'LEVEL 6 FRAMING PLAN', 96, { x: 100, y: 100 }, false)]),
    ],
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
  },
]

/** S-104's page mm of a grid point. */
const onS104 = (x: number, y: number) => ({ x: 100 + x / 96, y: 100 + y / 96 })

/** The PDF with the three sheets, S-104 calibrated 1/8", and a core Area on S-104 between 1/A and 2/B. */
function setup() {
  const document = createPdfDocument({
    assetId: 'd'.repeat(64),
    fileName: 'S.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
    documentId: 'pdf-s',
  })
  document.pages.forEach((page, i) => {
    page.id = ['s4', 's5', 's6'][i]
    page.label = ['S-104', 'S-105', 'S-106'][i]
  })
  const areaType = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
  const corners = [onS104(0, 0), onS104(6000, 0), onS104(6000, 7000), onS104(0, 7000)]
  const area = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 's4',
      typeId: areaType.id,
      author: 'Ann',
      at: '2026-10-23T10:00:00.000Z',
      geometry: { loops: [corners] },
    },
    () => 'core',
  ) as PdfMarkup
  document.records.markups.push(area)
  const history = new PdfHistory(document)
  runPdfCommand(
    history,
    setScaleMutation({ kind: 'page' }, ['s4'], {
      ratio: 96,
      source: { kind: 'preset', presetId: 'custom' },
      format: defaultMeasureFormat('imperial'),
    }),
  )
  const nav = readLevelNavigation(indexes())
  return { history, nav, area }
}

const loopArea = (loop: readonly { x: number; y: number }[]) =>
  Math.abs(
    loop.reduce((sum, p, i) => {
      const q = loop[(i + 1) % loop.length]
      return sum + p.x * q.y - q.x * p.y
    }, 0) / 2,
  )

describe('paste aligned to levels (PL-1)', () => {
  it('finds the source view and lists the levels with their views', () => {
    const { history, nav, area } = setup()
    const clipboard = markupClipboard(history.document, [area])!
    const found = pasteSourceView(history.document, clipboard, { nav })
    if (!found.ok) throw new Error(found.reason)
    expect(found.source.view.sheetNumber).toBe('S-104')
    expect(found.source.level.name).toBe('LEVEL 4')
    expect(found.source.gridPoint.x).toBeCloseTo(3000, 3)
    expect(found.source.scale).toBe(96)
    const targets = pasteViewTargets(nav, found.source)
    expect(targets.above?.level.name).toBe('LEVEL 5')
    expect(targets.above?.preselected).toBe('pdf-s|view:v5')
    expect(targets.below).toBeNull()
    expect(preselectedViews(targets, 'above')).toEqual(['pdf-s|view:v6', 'pdf-s|view:v5'])
    expect(pasteSourceView(history.document, clipboard, { nav: null })).toEqual({
      ok: false,
      reason: 'Paste to levels in a project.',
    })
  })

  it('pastes from 1/8" onto 1/4" at real size and gives the target the scale', () => {
    const { history, nav, area } = setup()
    const clipboard = markupClipboard(history.document, [area])!
    const found = pasteSourceView(history.document, clipboard, { nav })
    if (!found.ok) throw new Error(found.reason)
    const planned = pasteToViewsPlan(history.document, clipboard, found.source, ['pdf-s|view:v5'], {
      nav,
    })
    if (!planned.ok) throw new Error(planned.error)
    const [placement] = planned.plan.placements
    expect(planned.plan.targets[0].scale).toBeCloseTo(2, 6)
    expect(placement.paperSize).toBe('kept')
    expect(placement.setPageScale?.ratio).toBeCloseTo(48, 6)
    expect(pasteViewsMessage(planned.plan)).toMatch(/^Pasted on S-105\. S-105 had no scale/)
    const [copy] = pastedMarkupsOnPage(history.document, clipboard, placement, {
      newId: () => 'c1',
    })!
    const before = (area as { geometry: { loops: { x: number; y: number }[][] } }).geometry.loops[0]
    const after = (copy as { geometry: { loops: { x: number; y: number }[][] } }).geometry.loops[0]
    // 1/A lands on S-105's 1/A; the real area (paper area × ratio²) is the same.
    expect(after[0].x).toBeCloseTo(50, 6)
    expect(after[0].y).toBeCloseTo(50, 6)
    expect(loopArea(after) * 48 ** 2).toBeCloseTo(loopArea(before) * 96 ** 2, 0)
    // The scale step runs before the paste and keeps a page's own scale.
    const step = placementScaleMutation(placement)!
    runPdfCommand(history, step)
    expect(
      history.document.records.calibrations.find((c) => c.pageId === 's5' && !c.region)?.ratio,
    ).toBeCloseTo(48, 6)
  })

  it('skips copies already on the target and refuses an unaligned view', () => {
    const { history, nav, area } = setup()
    const clipboard = markupClipboard(history.document, [area])!
    const found = pasteSourceView(history.document, clipboard, { nav })
    if (!found.ok) throw new Error(found.reason)
    const first = pasteToViewsPlan(history.document, clipboard, found.source, ['pdf-s|view:v5'], {
      nav,
    })
    if (!first.ok) throw new Error(first.error)
    const copies = pastedMarkupsOnPage(history.document, clipboard, first.plan.placements[0])!
    expect(runPdfCommand(history, pasteMarkupsMutation(copies, clipboard)).status).toBe('committed')
    const again = pasteToViewsPlan(
      history.document,
      clipboard,
      found.source,
      ['pdf-s|view:v5', 'pdf-s|view:v6'],
      { nav },
    )
    expect(again).toEqual({ ok: false, error: 'The copies are already there.' })
    const unaligned = pasteToViewsPlan(
      history.document,
      clipboard,
      found.source,
      ['pdf-s|view:v6'],
      {
        nav,
      },
    )
    expect(unaligned).toEqual({
      ok: false,
      error: 'S-106 is unaligned: Pick fit… in the Drawing index.',
    })
  })

  it('keeps a text box at paper size and upright, its leader tips mapped (PL3, PL6)', () => {
    const base = testTextBox('t')
    const text = {
      ...base,
      geometry: {
        ...(base.geometry as PdfTextFrameGeometry),
        leaders: [{ side: 'left' as const, knee: { x: 30, y: 200 }, tips: [{ x: 20, y: 190 }] }],
      },
    } as PdfMarkup
    // A quarter turn and twice the size.
    const turnAndDouble = { a: 0, b: 2, c: -2, d: 0, tx: 0, ty: 0 }
    const kept = transformedMarkup(text, turnAndDouble, undefined, { paperSize: 'kept' })
    const geometry = kept.geometry as PdfTextFrameGeometry
    expect(geometry.box).toEqual({
      center: { x: -400, y: 120 },
      widthMm: 40,
      heightMm: 20,
      rotationDeg: 0,
    })
    expect(geometry.leaders[0].tips[0]).toEqual({ x: -380, y: 40 })
    expect(geometry.leaders[0].knee).toEqual({ x: -400, y: 60 })
    // Without the option the box scales and turns (the Scale tool).
    const scaled = transformedMarkup(text, turnAndDouble).geometry as PdfTextFrameGeometry
    expect(scaled.box.widthMm).toBe(80)
    expect(scaled.box.rotationDeg).toBe(90)
  })

  it('records the source view in the clipboard and reads only the current version', () => {
    const { history, nav, area } = setup()
    const sourceView = clipboardSourceView(nav, 'pdf-s', 's4', onS104(3000, 3500), { ratio: 96 })
    expect(sourceView).toMatchObject({ documentId: 'pdf-s', viewId: 'view:v4', scale: 96 })
    const clipboard = markupClipboard(history.document, [area], undefined, sourceView)!
    expect(clipboard.version).toBe(PDF_MARKUP_CLIPBOARD_VERSION)
    expect(parseMarkupClipboard(JSON.parse(JSON.stringify(clipboard)))?.sourceView).toEqual(
      sourceView,
    )
    const { sourceView: _, ...older } = { ...clipboard, version: PDF_MARKUP_CLIPBOARD_VERSION - 1 }
    expect(parseMarkupClipboard(older)).toBeNull()
    expect(parseMarkupClipboard({ ...clipboard, sourceView: { documentId: 1 } })).toBeNull()
  })
})

describe('copy-image', () => {
  const box = { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 0 }
  const image = testMarkup(
    'image',
    { box, assetId: 'a'.repeat(64), mediaType: 'image/jpeg', pixelWidth: 400, pixelHeight: 200 },
    'img',
  )
  const snapshot = testMarkup(
    'stamp',
    { box, source: { kind: 'snapshot', assetId: 'b'.repeat(64), mediaType: 'application/pdf' } },
    'snap',
  )
  const standard = testMarkup(
    'stamp',
    { box, source: { kind: 'standard', standardId: 'approved' } },
    'std',
  )

  describe('Copy as image (pdf-images.md, PIM-4)', () => {
    it('is offered for one image or one stamp that shows a file', () => {
      expect(copyImageReason([image])).toBeNull()
      expect(copyImageReason([snapshot])).toBeNull()
      expect(copyImageReason([standard])).toBe(COPY_IMAGE_REASONS.one)
      expect(copyImageReason([testRectangle('r')])).toBe(COPY_IMAGE_REASONS.one)
      expect(copyImageReason([image, snapshot])).toBe(COPY_IMAGE_REASONS.one)
      expect(copyImageReason([])).toBe(COPY_IMAGE_REASONS.one)
      expect(copyableImageAsset(image)).toEqual({
        assetId: 'a'.repeat(64),
        mediaType: 'image/jpeg',
      })
      expect(copyableImageAsset(snapshot)?.mediaType).toBe('application/pdf')
    })

    it('writes a PNG to the system clipboard, and says when the browser cannot or will not', async () => {
      const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
      const written: Record<string, Blob>[] = []
      const item = (parts: Record<string, Blob>) => parts as unknown as ClipboardItem
      const ok = await writeImageToClipboard(
        png,
        {
          write: async (items) =>
            void written.push(...(items as unknown as Record<string, Blob>[])),
        },
        item,
      )
      expect(ok).toBe(true)
      expect(Object.keys(written[0])).toEqual(['image/png'])
      expect(await writeImageToClipboard(png, {}, item)).toBe(false)
      expect(await writeImageToClipboard(png, null, item)).toBe(false)
      expect(
        await writeImageToClipboard(
          png,
          { write: () => Promise.reject(new Error('denied')) },
          item,
        ),
      ).toBe(false)
    })
  })
})
