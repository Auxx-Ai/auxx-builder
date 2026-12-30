/**
 * Copy takeoff to similar sheets: the alignment (a saved sheet link, the shared grids, Paste
 * aligned), the copy in one undo step (chosen conditions or markups, already-there copies left out,
 * tied columns dropped, the scale carried), and the review of what differs on the target (edges off
 * the linework, openings on one sheet only, another scale).
 */
import { describe, expect, it } from 'vitest'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { setScaleMutation } from '../commands/calibrations'
import { DrawnPage } from '../drawing/test-fixtures'
import { createMeasurementMarkup, createPdfDocument, defaultMeasureFormat } from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { SheetCrossing } from '../project/sheet-links'
import {
  alignPages,
  type CopySheetDrawing,
  type CopyTakeoffSheets,
  copiedTakeoffMarkups,
  copyTakeoffMessage,
  lineLookup,
  pageTakeoffConditions,
  isCopyAlreadyThere,
  pastedTakeoffReviewInput,
  planCopyTakeoff,
  readCopyTakeoff,
  reviewPastedTakeoff,
  type CopyReviewItem,
} from './copy-takeoff'
import {
  copyClipboardOf,
  copyTakeoffLevelTargets,
  KEPT_PAPER_SIZE_NOTE,
  levelPastePlan,
  pasteReviewOffered,
  resolveLevelTargets,
} from './copy-takeoff-levels'
import { pastedMarkupsOnPage, pasteMarkupsMutation } from '../clipboard/clipboard'
import { pasteLevelsProject } from '../clipboard/test-fixtures'
import {
  COPY_REVIEW_TINTS,
  type CopyReviewState,
  copyReviewOverlayItems,
  currentCopyReviewItem,
} from './copy-takeoff-review-strip'

const PT = 72 / 25.4
const NOW = '2026-10-16T10:00:00.000Z'

let counter = 0
const newId = () => `new-${++counter}`

/** Three sheets of one size (B7, B6, B5), the takeoff on B7. */
function sheets(): PdfHistory {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Structural.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 400,
      heightMm: 300,
      rotation: 0 as const,
    })),
    documentId: 'doc-s',
  })
  document.pages.forEach((page, i) => {
    page.id = ['b7', 'b6', 'b5'][i]
    page.label = ['S2.B7', 'S2.B6', 'S2.B5'][i]
  })
  const areaType = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
  const deck = { ...structuredClone(areaType), id: 'type-deck', name: '12" Deck' }
  document.records.measurementTypes.push(deck)
  const countType = document.records.measurementTypes.find((t) => t.kind === 'measure-count')!
  const add = (markup: PdfMarkup) => document.records.markups.push(markup)
  // The slab with a shaft as its hole, a deck Area beside it, and three columns.
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'b7',
        typeId: areaType.id,
        author: 'Ann',
        at: NOW,
        geometry: {
          loops: [
            [
              { x: 50, y: 50 },
              { x: 150, y: 50 },
              { x: 150, y: 120 },
              { x: 50, y: 120 },
            ],
            [
              { x: 120, y: 60 },
              { x: 140, y: 60 },
              { x: 140, y: 80 },
              { x: 120, y: 80 },
            ],
          ],
        },
      },
      () => 'slab',
    ) as PdfMarkup,
  )
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'b7',
        typeId: 'type-deck',
        author: 'Ann',
        at: NOW,
        geometry: {
          loops: [
            [
              { x: 160, y: 50 },
              { x: 200, y: 50 },
              { x: 200, y: 90 },
              { x: 160, y: 90 },
            ],
          ],
        },
      },
      () => 'deck',
    ) as PdfMarkup,
  )
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'b7',
        typeId: countType.id,
        author: 'Ann',
        at: NOW,
        geometry: {
          points: [
            { x: 60, y: 60 },
            { x: 100, y: 60 },
            { x: 60, y: 110 },
          ],
        },
      },
      () => 'columns',
    ) as PdfMarkup,
  )
  // A dimension is no takeoff.
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-length',
        pageId: 'b7',
        author: 'Ann',
        at: NOW,
        geometry: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 2 },
      },
      () => 'dimension',
    ) as PdfMarkup,
  )
  return new PdfHistory(document)
}

