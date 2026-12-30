/**
 * Link markups, Batch Link and Compare tags, page alignments and the link import time.
 */
import { describe, expect, it } from 'vitest'
import { translation } from '../../editor/actions/transform'
import { ensureCompareLayer, ensureLinksLayer } from '../commands/layers'
import { copiedMarkup, markupExtent, transformedMarkup } from '../commands/markups'
import { exportedMarkups } from '../export/export-pdf'
import { markupDrawing } from '../markups/geometry/drawing'
import { PDF_SCHEMA_VERSION, type PdfDocument } from './document'
import { createPdfDocument } from './factory'
import {
  COMPARE_LAYER_ID,
  LINKS_LAYER_ID,
  PDF_LINK_LEGACY_LOOK,
  type PdfLinkAction,
  type PdfLinkHotspot,
} from './link'
import { defaultMarkupStyle, markupDefaultSubject, type PdfMarkup } from './markup'
import { isLinkUrl } from './markup-validation'
import { applySimilarity, findPageAlignment, type PdfPageAlignment } from './page-alignment'
import { parsePdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'

const AT = '2026-10-12T09:00:00.000Z'

const document = (): PdfDocument =>
  createPdfDocument(
    {
      assetId: 'c'.repeat(64),
      fileName: 'A-201 rev 3.pdf',
      byteLength: 10,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 914.4,
        heightMm: 609.6,
        rotation: 0,
      })),
    },
    (() => {
      let n = 0
      return () => `id-${++n}`
    })(),
  )

const markup = (
  doc: PdfDocument,
  fields: Partial<PdfMarkup> & Pick<PdfMarkup, 'kind' | 'geometry'>,
) =>
  ({
    id: `m-${doc.records.markups.length + 1}`,
    pageId: doc.pages[0].id,
    subject: 'Link',
    author: 'Reviewer',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: AT,
    modifiedAt: AT,
    locked: false,
    style: defaultMarkupStyle(fields.kind),
    ...fields,
  }) as PdfMarkup

const BOX = { center: { x: 100, y: 50 }, widthMm: 30, heightMm: 8, rotationDeg: 0 }

const link = (
  doc: PdfDocument,
  geometry: PdfLinkHotspot & { action: PdfLinkAction },
  more: Partial<PdfMarkup> = {},
) =>
  markup(doc, {
    kind: 'link',
    geometry: { ...geometry, ...PDF_LINK_LEGACY_LOOK },
    ...more,
  } as Partial<PdfMarkup> & Pick<PdfMarkup, 'kind' | 'geometry'>)

const cloud = (doc: PdfDocument, more: Partial<PdfMarkup> = {}) =>
  markup(doc, {
    kind: 'cloud',
    subject: 'Compare',
    geometry: {
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 40, y: 30 },
      ],
      arcLengthMm: 10,
    },
    ...more,
  } as Partial<PdfMarkup> & Pick<PdfMarkup, 'kind' | 'geometry'>)

const alignment = (doc: PdfDocument, more: Partial<PdfPageAlignment> = {}): PdfPageAlignment => ({
  id: 'al-1',
  older: { documentId: 'older-doc', pageId: 'older-page' },
  newerPageId: doc.pages[0].id,
  transform: { scale: 1.002, rotationDeg: 0.5, translateMm: { x: 3.25, y: -1.5 } },
  points: [
    { older: { x: 10, y: 10 }, newer: { x: 13.2, y: 8.6 } },
    { older: { x: 800, y: 20 }, newer: { x: 804.6, y: 25.5 } },
    { older: { x: 400, y: 500 }, newer: { x: 398.4, y: 502.1 } },
  ],
  residualMm: 0.12,
  createdAt: AT,
  ...more,
})

