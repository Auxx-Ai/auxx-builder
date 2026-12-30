import { describe, expect, it, vi } from 'vitest'
import { createBoardDocument } from '../../board/document'
import { newConnector } from '../../board/connectors'
import type { BoardClip, BoardConnector, BoardLoop } from '../../board/model'
import type { DrawingView } from '../drawing/views'
import { versionsCompareRequest } from '../compare/compare-model'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { BoardStore } from './board-store'
import { ClipSourceResolver, withFilePages } from './clip-sources'
import {
  clipsToFollow,
  clipsWithNewerVersions,
  clipUpdateOf,
  clipVersionState,
  followKey,
  keepClipVersions,
  pinClipVersions,
  reanchoredConnector,
  setBoardRevisions,
  updateClipVersions,
} from './clip-versions'
import { clipOf } from './edits'
import { pageToBoard } from '../../board/geometry'
import { applyAffine } from '../../geometry/affine2'
import { applyClipOutline, clipOutlineOf } from './clip-outline'
import { sheetFileDocument } from '../intake/sheet-file'
import { PROJECT_STORE } from '../store/project-types'

const SHEET = { widthMm: 841, heightMm: 594 }

/** A PDF whose sheet S-201 went p1 → p2 → p3 through two slip sheets (`chain`) or none. */
const pdf = (chain: 1 | 2 | 3 = 3, assetId = 'a'.repeat(64)): PdfDocument => {
  const document = createPdfDocument({
    assetId,
    fileName: 'S.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({ sourceIndex, ...SHEET, rotation: 0 as const })),
    documentId: 'pdf-1',
  })
  const [p1, p2, p3] = document.pages
  p1.id = 'p1'
  p2.id = 'p2'
  p3.id = 'p3'
  for (const page of document.pages) page.label = 'S-201'
  const chainPages = [p1, p2, p3].slice(0, chain)
  const current = chainPages[chainPages.length - 1]
  document.pages = [current]
  document.pageVersions = chainPages.slice(0, -1).map((page, i) => ({
    ...page,
    supersededBy: chainPages[i + 1].id,
    ...(i ? { previousVersionId: chainPages[i - 1].id } : {}),
  }))
  if (chain > 1) current.previousVersionId = chainPages[chainPages.length - 2].id
  return document
}

const clip = (id: string, pageId = 'p1', extra: Partial<BoardClip> = {}): BoardClip => ({
  ...clipOf(
    {
      source: {
        documentId: 'pdf-1',
        pageId,
        region: { kind: 'box', box: { x: 10, y: 10, width: 100, height: 50 } },
      },
      at: { x: 0, y: 0 },
    },
    id,
  ),
  ...extra,
})

const view = (number: string | null, title: string | null, x: number): DrawingView => ({
  id: 'v1',
  number,
  title,
  titleBoxMm: null,
  scale: null,
  boxMm: { minX: x, minY: 20, maxX: x + 200, maxY: 120 },
  rotation: 0,
  source: 'title',
  confidence: 'high',
})

const viewRef = { detail: '3', sheet: 'S-201', title: 'WALL SECTION' }