/** Grid crossings 1–3 × A–C at 40 mm, moved by `dx`, `dy` mm, in PDF points. */
function crossings(dx = 0, dy = 0): SheetCrossing[] {
  const out: SheetCrossing[] = []
  for (const [i, n] of ['1', '2', '3'].entries())
    for (const [j, l] of ['A', 'B', 'C'].entries())
      out.push({
        at: [n, l],
        point: { x: (40 + i * 40 + dx) * PT, y: (40 + j * 40 + dy) * PT },
      })
  return out
}

/** A floor plan: the slab's walls (the right one at `rightX`), the deck box, and X'd shafts. */
function floor(
  options: { dx?: number; dy?: number; rightX?: number; shafts?: [number, number][] } = {},
) {
  const dx = options.dx ?? 0
  const dy = options.dy ?? 0
  const right = options.rightX ?? 150
  const page = new DrawnPage()
  const p = (x: number, y: number): [number, number] => [x + dx, y + dy]
  page.line([p(50, 50), p(right, 50), p(right, 120), p(50, 120)], {}, true)
  page.line([p(160, 50), p(200, 50), p(200, 90), p(160, 90)], {}, true)
  for (const [x, y] of options.shafts ?? []) {
    page.line([p(x, y), p(x + 20, y), p(x + 20, y + 20), p(x, y + 20)], {}, true)
    page.segment(...p(x, y), ...p(x + 20, y + 20))
    page.segment(...p(x + 20, y), ...p(x, y + 20))
  }
  return { runs: [], linework: page.linework() } satisfies CopySheetDrawing
}

function fakeSheets(
  pages: Record<string, { crossings: SheetCrossing[] | null; drawing: CopySheetDrawing | null }>,
): CopyTakeoffSheets {
  return {
    crossings: async (pageId) => pages[pageId]?.crossings ?? null,
    drawing: async (pageId) => pages[pageId]?.drawing ?? null,
  }
}

const markupsOn = (document: PdfDocument, pageId: string) =>
  document.records.markups.filter((markup) => markup.pageId === pageId)

describe('what is copied', () => {
  it('takes the takeoff kinds of the page, by condition or by id', () => {
    const { document } = sheets()
    expect(copiedTakeoffMarkups(document, { fromPageId: 'b7' }).map((m) => m.id)).toEqual([
      'slab',
      'deck',
      'columns',
    ])
    expect(
      copiedTakeoffMarkups(document, { fromPageId: 'b7', conditionIds: ['type-deck'] }).map(
        (m) => m.id,
      ),
    ).toEqual(['deck'])
    expect(
      copiedTakeoffMarkups(document, { fromPageId: 'b7', ids: ['columns', 'dimension'] }).map(
        (m) => m.id,
      ),
    ).toEqual(['columns'])
    expect(pageTakeoffConditions(document, 'b7').map((c) => [c.name, c.count])).toEqual([
      [document.records.measurementTypes.find((t) => t.kind === 'measure-area')!.name, 1],
      ['12" Deck', 1],
      [document.records.measurementTypes.find((t) => t.kind === 'measure-count')!.name, 1],
    ])
  })
})

