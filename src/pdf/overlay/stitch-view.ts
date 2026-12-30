/**
 * Stitch view on a page, pure so it is tested without a canvas. `stitchViewOf` turns a page's group
 * (`StitchPage`, grid mm) into what the viewer needs, all in the active view's page mm: the active
 * sheet's cell, each neighbour with the transform that draws it there (`viewToView`, so
 * `overlayStackAffine` places its tiles), the seams, and the outline's box that `windowStack` takes
 * as `bounds`.
 *
 * - `stitchCoverTriangles`: the active page outside its cell, for the pasteboard-coloured cover.
 * - `stitchHitAt`: which part of the plan a point is on. The pointer rules read only this; a click
 *   on a neighbour makes it active, and the neighbour under the pane's centre becomes active on its
 *   own (`stitchFollowAt`) unless it is turned by more than a right angle can take up.
 * - `stitchOffReason`: why the button is off, and `STITCH_OVERLAY_REASON` the Overlay menu's mirror.
 * - `stitchReadingState`: what the button shows while Stitch is on and waits, with no hover needed.
 * - `stitchPagesNear`: the sheets a run should reach first for the page on screen.
 * - `stitchUnreadPages`: match lines come from the regions pass, which runs only when asked, so the
 *   pages a group would need are read when Stitch is turned on; `stitchReadFailure` says why they
 *   were not, and `stitchReadSheets` which of the sheets to name.
 * - `stitchAsidesOf`: what to take out of a member's cell, from its page's text and tables.
 * - `stitchSeamFrame`: the plan as takeoff is cut by it (`takeoff/seam-cut.ts`).
 * - `stitchMarkupsOf`, `stitchPageMarkups`, `stitchDrawnMarkups`: which markups each member draws.
 *   Not clipped to the cell (a markup past the seam stays visible), each drawn once however many
 *   views its page holds, and a link mark only inside its cell.
 *
 * Nothing here is saved. The layer is `stitch-layer.tsx`; the state is `PdfPresentation.stitch`.
 */
import { subtractRegions } from '../../geometry/regions'
import type { Region } from '../../geometry/topology'
import { type Point2, pointInPolygon, signedArea } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { GENERAL_ASPECT } from '../drawing-index/aspects'
import {
  type IndexReading,
  indexReadingText,
  isIndexReadingText,
} from '../drawing-index/index-readiness'
import { isCurrentView, type LevelNavigation } from '../drawing-index/level-navigation'
import {
  planKindMatch,
  planKindOf,
  STITCH,
  type StitchLeftOut,
  type StitchLeftOutReason,
  type StitchMember,
  type StitchPage,
} from '../drawing-index/stitch-groups'
import { boxOfPoints } from '../drawing/frame'
import { pageTextAsides } from '../drawing/plan-extent'
import type { TextPhrase } from '../drawing/text-phrases'
import { type FitTransform, gridToView, viewToGrid, viewToView } from '../drawing-index/view-fits'
import { markupBounds } from '../markups/geometry/hits'
import { ringTriangles } from '../markups/render/ring-triangles'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { ZONES_LAYER_ID } from '../model/zone'
import { applySheetTransform } from '../project/sheet-links'
import { colorByZones } from '../takeoff/category-panel'
import { type SeamCell, type SeamFrame, seamCellsInOrder } from '../takeoff/seam-cut'
import type { HideIsolateView } from '../view/hide-isolate'

export const STITCH_REASONS = Object.freeze({
  singlePage: 'Single page only',
  noGroup: 'No sheets continue this plan',
  overlayOn: 'Turn off Overlay first',
  reading: indexReadingText(null),
  /** The button's tooltip with match lines still to read. */
  readFirst: 'Reads the match lines of this plan’s sheets, then joins them',
})

/** The Overlay menu's reason while Stitch is on: one at a time (STV7). */
export const STITCH_OVERLAY_REASON = 'Turn off Stitch first'

/** A neighbour this close to a right angle, degrees, is taken up by the view rotation. */
export const STITCH_SQUARE_DEG = 1

/** How many left-out sheets the button's tooltip names. */
const NAMED_LEFT_OUT = 4

/** Left out for a reason a user has nothing to do about, so the tooltip does not name them. */
const QUIET_LEFT_OUT: ReadonlySet<StitchLeftOutReason> = new Set([
  'superseded',
  'enlarged',
  'overall',
])

