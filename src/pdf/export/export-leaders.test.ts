/**
 * Export of several leaders: `/CL` from the first leader, every leader drawn in the appearance (and
 * in a flattened page), `/Rect` holding them all, `/RD` insetting it to the box so a reader finds
 * the box again, a text box with leaders as a callout with its subject, and Bluebeam's `/LES`
 * written back on an edited imported callout.
 */
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFNumber,
  PDFRawStream,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { type PdfRawAnnotationFile, readPdfAnnotations } from '../../integrations/pdf/annotations'
import { pageMmToUserSpace } from '../../integrations/pdf/page-geometry'
import { testMarkup } from '../commands/test-fixtures'
import { importPdfAnnotations } from '../import'
import {
  auxxAssetBytes,
  auxxFixtureDocument,
  auxxSourcePdf,
  auxxTestFonts,
} from '../import/auxx-test-fixtures'
import { mapAnnotation } from '../import/markups'
import { importDocument, sequentialIds } from '../import/test-fixtures'
import { leaderLines, withFrameBox } from '../markups/geometry/leaders'
import type { PdfDocument } from '../model/document'
import {
  type PdfLeaderBranch,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfTextFrameGeometry,
  plainTextFrame,
} from '../model/markup'
import { exportPdfWithMarkups } from './export-pdf'
import type { PdfMarkupExportOptions } from './options'

const N = PDFName.of
const NOW = new Date('2026-10-20T12:00:00.000Z')

/** A box on page A (A4, unturned, origin at 0). */
const BOX: PdfMarkupBox = { center: { x: 100, y: 200 }, widthMm: 40, heightMm: 16, rotationDeg: 0 }

/** Three branches, four tips: two on the right sharing a knee, one below, one on the left. */
const LEADERS: PdfLeaderBranch[] = [
  {
    side: 'right',
    knee: { x: 126, y: 200 },
    tips: [
      { x: 150, y: 190 },
      { x: 150, y: 215 },
    ],
  },
  { side: 'bottom', knee: { x: 100, y: 186 }, tips: [{ x: 90, y: 160 }] },
  { side: 'left', knee: { x: 74, y: 200 }, tips: [{ x: 60, y: 230 }] },
]

function framed(kind: 'callout' | 'text-box', id: string, leaders = LEADERS): PdfMarkup {
  return testMarkup(
    kind,
    { box: BOX, ...plainTextFrame('Pour Monday'), leaders: structuredClone(leaders) },
    id,
    'page-a',
  )
}

/** The fixture document of the Auxx data tests with `markups` only, on page A. */
function documentWith(markups: PdfMarkup[]): PdfDocument {
  const document = auxxFixtureDocument()
  document.records.markups = markups
  return document
}

async function exported(
  markups: PdfMarkup[],
  options: Partial<PdfMarkupExportOptions> = {},
): Promise<Uint8Array> {
  const source = await auxxSourcePdf()
  return exportPdfWithMarkups(documentWith(markups), source, {
    mode: 'annotations',
    fonts: auxxTestFonts,
    assetBytes: auxxAssetBytes(source),
    now: NOW,
    ...options,
  })
}

const A4 = { view: [0, 0, 595.28, 841.89], userUnit: 1 }
const user = (p: Point2) => pageMmToUserSpace(A4 as never, p)

/** The first page's annotation dictionary with `/NM` `nm`. */
async function annotationDict(bytes: Uint8Array, nm: string): Promise<PDFDict> {
  const pdf = await PDFDocument.load(bytes)
  const annots = pdf.getPage(0).node.lookup(N('Annots'), PDFArray)
  for (const entry of annots.asArray()) {
    const dict = pdf.context.lookup(entry as PDFRef, PDFDict)
    const value = dict.lookup(N('NM'))
    if (value instanceof PDFString && value.decodeText() === nm) return dict
  }
  throw new Error(`No annotation ${nm}`)
}

const numbers = (dict: PDFDict, key: string) =>
  dict
    .lookup(N(key), PDFArray)
    .asArray()
    .map((v) => (v as PDFNumber).asNumber())

/** Every point a content stream moves or draws a line to (`x y m`, `x y l`), user space. */
function pathPoints(stream: PDFRawStream): Point2[] {
  const content = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode())
  return [...content.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+[ml]\b/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }))
}

/** The annotation's normal appearance stream. */
function normalAppearance(dict: PDFDict): PDFRawStream {
  const stream = dict.lookup(N('AP'), PDFDict).lookup(N('N'))
  if (!(stream instanceof PDFRawStream)) throw new Error('No normal appearance')
  return stream
}

