/**
 * The callouts pass as Batch Link reads it: a whole word naming a sheet number exactly is a callout
 * anywhere in a line (Q1), callouts are matched against the set's other PDFs and page labels (LK3,
 * LK4) and keep where they resolved, and each has the box of its own characters (LK5);
 * `calloutReading` gives only current pages.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { textRun } from '../drawing/test-fixtures'
import type { SheetIndex } from '../drawing/title-block'
import { createPdfDocument } from '../model/factory'
import { configureDrawingIndex } from './cache'
import { calloutReading } from './callout-reading'
import { readCalloutCandidates, readCallouts } from './callout-resolver'
import { type CalloutKey, documentCalloutKeys, PASS_VERSIONS, sheetContext } from './passes'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const TITLE_BLOCK = box(780, 15, 900, 300)

/** A sheet index of the given numbers (null: none read), title blocks at the lower right. */
function sheetIndexOf(numbers: readonly (string | null)[]): SheetIndex {
  return {
    layouts: [],
    sheets: numbers.map((number, i) => ({
      pageId: `p${i + 1}`,
      number: i + 1,
      sheetNumber: number ? { text: number, boxMm: box(860, 95, 890, 110) } : null,
      title: null,
      scale: null,
      confidence: 'high' as const,
      titleBlockMm: TITLE_BLOCK,
    })),
  } as unknown as SheetIndex
}

const read = (runs: Parameters<typeof readCallouts>[0], keys: CalloutKey[] = []) =>
  readCallouts(runs, 0, sheetIndexOf(['A-101', 'A-201', 'A-501']), TITLE_BLOCK, keys)

describe('the callouts pass (LNK-1)', () => {
  it('takes any whole word naming a sheet number exactly, anywhere in a line (Q1)', () => {
    const callouts = read([
      textRun('REFER TO A-201 FOR FINISHES', 100, 400),
      textRun('SIM. 5/A-501 AND A-501/7', 100, 380),
      // Not whole words, or not exact: no callouts.
      textRun('A-1 A-1010 XA-101 A-101B A-101-2 A-10', 100, 360),
      // The sheet's own number in the title block is left out.
      textRun('A-101', 862, 100),
    ])
    expect(callouts.map((c) => [c.reference, c.sheet, c.detail, c.text])).toEqual([
      ['A-201', 'A-201', null, 'REFER TO A-201 FOR FINISHES'],
      ['5/A-501', 'A-501', '5', 'SIM. 5/A-501 AND A-501/7'],
      ['A-501/7', 'A-501', '7', 'SIM. 5/A-501 AND A-501/7'],
    ])
    expect(callouts[0].targets).toEqual([{ sheet: 'A-201' }])
    // Two callouts of one line have ids of their own.
    expect(new Set(callouts.map((c) => c.id)).size).toBe(3)
  })

  it('reads a bubble: the detail number stacked over the sheet number', () => {
    const height = 3
    const callouts = read([
      // A section bubble: "3" over "A-501".
      textRun('3', 102.7, 404, height),
      textRun('A-501', 100, 400, height),
      // A bare sheet number in the notes, nothing stacked on it: no detail.
      textRun('A-201', 300, 200, height),
      // A sentence over a number is not a bubble.
      textRun('4', 302, 304, height),
      textRun('SEE A-201', 300, 300, height),
    ])
    const bubble = callouts.find((c) => c.sheet === 'A-501')!
    expect([bubble.detail, bubble.reference, bubble.text]).toEqual(['3', '3/A-501', 'A-501'])
    // The hotspot covers both lines.
    const { center, heightMm, widthMm } = bubble.hotspot
    expect(center.y - heightMm / 2).toBeLessThanOrEqual(bubble.boxMm.minY + 1e-6)
    expect(center.y + heightMm / 2).toBeGreaterThan(bubble.boxMm.maxY + 2)
    expect(widthMm).toBeCloseTo(bubble.boxMm.maxX - bubble.boxMm.minX, 6)
    expect(callouts.filter((c) => c.sheet === 'A-201').map((c) => [c.text, c.detail])).toEqual([
      ['SEE A-201', null],
      ['A-201', null],
    ])
  })

  it('narrows the hotspot to the reference inside its line (LK5)', () => {
    const height = 3
    const [callout] = read([textRun('REFER TO A-201 FOR FINISHES', 100, 400, height)])
    // The fixture font: 0.45 of the height per character; "A-201" is characters 9 to 14.
    const char = 0.45 * height
    expect(callout.hotspot.rotationDeg).toBe(0)
    expect(callout.hotspot.center.x - callout.hotspot.widthMm / 2).toBeCloseTo(100 + 9 * char, 6)
    expect(callout.hotspot.widthMm).toBeCloseTo(5 * char, 6)
    // The line box stays the whole line.
    expect(callout.boxMm.maxX - callout.boxMm.minX).toBeGreaterThan(20 * char)
  })

  it('reads a whole-line reference with its detail and the loose form ("2.09")', () => {
    const callouts = readCallouts(
      [textRun('SEE 1/2.09', 100, 400), textRun('DETAIL 3 ON S4.01', 100, 380)],
      0,
      sheetIndexOf(['S2.09', 'A2.09', 'S4.01']),
      TITLE_BLOCK,
    )
    expect(callouts.map((c) => [c.reference, c.detail, c.targets.map((t) => t.sheet)])).toEqual([
      ['1/2.09', '1', ['S2.09', 'A2.09']],
      ['3 ON S4.01', '3', ['S4.01']],
    ])
  })

  it('matches the set’s other PDFs and page labels, keeping where each resolved (LK3, LK4)', () => {
    const keys: CalloutKey[] = [
      { sheet: 'S-201', documentId: 'struct' },
      { sheet: 'A-501', documentId: 'old-arch' },
      { sheet: 'SK-1', label: true },
      // A label with no digit names no callout (it is not of the sheet-number shape).
      { sheet: 'COVER', label: true },
    ]
    const callouts = read(
      [
        textRun('5/S-201', 100, 400),
        textRun('SEE A-501', 100, 380),
        textRun('sk-1', 100, 360),
        textRun('cover', 100, 340),
      ],
      keys,
    )
    expect(callouts.map((c) => [c.reference, c.targets])).toEqual([
      ['5/S-201', [{ sheet: 'S-201', documentId: 'struct' }]],
      ['A-501', [{ sheet: 'A-501' }, { sheet: 'A-501', documentId: 'old-arch' }]],
      ['sk-1', [{ sheet: 'SK-1', label: true }]],
    ])
    // Without the set's keys a structural sheet is no callout.
    expect(read([textRun('5/S-201', 100, 400)])).toEqual([])
  })

  it('takes labels of pages without a read sheet number as keys, never digits alone', () => {
    const index = sheetIndexOf(['A-101', null, null])
    expect(documentCalloutKeys(index, ['1', 'Cover', '3'])).toEqual([
      { sheet: 'Cover', label: true },
    ])
    expect(documentCalloutKeys(index, ['1', 'Cover', '3'], 'arch')).toEqual([
      { sheet: 'A-101', documentId: 'arch' },
      { sheet: 'Cover', documentId: 'arch', label: true },
    ])
    expect(documentCalloutKeys(null, ['A-1', ''], 'x')).toEqual([
      { sheet: 'A-1', documentId: 'x', label: true },
    ])
  })
})

