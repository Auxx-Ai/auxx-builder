/**
 * Synced scrolling of two pages tabs side by side (docs/plans/foundation/issued-sets-and-synced-
 * scrolling.md). Pure: no React; the wiring is `use-view-sync.ts`.
 *
 * - **The link** (IS8): two pages tabs shown in the tiles on either side of one divider, `a` before
 *   it (left or top), `b` after; one link at a time; kept for the browser session (IS7, Q9:
 *   `keepViewSyncLink`), never with a project. Closing, hiding or moving either tab out of its tile
 *   ends it (`viewSyncLinkHolds`).
 * - **Modes**: **By sheet** (IS10) pairs pages by register sheet id (the row key, `keyOf`), for two
 *   Sheets tabs of one project; **By page** (IS13) by page index, any two pages tabs, plain PDFs
 *   included. By level (IS11) and plain PDFs paired by label come later.
 * - **Rows on both sides**: By sheet merges the two scrolls into one row order (`mergeSyncRows`:
 *   `a`'s order, `b`'s extra sheets inserted after their neighbour in `b`), so it does not change
 *   when the leader does; each tab gets a ghost row (`page-layout.ts`, `ghostRowId`) for each row
 *   it lacks, sized as the partner's page, with its reason (`placeholderReason`,
 *   `placeholderLabel`).
 * - **Leader and follower** (IS9): the pane with the last pointer-enter or focus leads; a camera
 *   change of the leader is mapped to the follower (`followCamera`) and applied through the
 *   follower's own page view, so it is kept over its pages as any camera is. Only the leader's
 *   reports are read, and the follower's report of the camera just given to it is dropped while
 *   it is applied (`createViewSyncController`), so there is no feedback loop.
 * - **The mapping** (`followCamera`): the leader's current row (a page or a ghost) and the paper
 *   point at its pane centre (`screenToStack` → `stackToPageMm`), mapped to the paired row: two
 *   revisions of one sheet through `revisionTransformBetween` (the caller's `transform`), else the
 *   same page mm (the lower-left corners, as Overlay › Revision's "not aligned"); the same **real
 *   scale** when both pages have one (paper mm per px × the sheet's ratio), else the paper zoom
 *   through the transform's scale. Page mm do not turn with a view, so each tab's Rotate view is
 *   kept (IS14). Paged followers turn to the paired page, or window on its ghost (IS14).
 * - **The pointer's echo** (`followPoint`): the point under the mouse in one tile, mapped from the
 *   page under it to the paired row by the same pairing and transform, to the partner, whichever
 *   leads. The runtime carries it (`ViewSyncRuntime.pointer`) outside React and apart from
 *   `subscribe`: it moves no camera and renders nothing.
 */
import { issueOrder, revisionIndexAsOf } from '../../persistence/project-register'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import type { PdfLiveCameras } from './camera-store'
import type { PdfCamera } from './contracts'
import {
  clampPdfZoom,
  currentPageId,
  ghostOf,
  ghostRowId,
  isGhostRowId,
  isPagedMode,
  type PageFrameOf,
  type PageGhostPlace,
  type PageSlot,
  type PageStack,
  type StackPage,
  pageToStack,
  shownStack,
  stackToPageMm,
  type ViewportSize,
} from '../view/page-layout'

// ── The link ─────────────────────────────────────────────────────────────────────────────────

export type ViewSyncMode = 'sheet' | 'page'

export const VIEW_SYNC_MODES: readonly ViewSyncMode[] = ['sheet', 'page']

export const VIEW_SYNC_MODE_LABELS: Readonly<Record<ViewSyncMode, string>> = {
  sheet: 'By sheet',
  page: 'By page',
}

/** The status bar chip's text (IS8, Q13). */
export const viewSyncChipText = (mode: ViewSyncMode): string =>
  mode === 'sheet' ? 'Synced by sheet' : 'Synced by page'

/** A sync link (IS8): the pages tabs on either side of a divider and the mode. */
export interface ViewSyncLink {
  /** The presentation in the tile before the divider (left or top), and that tile. */
  a: string
  tileA: string
  /** The presentation in the tile after it, and that tile. */
  b: string
  tileB: string
  mode: ViewSyncMode
}

