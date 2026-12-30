import { beforeEach, describe, expect, it } from 'vitest'
import { applyPoint } from '../../editor/actions/transform'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { deleteMarkupsMutation } from '../commands/markups'
import { markupHistory, testLine, testRectangle, T1 } from '../commands/test-fixtures'
import { copySelectedMarkups, type MarkupEditInput, pasteMarkupsSpecial } from '../edit/commands'
import { pdfCommandRefusal } from '../inspector/run-command'
import { createPdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import type { PdfLineGeometry, PdfMarkup } from '../model/markup'
import type { PdfPageAlignment } from '../model/page-alignment'
import {
  type ClipboardStorage,
  markupClipboard,
  pastedMarkupsOnPage,
  readMarkupClipboard,
  resetMarkupClipboardMemory,
} from './clipboard'
import {
  otherSizeNote,
  PASTE_SPECIAL_REASONS,
  pasteAlignment,
  pasteGhostsOn,
  pasteLandingReader,
  pasteSpecialPlan,
  pasteSpecialRows,
  pasteViewKeysOf,
  pasteViewRows,
  SOURCE_PAGE_NOTE,
  similarityTransform,
  stillThereNote,
} from './paste-special'
import { markupBounds } from '../markups/geometry/hits'
import { pasteLevelsProject } from './test-fixtures'
import { setScaleMutation } from '../commands/calibrations'
import { defaultMeasureFormat } from '../model/factory'

const memoryStorage = (): ClipboardStorage => {
  const map = new Map<string, string>()
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
}

let n = 0
const commandOptions = { now: T1, newId: () => `paste-${++n}` }

/** Three pages: 1, 2 (100 × 100) and 3. */
function threePages(markups: PdfMarkup[] = []) {
  // `history.document` is a copy: the pages are set before the history is made.
  const document = markupHistory(markups).document
  document.pages[0].label = 'A-101'
  document.pages[1].label = 'A-102'
  document.source.pageCount = 3
  document.pages.push({
    ...structuredClone(document.pages[0]),
    id: 'page-3',
    sourceIndex: 2,
    label: 'A-103',
  })
  const history = new PdfHistory(document)
  return { history, document: history.document }
}

function editInput(markups: PdfMarkup[], storage: ClipboardStorage) {
  const { history } = threePages(markups)
  const selection = createPdfSelectionStore()
  const input = (): MarkupEditInput => ({
    document: history.document,
    selection,
    run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
    storage,
    commandOptions,
  })
  return { history, selection, input }
}

const alignment = (
  older: { documentId: string; pageId: string },
  newerPageId: string,
  translate: { x: number; y: number },
): PdfPageAlignment => ({
  id: `al-${newerPageId}`,
  older,
  newerPageId,
  transform: { scale: 1, rotationDeg: 0, translateMm: translate },
  points: [],
  residualMm: 0,
  createdAt: T1,
})

const lineStart = (markup: PdfMarkup) => (markup.geometry as PdfLineGeometry).start

beforeEach(() => resetMarkupClipboardMemory())

describe('Paste Special rows (PCL-2)', () => {
  it('offers the five rows, Place at cursor first; an image disables them all', () => {
    const { document } = threePages([testLine('a')])
    const clip = markupClipboard(document, [document.records.markups[0]])!
    const rows = pasteSpecialRows(document, clip)
    expect(rows.map((row) => row.id)).toEqual([
      'cursor',
      'in-place',
      'current-page',
      'same-pages',
      'pages',
    ])
    // The markup is still there: Aligned to same pages is refused (the builder's same-place rule).
    expect(rows[3]).toMatchObject({ enabled: false, reason: PASTE_SPECIAL_REASONS.stillInPlace })
    expect(rows[4].enabled).toBe(true)
    expect(pasteSpecialRows(document, clip, { image: true }).every((row) => !row.enabled)).toBe(
      true,
    )
    expect(pasteSpecialRows(document, null)[0].reason).toBe(PASTE_SPECIAL_REASONS.empty)
  })

  it('offers Aligned to current page on another page than the one still holding the copy', () => {
    const { document } = threePages([testLine('a')])
    const clip = markupClipboard(document, [document.records.markups[0]])!
    const row = (currentPageId?: string) =>
      pasteSpecialRows(document, clip, currentPageId ? { currentPageId } : {})[2]
    expect(row()).toMatchObject({ enabled: false, reason: PASTE_SPECIAL_REASONS.noCurrentPage })
    expect(row('page-1')).toMatchObject({
      enabled: false,
      reason: PASTE_SPECIAL_REASONS.onCurrentPage,
    })
    expect(row('page-2').enabled).toBe(true)
    // Cut: the source page is empty, so the row brings the markup back there.
    const { document: empty } = threePages([])
    expect(
      pasteSpecialRows(
        empty,
        { ...clip, documentId: empty.documentId },
        {
          currentPageId: 'page-1',
        },
      )[2].enabled,
    ).toBe(true)
  })

  it('offers Aligned to selected pages only for a copy from one page (Q6)', () => {
    const { document } = threePages([testLine('a'), { ...testRectangle('b'), pageId: 'page-2' }])
    const clip = markupClipboard(document, document.records.markups)!
    expect(pasteSpecialRows(document, clip)[4]).toMatchObject({
      enabled: false,
      reason: PASTE_SPECIAL_REASONS.severalPages,
    })
  })
})

describe('placements with a transform per page', () => {
  it('copies onto a page through identity, a translation, or a saved alignment either way', () => {
    const { document } = threePages([testLine('a')])
    const clip = markupClipboard(document, document.records.markups)!
    const [identity] = pastedMarkupsOnPage(document, clip, {
      pageId: 'page-3',
      transform: similarityTransform({ scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } }),
    })!
    expect(identity.pageId).toBe('page-3')
    expect(lineStart(identity)).toEqual(lineStart(document.records.markups[0]))

    const source = { documentId: 'doc-1', pageId: 'page-1' }
    expect(pasteAlignment(document, source, 'page-3').saved).toBe(false)
    // Saved with the source as the older page: used as it is.
    document.records.pageAlignments = [alignment(source, 'page-3', { x: 5, y: 7 })]
    expect(pasteAlignment(document, source, 'page-3').transform.translateMm).toEqual({ x: 5, y: 7 })
    // Saved with the target as the older page: inverted.
    document.records.pageAlignments = [
      alignment({ documentId: 'doc-1', pageId: 'page-3' }, 'page-1', { x: 5, y: 7 }),
    ]
    const back = pasteAlignment(document, source, 'page-3')
    expect(back.saved).toBe(true)
    expect(back.transform.translateMm.x).toBeCloseTo(-5)
    expect(back.transform.translateMm.y).toBeCloseTo(-7)
  })

  it('Aligned to selected pages: saved alignment, default with a note for another size, the source page left out', () => {
    const { document } = threePages([testLine('a')])
    const clip = markupClipboard(document, document.records.markups)!
    document.records.pageAlignments = [
      alignment({ documentId: 'doc-1', pageId: 'page-1' }, 'page-3', { x: 10, y: 0 }),
    ]
    const planned = pasteSpecialPlan(document, clip, {
      mode: 'pages',
      pageIds: ['page-1', 'page-2', 'page-3'],
    })
    if (!planned.ok) throw new Error(planned.error)
    expect(planned.plan.placements.map((p) => p.pageId)).toEqual(['page-2', 'page-3'])
    expect(planned.plan.placements[1].transform.tx).toBeCloseTo(10)
    expect(planned.plan.placements[0].transform.tx).toBe(0)
    expect(planned.plan.notes).toEqual([SOURCE_PAGE_NOTE, otherSizeNote(1)])
    expect(pasteSpecialPlan(document, clip, { mode: 'pages', pageIds: ['page-1'] })).toEqual({
      ok: false,
      error: PASTE_SPECIAL_REASONS.onlySource,
    })
  })

  it('Aligned to same pages: in another document by page label, skipping a label it lacks', () => {
    const source = threePages([testLine('a'), { ...testRectangle('b'), pageId: 'page-2' }])
    const clip = markupClipboard(source.document, source.document.records.markups)!
    const target: PdfDocument = threePages().document
    target.documentId = 'doc-2'
    target.pages[0].id = 'x-1'
    target.pages[1].id = 'x-2'
    target.pages[1].label = 'B-1'
    const planned = pasteSpecialPlan(target, clip, { mode: 'same-pages' })
    if (!planned.ok) throw new Error(planned.error)
    expect(planned.plan.placements.map((p) => [p.pageId, p.sourcePageIds])).toEqual([
      ['x-1', ['page-1']],
    ])
    expect(planned.plan.refusals).toEqual([
      { pageId: null, label: 'A-102', reason: 'No page is labeled "A-102".' },
    ])
    target.pages[0].label = 'Z'
    expect(pasteSpecialRows(target, clip)[3].reason).toBe(PASTE_SPECIAL_REASONS.noLabels)
  })
})

