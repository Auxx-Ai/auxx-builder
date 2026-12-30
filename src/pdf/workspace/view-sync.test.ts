import { describe, expect, it, vi } from 'vitest'
import { createPdfLiveCameras } from './camera-store'
import type { PdfCamera } from './contracts'
import {
  createViewSyncController,
  createViewSyncRuntime,
  followCamera,
  followPoint,
  keepViewSyncLink,
  mergeSyncRows,
  type PlaceholderTab,
  placeholderLabel,
  placeholderReason,
  readViewSyncLink,
  sheetPairing,
  sideGhosts,
  type ViewSyncLink,
  viewSyncLinkHolds,
  type ViewSyncPaneGeometry,
  type ViewSyncPaneHandle,
  type ViewSyncPoint,
  type ViewSyncSide,
} from './view-sync'
import { cssPxPerMm, pageToStack, stackPages, type StackPage } from '../view/page-layout'
import { createPdfPaneSizes } from './pane-sizes'
import { createPdfWorkspace, pdfWorkspaceReducer } from './state'
import { readPdfWorkspacePreference, writePdfWorkspacePreference } from './preferences'
import { pdfWorkspaceViewChange } from './view-change'

const page = (id: string, widthMm = 420, heightMm = 297): StackPage => ({
  id,
  sourceIndex: 0,
  widthMm,
  heightMm,
  rotation: 0,
})

/** A side whose page ids are `<sheet>.<revision>`: the key is the part before the dot. */
const side = (ids: string[], sizes: Record<string, [number, number]> = {}): ViewSyncSide => ({
  pages: ids.map((id) => page(id, ...(sizes[id] ?? [420, 297]))),
  keyOf: (pageId) => pageId.split('.')[0] ?? null,
  // The register order of the sheets: their numbers.
  rankOf: (key) => Number(key.slice(1)),
})

const viewport = { width: 800, height: 600 }

const pane = (
  pages: readonly StackPage[],
  camera: PdfCamera,
  options: {
    ghosts?: ReturnType<typeof sideGhosts>
    mode?: 'continuous' | 'single'
    rotation?: 0 | 90
    pageId?: string | null
  } = {},
): ViewSyncPaneGeometry => ({
  layout: stackPages(
    pages,
    options.rotation ?? 0,
    { mode: options.mode ?? 'continuous', coverPage: false },
    undefined,
    undefined,
    undefined,
    options.ghosts ?? [],
  ),
  size: viewport,
  camera,
  pageId: options.pageId ?? null,
  ghostWindow: null,
})

describe('pairing by sheet (IS10, IS12)', () => {
  it("merges the two scrolls in the first tab's order, the other's extras after their neighbour", () => {
    const rows = mergeSyncRows(
      side(['A101.1', 'A102.1', 'A104.1']),
      side(['A100.2', 'A101.2', 'A103.1', 'A104.2', 'A105.1']),
    )
    expect(rows).toEqual([
      { key: 'A100', a: null, b: 'A100.2' },
      { key: 'A101', a: 'A101.1', b: 'A101.2' },
      { key: 'A102', a: 'A102.1', b: null },
      { key: 'A103', a: null, b: 'A103.1' },
      { key: 'A104', a: 'A104.1', b: 'A104.2' },
      { key: 'A105', a: null, b: 'A105.1' },
    ])
    // Without ranks: after the key before it in the other tab.
    const unranked = (ids: string[]) => ({ ...side(ids), rankOf: undefined })
    expect(
      mergeSyncRows(unranked(['A101.1', 'A102.1']), unranked(['A101.2', 'A103.1'])).map(
        (r) => r.key,
      ),
    ).toEqual(['A101', 'A103', 'A102'])
    // Pages of no sheet pair with nothing.
    expect(mergeSyncRows({ ...side(['x']), keyOf: () => null }, side(['A101.1']))).toEqual([
      { key: 'A101', a: null, b: 'A101.1' },
    ])
  })

  it("gives each side a ghost for every row it lacks, sized as the partner's page", () => {
    const a = side(['A101.1', 'A104.1'])
    const b = side(['A101.2', 'A103.1', 'A104.2', 'A105.1'], { 'A105.1': [594, 420] })
    const rows = mergeSyncRows(a, b)
    const ghostsA = sideGhosts(rows, 'a', b.pages, (key) => ({
      label: `${key} · not here`,
      reason: { kind: 'absent' },
    }))
    expect(
      ghostsA.map((g) => [g.id, g.afterPageId, g.widthMm, g.heightMm, g.partnerPageId]),
    ).toEqual([
      ['ghost:A103', 'A101.1', 420, 297, 'A103.1'],
      ['ghost:A105', 'A104.1', 594, 420, 'A105.1'],
    ])
    expect(
      sideGhosts(rows, 'b', a.pages, () => ({ label: '', reason: { kind: 'absent' } })),
    ).toEqual([])
    const pairing = sheetPairing(rows)
    expect(pairing.rowFor('a', 'A101.1')).toBe('A101.2')
    expect(pairing.rowFor('a', 'ghost:A103')).toBe('A103.1')
    expect(pairing.rowFor('b', 'A105.1')).toBe('ghost:A105')
    expect(pairing.rowFor('a', 'nothing')).toBeNull()
  })
})