/** A document with a link of each action and shape, tagged markups and an alignment. */
const full = (): PdfDocument => {
  const doc = document()
  const add = (m: PdfMarkup) => doc.records.markups.push(m)
  add(
    link(doc, {
      shape: 'rectangle',
      box: BOX,
      action: {
        kind: 'page',
        pageId: doc.pages[1].id,
        view: { centerMm: { x: 200, y: 100 }, zoom: 2 },
      },
    }),
  )
  add(link(doc, { shape: 'ellipse', box: BOX, action: { kind: 'page', pageId: doc.pages[1].id } }))
  add(
    link(
      doc,
      {
        shape: 'polygon',
        points: [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
          { x: 30, y: 14 },
          { x: 10, y: 14 },
        ],
        action: {
          kind: 'document',
          documentId: 'other-doc',
          fileName: 'A-501.pdf',
          relativePath: '../details/A-501.pdf',
          pageLabel: 'A-501',
          pageIndex: 0,
        },
      },
      { generated: { batchLinkRunId: 'run-1', matchedText: '5/A-501' }, layerId: 'markups' },
    ),
  )
  add(
    link(doc, {
      shape: 'rectangle',
      box: BOX,
      action: { kind: 'document', documentId: null, fileName: 'Missing.pdf' },
    }),
  )
  add(
    link(doc, {
      shape: 'rectangle',
      box: BOX,
      action: { kind: 'url', url: 'https://auxx-lift.com/specs?id=4#top' },
    }),
  )
  add(link(doc, { shape: 'rectangle', box: BOX, action: { kind: 'url', url: 'mailto:a@b.com' } }))
  add(cloud(doc, { compare: { runId: 'cmp-1', side: 'newer', change: 'added' } }))
  doc.records.pageAlignments.push(alignment(doc))
  doc.linksImportedAt = AT
  return doc
}

const errorsOf = (change: (doc: Record<string, any>) => void): string[] => {
  const doc = structuredClone(full()) as Record<string, any>
  change(doc)
  return pdfDocumentErrors(doc)
}