/** What `viewSyncLinkHolds` reads of the workspace: the tiles and what they show. */
export interface ViewSyncTiles {
  tiles: readonly { id: string; displayedPresentationId: string }[]
  /** A tile maximized (the others hidden), or null. */
  maximizedTileId?: string | null
}

/**
 * Whether `link` still holds: both tiles show their tab and neither is hidden by a maximized tile
 * (IS8: closing, hiding or moving either tab out of its tile ends the link).
 */
export function viewSyncLinkHolds(link: ViewSyncLink, workspace: ViewSyncTiles): boolean {
  const shows = (tileId: string, presentationId: string) =>
    workspace.tiles.some(
      (tile) => tile.id === tileId && tile.displayedPresentationId === presentationId,
    )
  if (workspace.maximizedTileId) return false
  return shows(link.tileA, link.a) && shows(link.tileB, link.b)
}

/** The mode a click on the chain button links with (IS8): By sheet where it can, else By page. */
export const defaultViewSyncMode = (bySheet: boolean): ViewSyncMode => (bySheet ? 'sheet' : 'page')

const LINK_KEY = 'auxx-pdf-view-sync'

/** The link kept for this browser tab's session (IS7, Q9), or null. */
export function readViewSyncLink(
  storage: Pick<Storage, 'getItem'> | undefined = globalThis.sessionStorage,
): ViewSyncLink | null {
  try {
    const value = JSON.parse(storage?.getItem(LINK_KEY) ?? 'null') as Partial<ViewSyncLink> | null
    if (
      !value ||
      typeof value.a !== 'string' ||
      typeof value.b !== 'string' ||
      typeof value.tileA !== 'string' ||
      typeof value.tileB !== 'string' ||
      !VIEW_SYNC_MODES.includes(value.mode as ViewSyncMode)
    )
      return null
    return value as ViewSyncLink
  } catch {
    return null
  }
}

/** Keeps `link` (null: forgets it) for this browser tab's session. */
export function keepViewSyncLink(
  link: ViewSyncLink | null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.sessionStorage,
): void {
  try {
    if (link) storage?.setItem(LINK_KEY, JSON.stringify(link))
    else storage?.removeItem(LINK_KEY)
  } catch {
    // Session storage refused (private mode, quota): the link lasts until a reload.
  }
}

// ── Pairing by sheet and placeholders ────────────────────────────────────────────────────────

/** What pairing reads of one linked tab. */
export interface ViewSyncSide {
  /** The tab's pages in order (what its page view lays out). */
  pages: readonly StackPage[]
  /**
   * By sheet: the page's row key, its register sheet id (a spec section's later pages
   * `<sheetId>#<k>`), the same for every revision of the sheet; null for a page of no sheet (it
   * pairs with nothing and gets no ghost on the other side).
   */
  keyOf(pageId: string): string | null
  /** A key's place in the register (its sheet's rank), for `mergeSyncRows`; absent: none. */
  rankOf?(key: string): number | undefined
}

/** One row of the merged order (IS12): the key and each side's page, null where it lacks one. */
export interface ViewSyncRow {
  key: string
  a: string | null
  b: string | null
}

/**
 * The two scrolls as one row order (IS12): `a`'s rows in its order, then each of `b`'s keys `a`
 * lacks inserted after its register neighbour (the row of the latest key before it in the register,
 * `rankOf`, after the extras already there that come before it), or without ranks after the row of
 * the key before it in `b`; before every row when there is none. A key repeated in a side keeps its
 * first page.
 */