describe('clip version state (DB-4)', () => {
  it('is current, newer, kept or gone', () => {
    const document = pdf()
    expect(clipVersionState(clip('a', 'p3'), document)).toEqual({ kind: 'current' })
    expect(clipVersionState(clip('a'), null)).toEqual({ kind: 'current' })
    expect(clipVersionState(clip('a'), document)).toEqual({
      kind: 'newer',
      currentPageId: 'p3',
      currentDocumentId: 'pdf-1',
    })
    expect(clipVersionState(clip('a', 'x'), document)).toEqual({ kind: 'gone' })
    expect(clipVersionState(clip('a', 'p1', { version: { pinned: true } }), document)).toEqual({
      kind: 'kept',
      currentPageId: 'p3',
      currentDocumentId: 'pdf-1',
      pinned: true,
    })
    expect(
      clipVersionState(clip('a', 'p1', { version: { declinedPageId: 'p3' } }), document).kind,
    ).toBe('kept')
  })

  it('offers again a version newer than the one declined', () => {
    const declined = clip('a', 'p1', { version: { declinedPageId: 'p2' } })
    expect(clipVersionState(declined, pdf(2)).kind).toBe('kept')
    expect(clipVersionState(declined, pdf(3))).toEqual({
      kind: 'newer',
      currentPageId: 'p3',
      currentDocumentId: 'pdf-1',
    })
  })

  it('lists the clips offered a newer version, locked and kept ones left out', () => {
    const board = createBoardDocument({
      name: 'B',
      items: [
        clip('a'),
        clip('b', 'p3'),
        clip('c', 'p1', { locked: true }),
        clip('d', 'p2', { version: { pinned: true } }),
        clip('e', 'p2'),
      ],
    })
    const list = clipsWithNewerVersions(board, () => pdf())
    expect(list.map(({ clip, currentPageId }) => [clip.id, currentPageId])).toEqual([
      ['a', 'p3'],
      ['e', 'p3'],
    ])
  })

  it('follows by itself only with the board setting, once per page and session', () => {
    const board = createBoardDocument({ name: 'B', items: [clip('a'), clip('b')] })
    expect(clipsToFollow(board, () => pdf(), new Set())).toEqual([])
    board.settings.revisions = 'follow'
    const followed = new Set([followKey('a', 'p3')])
    expect(clipsToFollow(board, () => pdf(), followed).map(({ clip }) => clip.id)).toEqual(['b'])
  })
})