describe('PDF schema 9: links, tags and page alignments', () => {
  it('validates and round-trips links, tags, alignments and the link import time', () => {
    const doc = full()
    expect(pdfDocumentErrors(doc)).toEqual([])
    expect(PDF_SCHEMA_VERSION).toBeGreaterThanOrEqual(9)
    expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
      status: 'ok',
      document: doc,
      upgraded: false,
    })
  })

  it('rounds a link hotspot and its target view to 0.01 mm when saved', () => {
    const doc = document()
    doc.records.markups.push(
      link(doc, {
        shape: 'polygon',
        points: [
          { x: 10.004, y: 10 },
          { x: 30, y: 10.006 },
          { x: 30, y: 14 },
        ],
        action: {
          kind: 'page',
          pageId: doc.pages[0].id,
          view: { centerMm: { x: 1.234, y: 5.678 }, zoom: 1.5 },
        },
      }),
    )
    const read = parsePdfDocument(serializePdfDocument(doc))
    if (read.status !== 'ok') throw new Error('refused')
    const saved = read.document.records.markups[0] as Extract<PdfMarkup, { kind: 'link' }>
    if (saved.geometry.shape !== 'polygon' || saved.geometry.action.kind !== 'page')
      throw new Error('kind')
    expect(saved.geometry.points[0]).toEqual({ x: 10, y: 10 })
    expect(saved.geometry.points[1]).toEqual({ x: 30, y: 10.01 })
    expect(saved.geometry.action.view).toEqual({ centerMm: { x: 1.23, y: 5.68 }, zoom: 1.5 })
  })

  it('accepts only absolute http, https and mailto URLs', () => {
    for (const url of ['http://a.com', 'https://a.com/x?y=1', 'mailto:someone@a.com'])
      expect(isLinkUrl(url)).toBe(true)
    for (const url of [
      'javascript:alert(1)',
      'ftp://a.com',
      'file:///etc/passwd',
      'data:text/html,x',
      '/relative/path',
      'a.com',
      ' https://a.com',
      '',
      7,
    ])
      expect(isLinkUrl(url)).toBe(false)
  })

  it('refuses invalid links, tags, alignments and link import times', () => {
    const linkAt = (doc: Record<string, any>, index = 0) => doc.records.markups[index]
    const cases: Array<(doc: Record<string, any>) => void> = [
      // Hotspots.
      (d) => (linkAt(d).geometry.shape = 'star'),
      (d) => delete linkAt(d).geometry.box,
      (d) => (linkAt(d).geometry.points = [{ x: 1, y: 1 }]),
      (d) => (linkAt(d, 2).geometry.box = BOX),
      (d) => (linkAt(d, 2).geometry.points = linkAt(d, 2).geometry.points.slice(0, 2)),
      (d) => (linkAt(d).geometry.box.widthMm = 0),
      (d) => (linkAt(d).geometry.extra = 1),
      // Actions.
      (d) => delete linkAt(d).geometry.action,
      (d) => (linkAt(d).geometry.action = { kind: 'launch', file: 'x.exe' }),
      (d) => (linkAt(d).geometry.action.pageId = ''),
      (d) => (linkAt(d).geometry.action.view.zoom = 0),
      (d) => (linkAt(d).geometry.action.view.centerMm = { x: Number.NaN, y: 0 }),
      (d) => (linkAt(d).geometry.action.view.extra = 1),
      (d) => (linkAt(d).geometry.action.url = 'https://a.com'),
      (d) => (linkAt(d, 2).geometry.action.fileName = ' '),
      (d) => (linkAt(d, 2).geometry.action.documentId = ''),
      (d) => (linkAt(d, 2).geometry.action.relativePath = ''),
      (d) => (linkAt(d, 2).geometry.action.pageIndex = -1),
      (d) => (linkAt(d, 2).geometry.action.pageIndex = 1.5),
      (d) => (linkAt(d, 2).geometry.action.pageLabel = 3),
      (d) => (linkAt(d, 4).geometry.action.url = 'javascript:alert(1)'),
      (d) => (linkAt(d, 4).geometry.action.url = 'www.auxx-lift.com'),
      // Tags.
      (d) => (linkAt(d, 2).generated.matchedText = ' '),
      (d) => (linkAt(d, 2).generated.batchLinkRunId = ''),
      (d) => (linkAt(d, 2).generated.extra = 1),
      (d) => (linkAt(d, 6).generated = { batchLinkRunId: 'r', matchedText: 'A-101' }),
      (d) => (linkAt(d, 0).compare = { runId: 'r', side: 'newer', change: 'added' }),
      (d) => (linkAt(d, 6).compare.side = 'left'),
      (d) => (linkAt(d, 6).compare.change = 'moved'),
      (d) => (linkAt(d, 6).compare.runId = ''),
      (d) => (linkAt(d, 6).compare = 'cmp-1'),
      // Alignments.
      (d) => delete d.records.pageAlignments,
      (d) => (d.records.pageAlignments = {}),
      (d) => (d.records.pageAlignments[0].newerPageId = 'nope'),
      (d) => (d.records.pageAlignments[0].older = { documentId: 'older-doc' }),
      (d) => (d.records.pageAlignments[0].older.extra = 1),
      (d) => (d.records.pageAlignments[0].transform.scale = 0),
      (d) => (d.records.pageAlignments[0].transform.rotationDeg = 360),
      (d) => (d.records.pageAlignments[0].transform.translateMm = null),
      (d) => (d.records.pageAlignments[0].transform.matrix = [1, 0, 0, 1, 0, 0]),
      (d) => (d.records.pageAlignments[0].points = d.records.pageAlignments[0].points.slice(0, 1)),
      (d) => (d.records.pageAlignments[0].points[0].newer = { x: 1 }),
      (d) => (d.records.pageAlignments[0].residualMm = -1),
      (d) => (d.records.pageAlignments[0].createdAt = 'today'),
      (d) => (d.records.pageAlignments[0].extra = 1),
      (d) => d.records.pageAlignments.push({ ...d.records.pageAlignments[0], id: 'al-2' }),
      (d) =>
        d.records.pageAlignments.push({
          ...d.records.pageAlignments[0],
          newerPageId: d.pages[1].id,
        }),
      // The document's link import time.
      (d) => (d.linksImportedAt = 'yesterday'),
    ]
    cases.forEach((change, index) => {
      expect(errorsOf(change), `case ${index}`).not.toEqual([])
    })
  })

  it('keeps a link to a page that no longer exists valid (following says so, L2)', () => {
    expect(errorsOf((d) => (d.records.markups[0].geometry.action.pageId = 'gone'))).toEqual([])
  })

  it('gives links the subject Link and, since schema 34, a light blue highlight (Q2)', () => {
    const doc = full()
    const first = doc.records.markups[0]
    expect(markupDefaultSubject(first)).toBe('Link')
    expect(first.style).toMatchObject({
      strokeColor: null,
      fillColor: '#1f5fd1',
      opacity: 0.15,
      lineWidthMm: 0,
    })
  })
})

