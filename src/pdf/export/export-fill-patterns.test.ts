/**
 * Fill patterns in exported files: the hatch written as vector lines into a closed markup's
 * appearance stream between its fill and its border, clipped to the outline (`W*`), in the page's
 * user space (box origin, `UserUnit`, a turned page), holes left open, a too-dense pattern as a
 * tint; the same lines in a flattened page; Areas, sized count footprints and exported zones; and
 * the round trip through `/AuxxData`, also after another app edited the annotation.
 */
import {
  decodePDFRawStream,
  degrees,
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import type { PdfPageFrame } from '../../integrations/pdf/page-geometry'
import { pageSizeMm } from '../../integrations/pdf/page-geometry'
import { materializeMeasurement } from '../commands/measurement-types'
import { testMarkup } from '../commands/test-fixtures'
import {
  auxxAssetBytes,
  auxxFixtureDocument,
  auxxSourcePdf,
  auxxTestFonts,
  reopen,
  saveWithAuxx,
} from '../import/auxx-test-fixtures'
import { fillPatternGeometry } from '../markups/geometry/fill-pattern'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfFillPattern, PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { markupAppearance, measureDrawingAppearance } from './appearance'
import { exportPdfWithMarkups } from './export-pdf'
import { FILL_PATTERN_EXPORT } from './fill-pattern'
import { measurementDrawing } from './measurement-drawing'
import { pageSpace, pdfLibPageFrame } from './page-space'
import { zoneExportMarkups } from './zones'

const N = PDFName.of
const NOW = new Date('2026-10-26T12:00:00.000Z')

const HATCH: PdfFillPattern = {
  pattern: 'diagonal',
  color: '#ff0000',
  spacingMm: 3,
  angleDeg: 45,
  units: 'paper',
}

const A4: PdfPageFrame = { view: [0, 0, 595.28, 841.89], userUnit: 1 }
/** A page off the origin with `UserUnit` 2. */
const OFFSET: PdfPageFrame = { view: [100, 200, 400, 600], userUnit: 2 }

const square = (x: number, y: number, size: number): Point2[] => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

function polygon(points: Point2[], pattern: PdfFillPattern | null = HATCH, id = 'poly') {
  const markup = testMarkup('polygon', { points }, id, 'page-a')
  markup.style.fillColor = '#cccccc'
  if (pattern) markup.style.fillPattern = pattern
  return markup
}

const noFonts = () => Promise.reject(new Error('No text expected'))

/** The decoded text of a content or form stream. */
function contentOf(stream: unknown): string {
  if (stream instanceof PDFContentStream)
    return new TextDecoder('latin1').decode(stream.getUnencodedContents())
  if (stream instanceof PDFRawStream)
    return new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode())
  throw new Error('Not a stream')
}

/** What a form XObject draws, and its resources. */
function formOf(doc: PDFDocument, ref: PDFRef): { content: string; resources: PDFDict } {
  const stream = doc.context.lookup(ref) as PDFContentStream | PDFRawStream
  return { content: contentOf(stream), resources: stream.dict.lookup(N('Resources'), PDFDict) }
}

/** The hatch part of a stream: from the pattern's clip (`W*`) to the `Q` closing it. */
function hatchOf(content: string): string {
  const start = content.indexOf('W*')
  if (start < 0) return ''
  return content.slice(start, content.indexOf('\nQ', start))
}

/** The segments of a hatch section (`x y m x y l`), user space. */
function segmentsOf(hatch: string): [Point2, Point2][] {
  return [...hatch.matchAll(/(-?[\d.]+) (-?[\d.]+) m\n(-?[\d.]+) (-?[\d.]+) l/g)].map((m) => [
    { x: Number(m[1]), y: Number(m[2]) },
    { x: Number(m[3]), y: Number(m[4]) },
  ])
}

/** The expected user-space segments of `pattern` over `rings` under `frame`. */
function expectedSegments(
  rings: Point2[][],
  pattern: PdfFillPattern,
  frame: PdfPageFrame,
): [Point2, Point2][] {
  const geometry = fillPatternGeometry(rings, pattern)
  if (geometry.kind !== 'hatch') throw new Error(geometry.kind)
  const space = pageSpace(frame)
  const out: [Point2, Point2][] = []
  for (let i = 0; i + 1 < geometry.pairs.length; i += 2)
    out.push([space.toUser(geometry.pairs[i]), space.toUser(geometry.pairs[i + 1])])
  return out
}