describe('Update (DB-4)', () => {
  it('keeps the region of a clip without a view reference', async () => {
    const views = vi.fn()
    const update = await clipUpdateOf(clip('a'), pdf(), 'p3', { views })
    expect(update).toMatchObject({ clipId: 'a', fromPageId: 'p1', found: 'kept' })
    expect(update.source).toEqual({
      documentId: 'pdf-1',
      pageId: 'p3',
      region: { kind: 'box', box: { x: 10, y: 10, width: 100, height: 50 } },
    })
    expect(views).not.toHaveBeenCalled()
  })

  it('finds a view again by its detail number on the new page', async () => {
    const withView = clip('a', 'p1', {
      source: { ...clip('a').source, viewRef },
    })
    const update = await clipUpdateOf(withView, pdf(), 'p3', {
      views: async (_document, pageId) =>
        pageId === 'p3'
          ? { sheet: 'S-201', views: [view('2', 'PLAN', 0), view('3', 'Wall section', 400)] }
          : null,
    })
    expect(update.found).toBe('view')
    expect(update.source.region).toEqual({
      kind: 'box',
      box: { x: 400, y: 20, width: 200, height: 100 },
    })
    expect(update.source.viewRef).toEqual({ detail: '3', sheet: 'S-201', title: 'Wall section' })
  })

  it('runs the index first when the new page is not indexed, else keeps the region', async () => {
    const withView = clip('a', 'p1', { source: { ...clip('a').source, viewRef } })
    let indexed = false
    const index = vi.fn(async () => {
      indexed = true
      return true
    })
    const update = await clipUpdateOf(withView, pdf(), 'p3', {
      views: async () => (indexed ? { sheet: 'S-201', views: [view('3', null, 50)] } : null),
      index,
    })
    expect(index).toHaveBeenCalledWith('pdf-1')
    expect(update.found).toBe('view')
    // Not found (no index, or no view with the number): the region is kept.
    const lost = await clipUpdateOf(withView, pdf(), 'p3', {
      views: async () => ({ sheet: 'S-201', views: [view('9', null, 50)] }),
    })
    expect(lost.found).toBe('kept')
    expect(lost.source.viewRef).toEqual(viewRef)
    const failed = await clipUpdateOf(withView, pdf(), 'p3', {
      views: async () => null,
      index: async () => false,
    })
    expect(failed.found).toBe('kept')
  })

  it('keeps a hand-edited outline and its masks on the page; no view is looked for (DB26)', async () => {
    const loops = {
      kind: 'loops' as const,
      loops: [
        [
          { x: 0, y: 0 },
          { x: 300, y: 0, bulge: 0.4 },
          { x: 300, y: 200 },
          { x: 0, y: 200 },
        ],
        [
          { x: 20, y: 20 },
          { x: 60, y: 20 },
          { x: 60, y: 60 },
        ],
      ],
    }
    const mask = {
      id: 'm1',
      loops: [
        [
          { x: 100, y: 100 },
          { x: 150, y: 100 },
          { x: 150, y: 150 },
        ],
      ],
    }
    const edited = clip('a', 'p1', {
      source: { ...clip('a').source, region: loops, viewRef },
      masks: [mask],
      outlineEdited: true,
    })
    const views = vi.fn(async () => ({ sheet: 'S-201', views: [view('3', 'Wall section', 400)] }))
    const index = vi.fn(async () => true)
    const update = await clipUpdateOf(edited, pdf(), 'p3', { views, index })
    expect(update.found).toBe('kept')
    expect(update.source).toEqual({ ...edited.source, pageId: 'p3' })
    expect(views).not.toHaveBeenCalled()
    expect(index).not.toHaveBeenCalled()
    const store = new BoardStore(createBoardDocument({ name: 'B', items: [edited] }), {
      saveBoard: async (document) => document,
    })
    expect(store.run(updateClipVersions([update]), 'Update').ok).toBe(true)
    const after = store.document.items[0] as BoardClip
    expect(after.source.pageId).toBe('p3')
    expect(after.source.region).toEqual(loops)
    expect(after.masks).toEqual([mask])
    expect(after.outlineEdited).toBe(true)
    expect(after.placement).toEqual(edited.placement)
    // Still offered as a newer version like any clip; the badge says why it was kept.
    expect(clipsWithNewerVersions({ items: [edited] }, () => pdf()).map((c) => c.clip.id)).toEqual([
      'a',
    ])
  })

  it('updates, keeps, pins and sets the board setting, each one undo step', async () => {
    const store = new BoardStore(
      createBoardDocument({
        name: 'B',
        items: [clip('a', 'p1', { version: { declinedPageId: 'p2' } }), clip('b'), clip('c')],
      }),
      { saveBoard: async (document) => document },
    )
    const document = pdf()
    const updates = await Promise.all(
      ['a', 'b'].map((id) =>
        clipUpdateOf(
          store.document.items.find((item) => item.id === id) as BoardClip,
          document,
          'p3',
          {
            views: async () => null,
          },
        ),
      ),
    )
    // b moved on in the meantime (another tab): its update is dropped.
    store.run((board) => {
      const b = board.items[1] as BoardClip
      b.source.pageId = 'p2'
    }, 'Elsewhere')
    expect(store.run(updateClipVersions(updates), 'Update all clips').ok).toBe(true)
    const [a, b] = store.document.items as BoardClip[]
    expect(a.source.pageId).toBe('p3')
    expect(a.version).toBeUndefined()
    expect(b.source.pageId).toBe('p2')
    store.undo()
    expect((store.document.items[0] as BoardClip).source.pageId).toBe('p1')
    store.run(keepClipVersions([{ clipId: 'c', currentPageId: 'p3' }]), 'Keep this version')
    expect((store.document.items[2] as BoardClip).version).toEqual({ declinedPageId: 'p3' })
    expect(clipVersionState(store.document.items[2] as BoardClip, document).kind).toBe('kept')
    store.run(pinClipVersions(['c'], true), 'Pin')
    expect((store.document.items[2] as BoardClip).version).toEqual({
      declinedPageId: 'p3',
      pinned: true,
    })
    store.run(updateClipVersions([{ ...updates[0], clipId: 'c' }]), 'Update')
    expect((store.document.items[2] as BoardClip).source.pageId).toBe('p1')
    store.run(pinClipVersions(['c'], false), 'Unpin')
    expect((store.document.items[2] as BoardClip).version).toEqual({ declinedPageId: 'p3' })
    store.run(setBoardRevisions('follow'), 'Follow')
    expect(store.document.settings.revisions).toBe('follow')
    store.undo()
    expect(store.document.settings.revisions).toBe('ask')
  })

  it('moves the connectors on an updated clip with its view, callouts found again', () => {
    const viewed = clip('a', 'p1', { source: { ...clip('a').source, viewRef } })
    const detail = clip('d')
    const fromCallout = newConnector(
      {
        kind: 'callout',
        itemId: 'a',
        calloutId: 'old',
        reference: '5/S-501',
        point: { x: 30, y: 30 },
      },
      { kind: 'side', itemId: 'd' },
      { id: 'k1' },
    )
    const fromPoint = newConnector(
      { kind: 'point', itemId: 'a', point: { x: 40, y: 20 } },
      { kind: 'point', itemId: 'd', point: { x: 1, y: 1 } },
      { id: 'k2' },
    )
    const board = createBoardDocument({
      name: 'B',
      items: [viewed, detail, fromCallout, fromPoint],
    })
    // The view moved 100 mm right on the new page (centre 60,35 → 160,35).
    const update = {
      clipId: 'a',
      fromPageId: 'p1',
      source: {
        ...viewed.source,
        pageId: 'p3',
        region: { kind: 'box' as const, box: { x: 110, y: 10, width: 100, height: 50 } },
      },
      found: 'view' as const,
    }
    const spots = [
      {
        id: 'other',
        reference: '5/S-501',
        center: { x: 300, y: 300 },
        widthMm: 5,
        heightMm: 5,
        rotationDeg: 0,
      },
      {
        id: 'new',
        reference: '5/s-501 ',
        center: { x: 131, y: 29 },
        widthMm: 5,
        heightMm: 5,
        rotationDeg: 0,
      },
    ]
    const store = new BoardStore(board, { saveBoard: async (document) => document })
    store.run(
      updateClipVersions([update], () => spots),
      'Update clip',
    )
    const [, , k1, k2] = store.document.items as [
      BoardClip,
      BoardClip,
      BoardConnector,
      BoardConnector,
    ]
    // The callout: same reference, nearest to where it moved (130,30).
    expect(k1.from).toMatchObject({ kind: 'callout', calloutId: 'new', point: { x: 131, y: 29 } })
    // A point moves with the view; the other clip's target point stays.
    expect(k2.from).toMatchObject({ point: { x: 140, y: 20 } })
    expect(k2.to).toMatchObject({ point: { x: 1, y: 1 } })
    // A page not read for callouts: the callout keeps its reference and shifts.
    const unread = reanchoredConnector(
      fromCallout,
      new Map([['a', { delta: { x: 100, y: 0 }, spots: null }]]),
    )
    expect(unread.from).toMatchObject({ calloutId: 'old', point: { x: 130, y: 30 } })
    // Connectors on clips not updated stay the same object.
    expect(reanchoredConnector(fromCallout, new Map())).toBe(fromCallout)
  })

  it('compares the clip’s version with the current page', () => {
    const request = versionsCompareRequest(pdf(), 'p1', 'p3')
    expect(request).toMatchObject({
      mode: 'pages',
      older: { documentId: 'pdf-1', pageId: 'p1' },
      newer: { documentId: 'pdf-1', pageId: 'p3' },
    })
    expect(request?.options.markOlder).toBe(false)
    expect(versionsCompareRequest(pdf(), 'p1', 'x')).toBeNull()
  })
})