export function mergeSyncRows(a: ViewSyncSide, b: ViewSyncSide): ViewSyncRow[] {
  const rows: ViewSyncRow[] = []
  const position = new Map<string, number>()
  for (const page of a.pages) {
    const key = a.keyOf(page.id)
    if (key === null || position.has(key)) continue
    position.set(key, rows.length)
    rows.push({ key, a: page.id, b: null })
  }
  let after = -1
  const seen = new Set<string>()
  for (const page of b.pages) {
    const key = b.keyOf(page.id)
    if (key === null || seen.has(key)) continue
    seen.add(key)
    const at = position.get(key)
    if (at !== undefined) {
      rows[at].b = page.id
      after = at
      continue
    }
    const rank = b.rankOf?.(key)
    let insertAt = after + 1
    if (rank !== undefined) {
      // The register neighbour: the row of the latest key before this one in the register.
      let neighbour = -1
      let best = Number.NEGATIVE_INFINITY
      rows.forEach((row, index) => {
        const other = b.rankOf?.(row.key)
        if (other !== undefined && other < rank && other >= best) {
          best = other
          neighbour = index
        }
      })
      insertAt = neighbour + 1
      while (
        insertAt < rows.length &&
        rows[insertAt].a === null &&
        (b.rankOf?.(rows[insertAt].key) ?? 0) < rank
      )
        insertAt += 1
    }
    rows.splice(insertAt, 0, { key, a: null, b: page.id })
    after = insertAt
    position.clear()
    rows.forEach((row, index) => position.set(row.key, index))
  }
  return rows
}

/** Why a tab lacks a sheet its partner shows (IS12). */
export type PlaceholderReason =
  /** The tab shows an issue's set (IS1) and the sheet came later. */
  | { kind: 'not-in-issue'; issueName: string; firstIssueName: string | null }
  /** The user hid the sheet and this tab does not show it. */
  | { kind: 'hidden' }
  /** The tab's filter leaves it out; `what` names the filter's disciplines or kind, if that is why. */
  | { kind: 'filtered'; what: string | null }
  /** Anything else (a page of another document). */
  | { kind: 'absent' }

/** The ghost's one line (IS12): "A-105 · not in 100CD (first issued IFC)". */
export function placeholderLabel(number: string, reason: PlaceholderReason): string {
  switch (reason.kind) {
    case 'not-in-issue':
      return `${number} · not in ${reason.issueName}${
        reason.firstIssueName ? ` (first issued ${reason.firstIssueName})` : ''
      }`
    case 'hidden':
      return `${number} · hidden here`
    case 'filtered':
      return `${number} · filtered out${reason.what ? ` (${reason.what})` : ''}`
    case 'absent':
      return `${number} · not in this tab`
  }
}

/** A hidden or filtered ghost offers Show in this tab (IS12). */
export const placeholderShowable = (reason: PlaceholderReason): boolean =>
  reason.kind === 'hidden' || reason.kind === 'filtered'

/** What `placeholderReason` reads of a sheet. */
export interface PlaceholderSheet {
  id: string
  discipline?: string
  kind?: 'spec'
  revisions: readonly { issueId: string; revision?: string }[]
}

/** What `placeholderReason` reads of the tab lacking the sheet. */
export interface PlaceholderTab {
  /** The tab's issue as issued (IS1), or null for the current set. */
  asOfIssueId?: string | null
  /** The project's issues in issue order (the list's order, `issueOrder`; IS2). */
  issues: readonly { id: string; name: string; date: string }[]
  /** Sheets the user hid that this tab does not show now. */
  hidden: ReadonlySet<string>
  /** The tab's filter (`ProjectSheetsFilter`'s fields). */
  filter: {
    disciplines?: readonly string[]
    kinds?: readonly string[]
    sheetIds?: readonly string[]
    issueIds?: readonly string[]
    revisions?: readonly string[]
  }
  /** A discipline's name ("Structural"). */
  disciplineLabel(discipline: string): string
}

/**
 * Why `tab` lacks `sheet` (IS12): a later issue, hidden, the filter, else absent. "Later" is the
 * project's issue order (`issueOrder`, the issue list, IO1 and IO16), as the set as issued reads
 * it (`revisionIndexAsOf`): a sheet with no revision at or before the tab's issue came later.
 */