describe('placeholder reasons (IS12)', () => {
  const issues = [
    { id: 'cd100', name: '100CD', date: '2026-09-30' },
    { id: 'dd', name: 'DD', date: '2026-09-30' },
    { id: 'ifc', name: 'IFC', date: '2026-10-12' },
  ]
  const tab = (patch: Partial<PlaceholderTab> = {}): PlaceholderTab => ({
    issues,
    hidden: new Set(),
    filter: {},
    disciplineLabel: (d) => d[0].toUpperCase() + d.slice(1),
    ...patch,
  })
  const sheet = (id: string, firstIssue: string, discipline = 'architectural') => ({
    id,
    discipline,
    revisions: [{ issueId: firstIssue }],
  })

  it("reads issue order from the project's list, not the dates", () => {
    // IFC placed before 100CD in the list although dated later: 100CD's set holds IFC's sheets.
    const listed = [issues[2], issues[0], issues[1]]
    expect(
      placeholderReason(sheet('a105', 'ifc'), tab({ issues: listed, asOfIssueId: 'cd100' })).kind,
    ).toBe('absent')
    // An issue the project does not hold: the current set, no "not in" reason.
    expect(placeholderReason(sheet('a105', 'ifc'), tab({ asOfIssueId: 'gone' })).kind).toBe(
      'absent',
    )
  })

  it("names a sheet first issued after the tab's issue, hidden ones and filtered ones", () => {
    expect(
      placeholderLabel(
        'A-105',
        placeholderReason(sheet('a105', 'ifc'), tab({ asOfIssueId: 'cd100' })),
      ),
    ).toBe('A-105 · not in 100CD (first issued IFC)')
    // Issued with the tab's issue or one of the same date before it in the list: no reason there.
    expect(placeholderReason(sheet('a1', 'cd100'), tab({ asOfIssueId: 'dd' })).kind).toBe('absent')
    expect(
      placeholderLabel(
        'A-106',
        placeholderReason(sheet('a106', 'cd100'), tab({ hidden: new Set(['a106']) })),
      ),
    ).toBe('A-106 · hidden here')
    expect(
      placeholderLabel(
        'A-107',
        placeholderReason(sheet('a107', 'cd100'), tab({ filter: { disciplines: ['structural'] } })),
      ),
    ).toBe('A-107 · filtered out (Structural)')
    expect(
      placeholderLabel(
        'A-108',
        placeholderReason(sheet('a108', 'cd100'), tab({ filter: { sheetIds: [] } })),
      ),
    ).toBe('A-108 · filtered out')
  })
})

