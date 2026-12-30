import { describe, expect, it, vi } from 'vitest'
import { testRectangle } from '../commands/test-fixtures'
import { type PageLinework, noJoinedLines } from '../../integrations/pdf/linework'
import type { LineworkTexts } from '../../integrations/pdf/linework-text'
import { hiddenMaskOf, isHiddenOrdinal } from '../../integrations/pdf/hidden-ops'
import type { DrawingPreset, SimilarGroup } from '../drawing/similar-types'
import {
  activeDrawingEntries,
  addDrawingEntry,
  applyDrawingRule,
  createHiddenDrawingMasks,
  DRAWING_HIDE_NO_ORDINALS,
  DRAWING_HIDE_SCAN,
  DRAWING_HIDE_TOO_DENSE,
  DRAWING_LINES_KEPT_NOTE,
  type DrawingPresetLookup,
  DRAWING_PRESET_ACTION_IDS,
  drawingHideBlock,
  drawingPresetOfAction,
  groupEntry,
  type HiddenDrawingEntry,
  hiddenDrawingAt,
  hiddenDrawingEntries,
  hiddenDrawingInBox,
  hiddenDrawingOverlayItems,
  hiddenDrawingRows,
  hiddenSegments,
  nextRuleSheet,
  noPresetItemsText,
  othersEntry,
  presetEntry,
  presetEntryKey,
  presetOfEntry,
  removeDrawingRule,
  ruleSheetDone,
  setDrawingRuleOff,
} from './hidden-drawing'
import {
  addHiddenEntries,
  EMPTY_HIDE_ISOLATE,
  type HideIsolateState,
  hiddenEntryKey,
  hideConditions,
  hideIsolateEntriesMode,
  hideIsolateHiding,
  hideIsolateView,
  removeHiddenEntries,
  resolveMarkup,
  setCategoriesEye,
  setConditionsEye,
  setDrawingEntryOff,
  setHiddenEntryMode,
} from './hide-isolate'
import {
  clearHiddenDrawn,
  hiddenDrawnWhole,
  noteHiddenDrawn,
  subscribeHiddenDrawn,
} from './hidden-draw-state'

/**
 * Three paths, then a path that clips (ordinal -1), then four texts: `A` `B` flow on as one chain,
 * `C` and `D` stand alone. Ordinals: paths 0 1 2 (and 3, the clip's op), text 4 5 6 7.
 */
function page(): PageLinework {
  const rows = [
    [0, 0, 100, 0],
    [0, 10, 100, 10],
    [0, 20, 100, 20],
    [0, 30, 100, 30],
  ]
  const n = rows.length
  const coords = new Float64Array(rows.flat())
  const texts: LineworkTexts = {
    count: 4,
    ordinal: Int32Array.from([4, 5, 6, 7]),
    strings: ['A', 'B', 'C', 'D'],
    boxes: new Float64Array([0, 40, 5, 44, 5, 40, 10, 44, 20, 40, 25, 44, 30, 40, 35, 44]),
    style: new Int32Array(4),
    styles: [{ font: 'f', sizeMm: 2, fill: '#000000' }],
    groups: new Int32Array(4).fill(-1),
    chain: Int32Array.from([0, 0, 2, 3]),
  }
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(3),
    arcs: [],
    groups: [],
    ...noJoinedLines(n),
    tooDense: false,
    paths: {
      count: 4,
      firstSegment: Int32Array.from([0, 1, 2, 3]),
      segmentCount: Int32Array.from([1, 1, 1, 1]),
      style: new Int32Array(4),
      styles: [{ widthMm: 0.25, stroke: '#000000', fill: null, dashed: false }],
      ordinal: Int32Array.from([0, 1, 2, -1]),
    },
    ordinalCount: 8,
    texts,
  }
}

const group = (id: string, paths: number[], texts: number[] = []): SimilarGroup => ({
  id,
  label: `${paths.length + texts.length} items`,
  kind: 'line',
  count: paths.length + texts.length,
  paths,
  texts,
})

const entryOf = (id: string, paths: number[], texts: number[] = [], pageId = 'p1') =>
  groupEntry({ pageId, group: group(id, paths, texts) }, page())!

const key = (entry: HiddenDrawingEntry) => hiddenEntryKey(entry)