/** Whether every segment matches the expected one, in order, to the written precision. */
function sameSegments(actual: [Point2, Point2][], expected: [Point2, Point2][]) {
  expect(actual.length).toBe(expected.length)
  const tolerance = 10 ** -FILL_PATTERN_EXPORT.decimals
  actual.forEach(([a, b], index) => {
    const [ea, eb] = expected[index]
    for (const [p, e] of [
      [a, ea],
      [b, eb],
    ] as const) {
      expect(Math.abs(p.x - e.x)).toBeLessThanOrEqual(tolerance)
      expect(Math.abs(p.y - e.y)).toBeLessThanOrEqual(tolerance)
    }
  })
}

function insideRing(ring: readonly Point2[], p: Point2): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}

describe('fill patterns in appearance streams (FP-3)', () => {
  it('draws the clipped hatch between the fill and the border, in the pattern color', async () => {
    const doc = await PDFDocument.create()
    const ring = square(20, 30, 40)
    const { ref } = await markupAppearance(doc, polygon(ring), pageSpace(A4), noFonts)
    const { content } = formOf(doc, ref)
    const hatch = hatchOf(content)
    expect(hatch).not.toBe('')
    // Fill (`f`) first, then the clipped hatch, then the border (`S` after `Q`).
    const fillAt = content.indexOf('\nf\n')
    const clipAt = content.indexOf('W*')
    expect(fillAt).toBeGreaterThan(0)
    expect(clipAt).toBeGreaterThan(fillAt)
    expect(content.indexOf('\nS\n', content.indexOf('\nQ', clipAt))).toBeGreaterThan(clipAt)
    expect(hatch).toContain('1 0 0 RG')
    sameSegments(segmentsOf(hatch), expectedSegments([ring], HATCH, A4))
    // Every endpoint lies on or inside the outline (user space = page mm × 72/25.4 here).
    const outline = ring.map((p) => pageSpace(A4).toUser(p))
    for (const [a, b] of segmentsOf(hatch)) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      expect(insideRing(outline, mid)).toBe(true)
    }
  })

  it('writes nothing for a markup without a pattern, or a kind that draws none', async () => {
    const doc = await PDFDocument.create()
    const plain = await markupAppearance(
      doc,
      polygon(square(0, 0, 10), null),
      pageSpace(A4),
      noFonts,
    )
    expect(formOf(doc, plain.ref).content).not.toContain('W*')
    const line = testMarkup(
      'polyline',
      {
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 20 },
        ],
      },
      'pl',
      'page-a',
    )
    line.style.fillPattern = HATCH
    const drawn = await markupAppearance(doc, line, pageSpace(A4), noFonts)
    expect(formOf(doc, drawn.ref).content).not.toContain('W*')
  })

  it('maps page mm to user space on a page off the origin with a UserUnit', async () => {
    const doc = await PDFDocument.create()
    const ring = square(10, 10, 30)
    const { ref } = await markupAppearance(doc, polygon(ring), pageSpace(OFFSET), noFonts)
    sameSegments(
      segmentsOf(hatchOf(formOf(doc, ref).content)),
      expectedSegments([ring], HATCH, OFFSET),
    )
  })

  it('clips an ellipse to its true curves and keeps dots round-capped', async () => {
    const doc = await PDFDocument.create()
    const ellipse = testMarkup(
      'ellipse',
      {
        box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
        cloudy: false,
        arcLengthMm: 6,
      },
      'el',
      'page-a',
    )
    ellipse.style.fillColor = '#cccccc'
    ellipse.style.fillPattern = { ...HATCH, pattern: 'dots', angleDeg: 0 }
    const { ref } = await markupAppearance(doc, ellipse, pageSpace(A4), noFonts)
    const content = formOf(doc, ref).content
    const clip = content.slice(
      content.indexOf('\nq\n', content.indexOf('\nf\n')),
      content.indexOf('W*'),
    )
    // The clip path is the ellipse's Béziers, not its flattened ring.
    expect(clip.match(/ c\n/g)?.length).toBe(4)
    const hatch = hatchOf(content)
    expect(hatch).toContain('1 J')
    expect(segmentsOf(hatch).length).toBeGreaterThan(10)
  })

  it('leaves the holes of an Area open', async () => {
    const document = auxxFixtureDocument()
    const area = document.records.markups.find((m) => m.id === 'm-area') as PdfMeasurementMarkup
    const outer = square(40, 40, 60)
    const hole = square(60, 60, 20)
    area.geometry = { loops: [outer, hole] } as never
    area.style.fillPattern = HATCH
    const drawing = measurementDrawing(area, measureValue(document, area))
    expect(drawing.patterns).toEqual([{ rings: [outer, hole], pattern: HATCH }])
    drawing.texts = []
    const doc = await PDFDocument.create()
    const { ref } = await measureDrawingAppearance(doc, drawing, area.style, pageSpace(A4), noFonts)
    const segments = segmentsOf(hatchOf(formOf(doc, ref).content))
    sameSegments(segments, expectedSegments([outer, hole], HATCH, A4))
    const userHole = hole.map((p) => pageSpace(A4).toUser(p))
    const userOuter = outer.map((p) => pageSpace(A4).toUser(p))
    for (const [a, b] of segments) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      expect(insideRing(userOuter, mid)).toBe(true)
      expect(insideRing(userHole, mid)).toBe(false)
    }
  })

  it('writes a pattern too dense for the element limit as a tint at its coverage', async () => {
    const doc = await PDFDocument.create()
    const dense: PdfFillPattern = { ...HATCH, pattern: 'dots', spacingMm: 0.5, angleDeg: 0 }
    const markup = polygon(square(0, 0, 200), dense)
    markup.style.opacity = 0.5
    const { ref } = await markupAppearance(doc, markup, pageSpace(A4), noFonts)
    const { content, resources } = formOf(doc, ref)
    expect(content).not.toContain('W*')
    expect(content).toContain('/GSP gs')
    expect(content).toContain('f*')
    const states = resources.lookup(N('ExtGState'), PDFDict)
    const tint = states.lookup(N('GSP'), PDFDict)
    const ca = (tint.lookup(N('ca')) as PDFNumber).asNumber()
    expect(ca).toBeGreaterThan(0)
    expect(ca).toBeLessThan(0.5)
    // The markup's own opacity state stays.
    expect(states.has(N('GS0'))).toBe(true)
  })

  it('draws each sized count footprint with its pattern', async () => {
    const drawing = measurementDrawing(
      {
        ...(auxxFixtureDocument().records.markups.find((m) => m.id === 'm-count') as PdfMarkup),
        style: { ...polygon([]).style, fillPattern: HATCH },
      } as PdfMeasurementMarkup,
      measureValue(
        auxxFixtureDocument(),
        auxxFixtureDocument().records.markups.find(
          (m) => m.id === 'm-count',
        ) as PdfMeasurementMarkup,
      ),
      {
        outlines: [
          { kind: 'polygon', points: square(10, 10, 20) },
          { kind: 'circle', center: { x: 60, y: 20 }, radiusMm: 10 },
          null,
        ],
      } as never,
    )
    expect(drawing.patterns?.length).toBe(2)
  })

  it('carries a zone pattern onto its exported polygon', () => {
    const document = auxxFixtureDocument()
    const zone = document.records.markups.find((m) => m.id === 'm-zone') as PdfMarkup
    zone.style.fillPattern = HATCH
    const [exported] = zoneExportMarkups(document, 'page-a', NOW.toISOString())
    expect(exported.style.fillPattern).toEqual(HATCH)
  })
})