export function placeholderReason(sheet: PlaceholderSheet, tab: PlaceholderTab): PlaceholderReason {
  if (tab.asOfIssueId) {
    const order = issueOrder({ issues: tab.issues })
    if (order.has(tab.asOfIssueId) && revisionIndexAsOf(sheet, order, tab.asOfIssueId) < 0) {
      const firstIssueId = sheet.revisions[0]?.issueId
      const name = (id: string | undefined) => tab.issues.find((issue) => issue.id === id)?.name
      return {
        kind: 'not-in-issue',
        issueName: name(tab.asOfIssueId) ?? 'this issue',
        firstIssueName: name(firstIssueId) ?? null,
      }
    }
  }
  if (tab.hidden.has(sheet.id)) return { kind: 'hidden' }
  const { filter } = tab
  if (filter.disciplines?.length && !filter.disciplines.includes(sheet.discipline ?? ''))
    return { kind: 'filtered', what: filter.disciplines.map(tab.disciplineLabel).join(', ') }
  const kind = sheet.kind === 'spec' ? 'spec' : 'drawing'
  if (filter.kinds?.length && !filter.kinds.includes(kind))
    return {
      kind: 'filtered',
      what: filter.kinds.length === 1 && filter.kinds[0] === 'spec' ? 'Specs' : 'Drawings',
    }
  const current = sheet.revisions.at(-1)
  if (
    (filter.sheetIds && !filter.sheetIds.includes(sheet.id)) ||
    (filter.issueIds?.length && !filter.issueIds.includes(current?.issueId ?? '')) ||
    (filter.revisions?.length && !filter.revisions.includes(current?.revision ?? ''))
  )
    return { kind: 'filtered', what: null }
  return { kind: 'absent' }
}

/** A ghost row of a synced tab with its line (IS12). */
export interface ViewSyncGhost extends PageGhostPlace {
  /** The row's key (the register sheet id). */
  key: string
  label: string
  reason: PlaceholderReason
  /** The partner's page the ghost stands for (Show in this tab reveals it). */
  partnerPageId: string
}

/**
 * The ghosts `side` gets for the rows it lacks (IS12): each after the side's last page before it
 * in the merged order, sized as the partner's page, its line from `describe`.
 */
export function sideGhosts(
  rows: readonly ViewSyncRow[],
  side: 'a' | 'b',
  partnerPages: readonly StackPage[],
  describe: (key: string, partnerPageId: string) => { label: string; reason: PlaceholderReason },
): ViewSyncGhost[] {
  const other = side === 'a' ? 'b' : 'a'
  const pages = new Map(partnerPages.map((page) => [page.id, page]))
  const ghosts: ViewSyncGhost[] = []
  let after: string | null = null
  for (const row of rows) {
    const own = row[side]
    if (own !== null) {
      after = own
      continue
    }
    const partnerPageId = row[other]
    const partner = partnerPageId !== null ? pages.get(partnerPageId) : undefined
    if (!partner || partnerPageId === null) continue
    ghosts.push({
      id: ghostRowId(row.key),
      afterPageId: after,
      widthMm: partner.widthMm,
      heightMm: partner.heightMm,
      rotation: partner.rotation,
      key: row.key,
      partnerPageId,
      ...describe(row.key, partnerPageId),
    })
  }
  return ghosts
}

/** The partner's row (a page id or a ghost id) of each side's rows, By sheet. */
export interface ViewSyncPairing {
  rowFor(from: 'a' | 'b', rowId: string): string | null
}

/** The pairing of the merged rows (IS10): a page or a ghost of one side ↔ the other's. */
export function sheetPairing(rows: readonly ViewSyncRow[]): ViewSyncPairing {
  const tables = { a: new Map<string, string>(), b: new Map<string, string>() }
  for (const row of rows) {
    const a = row.a ?? ghostRowId(row.key)
    const b = row.b ?? ghostRowId(row.key)
    tables.a.set(a, b)
    tables.b.set(b, a)
  }
  return { rowFor: (from, rowId) => tables[from].get(rowId) ?? null }
}

// ── Following ────────────────────────────────────────────────────────────────────────────────

/** What the mapping reads of a linked pane (its page view's, `ViewSyncPaneHandle`). */
export interface ViewSyncPaneGeometry {
  /** The whole layout, ghosts included. */
  layout: PageStack
  size: ViewportSize
  camera: PdfCamera
  /** The page the view reports current. */
  pageId: string | null
  /** A paged follower's window on a ghost row (IS14), or null. */
  ghostWindow: string | null
}

