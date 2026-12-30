/**
 * Several leaders through the Auxx data: a saved file reopens with every leader; a callout or text
 * box edited in another app keeps its kind, and keeps its leaders past `/CL` only while the file
 * still has its box and its first leader.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { testMarkup } from '../commands/test-fixtures'
import type { PdfLeaderBranch, PdfMarkup, PdfMarkupBox } from '../model/markup'
import { plainTextFrame } from '../model/markup'
import { changedMarkupsMessage } from './auxx-data'
import { auxxFixtureDocument, auxxSourcePdf, reopen, saveWithAuxx } from './auxx-test-fixtures'

const N = PDFName.of

const BOX: PdfMarkupBox = { center: { x: 100, y: 200 }, widthMm: 40, heightMm: 16, rotationDeg: 0 }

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
]

const framed = (kind: 'callout' | 'text-box', id: string, center = BOX.center): PdfMarkup =>
  testMarkup(
    kind,
    {
      box: { ...BOX, center },
      ...plainTextFrame('Pour Monday'),
      leaders: structuredClone(LEADERS).map((branch) => ({
        ...branch,
        knee: { x: branch.knee.x, y: branch.knee.y + center.y - BOX.center.y },
        tips: branch.tips.map((tip) => ({ x: tip.x, y: tip.y + center.y - BOX.center.y })),
      })),
    },
    id,
    'page-a',
  )

/** A callout and a text box with the same leaders (the box's 60 mm higher), saved with Auxx data. */
async function saved(): Promise<Uint8Array> {
  const document = auxxFixtureDocument()
  document.records.markups = [
    framed('callout', 'm-callout'),
    framed('text-box', 'm-box', { x: 100, y: 260 }),
  ]
  return saveWithAuxx(document, await auxxSourcePdf())
}

async function changed(bytes: Uint8Array, change: (pdf: PDFDocument) => void): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  change(pdf)
  return pdf.save()
}

function annotationOf(pdf: PDFDocument, id: string): PDFDict {
  const annots = pdf.getPage(0).node.lookup(N('Annots'), PDFArray)
  for (const entry of annots.asArray()) {
    const dict = pdf.context.lookup(entry as PDFRef, PDFDict)
    const value = dict.lookup(N('AuxxId'))
    if ((value instanceof PDFString || value instanceof PDFHexString) && value.decodeText() === id)
      return dict
  }
  throw new Error(`No annotation of ${id}`)
}

/** Adds `delta` (points) to the numbers of `key` at `indexes`. */
function shift(dict: PDFDict, key: string, indexes: number[], delta: number) {
  const array = dict.lookup(N(key), PDFArray)
  for (const i of indexes)
    array.set(i, PDFNumber.of((array.lookup(i) as PDFNumber).asNumber() + delta))
}

async function reopened(bytes: Uint8Array): Promise<Map<string, PdfMarkup>> {
  const outcome = await reopen(bytes)
  if (outcome.status !== 'restored') throw new Error(outcome.status)
  return new Map(outcome.document.records.markups.map((m) => [m.id, m]))
}

const leadersOf = (markup: PdfMarkup | undefined) =>
  markup && (markup.kind === 'callout' || markup.kind === 'text-box')
    ? markup.geometry.leaders
    : null

const tipCount = (leaders: readonly PdfLeaderBranch[] | null) =>
  (leaders ?? []).reduce((sum, branch) => sum + branch.tips.length, 0)

describe('several leaders through the Auxx data (LDR-3)', () => {
  it('reopens a saved file with every leader, kind and end', async () => {
    const outcome = await reopen(await saved())
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([])
    const byId = new Map(outcome.document.records.markups.map((m) => [m.id, m]))
    expect(leadersOf(byId.get('m-callout'))).toEqual(LEADERS)
    expect(byId.get('m-box')?.kind).toBe('text-box')
    expect(tipCount(leadersOf(byId.get('m-box')))).toBe(3)
  })

  it('keeps every leader and the kind when another app changed something else', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      for (const id of ['m-callout', 'm-box'])
        annotationOf(pdf, id).set(N('C'), pdf.context.obj([0, 0, 1]))
    })
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([changedMarkupsMessage(2)])
    const byId = new Map(outcome.document.records.markups.map((m) => [m.id, m]))
    const callout = byId.get('m-callout')!
    expect(callout.style.strokeColor).toBe('#0000ff')
    expect(leadersOf(callout)).toEqual(LEADERS)
    // A text box with leaders is written as a callout; it comes back a text box with them all.
    const box = byId.get('m-box')!
    expect(box.kind).toBe('text-box')
    expect(box.subject).toBe('Text Box')
    expect(tipCount(leadersOf(box))).toBe(3)
  })

  it("takes the file's leader alone when another app moved it", async () => {
    const bytes = await changed(await saved(), (pdf) => {
      shift(annotationOf(pdf, 'm-callout'), 'CL', [0], 20)
    })
    const byId = await reopened(bytes)
    const leaders = leadersOf(byId.get('m-callout'))!
    expect(leaders).toHaveLength(1)
    expect(leaders[0].tips).toHaveLength(1)
    expect(leaders[0].tips[0].x).toBeCloseTo(150 + 20 * (25.4 / 72), 1)
  })

  it("takes the file's leader alone when another app moved the box", async () => {
    const bytes = await changed(await saved(), (pdf) => {
      const dict = annotationOf(pdf, 'm-callout')
      // The box 10 pt to the right, the leader where it was.
      shift(dict, 'RD', [0], 10)
      shift(dict, 'RD', [2], -10)
    })
    const byId = await reopened(bytes)
    expect(tipCount(leadersOf(byId.get('m-callout')))).toBe(1)
  })

  it('keeps no leader when another app deleted it', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      annotationOf(pdf, 'm-callout').delete(N('CL'))
    })
    const byId = await reopened(bytes)
    expect(byId.get('m-callout')?.kind).toBe('callout')
    expect(leadersOf(byId.get('m-callout'))).toEqual([])
  })
})