describe('Paste Special as one undo step', () => {
  it('pastes onto many pages in one step and selects the copies on the current page', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput([testLine('a')], storage)
    selection.select(['a'])
    copySelectedMarkups(input())
    const outcome = pasteMarkupsSpecial(
      input(),
      { mode: 'pages', pageIds: ['page-2', 'page-3'] },
      'page-3',
    )
    expect(outcome.refusal).toBeNull()
    if (outcome.refusal !== null) return
    expect(outcome.pageIds).toEqual(['page-2', 'page-3'])
    expect(outcome.message).toBe(`Pasted on 2 pages. ${otherSizeNote(1)}`)
    const pasted = history.document.records.markups.filter((m) => m.id !== 'a')
    expect(pasted.map((m) => m.pageId)).toEqual(['page-2', 'page-3'])
    expect(new Set(pasted.map((m) => m.id)).size).toBe(2)
    expect(selection.get().ids).toEqual([pasted[1].id])
    history.undo()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['a'])
  })

  it('Aligned to same pages puts cut markups back on their own pages, the ones still there left out', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput(
      [testLine('a'), { ...testRectangle('b'), pageId: 'page-2' }],
      storage,
    )
    selection.select(['a', 'b'])
    copySelectedMarkups(input())
    expect(pasteMarkupsSpecial(input(), { mode: 'same-pages' }, 'page-1')).toEqual({
      refusal: PASTE_SPECIAL_REASONS.stillInPlace,
    })
    // The rectangle was cut (deleted since the copy).
    runPdfCommand(history, deleteMarkupsMutation(['b']))
    const outcome = pasteMarkupsSpecial(input(), { mode: 'same-pages' }, 'page-1')
    expect(outcome.refusal).toBeNull()
    if (outcome.refusal !== null) return
    expect(outcome.message).toBe(`Pasted on 1 page. ${stillThereNote(1)}`)
    expect(outcome.shownPageId).toBe('page-2')
    const copy = history.document.records.markups.at(-1)!
    expect(copy.kind).toBe('rectangle')
    expect(copy.pageId).toBe('page-2')
    expect(copy.geometry).toEqual(testRectangle().geometry)
  })

  it('pastes a copy with a picked base point at the cursor by that point', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput([testLine('a')], storage)
    selection.select(['a'])
    copySelectedMarkups(input(), { pageId: 'page-1', point: { x: 10, y: 10 } })
    expect(readMarkupClipboard(storage)?.basePoint).toEqual({
      pageId: 'page-1',
      point: { x: 10, y: 10 },
    })
    pasteMarkupsSpecial(
      input(),
      { mode: 'cursor', pageId: 'page-3', point: { x: 100, y: 100 } },
      'page-3',
    )
    const copy = history.document.records.markups.at(-1)!
    expect(copy.pageId).toBe('page-3')
    const a = history.document.records.markups[0]
    expect(lineStart(copy).x - lineStart(a).x).toBeCloseTo(90)
    expect(lineStart(copy).y - lineStart(a).y).toBeCloseTo(90)
  })
})