describe('clips of superseded versions draw (DB-4)', () => {
  it('draws the stored PDF while the open one has a file the reader has not read', async () => {
    const stored = pdf(2)
    const live = pdf(3, 'b'.repeat(64))
    const resolver = new ClipSourceResolver(
      {
        target: async () =>
          ({ documentId: 'pdf-1', document: stored, reader: async () => ({}) }) as never,
      },
      () => live,
      () => {},
    )
    resolver.get('pdf-1')
    await vi.waitFor(() => expect(resolver.document('pdf-1')).not.toBeNull())
    expect(resolver.document('pdf-1')).toBe(stored)
    const same = new ClipSourceResolver(
      {
        target: async () =>
          ({ documentId: 'pdf-1', document: live, reader: async () => ({}) }) as never,
      },
      () => live,
      () => {},
    )
    same.get('pdf-1')
    await vi.waitFor(() => expect(same.document('pdf-1')).toBe(live))
  })
})

describe('clip-outline', () => {
  const square = (x: number, y: number, side: number): BoardLoop => [
    { x, y },
    { x: x + side, y },
    { x: x + side, y: y + side },
    { x, y: y + side },
  ]

  describe('applyClipOutline (DB-9a, for DB-9b)', () => {
    it('validates, keeps the page in place, marks the clip and undoes as one step', () => {
      const clip: BoardClip = {
        ...clipOf(
          {
            source: {
              documentId: 'pdf-1',
              pageId: 'p1',
              region: { kind: 'box', box: { x: 0, y: 0, width: 100, height: 60 } },
            },
            at: { x: 40, y: -10 },
            zoom: 2,
            rotationDeg: 30,
          },
          'c1',
        ),
      }
      const store = new BoardStore(createBoardDocument({ name: 'B', items: [clip] }), {
        saveBoard: async (document) => document,
      })
      expect(clipOutlineOf(clip)).toEqual({
        loops: [square(0, 0, 100).map((p) => ({ ...p, y: Math.min(p.y, 60) }))],
        masks: [],
      })
      const refused = applyClipOutline(store, 'c1', {
        loops: [square(0, 0, 100), square(50, 50, 100)],
        masks: [],
      })
      expect(refused).toEqual({ ok: false, reasons: [expect.stringMatching(/cross or touch/)] })
      const loops = [square(0, 0, 200), square(80, 80, 20)]
      const masks = [{ id: 'm', loops: [square(10, 10, 20)] }]
      expect(applyClipOutline(store, 'c1', { loops, masks }, { pageRotationCw: 90 })).toEqual({
        ok: true,
      })
      const after = store.document.items[0] as BoardClip
      expect(after).toMatchObject({
        outlineEdited: true,
        masks,
        source: { region: { kind: 'loops', loops } },
      })
      const a = pageToBoard(clip.source.region, clip.placement, 90)
      const b = pageToBoard(after.source.region, after.placement, 90)
      expect(applyAffine(b, { x: 33, y: 44 }).x).toBeCloseTo(applyAffine(a, { x: 33, y: 44 }).x, 9)
      expect(applyAffine(b, { x: 33, y: 44 }).y).toBeCloseTo(applyAffine(a, { x: 33, y: 44 }).y, 9)
      store.undo()
      expect(store.document.items[0]).toEqual(clip)
    })
  })
})

