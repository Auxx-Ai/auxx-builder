import { describe, expect, it } from 'vitest'
import { WORKSPACE_STRIP_DEFAULT_RATIO } from '../../shell/workspace/contracts'
import {
  activePdfDocumentId,
  followerPresentationId,
  markupsListPresentationId,
  openPdfDocumentIds,
  pagesDocumentId,
} from './contracts'
import {
  createPdfWorkspace,
  oneTileReducer,
  pdfWorkspaceReducer,
  presentationsOfDocument,
  rotateView,
  type PdfWorkspace,
} from './state'

const open = (state: PdfWorkspace, documentId: string, extra = {}) =>
  pdfWorkspaceReducer(state, { type: 'open', documentId, ...extra })

describe('PDF workspace reducer', () => {
  it('opens the first document into an empty workspace', () => {
    const state = open(null, 'a')!
    expect(state.tiles).toHaveLength(1)
    expect(activePdfDocumentId(state)).toBe('a')
    expect(state.presentations[state.activePresentationId]).toMatchObject({
      pageId: null,
      rotation: 0,
      camera: { zoom: 1 },
    })
  })

  it("opens an agent's document behind the active tab without activating it (AD-4)", () => {
    const start = open(open(null, 'a'), 'b')!
    const state = open(start, 'c', { background: true })!
    expect(openPdfDocumentIds(state)).toEqual(['a', 'b', 'c'])
    expect(activePdfDocumentId(state)).toBe('b')
    expect(state.tiles[0]!.displayedPresentationId).toBe(start.tiles[0]!.displayedPresentationId)
    // A document with a tab already is left as it is, behind or not.
    expect(open(state, 'a', { background: true })).toBe(state)
  })

  it('activates a tab already showing the document, or adds one when asked', () => {
    let state = open(open(null, 'a'), 'b')!
    expect(openPdfDocumentIds(state)).toEqual(['a', 'b'])
    state = open(state, 'a')!
    expect(activePdfDocumentId(state)).toBe('a')
    expect(Object.keys(state.presentations)).toHaveLength(2)
    state = open(state, 'a', { newTab: true })!
    expect(presentationsOfDocument(state, 'a')).toHaveLength(2)
  })

  it('toggles the one Markups List in a bottom strip that follows the pages tab', () => {
    let state = open(null, 'a')!
    const pagesTab = state.activePresentationId
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    const listId = markupsListPresentationId(state)!
    expect(state.presentations[listId].target).toEqual({ kind: 'markups-list' })
    // The list opens beside the work: the pages stay active, one tile above the strip.
    expect(state.activePresentationId).toBe(pagesTab)
    expect(state.tiles).toHaveLength(2)
    expect(state.preset).toBe('single')
    expect(state.strip).toEqual({ tileId: state.tiles[1].id, ratio: WORKSPACE_STRIP_DEFAULT_RATIO })
    expect(openPdfDocumentIds(state)).toEqual(['a'])
    // With the list active, the app still works on the followed pages tab's document.
    state = pdfWorkspaceReducer(state, { type: 'activate', presentationId: listId })!
    expect(state.followedPresentationId).toBe(pagesTab)
    expect(activePdfDocumentId(state)).toBe('a')
    // Toggling again closes it and the strip: back to one tile at full height.
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    expect(markupsListPresentationId(state)).toBeNull()
    expect(state.tiles).toHaveLength(1)
    expect(state.strip).toBeNull()
    expect(state.activePresentationId).toBe(pagesTab)
  })

  it('follows the last active pages tab across documents', () => {
    let state = open(open(null, 'a'), 'b', { newTile: true })!
    const [tileA, tileB] = state.tiles.map((tile) => tile.displayedPresentationId)
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    expect(state.preset).toBe('side-by-side')
    expect(state.tiles).toHaveLength(3)
    expect(state.tiles.at(-1)!.id).toBe(state.strip!.tileId)
    const listId = markupsListPresentationId(state)!
    state = pdfWorkspaceReducer(state, { type: 'activate', presentationId: tileA })!
    state = pdfWorkspaceReducer(state, { type: 'activate', presentationId: listId })!
    expect(activePdfDocumentId(state)).toBe('a')
    state = pdfWorkspaceReducer(state, { type: 'activate', presentationId: tileB })!
    state = pdfWorkspaceReducer(state, { type: 'activate', presentationId: listId })!
    expect(activePdfDocumentId(state)).toBe('b')
    // Opening the list again activates it; there is never a second one.
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    expect(Object.values(state.presentations).filter((p) => !pagesDocumentId(p))).toHaveLength(1)
    // A document opened with the list active goes beside the followed pages, not into the strip.
    state = open(state, 'c')!
    const stripTile = state.tiles.find((tile) => tile.id === state.strip!.tileId)!
    expect(stripTile.presentationIds).toEqual([listId])
  })

  it('keeps the strip outside the tile limit and the presets', () => {
    let state = open(null, 'a')!
    state = pdfWorkspaceReducer(state, { type: 'preset', preset: 'grid' })!
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    expect(state.tiles).toHaveLength(5)
    expect(state.preset).toBe('grid')
    state = pdfWorkspaceReducer(state, { type: 'preset', preset: 'side-by-side' })!
    expect(state.tiles).toHaveLength(3)
    expect(state.tiles.at(-1)!.id).toBe(state.strip!.tileId)
    state = pdfWorkspaceReducer(state, { type: 'strip-ratio', ratio: 0.5 })!
    expect(state.strip!.ratio).toBe(0.5)
    expect(pdfWorkspaceReducer(state, { type: 'strip-ratio', ratio: 0.5 })).toBe(state)
  })

  it('drops an emptied strip, and the list with the last pages tab', () => {
    let state = open(null, 'a')!
    const pagesTab = state.activePresentationId
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    const listId = markupsListPresentationId(state)!
    // The list dragged into the pages tile: the strip goes, the list stays open there.
    state = pdfWorkspaceReducer(state, {
      type: 'move',
      presentationId: listId,
      tileId: state.tiles[0].id,
    })!
    expect(state.strip).toBeNull()
    expect(state.tiles).toHaveLength(1)
    expect(markupsListPresentationId(state)).toBe(listId)
    // `MK` closes it wherever it is.
    expect(
      markupsListPresentationId(pdfWorkspaceReducer(state, { type: 'toggle-list' })!),
    ).toBeNull()
    // The pages tab dragged into the strip, the only other tile: the strip becomes the only tile.
    state = pdfWorkspaceReducer(open(null, 'a'), { type: 'toggle-list' })!
    state = pdfWorkspaceReducer(state, {
      type: 'move',
      presentationId: state.tiles[0].displayedPresentationId,
      tileId: state.strip!.tileId,
    })!
    expect(state.tiles).toHaveLength(1)
    expect(state.strip).toBeNull()
    // Closing the last pages tab closes the list with it.
    expect(pdfWorkspaceReducer(state, { type: 'close-document', documentId: 'a' })).toBeNull()
    expect(pagesTab).toBeTruthy()
    // No pages to follow: nothing opens.
    expect(pdfWorkspaceReducer(null, { type: 'toggle-list' })).toBeNull()
  })

  it('opens a document in a new pane', () => {
    const state = open(open(null, 'a'), 'b', { newTile: true })!
    expect(state.tiles).toHaveLength(2)
    expect(state.preset).toBe('side-by-side')
  })

  it('splits the active document into a second pane at the same page', () => {
    let state = open(null, 'a')!
    state = pdfWorkspaceReducer(state, {
      type: 'presentation',
      presentationId: state.activePresentationId,
      patch: { pageId: 'p3' },
    })!
    state = pdfWorkspaceReducer(state, { type: 'preset', preset: 'stacked' })!
    expect(state.tiles).toHaveLength(2)
    const shown = state.tiles.map((tile) => state.presentations[tile.displayedPresentationId])
    expect(shown.map((p) => pagesDocumentId(p))).toEqual(['a', 'a'])
    expect(shown.map((p) => p.pageId)).toEqual(['p3', 'p3'])
  })

  it('closes tabs, documents and the last tab to an empty workspace', () => {
    let state = open(open(open(null, 'a'), 'b'), 'a', { newTab: true })!
    state = pdfWorkspaceReducer(state, { type: 'close-document', documentId: 'a' })!
    expect(openPdfDocumentIds(state)).toEqual(['b'])
    expect(activePdfDocumentId(state)).toBe('b')
    expect(
      pdfWorkspaceReducer(state, { type: 'close', presentationId: state.activePresentationId }),
    ).toBeNull()
  })

  it('keeps the state for an unchanged camera or patch', () => {
    const state = createPdfWorkspace('a')
    const id = state.activePresentationId
    expect(
      pdfWorkspaceReducer(state, { type: 'camera', presentationId: id, camera: { zoom: 1 } }),
    ).toBe(state)
    expect(
      pdfWorkspaceReducer(state, {
        type: 'presentation',
        presentationId: id,
        patch: { rotation: 0 },
      }),
    ).toBe(state)
    const zoomed = pdfWorkspaceReducer(state, {
      type: 'camera',
      presentationId: id,
      camera: { zoom: 2 },
    })!
    expect(zoomed.presentations[id].camera).toEqual({ zoom: 2, pan: { x: 0, y: 0 } })
  })

  it('rotates the view in quarter turns', () => {
    expect(rotateView(0, 1)).toBe(90)
    expect(rotateView(0, -1)).toBe(270)
    expect(rotateView(270, 2)).toBe(90)
    const state = createPdfWorkspace('a')
    const id = state.activePresentationId
    const turned = pdfWorkspaceReducer(state, {
      type: 'rotate',
      presentationId: id,
      quarterTurns: -1,
    })!
    expect(turned.presentations[id].rotation).toBe(270)
  })

  it('moves a tab to another pane and drops the emptied pane', () => {
    let state = open(open(null, 'a'), 'b', { newTile: true })!
    const [first, second] = state.tiles
    state = pdfWorkspaceReducer(state, {
      type: 'move',
      presentationId: second.displayedPresentationId,
      tileId: first.id,
    })!
    expect(state.tiles).toHaveLength(1)
    expect(state.preset).toBe('single')
    expect(activePdfDocumentId(state)).toBe('b')
  })

  it('opens the takeoff Summary beside the Markups List in the strip, and closes it with the pages', () => {
    let state = open(null, 'a')!
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    const strip = state.strip!.tileId
    state = pdfWorkspaceReducer(state, { type: 'open-summary' })!
    const summary = followerPresentationId(state, 'takeoff-summary')!
    expect(state.tiles.find((tile) => tile.id === strip)?.presentationIds).toEqual([
      markupsListPresentationId(state),
      summary,
    ])
    expect(state.tiles.find((tile) => tile.id === strip)?.displayedPresentationId).toBe(summary)
    expect(activePdfDocumentId(state)).toBe('a')
    // Toggle closes it; without a strip it opens one of its own.
    state = pdfWorkspaceReducer(state, { type: 'toggle-summary' })!
    expect(followerPresentationId(state, 'takeoff-summary')).toBeNull()
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    expect(state.strip).toBeNull()
    state = pdfWorkspaceReducer(state, { type: 'toggle-summary' })!
    expect(state.strip?.tileId).toBeTruthy()
    // Closing the last pages tab closes the Summary too.
    const pages = Object.values(state.presentations).find((p) => pagesDocumentId(p))!
    expect(pdfWorkspaceReducer(state, { type: 'close', presentationId: pages.id })).toBeNull()
  })

  it('brings what a toggle opens to the front where one tile shows', () => {
    let state = open(null, 'a')!
    const pages = state.activePresentationId
    state = oneTileReducer(state, { type: 'toggle-summary' })!
    const summary = followerPresentationId(state, 'takeoff-summary')!
    expect(state.activePresentationId).toBe(summary)
    // Behind the pages it is shown, not closed; in front the toggle closes it.
    state = oneTileReducer(state, { type: 'activate', presentationId: pages })!
    state = oneTileReducer(state, { type: 'toggle-summary' })!
    expect(state.activePresentationId).toBe(summary)
    state = oneTileReducer(state, { type: 'toggle-summary' })!
    expect(followerPresentationId(state, 'takeoff-summary')).toBeNull()
    expect(activePdfDocumentId(state)).toBe('a')
  })

  it('opens the Drawing index as one tab of the strip beside the list and the Summary', () => {
    let state = open(null, 'a')!
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    state = pdfWorkspaceReducer(state, { type: 'open-summary' })!
    const strip = state.strip!.tileId
    state = pdfWorkspaceReducer(state, { type: 'open-index' })!
    const index = followerPresentationId(state, 'drawing-index')!
    expect(index).toBeTruthy()
    expect(state.presentations[index].target).toEqual({ kind: 'drawing-index' })
    const tile = state.tiles.find((candidate) => candidate.id === strip)!
    expect(tile.presentationIds).toHaveLength(3)
    expect(tile.displayedPresentationId).toBe(index)
    // The pages stay active and followed.
    expect(activePdfDocumentId(state)).toBe('a')
    // Opening again activates it; toggling closes it and opens it again.
    expect(
      followerPresentationId(pdfWorkspaceReducer(state, { type: 'open-index' })!, 'drawing-index'),
    ).toBe(index)
    state = pdfWorkspaceReducer(state, { type: 'toggle-index' })!
    expect(followerPresentationId(state, 'drawing-index')).toBeNull()
    state = pdfWorkspaceReducer(state, { type: 'toggle-index' })!
    expect(followerPresentationId(state, 'drawing-index')).toBeTruthy()
    // It closes with the last pages tab.
    const pages = Object.values(state.presentations).find((p) => pagesDocumentId(p))!
    expect(pdfWorkspaceReducer(state, { type: 'close', presentationId: pages.id })).toBeNull()
  })

  it('opens and toggles the Cost tile (ES-3) as a tab of the strip', () => {
    let state = open(null, 'a')!
    state = pdfWorkspaceReducer(state, { type: 'open-cost' })!
    const cost = followerPresentationId(state, 'estimate-cost')!
    expect(state.presentations[cost].target).toEqual({ kind: 'estimate-cost' })
    expect(state.strip?.tileId).toBeTruthy()
    expect(activePdfDocumentId(state)).toBe('a')
    state = pdfWorkspaceReducer(state, { type: 'toggle-cost' })!
    expect(followerPresentationId(state, 'estimate-cost')).toBeNull()
    state = pdfWorkspaceReducer(state, { type: 'toggle-cost' })!
    expect(followerPresentationId(state, 'estimate-cost')).toBeTruthy()
    // The Guide tile (`GU`) follows the same way.
    state = pdfWorkspaceReducer(state, { type: 'toggle-guide' })!
    const guide = followerPresentationId(state, 'takeoff-guide')!
    expect(state.presentations[guide].target).toEqual({ kind: 'takeoff-guide' })
    state = pdfWorkspaceReducer(state, { type: 'toggle-guide' })!
    expect(followerPresentationId(state, 'takeoff-guide')).toBeNull()
    // The Takeoff in 3D tile too.
    state = pdfWorkspaceReducer(state, { type: 'toggle-takeoff-3d' })!
    const solids = followerPresentationId(state, 'takeoff-3d')!
    expect(state.presentations[solids].target).toEqual({ kind: 'takeoff-3d' })
    expect(activePdfDocumentId(state)).toBe('a')
    state = pdfWorkspaceReducer(state, { type: 'toggle-takeoff-3d' })!
    expect(followerPresentationId(state, 'takeoff-3d')).toBeNull()
    // Asked to, it opens beside the tab in use, which stays active with its toolbar.
    const inUse = state.activePresentationId
    state = pdfWorkspaceReducer(state, { type: 'toggle-takeoff-3d', keepActive: true })!
    expect(followerPresentationId(state, 'takeoff-3d')).not.toBeNull()
    expect(state.activePresentationId).toBe(inUse)
    state = pdfWorkspaceReducer(state, { type: 'toggle-takeoff-3d', keepActive: true })!
    expect(followerPresentationId(state, 'takeoff-3d')).toBeNull()
  })
})

