import { describe, expect, it } from 'vitest'
import type { DrawingView } from '../drawing/views'
import { scaleOfText } from '../drawing/title-block'
import { setScaleMutation } from '../commands/calibrations'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setPageScalesMutation } from '../commands/scale-pages'
import { createPdfDocument, defaultMeasureFormat } from '../model/factory'
import {
  detectedScaleEntries,
  detectScaleRows,
  INDEXING_NOTE,
  NONE_FOUND_NOTE,
  type PdfDetectedMatch,
  pageScaleMatches,
  scalesFoundNote,
} from './detect-scales'
import { pageScaleOf } from './regions'

const view = (scale: string): DrawingView =>
  ({
    id: 'v1',
    number: '5',
    title: 'DETAIL',
    scale: { ...scaleOfText(scale), source: 'view', boxMm: null },
  }) as DrawingView

/** Five pages: ARCH D sheets, one Tabloid (an ARCH D reduced to half), one calibrated. */
function sheetSet(): PdfHistory {
  const sizes = [
    [914.4, 609.6],
    [914.4, 609.6],
    [914.4, 609.6],
    [431.8, 279.4],
    [914.4, 609.6],
  ]
  const document = createPdfDocument({
    assetId: 'd'.repeat(64),
    fileName: 'Set.pdf',
    byteLength: 10,
    pageCount: sizes.length,
    pages: sizes.map(([widthMm, heightMm], index) => ({
      sourceIndex: index,
      widthMm,
      heightMm,
      rotation: 0 as const,
    })),
    documentId: 'set-2',
  })
  document.pages.forEach((page, index) => {
    page.id = `p${index + 1}`
    page.label = `A-${index + 1}`
  })
  return new PdfHistory(document)
}

/** Each page's sheet scale and view scales, as the drawing index reads them. */
const SCALES: Record<string, { sheet: string; views: string[] }> = {
  p1: { sheet: 'SCALE: 1/4" = 1\'-0"', views: [] },
  p2: { sheet: 'SCALE: 1/8" = 1\'-0"', views: ['1-1/2" = 1\'-0"'] },
  p3: { sheet: 'NOT TO SCALE', views: [] },
  p4: { sheet: 'SCALE: 1/4" = 1\'-0"', views: [] },
  p5: { sheet: 'SCALE: 1/2" = 1\'-0"', views: [] },
}

const found = (): Map<string, PdfDetectedMatch[]> =>
  new Map(
    Object.entries(SCALES).map(([pageId, { sheet, views }]) => [
      pageId,
      pageScaleMatches({ sheetScale: scaleOfText(sheet), views: views.map(view) }),
    ]),
  )

describe('Detect scales', () => {
  it('ticks one match, leaves several, none and calibrated pages unticked, warns on reduced', () => {
    const history = sheetSet()
    runPdfCommand(
      history,
      setScaleMutation({ kind: 'page' }, ['p5'], {
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      }),
    )
    const rows = detectScaleRows(history.document, ['p1', 'p2', 'p3', 'p4', 'p5'], found())
    expect(rows.map((row) => [row.pageId, row.ticked, row.note, row.matches.length])).toEqual([
      ['p1', true, null, 1],
      ['p2', false, scalesFoundNote(2), 2],
      ['p3', false, NONE_FOUND_NOTE, 0],
      ['p4', true, null, 1],
      ['p5', false, null, 1],
    ])
    expect(rows[1].choice).toEqual({ kind: 'match', index: 0 })
    expect(rows[2].choice).toEqual({ kind: 'none' })
    expect(rows[4].current).toBe('1/4″ = 1′-0″')
    expect(rows[3].reducedWarning).toMatch(/A-4 looks reduced to 50 %/)
    expect(rows[0].reducedWarning).toBeNull()
  })

  it('shows pages the index has not read as Indexing, unticked', () => {
    const history = sheetSet()
    const rows = detectScaleRows(history.document, ['p1'], found(), undefined, new Set(['p1']))
    expect([rows[0].ticked, rows[0].note, rows[0].indexing]).toEqual([false, INDEXING_NOTE, true])
    expect(
      found()
        .get('p2')
        ?.map((match) => match.notes),
    ).toEqual([['sheet scale'], ['view 5: DETAIL']])
  })

  it('applies the ticked rows as page scales in one undo step', () => {
    const history = sheetSet()
    const rows = detectScaleRows(history.document, ['p1', 'p2', 'p3', 'p4'], found())
    rows[1] = { ...rows[1], ticked: true, choice: { kind: 'match', index: 1 } }
    rows[2] = { ...rows[2], ticked: true, choice: { kind: 'custom', text: '1:50' } }
    const entries = detectedScaleEntries(history.document, rows)
    expect(entries.ok).toBe(true)
    if (!entries.ok) return
    expect(entries.entries.map((entry) => [entry.pageId, entry.scale.ratio])).toEqual([
      ['p1', 48],
      ['p2', 8],
      ['p3', 50],
      ['p4', 48],
    ])
    expect(runPdfCommand(history, setPageScalesMutation(entries.entries)).status).toBe('committed')
    expect(pageScaleOf(history.document, 'p3')?.ratio).toBe(50)
    history.undo()
    expect(history.document.records.calibrations).toEqual([])
  })

  it('refuses a typed scale it cannot read and skips No change', () => {
    const history = sheetSet()
    const rows = detectScaleRows(history.document, ['p1', 'p3'], found())
    rows[0] = { ...rows[0], choice: { kind: 'none' } }
    rows[1] = { ...rows[1], ticked: true, choice: { kind: 'custom', text: 'big' } }
    const entries = detectedScaleEntries(history.document, rows)
    expect(entries.ok).toBe(false)
    rows[1] = { ...rows[1], ticked: false }
    expect(detectedScaleEntries(history.document, rows)).toEqual({ ok: true, entries: [] })
  })
})
