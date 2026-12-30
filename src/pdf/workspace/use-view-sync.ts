/**
 * The wiring of synced scrolling: the link between the pages tabs on either side of a divider, kept
 * for the session (IS7) and ended when either tab leaves its tile (IS8); the pairing By sheet
 * through the project register (`register.page(pageId).sheet.id`, so a tab showing an issue's set,
 * whose pages are older revisions, still pairs with one showing the current set), the ghost rows of
 * both tabs with their reasons (IS12) and Show in this tab; the scales (`scaleAt`) and revision
 * transforms (`revisionTransformBetween`) the controller and the pointer's echo map through
 * (`view-sync.ts`). The page views report their geometry and the pointer through `pdfViewSync`; the
 * app gives the tabs' contents (`info`).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { SET_DISCIPLINE_LABELS } from '../../persistence/set-disciplines'
import type { ProjectDocument } from '../../persistence/project-document'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import { dividerTilePairs, workspaceGeometryWithStrip } from '../../shell/ui/workspace/layout-model'
import { presetTiles } from '../../shell/workspace/selectors'
import { invertSimilarity } from '../compare/alignment'
import { scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { projectRegister } from '../store/project-pages'
import { revisionTransformBetween } from '../store/sheet-revisions'
import { pdfLiveCameras } from './camera-store'
import type { PdfWorkspaceState } from './contracts'
import {
  createViewSyncController,
  defaultViewSyncMode,
  keepViewSyncLink,
  mergeSyncRows,
  pdfViewSync,
  placeholderLabel,
  placeholderReason,
  readViewSyncLink,
  sheetPairing,
  sideGhosts,
  type ViewSyncLink,
  type ViewSyncMapping,
  type ViewSyncMode,
  type ViewSyncSide,
  viewSyncLinkHolds,
} from './view-sync'

/** What the sync reads of a project's Sheets tab (`ProjectSheetTab`'s part). */
export interface ViewSyncSheetsTab {
  filter(): {
    disciplines?: readonly string[]
    kinds?: readonly string[]
    sheetIds?: readonly string[]
    issueIds?: readonly string[]
    revisions?: readonly string[]
    /** The set as issued the tab shows (IS1), absent for the current set. */
    asOfIssueId?: string
  }
  /** The scroll filter, one object until it changes (it holds `asOfIssueId` too, IS1). */
  scrollNow(): object
  hiddenSheets(): {
    hidden: ReadonlySet<string>
    revealed: ReadonlySet<string>
    show: string
  }
  revealSheets(sheetIds: readonly string[]): boolean
  revealPages(pageIds: readonly string[]): boolean
}

/** What the app gives of a linked tab. */
export interface ViewSyncTabInfo {
  /** The tab's pages (its view). */
  document: PdfDocument
  /** The project and the tab of a project's Sheets tab; null for a plain PDF. */
  project: ProjectDocument | null
  tab: ViewSyncSheetsTab | null
}

/** Whether the tiles before and after a divider show two pages tabs, and if they can pair by sheet. */
export interface ViewSyncPairAvailability {
  a: string
  b: string
  bySheet: boolean
}

export interface ViewSyncControls {
  link: ViewSyncLink | null
  /** The tabs the tiles show, if both are pages tabs (the chain button shows only then). */
  pairOf(beforeTileId: string, afterTileId: string): ViewSyncPairAvailability | null
  /** Whether the link joins these tiles. */
  linkedAcross(beforeTileId: string, afterTileId: string): boolean
  /** Links the tiles in `mode`, or unlinks them (null). */
  setMode(beforeTileId: string, afterTileId: string, mode: ViewSyncMode | null): void
  /** The chain button's click (IS8): links them By sheet where it can, else By page; or unlinks. */
  toggle(beforeTileId: string, afterTileId: string): void
  /** The tiles View › Sync tiles and `SY` work on: the link's, else the active tile and a neighbour. */
  menuPair(): { before: string; after: string; pair: ViewSyncPairAvailability } | null
}

/** The issue whose set the tab shows as issued (IS1), or null for the current set. */
const asOfIssueOf = (tab: ViewSyncSheetsTab | null): string | null =>
  tab?.filter().asOfIssueId ?? null

/** The register row key of a page (IS10): its sheet id; a spec section's later pages `#k`. */
const rowKeyOf = (project: ProjectDocument, pageId: string): string | null => {
  const page = projectRegister(project).page(pageId)
  if (!page) return null
  return page.sectionPage > 0 ? `${page.sheet.id}#${page.sectionPage}` : page.sheet.id
}

const sheetIdOfKey = (key: string) => key.split('#')[0] ?? key