describe('clip-sources', () => {
  const SHA = 'c'.repeat(64)
  /** A sheet file read from its file: ARCH E1 landscape, 42 × 30 in. */
  const file = sheetFileDocument({
    sha256: SHA,
    fileName: 'S1.01.pdf',
    byteLength: 0,
    pages: [{ widthMm: 1066.8, heightMm: 762, rotation: 0 }],
  })

  describe('clip sources: a live sheet document laid out at its file’s size', () => {
    it('takes the file’s page size where the live document has a stand-in', () => {
      const { widthMm, heightMm, rotation } = PROJECT_STORE.unknownPageSize
      const live = {
        ...file,
        pages: file.pages.map((page) => ({ ...page, widthMm, heightMm, rotation })),
      }
      const drawn = withFilePages(live, file)
      expect(drawn.pages[0]).toMatchObject({ id: file.pages[0].id, widthMm: 1066.8, heightMm: 762 })
      // The live document's own state stays (its markups as they are now).
      expect(drawn.records).toBe(live.records)
      // One document per live document and file read: the board's caches keep their entries.
      expect(withFilePages(live, file)).toBe(drawn)
    })

    it('is the live document itself when its pages agree with the file', () => {
      const live = { ...file }
      expect(withFilePages(live, file)).toBe(live)
    })
  })
})