/** What `followCamera` and `followPoint` ask the caller. */
export interface ViewSyncMapping {
  /** By sheet: the follower's row for the leader's (`ViewSyncPairing.rowFor`). */
  rowFor?(leaderRowId: string): string | null
  /**
   * Leader page mm → follower page mm of two revisions of one sheet (`revisionTransformBetween`,
   * inverted for newer → older); null or absent: the same page mm (the lower-left corners).
   */
  transform?(leaderPageId: string, followerPageId: string): PdfSimilarityTransform | null
  /** Real mm per paper mm at a page point of the leader (`scaleAt`'s ratio), or null. */
  leaderScale?(pageId: string, pointMm: { x: number; y: number }): number | null
  /** The same for the follower. */
  followerScale?(pageId: string, pointMm: { x: number; y: number }): number | null
}

/** The follower's change: its camera, and in a paged mode the page or ghost to show. */
export interface ViewSyncFollow {
  camera: PdfCamera
  /** A paged follower turns to this page (absent: no turn). */
  pageId?: string
  /** A paged follower's window on a ghost row, or null to show its pages. */
  ghostWindow: string | null
}

/** The row a pane shows at its centre now: a page or, By sheet, a ghost (IS12). */
export function syncRowOf(pane: ViewSyncPaneGeometry, ghosts: boolean): string | null {
  const windowId = pane.ghostWindow ?? pane.pageId
  const stack = shownStack(pane.layout, windowId)
  return currentPageId(stack, pane.camera, pane.size, windowId, { ghosts })
}

const rowFrame = (layout: PageStack, rowId: string): PageFrameOf | undefined =>
  isGhostRowId(rowId) ? ghostOf(layout, rowId) : layout.byId.get(rowId)

/**
 * The row paired with `rowId`: By sheet `rowFor`, By page the slot of the same index. Past the
 * partner's last page By page: its last page when `clampPage` (a camera stays on a page), else
 * none.
 */
function pairedRow(
  mode: ViewSyncMode,
  from: PageStack,
  to: PageStack,
  mapping: ViewSyncMapping,
  rowId: string,
  clampPage: boolean,
): string | null {
  if (mode === 'sheet') return mapping.rowFor?.(rowId) ?? null
  const index = from.slots.findIndex((slot) => slot.pageId === rowId)
  if (index < 0) return null
  return to.slots[clampPage ? Math.min(index, to.slots.length - 1) : index]?.pageId ?? null
}

/**
 * A page point of row `from` on its paired row `to`: through the transform for two real pages
 * paired By sheet, else the same page mm. `pages` says they are two such pages.
 */
function mapPairedPoint(
  mode: ViewSyncMode,
  from: string,
  to: string,
  mapping: ViewSyncMapping,
  pointMm: { x: number; y: number },
) {
  const pages = mode === 'sheet' && !isGhostRowId(from) && !isGhostRowId(to)
  const transform = pages ? (mapping.transform?.(from, to) ?? null) : null
  const mapped = transform ? applySimilarity(transform, pointMm) : pointMm
  return { pages, transform, mapped }
}

/**
 * The follower's camera for the leader's (IS10, IS13, IS14): the paired row, the leader's centre
 * point mapped to it at the matching zoom; null when nothing pairs.
 */