describe('paste to levels rows (PL-2)', () => {
  it('offers Level above naming its target and refuses Level below and Discipline with why', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    const { rows, targets } = pasteViewRows(history.document, clipboard, { nav })
    expect(rows.map((row) => row.label)).toEqual([
      'Level above',
      'Level below',
      'Aligned to selected levels…',
      'Aligned to discipline…',
    ])
    expect(rows[0]).toMatchObject({ enabled: true, detail: 'LEVEL 5 · S-105 · Overall' })
    expect(rows[1]).toMatchObject({
      enabled: false,
      reason: 'No level below LEVEL 4 has a structural view.',
    })
    expect(rows[2].enabled).toBe(true)
    expect(rows[3]).toMatchObject({
      enabled: false,
      reason: 'No other discipline has a view at LEVEL 4.',
    })
    // Level above takes the covering view; the partial plan is the level's other view (PL5).
    expect(targets?.above?.views.map((view) => view.label)).toEqual([
      'S-105 · Overall',
      expect.any(String),
    ])
    expect(pasteViewKeysOf(targets!, 'level-above')).toEqual(['pdf-s|view:v5'])
    expect(pasteViewKeysOf(targets!, 'level-above', ['pdf-s|view:v5a'])).toEqual(['pdf-s|view:v5a'])
    expect(pasteViewKeysOf(targets!, 'levels', ['level-above'])).toEqual(['pdf-s|view:v5'])
    expect(pasteViewKeysOf(targets!, 'levels', ['level-below'])).toEqual([])
    expect(pasteViewKeysOf(targets!, 'levels', ['above'])).toEqual(['pdf-s|view:v5'])
    expect(pasteViewKeysOf(targets!, 'levels', ['below'])).toEqual([])
    expect(pasteViewKeysOf(targets!, 'levels', ['pick'])).toBe('pick')
  })

  it('turns every row off with the reason outside a project or with an empty clipboard', () => {
    const { history, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    const outside = pasteViewRows(history.document, clipboard, { nav: null })
    expect(outside.targets).toBeNull()
    expect(outside.rows.every((row) => row.reason === 'Paste to levels in a project.')).toBe(true)
    const empty = pasteViewRows(history.document, null, { nav: null })
    expect(empty.rows[0].reason).toBe(PASTE_SPECIAL_REASONS.empty)
  })

  it('plans the paste on the chosen views with the result note and the reports', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    const planned = pasteSpecialPlan(history.document, clipboard, {
      mode: 'views',
      viewKeys: ['pdf-s|view:v5', 'pdf-s|view:v5a'],
      context: { nav },
    })
    if (!planned.ok) throw new Error(planned.error)
    expect(planned.plan.placements.map((placement) => placement.pageId)).toEqual(['s5', 's5a'])
    expect(planned.plan.views?.map((view) => view.sheet)).toEqual(['S-105', 'S-105A'])
    expect(planned.plan.message).toMatch(/^Pasted on S-105, S-105A\./)
    expect(planned.plan.refusals).toEqual([])
  })
})

