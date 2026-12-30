/**
 * The References panel's pure parts: reading a level, where each reference stands, the tree, the
 * cache keys, placing, the reader's rounds, and an Element board's occurrences. Clip plan (DB3) is
 * tested here too.
 */
import { describe, expect, it, vi } from 'vitest'
import { boardDocumentErrors, createBoardDocument } from '../../board/document'
import type { BoardClip } from '../../board/model'
import type { IndexedCallout } from '../drawing-index/passes'
import type { DrawingView } from '../drawing/views'
import type { PdfZoneMarkup } from '../model/markup'
import { BoardStore } from './board-store'
import { zoneClipRegion } from './clip-plan'
import { addItems } from './edits'
import { ReferenceLevelCache, referenceCacheKey } from './references-cache'
import {
  arrangeReferencePlacements,
  placeReferences,
  referencePlacementOf,
} from './references-place'
import {
  type BoardReference,
  type CollectDocument,
  type CollectReading,
  type ReferenceScope,
  readElementOccurrences,
  readReferenceLevel,
  referenceName,
  scopeOf,
} from './references-read'
import { ReferenceReader } from './references-run'
import {
  notPlacedReferences,
  referenceCounts,
  referenceState,
  referenceTree,
  rowsOfCallout,
} from './references-states'
import type { ProjectSheet } from '../../persistence/project-register'
import { registerSourcePdfs, withRegisterSources } from './register-sources'
import { createPdfDocument } from '../model/factory'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkState,
  noJoinedLines,
  type PageLinework,
} from '../view/linework-cache'
import { snapStripPoint } from './strip-snap'

const box = (x: number, y: number, width: number, height: number) => ({
  kind: 'box' as const,
  box: { x, y, width, height },
})

const callout = (
  id: string,
  reference: string,
  detail: string | null,
  sheet: string,
  at: { x: number; y: number },
  documentId?: string,
): IndexedCallout => ({
  id,
  text: reference,
  detail,
  sheet,
  boxMm: { minX: at.x - 5, minY: at.y - 2, maxX: at.x + 5, maxY: at.y + 2 },
  reference,
  hotspot: { center: at, widthMm: 10, heightMm: 4, rotationDeg: 0 },
  targets: [{ sheet, ...(documentId ? { documentId } : {}) }],
})

const view = (number: string, x: number, y: number, title = `DETAIL ${number}`): DrawingView => ({
  id: `v${number}`,
  number,
  title,
  titleBoxMm: null,
  scale: null,
  boxMm: { minX: x, minY: y, maxX: x + 100, maxY: y + 80 },
  rotation: 0,
  source: 'title',
  confidence: 'high',
})

/**
 * pdf-1: the plan A-101 (p1) calls out 5/A-501 and SEE A-201; A-201 (p2) is whole; A-501 (p5)
 * has views 5 (calls out 7/A-501 and 9/S-501 of pdf-2) and 7 (calls out 8/A-501, a third level).
 * pdf-2: S-501 (q1), view 9.
 */