describe('drawing entries in the set (HS-3)', () => {
  it('names a group of a page, always hidden', () => {
    const entry = entryOf('g', [0, 1])
    expect(key(entry)).toBe('drawing:p1:g')
    expect(entry).toMatchObject({
      kind: 'drawing',
      pageId: 'p1',
      groupId: 'g',
      label: '2 items',
      paths: [0, 1],
      texts: [],
      opCount: 8,
      mode: 'hide',
    })
  })

  it('commands add up; a group hidden again takes in what it did not hold', () => {
    let state = addDrawingEntry(EMPTY_HIDE_ISOLATE, entryOf('a', [0]))
    state = addDrawingEntry(state, entryOf('b', [1]))
    expect(hiddenDrawingEntries(state).map(key)).toEqual(['drawing:p1:a', 'drawing:p1:b'])
    expect(addDrawingEntry(state, entryOf('a', [0]))).toBe(state)
    const grown = addDrawingEntry(state, entryOf('a', [2]))
    expect(hiddenDrawingEntries(grown)[0]).toMatchObject({ paths: [0, 2], ordinals: [0, 2] })
    expect(hiddenDrawingEntries(grown)).toHaveLength(2)
  })

  it('Reset and Show remove; a dim is never offered to them (HS6)', () => {
    const entry = entryOf('a', [0])
    const condition = hideConditions(addDrawingEntry(EMPTY_HIDE_ISOLATE, entry), ['c'])
    expect(setHiddenEntryMode(condition, null, 'dim').entries.map((e) => e.mode)).toEqual([
      'hide',
      'dim',
    ])
    expect(setHiddenEntryMode(condition, key(entry), 'dim')).toBe(condition)
    expect(hideIsolateEntriesMode(addDrawingEntry(EMPTY_HIDE_ISOLATE, entry))).toBeNull()
    expect(hideIsolateEntriesMode(setHiddenEntryMode(condition, null, 'dim'))).toBe('dim')
    expect(removeHiddenEntries(condition, [key(entry)]).entries.map((e) => e.kind)).toEqual([
      'condition',
    ])
  })

  it('never names a markup (HI7)', () => {
    const state = addDrawingEntry(EMPTY_HIDE_ISOLATE, entryOf('a', [0]))
    const markup = testRectangle('m1')
    expect(resolveMarkup(state, markup).visibility).toBe('shown')
    expect(hideIsolateView(state, [markup]).hiddenIds.size).toBe(0)
  })

  it('takes a text chain whole and leaves a path that clips out', () => {
    const entry = entryOf('t', [3], [1])
    expect([...entry.ordinals].sort((a, b) => a - b)).toEqual([4, 5])
  })

  it('makes no entry of what cannot be hidden', () => {
    expect(groupEntry({ pageId: 'p1', group: group('c', [3]) }, page())).toBeNull()
    const pdfium = { ...page(), ordinalCount: undefined }
    expect(groupEntry({ pageId: 'p1', group: group('a', [0]) }, pdfium)).toBeNull()
  })
})

describe('Isolate on drawing items (HI, HS6)', () => {
  it('hides everything else straight away, as a group of its own', () => {
    const entry = othersEntry({ pageId: 'p1', group: group('g', [1], [2]) }, page())!
    expect(entry).toMatchObject({ groupId: 'others:g', mode: 'hide' })
    expect(entry.label).toBe('Everything except 2 items')
    expect(entry.paths).toEqual([0, 2, 3])
    expect([...entry.ordinals].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 7])
  })

  it('keeps a whole chain when a text of it is kept', () => {
    const entry = othersEntry({ pageId: 'p1', group: group('g', [], [1]) }, page())!
    expect(entry.texts).toEqual([2, 3])
    expect(entry.ordinals).not.toContain(4)
    expect(entry.ordinals).not.toContain(5)
  })
})