/** Whether `points` holds every one of `expected` (user space, to 0.01 pt). */
const holdsAll = (points: readonly Point2[], expected: readonly Point2[]) =>
  expected.every((e) =>
    points.some((p) => Math.abs(p.x - e.x) < 0.01 && Math.abs(p.y - e.y) < 0.01),
  )

const allTips = (leaders: readonly PdfLeaderBranch[]) => leaders.flatMap((b) => b.tips)
const allKnees = (leaders: readonly PdfLeaderBranch[]) => leaders.map((b) => b.knee)

const mapped = (file: PdfRawAnnotationFile, nm: string) => {
  const raw = file.pages[0].annotations.find((a) => a.nm === nm)
  if (!raw) throw new Error(nm)
  const result = mapAnnotation(raw)
  if (!('mapped' in result)) throw new Error(`${nm} kept: ${result.kept}`)
  return result.mapped
}

describe('export of several leaders (LDR-3)', () => {
  it('writes the first leader as /CL, draws every leader and holds them all in /Rect', async () => {
    const bytes = await exported([framed('callout', 'm-callout')])
    const dict = await annotationDict(bytes, 'm-callout')
    expect(dict.lookup(N('IT'), PDFName).decodeText()).toBe('FreeTextCallout')
    expect(dict.lookup(N('LE'), PDFName).decodeText()).toBe('OpenArrow')
    // `/CL`: the first branch's first tip, its knee, the right side's midpoint.
    const cl = numbers(dict, 'CL')
    const expected = [{ x: 150, y: 190 }, LEADERS[0].knee, { x: 120, y: 200 }].map(user)
    expect(cl).toHaveLength(6)
    expected.forEach((p, i) => {
      expect(cl[2 * i]).toBeCloseTo(p.x, 3)
      expect(cl[2 * i + 1]).toBeCloseTo(p.y, 3)
    })
    // `/Rect` holds every knee and tip.
    const [x0, y0, x1, y1] = numbers(dict, 'Rect')
    for (const p of [...allTips(LEADERS), ...allKnees(LEADERS)].map(user)) {
      expect(p.x).toBeGreaterThan(x0)
      expect(p.x).toBeLessThan(x1)
      expect(p.y).toBeGreaterThan(y0)
      expect(p.y).toBeLessThan(y1)
    }
    // The appearance strokes every leader: every tip and knee is on its paths.
    const points = pathPoints(normalAppearance(dict))
    expect(holdsAll(points, [...allTips(LEADERS), ...allKnees(LEADERS)].map(user))).toBe(true)
    expect(leaderLines({ box: BOX, ...plainTextFrame(''), leaders: LEADERS })).toHaveLength(4)
  })

  it('insets /Rect to the box with /RD (Bluebeam order) so a reader finds the box again', async () => {
    const bytes = await exported([framed('callout', 'm-callout')])
    const dict = await annotationDict(bytes, 'm-callout')
    const [x0, y0, x1, y1] = numbers(dict, 'Rect')
    const [left, bottom, right, top] = numbers(dict, 'RD')
    const min = user({ x: 80, y: 192 })
    const max = user({ x: 120, y: 208 })
    expect(x0 + left).toBeCloseTo(min.x, 3)
    expect(y0 + bottom).toBeCloseTo(min.y, 3)
    expect(x1 - right).toBeCloseTo(max.x, 3)
    expect(y1 - top).toBeCloseTo(max.y, 3)
    // The PDF-4 mapping (a file edited elsewhere) reads the box and the first leader back.
    const read = mapped(await readPdfAnnotations(bytes), 'm-callout')
    if (read.kind !== 'callout') throw new Error(read.kind)
    const geometry = read.geometry as PdfTextFrameGeometry
    expect(geometry.box.center.x).toBeCloseTo(BOX.center.x, 3)
    expect(geometry.box.center.y).toBeCloseTo(BOX.center.y, 3)
    expect(geometry.box.widthMm).toBeCloseTo(BOX.widthMm, 3)
    expect(geometry.box.heightMm).toBeCloseTo(BOX.heightMm, 3)
    expect(geometry.leaders).toHaveLength(1)
    const [branch] = geometry.leaders
    expect(branch.side).toBe('right')
    expect(branch.knee.x).toBeCloseTo(126, 3)
    expect(branch.tips).toHaveLength(1)
    expect(branch.tips[0].x).toBeCloseTo(150, 3)
    expect(branch.tips[0].y).toBeCloseTo(190, 3)
  })

  it('writes a text box with leaders as a callout with its subject; it imports as a callout', async () => {
    const bytes = await exported([framed('text-box', 'm-box')])
    const dict = await annotationDict(bytes, 'm-box')
    expect(dict.lookup(N('IT'), PDFName).decodeText()).toBe('FreeTextCallout')
    expect(dict.lookup(N('Subj'), PDFString).decodeText()).toBe('Text Box')
    expect(numbers(dict, 'CL')).toHaveLength(6)
    expect(numbers(dict, 'RD')).toHaveLength(4)
    const points = pathPoints(normalAppearance(dict))
    expect(holdsAll(points, allTips(LEADERS).map(user))).toBe(true)
    // The kind follows the intent, the subject is kept (`/AuxxData` restores the kind).
    const read = mapped(await readPdfAnnotations(bytes), 'm-box')
    expect(read.kind).toBe('callout')
    expect(read.subject).toBe('Text Box')
  })

  it('draws every leader into a flattened page', async () => {
    const bytes = await exported([framed('callout', 'm-callout')], { mode: 'flattened' })
    const pdf = await PDFDocument.load(bytes)
    const page = pdf.getPage(0)
    expect(page.node.Annots()?.size() ?? 0).toBe(0)
    const xObjects = page.node.Resources()!.lookup(N('XObject'), PDFDict)
    const points = xObjects
      .entries()
      .map(([, ref]) => pdf.context.lookup(ref))
      .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
      .flatMap(pathPoints)
    expect(holdsAll(points, [...allTips(LEADERS), ...allKnees(LEADERS)].map(user))).toBe(true)
  })
})