function documents(options: { indexed?: boolean; withPdf2?: boolean | null } = {}) {
  const indexed = options.indexed ?? true
  const pdf1: CollectDocument = {
    pages: [
      { id: 'p1', label: '1', sheetNumber: 'A-101', region: box(0, 0, 800, 550) },
      { id: 'p2', label: '2', sheetNumber: 'A-201', region: box(0, 0, 800, 550) },
      { id: 'p5', label: '5', sheetNumber: 'A-501', region: box(0, 0, 800, 550) },
    ],
    callouts: (pageId) =>
      !indexed
        ? null
        : ((
            {
              p1: [
                callout('c5', '5/A-501', '5', 'A-501', { x: 300, y: 400 }),
                callout('cs', 'SEE A-201', null, 'A-201', { x: 100, y: 450 }),
                callout('cx', '3/A-999', '3', 'A-999', { x: 200, y: 200 }),
                // The sheet's own number in its title block.
                callout('cown', 'A-101', null, 'A-101', { x: 500, y: 30 }),
                // Outside the plan clip's region.
                callout('co', '6/A-501', '6', 'A-501', { x: 700, y: 500 }),
              ],
              p5: [
                callout('c7', '7/A-501', '7', 'A-501', { x: 30, y: 30 }),
                callout('c9', '9/S-501', '9', 'S-501', { x: 60, y: 30 }, 'pdf-2'),
                // Its own title, inside view 5.
                callout('cself', '5/A-501', '5', 'A-501', { x: 50, y: 10 }),
                callout('c8', '8/A-501', '8', 'A-501', { x: 230, y: 30 }),
              ],
              p2: [],
            } as Record<string, IndexedCallout[]>
          )[pageId] ?? []),
    views: (pageId) =>
      !indexed
        ? null
        : pageId === 'p5'
          ? [view('5', 0, 0), view('7', 200, 0), view('8', 400, 0)]
          : [],
  }
  const pdf2: CollectDocument = {
    pages: [{ id: 'q1', label: 'S-501', sheetNumber: 'S-501', region: box(0, 0, 800, 550) }],
    callouts: () => [],
    views: () => [view('9', 0, 0)],
  }
  const reading: CollectReading = {
    document: (id) =>
      id === 'pdf-1'
        ? pdf1
        : id === 'pdf-2'
          ? options.withPdf2 === undefined || options.withPdf2 === true
            ? pdf2
            : options.withPdf2 === null
              ? null
              : undefined
          : null,
  }
  return reading
}

const plan: BoardClip = {
  kind: 'clip',
  id: 'plan',
  name: 'Plan',
  source: { documentId: 'pdf-1', pageId: 'p1', region: box(0, 0, 600, 480) },
  placement: { x: 0, y: 0, rotationDeg: 0, zoom: 1 },
  showMarkups: true,
}

const writer = { saveBoard: async (document: unknown) => document }

const level = (scope: ReferenceScope, reading = documents()) =>
  readReferenceLevel({ scope, reading })

/** The references of `scope`, by callout. */
const byRef = (references: readonly BoardReference[], ref: string) =>
  references.find((reference) => reference.callout.reference === ref)

/** The clip of view 5 of A-501, placed. */
const placedFive: BoardClip = {
  ...plan,
  id: 'five',
  name: 'Five',
  source: {
    documentId: 'pdf-1',
    pageId: 'p5',
    region: box(0, 0, 100, 80),
    viewRef: { detail: '5', sheet: 'A-501' },
  },
  placement: { x: 900, y: 0, rotationDeg: 0, zoom: 1 },
}