describe('following (IS10, IS13, IS14)', () => {
  it('pairs by page index at the same zoom and page point', () => {
    const leader = pane([page('p0'), page('p1')], { zoom: 2, pan: { x: 0, y: -307 - 100 } })
    const follower = pane([page('q0', 210, 297), page('q1', 210, 297)], {
      zoom: 1,
      pan: { x: 0, y: 0 },
    })
    const follow = followCamera('page', leader, follower)!
    expect(follow.camera.zoom).toBe(2)
    // p1's point (210, 197) on q1.
    expect(follow.camera.pan).toEqual(
      pageToStack(follower.layout.byId.get('q1')!, { x: 210, y: 197 }),
    )
  })

  it('maps two revisions of one sheet through their transform, at the same real scale', () => {
    const leader = pane([page('S1.2')], { zoom: 1, pan: { x: -10, y: -100 } })
    const follower = pane([page('S1.1')], { zoom: 3, pan: { x: 0, y: 0 } })
    const pointOnLeader = { x: 200, y: 197 }
    const follow = followCamera('sheet', leader, follower, {
      rowFor: (id) => (id === 'S1.2' ? 'S1.1' : null),
      // Newer → older: half as large, moved by (10, 20).
      transform: () => ({ scale: 0.5, rotationDeg: 0, translateMm: { x: 10, y: 20 } }),
      leaderScale: () => 48,
      followerScale: () => 96,
    })!
    expect(follow.camera.pan).toEqual(
      pageToStack(follower.layout.byId.get('S1.1')!, {
        x: 10 + pointOnLeader.x / 2,
        y: 20 + pointOnLeader.y / 2,
      }),
    )
    // The same real mm per pixel: 48 / zoom 1 = 96 / zoom 2.
    expect(follow.camera.zoom).toBe(2)
    // Without scales the paper zoom follows the transform's scale.
    expect(
      followCamera('sheet', leader, follower, {
        rowFor: () => 'S1.1',
        transform: () => ({ scale: 0.5, rotationDeg: 0, translateMm: { x: 0, y: 0 } }),
      })!.camera.zoom,
    ).toBe(2)
  })

  it('takes the real scale across sheets of different scales', () => {
    const leader = pane([page('A1.1')], { zoom: 1.5, pan: { x: 0, y: -100 } })
    const follower = pane([page('A1.2')], { zoom: 1, pan: { x: 0, y: 0 } })
    const real = (zoom: number, ratio: number) => ratio / cssPxPerMm(zoom)
    const follow = followCamera('sheet', leader, follower, {
      rowFor: () => 'A1.2',
      leaderScale: () => 100,
      followerScale: () => 50,
    })!
    expect(real(follow.camera.zoom, 50)).toBeCloseTo(real(1.5, 100))
    // One side without a scale: the paper zoom.
    expect(
      followCamera('sheet', leader, follower, { rowFor: () => 'A1.2', leaderScale: () => 100 })!
        .camera.zoom,
    ).toBe(1.5)
  })

  it('falls back to the lower-left corners when the chain is broken', () => {
    const leader = pane([page('S1.2')], { zoom: 1, pan: { x: 50, y: -100 } })
    const follower = pane([page('S1.1', 594, 420)], { zoom: 1, pan: { x: 0, y: 0 } })
    const follow = followCamera('sheet', leader, follower, {
      rowFor: () => 'S1.1',
      transform: () => null,
    })!
    // The same page mm from the lower-left corner: (260, 197).
    expect(follow.camera.pan).toEqual(
      pageToStack(follower.layout.byId.get('S1.1')!, { x: 260, y: 197 }),
    )
  })

  it("follows onto a ghost, keeps the other tab's rotation, and pages a paged follower", () => {
    const a = side(['A101.1', 'A104.1'])
    const b = side(['A101.1', 'A103.1', 'A104.1'])
    const rows = mergeSyncRows(a, b)
    const ghostsA = sideGhosts(rows, 'a', b.pages, () => ({
      label: '',
      reason: { kind: 'absent' },
    }))
    const pairing = sheetPairing(rows)
    const leader = pane(b.pages, { zoom: 1, pan: { x: 0, y: -307 - 148.5 } })
    const continuous = pane(
      a.pages,
      { zoom: 1, pan: { x: 0, y: 0 } },
      { ghosts: ghostsA, rotation: 90 },
    )
    const follow = followCamera('sheet', leader, continuous, {
      rowFor: (id) => pairing.rowFor('b', id),
    })!
    const ghost = continuous.layout.ghosts![0]
    expect(follow.ghostWindow).toBeNull()
    expect(follow.camera.pan).toEqual(pageToStack(ghost, { x: 210, y: 148.5 }))
    // A paged follower windows on the ghost, then turns back to a page.
    const paged = pane(
      a.pages,
      { zoom: 1, pan: { x: 0, y: 0 } },
      { ghosts: ghostsA, mode: 'single', pageId: 'A101.1' },
    )
    expect(
      followCamera('sheet', leader, paged, { rowFor: (id) => pairing.rowFor('b', id) }),
    ).toMatchObject({
      ghostWindow: 'ghost:A103',
    })
    expect(
      followCamera('sheet', leader, paged, { rowFor: (id) => pairing.rowFor('b', id) })!.pageId,
    ).toBeUndefined()
    const onA104 = { ...leader, camera: { zoom: 1, pan: { x: 0, y: -614 - 148.5 } } }
    expect(
      followCamera('sheet', onA104, paged, { rowFor: (id) => pairing.rowFor('b', id) }),
    ).toMatchObject({
      ghostWindow: null,
      pageId: 'A104.1',
    })
  })
})