describe("Bluebeam's /LES on export (Q6)", () => {
  /** A Bluebeam-style callout (keys as in the owner's formwork template) on an 11 × 17 page. */
  async function bluebeamCallout(): Promise<Uint8Array> {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([1224, 792])
    const { context } = pdf
    const form = context.formXObject([], { BBox: context.obj([814.2, 481.2, 950.2, 581.9]) })
    const ref = context.register(
      context.obj({
        Type: 'Annot',
        Subtype: 'FreeText',
        IT: 'FreeTextCallout',
        Rect: [814.2, 481.2, 950.2, 581.9],
        RD: [5, 81.6, 5, 5],
        CL: [855.1, 486.7, 882.2, 549.9, 882.2, 562.9],
        LE: 'OpenArrow',
        LES: 0.75,
        NM: PDFString.of('bb-callout'),
        Subj: PDFString.of('Callout'),
        Contents: PDFString.of('Shore at 4 ft'),
        DA: PDFString.of('0 0 0 rg /Helv 10 Tf'),
        P: page.ref,
        F: 4,
        C: [1, 0, 0],
        BS: { W: 1, S: 'S' },
        AP: { N: context.register(form) },
      } as never),
    )
    page.node.addAnnot(ref)
    return pdf.save()
  }

  it('keeps /LES as an imported key and writes it back on an edited callout', async () => {
    const source = await bluebeamCallout()
    const outcome = await importPdfAnnotations(
      importDocument(1),
      source,
      await readPdfAnnotations(source),
      { now: NOW, newId: sequentialIds('imp') },
    )
    const callout = outcome.document.records.markups.find((m) => m.imported?.nm === 'bb-callout')
    if (callout?.kind !== 'callout') throw new Error('No callout')
    expect(callout.geometry.leaders).toHaveLength(1)
    expect(callout.geometry.leaders[0].knee.y).toBeCloseTo(549.9 * (25.4 / 72), 1)
    expect(callout.geometry.leaderEnd).toBe('open')
    const box = {
      ...callout.geometry.box,
      center: { x: callout.geometry.box.center.x + 10, y: callout.geometry.box.center.y },
    }
    const moved: PdfMarkup = {
      ...callout,
      geometry: withFrameBox(callout.geometry, box),
      imported: { ...callout.imported!, editedSinceImport: true },
    }
    const document = { ...outcome.document, records: { ...outcome.document.records } }
    document.records.markups = document.records.markups.map((m) =>
      m.id === callout.id ? moved : m,
    )
    const bytes = await exportPdfWithMarkups(document, source, {
      mode: 'annotations',
      fonts: auxxTestFonts,
      now: NOW,
    })
    const written = (await readPdfAnnotations(bytes)).pages[0].annotations.find(
      (a) => a.nm === 'bb-callout',
    )!
    expect(written.serialized.LES).toBe('0.75')
    // Ours, not the source dictionary: the box moved.
    expect(written.rect!.minX).not.toBeCloseTo(814.2 * (25.4 / 72), 1)
  })
})