describe('the mask of a tab (HS-3, the memo)', () => {
  const content = {} as never

  it('gives nothing for an empty set or one without drawing entries', () => {
    const masks = createHiddenDrawingMasks()
    expect(masks(EMPTY_HIDE_ISOLATE)).toBeNull()
    expect(masks(hideConditions(EMPTY_HIDE_ISOLATE, ['c']))).toBeNull()
  })

  it('keeps its identity and keys while an unrelated change happens', () => {
    const memo = createHiddenDrawingMasks()
    const state = addDrawingEntry(EMPTY_HIDE_ISOLATE, entryOf('a', [0]))
    const first = memo(state)!
    const key0 = first.hiddenOf(content, 'p1')!.key
    let other: HideIsolateState = hideConditions(state, ['c'])
    other = addHiddenEntries(other, [{ kind: 'markup', markupId: 'm', mode: 'dim' }])
    expect(memo(other)).toBe(first)
    expect(first.hiddenOf(content, 'p1')!.key).toBe(key0)
    expect(first.hiddenOf(content, 'p2')).toBeNull()
  })

  it('unites a page’s entries, each page its own, in any order', () => {
    const a = entryOf('a', [0])
    const b = entryOf('b', [1])
    const elsewhere = entryOf('c', [2], [], 'p2')
    const one = createHiddenDrawingMasks()(addHiddenEntries(EMPTY_HIDE_ISOLATE, [a, b, elsewhere]))!
    const two = createHiddenDrawingMasks()(addHiddenEntries(EMPTY_HIDE_ISOLATE, [elsewhere, b, a]))!
    const mask = one.maskOf('p1')!
    expect(isHiddenOrdinal(mask, 0) && isHiddenOrdinal(mask, 1)).toBe(true)
    expect(isHiddenOrdinal(mask, 2)).toBe(false)
    expect(isHiddenOrdinal(one.maskOf('p2'), 2)).toBe(true)
    expect(mask.key).toBe(two.maskOf('p1')!.key)
    expect(one.pageIds).toEqual(['p1', 'p2'])
  })

  it('changes with the set and goes back to the same key; counts an item once', () => {
    const memo = createHiddenDrawingMasks()
    const a = addDrawingEntry(EMPTY_HIDE_ISOLATE, entryOf('a', [0]))
    const before = memo(a)!
    const both = memo(addDrawingEntry(a, entryOf('b', [0, 1])))!
    expect(both).not.toBe(before)
    expect(both.maskOf('p1')!.key).not.toBe(before.maskOf('p1')!.key)
    expect(both.count).toBe(2)
    expect(memo(a)!.maskOf('p1')!.key).toBe(before.maskOf('p1')!.key)
    expect(memo(EMPTY_HIDE_ISOLATE)).toBeNull()
  })
})

describe('presets through the seam (HS7)', () => {
  const input = (preset: DrawingPreset) => ({ linework: page(), classes: null, preset })

  it('hides what the lookup finds as a group of the page', () => {
    const lookup = vi.fn<DrawingPresetLookup>(() => ({
      group: group('preset:grids', [0]),
      reason: null,
    }))
    const outcome = presetEntry('p1', input('grids'), lookup)
    expect(lookup).toHaveBeenCalledWith(input('grids'))
    expect(outcome).toMatchObject({ entry: { groupId: 'preset:grids', paths: [0], mode: 'hide' } })
  })

  it('carries the note that Structure only kept the plain lines', () => {
    const found = { group: group('preset:structure-only', [0]), reason: null }
    expect(presetEntry('p1', input('structure-only'), () => found)).not.toHaveProperty('note')
    expect(
      presetEntry('p1', input('structure-only'), () => ({ ...found, linesKept: true })),
    ).toMatchObject({ note: DRAWING_LINES_KEPT_NOTE })
  })

  it('says when the page shows none, or what the matcher says', () => {
    expect(presetEntry('p1', input('grids'), () => ({ group: null, reason: null }))).toEqual({
      message: noPresetItemsText('grids'),
    })
    expect(noPresetItemsText('tags-text')).toBe('No tags or text shown on this page')
    expect(
      presetEntry('p1', input('hatch'), () => ({ group: null, reason: 'Still reading' })),
    ).toEqual({ message: 'Still reading' })
  })

  it('names five presets by action', () => {
    expect(DRAWING_PRESET_ACTION_IDS).toHaveLength(5)
    expect(drawingPresetOfAction('hide-drawing-structure-only')).toBe('structure-only')
    expect(drawingPresetOfAction('hide-element')).toBeNull()
  })
})