/** A neighbour drawn on the active page. */
export interface StitchNeighbour {
  member: StitchMember
  /** Page mm of the neighbour to page mm of the active view. */
  transform: FitTransform
  /** Paper mm of the active view per paper mm of the neighbour. */
  scale: number
  /** The cell in the neighbour's own page mm (its tiles' frame, the mesh). */
  pageMm: readonly Point2[]
  holesPageMm: readonly (readonly Point2[])[]
  /** The cell in the active view's page mm (bounds, hits). */
  polygon: readonly Point2[]
  /**
   * The turn from the active view is a right angle or none, which the view rotation can take up.
   * A neighbour that is not becomes active only by a click, and the plan turns (STV7).
   */
  square: boolean
}

/** The stitched plan as the active page sees it; every point in its page mm. */
export interface StitchView {
  groupId: string
  member: StitchMember
  /** The active sheet's cell. */
  polygon: readonly Point2[]
  holes: readonly (readonly Point2[])[]
  neighbours: readonly StitchNeighbour[]
  /** The seams, each a straight or jogged line, drawn faint. */
  seams: readonly (readonly Point2[])[]
  /** The stitched outline's box, what `windowStack` takes as `bounds`. */
  boxMm: PdfBox
}

/** How far `deg` is from the nearest right angle. */
export const offSquareDeg = (deg: number) => Math.abs(((((deg + 45) % 90) + 90) % 90) - 45)

/** The stitched plan of `page` as its member sees it; null without a group or a cell to stand on. */
export function stitchViewOf(page: StitchPage): StitchView | null {
  const { group, member } = page
  if (!group || !member) return null
  const active = page.cells.find((cell) => cell.member.key === member.key)
  const toPage = gridToView(member.fit)
  if (!active || active.polygon.length < 3 || !toPage) return null
  const polygon = active.polygon.map(toPage)
  const neighbours: StitchNeighbour[] = []
  for (const cell of page.cells) {
    if (cell.member.key === member.key || cell.polygon.length < 3) continue
    const between = viewToView(cell.member.fit, member.fit)
    if (!between) continue
    neighbours.push({
      member: cell.member,
      transform: between.transform,
      scale: between.scale,
      pageMm: cell.pageMm,
      holesPageMm: cell.holesPageMm,
      polygon: cell.pageMm.map((point) => applySheetTransform(between.transform, point)),
      square: offSquareDeg(between.rotationDeg) <= STITCH_SQUARE_DEG,
    })
  }
  if (!neighbours.length) return null
  const boxMm = boxOfPoints([...polygon, ...neighbours.flatMap((each) => each.polygon)])
  if (!boxMm) return null
  return {
    groupId: group.id,
    member,
    polygon,
    holes: active.holes.map((hole) => hole.map(toPage)),
    neighbours,
    seams: group.joins.flatMap((join) =>
      join.seam && join.seam.length > 1 ? [join.seam.map(toPage)] : [],
    ),
    boxMm,
  }
}

/**
 * The stitched plan as takeoff is cut by it: every member's cell in grid mm, read from the view (so
 * from `stitch.groupId` and `memberKey`, not derived again). Null with a member that has no fit.
 */
export function stitchSeamFrame(view: StitchView): SeamFrame | null {
  const cellOf = (
    member: StitchMember,
    pageMm: readonly Point2[],
    holesPageMm: readonly (readonly Point2[])[],
  ): SeamCell | null => {
    const toGrid = viewToGrid(member.fit)
    const toPage = gridToView(member.fit)
    if (!toGrid || !toPage) return null
    return {
      key: member.key,
      documentId: member.documentId,
      pageId: member.pageId,
      sheetNumber: member.sheetNumber,
      polygon: pageMm.map(toGrid),
      holes: holesPageMm.map((hole) => hole.map(toGrid)),
      toGrid,
      toPage,
    }
  }
  const cells = [
    cellOf(view.member, view.polygon, view.holes),
    ...view.neighbours.map((each) => cellOf(each.member, each.pageMm, each.holesPageMm)),
  ]
  if (cells.some((cell) => !cell)) return null
  return {
    groupId: view.groupId,
    activeKey: view.member.key,
    cells: seamCellsInOrder(cells as SeamCell[]),
  }
}

/** A ring without its repeated closing point (earcut would drop it and shift the indices). */
function openRing(ring: readonly Point2[]): Point2[] {
  const first = ring[0]
  const last = ring[ring.length - 1]
  return ring.length > 1 && first.x === last.x && first.y === last.y ? ring.slice(0, -1) : [...ring]
}