/** A two-page file: A4, and a page turned 90° with its media box off the origin and `UserUnit` 2. */
async function turnedSource(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.addPage([595.28, 841.89])
  const turned = pdf.addPage([300, 400])
  turned.setMediaBox(100, 200, 300, 400)
  turned.setRotation(degrees(90))
  turned.node.set(N('UserUnit'), PDFNumber.of(2))
  return pdf.save()
}

function turnedDocument(markups: PdfMarkup[]): PdfDocument {
  const frames: PdfPageFrame[] = [A4, OFFSET]
  const document = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Plans.pdf',
    byteLength: 1,
    pageCount: 2,
    pages: frames.map((frame, sourceIndex) => ({
      sourceIndex,
      ...pageSizeMm(frame),
      rotation: sourceIndex === 1 ? 90 : 0,
    })),
    documentId: 'doc',
  })
  document.pages[0].id = 'page-a'
  document.pages[1].id = 'page-b'
  document.records.markups = markups
  return document
}

function annotationsOf(pdf: PDFDocument, pageIndex: number): PDFDict[] {
  const annots = pdf.getPage(pageIndex).node.lookup(N('Annots'))
  if (!(annots instanceof PDFArray)) return []
  return annots.asArray().map((entry) => pdf.context.lookup(entry as PDFRef, PDFDict))
}