describe('readReferenceLevel (BA16, DB6)', () => {
  it('resolves the callouts in the region to views and sheets, with reasons', () => {
    const read = level(scopeOf(plan.source))
    expect(read.unread).toEqual([])
    expect(read.unindexed).toEqual([])
    // SEE A-201 (whole sheet), 5/A-501 (view), 3/A-999 unresolved; 6/A-501 is outside the region.
    expect(read.references.map((r) => r.callout.reference)).toEqual([
      'SEE A-201',
      '5/A-501',
      '3/A-999',
    ])
    expect(byRef(read.references, 'SEE A-201')?.target).toEqual({
      documentId: 'pdf-1',
      pageId: 'p2',
      region: box(0, 0, 800, 550),
    })
    const five = byRef(read.references, '5/A-501')!
    expect(five.target?.viewRef).toEqual({ detail: '5', sheet: 'A-501', title: 'DETAIL 5' })
    expect(five.target?.region).toEqual(box(0, 0, 100, 80))
    expect(five.calloutIds).toEqual(['c5'])
    expect(referenceName(five)).toBe('5/A-501 · DETAIL 5')
    expect(byRef(read.references, '3/A-999')?.unresolved).toBe(
      'Sheet A-999 is not in this PDF or its project.',
    )
    // Keys are stable from one read to the next.
    expect(level(scopeOf(plan.source)).references.map((r) => r.key)).toEqual(
      read.references.map((r) => r.key),
    )
  })

  it('leaves out a sheet’s own number', () => {
    const inPlan = level(scopeOf(plan.source)).references
    expect(inPlan.map((r) => r.callout.reference)).not.toContain('A-101')
  })

  it('leaves out a view’s own title and reads the set’s other PDF', () => {
    const inFive = level(scopeOf(placedFive.source)).references
    expect(inFive.map((r) => r.callout.reference)).toEqual(['7/A-501', '9/S-501'])
    expect(byRef(inFive, '9/S-501')?.target).toMatchObject({ documentId: 'pdf-2', pageId: 'q1' })
  })

  it('makes several callouts naming one view one reference', () => {
    const twice: CollectReading = {
      document: (id) => {
        const document = documents().document(id)
        if (!document || id !== 'pdf-1') return document
        return {
          ...document,
          callouts: (pageId) =>
            pageId === 'p1'
              ? [
                  callout('c5', '5/A-501', '5', 'A-501', { x: 300, y: 400 }),
                  callout('c5b', '5/A-501', '5', 'A-501', { x: 100, y: 100 }),
                ]
              : document.callouts(pageId),
        }
      },
    }
    const read = level(scopeOf(plan.source), twice)
    expect(read.references).toHaveLength(1)
    expect(read.references[0].calloutIds).toEqual(['c5', 'c5b'])
  })

  it('says which documents to read or index, and why a callout stays unresolved', () => {
    const notIndexed = level(scopeOf(plan.source), documents({ indexed: false }))
    expect(notIndexed.unindexed).toEqual(['pdf-1'])
    expect(notIndexed.references).toEqual([])
    const unread = level(scopeOf(placedFive.source), documents({ withPdf2: false }))
    expect(unread.unread).toEqual(['pdf-2'])
    expect(byRef(unread.references, '9/S-501')?.unresolved).toMatch(/still being read/)
    const missing = level(scopeOf(placedFive.source), documents({ withPdf2: null }))
    expect(missing.unread).toEqual([])
    expect(byRef(missing.references, '9/S-501')?.unresolved).toMatch(
      /not in this PDF or its project/,
    )
  })
})

describe('where a reference stands (BA17)', () => {
  it('is on the board, not placed or unresolved', () => {
    const references = level(scopeOf(plan.source)).references
    const items = [plan, placedFive]
    expect(referenceState(items, byRef(references, '5/A-501')!)).toEqual({
      kind: 'placed',
      clipId: 'five',
    })
    expect(referenceState(items, byRef(references, 'SEE A-201')!)).toEqual({ kind: 'not-placed' })
    expect(referenceState(items, byRef(references, '3/A-999')!)).toEqual({
      kind: 'unresolved',
      reason: 'Sheet A-999 is not in this PDF or its project.',
    })
    expect(notPlacedReferences(items, references).map((r) => r.callout.reference)).toEqual([
      'SEE A-201',
    ])
    // A view inside a clip of its whole page is on the board too.
    const wholeA501: BoardClip = {
      ...plan,
      id: 'a501',
      source: { documentId: 'pdf-1', pageId: 'p5', region: box(0, 0, 800, 550) },
    }
    expect(referenceState([plan, wholeA501], byRef(references, '5/A-501')!)).toEqual({
      kind: 'placed',
      clipId: 'a501',
    })
  })
})