export function followCamera(
  mode: ViewSyncMode,
  leader: ViewSyncPaneGeometry,
  follower: ViewSyncPaneGeometry,
  mapping: ViewSyncMapping = {},
): ViewSyncFollow | null {
  const from = syncRowOf(leader, mode === 'sheet')
  if (from === null) return null
  const fromFrame = rowFrame(leader.layout, from)
  if (!fromFrame) return null
  const to = pairedRow(mode, leader.layout, follower.layout, mapping, from, true)
  if (to === null) return null
  const toFrame = rowFrame(follower.layout, to)
  if (!toFrame) return null
  const pointMm = stackToPageMm(fromFrame, leader.camera.pan)
  const { pages, transform, mapped } = mapPairedPoint(mode, from, to, mapping, pointMm)
  let zoom = leader.camera.zoom
  if (pages) {
    const leaderRatio = mapping.leaderScale?.(from, pointMm) ?? null
    const followerRatio = mapping.followerScale?.(to, mapped) ?? null
    zoom =
      leaderRatio && followerRatio
        ? (leader.camera.zoom * followerRatio) / leaderRatio
        : leader.camera.zoom / (transform?.scale ?? 1)
  }
  const camera = { zoom: clampPdfZoom(zoom), pan: pageToStack(toFrame, mapped) }
  if (!isPagedMode(follower.layout.arrangement.mode)) return { camera, ghostWindow: null }
  if (isGhostRowId(to)) return { camera, ghostWindow: to }
  const turn = follower.ghostWindow !== null || follower.pageId !== to
  return { camera, ghostWindow: null, ...(turn ? { pageId: to } : {}) }
}

/** A point on a page: the page's id and its page mm. */
export interface ViewSyncPoint {
  pageId: string
  /** Lower-left origin of the unrotated page, Y up (`pageToStack`); a view's rotation does not turn it. */
  pointMm: { x: number; y: number }
}

/** Whether a page point lies on the page (`pageSize`, unrotated as page mm are), edges included. */
const onPage = ({ pageSize }: PageSlot, { x, y }: { x: number; y: number }) =>
  x >= 0 && x <= pageSize.widthMm && y >= 0 && y <= pageSize.heightMm

/**
 * The partner's place for a point of the page under the pointer (XH3): that page, not the pane's
 * current row, paired and mapped as `followCamera` does. Null when the point is off its page or the
 * page is not a real one of `from`, when nothing pairs (By page: past the partner's last page, no
 * clamp, so no echo lands on an unrelated page), when the paired row is a ghost, and when the
 * mapped point lands off the partner's page.
 */
export function followPoint(
  mode: ViewSyncMode,
  from: Pick<ViewSyncPaneGeometry, 'layout'>,
  to: Pick<ViewSyncPaneGeometry, 'layout'>,
  mapping: ViewSyncMapping,
  pointMm: { x: number; y: number },
  pageId: string,
): ViewSyncPoint | null {
  const fromSlot = from.layout.byId.get(pageId)
  if (!fromSlot || !onPage(fromSlot, pointMm)) return null
  const paired = pairedRow(mode, from.layout, to.layout, mapping, pageId, false)
  if (paired === null) return null
  const toSlot = to.layout.byId.get(paired)
  if (!toSlot) return null
  const { mapped } = mapPairedPoint(mode, pageId, paired, mapping, pointMm)
  return onPage(toSlot, mapped) ? { pageId: paired, pointMm: mapped } : null
}

// ── The controller ───────────────────────────────────────────────────────────────────────────

/** A linked pane as its page view registers it. */
export interface ViewSyncPaneHandle extends Omit<ViewSyncPaneGeometry, 'camera'> {
  /** Applies a follow through the view (kept over its pages as any camera change is). */
  apply(follow: ViewSyncFollow): void
}

export interface ViewSyncControllerDeps {
  cameras: PdfLiveCameras
  pane(presentationId: string): ViewSyncPaneHandle | undefined
  /** The camera a pane shows now when it has no live one (the workspace's). */
  savedCamera?(presentationId: string): PdfCamera | undefined
}

/** What the controller follows with: the link and its mapping from either side. */
export interface ViewSyncTarget {
  link: ViewSyncLink
  /** The mapping from `from`'s side to the other's. */
  mapping(from: 'a' | 'b'): ViewSyncMapping
}

export interface ViewSyncController {
  /** Follows `target` (null: stops). The leader is kept when it is still one of the two. */
  setTarget(target: ViewSyncTarget | null): void
  /** The pane under the pointer or with focus (IS9). */
  lead(presentationId: string): void
  leader(): string | null
  /** Maps the leader's camera to the follower now (a new link, a new pairing). */
  syncNow(): void
  dispose(): void
}

/**
 * The sync controller (IS9): listens to both panes' live cameras, maps the leader's changes to the
 * follower and ignores the follower's own reports; applying is synchronous, so the follower's
 * report of what it was just given arrives while `applying` names it and is dropped.
 */