/** Triangles of a shell with its holes, for one mesh; earcut wants them in opposite senses. */
export function polygonTriangles(
  shell: readonly Point2[],
  holes: readonly (readonly Point2[])[] = [],
): Point2[][] {
  const open = openRing(shell)
  const outer = signedArea(open) < 0 ? open.reverse() : open
  const inner = holes.map((hole) => {
    const ring = openRing(hole)
    return signedArea(ring) > 0 ? ring.reverse() : ring
  })
  return ringTriangles(outer, inner)
}

const regionOf = (
  shell: readonly Point2[],
  holes: readonly (readonly Point2[])[] = [],
): Region => ({
  shell: [...shell],
  holes: holes.map((hole) => [...hole]),
  areaMm2: Math.abs(signedArea([...shell])),
})

/**
 * What covers the active page outside its cell: the page, grown by `growMm` over its edge line,
 * less the cell. The page is not clipped, so the page path does not change.
 */
export function stitchCoverTriangles(
  page: { widthMm: number; heightMm: number },
  view: Pick<StitchView, 'polygon' | 'holes'>,
  growMm: number,
): Point2[][] {
  const sheet: Point2[] = [
    { x: -growMm, y: -growMm },
    { x: page.widthMm + growMm, y: -growMm },
    { x: page.widthMm + growMm, y: page.heightMm + growMm },
    { x: -growMm, y: page.heightMm + growMm },
  ]
  return subtractRegions([regionOf(sheet)], [regionOf(view.polygon, view.holes)]).flatMap((part) =>
    polygonTriangles(part.shell, part.holes),
  )
}

/** Where a point of the active page lies in the stitched plan. */
export type StitchHit =
  | { kind: 'active' }
  /** A press makes it active and is then given to that sheet (`stitch-layer.tsx`). */
  | { kind: 'neighbour'; neighbour: StitchNeighbour }
  /** A gap in the plan, the pasteboard. */
  | { kind: 'none' }

export function stitchHitAt(view: StitchView, point: Point2): StitchHit {
  const inside = (polygon: readonly Point2[], holes: readonly (readonly Point2[])[] = []) =>
    pointInPolygon(point, polygon) && !holes.some((hole) => pointInPolygon(point, hole))
  if (inside(view.polygon, view.holes)) return { kind: 'active' }
  const neighbour = view.neighbours.find((each) => inside(each.polygon))
  return neighbour ? { kind: 'neighbour', neighbour } : { kind: 'none' }
}

/**
 * The neighbour that becomes active with `point` (the pane's centre, active page mm) over it, or
 * null: over the active cell or a gap nothing changes, and a sheet at an angle the view rotation
 * cannot take up waits for a click.
 */
export function stitchFollowAt(view: StitchView, point: Point2): StitchNeighbour | null {
  const hit = stitchHitAt(view, point)
  return hit.kind === 'neighbour' && hit.neighbour.square ? hit.neighbour : null
}

/** A member's cell in its own page's mm. */
interface PageCell {
  key: string
  polygon: readonly Point2[]
  holes: readonly (readonly Point2[])[]
}

type MemberPage = Pick<StitchMember, 'documentId' | 'pageId'>

const samePage = (a: MemberPage, b: MemberPage) =>
  a.documentId === b.documentId && a.pageId === b.pageId

/** The cells of the plan's members on one page, the active sheet's first. */
function cellsOnPage(view: StitchView, page: MemberPage): PageCell[] {
  const { member, polygon, holes } = view
  return [
    ...(samePage(member, page) ? [{ key: member.key, polygon, holes }] : []),
    ...view.neighbours
      .filter((each) => samePage(each.member, page))
      .map((each) => ({
        key: each.member.key,
        polygon: each.pageMm,
        holes: each.holesPageMm,
      })),
  ]
}

const inCell = (cell: PageCell, point: Point2) =>
  pointInPolygon(point, cell.polygon) && !cell.holes.some((hole) => pointInPolygon(point, hole))

/**
 * The markups of `member`'s page that `member` draws (others' pages are left out). A page may hold
 * two members, so each markup goes to the one whose cell holds its middle, and one in no cell to the
 * page's first (the active sheet where it is one): drawn once, and through the right view's place.
 * A link mark in no cell is not drawn, since it marks something the cut took away.
 */