describe('calloutReading (LNK-1, LK2)', () => {
  afterEach(() => {
    configureDrawingIndex(null)
  })

  it('resolves each indexed page’s raw callouts against the sheets and keys given', async () => {
    const ASSET = 'b'.repeat(64)
    const document = createPdfDocument({
      documentId: 'arch',
      name: 'Arch',
      assetId: ASSET,
      fileName: 'A.pdf',
      byteLength: 1,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 914,
        heightMm: 610,
        rotation: 0 as const,
      })),
    })
    const store = memoryDrawingIndexStore()
    configureDrawingIndex(store)
    const index = sheetIndexOf(['A-101', 'A-201'])
    const key = (sourceIndex: number, pass: 'sheet' | 'callouts') => ({
      assetId: ASSET,
      sourceIndex,
      pass,
      passVersion: PASS_VERSIONS[pass],
    })
    const context = sheetContext(ASSET, document.pages)
    for (const [i, sheet] of index.sheets.entries()) {
      const { pageId: _p, number: _n, ...stored } = sheet
      await store.put(key(i, 'sheet'), { context, sheet: stored, layout: null })
    }
    const setKeys: CalloutKey[] = [{ sheet: 'S-201', documentId: 'struct' }]
    await store.put(
      key(0, 'callouts'),
      readCalloutCandidates([textRun('SEE A-201', 100, 400), textRun('5/S-201', 100, 380)], 0),
    )
    // Page 2 has no callouts entry: not indexed.
    const reading = await calloutReading(document, setKeys)
    const [p1, p2] = document.pages.map((page) => page.id)
    expect([...reading.sheetNumbers]).toEqual([
      [p1, 'A-101'],
      [p2, 'A-201'],
    ])
    expect([...reading.callouts.keys()]).toEqual([p1])
    expect(reading.callouts.get(p1)?.map((c) => [c.reference, c.targets])).toEqual([
      ['A-201', [{ sheet: 'A-201' }]],
      ['5/S-201', [{ sheet: 'S-201', documentId: 'struct' }]],
    ])
    // Without the set's keys the same entry gives the document's own callouts only.
    const own = await calloutReading(document, [])
    expect(own.callouts.get(p1)?.map((c) => c.reference)).toEqual(['A-201'])
  })
})

describe('sheet numbers written with a space (A 223 for A223)', () => {
  it('names the sheet in a line, alone and in a bubble', () => {
    const callouts = readCallouts(
      [
        textRun('SEE SHEET A 223', 100, 400),
        textRun('REFER TO A 401 FOR FINISHES', 100, 360),
        // A bubble: "1" over "A 402".
        textRun('1', 302, 206),
        textRun('A 402', 300, 200),
      ],
      0,
      sheetIndexOf(['A202', 'A223', 'A401', 'A402']),
      TITLE_BLOCK,
    )
    expect(callouts.map((c) => [c.reference, c.detail, c.targets.map((t) => t.sheet)])).toEqual([
      ['A 223', null, ['A223']],
      ['A 401', null, ['A401']],
      ['1/A 402', '1', ['A402']],
    ])
  })
})