describe('why a page cannot hide', () => {
  it('has no reason for a page not read, or one that can', () => {
    expect(drawingHideBlock(null)).toBeNull()
    expect(drawingHideBlock(page())).toBeNull()
  })

  it('names a too dense page, one without ordinals and a scan', () => {
    expect(drawingHideBlock({ ...page(), tooDense: true })).toBe(DRAWING_HIDE_TOO_DENSE)
    expect(drawingHideBlock({ ...page(), ordinalCount: undefined })).toBe(DRAWING_HIDE_NO_ORDINALS)
    const scan = page()
    const empty = {
      ...scan,
      paths: { ...scan.paths!, count: 0 },
      texts: { ...scan.texts!, count: 0 },
    }
    expect(drawingHideBlock(empty)).toBe(DRAWING_HIDE_SCAN)
  })
})

describe('Reveal Hidden over a page (HS-3)', () => {
  const entries = [entryOf('lines', [0, 3]), entryOf('text', [], [0]), entryOf('c', [], [2])]

  it('draws the entries’ segments and text boxes, not what could not be hidden', () => {
    const items = hiddenDrawingOverlayItems(entries, page(), entries[1])
    expect(items.map((item) => item.kind)).toEqual(['edges', 'edges', 'edges'])
    expect(items[0].linesMm).toEqual([{ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }])
    // A chain's two texts, four sides each.
    expect(items[1].linesMm).toHaveLength(8)
    expect(items[1].tint).not.toBe(items[0].tint)
  })

  it('picks the hidden group under a point', () => {
    const lines = page()
    expect(hiddenDrawingAt(entries, lines, { x: 50, y: 0.4 }, 1)).toBe(entries[0])
    expect(hiddenDrawingAt(entries, lines, { x: 7, y: 42 }, 1)).toBe(entries[1])
    expect(hiddenDrawingAt(entries, lines, { x: 50, y: 2 }, 1)).toBeNull()
    // Not hidden: the line at y = 10, and the path that clips.
    expect(hiddenDrawingAt(entries, lines, { x: 50, y: 10 }, 1)).toBeNull()
    expect(hiddenDrawingAt(entries, lines, { x: 50, y: 30 }, 1)).toBeNull()
  })

  it('tells whether an area holds hidden items (HS5)', () => {
    const lines = page()
    const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
      minX,
      minY,
      maxX,
      maxY,
    })
    expect(hiddenDrawingInBox(entries, lines, box(40, -5, 60, 5))).toBe(true)
    expect(hiddenDrawingInBox(entries, lines, box(40, 8, 60, 12))).toBe(false)
    expect(hiddenDrawingInBox(entries, lines, box(6, 41, 8, 43))).toBe(true)
    expect(hiddenDrawingInBox(entries, lines, box(200, 0, 210, 100))).toBe(false)
  })
})

describe('hiddenSegments', () => {
  const reading = page()
  const mask = hiddenMaskOf([1], reading.ordinalCount!)!

  it('names what a mask hides in the same reading', () => {
    expect(hiddenSegments(mask, reading, reading)).toEqual([1])
  })

  it('reads a target without the annotations that end the reading', () => {
    const target = { ...reading, segmentCount: 2, coords: reading.coords.slice(0, 8) }
    expect(hiddenSegments(mask, reading, target)).toEqual([1])
    const end = hiddenMaskOf([1, 2], reading.ordinalCount!)!
    expect(hiddenSegments(end, reading, target)).toEqual([1])
  })

  it('never takes a path that clips', () => {
    const all = hiddenMaskOf([0, 1, 2, 3], reading.ordinalCount!)!
    const clip = reading.paths!.firstSegment[3]
    expect(hiddenSegments(all, reading, reading)).not.toContain(clip)
  })

  it('tells nothing when the readings differ', () => {
    const coords = reading.coords.slice()
    coords[0] += 1
    expect(hiddenSegments(mask, reading, { ...reading, coords })).toBeNull()
    expect(
      hiddenSegments(mask, reading, { ...reading, segmentCount: reading.segmentCount + 1 }),
    ).toBeNull()
    const other = hiddenMaskOf([1], reading.ordinalCount! + 1)!
    expect(hiddenSegments(other, reading, reading)).toBeNull()
  })
})