export function stitchMarkupsOf(
  view: StitchView,
  member: MemberPage & Pick<StitchMember, 'key'>,
  markups: readonly PdfMarkup[],
): PdfMarkup[] {
  const cells = cellsOnPage(view, member)
  return markups.filter((markup) => {
    if (markup.pageId !== member.pageId) return false
    const box = markupBounds(markup)
    const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    const cell = cells.find((each) => inCell(each, middle))
    return (cell ?? (markup.kind === 'link' ? null : cells[0]))?.key === member.key
  })
}

/**
 * `markups` as the active page draws them (and picks them): less what `stitchMarkupsOf` gives
 * another member or leaves out. The same array when nothing goes, so memos hold.
 */
export function stitchPageMarkups(
  view: StitchView,
  markups: readonly PdfMarkup[],
): readonly PdfMarkup[] {
  const { pageId } = view.member
  const kept = new Set(stitchMarkupsOf(view, view.member, markups))
  const shown = markups.filter((markup) => markup.pageId !== pageId || kept.has(markup))
  return shown.length === markups.length ? markups : shown
}

/** What a pane hides of markups, as it hides its own page's (`PdfPane`). */
export interface StitchMarkupRules {
  /** The tab's hidden set over the neighbour's document; null: none. */
  hidden: HideIsolateView | null
  /** View › Color by. */
  colorBy?: string
  /** The Zones layer is shown whatever its visibility. */
  showZones: boolean
}

/** A neighbour's markups as its page would draw them. */
export interface StitchDrawnMarkups {
  /** Drawn in full, dimmed ones not among them. */
  shown: readonly PdfMarkup[]
  dimmed: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
}

/**
 * What a neighbour draws of `document`: `stitchMarkupsOf`, under the rules a page follows for
 * layers, Hide/Isolate and the zones of Color by. Pictures, halos and hits are not asked for here:
 * nothing of a neighbour is picked.
 */
export function stitchDrawnMarkups(
  view: StitchView,
  neighbour: Pick<StitchNeighbour, 'member'>,
  document: Pick<PdfDocument, 'layers' | 'records'>,
  rules: StitchMarkupRules,
): StitchDrawnMarkups {
  const { layers } = document
  const { markups } = document.records
  const zonesOff =
    !rules.showZones && layers.some((layer) => layer.id === ZONES_LAYER_ID && !layer.visible)
  const zones = zonesOff ? colorByZones(markups, rules.colorBy) : null
  const hiddenLayerIds = new Set(
    layers
      .filter(
        (layer) => !layer.visible && !((rules.showZones || zones) && layer.id === ZONES_LAYER_ID),
      )
      .map((layer) => layer.id),
  )
  const shown: PdfMarkup[] = []
  const dimmed: PdfMarkup[] = []
  for (const markup of stitchMarkupsOf(view, neighbour.member, markups)) {
    if (rules.hidden?.hiddenIds.has(markup.id) || zones?.hiddenIds.has(markup.id)) continue
    const dims = rules.hidden?.dimmedIds.has(markup.id) || zones?.shownIds.has(markup.id)
    ;(dims ? dimmed : shown).push(markup)
  }
  return { shown, dimmed, hiddenLayerIds }
}

/**
 * The asides to take out of `member`'s cell: from its page's text and the index's tables, so no
 * drawing is read for them (`pageTextAsides`). Text joined to a heading can run on into the plan
 * with no lines to stop it: a large one is taken for the plan and left in.
 */
export function stitchAsidesOf(
  member: StitchMember,
  phrases: readonly TextPhrase[],
  tables: readonly PdfBox[],
): PdfBox[] {
  const plan = member.fit.boxMm
  const limit = STITCH.asideMaxPlanShare * (plan.maxX - plan.minX) * (plan.maxY - plan.minY)
  return pageTextAsides({ window: plan, phrases, tables })
    .map((aside) => aside.box)
    .filter((box) => (box.maxX - box.minX) * (box.maxY - box.minY) <= limit)
}

/**
 * The other pages of this plan's level, discipline and aspect whose match lines are not read yet,
 * the page itself with them: a group cannot be told until they are. Empty when no other view could
 * join, so a plan that stands alone says so at once.
 */