describe('following the pointer (XH3)', () => {
  const still = { zoom: 1, pan: { x: 0, y: 0 } }
  const at = { x: 100, y: 50 }

  it('By sheet takes the row of the page under the pointer, not the current row', () => {
    const from = pane([page('A1.1'), page('A2.1')], still, { pageId: 'A1.1' })
    const to = pane([page('A2.2'), page('A1.2')], still, { pageId: 'A2.2' })
    const rowFor = (id: string) => (id === 'A2.1' ? 'A2.2' : 'A1.2')
    expect(followPoint('sheet', from, to, { rowFor }, at, 'A2.1')).toEqual({
      pageId: 'A2.2',
      pointMm: at,
    })
  })

  it('By page pairs the same index and, with no clamp, nothing past the last page', () => {
    const from = pane([page('p0'), page('p1'), page('p2')], still)
    const to = pane([page('q0'), page('q1')], still)
    expect(followPoint('page', from, to, {}, at, 'p1')).toEqual({ pageId: 'q1', pointMm: at })
    expect(followPoint('page', from, to, {}, at, 'p2')).toBeNull()
    // The camera on that page still clamps to the last one.
    const leader = { ...from, camera: { zoom: 1, pan: { x: 0, y: -614 - 148.5 } } }
    expect(followCamera('page', leader, to)!.camera.pan).toEqual(
      pageToStack(to.layout.byId.get('q1')!, { x: 210, y: 148.5 }),
    )
  })

  it('By page uses no transform, even when one is given', () => {
    const from = pane([page('p0')], still)
    const to = pane([page('q0')], still)
    const transform = () => ({ scale: 2, rotationDeg: 0, translateMm: { x: 1, y: 1 } })
    expect(followPoint('page', from, to, { transform }, at, 'p0')?.pointMm).toEqual(at)
  })

  it('maps across a revision transform, and back through its inverse', () => {
    const older = pane([page('S1.1')], still)
    const newer = pane([page('S1.2')], still)
    // Newer → older: half as large, moved by (10, 20); older → newer undoes it.
    const down = { scale: 0.5, rotationDeg: 0, translateMm: { x: 10, y: 20 } }
    const up = { scale: 2, rotationDeg: 0, translateMm: { x: -20, y: -40 } }
    expect(
      followPoint(
        'sheet',
        newer,
        older,
        { rowFor: () => 'S1.1', transform: () => down },
        at,
        'S1.2',
      ),
    ).toEqual({ pageId: 'S1.1', pointMm: { x: 60, y: 45 } })
    expect(
      followPoint(
        'sheet',
        older,
        newer,
        { rowFor: () => 'S1.2', transform: () => up },
        { x: 60, y: 45 },
        'S1.1',
      ),
    ).toEqual({ pageId: 'S1.2', pointMm: at })
  })

  it('keeps the same page mm when the chain is broken, and asks with the source first', () => {
    const asked: [string, string][] = []
    const from = pane([page('S1.2')], still)
    const to = pane([page('S1.1')], still)
    const transform = (a: string, b: string) => {
      asked.push([a, b])
      return null
    }
    expect(followPoint('sheet', from, to, { rowFor: () => 'S1.1', transform }, at, 'S1.2')).toEqual(
      { pageId: 'S1.1', pointMm: at },
    )
    expect(asked).toEqual([['S1.2', 'S1.1']])
  })

  it('gives nothing for a ghost on either side', () => {
    const a = side(['A101.1', 'A104.1'])
    const b = side(['A101.1', 'A103.1', 'A104.1'])
    const rows = mergeSyncRows(a, b)
    const pairing = sheetPairing(rows)
    const reason = { kind: 'absent' } as const
    const ghostsA = sideGhosts(rows, 'a', b.pages, () => ({ label: '', reason }))
    const withGhost = pane(a.pages, still, { ghosts: ghostsA })
    const plain = pane(b.pages, still)
    // A103 is a real page of `b` whose row is a ghost of `a`.
    expect(
      followPoint(
        'sheet',
        plain,
        withGhost,
        { rowFor: (id) => pairing.rowFor('b', id) },
        at,
        'A103.1',
      ),
    ).toBeNull()
    // The pointer on the ghost itself.
    expect(
      followPoint(
        'sheet',
        withGhost,
        plain,
        { rowFor: (id) => pairing.rowFor('a', id) },
        at,
        'ghost:A103',
      ),
    ).toBeNull()
  })

  it('gives nothing when nothing pairs', () => {
    const from = pane([page('A1.1')], still)
    const to = pane([page('B1.1')], still)
    expect(followPoint('sheet', from, to, { rowFor: () => null }, at, 'A1.1')).toBeNull()
    expect(followPoint('sheet', from, to, {}, at, 'A1.1')).toBeNull()
    expect(followPoint('sheet', from, to, { rowFor: () => 'gone' }, at, 'A1.1')).toBeNull()
    expect(followPoint('page', from, to, {}, at, 'gone')).toBeNull()
  })

  it('gives nothing when the point falls off a page', () => {
    const from = pane([page('p0', 594, 420)], still)
    const to = pane([page('q0', 210, 297)], still)
    // On the larger page, off the smaller one, each way along its axis.
    expect(followPoint('page', from, to, {}, { x: 211, y: 50 }, 'p0')).toBeNull()
    expect(followPoint('page', from, to, {}, { x: 50, y: 298 }, 'p0')).toBeNull()
    expect(followPoint('page', from, to, {}, { x: 210, y: 297 }, 'p0')?.pointMm).toEqual({
      x: 210,
      y: 297,
    })
    // A transform can take it off too.
    const transform = () => ({ scale: 1, rotationDeg: 0, translateMm: { x: -200, y: 0 } })
    expect(followPoint('sheet', from, to, { rowFor: () => 'q0', transform }, at, 'p0')).toBeNull()
    // Off its own page: the pointer is on no page, whatever the partner's size.
    expect(followPoint('page', to, from, {}, { x: 300, y: 50 }, 'q0')).toBeNull()
    expect(followPoint('page', to, from, {}, { x: -1, y: 50 }, 'q0')).toBeNull()
  })

  it("reads the extent in page mm, whatever the view's rotation", () => {
    const from = pane([page('p0')], still)
    const turned = pane([page('q0')], still, { rotation: 90 })
    // Along page X past the shown width (297) of the turned page, still on its 420 mm.
    expect(followPoint('page', from, turned, {}, { x: 400, y: 50 }, 'p0')).toEqual({
      pageId: 'q0',
      pointMm: { x: 400, y: 50 },
    })
    expect(followPoint('page', turned, from, {}, { x: 50, y: 298 }, 'q0')).toBeNull()
  })
})