describe('a drawing entry with its eye open', () => {
  const entry = groupEntry(
    {
      pageId: 'page-1',
      group: { id: 'g', label: '2 lines', kind: 'line', count: 2, paths: [0, 1], texts: [] },
    },
    page(),
  )!
  const hidden = addDrawingEntry(EMPTY_HIDE_ISOLATE, entry)
  const key = hiddenEntryKey(entry)
  const open = setDrawingEntryOff(hidden, key, true)

  it('stays in the set, hides nothing and leaves the masks', () => {
    expect(hiddenDrawingEntries(open)).toHaveLength(1)
    expect(activeDrawingEntries(hiddenDrawingEntries(open))).toEqual([])
    expect(hideIsolateHiding(hidden)).toBe(true)
    expect(hideIsolateHiding(open)).toBe(false)
    expect(createHiddenDrawingMasks()(open)).toBeNull()
  })

  it('turns back with the same mask, and changes nothing when already so', () => {
    const memo = createHiddenDrawingMasks()
    const key0 = memo(hidden)?.maskOf('page-1')?.key
    expect(memo(setDrawingEntryOff(open, key, false))?.maskOf('page-1')?.key).toBe(key0)
    expect(setDrawingEntryOff(hidden, key, false)).toBe(hidden)
    expect(setDrawingEntryOff(open, key, true)).toBe(open)
  })

  it('hiding the same group again closes the eye', () => {
    const again = addDrawingEntry(open, entry)
    expect(activeDrawingEntries(hiddenDrawingEntries(again))).toHaveLength(1)
    expect(addDrawingEntry(hidden, entry)).toBe(hidden)
  })

  it('a condition still counts as hiding beside it', () => {
    expect(hideIsolateHiding(setConditionsEye(open, ['c'], 'dimmed'))).toBe(true)
  })
})

describe('three-state eyes', () => {
  const modeIn = (state: HideIsolateState) => state.entries.map((entry) => entry.mode)

  it('takes a condition round: dimmed, hidden, shown', () => {
    const dimmed = setConditionsEye(EMPTY_HIDE_ISOLATE, ['c'], 'dimmed')
    expect(modeIn(dimmed)).toEqual(['dim'])
    const hidden = setConditionsEye(dimmed, ['c'], 'hidden')
    expect(modeIn(hidden)).toEqual(['hide'])
    expect(modeIn(setConditionsEye(hidden, ['c'], 'dimmed'))).toEqual(['dim'])
    expect(setConditionsEye(hidden, ['c'], 'shown').entries).toEqual([])
  })

  it('takes category values round, (No value) too', () => {
    const dimmed = setCategoriesEye(EMPTY_HIDE_ISOLATE, 's', ['a', null], 'dimmed')
    expect(modeIn(dimmed)).toEqual(['dim', 'dim'])
    const hidden = setCategoriesEye(dimmed, 's', ['a', null], 'hidden')
    expect(modeIn(hidden)).toEqual(['hide', 'hide'])
    expect(setCategoriesEye(hidden, 's', ['a', null], 'shown').entries).toEqual([])
  })
})