describe('where the copies land', () => {
  it('fits the shared grids: B6 drawn 5 mm right and 3 mm up', () => {
    const { document } = sheets()
    const alignment = alignPages(document, 'b7', 'b6', {
      fromCrossings: crossings(),
      toCrossings: crossings(5, 3),
    })
    expect(alignment.kind).toBe('grids')
    expect(alignment.crossings).toBe(9)
    expect(alignment.transform.tx).toBeCloseTo(5, 6)
    expect(alignment.transform.ty).toBeCloseTo(3, 6)
    expect(alignment.transform.a).toBeCloseTo(1, 9)
  })

  it('a saved sheet link wins, either direction', () => {
    const { document } = sheets()
    const link: SetSheetToSheetLink = {
      id: 'link-1',
      kind: 'sheet',
      pdf: { documentId: 'doc-s', pageId: 'b6' },
      to: { documentId: 'doc-s', pageId: 'b7' },
      assetId: 'a',
      toAssetId: 'a',
      transform: [0.5, 0, 0, 0.5, 10 * PT, 0],
      residualPt: 0.1,
    }
    const alignment = alignPages(document, 'b7', 'b6', {
      links: [link],
      fromCrossings: crossings(),
      toCrossings: crossings(5, 3),
    })
    expect(alignment.kind).toBe('link')
    expect(alignment.linkId).toBe('link-1')
    // b7 → b6 is the link's inverse: x = (x' − 10) / 0.5.
    expect(alignment.transform.a).toBeCloseTo(2, 9)
    expect(alignment.transform.tx).toBeCloseTo(-20, 6)
  })

  it('falls back to Paste aligned without shared grids, and when the fit is poor', () => {
    const { document } = sheets()
    const none = alignPages(document, 'b7', 'b6', { fromCrossings: crossings(), toCrossings: [] })
    expect(none.kind).toBe('page')
    expect(none.transform).toMatchObject({ a: 1, tx: 0, ty: 0 })
    expect(none.note).toMatch(/aligned by their frame/)
    const bent = crossings(5, 3)
    bent[0] = { ...bent[0], point: { x: bent[0].point.x + 40, y: bent[0].point.y } }
    const poor = alignPages(document, 'b7', 'b6', {
      fromCrossings: crossings(),
      toCrossings: bent,
    })
    expect(poor.kind).toBe('page')
    expect(poor.note).toMatch(/grids fit to/)
  })
})