export function createViewSyncController(deps: ViewSyncControllerDeps): ViewSyncController {
  let target: ViewSyncTarget | null = null
  let leader: string | null = null
  let applying: string | null = null
  let unsubscribe: (() => void)[] = []
  const cameraOf = (id: string) => deps.cameras.get(id) ?? deps.savedCamera?.(id)
  const sync = (from: string) => {
    if (!target || applying !== null) return
    const { link } = target
    const side = from === link.a ? 'a' : from === link.b ? 'b' : null
    if (!side) return
    const to = side === 'a' ? link.b : link.a
    const leaderPane = deps.pane(from)
    const followerPane = deps.pane(to)
    const leaderCamera = cameraOf(from)
    const followerCamera = cameraOf(to)
    if (!leaderPane || !followerPane || !leaderCamera || !followerCamera) return
    const follow = followCamera(
      link.mode,
      { ...leaderPane, camera: leaderCamera },
      { ...followerPane, camera: followerCamera },
      target.mapping(side),
    )
    if (!follow) return
    applying = to
    try {
      followerPane.apply(follow)
    } finally {
      applying = null
    }
  }
  const listen = () => {
    for (const stop of unsubscribe) stop()
    unsubscribe = []
    if (!target) return
    for (const id of [target.link.a, target.link.b])
      unsubscribe.push(
        deps.cameras.subscribe(id, () => {
          // A follower's own reports, and the report of the camera just applied, are ignored.
          if (id !== leader || applying === id) return
          sync(id)
        }),
      )
  }
  return {
    setTarget(next) {
      const before = target?.link
      target = next
      if (!next) leader = null
      else if (leader !== next.link.a && leader !== next.link.b) leader = next.link.a
      if (!before || !next || before.a !== next.link.a || before.b !== next.link.b) listen()
    },
    lead(presentationId) {
      if (target && (presentationId === target.link.a || presentationId === target.link.b))
        leader = presentationId
    },
    leader: () => leader,
    syncNow() {
      if (leader) sync(leader)
    },
    dispose() {
      target = null
      leader = null
      listen()
    },
  }
}

// ── The runtime shared by the page views and the wiring ──────────────────────────────────────

/**
 * Where page views register their geometry and report the pointer, and where the wiring puts each
 * tab's ghosts and a paged follower's ghost window: one per app (`pdfViewSync`), by presentation.
 */
export interface ViewSyncRuntime {
  setPane(presentationId: string, pane: ViewSyncPaneHandle | null): void
  pane(presentationId: string): ViewSyncPaneHandle | undefined
  /** The pointer entered a pane or it took focus (IS9). */
  lead(presentationId: string): void
  onLead(listener: (presentationId: string) => void): () => void
  ghosts(presentationId: string): readonly ViewSyncGhost[]
  setGhosts(presentationId: string, ghosts: readonly ViewSyncGhost[]): void
  ghostWindow(presentationId: string): string | null
  setGhostWindow(presentationId: string, ghostId: string | null): void
  /** Show in this tab on a ghost (IS12): handled by the wiring. */
  show(presentationId: string, ghost: ViewSyncGhost): void
  onShow(handler: ((presentationId: string, ghost: ViewSyncGhost) => void) | null): void
  /** Hears a change of `presentationId`'s ghosts or ghost window. */
  subscribe(presentationId: string, listener: () => void): () => void
  /** The link the pointer's echo maps through (null: none); any change clears the echoes. */
  setEchoTarget(target: ViewSyncTarget | null): void
  /** Whether that link joins the tab: a tab outside it need not read the pointer's page point. */
  linked(presentationId: string): boolean
  /**
   * The pointer in `presentationId`'s pane, on a page (`at`) or off every page (null): its partner
   * gets the mapped point (`followPoint`). Nothing happens without a link joining the tab.
   */
  pointer(presentationId: string, at: ViewSyncPoint | null): void
  /** The point the partner's pointer marks on `presentationId`, or null. */
  echo(presentationId: string): ViewSyncPoint | null
  /** Hears each change of `presentationId`'s echo, outside React and apart from `subscribe`. */
  onEcho(presentationId: string, listener: (at: ViewSyncPoint | null) => void): () => void
}

