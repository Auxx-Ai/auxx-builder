import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { testLine, testMarkup, testRectangle } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import {
  defaultOverlayRows,
  nextOverlayRow,
  overlayDefaultColor,
  overlayMarkupsMutation,
  overlayRowAlignment,
  overlayRowsError,
  overlaySourceNames,
  overlayTitle,
  overlayWriterInput,
} from './overlay-model'

function pdf(id: string, name: string, labels: string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: Array.from(id, (c) => c.charCodeAt(0).toString(16))
      .join('')
      .padEnd(64, '0')
      .slice(0, 64),
    fileName: `${name}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
    })),
    documentId: id,
  })
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const ref = (document: PdfDocument, index: number) => ({
  documentId: document.documentId,
  pageId: document.pages[index].id,
})

const SHIFT: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 10 } }

/** `newer` remembers `older`'s page `index` aligned onto its own page `index` by `SHIFT`. */
function remember(newer: PdfDocument, older: PdfDocument, index: number) {
  const points = [
    { x: 20, y: 20 },
    { x: 894, y: 20 },
    { x: 894, y: 590 },
  ].map((point) => ({ older: point, newer: applySimilarity(SHIFT, point) }))
  newer.records.pageAlignments.push({
    id: `a-${index}`,
    older: ref(older, index),
    newerPageId: newer.pages[index].id,
    transform: SHIFT,
    points,
    residualMm: 0,
    createdAt: '2026-10-12T08:00:00.000Z',
  })
}

describe('overlay names', () => {
  it('names sources by label, by document for a one-page PDF, and tells alike ones apart', () => {
    const set = pdf('set', 'Set', ['A-201', 'A-202'])
    const rev = pdf('rev', 'Set rev 3', ['A-201', 'A-202'])
    const single = pdf('one', 'A-201 rev 3', ['1'])
    expect(overlaySourceNames([set, single], [ref(set, 0), ref(single, 0)])).toEqual([
      'A-201',
      'A-201 rev 3',
    ])
    expect(overlaySourceNames([set, rev], [ref(set, 0), ref(rev, 0)])).toEqual([
      'A-201 (Set)',
      'A-201 (Set rev 3)',
    ])
    expect(overlaySourceNames([set, rev], [ref(set, 0), ref(rev, 1)])).toEqual(['A-201', 'A-202'])
  })

  it('titles the new document after two sources, then "and N more"', () => {
    expect(overlayTitle(['A-201', 'A-201 rev 3'])).toBe('Overlay of A-201 and A-201 rev 3')
    expect(overlayTitle(['A', 'B', 'C', 'D'])).toBe('Overlay of A, B and 2 more')
  })

  it('colors rows red, green, blue, then from the markup palette', () => {
    expect([0, 1, 2, 3, 4].map(overlayDefaultColor)).toEqual([
      '#FF0000',
      '#00A000',
      '#0000FF',
      '#ff8000',
      '#ff00ff',
    ])
  })
})

describe('overlay rows', () => {
  const set = pdf('set', 'Set', ['A-201', 'A-202'])
  const rev = pdf('rev', 'Set rev 3', ['A-202', 'A-201'])

  it('opens on the active page and its same-label page in another PDF', () => {
    const rows = defaultOverlayRows([rev, set], 'rev', rev.pages[1].id)
    expect(rows?.map((row) => row.page)).toEqual([ref(rev, 1), ref(set, 0)])
    expect(nextOverlayRow([rev, set], rows!)?.page).toEqual(ref(rev, 0))
  })

  it('refuses fewer than two pages and a page picked twice', () => {
    const one = [{ page: ref(set, 0), color: '#ff0000' }]
    expect(overlayRowsError([set], one)).toMatch(/at least two/)
    expect(overlayRowsError([set], [...one, ...one])).toMatch(/twice/)
    expect(overlayRowsError([set, rev], [...one, { page: ref(rev, 0), color: '#00ff00' }])).toBe(
      null,
    )
  })

  it('builds the writer input: each file once, the remembered alignment onto the first', () => {
    const newer = pdf('newer', 'Newer', ['A-201', 'A-202'])
    const older = pdf('older', 'Older', ['A-201', 'A-202'])
    remember(newer, older, 1)
    const rows = [
      { page: ref(newer, 1), color: '#ff0000' },
      { page: ref(older, 1), color: '#00a000' },
      { page: ref(older, 0), color: '#0000ff' },
    ]
    expect(overlayRowAlignment([newer, older], rows, 1).alignment?.id).toBe('a-1')
    const bytes = { newer: new Uint8Array([1]), older: new Uint8Array([2]) }
    const input = overlayWriterInput([newer, older], rows, (id) => bytes[id as keyof typeof bytes])
    expect(input.files).toEqual([bytes.newer, bytes.older])
    expect(input.layers.map(({ file, pageIndex, name }) => [file, pageIndex, name])).toEqual([
      [0, 1, 'A-202 (Newer)'],
      [1, 1, 'A-202 (Older)'],
      [1, 0, 'A-201'],
    ])
    expect(input.layers[0].transform).toEqual([1, 0, -0, 1, 0, 0])
    expect(input.layers[1].transform).toEqual([1, 0, -0, 1, 10, 10])
    // No alignment remembered for the third: lower-left corners together.
    expect(input.layers[2].transform).toEqual([1, 0, -0, 1, 0, 0])
    expect(input.title).toBe('Overlay of A-202 (Newer), A-202 (Older) and 1 more')
  })

  it('takes the pages’ grid fit where no alignment is remembered (LG9); picked points win', () => {
    const newer = pdf('newer', 'Newer', ['A-201', 'A-202'])
    const older = pdf('older', 'Older', ['A-201', 'A-202'])
    remember(newer, older, 1)
    const rows = [
      { page: ref(newer, 1), color: '#ff0000' },
      { page: ref(older, 1), color: '#00a000' },
      { page: ref(older, 0), color: '#0000ff' },
    ]
    const grid: PdfSimilarityTransform = { scale: 2, rotationDeg: 0, translateMm: { x: 5, y: 0 } }
    const asked: string[] = []
    const fitOf = (from: { pageId: string }, to: { pageId: string }) => {
      asked.push(`${from.pageId}>${to.pageId}`)
      return { transform: grid, residualMm: 4, quality: 'good' as const, text: 'Grid fit 4 mm' }
    }
    expect(overlayRowAlignment([newer, older], rows, 1, fitOf).alignment?.id).toBe('a-1')
    const fitted = overlayRowAlignment([newer, older], rows, 2, fitOf)
    expect(fitted).toMatchObject({
      alignment: null,
      transform: grid,
      fit: { text: 'Grid fit 4 mm' },
    })
    expect(asked).toEqual([`${rows[2].page.pageId}>${rows[0].page.pageId}`])
    const turned = {
      ...older,
      pages: older.pages.map((page) => ({
        ...page,
        widthMm: 762,
        heightMm: 1066.8,
        rotation: 90 as const,
      })),
    }
    const landscape = {
      ...newer,
      pages: newer.pages.map((page) => ({ ...page, widthMm: 1066.8, heightMm: 762 })),
    }
    // No alignment and no fit: as the pages are displayed, not as they are stored.
    expect(overlayRowAlignment([landscape, turned], rows, 2).transform).toEqual({
      scale: 1,
      rotationDeg: 270,
      translateMm: { x: 0, y: 762 },
    })
    const input = overlayWriterInput([newer, older], rows, () => new Uint8Array([1]), fitOf)
    expect(input.layers[1].transform).toEqual([1, 0, -0, 1, 10, 10])
    expect(input.layers[2].transform).toEqual([2, 0, -0, 2, 5, 0])
  })
})

describe('overlayMarkupsMutation', () => {
  it('copies each input page’s markups onto a layer per input, moved by its alignment', () => {
    const newer = pdf('newer', 'Newer', ['A-201'])
    const older = pdf('older', 'Older', ['A-201'])
    const line = { ...testLine('line-1'), pageId: newer.pages[0].id }
    const box = { ...testRectangle('box-1'), pageId: older.pages[0].id, locked: true }
    const link = testMarkup(
      'link',
      {
        shape: 'rectangle',
        box: { center: { x: 5, y: 5 }, widthMm: 4, heightMm: 4, rotationDeg: 0 },
        action: { kind: 'url', url: 'https://example.com' },
        appearance: 'hidden',
        hover: 'outline',
      },
      'link-1',
      older.pages[0].id,
    )
    newer.records.markups = [line]
    older.records.markups = [box, link]
    const overlay = new PdfHistory(pdf('overlay', 'Overlay of Newer and Older', ['1']))
    const pageId = overlay.document.pages[0].id
    const result = runPdfCommand(
      overlay,
      overlayMarkupsMutation(
        [
          {
            document: newer,
            pageId: newer.pages[0].id,
            name: 'Newer',
            transform: { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
          },
          { document: older, pageId: older.pages[0].id, name: 'Older', transform: SHIFT },
        ],
        pageId,
      ),
    )
    expect(result.status).toBe('committed')
    const { layers, records } = overlay.document
    expect(layers.map((layer) => layer.name)).toEqual(['Markups', 'Newer', 'Older'])
    const [copiedLine, copiedBox] = records.markups
    expect(records.markups).toHaveLength(2)
    expect(copiedLine).toMatchObject({ pageId, layerId: layers[1].id, kind: 'line' })
    expect(copiedLine.id).not.toBe('line-1')
    expect(copiedLine.geometry).toMatchObject({ start: { x: 10, y: 10 }, end: { x: 50, y: 10 } })
    expect(copiedBox).toMatchObject({
      pageId,
      layerId: layers[2].id,
      kind: 'rectangle',
      locked: false,
    })
    expect(copiedBox.geometry).toMatchObject({ box: { center: { x: 110, y: 110 } } })
  })
})