describe('the controller (IS9)', () => {
  const setup = () => {
    const cameras = createPdfLiveCameras()
    const pages = [page('p0'), page('p1')]
    const applied: Record<string, number> = { a: 0, b: 0 }
    const handle = (id: 'a' | 'b'): ViewSyncPaneHandle => ({
      ...pane(pages, { zoom: 1, pan: { x: 0, y: 0 } }),
      // The follower's view reports what it was given, synchronously, as the page view does.
      apply(follow) {
        applied[id] += 1
        cameras.set(id, follow.camera)
      },
    })
    const panes = { a: handle('a'), b: handle('b') }
    const controller = createViewSyncController({
      cameras,
      pane: (id) => panes[id as 'a' | 'b'],
      savedCamera: () => ({ zoom: 1, pan: { x: 0, y: 0 } }),
    })
    const link: ViewSyncLink = { a: 'a', tileA: 't1', b: 'b', tileB: 't2', mode: 'page' }
    controller.setTarget({ link, mapping: () => ({}) })
    return { cameras, controller, applied }
  }

  it("maps the leader's camera to the follower with no feedback loop", () => {
    const { cameras, controller, applied } = setup()
    expect(controller.leader()).toBe('a')
    cameras.set('a', { zoom: 2, pan: { x: 0, y: -400 } })
    expect(applied).toEqual({ a: 0, b: 1 })
    expect(cameras.get('b')).toEqual({ zoom: 2, pan: { x: 0, y: -400 } })
    expect(cameras.get('a')).toEqual({ zoom: 2, pan: { x: 0, y: -400 } })
    // The follower's own report (a camera of its own) is ignored while `a` leads.
    cameras.set('b', { zoom: 1, pan: { x: 0, y: -10 } })
    expect(applied).toEqual({ a: 0, b: 1 })
    // The other pane leads once the pointer enters it.
    controller.lead('b')
    cameras.set('b', { zoom: 1.5, pan: { x: 0, y: -20 } })
    expect(applied).toEqual({ a: 1, b: 1 })
    expect(cameras.get('a')).toEqual({ zoom: 1.5, pan: { x: 0, y: -20 } })
    controller.lead('elsewhere')
    expect(controller.leader()).toBe('b')
    controller.setTarget(null)
    cameras.set('b', { zoom: 1, pan: { x: 0, y: 0 } })
    expect(applied).toEqual({ a: 1, b: 1 })
  })
})

