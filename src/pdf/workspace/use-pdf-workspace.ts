import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { takeFreshWindowStart } from '../../app-windows/document-window-host'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { browserStorage, browserTabStorage } from '../../shell/preference-values'
import type { WorkspaceOperations } from '../../shell/workspace/contracts'
import { splitRefusal } from '../../shell/workspace/tab-commands'
import { newWindowRefusal } from '../../shell/workspace/windows'
import { type PdfLiveCameras, pdfLiveCameras } from './camera-store'
import {
  isFollowerPresentation,
  type PdfCamera,
  type PdfPresentation,
  pagesDocumentId,
} from './contracts'
import { deviceLayout } from '../../ui/lib/device-layout'
import { pdfPageAnchors } from './page-anchor'
import {
  pdfWorkspaceStart,
  readPdfPageAnchors,
  readPdfWorkspacePreference,
  writePdfWorkspacePreference,
} from './preferences'
import {
  oneTileReducer,
  pdfWorkspaceReducer,
  type PdfPresentationPatch,
  type PdfWorkspace,
  type PdfWorkspaceAction,
} from './state'

import type { TakeoffTileTarget } from '../../takeoff/contract/tile'
import { pdfWorkspaceViewChange } from './view-change'
import { createPdfPageStore } from './page-store'
import { createPageRestRender } from './page-rest-render'

/** Delay before a changed workspace is written. */
const WRITE_DELAY_MS = 350

/**
 * A camera must rest this long before persistence takes it. Moving and quiet cameras do not
 * schedule a workspace render; panes/readouts follow the live store and structural operations
 * take its latest camera before copying or changing a presentation.
 */
const CAMERA_REST_MS = 200

/**
 * The PDF workspace's operations: the shell's `WorkspaceOperations` for `WorkspaceLayout` (where
 * `openView` opens a document, the PDF app's only target) plus the PDF app's own.
 */
export interface PdfWorkspaceOperations extends WorkspaceOperations<PdfCamera> {
  openDocument: (
    documentId: string,
    options?: { newTile?: boolean; newTab?: boolean; background?: boolean },
  ) => void
  /** Opens the detail board `boardId` as a tab, or activates its tab. */
  openBoard: (
    boardId: string,
    options?: { newTile?: boolean; newTab?: boolean; background?: boolean },
  ) => void
  /** Opens the Markups List in the bottom strip, or activates it where it is. */
  openMarkupsList: () => void
  /** View › Markups List (`MK`): closes the list wherever it is, else opens it in the strip. */
  toggleMarkupsList: () => void
  /** Opens the takeoff Summary in the bottom strip (beside the Markups List), or activates it. */
  openSummary: () => void
  /** Takeoff › Summary (`TS`): closes the Summary wherever it is, else opens it. */
  toggleSummary: () => void
  /** Opens the Drawing index in the bottom strip, or activates it where it is. */
  openDrawingIndex: () => void
  /** View › Drawing index (`DX`): closes it wherever it is, else opens it. */
  toggleDrawingIndex: () => void
  /** View › Cost (`CT`, `ES-3`): closes the Cost tile wherever it is, else opens it. */
  toggleCost: () => void
  /** View › Agent activity: closes its tile wherever it is, else opens it. */
  toggleAgentActivity: () => void
  /** The Guide tile: opened (or activated), or toggled (`GU`). */
  openGuide: () => void
  toggleGuide: () => void
  /** View › 3D view (`3D`). */
  toggleTakeoff3d: (keepActive?: boolean) => void
  /** What changed in <issue> in the bottom strip. */
  openIssueImpact: () => void
  /** View › Changes (`CG`). */
  toggleProjectChanges: () => void
  /** The takeoff workbook's tile: opened, or its tab set. */
  openTakeoffTile: (target: TakeoffTileTarget, newTile?: boolean) => void
  closeDocument: (documentId: string) => void
  updatePresentation: (presentationId: string, patch: PdfPresentationPatch) => void
  /** A displayed page and camera advance together; camera-only movement stays outside React. */
  updateView: (
    presentationId: string,
    change: PdfPresentationPatch & { camera?: PdfCamera },
  ) => void
  rotate: (presentationId: string, quarterTurns: number) => void
}