describe('the copy', () => {
  it('copies onto every target in one undo step, then only what is missing', async () => {
    const history = sheets()
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6', 'b5', 'b7'] },
      fakeSheets({
        b7: { crossings: crossings(), drawing: floor() },
        b6: { crossings: crossings(5, 3), drawing: floor({ dx: 5, dy: 3 }) },
        b5: { crossings: null, drawing: floor() },
      }),
    )
    if (typeof read === 'string') throw new Error(read)
    expect(read.targets.map((t) => [t.pageId, t.alignment.kind])).toEqual([
      ['b6', 'grids'],
      ['b5', 'page'],
    ])
    const plan = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pages.map((p) => [p.label, p.copied, p.alreadyThere])).toEqual([
      ['S2.B6', 3, 0],
      ['S2.B5', 3, 0],
    ])
    expect(plan.review).toEqual([])
    const before = history.document.records.markups.length
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    expect(history.document.records.markups.length).toBe(before + 6)
    const slab = markupsOn(history.document, 'b6').find((m) => m.kind === 'measure-area')!
    const loops = (slab as { geometry: { loops: { x: number; y: number }[][] } }).geometry.loops
    expect(loops[0][0].x).toBeCloseTo(55, 6)
    expect(loops[0][0].y).toBeCloseTo(53, 6)
    expect(loops).toHaveLength(2)
    expect((slab as { typeId: string }).typeId).toBe(
      (history.document.records.markups.find((m) => m.id === 'slab') as { typeId: string }).typeId,
    )
    expect(copyTakeoffMessage(plan)).toMatch(/^Copied 6 markups to 2 pages/)
    // One undo step.
    history.undo()
    expect(history.document.records.markups.length).toBe(before)
    history.redo()
    // Again: everything is there already.
    const again = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof again === 'string') throw new Error(again)
    expect(again.mutate).toBeNull()
    expect(again.pages.map((p) => p.alreadyThere)).toEqual([3, 3])
  })

  it('copies only the chosen conditions or markups', async () => {
    const history = sheets()
    const sheetsRead = fakeSheets({
      b7: { crossings: null, drawing: null },
      b6: { crossings: null, drawing: null },
    })
    const byCondition = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6'], conditionIds: ['type-deck'] },
      sheetsRead,
    )
    if (typeof byCondition === 'string') throw new Error(byCondition)
    const plan = planCopyTakeoff(history.document, byCondition, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pages[0].copied).toBe(1)
    expect(plan.conditionIds).toEqual(['type-deck'])
    expect(
      await readCopyTakeoff(
        history.document,
        { fromPageId: 'b7', toPageIds: ['b6'], ids: ['dimension'] },
        sheetsRead,
      ),
    ).toMatch(/None of the chosen/)
    expect(
      await readCopyTakeoff(history.document, { fromPageId: 'b7', toPageIds: ['b7'] }, sheetsRead),
    ).toMatch(/Choose the pages/)
  })

  it('carries the scale to a page without one, and lists a page whose scale differs', async () => {
    const history = sheets()
    const scale = { ratio: 96, source: { kind: 'preset' as const, presetId: 'custom' } }
    const format = defaultMeasureFormat('imperial')
    runPdfCommand(history, setScaleMutation({ kind: 'page' }, ['b7'], { ...scale, format }))
    runPdfCommand(
      history,
      setScaleMutation({ kind: 'page' }, ['b5'], {
        ratio: 48,
        source: scale.source,
        format,
      }),
    )
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6', 'b5'] },
      fakeSheets({}),
    )
    if (typeof read === 'string') throw new Error(read)
    const plan = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pages[0].calibrated).toBe(96)
    expect(plan.review.map((item) => [item.pageId, item.kind])).toEqual([['b5', 'scale']])
    runPdfCommand(history, plan.mutate!)
    expect(
      history.document.records.calibrations.find((c) => c.pageId === 'b6' && !c.region)?.ratio,
    ).toBe(96)
  })

  it('does not copy the columns that tie a markup to its source entry', async () => {
    const document = structuredClone(sheets().document)
    document.records.markupsList.customColumns.push(
      { id: 'col-region', name: 'Region callout', kind: 'text' },
      { id: 'col-note', name: 'Note', kind: 'text' },
    )
    const slab = document.records.markups.find((m) => m.id === 'slab')!
    slab.customValues = { 'col-region': '14" SLAB [region:1]', 'col-note': 'pour 3' }
    const history = new PdfHistory(document)
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6'], ids: ['slab'] },
      fakeSheets({}),
    )
    if (typeof read === 'string') throw new Error(read)
    const plan = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    runPdfCommand(history, plan.mutate!)
    const copy = markupsOn(history.document, 'b6')[0]
    expect(copy.customValues).toEqual({ 'col-note': 'pour 3' })
  })

  it('carries the field values of what it copies (TK-1, TK-3)', async () => {
    const document = structuredClone(sheets().document)
    document.records.fields.push(
      {
        id: 'production',
        name: 'Production',
        kind: 'choice',
        order: 0,
        choices: [{ id: 'v-podium', name: 'Podium' }],
      },
      {
        id: 'mix',
        name: 'Mix slot',
        kind: 'choice',
        order: 1,
        choices: [
          { id: 'mix-a', name: 'A' },
          { id: 'mix-b', name: 'B' },
        ],
      },
    )
    const slab = document.records.markups.find((m) => m.id === 'slab')!
    if (slab.kind !== 'measure-area') throw new Error('The slab is an Area.')
    slab.fields = { production: 'Podium', mix: 'B' }
    const history = new PdfHistory(document)
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6'], ids: ['slab'] },
      fakeSheets({}),
    )
    if (typeof read === 'string') throw new Error(read)
    const plan = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const copy = markupsOn(history.document, 'b6')[0]
    if (copy.kind !== 'measure-area') throw new Error('The copy is an Area.')
    expect(copy.fields).toEqual({ production: 'Podium', mix: 'B' })
  })
})