export function stitchUnreadPages(
  nav: LevelNavigation,
  documentId: string,
  pageId: string,
  levelId: string | null,
): { documentId: string; pageId: string }[] {
  const level = nav.list.levels.find((each) => each.id === levelId)
  if (!level) return []
  const views = level.views.filter((view) => isCurrentView(nav, view))
  const here = views.filter((view) => view.documentId === documentId && view.pageId === pageId)
  const aspectOf = (view: (typeof views)[number]) => view.aspect ?? GENERAL_ASPECT
  const plan = views.filter((view) =>
    here.some((each) => each.discipline === view.discipline && aspectOf(each) === aspectOf(view)),
  )
  if (plan.length < 2) return []
  const pages = new Map(plan.map((view) => [`${view.documentId}|${view.pageId}`, view]))
  return [...pages.values()]
    .filter((view) => {
      const index = nav.indexes.find((each) => each.documentId === view.documentId)
      return !index?.regionPages?.includes(view.pageId)
    })
    .map((view) => ({ documentId: view.documentId, pageId: view.pageId }))
}

/**
 * Of `pages`, those a group of the plan on `pageId` could hold, for a failed read to name: the read
 * asks for the level's other plans too (the overall plan, the reinforcing sheets of a framing
 * plan), and those are not what the user is missing. The page itself is always among them.
 */
export function stitchReadSheets(
  nav: LevelNavigation,
  pages: readonly { documentId: string; pageId: string }[],
  documentId: string,
  pageId: string,
  levelId: string | null,
): { documentId: string; pageId: string }[] {
  const level = nav.list.levels.find((each) => each.id === levelId)
  const views = level?.views ?? []
  const here = views.filter((view) => view.documentId === documentId && view.pageId === pageId)
  if (!level || !here.length) return [...pages]
  const scaleOf = (view: (typeof views)[number]) =>
    nav.fits.fit(view.documentId, view.view.entryId)?.scale ?? null
  const aspectOf = (view: (typeof views)[number]) => view.aspect ?? GENERAL_ASPECT
  const like = (a: (typeof views)[number], b: (typeof views)[number]) => {
    if (a.discipline !== b.discipline || aspectOf(a) !== aspectOf(b)) return false
    if (b.view.planType === 'enlarged' || b.view.coverage?.coverage === 'overall') return false
    const [x, y] = [scaleOf(a), scaleOf(b)]
    if (x && y && Math.abs(x / y - 1) > STITCH.scaleTolerance) return false
    const kinds = [a, b].map((view) => planKindOf(view.view.title, level.name))
    return planKindMatch(kinds[0], kinds[1]) !== 0
  }
  return pages.filter(
    (page) =>
      (page.documentId === documentId && page.pageId === pageId) ||
      views.some(
        (view) =>
          view.documentId === page.documentId &&
          view.pageId === page.pageId &&
          here.some((each) => like(each, view)),
      ),
  )
}

/**
 * How long pages read may still show as unread, ms: the index is read again at most once a second
 * (`RUN_REFRESH_MS`) and the navigation is built over it. Unread after this, they will not be read.
 */
export const STITCH_READ_SETTLE_MS = 4000

/** What `stitchReadFailure` reads of a run (`IndexJobStatus`). */
export interface StitchReadRun {
  state: string
  error: string | null
  finished: Readonly<Record<string, readonly { pass: string; message: string }[]>>
}

/**
 * Why the match lines of `pages` were not read once their runs ended, or null: a run that failed or
 * was cancelled, or a page whose regions pass failed. A failed pass only shows on the run, and the
 * page then stays unread, so without this Stitch would stay pressed with nothing shown.
 */
export function stitchReadFailure(
  pages: readonly { documentId: string; pageId: string }[],
  runOf: (documentId: string) => StitchReadRun | null,
): { pageIds: string[]; reason: string } | null {
  const failed: { pageId: string; reason: string }[] = []
  for (const { documentId, pageId } of pages) {
    const run = runOf(documentId)
    if (!run) continue
    const pass = run.finished[pageId]?.find((each) => each.pass === 'regions')
    if (pass) failed.push({ pageId, reason: pass.message })
    else if (run.state === 'cancelled') failed.push({ pageId, reason: 'The reading was canceled.' })
    else if (run.state === 'failed')
      failed.push({ pageId, reason: run.error ?? 'The reading failed.' })
  }
  if (!failed.length) return null
  return { pageIds: failed.map((each) => each.pageId), reason: failed[0].reason }
}

/** What a failed read of the match lines says (`stitchReadFailure`), naming up to two sheets. */
export function stitchReadFailedText(sheets: readonly string[], reason: string): string {
  const named = sheets.slice(0, 2).join(' and ')
  const more = sheets.length > 2 ? ` and ${sheets.length - 2} more` : ''
  const what = named ? `The match lines of ${named}${more}` : 'The match lines'
  return `${what} could not be read. ${reason}`
}