describe('page pastes by the grid and at real size (PL-3)', () => {
  const loopOf = (markup: PdfMarkup) =>
    (markup as { geometry: { loops: { x: number; y: number }[][] } }).geometry.loops[0]

  it('aligns selected pages by the grid before the page corners and says which (PL2)', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    // S-105A's fit left out of the pages' views: it falls back to the page corners.
    const partial = {
      fits: { ...nav.fits, fits: nav.fits.fits.filter((f) => f.pageId !== 's5a') },
      links: nav.links,
    }
    const planned = pasteSpecialPlan(
      history.document,
      clipboard,
      { mode: 'pages', pageIds: ['s5', 's5a'] },
      undefined,
      { nav: partial },
    )
    if (!planned.ok) throw new Error(planned.error)
    const [grid, corners] = planned.plan.placements
    expect(grid.paperSize).toBe('kept')
    expect(grid.transform.a).toBeCloseTo(2, 6)
    expect(corners.paperSize).toBeUndefined()
    expect(corners.transform.a).toBeCloseTo(1, 6)
    expect(planned.plan.notes).toContain('Aligned by the grid on 1 page, by the page corners on 1.')
    // 1/A on S-104 lands on 1/A of S-105.
    const [copy] = pastedMarkupsOnPage(history.document, clipboard, grid, { newId: () => 'g1' })!
    expect(loopOf(copy)[0].x).toBeCloseTo(50, 6)
    expect(loopOf(copy)[0].y).toBeCloseTo(50, 6)
    // Without the project: the page corners on both, no note on the grid.
    const plain = pasteSpecialPlan(history.document, clipboard, {
      mode: 'pages',
      pageIds: ['s5', 's5a'],
    })
    if (!plain.ok) throw new Error(plain.error)
    expect(plain.plan.placements.every((placement) => !placement.paperSize)).toBe(true)
    expect(plain.plan.notes.some((note) => note.startsWith('Aligned by'))).toBe(false)
  })

  it('the ghosts land where the paste does, grid or corners (SPK3)', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    const context = {
      nav: {
        fits: { ...nav.fits, fits: nav.fits.fits.filter((f) => f.pageId !== 's5a') },
        links: nav.links,
      },
    }
    const planned = pasteSpecialPlan(
      history.document,
      clipboard,
      { mode: 'pages', pageIds: ['s5', 's5a'] },
      undefined,
      context,
    )
    if (!planned.ok) throw new Error(planned.error)
    expect(planned.plan.placements.map((placement) => placement.paperSize)).toEqual([
      'kept',
      undefined,
    ])
    const box = markupBounds(area)
    for (const placement of planned.plan.placements) {
      const [ring] = pasteGhostsOn(
        history.document,
        clipboard,
        placement.pageId,
        undefined,
        context,
      )
      expect(ring).toEqual([
        applyPoint(placement.transform, { x: box.minX, y: box.minY }),
        applyPoint(placement.transform, { x: box.maxX, y: box.minY }),
        applyPoint(placement.transform, { x: box.maxX, y: box.maxY }),
        applyPoint(placement.transform, { x: box.minX, y: box.maxY }),
      ])
    }
  })

  it('the picker reads the landing the paste uses: saved, then grid, then corners (SPK9)', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    // S-105 by the grid, S-105A with its fit left out: the page corners.
    const context = {
      nav: {
        fits: { ...nav.fits, fits: nav.fits.fits.filter((f) => f.pageId !== 's5a') },
        links: nav.links,
      },
    }
    const reader = pasteLandingReader(history.document, clipboard, undefined, context)
    expect(reader.holdsCopy('s4')).toBe(true)
    expect(reader.holdsCopy('s5')).toBe(false)
    expect(reader.inDocument('s5')).toBe(true)
    expect(reader.inDocument('elsewhere')).toBe(false)
    expect(reader.landingOf('s5')).toBe('grid')
    expect(reader.landingOf('s5a')).toBe('corners')
    const planned = pasteSpecialPlan(
      history.document,
      clipboard,
      { mode: 'pages', pageIds: ['s5', 's5a'] },
      undefined,
      context,
    )
    if (!planned.ok) throw new Error(planned.error)
    expect(planned.plan.placements.map((p) => p.paperSize)).toEqual(['kept', undefined])
    // A saved alignment wins over the grid, for the paste and the note alike.
    const saved = {
      ...history.document,
      records: {
        ...history.document.records,
        pageAlignments: [
          alignment({ documentId: clipboard.documentId, pageId: 's4' }, 's5', { x: 10, y: 0 }),
        ],
      },
    }
    expect(pasteLandingReader(saved, clipboard, undefined, context).landingOf('s5')).toBe('saved')
    const onSaved = pasteSpecialPlan(
      saved,
      clipboard,
      { mode: 'pages', pageIds: ['s5'] },
      undefined,
      context,
    )
    if (!onSaved.ok) throw new Error(onSaved.error)
    expect(onSaved.plan.placements[0].paperSize).toBeUndefined()
    expect(onSaved.plan.placements[0].transform.tx).toBeCloseTo(10)
  })

  it('the landing is read once per sheet, and a cut copy leaves its source offered', () => {
    const { history, nav, area } = pasteLevelsProject()
    const clipboard = markupClipboard(history.document, [area])!
    let reads = 0
    const links = new Proxy([...nav.links], {
      get(target, key, receiver) {
        if (key === Symbol.iterator) reads++
        return Reflect.get(target, key, receiver)
      },
    })
    const reader = pasteLandingReader(history.document, clipboard, undefined, {
      nav: { fits: nav.fits, links },
    })
    expect(reads).toBe(0)
    reader.landingOf('s5')
    const once = reads
    expect(once).toBeGreaterThan(0)
    reader.landingOf('s5')
    expect(reads).toBe(once)
    const emptied = {
      ...history.document,
      records: { ...history.document.records, markups: [] },
    }
    expect(pasteLandingReader(emptied, clipboard).holdsCopy('s4')).toBe(false)
  })

  it('keeps real size at the cursor between scales, and paper size with ⌥ (PL4)', () => {
    const { history, area } = pasteLevelsProject()
    runPdfCommand(
      history,
      setScaleMutation({ kind: 'page' }, ['s5'], {
        ratio: 48,
        source: { kind: 'preset', presetId: 'custom' },
        format: defaultMeasureFormat('imperial'),
      }),
    )
    const clipboard = markupClipboard(history.document, [area])!
    const point = { x: 200, y: 200 }
    const planned = pasteSpecialPlan(history.document, clipboard, {
      mode: 'cursor',
      pageId: 's5',
      point,
    })
    if (!planned.ok) throw new Error(planned.error)
    const [placement] = planned.plan.placements
    expect(placement.transform.a).toBeCloseTo(2, 6)
    expect(placement.paperSize).toBe('kept')
    expect(planned.plan.notes[0]).toMatch(/^Scaled ×2 to keep real size \(.+ → .+\)\.$/)
    const [copy] = pastedMarkupsOnPage(history.document, clipboard, placement, {
      newId: () => 'r1',
    })!
    const before = loopOf(area)
    const after = loopOf(copy)
    // Twice the paper length on the 1/4" page: the same real length.
    expect(Math.hypot(after[1].x - after[0].x, after[1].y - after[0].y)).toBeCloseTo(
      2 * Math.hypot(before[1].x - before[0].x, before[1].y - before[0].y),
      6,
    )
    const paper = pasteSpecialPlan(history.document, clipboard, {
      mode: 'cursor',
      pageId: 's5',
      point,
      keepPaperSize: true,
    })
    if (!paper.ok) throw new Error(paper.error)
    expect(paper.plan.placements[0].transform.a).toBe(1)
    expect(paper.plan.notes).toEqual([])
    // In place on the source page itself: one scale, nothing scaled.
    const inPlace = pasteSpecialPlan(history.document, clipboard, {
      mode: 'in-place',
      pageId: 's4',
    })
    if (!inPlace.ok) throw new Error(inPlace.error)
    expect(inPlace.plan.notes).toEqual([])
  })
  it('keeps the paper size when real size would be larger than the sheet', () => {
    const { history, area } = pasteLevelsProject()
    // A 1:1 target under a 1:96 copy: ×96 would make the Area larger than the sheet.
    runPdfCommand(
      history,
      setScaleMutation({ kind: 'page' }, ['s5'], {
        ratio: 1,
        source: { kind: 'preset', presetId: 'custom' },
        format: defaultMeasureFormat('metric'),
      }),
    )
    const clipboard = markupClipboard(history.document, [area])!
    const planned = pasteSpecialPlan(history.document, clipboard, {
      mode: 'cursor',
      pageId: 's5',
      point: { x: 200, y: 200 },
    })
    if (!planned.ok) throw new Error(planned.error)
    const [placement] = planned.plan.placements
    expect(placement.transform.a).toBe(1)
    expect(placement.paperSize).toBeUndefined()
    expect(planned.plan.notes[0]).toMatch(
      /^Kept its paper size: at real size \(×96, .+ → .+\) it would be larger than the sheet\.$/,
    )
  })
})