describe('the review', () => {
  it('a line lookup reads whether an edge lands on the linework', () => {
    const lookup = lineLookup(floor().linework)
    expect(lookup.landed({ a: { x: 50, y: 50 }, b: { x: 150, y: 50 } }, 0.6)).toBe(1)
    expect(lookup.landed({ a: { x: 50, y: 52 }, b: { x: 150, y: 52 } }, 0.6)).toBe(0)
    // Across the line, not along it.
    expect(lookup.landed({ a: { x: 100, y: 40 }, b: { x: 100, y: 60 } }, 0.6)).toBeLessThan(0.2)
  })

  it('lists the edges that do not land where the wall moved, and openings on one sheet only', async () => {
    const history = sheets()
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 'b7', toPageIds: ['b6'] },
      fakeSheets({
        // B7: the shaft at (120, 60). B6: the right wall 10 mm further, no shaft there, a new one.
        b7: { crossings: crossings(), drawing: floor({ shafts: [[120, 60]] }) },
        b6: {
          crossings: crossings(),
          drawing: floor({ rightX: 160, shafts: [[70, 90]] }),
        },
      }),
    )
    if (typeof read === 'string') throw new Error(read)
    expect(read.source.openings).toHaveLength(1)
    expect(read.targets[0].openings).toHaveLength(1)
    const plan = planCopyTakeoff(history.document, read, { newId, now: NOW })
    if (typeof plan === 'string') throw new Error(plan)
    const kinds = plan.review.map((item) => item.kind)
    expect(kinds).toEqual(['edge-off-linework', 'new-opening', 'missing-opening'])
    const [edges, added, missing] = plan.review
    const slabCopy = markupsOn(
      (() => {
        runPdfCommand(history, plan.mutate!)
        return history.document
      })(),
      'b6',
    ).find((m) => m.kind === 'measure-area' && (m as { typeId: string }).typeId !== 'type-deck')!
    expect(edges.markupIds).toEqual([slabCopy.id])
    // The slab's right edge (x = 150) and the hole's edges no longer land.
    expect(edges.pathsMm?.some((path) => path.every((p) => Math.abs(p.x - 150) < 1e-6))).toBe(true)
    expect(added.markupIds).toEqual([slabCopy.id])
    expect(added.message).toMatch(/not on S2\.B7: the copied Area has no hole here/)
    expect(missing.markupIds).toEqual([slabCopy.id])
    expect(missing.message).toMatch(/S2\.B7 has an opening here that this sheet does not/)
    expect(missing.outlineMm).toHaveLength(4)
  })
})