describe('the link (IS7, IS8)', () => {
  const link: ViewSyncLink = { a: 'pa', tileA: 't1', b: 'pb', tileB: 't2', mode: 'sheet' }

  it('holds while both tiles show their tab, and ends when either moves or a tile fills the layout', () => {
    const tiles = [
      { id: 't1', displayedPresentationId: 'pa' },
      { id: 't2', displayedPresentationId: 'pb' },
    ]
    expect(viewSyncLinkHolds(link, { tiles })).toBe(true)
    expect(viewSyncLinkHolds(link, { tiles, maximizedTileId: 't1' })).toBe(false)
    expect(
      viewSyncLinkHolds(link, { tiles: [tiles[0], { id: 't2', displayedPresentationId: 'pc' }] }),
    ).toBe(false)
  })

  it('is kept for the session', () => {
    const map = new Map<string, string>()
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    }
    keepViewSyncLink(link, storage)
    expect(readViewSyncLink(storage)).toEqual(link)
    keepViewSyncLink(null, storage)
    expect(readViewSyncLink(storage)).toBeNull()
    storage.setItem('auxx-pdf-view-sync', '{"a":1}')
    expect(readViewSyncLink(storage)).toBeNull()
  })

  it('keeps ghosts and a ghost window per presentation in the runtime', () => {
    const runtime = createViewSyncRuntime()
    let heard = 0
    runtime.subscribe('pa', () => heard++)
    const ghost = {
      id: 'ghost:s',
      afterPageId: null,
      widthMm: 1,
      heightMm: 1,
      rotation: 0 as const,
      key: 's',
      label: '',
      reason: { kind: 'absent' as const },
      partnerPageId: 'x',
    }
    runtime.setGhosts('pa', [ghost])
    runtime.setGhostWindow('pa', 'ghost:s')
    expect(runtime.ghostWindow('pa')).toBe('ghost:s')
    runtime.setGhosts('pa', [])
    expect(runtime.ghostWindow('pa')).toBeNull()
    expect(heard).toBe(3)
  })

  describe('the echo (XH3)', () => {
    const link: ViewSyncLink = { a: 'a', tileA: 't1', b: 'b', tileB: 't2', mode: 'page' }
    const target = { link, mapping: () => ({}) }
    const point = (pageId: string, x = 100): ViewSyncPoint => ({ pageId, pointMm: { x, y: 50 } })
    const setup = () => {
      const runtime = createViewSyncRuntime()
      const applied = { count: 0 }
      const handle = (ids: string[]): ViewSyncPaneHandle => ({
        ...pane(
          ids.map((id) => page(id)),
          { zoom: 1, pan: { x: 0, y: 0 } },
        ),
        apply: () => {
          applied.count += 1
        },
      })
      runtime.setPane('a', handle(['a0', 'a1']))
      runtime.setPane('b', handle(['b0']))
      const heard: Record<'a' | 'b', (ViewSyncPoint | null)[]> = { a: [], b: [] }
      runtime.onEcho('a', (at) => heard.a.push(at))
      runtime.onEcho('b', (at) => heard.b.push(at))
      return { runtime, heard, applied }
    }

    it('shows on the partner only, from either side, whichever leads', () => {
      const { runtime, heard } = setup()
      expect(runtime.linked('a')).toBe(false)
      runtime.setEchoTarget(target)
      expect(runtime.linked('a')).toBe(true)
      expect(runtime.linked('b')).toBe(true)
      expect(runtime.linked('c')).toBe(false)
      runtime.lead('a')
      runtime.pointer('a', point('a0'))
      expect(runtime.echo('b')).toEqual(point('b0'))
      expect(runtime.echo('a')).toBeNull()
      expect(heard).toEqual({ a: [], b: [point('b0')] })
      runtime.pointer('a', null)
      runtime.pointer('b', point('b0', 120))
      expect(runtime.echo('a')).toEqual(point('a0', 120))
      expect(runtime.echo('b')).toBeNull()
      expect(heard.a).toEqual([point('a0', 120)])
    })

    it('maps through the source side of the target', () => {
      const { runtime } = setup()
      const sides: string[] = []
      runtime.setEchoTarget({
        link: { ...link, mode: 'sheet' },
        mapping(from) {
          sides.push(from)
          return { rowFor: () => (from === 'a' ? 'b0' : 'a1') }
        },
      })
      runtime.pointer('a', point('a0'))
      runtime.pointer('b', point('b0'))
      expect(sides).toEqual(['a', 'b'])
      expect(runtime.echo('a')).toEqual(point('a1'))
    })

    it('clears on a null, and on a point with no partner place, telling the listener once', () => {
      const { runtime, heard } = setup()
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      runtime.pointer('a', null)
      runtime.pointer('a', null)
      expect(runtime.echo('b')).toBeNull()
      expect(heard.b).toEqual([point('b0'), null])
      runtime.pointer('a', point('a0'))
      // Past the partner's last page.
      runtime.pointer('a', point('a1'))
      expect(runtime.echo('b')).toBeNull()
      expect(heard.b).toEqual([point('b0'), null, point('b0'), null])
    })

    it('ends an echo where the pointer has arrived, if the leave never came', () => {
      const { runtime, heard } = setup()
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      runtime.pointer('b', point('b0'))
      expect(runtime.echo('b')).toBeNull()
      expect(heard.b).toEqual([point('b0'), null])
      expect(runtime.echo('a')).toEqual(point('a0'))
    })

    it('clears when the target goes away or its link changes, not for a new plan of one link', () => {
      const { runtime, heard } = setup()
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      runtime.setEchoTarget(null)
      expect(runtime.echo('b')).toBeNull()
      expect(heard.b).toEqual([point('b0'), null])
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      // A document edit rebuilds the plan: the place under a still mouse stays.
      runtime.setEchoTarget({ ...target, mapping: () => ({}) })
      expect(runtime.echo('b')).toEqual(point('b0'))
      runtime.setEchoTarget({ ...target, link: { ...target.link, mode: 'sheet' } })
      expect(runtime.echo('b')).toBeNull()
      expect(heard.b).toEqual([point('b0'), null, point('b0'), null])
    })

    it('does nothing with no link, or for a tab outside it', () => {
      const { runtime, heard } = setup()
      let mapped = 0
      runtime.pointer('a', point('a0'))
      runtime.setEchoTarget({
        ...target,
        mapping() {
          mapped += 1
          return {}
        },
      })
      runtime.setPane('c', runtime.pane('a')!)
      runtime.pointer('c', point('a0'))
      expect(heard).toEqual({ a: [], b: [] })
      expect(mapped).toBe(0)
      expect(runtime.echo('b')).toBeNull()
    })

    it('stops hearing once unsubscribed', () => {
      const runtime = setup().runtime
      const heard: unknown[] = []
      const stop = runtime.onEcho('b', (at) => heard.push(at))
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      stop()
      runtime.pointer('a', null)
      expect(heard).toEqual([point('b0')])
    })

    it('leaves the leader, the panes and the ghost listeners alone', () => {
      const { runtime, applied } = setup()
      let notified = 0
      let led = 0
      runtime.subscribe('a', () => notified++)
      runtime.subscribe('b', () => notified++)
      runtime.onLead(() => led++)
      runtime.setEchoTarget(target)
      runtime.pointer('a', point('a0'))
      runtime.pointer('a', null)
      runtime.setEchoTarget(null)
      expect({ notified, led, applied: applied.count }).toEqual({ notified: 0, led: 0, applied: 0 })
    })
  })
})