/** Why no sheet continues this plan, in the left-out views' own words. */
export function stitchNoGroupReason(leftOut: readonly StitchLeftOut[]): string {
  const named = leftOut.filter((each) => !QUIET_LEFT_OUT.has(each.reason))
  // A sheet a match line names is what the gap is: it comes first.
  const ordered = [...named.filter((each) => each.named), ...named.filter((each) => !each.named)]
  const texts = [...new Set(ordered.map((each) => each.text))]
  if (!texts.length) return STITCH_REASONS.noGroup
  const shown = texts.slice(0, NAMED_LEFT_OUT).join(', ')
  const more = texts.length - NAMED_LEFT_OUT
  return `${STITCH_REASONS.noGroup}: ${shown}${more > 0 ? ` and ${more} more` : ''}`
}

/** How many sheets either side of the page on screen a run takes first (`stitchPagesNear`). */
const NEAR_SHEETS = 2

/**
 * What a run should reach first for `pageId` on screen, in order: the page, the pages of its plan
 * as far as they are known, then the sheets beside it, as a plan's sheets stand together in a set
 * and the index cannot name them until it has read them.
 */
export function stitchPagesNear(
  pageIds: readonly string[],
  pageId: string,
  known: readonly string[] = [],
): string[] {
  const at = pageIds.indexOf(pageId)
  const beside = [...Array(NEAR_SHEETS).keys()].flatMap((step) =>
    at < 0 ? [] : [pageIds[at + step + 1], pageIds[at - step - 1]],
  )
  return [...new Set([pageId, ...known, ...beside.filter((id): id is string => id !== undefined)])]
}

/** What the button shows while Stitch waits: on its face, and in its tooltip. */
export interface StitchReadingState {
  label: string
  tooltip: string
}

/**
 * While Stitch is on and has something to wait for, or null: `asked` match lines being read
 * (`unread` of them left), else no plan yet with the index going (`waiting`: `stitchOffReason`'s
 * words for it).
 */
export function stitchReadingState(input: {
  on: boolean
  asked: number
  unread: number
  waiting: string | null
}): StitchReadingState | null {
  if (!input.on) return null
  if (input.unread > 0) {
    const of = `${input.asked - input.unread} of ${input.asked}`
    return { label: `Stitch ${of}`, tooltip: `Reading the match lines: ${of} sheets` }
  }
  return input.waiting && isIndexReadingText(input.waiting)
    ? { label: 'Stitch…', tooltip: input.waiting }
    : null
}

/** What decides whether Stitch can be turned on here. */
export interface StitchOffInput {
  /** The tab shows one page at a time, or Stitch is off and will take it there. */
  singlePage: boolean
  /** Overlay or a revision overlay is on. */
  overlayOn: boolean
  /** The page's group, or null while there is no navigation to read it from. */
  page: StitchPage | null
  /** The stitched plan the page would show. */
  view: StitchView | null
  /** The stored index is being read. */
  loading: boolean
  /** The index run going, whose pages may yet join this plan; null or absent: none. */
  indexRun?: IndexReading | null
  /** Pages that could still join this plan once their match lines are read (`stitchUnreadPages`). */
  unread: number
  /** Why the page has no level at all (`PdfLevels.group`), which says more than no group. */
  levelsOff?: string | null
}

/**
 * Why the button is off, or null when Stitch can be on: no group first, since turning Overlay off
 * would not help a page with nothing to stitch. `singlePage` holds while Stitch is off, as pressing
 * it goes to Single page: it only ends a Stitch that is on.
 */
export function stitchOffReason(input: StitchOffInput): string | null {
  if (!input.singlePage) return STITCH_REASONS.singlePage
  if (!input.view && !input.unread) {
    if ((input.loading || input.indexRun) && !input.page?.group)
      return indexReadingText(input.indexRun)
    if (input.levelsOff && !input.page?.group) return input.levelsOff
    return stitchNoGroupReason(input.page?.leftOut ?? [])
  }
  return input.overlayOn ? STITCH_REASONS.overlayOn : null
}

/** What a toast says when Stitch ends for `reason` (`stitchOffReason`), or null while it stands. */
export function stitchEndedText(reason: string | null): string | null {
  if (!reason || isIndexReadingText(reason)) return null
  if (reason === STITCH_REASONS.singlePage) return 'Stitch is off: it works on Single page only.'
  if (reason === STITCH_REASONS.overlayOn) return 'Stitch is off: Overlay is on.'
  return `Stitch is off. ${reason}.`
}