describe('the strip the 3D tile opens', () => {
  const opened = () => open(null, 'a')!
  it('takes half the window, a list keeps the default, and an open strip keeps its size', () => {
    const solids = pdfWorkspaceReducer(opened(), { type: 'toggle-takeoff-3d' })!
    expect(solids.strip!.ratio).toBe(0.5)
    const list = pdfWorkspaceReducer(opened(), { type: 'open-list' })!
    expect(list.strip!.ratio).toBe(WORKSPACE_STRIP_DEFAULT_RATIO)
    const joined = pdfWorkspaceReducer(list, { type: 'toggle-takeoff-3d' })!
    expect(joined.strip!.ratio).toBe(WORKSPACE_STRIP_DEFAULT_RATIO)
  })
})

describe("a PDF tab's menu", () => {
  it('Show original colors is the pane’s: patched there, not carried to a copy, gone with it', () => {
    const start = createPdfWorkspace('a')
    const id = start.activePresentationId
    const shown = pdfWorkspaceReducer(start, {
      type: 'presentation',
      presentationId: id,
      patch: { showOriginalColors: true },
    })!
    expect(shown.presentations[id].showOriginalColors).toBe(true)
    expect(shown.presentations[id].camera).toEqual(start.presentations[id].camera)
    const split = pdfWorkspaceReducer(shown, {
      type: 'split',
      presentationId: id,
      split: 'new',
      duplicate: true,
    })!
    const copy = split.presentations[split.activePresentationId]
    expect(copy.id).not.toBe(id)
    expect(copy).not.toHaveProperty('showOriginalColors')
    expect(split.presentations[id].showOriginalColors).toBe(true)
  })

  it('duplicates a pages tab at its page and camera, never a follower tile', () => {
    let state = open(null, 'a')!
    const pages = state.activePresentationId
    state = pdfWorkspaceReducer(state, {
      type: 'presentation',
      presentationId: pages,
      patch: { pageId: 'p2' },
    })!
    state = pdfWorkspaceReducer(state, {
      type: 'split',
      presentationId: pages,
      split: 'right',
      duplicate: true,
    })!
    expect(state.preset).toBe('side-by-side')
    expect(presentationsOfDocument(state, 'a')).toHaveLength(2)
    expect(state.presentations[state.activePresentationId]).toMatchObject({ pageId: 'p2' })
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    const list = markupsListPresentationId(state)!
    const listed = pdfWorkspaceReducer(state, {
      type: 'split',
      presentationId: list,
      split: 'new',
      duplicate: true,
    })
    expect(listed).toBe(state)
  })

  it('duplicates a pages tab beside it in its tile, a Sheets tab as its own document', () => {
    let state = open(open(null, 'a'), 'b')!
    const tile = state.tiles[0]
    const a = tile.presentationIds[0]
    state = pdfWorkspaceReducer(state, {
      type: 'presentation',
      presentationId: a,
      patch: { pageId: 'p3' },
    })!
    state = pdfWorkspaceReducer(state, { type: 'duplicate', presentationId: a })!
    const ids = state.tiles[0].presentationIds
    expect(state.tiles).toHaveLength(1)
    expect(ids).toHaveLength(3)
    expect(ids[0]).toBe(a)
    expect(state.activePresentationId).toBe(ids[1])
    expect(state.tiles[0].displayedPresentationId).toBe(ids[1])
    expect(state.presentations[ids[1]]).toMatchObject({
      pageId: 'p3',
      target: { kind: 'document', documentId: 'a' },
    })
    // A project's Sheets tab: the copy shows the further tab's id the app minted.
    state = open(state, 'sheets.p1')!
    const sheets = state.activePresentationId
    state = pdfWorkspaceReducer(state, {
      type: 'presentation',
      presentationId: sheets,
      patch: { pageId: 'p9' },
    })!
    const beside = pdfWorkspaceReducer(state, {
      type: 'duplicate',
      presentationId: sheets,
      copyDocumentId: 'sheets.p1~k',
    })!
    expect(beside.presentations[beside.activePresentationId]).toMatchObject({
      pageId: 'p9',
      target: { kind: 'document', documentId: 'sheets.p1~k' },
    })
    const split = pdfWorkspaceReducer(state, {
      type: 'split',
      presentationId: sheets,
      split: 'right',
      duplicate: true,
      copyDocumentId: 'sheets.p1~k',
    })!
    expect(split.tiles).toHaveLength(2)
    expect(presentationsOfDocument(split, 'sheets.p1')).toHaveLength(1)
    expect(presentationsOfDocument(split, 'sheets.p1~k')).toHaveLength(1)
    expect(split.presentations[split.activePresentationId]).toMatchObject({ pageId: 'p9' })
    // A follower is never duplicated.
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    const list = markupsListPresentationId(state)!
    expect(pdfWorkspaceReducer(state, { type: 'duplicate', presentationId: list })).toBe(state)
  })

  it('closes several tabs and puts a follower back only while it is closed', () => {
    let state = open(open(null, 'a'), 'b')!
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    const list = markupsListPresentationId(state)!
    const closed = {
      presentation: state.presentations[list],
      tileId: state.strip!.tileId,
      index: 0,
    }
    state = pdfWorkspaceReducer(state, {
      type: 'close-many',
      presentationIds: presentationsOfDocument(state, 'b'),
    })!
    expect(openPdfDocumentIds(state)).toEqual(['a'])
    state = pdfWorkspaceReducer(state, { type: 'toggle-list' })!
    expect(markupsListPresentationId(state)).toBeNull()
    state = pdfWorkspaceReducer(state, { type: 'open-list' })!
    const reopened = markupsListPresentationId(state)
    state = pdfWorkspaceReducer(state, { type: 'restore', closed })!
    // The list is one tile: the open one is activated, the closed one not added.
    expect(
      Object.values(state.presentations).filter((entry) => entry.target.kind === 'markups-list'),
    ).toHaveLength(1)
    expect(state.activePresentationId).toBe(reopened)
  })
})