const NO_SYNC_GHOSTS: readonly ViewSyncGhost[] = Object.freeze([])

export function createViewSyncRuntime(): ViewSyncRuntime {
  const panes = new Map<string, ViewSyncPaneHandle>()
  const ghosts = new Map<string, readonly ViewSyncGhost[]>()
  const windows = new Map<string, string>()
  const listeners = new Map<string, Set<() => void>>()
  const leadListeners = new Set<(presentationId: string) => void>()
  const echoes = new Map<string, ViewSyncPoint>()
  const echoListeners = new Map<string, Set<(at: ViewSyncPoint | null) => void>>()
  let echoTarget: ViewSyncTarget | null = null
  let showHandler: ((presentationId: string, ghost: ViewSyncGhost) => void) | null = null
  const notify = (id: string) => {
    for (const listener of [...(listeners.get(id) ?? [])]) listener()
  }
  const setEcho = (id: string, at: ViewSyncPoint | null) => {
    if (!at && !echoes.has(id)) return
    if (at) echoes.set(id, at)
    else echoes.delete(id)
    for (const listener of [...(echoListeners.get(id) ?? [])]) listener(at)
  }
  return {
    setPane(id, pane) {
      if (pane) panes.set(id, pane)
      else panes.delete(id)
    },
    pane: (id) => panes.get(id),
    lead(id) {
      for (const listener of [...leadListeners]) listener(id)
    },
    onLead(listener) {
      leadListeners.add(listener)
      return () => leadListeners.delete(listener)
    },
    ghosts: (id) => ghosts.get(id) ?? NO_SYNC_GHOSTS,
    setGhosts(id, next) {
      const before = ghosts.get(id) ?? NO_SYNC_GHOSTS
      if (before.length === 0 && next.length === 0) return
      if (next.length === 0) ghosts.delete(id)
      else ghosts.set(id, next)
      if (windows.has(id) && !next.some((ghost) => ghost.id === windows.get(id))) windows.delete(id)
      notify(id)
    },
    ghostWindow: (id) => windows.get(id) ?? null,
    setGhostWindow(id, ghostId) {
      if ((windows.get(id) ?? null) === ghostId) return
      if (ghostId === null) windows.delete(id)
      else windows.set(id, ghostId)
      notify(id)
    },
    show(id, ghost) {
      showHandler?.(id, ghost)
    },
    onShow(handler) {
      showHandler = handler
    },
    subscribe(id, listener) {
      let set = listeners.get(id)
      if (!set) {
        set = new Set()
        listeners.set(id, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
      }
    },
    setEchoTarget(target) {
      const was = echoTarget?.link
      const now = target?.link
      echoTarget = target
      // A new plan of one link keeps its echoes: an edit under a still mouse leaves the place true.
      if (was && now && was.a === now.a && was.b === now.b && was.mode === now.mode) return
      for (const id of [...echoes.keys()]) setEcho(id, null)
    },
    linked: (id) => echoTarget?.link.a === id || echoTarget?.link.b === id,
    pointer(id, at) {
      if (!echoTarget) return
      const { link } = echoTarget
      const side = id === link.a ? 'a' : id === link.b ? 'b' : null
      if (!side) return
      const partner = side === 'a' ? link.b : link.a
      const from = panes.get(id)
      const to = panes.get(partner)
      // A pointer here ends any echo here: a leave of the other tile may never have arrived.
      if (at) setEcho(id, null)
      setEcho(
        partner,
        at && from && to
          ? followPoint(link.mode, from, to, echoTarget.mapping(side), at.pointMm, at.pageId)
          : null,
      )
    },
    echo: (id) => echoes.get(id) ?? null,
    onEcho(id, listener) {
      let set = echoListeners.get(id)
      if (!set) {
        set = new Set()
        echoListeners.set(id, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0 && echoListeners.get(id) === set) echoListeners.delete(id)
      }
    },
  }
}

/** The PDF app's sync runtime. */
export const pdfViewSync = createViewSyncRuntime()