describe('the references tree (BA17)', () => {
  const tree = (
    items: BoardClip[],
    expanded: ReadonlySet<string>,
    reading: CollectReading = documents(),
    maxDepth?: number,
  ) =>
    referenceTree({
      items,
      references: level(scopeOf(plan.source), reading).references,
      parentClipId: 'plan',
      rootSource: plan.source,
      rootId: 'plan',
      expanded,
      levelOf: (scope) => level(scope, reading).references,
      ...(maxDepth ? { maxDepth } : {}),
    })

  it('expands a reference into the references inside its view, read when expanded', () => {
    const closed = tree([plan], new Set())
    expect(closed.map((row) => [row.reference.callout.reference, row.depth])).toEqual([
      ['SEE A-201', 1],
      ['5/A-501', 1],
      ['3/A-999', 1],
    ])
    const five = closed.find((row) => row.reference.callout.reference === '5/A-501')!
    expect(five.expand).toEqual(scopeOf(five.reference.target!))
    expect(closed.find((row) => row.reference.unresolved)?.expand).toBeNull()
    const open = tree([plan], new Set([five.id]))
    const under = open.filter((row) => row.depth === 2)
    expect(under.map((row) => row.reference.callout.reference)).toEqual(['7/A-501', '9/S-501'])
    // Not placed: nothing to connect from until view 5 is on the board.
    expect(under.every((row) => row.parentClipId === null)).toBe(true)
    // A third level under view 7.
    const seven = under.find((row) => row.reference.callout.reference === '7/A-501')!
    const deeper = tree([plan], new Set([five.id, seven.id]))
    expect(deeper.find((row) => row.reference.callout.reference === '8/A-501')?.depth).toBe(3)
    // Past the deepest level a row does not expand.
    expect(
      tree([plan], new Set([five.id]), documents(), 2).find((r) => r.id === seven.id)?.expand,
    ).toBeNull()
  })

  it('reads a placed reference inside its clip, and its children connect from that clip', () => {
    const rows = tree([plan, placedFive], new Set())
    const five = rows.find((row) => row.reference.callout.reference === '5/A-501')!
    expect(five.state).toEqual({ kind: 'placed', clipId: 'five' })
    expect(five.expand).toEqual(scopeOf(placedFive.source))
    const open = tree([plan, placedFive], new Set([five.id]))
    expect(open.filter((row) => row.depth === 2).every((row) => row.parentClipId === 'five')).toBe(
      true,
    )
  })

  it('marks an expanded level still read as loading, and does not loop', () => {
    const rows = referenceTree({
      items: [plan],
      references: level(scopeOf(plan.source)).references,
      parentClipId: 'plan',
      rootSource: plan.source,
      rootId: 'plan',
      expanded: new Set(['plan>' + level(scopeOf(plan.source)).references[1].key]),
      levelOf: () => null,
    })
    expect(rows[1]).toMatchObject({ expanded: true, loading: true })
    // A callout back to the root's own view does not expand.
    const back: BoardReference = {
      key: 'k',
      callout: { reference: 'back', documentId: 'pdf-1', pageId: 'p5', point: { x: 0, y: 0 } },
      calloutIds: [],
      target: placedFive.source,
    }
    const loop = referenceTree({
      items: [placedFive],
      references: [back],
      parentClipId: 'five',
      rootSource: placedFive.source,
      rootId: 'five',
      expanded: new Set(),
      levelOf: () => [],
    })
    expect(loop[0].expand).toBeNull()
  })

  it('counts by state and finds the rows of a hovered callout', () => {
    const rows = tree([plan, placedFive], new Set())
    expect(referenceCounts(rows)).toEqual({ placed: 1, notPlaced: 1, unresolved: 1 })
    expect(rowsOfCallout(rows, 'plan', 'c5')).toEqual([
      rows.find((row) => row.reference.callout.reference === '5/A-501')!.id,
    ])
    expect(rowsOfCallout(rows, 'other', 'c5')).toEqual([])
  })
})