describe('fill patterns in exported files (FP-3)', () => {
  const ring = square(20, 20, 50)

  it('writes the hatch in the annotation appearance of a turned page, /IC the background', async () => {
    const markup = polygon(ring)
    markup.pageId = 'page-b'
    const bytes = await exportPdfWithMarkups(turnedDocument([markup]), await turnedSource(), {
      mode: 'annotations',
      fonts: auxxTestFonts,
      now: NOW,
    })
    const pdf = await PDFDocument.load(bytes)
    const [annot] = annotationsOf(pdf, 1)
    const ic = annot
      .lookup(N('IC'), PDFArray)
      .asArray()
      .map((v) => (v as PDFNumber).asNumber())
    expect(ic.map((v) => Math.round(v * 255))).toEqual([204, 204, 204])
    const appearance = annot.lookup(N('AP'), PDFDict).lookup(N('N')) as PDFRawStream
    const frame = pdfLibPageFrame(pdf.getPage(1))
    expect(frame).toEqual(OFFSET)
    sameSegments(segmentsOf(hatchOf(contentOf(appearance))), expectedSegments([ring], HATCH, frame))
  })

  it('draws the same hatch into a flattened page', async () => {
    const bytes = await exportPdfWithMarkups(
      turnedDocument([polygon(ring)]),
      await turnedSource(),
      {
        mode: 'flattened',
        fonts: auxxTestFonts,
        now: NOW,
      },
    )
    const pdf = await PDFDocument.load(bytes)
    expect(annotationsOf(pdf, 0)).toEqual([])
    const xobjects = pdf.getPage(0).node.Resources()!.lookup(N('XObject'), PDFDict)
    const forms = xobjects.values().map((ref) => contentOf(pdf.context.lookup(ref as PDFRef)))
    const hatched = forms.filter((content) => content.includes('W*'))
    expect(hatched.length).toBe(1)
    sameSegments(segmentsOf(hatchOf(hatched[0])), expectedSegments([ring], HATCH, A4))
  })
})

describe('fill patterns through /AuxxData (FP-3)', () => {
  /** The fixture with a hatched polygon and a hatched Slab condition (its Area materialized). */
  function hatchedFixture(): PdfDocument {
    const document = auxxFixtureDocument()
    const poly = document.records.markups.find((m) => m.id === 'm-polygon')!
    poly.style.fillColor = '#cccccc'
    poly.style.fillPattern = HATCH
    const slab = document.records.measurementTypes.find((t) => t.id === 'cond-slab')!
    slab.style = { ...slab.style, fillPattern: { ...HATCH, pattern: 'concrete', angleDeg: 0 } }
    const area = document.records.markups.find((m) => m.id === 'm-area') as PdfMeasurementMarkup
    materializeMeasurement(document, area)
    return document
  }

  it('reopens with the same fill patterns', async () => {
    const document = hatchedFixture()
    const bytes = await saveWithAuxx(document, await auxxSourcePdf())
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    const byId = new Map(outcome.document.records.markups.map((m) => [m.id, m]))
    expect(byId.get('m-polygon')!.style.fillPattern).toEqual(HATCH)
    expect(byId.get('m-area')!.style.fillPattern).toEqual({
      ...HATCH,
      pattern: 'concrete',
      angleDeg: 0,
    })
    const slab = outcome.document.records.measurementTypes.find((t) => t.id === 'cond-slab')!
    expect(slab.style.fillPattern?.pattern).toBe('concrete')
  })

  it('keeps the pattern of an annotation another app edited', async () => {
    const saved = await saveWithAuxx(hatchedFixture(), await auxxSourcePdf())
    const pdf = await PDFDocument.load(saved, { updateMetadata: false })
    const auxxId = (dict: PDFDict) => {
      const value = dict.lookup(N('AuxxId'))
      return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null
    }
    const poly = annotationsOf(pdf, 0).find((dict) => auxxId(dict) === 'm-polygon')!
    poly.set(N('C'), pdf.context.obj([0, 0, 1]))
    poly.set(N('M'), PDFString.of('D:20261027090000Z'))
    const outcome = await reopen(await pdf.save())
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    const markup = outcome.document.records.markups.find((m) => m.id === 'm-polygon')!
    expect(markup.style.strokeColor).toBe('#0000ff')
    expect(markup.style.fillPattern).toEqual(HATCH)
  })

  it('exports the hatch of a reopened file again', async () => {
    const source = await auxxSourcePdf()
    const bytes = await saveWithAuxx(hatchedFixture(), source)
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    const again = await exportPdfWithMarkups(outcome.document, source, {
      mode: 'annotations',
      fonts: auxxTestFonts,
      assetBytes: auxxAssetBytes(source),
      now: NOW,
    })
    const pdf = await PDFDocument.load(again)
    const hatched = annotationsOf(pdf, 0).filter((dict) => {
      const n = dict.lookup(N('AP'))
      if (!(n instanceof PDFDict)) return false
      const stream = n.lookup(N('N'))
      return stream instanceof PDFRawStream && contentOf(stream).includes('W*')
    })
    // The polygon and the Area.
    expect(hatched.length).toBe(2)
  })
})