describe('rules (HS-5)', () => {
  const entryOn = (pageId: string) =>
    groupEntry(
      {
        pageId,
        group: {
          id: 'preset:grids',
          label: '2 gridlines',
          kind: 'grid',
          count: 2,
          paths: [0, 1],
          texts: [],
        },
      },
      page(),
    )!
  const held = addDrawingEntry(EMPTY_HIDE_ISOLATE, entryOn('p1'))
  const applied = applyDrawingRule(held, 'grids', 'Hide grids', 'all')
  const rule = applied.rules![0]

  it('takes in the sheet it came from', () => {
    expect(presetOfEntry(entryOn('p1'))).toBe('grids')
    expect(hiddenEntryKey(entryOn('p1'))).toBe(presetEntryKey('p1', 'grids'))
    expect(rule.done).toEqual(['p1'])
    expect(hiddenDrawingEntries(applied)[0].ruleId).toBe('rule:grids')
  })

  it('reads the sheet nearest first, and skips what it answered and what has no content yet', () => {
    const pages = ['p1', 'p2', 'p3', 'p4']
    expect(nextRuleSheet([rule], pages, 'p3', new Set())?.pageId).toBe('p3')
    expect(nextRuleSheet([rule], pages, 'p3', new Set(['p3']))?.pageId).toBe('p2')
    expect(nextRuleSheet([{ ...rule, done: pages }], pages, 'p3', new Set())).toBeNull()
    expect(nextRuleSheet([{ ...rule, off: true }], pages, 'p3', new Set())).toBeNull()
  })

  it('all takes a sheet added later; a list does not', () => {
    expect(nextRuleSheet([rule], ['p1', 'new'], 'p1', new Set())?.pageId).toBe('new')
    const listed = { ...rule, pages: ['p1'] }
    expect(nextRuleSheet([listed], ['p1', 'new'], 'p1', new Set())).toBeNull()
  })

  it('applied again keeps its sheets, and all stays all', () => {
    const list = applyDrawingRule(EMPTY_HIDE_ISOLATE, 'grids', 'Hide grids', ['p1'])
    expect(applyDrawingRule(list, 'grids', 'Hide grids', ['p2']).rules![0].pages).toEqual([
      'p1',
      'p2',
    ])
    expect(applyDrawingRule(applied, 'grids', 'Hide grids', ['p2']).rules![0].pages).toBe('all')
  })

  it('makes one row of its sheets, with those with nothing to hide counted as read', () => {
    let next = ruleSheetDone(applied, rule.id, 'p2', entryOn('p2'))
    next = ruleSheetDone(next, rule.id, 'p3', null)
    const pages = ['p1', 'p2', 'p3', 'p4']
    const rows = hiddenDrawingRows(hiddenDrawingEntries(next), next.rules!, pages)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: rule.id, label: 'Hide grids', preset: 'grids' })
    expect(rows[0].sheets).toBe('2 of 4 sheets…')
    const done = ruleSheetDone(next, rule.id, 'p4', null)
    expect(hiddenDrawingRows(hiddenDrawingEntries(done), done.rules!, pages)[0].sheets).toBe(
      '2 of 4 sheets',
    )
  })

  it('turns and goes as one, and a sheet read after it went adds nothing', () => {
    const next = ruleSheetDone(applied, rule.id, 'p2', entryOn('p2'))
    const open = setDrawingRuleOff(next, rule.id, true)
    expect(createHiddenDrawingMasks()(open)).toBeNull()
    expect(hideIsolateHiding(open)).toBe(false)
    expect(nextRuleSheet(open.rules!, ['p1', 'p2', 'p3'], 'p1', new Set())).toBeNull()
    const gone = removeDrawingRule(next, rule.id)
    expect(gone).toBe(EMPTY_HIDE_ISOLATE)
    expect(ruleSheetDone(gone, rule.id, 'p3', entryOn('p3'))).toBe(gone)
  })

  it('stays through changes to the rest of the set', () => {
    const next = setConditionsEye(applied, ['c'], 'hidden')
    expect(setConditionsEye(next, ['c'], 'shown').rules).toHaveLength(1)
  })
})

describe('hidden-draw-state', () => {
  describe('hidden draw state', () => {
    it('holds the last drawing’s answer per file and page, telling only of a change', () => {
      const listener = vi.fn()
      const stop = subscribeHiddenDrawn(listener)
      expect(hiddenDrawnWhole('f', 1)).toBe(false)

      noteHiddenDrawn('f', 1, true)
      expect(listener).not.toHaveBeenCalled()

      noteHiddenDrawn('f', 1, false)
      noteHiddenDrawn('f', 1, false)
      expect(hiddenDrawnWhole('f', 1)).toBe(true)
      expect(hiddenDrawnWhole('f', 2)).toBe(false)
      expect(hiddenDrawnWhole('g', 1)).toBe(false)
      expect(listener).toHaveBeenCalledOnce()

      // A later drawing that matches (form values gone) takes the notice away.
      noteHiddenDrawn('f', 1, true)
      expect(hiddenDrawnWhole('f', 1)).toBe(false)
      expect(listener).toHaveBeenCalledTimes(2)

      noteHiddenDrawn('f', 1, false)
      clearHiddenDrawn('f', 1)
      clearHiddenDrawn('f', 1)
      expect(hiddenDrawnWhole('f', 1)).toBe(false)
      expect(listener).toHaveBeenCalledTimes(4)

      stop()
      noteHiddenDrawn('f', 1, false)
      expect(listener).toHaveBeenCalledTimes(4)
      clearHiddenDrawn('f', 1)
    })
  })
})