describe('the references cache (BA19)', () => {
  it('keys a level by document, page, region and the point read near', () => {
    const scope = scopeOf(plan.source)
    expect(referenceCacheKey(scope)).toBe(referenceCacheKey(scopeOf(structuredClone(plan.source))))
    // Rounded to 0.01 mm: a float's noise is the same region.
    expect(referenceCacheKey(scopeOf({ ...plan.source, region: box(0.000001, 0, 600, 480) }))).toBe(
      referenceCacheKey(scope),
    )
    const others = [
      scopeOf({ ...plan.source, region: box(0, 0, 600, 481) }),
      scopeOf({ ...plan.source, pageId: 'p2' }),
      scopeOf({ ...plan.source, documentId: 'pdf-2' }),
      scopeOf(plan.source, { x: 10, y: 10 }),
      scopeOf({
        ...plan.source,
        region: {
          kind: 'polygon',
          points: [
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 0, y: 480 },
          ],
        },
      }),
    ]
    const keys = new Set([referenceCacheKey(scope), ...others.map(referenceCacheKey)])
    expect(keys.size).toBe(others.length + 1)
  })

  it('keeps complete levels, reads incomplete and stale ones again, and drops the oldest', () => {
    const cache = new ReferenceLevelCache(2)
    const a = scopeOf(plan.source)
    const b = scopeOf(placedFive.source)
    const c = scopeOf({ ...plan.source, pageId: 'p2' })
    expect(cache.needsRead(a)).toBe(true)
    cache.set(a, level(a), true)
    cache.set(b, level(b), false)
    expect(cache.needsRead(a)).toBe(false)
    expect(cache.needsRead(b)).toBe(true)
    // The index changed: kept, shown, but read again.
    cache.invalidate()
    expect(cache.peek(a)?.level.references).toHaveLength(3)
    expect(cache.needsRead(a)).toBe(true)
    cache.get(a)
    cache.set(c, level(c), true)
    expect(cache.peek(b)).toBeUndefined()
    expect(cache.peek(a)).toBeDefined()
  })
})

describe('placing references (BA18, DB7)', () => {
  const references = () => level(scopeOf(plan.source)).references

  it('places a reference as a clip with its callout connector in one step', () => {
    const board = createBoardDocument({ name: 'B', items: [plan] })
    const store = new BoardStore(board, writer)
    const five = byRef(references(), '5/A-501')!
    const placement = referencePlacementOf(
      store.document,
      five,
      'plan',
      { x: 800, y: 0 },
      'clip-5',
    )!
    expect(placement.clip.name).toBe('5/A-501 · DETAIL 5')
    expect(placement.connector?.from).toMatchObject({
      kind: 'callout',
      itemId: 'plan',
      calloutId: 'c5',
    })
    expect(placement.connector?.to).toEqual({ kind: 'side', itemId: 'clip-5' })
    store.run(placeReferences([placement]), 'Place reference')
    expect(store.document.items.map((item) => item.kind)).toEqual(['clip', 'clip', 'connector'])
    expect(boardDocumentErrors(store.document)).toEqual([])
    // Now on the board.
    expect(referenceState(store.document.items, five)).toEqual({
      kind: 'placed',
      clipId: 'clip-5',
    })
    store.undo()
    expect(store.document.items).toHaveLength(1)
    expect(referenceState(store.document.items, five).kind).toBe('not-placed')
  })

  it('places without a connector when its callout is on no clip; unresolved has no placement', () => {
    const board = createBoardDocument({ name: 'B', items: [plan] })
    const seven = byRef(level(scopeOf(placedFive.source)).references, '7/A-501')!
    expect(referencePlacementOf(board, seven, null, { x: 0, y: 0 })?.connector).toBeNull()
    expect(
      referencePlacementOf(board, byRef(references(), '3/A-999')!, 'plan', { x: 0, y: 0 }),
    ).toBeNull()
  })

  it('Place all arranges the not placed references around the clip without overlaps', () => {
    const store = new BoardStore(createBoardDocument({ name: 'B', items: [plan] }), writer)
    // Something already right of the plan.
    const blocker: BoardClip = {
      ...plan,
      id: 'blocker',
      source: { ...plan.source, region: box(0, 0, 100, 100) },
      placement: { x: 400, y: 150, rotationDeg: 0, zoom: 1 },
    }
    store.run(addItems([blocker]), 'Add')
    const placements = arrangeReferencePlacements(
      store.document,
      'plan',
      notPlacedReferences(store.document.items, references()),
    )
    // The two resolved references, not the unresolved one.
    expect(placements.map((p) => p.clip.source.pageId).sort()).toEqual(['p2', 'p5'])
    store.run(placeReferences(placements), 'Arrange references')
    const clips = store.document.items.filter((item): item is BoardClip => item.kind === 'clip')
    const boxes = clips.map((clip) => {
      const r = clip.source.region.kind === 'box' ? clip.source.region.box : null
      return {
        x: clip.placement.x - r!.width / 2,
        y: clip.placement.y - r!.height / 2,
        width: r!.width,
        height: r!.height,
      }
    })
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const overlap =
          a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
        expect(overlap, `${clips[i].id} and ${clips[j].id}`).toBe(false)
      }
    expect(store.document.items.filter((item) => item.kind === 'connector')).toHaveLength(2)
    expect(notPlacedReferences(store.document.items, references())).toEqual([])
    expect(boardDocumentErrors(store.document)).toEqual([])
  })
})