export interface PdfWorkspaceOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  /** Where moving cameras are kept; the app's by default. */
  cameras?: PdfLiveCameras
  /**
   * The document a duplicated pages tab of `documentId` shows (Duplicate tab, Duplicate in new
   * tile): a project's Sheets tab gets a further Sheets tab of its own, forked by the app before
   * the copy opens; null or absent: the same document.
   */
  copyDocumentOf?: (documentId: string, pageId: string | null) => string | null
  /**
   * Whether a page-only change publishes to scoped consumers alone. `true`: nothing else reads the
   * page in this state, so no render. `'until-rest'`: the rest follows in one render when the view
   * rests. `false`: render now.
   */
  quietPageChange?(presentationId: string, workspace: PdfWorkspace): boolean | 'until-rest'
}

/** The PDF app's workspace, read from and written back to its local preference. */
export function usePdfWorkspace(options: PdfWorkspaceOptions = {}) {
  const storage = useMemo(() => options.storage ?? browserStorage(), [options.storage])
  // A document window made for a target or as New window starts with no remembered tabs: the
  // preference is the last window's. A caller's own storage is the one store; otherwise this
  // browser tab keeps its own entry too.
  const tabStorage = useMemo(
    () => (options.storage ? null : browserTabStorage()),
    [options.storage],
  )
  const [state, setState] = useState<PdfWorkspace>(() => {
    if (options.storage) return readPdfWorkspacePreference(storage)
    if (takeFreshWindowStart()) return null
    const start = pdfWorkspaceStart(tabStorage!, storage)
    pdfPageAnchors.seed(readPdfPageAnchors(start))
    return readPdfWorkspacePreference(start)
  })
  // The saved camera can advance without rendering the workspace. Never copy an older React
  // snapshot back over it on an unrelated render (or before a split/duplicate reads it).
  const stateRef = useRef(state)
  const [pageStore] = useState(() => createPdfPageStore(() => stateRef.current))
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const writeNow = useCallback(() => {
    const saved = stateRef.current
    const anchors = pdfPageAnchors.of(Object.keys(saved?.presentations ?? {}))
    writePdfWorkspacePreference(storage, saved, anchors)
    if (tabStorage) writePdfWorkspacePreference(tabStorage, saved, anchors)
  }, [storage, tabStorage])
  const scheduleWrite = useCallback(() => {
    if (writeTimer.current !== null) clearTimeout(writeTimer.current)
    writeTimer.current = setTimeout(() => {
      writeTimer.current = null
      writeNow()
    }, WRITE_DELAY_MS)
  }, [writeNow])
  const cameras = options.cameras ?? pdfLiveCameras
  const copyDocumentOf = useRef(options.copyDocumentOf)
  copyDocumentOf.current = options.copyDocumentOf
  /** Presentations whose live camera the workspace has not taken yet, and the timer that takes them. */
  const moving = useRef({ ids: new Set<string>(), timer: null as number | null })
  /** Presentations with a live camera, forgotten when they close. */
  const live = useRef(new Set<string>())
  const [restRender] = useState(() =>
    createPageRestRender(() => setState(stateRef.current), PDF_PAGE_VIEW.viewRestMs),
  )

  const { operations, rest } = useMemo(() => {
    /** The state with every moving camera taken. */
    const rested = (from: PdfWorkspace): PdfWorkspace => {
      let next = from
      for (const presentationId of moving.current.ids) {
        const camera = cameras.get(presentationId)
        if (camera && next?.presentations[presentationId])
          next = pdfWorkspaceReducer(next, { type: 'camera', presentationId, camera })
      }
      moving.current.ids.clear()
      if (moving.current.timer !== null) window.clearTimeout(moving.current.timer)
      moving.current.timer = null
      return next
    }
    const commit = (next: PdfWorkspace, publishPage = true, render = true) => {
      if (next === stateRef.current) return
      const before = stateRef.current
      for (const presentationId of [...live.current])
        if (!next?.presentations[presentationId]) {
          live.current.delete(presentationId)
          cameras.delete(presentationId)
        }
      stateRef.current = next
      if (render) {
        restRender.cancel()
        setState(next)
      } else scheduleWrite()
      if (publishPage) pageStore.publish(before, next)
    }
    const rest = () => {
      const next = rested(stateRef.current)
      if (next === stateRef.current) return
      stateRef.current = next
      scheduleWrite()
    }
    // Any other change takes the moving cameras first: it reads them (a split copies the camera).
    // One that changes nothing (the pane under a wheel is activated again on every step) leaves
    // them moving.
    const dispatch = (action: PdfWorkspaceAction) => {
      const reduce = deviceLayout() === 'phone' ? oneTileReducer : pdfWorkspaceReducer
      if (reduce(stateRef.current, action) === stateRef.current) return
      commit(reduce(rested(stateRef.current), action))
    }
    /** A duplicate's own document (`copyDocumentOf`), as the action's `copyDocumentId`. */
    const copyOf = (presentationId: string): { copyDocumentId?: string } => {
      const presentation = stateRef.current?.presentations[presentationId]
      const documentId = pagesDocumentId(presentation)
      const copy = documentId
        ? copyDocumentOf.current?.(documentId, presentation?.pageId ?? null)
        : null
      return copy ? { copyDocumentId: copy } : {}
    }
    const operations: PdfWorkspaceOperations = {
      activate: (presentationId) => dispatch({ type: 'activate', presentationId }),
      openView: (documentId, newTile) => dispatch({ type: 'open', documentId, newTile }),
      openDocument: (documentId, open) => dispatch({ type: 'open', documentId, ...open }),
      openBoard: (documentId, open) =>
        dispatch({ type: 'open', documentId, ...open, kind: 'board' }),
      openMarkupsList: () => dispatch({ type: 'open-list' }),
      toggleMarkupsList: () => dispatch({ type: 'toggle-list' }),
      openSummary: () => dispatch({ type: 'open-summary' }),
      toggleSummary: () => dispatch({ type: 'toggle-summary' }),
      openDrawingIndex: () => dispatch({ type: 'open-index' }),
      toggleDrawingIndex: () => dispatch({ type: 'toggle-index' }),
      toggleCost: () => dispatch({ type: 'toggle-cost' }),
      toggleAgentActivity: () => dispatch({ type: 'toggle-activity' }),
      openGuide: () => dispatch({ type: 'open-guide' }),
      toggleGuide: () => dispatch({ type: 'toggle-guide' }),
      toggleTakeoff3d: (keepActive) => dispatch({ type: 'toggle-takeoff-3d', keepActive }),
      openIssueImpact: () => dispatch({ type: 'open-impact' }),
      toggleProjectChanges: () => dispatch({ type: 'toggle-changes' }),
      openTakeoffTile: (target, newTile) => dispatch({ type: 'open-takeoff', target, newTile }),
      closePresentation: (presentationId) => dispatch({ type: 'close', presentationId }),
      closePresentations: (presentationIds) => dispatch({ type: 'close-many', presentationIds }),
      splitPresentation: (presentationId, split, duplicate) =>
        dispatch({
          type: 'split',
          presentationId,
          split,
          duplicate,
          // Forked only for a split that happens (a refused one makes no tab).
          ...(duplicate &&
            stateRef.current &&
            !splitRefusal(stateRef.current, presentationId, split, true) &&
            copyOf(presentationId)),
        }),
      duplicatePresentation: (presentationId) =>
        dispatch({ type: 'duplicate', presentationId, ...copyOf(presentationId) }),
      canDuplicate: (presentationId) =>
        !!pagesDocumentId(stateRef.current?.presentations[presentationId]),
      // The closed tab was taken from this workspace's state, so it is a whole PDF tab.
      restorePresentation: (closed) =>
        dispatch({
          type: 'restore',
          closed: closed as typeof closed & { presentation: PdfPresentation },
        }),
      // The closed tile was taken from this workspace's state, so its tabs are whole PDF tabs.
      restoreTile: (closed) =>
        dispatch({
          type: 'restore-tile',
          closed: closed as typeof closed & { tabs: PdfPresentation[] },
        }),
      closeDocument: (documentId) => dispatch({ type: 'close-document', documentId }),
      movePresentation: (presentationId, tileId, before) =>
        dispatch({ type: 'move', presentationId, tileId, before }),
      dropPresentation: (presentationId, drop) => dispatch({ type: 'drop', presentationId, drop }),
      moveTabs: (presentationIds, lead, move) =>
        dispatch({ type: 'move-tabs', presentationIds, lead, move }),
      isStripTab: (presentationId) =>
        isFollowerPresentation(stateRef.current?.presentations[presentationId]),
      moveToStrip: (presentationId) => dispatch({ type: 'to-strip', presentationId }),
      setPreset: (preset, windowId) => dispatch({ type: 'preset', preset, windowId }),
      setRatios: (ratios, windowId) => dispatch({ type: 'ratios', ratios, windowId }),
      setStripRatio: (ratio) => dispatch({ type: 'strip-ratio', ratio }),
      maximize: (tileId, windowId) => dispatch({ type: 'maximize', tileId, windowId }),
      cycle: (direction = 1, windowId) => dispatch({ type: 'cycle', direction, windowId }),
      openWindow: (presentationId, window, duplicate) =>
        dispatch({
          type: 'open-window',
          presentationId,
          window,
          duplicate,
          // Forked only for a copy that opens (a refused one makes no tab), as a split's.
          ...(duplicate &&
            stateRef.current &&
            !newWindowRefusal(stateRef.current, presentationId, true) &&
            copyOf(presentationId)),
        }),
      moveToWindow: (presentationId, windowId) =>
        dispatch({ type: 'move-to-window', presentationId, windowId }),
      closeWindow: (windowId) => dispatch({ type: 'close-window', windowId }),
      focusWindow: (windowId, tileId) => dispatch({ type: 'focus-window', windowId, tileId }),
      placeWindow: (windowId, placement) => dispatch({ type: 'place-window', windowId, placement }),
      updateCamera: (presentationId, camera) => {
        const shown =
          cameras.get(presentationId) ?? stateRef.current?.presentations[presentationId]?.camera
        if (!shown) return
        cameras.set(presentationId, { ...shown, ...camera })
        live.current.add(presentationId)
        moving.current.ids.add(presentationId)
        if (moving.current.timer !== null) window.clearTimeout(moving.current.timer)
        moving.current.timer = window.setTimeout(rest, CAMERA_REST_MS)
        restRender.moved()
      },
      updateView: (presentationId, change) => {
        const { camera, ...patch } = change
        if (
          pdfWorkspaceReducer(stateRef.current, { type: 'presentation', presentationId, patch }) ===
          stateRef.current
        ) {
          // A view may repeat its page while React is catching up. That is still camera-only
          // motion: do not commit the new camera through workspace React state.
          if (camera) operations.updateCamera(presentationId, camera)
          return
        }
        // Commit the semantic page/mode and camera together before publishing the camera. A
        // live listener (picking, synced views, a duplicate command) must never read the new
        // camera with the previous page from the workspace.
        const next = pdfWorkspaceViewChange(rested(stateRef.current), presentationId, change)
        const before = stateRef.current
        const quiet =
          Object.keys(patch).length === 1 &&
          'pageId' in patch &&
          (options.quietPageChange?.(presentationId, stateRef.current) ?? false)
        commit(next, false, !quiet)
        if (quiet === 'until-rest') restRender.owe()
        if (camera && next?.presentations[presentationId]) {
          live.current.add(presentationId)
          cameras.set(presentationId, camera)
        }
        pageStore.publish(before, next)
      },
      updatePresentation: (presentationId, patch) =>
        dispatch({ type: 'presentation', presentationId, patch }),
      rotate: (presentationId, quarterTurns) =>
        dispatch({ type: 'rotate', presentationId, quarterTurns }),
    }
    return { operations, rest }
  }, [cameras, pageStore, restRender, scheduleWrite, options.quietPageChange])

  useEffect(() => () => restRender.cancel(), [restRender])

  useEffect(() => {
    scheduleWrite()
  }, [state, scheduleWrite])

  useEffect(() => {
    const flush = () => {
      rest()
      if (writeTimer.current !== null) clearTimeout(writeTimer.current)
      writeTimer.current = null
      writeNow()
    }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [writeNow, rest])

  return { state: stateRef.current, operations, pageStore }
}