describe('pane-sizes', () => {
  describe('pane sizes', () => {
    it('keeps a size per presentation and notifies only its readers on a change', () => {
      const sizes = createPdfPaneSizes()
      const a = vi.fn()
      const b = vi.fn()
      sizes.subscribe('a', a)
      sizes.subscribe('b', b)
      sizes.set('a', { width: 800, height: 600 })
      expect(sizes.get('a')).toEqual({ width: 800, height: 600 })
      expect(a).toHaveBeenCalledTimes(1)
      expect(b).not.toHaveBeenCalled()
      // The same size again: no notification.
      sizes.set('a', { width: 800, height: 600 })
      expect(a).toHaveBeenCalledTimes(1)
      sizes.set('a', { width: 801, height: 600 })
      expect(a).toHaveBeenCalledTimes(2)
    })

    it('forgets a size and stops notifying after unsubscribe', () => {
      const sizes = createPdfPaneSizes()
      const listener = vi.fn()
      const unsubscribe = sizes.subscribe('a', listener)
      sizes.set('a', { width: 10, height: 20 })
      sizes.delete('a')
      expect(sizes.get('a')).toBeUndefined()
      expect(listener).toHaveBeenCalledTimes(2)
      sizes.delete('a')
      expect(listener).toHaveBeenCalledTimes(2)
      unsubscribe()
      sizes.set('a', { width: 1, height: 1 })
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })
})

describe('view-change', () => {
  describe('displayed PDF view transitions', () => {
    it('copies and restores the same displayed page and camera before another movement', () => {
      const before = createPdfWorkspace('pdf')
      const id = before.activePresentationId
      const camera = { zoom: 2, pan: { x: 12, y: -150 } }
      const shown = pdfWorkspaceViewChange(before, id, {
        camera,
        pageId: 'page-2',
        rotation: 90,
        pageMode: 'single',
      })!
      const duplicate = pdfWorkspaceReducer(shown, { type: 'duplicate', presentationId: id })!
      expect(duplicate.presentations[duplicate.activePresentationId]).toMatchObject({
        camera,
        pageId: 'page-2',
        rotation: 90,
        pageMode: 'single',
      })
      expect(before.presentations[id].pageId).toBeNull()
      expect(before.presentations[id].camera).not.toEqual(camera)

      let serialized = ''
      const storage = {
        getItem: () => serialized || null,
        setItem: (_key: string, value: string) => {
          serialized = value
        },
      }
      writePdfWorkspacePreference(storage, shown)
      expect(readPdfWorkspacePreference(storage)?.presentations[id]).toEqual(
        shown.presentations[id],
      )
    })

    it('retains unrelated presentations and does nothing for a repeated or late transition', () => {
      const before = createPdfWorkspace('pdf')
      const id = before.activePresentationId
      const two = pdfWorkspaceReducer(before, { type: 'open', documentId: 'other', newTile: true })!
      const other = two.activePresentationId
      const change = { pageId: 'page-2', camera: { zoom: 3, pan: { x: 10, y: -20 } } }
      const shown = pdfWorkspaceViewChange(two, id, change)!
      expect(shown.presentations[other]).toBe(two.presentations[other])
      expect(pdfWorkspaceViewChange(shown, id, change)).toBe(shown)
      const closed = pdfWorkspaceReducer(shown, { type: 'close', presentationId: id })
      expect(pdfWorkspaceViewChange(closed, id, change)).toBe(closed)
      expect(pdfWorkspaceViewChange(null, id, change)).toBeNull()
    })
  })
})