describe('the reader (BA19)', () => {
  const page = (id: string, label: string) => ({
    id,
    label,
    widthMm: 800,
    heightMm: 550,
    rotation: 0,
  })

  it('shows what is stored first, then indexes a PDF once and reads again', async () => {
    let indexed = false
    const pdf = { documentId: 'pdf-1', name: 'Arch', pages: [page('p1', '1'), page('p5', '5')] }
    const index = {
      available: () => true,
      read: async () => ({
        sheetNumbers: new Map([
          ['p1', 'A-101'],
          ['p5', 'A-501'],
        ]),
        callouts: new Map(
          indexed
            ? [
                ['p1', [callout('c5', '5/A-501', '5', 'A-501', { x: 300, y: 400 })]],
                ['p5', []],
              ]
            : [],
        ),
        views: new Map(indexed ? [['p5', [view('5', 0, 0)]]] : []),
      }),
      index: vi.fn(async () => {
        indexed = true
        return null
      }),
    }
    const reader = new ReferenceReader({
      readDocument: async () => pdf as never,
      index: index as never,
      idle: async () => {},
      titleBlocks: async () => new Map(),
    })
    const levels: number[] = []
    const outcome = await reader.run(
      (reading) => readReferenceLevel({ scope: scopeOf(plan.source), reading }),
      { onLevel: (read) => levels.push(read.references.length) },
    )
    expect(index.index).toHaveBeenCalledTimes(1)
    expect(outcome.complete).toBe(true)
    expect(outcome.indexed).toEqual(['pdf-1'])
    expect(outcome.level.references.map((r) => r.callout.reference)).toEqual(['5/A-501'])
    // Unread first, then stored (nothing), then after indexing.
    expect(levels.at(-1)).toBe(1)
    // Without indexing, what is stored only: incomplete.
    indexed = false
    const stored = new ReferenceReader({
      readDocument: async () => pdf as never,
      index: index as never,
      idle: async () => {},
      titleBlocks: async () => new Map(),
    })
    const quick = await stored.run(
      (reading) => readReferenceLevel({ scope: scopeOf(plan.source), reading }),
      { index: false },
    )
    expect(quick.complete).toBe(false)
    expect(quick.level.unindexed).toEqual(['pdf-1'])
  })
})

describe('Clip plan (DB3)', () => {
  const zone = (loops: { x: number; y: number }[][]): Pick<PdfZoneMarkup, 'geometry'> => ({
    geometry: { loops },
  })
  const page = { widthMm: 1000, heightMm: 700 }

  it('grows a rectangular zone by the margin with square corners, as a box', () => {
    const region = zoneClipRegion(
      zone([
        [
          { x: 100, y: 100 },
          { x: 300, y: 100 },
          { x: 300, y: 200 },
          { x: 100, y: 200 },
        ],
      ]),
      10,
      page,
    )
    expect(region).toEqual(box(90, 90, 220, 120))
  })

  it('keeps an L as a polygon, ignores holes and cuts the margin at the page', () => {
    const region = zoneClipRegion(
      zone([
        [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
          { x: 200, y: 100 },
          { x: 100, y: 100 },
          { x: 100, y: 200 },
          { x: 0, y: 200 },
        ],
        [
          { x: 20, y: 20 },
          { x: 40, y: 20 },
          { x: 40, y: 40 },
        ],
      ]),
      10,
      page,
    )
    expect(region?.kind).toBe('polygon')
    const points = region?.kind === 'polygon' ? region.points : []
    expect(points).toHaveLength(6)
    expect(Math.min(...points.map((p) => p.x))).toBe(0)
    expect(Math.max(...points.map((p) => p.x))).toBe(210)
    expect(Math.max(...points.map((p) => p.y))).toBe(210)
  })

  it('joins zones in pieces into one outline', () => {
    const square = (x: number) => [
      { x, y: 300 },
      { x: x + 50, y: 300 },
      { x: x + 50, y: 350 },
      { x, y: 350 },
    ]
    const region = zoneClipRegion(zone([square(100), square(400)]), 5, page)
    expect(region).toEqual(box(95, 295, 360, 60))
  })
})