describe('on the views of other levels (pdf-paste-to-levels.md, PL8 to PL10)', () => {
  const none: CopyTakeoffSheets = { crossings: async () => null, drawing: async () => null }
  const loopArea = (loop: readonly { x: number; y: number }[]) =>
    Math.abs(
      loop.reduce((sum, p, i) => {
        const q = loop[(i + 1) % loop.length]
        return sum + p.x * q.y - q.x * p.y
      }, 0) / 2,
    )

  it('lands by the views’ fits (real size), then only what is missing', async () => {
    const { history, nav, area } = pasteLevelsProject()
    const levels = copyTakeoffLevelTargets(history.document, nav, { fromPageId: 's4' })
    if (!levels.ok) throw new Error(levels.reason)
    expect(levels.targets.above?.level.name).toBe('LEVEL 5')
    const chosen = resolveLevelTargets(levels.targets, {
      toLevels: ['above', 'LEVEL 9'],
      toViews: ['S-105A'],
    })
    expect(chosen.viewKeys).toEqual(['pdf-s|view:v5', 'pdf-s|view:v5a'])
    expect(chosen.refusals).toEqual(['There is no level “LEVEL 9”. List them with project_levels.'])
    const read = await readCopyTakeoff(
      history.document,
      { fromPageId: 's4', toPageIds: [], toViewKeys: chosen.viewKeys },
      none,
      [],
      undefined,
      nav,
    )
    if (typeof read === 'string') throw new Error(read)
    expect(read.targets.map((target) => [target.pageId, target.alignment.kind])).toEqual([
      ['s5', 'views'],
      ['s5a', 'views'],
    ])
    const plan = planCopyTakeoff(history.document, read, { now: NOW, newId })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pages[0]).toMatchObject({ alignment: 'views', scale: 2, copied: 1 })
    runPdfCommand(history, plan.mutate!)
    const copy = history.document.records.markups.find(
      (markup) => markup.pageId === 's5',
    ) as unknown as { geometry: { loops: { x: number; y: number }[][] } }
    const source = area as unknown as { geometry: { loops: { x: number; y: number }[][] } }
    // 1/8" onto 1/4": four times the paper area, the same real area.
    expect(loopArea(copy.geometry.loops[0]) / loopArea(source.geometry.loops[0])).toBeCloseTo(4, 3)
    const again = planCopyTakeoff(history.document, read, { now: NOW, newId })
    if (typeof again === 'string') throw new Error(again)
    expect(again.mutate).toBeNull()
    expect(again.pages.map((page) => page.alreadyThere)).toEqual([1, 1])
  })

  it('reads the views’ fits for pages too; without the navigation, the frame', async () => {
    const { history, nav } = pasteLevelsProject()
    const byViews = await readCopyTakeoff(
      history.document,
      { fromPageId: 's4', toPageIds: ['s5'] },
      none,
      [],
      undefined,
      nav,
    )
    if (typeof byViews === 'string') throw new Error(byViews)
    expect(byViews.targets[0].alignment).toMatchObject({ kind: 'views', viewKey: 'pdf-s|view:v5' })
    const framed = await readCopyTakeoff(
      history.document,
      { fromPageId: 's4', toPageIds: ['s5'] },
      none,
    )
    if (typeof framed === 'string') throw new Error(framed)
    expect(framed.targets[0].alignment.kind).toBe('page')
    expect(
      await readCopyTakeoff(
        history.document,
        { fromPageId: 's4', toPageIds: [], toViewKeys: ['pdf-s|view:v5'] },
        none,
      ),
    ).toBe('Copy to levels in a project whose drawings are indexed.')
  })

  it('shares one duplicate rule with a paste to levels (1 mm)', () => {
    const { area } = pasteLevelsProject()
    const moved = (by: number) => {
      const copy = structuredClone(area) as unknown as {
        id: string
        geometry: { loops: { x: number; y: number }[][] }
      }
      copy.id = 'other'
      copy.geometry.loops[0] = copy.geometry.loops[0].map((p) => ({ x: p.x + by, y: p.y }))
      return copy as unknown as PdfMarkup
    }
    expect(isCopyAlreadyThere(moved(0.9), [area])).toBe(true)
    expect(isCopyAlreadyThere(moved(1.2), [area])).toBe(false)
  })

  it('offers Review after takeoff pasted on two levels, over the pasted copies (PL9)', async () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = copyClipboardOf(history.document, 's4', [area])
    const planned = levelPastePlan(
      history.document,
      clipboard,
      { toViews: ['S-105', 'S-105A'] },
      { nav },
    )
    if (!planned.ok) throw new Error(planned.error)
    const pasted: { viewKey?: string; pairs: { sourceId: string; id: string }[] }[] = []
    runPdfCommand(history, (candidate, base) => {
      for (const placement of planned.plan.placements) {
        const copies = pastedMarkupsOnPage(candidate, clipboard, placement) ?? []
        pasted.push({
          viewKey: placement.viewKey,
          pairs: copies.map((copy) => ({ sourceId: area.id, id: copy.id })),
        })
        pasteMarkupsMutation(copies, clipboard)(candidate, base)
      }
    })
    // Both views are at LEVEL 5: one level, no Review.
    expect(pasteReviewOffered(clipboard, planned.plan.views)).toBe(false)
    const twoLevels = planned.plan.views.map((view, i) => ({ ...view, levelId: `level-${i}` }))
    expect(pasteReviewOffered(clipboard, twoLevels)).toBe(true)
    expect(pasteReviewOffered({ markups: [] }, twoLevels)).toBe(false)
    const input = pastedTakeoffReviewInput(history.document, clipboard, planned.plan.views, { nav })
    expect(input?.targets.map((target) => [target.pageId, target.copies.length])).toEqual([
      ['s5', 1],
      ['s5a', 1],
    ])
    expect(input?.sourceLabel).toBe('S-104')
    // Paired by the ids the paste reports, the same copies as by the 1 mm rule.
    const byIds = pastedTakeoffReviewInput(
      history.document,
      clipboard,
      planned.plan.views,
      { nav },
      pasted,
    )
    expect(byIds?.targets.map((target) => target.copies.map((copy) => copy.id))).toEqual(
      input?.targets.map((target) => target.copies.map((copy) => copy.id)),
    )
    const review = await reviewPastedTakeoff(history.document, input!, none)
    expect(review.items).toEqual([])
    expect(review.message).toBe('Nothing differs on the 2 views pasted on.')
  })

  it('keeps the paper size when asked', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = copyClipboardOf(history.document, 's4', [area])
    const planned = levelPastePlan(
      history.document,
      clipboard,
      { toLevels: ['above'], keepRealSize: false },
      { nav },
    )
    if (!planned.ok) throw new Error(planned.error)
    const t = planned.plan.placements[0].transform
    expect(Math.hypot(t.a, t.b)).toBeCloseTo(1, 6)
    expect(planned.plan.placements[0].setPageScale).toBeUndefined()
    expect(planned.plan.notes).toContain(KEPT_PAPER_SIZE_NOTE)
  })
})