export function useViewSync(options: {
  workspace: PdfWorkspaceState | null
  info(presentationId: string): ViewSyncTabInfo | null
}): ViewSyncControls {
  const { workspace } = options
  const { window: view } = useTileWindow()
  const info = useRef(options.info)
  info.current = options.info
  const [link, setLinkState] = useState<ViewSyncLink | null>(() => readViewSyncLink())
  const setLink = (next: ViewSyncLink | null) => {
    keepViewSyncLink(next)
    setLinkState(next)
  }
  const [controller] = useState(() =>
    createViewSyncController({
      cameras: pdfLiveCameras,
      pane: (id) => pdfViewSync.pane(id),
      savedCamera: (id) => workspaceRef.current?.presentations[id]?.camera,
    }),
  )
  const workspaceRef = useRef(workspace)
  workspaceRef.current = workspace

  const presentationIn = (tileId: string) => {
    const tile = workspace?.tiles.find((entry) => entry.id === tileId)
    return tile ? workspace?.presentations[tile.displayedPresentationId] : undefined
  }
  const pairOf = (beforeTileId: string, afterTileId: string): ViewSyncPairAvailability | null => {
    const a = presentationIn(beforeTileId)
    const b = presentationIn(afterTileId)
    if (a?.target.kind !== 'document' || b?.target.kind !== 'document') return null
    const projectA = projectOfSheetsTab(a.target.documentId)
    const projectB = projectOfSheetsTab(b.target.documentId)
    return { a: a.id, b: b.id, bySheet: !!projectA && projectA === projectB }
  }

  // The link ends when either tab leaves its tile, a tile fills the layout, or a tab stops being a
  // pages tab (IS8). A link read back from the session waits for the workspace.
  useEffect(() => {
    if (!link || !workspace) return
    const pair = pairOf(link.tileA, link.tileB)
    if (
      !viewSyncLinkHolds(link, workspace) ||
      !pair ||
      pair.a !== link.a ||
      pair.b !== link.b ||
      (link.mode === 'sheet' && !pair.bySheet)
    )
      setLink(null)
  })

  // The pairing and the ghosts (IS10, IS12), again when either tab's pages or project change.
  const infoA = link ? info.current(link.a) : null
  const infoB = link ? info.current(link.b) : null
  const scrollA = infoA?.tab?.scrollNow() ?? null
  const scrollB = infoB?.tab?.scrollNow() ?? null
  const plan = useMemo(() => {
    if (!link || !infoA || !infoB) return null
    if (link.mode === 'page' || !infoA.project || infoA.project !== infoB.project) {
      return { rows: null, mapping: (): ViewSyncMapping => ({}), ghosts: { a: [], b: [] } }
    }
    const project = infoA.project
    const register = projectRegister(project)
    const side = (document: PdfDocument): ViewSyncSide => ({
      pages: document.pages,
      keyOf: (pageId) => rowKeyOf(project, pageId),
      rankOf: (key) => register.rank(sheetIdOfKey(key)),
    })
    const rows = mergeSyncRows(side(infoA.document), side(infoB.document))
    const pairing = sheetPairing(rows)
    const describe = (tabInfo: ViewSyncTabInfo) => (key: string) => {
      const sheet = register.sheet(sheetIdOfKey(key))
      const tab = tabInfo.tab
      const hidden = tab?.hiddenSheets()
      const shownHidden = new Set(
        hidden && hidden.show !== 'shown'
          ? [...hidden.hidden].filter((id) => !hidden.revealed.has(id))
          : [],
      )
      const reason = sheet
        ? placeholderReason(sheet, {
            asOfIssueId: asOfIssueOf(tab),
            issues: project.issues ?? [],
            hidden: shownHidden,
            filter: tab?.filter() ?? {},
            disciplineLabel: (discipline) =>
              SET_DISCIPLINE_LABELS[discipline as keyof typeof SET_DISCIPLINE_LABELS] ?? discipline,
          })
        : ({ kind: 'absent' } as const)
      return { label: placeholderLabel(sheet?.number ?? key, reason), reason }
    }
    const scaleOf = (document: PdfDocument) => (pageId: string, point: { x: number; y: number }) =>
      scaleAt(document, pageId, point)?.ratio ?? null
    const transform = (from: string, to: string) => {
      const older = register.page(from)
      const newer = register.page(to)
      if (!older || !newer || older.sheet.id !== newer.sheet.id || from === to) return null
      if (older.revisionIndex < newer.revisionIndex)
        return revisionTransformBetween(older.sheet, from, to)
      const back = revisionTransformBetween(older.sheet, to, from)
      return back ? invertSimilarity(back) : null
    }
    return {
      rows,
      mapping: (from: 'a' | 'b'): ViewSyncMapping => ({
        rowFor: (rowId) => pairing.rowFor(from, rowId),
        transform,
        leaderScale: scaleOf(from === 'a' ? infoA.document : infoB.document),
        followerScale: scaleOf(from === 'a' ? infoB.document : infoA.document),
      }),
      ghosts: {
        a: sideGhosts(rows, 'a', infoB.document.pages, describe(infoA)),
        b: sideGhosts(rows, 'b', infoA.document.pages, describe(infoB)),
      },
    }
    // The scroll filters stand for the tabs' filters and hidden sheets (one object until either
    // changes); the documents for their pages and records.
  }, [link, infoA?.document, infoB?.document, infoA?.project, infoB?.project, scrollA, scrollB])

  // The controller follows the link; ghosts go to the page views, and the follower is placed once
  // the views have laid them out.
  useEffect(() => {
    if (!link || !plan) {
      controller.setTarget(null)
      pdfViewSync.setEchoTarget(null)
      return
    }
    const active = workspaceRef.current?.activePresentationId
    const target = { link, mapping: plan.mapping }
    controller.setTarget(target)
    pdfViewSync.setEchoTarget(target)
    if (active === link.a || active === link.b) controller.lead(active)
    pdfViewSync.setGhosts(link.a, plan.ghosts.a)
    pdfViewSync.setGhosts(link.b, plan.ghosts.b)
    // The frame of the window this hook renders in (tile windows brief, case 2).
    const frame = view.requestAnimationFrame(() => controller.syncNow())
    return () => {
      view.cancelAnimationFrame(frame)
      pdfViewSync.setGhosts(link.a, [])
      pdfViewSync.setGhosts(link.b, [])
      pdfViewSync.setGhostWindow(link.a, null)
      pdfViewSync.setGhostWindow(link.b, null)
    }
  }, [link, plan, controller, view])
  // The echoes end with the link, not with a new plan of it (`setEchoTarget`).
  useEffect(() => () => pdfViewSync.setEchoTarget(null), [])
  useEffect(() => pdfViewSync.onLead((id) => controller.lead(id)), [controller])
  useEffect(() => () => controller.dispose(), [controller])

  // Show in this tab on a hidden or filtered sheet's ghost (IS12).
  useEffect(() => {
    pdfViewSync.onShow((presentationId, ghost) => {
      const tab = info.current(presentationId)?.tab
      if (!tab) return
      if (ghost.reason.kind === 'hidden') tab.revealSheets([sheetIdOfKey(ghost.key)])
      else if (ghost.reason.kind === 'filtered') tab.revealPages([ghost.partnerPageId])
    })
    return () => pdfViewSync.onShow(null)
  }, [])

  const setMode = (beforeTileId: string, afterTileId: string, mode: ViewSyncMode | null) => {
    if (!mode) {
      if (linkedAcross(beforeTileId, afterTileId)) setLink(null)
      return
    }
    const pair = pairOf(beforeTileId, afterTileId)
    if (!pair || (mode === 'sheet' && !pair.bySheet)) return
    // One link at a time (IS8): a new one replaces it.
    setLink({ a: pair.a, tileA: beforeTileId, b: pair.b, tileB: afterTileId, mode })
  }
  const linkedAcross = (beforeTileId: string, afterTileId: string) => {
    const pair = pairOf(beforeTileId, afterTileId)
    return (
      !!link &&
      !!pair &&
      link.tileA === beforeTileId &&
      link.tileB === afterTileId &&
      link.a === pair.a &&
      link.b === pair.b
    )
  }
  return {
    link,
    pairOf,
    linkedAcross,
    setMode,
    toggle(beforeTileId, afterTileId) {
      const pair = pairOf(beforeTileId, afterTileId)
      if (!pair) return
      if (linkedAcross(beforeTileId, afterTileId)) setLink(null)
      else setMode(beforeTileId, afterTileId, defaultViewSyncMode(pair.bySheet))
    },
    menuPair() {
      if (!workspace) return null
      if (link) {
        const pair = pairOf(link.tileA, link.tileB)
        return pair ? { before: link.tileA, after: link.tileB, pair } : null
      }
      const activeTile = workspace.tiles.find((tile) =>
        tile.presentationIds.includes(workspace.activePresentationId),
      )
      if (!activeTile) return null
      for (const [before, after] of adjacentTiles(workspace)) {
        if (before !== activeTile.id && after !== activeTile.id) continue
        const pair = pairOf(before, after)
        if (pair) return { before, after, pair }
      }
      return null
    },
  }
}

/** Tiles that meet at a divider, the one before it first, as the layout draws them. */
function adjacentTiles(workspace: PdfWorkspaceState): [string, string][] {
  if (workspace.maximizedTileId) return []
  const geometry = workspaceGeometryWithStrip(
    workspace.preset,
    workspace.ratios,
    workspace.strip?.ratio ?? null,
  )
  const laidOut = presetTiles(workspace)
  const rects = workspace.tiles.map((tile) =>
    tile.id === workspace.strip?.tileId
      ? geometry.strip
      : (geometry.tiles[laidOut.indexOf(tile)] ?? null),
  )
  return geometry.dividers.flatMap((divider) =>
    dividerTilePairs(divider, rects).map(({ before, after }): [string, string] => [
      workspace.tiles[before].id,
      workspace.tiles[after].id,
    ]),
  )
}