describe('an Element board’s occurrences (DB15, DB-7)', () => {
  const element = {
    mark: 'C-12',
    occurrences: [
      // On the plan clip: the anchor of the occurrences' connectors.
      { documentId: 'pdf-1', pageId: 'p1', atMm: { x: 100, y: 100 } },
      // In view 7 of A-501, with 8/A-501 called out next to it.
      { documentId: 'pdf-1', pageId: 'p5', atMm: { x: 230, y: 40 } },
      // On A-201, which has no views: a window of the page.
      { documentId: 'pdf-1', pageId: 'p2', atMm: { x: 700, y: 500 } },
      // The same window again is listed once.
      { documentId: 'pdf-1', pageId: 'p2', atMm: { x: 700, y: 500 } },
    ],
  }

  it('lists the other occurrences, each expanding to the callouts near it', () => {
    const read = readElementOccurrences({ element, root: plan, reading: documents() })
    expect(read.references.map((r) => r.callout.reference)).toEqual([
      'C-12 · A-501',
      'C-12 · A-201',
    ])
    // From the element on the plan, to the plan around the occurrence cut to its view.
    expect(read.references[0]).toMatchObject({
      callout: { documentId: 'pdf-1', pageId: 'p1', point: { x: 100, y: 100 } },
      target: { documentId: 'pdf-1', pageId: 'p5', region: box(200, 0, 90, 80) },
      near: { x: 230, y: 40 },
    })
    expect(read.references[1].target?.region).toEqual(box(640, 440, 120, 110))
    // 8/A-501 next to it; 7/A-501 is far from it.
    const rows = referenceTree({
      items: [plan],
      references: read.references,
      parentClipId: 'plan',
      rootId: 'occurrences',
      expanded: new Set([`occurrences>${read.references[0].key}`]),
      levelOf: (scope) => level(scope).references,
    })
    expect(
      rows.filter((row) => row.depth === 2).map((row) => row.reference.callout.reference),
    ).toEqual(['8/A-501'])
    // Placing an occurrence connects it from the element on the plan.
    const placed = referencePlacementOf(
      createBoardDocument({ name: 'C-12', type: 'element', items: [plan] }),
      read.references[0],
      'plan',
      { x: 800, y: 0 },
    )
    expect(placed?.connector?.from).toMatchObject({ itemId: 'plan', point: { x: 100, y: 100 } })
  })

  it('shows an occurrence on a clip as on the board, and asks for unindexed pages', () => {
    const onBoard: BoardClip = {
      ...plan,
      id: 'a201',
      source: { documentId: 'pdf-1', pageId: 'p2', region: box(0, 0, 800, 550) },
      placement: { x: 900, y: 0, rotationDeg: 0, zoom: 1 },
    }
    const read = readElementOccurrences({ element, root: plan, reading: documents() })
    const a201 = read.references.find((r) => r.callout.reference === 'C-12 · A-201')!
    expect(referenceState([plan, onBoard], a201)).toEqual({ kind: 'placed', clipId: 'a201' })
    expect(
      readElementOccurrences({ element, root: plan, reading: documents({ indexed: false }) })
        .unindexed,
    ).toEqual(['pdf-1'])
  })
})