describe('copy-takeoff-review-strip', () => {
  const items: CopyReviewItem[] = [
    {
      id: 'copy:b6:1',
      kind: 'edge-off-linework',
      pageId: 'b6',
      markupIds: ['m1'],
      message: '2 edges …',
      atMm: { x: 1, y: 1 },
      pathsMm: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        [
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
    },
    {
      id: 'copy:b6:2',
      kind: 'missing-opening',
      pageId: 'b6',
      markupIds: [],
      message: 'S2.B7 has an opening here …',
      atMm: { x: 5, y: 5 },
      outlineMm: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 4 },
      ],
    },
    {
      id: 'copy:b5:scale',
      kind: 'scale',
      pageId: 'b5',
      markupIds: ['m2'],
      message: 'Another scale',
      atMm: { x: 3, y: 3 },
    },
  ]

  describe('the copy review overlay', () => {
    it('draws each difference on its page', () => {
      const state: CopyReviewState = { open: true, items, index: 1, message: null }
      const overlay = copyReviewOverlayItems(state)
      const b6 = overlay.get('b6')!
      expect(b6.filter((item) => item.id === 'copy:b6:1').map((item) => item.pathMm)).toHaveLength(
        2,
      )
      const opening = b6.find((item) => item.id === 'copy:b6:2')!
      expect(opening.outlineMm).toHaveLength(3)
      expect(opening.tint).toBe(COPY_REVIEW_TINTS['missing-opening'])
      expect(overlay.get('b5')![0].atMm).toEqual({ x: 3, y: 3 })
      expect(currentCopyReviewItem(state)?.id).toBe('copy:b6:2')
    })

    it('draws nothing when closed', () => {
      const state: CopyReviewState = { open: false, items, index: 0, message: null }
      expect(copyReviewOverlayItems(state).size).toBe(0)
      expect(currentCopyReviewItem(state)).toBeNull()
    })
  })
})