describe('links and alignments in commands', () => {
  it('spans, moves and draws a link by its hotspot', () => {
    const doc = full()
    const [rectangle, , polygon] = doc.records.markups
    expect(markupExtent(rectangle)).toEqual({ minX: 85, minY: 46, maxX: 115, maxY: 54 })
    expect(markupExtent(polygon)).toEqual({ minX: 10, minY: 10, maxX: 30, maxY: 14 })
    const moved = transformedMarkup(rectangle, translation({ x: 5, y: -6 }))
    if (moved.kind !== 'link' || moved.geometry.shape === 'polygon') throw new Error('kind')
    expect(moved.geometry.box.center).toEqual({ x: 105, y: 44 })
    // The target view stays where it is.
    expect(moved.geometry.action).toEqual(
      (rectangle as Extract<PdfMarkup, { kind: 'link' }>).geometry.action,
    )
    const drawing = markupDrawing(rectangle)
    expect(drawing.fills).toEqual([])
    expect(drawing.strokes).toEqual([])
    expect(drawing.boxes).toHaveLength(1)
    expect(drawing.outline).toHaveLength(1)
  })

  it('drops the run tags from copies', () => {
    const doc = full()
    const copy = copiedMarkup(doc.records.markups[2], { newId: () => 'copy-1', now: AT })
    const cloudCopy = copiedMarkup(doc.records.markups[6], { newId: () => 'copy-2', now: AT })
    expect(copy.generated).toBeUndefined()
    expect(cloudCopy.compare).toBeUndefined()
  })

  it('leaves links out of the exported markups', () => {
    const doc = full()
    const kinds = exportedMarkups(doc, doc.pages[0], {}).map((m) => m.kind)
    expect(kinds).toEqual(['cloud'])
  })

  it('seeds the Links and Compare layers once, with a free name', () => {
    const doc = document()
    doc.layers.push({ id: 'user', name: 'links', visible: false })
    expect(ensureLinksLayer(doc)).toBe(LINKS_LAYER_ID)
    expect(ensureLinksLayer(doc)).toBe(LINKS_LAYER_ID)
    expect(ensureCompareLayer(doc)).toBe(COMPARE_LAYER_ID)
    expect(doc.layers.slice(1)).toEqual([
      { id: 'user', name: 'links', visible: false },
      { id: LINKS_LAYER_ID, name: 'Links 2', visible: true },
      { id: COMPARE_LAYER_ID, name: 'Compare', visible: true },
    ])
    expect(pdfDocumentErrors(doc)).toEqual([])
  })

  it('maps older points by the similarity transform and finds an alignment by its pair', () => {
    const turned = { scale: 2, rotationDeg: 90, translateMm: { x: 10, y: 0 } }
    const mapped = applySimilarity(turned, { x: 1, y: 0 })
    expect(mapped.x).toBeCloseTo(10)
    expect(mapped.y).toBeCloseTo(2)
    const doc = full()
    const older = { documentId: 'older-doc', pageId: 'older-page' }
    expect(findPageAlignment(doc.records.pageAlignments, older, doc.pages[0].id)?.id).toBe('al-1')
    expect(findPageAlignment(doc.records.pageAlignments, older, doc.pages[1].id)).toBeUndefined()
  })
})