describe('register-sources', () => {
  const sheets = [
    {
      id: 's1',
      number: 'A-101',
      title: 'Plan',
      revisions: [
        { documentId: 'sf-old', pageId: 'sf-old-p0' },
        { documentId: 'sf-a', pageId: 'sf-a-p0' },
      ],
    },
    { id: 's2', number: 'S-201', revisions: [{ documentId: 'sf-s', pageId: 'sf-s-p0' }] },
    {
      id: 'spec',
      number: '092900',
      kind: 'spec',
      revisions: [{ documentId: 'sf-x', pageId: 'p' }],
    },
  ] as unknown as ProjectSheet[]

  describe('register sheets as board sources (SG-11)', () => {
    it('lists the drawing sheets at their current revisions', () => {
      expect(registerSourcePdfs(sheets)).toEqual([
        {
          documentId: 'sf-a',
          pageId: 'sf-a-p0',
          sheetId: 's1',
          name: 'A-101 Plan',
        },
        { documentId: 'sf-s', pageId: 'sf-s-p0', sheetId: 's2', name: 'S-201' },
      ])
      expect(registerSourcePdfs(null)).toEqual([])
    })

    it('puts them before the library’s PDFs in a picker', () => {
      expect(withRegisterSources(sheets, [{ id: 'pdf-1', name: 'Volume' }])).toEqual([
        { id: 'sf-a', name: 'A-101 Plan' },
        { id: 'sf-s', name: 'S-201' },
        { id: 'pdf-1', name: 'Volume' },
      ])
      expect(withRegisterSources(undefined, [{ id: 'pdf-1', name: 'Volume' }])).toEqual([
        { id: 'pdf-1', name: 'Volume' },
      ])
    })
  })
})

describe('strip-snap', () => {
  /** One page with two crossing lines of linework (page index 0): 0,0–100,0 and 50,−20–50,20. */
  function lines(): PageLinework {
    const coords = new Float64Array([0, 0, 100, 0, 50, -20, 50, 20])
    return {
      pageIndex: 0,
      segmentCount: 2,
      coords,
      segmentGroups: new Int32Array([-1, -1]),
      segmentArcs: new Int32Array([-1, -1]),
      segmentFlags: new Uint8Array(2).fill(LINEWORK_START_VERTEX | LINEWORK_END_VERTEX),
      arcs: [],
      groups: [],
      ...noJoinedLines(2),
      tooDense: false,
    }
  }

  const document = createPdfDocument({
    documentId: 'pdf',
    name: 'Plan',
    assetId: 'a'.repeat(64),
    fileName: 'Plan.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 }],
  })
  const pageId = document.pages[0].id
  const index = createLineworkIndex(lines(), () => undefined)
  const content = { linework: (): LineworkState => ({ status: 'ready', index }) }

  describe('strip snapping on the PDF snap engine (DB-R)', () => {
    it('snaps to the page linework: its ends and crossings, inside the clip', () => {
      const snap = (x: number, y: number, points?: { x: number; y: number }[]) =>
        snapStripPoint({
          document,
          pageId,
          point: { x, y },
          toleranceMm: 3,
          content,
          ...(points && { region: { kind: 'polygon' as const, points } }),
        })
      expect(snap(99, 1)).toEqual({ x: 100, y: 0 })
      expect(snap(51, 1)).toEqual({ x: 50, y: 0 })
      // Outside the clip's region: not taken.
      expect(
        snap(99, 1, [
          { x: 0, y: -50 },
          { x: 60, y: -50 },
          { x: 60, y: 50 },
          { x: 0, y: 50 },
        ]),
      ).toBeNull()
      // Nothing near.
      expect(snap(200, 200)).toBeNull()
    })

    it('takes the markups only without linework', () => {
      expect(
        snapStripPoint({ document, pageId, point: { x: 99, y: 1 }, toleranceMm: 3 }),
      ).toBeNull()
    })
  })
})
