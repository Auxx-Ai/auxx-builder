/**
 * Stitch groups: the views of one level, discipline and aspect that continue each other over match
 * lines, and the part of the plan each one owns. Pure and derived, as a level's navigation is:
 * nothing is stored.
 *
 * **The group** (`stitchGroups`): the views of a level in one discipline and aspect, not an earlier
 * revision, not enlarged, not an overall plan by its title, with a fit in force that is not poor. A
 * view is the member, not a sheet: two parts of a floor on one sheet are two members on one page.
 * Members are joined:
 *
 * - **sure:** each names the other's sheet on a match line across it;
 * - **named:** one of them does, or two views of one page have a labelled line naming no sheet
 *   ("1 of 2", "2 of 2" on Block 6);
 * - **touch:** no line is read, their boxes meet in grid space along an edge (`STITCH`), where
 *   `touch` is asked for. They do not by default (`STITCH.touchJoins`): see the plan's as-built.
 *
 * A group is a set of joined members, at least two. Whatever else was looked at is left out with
 * why (`StitchLeftOut`), so a gap explains itself: `StitchPage.leftOut` says "S-106 not fitted".
 *
 * Joined members are at one scale: an overall plan at 1/16" that draws the match line of the 1/8"
 * parts over it repeats them, it does not continue them (`other-scale`).
 *
 * **The cut** (`stitchCells`): each member's plan through its fit, grid mm: its box cut to its
 * gridlines as drawn (`StitchMember.planGrid`), which leaves out the schedules, notes and legends a
 * sheet-wide box holds; then
 *
 * 1. cut along the seam of each join, a straight or jogged line (the lines of one view naming one
 *    sheet, chained), run on past its ends, each member keeping the side holding more of its box.
 *    Both members are cut by the one seam, so they share an edge: the line of the better fit. A
 *    line that leaves both on one side separates nothing and is dropped;
 * 2. where two cells still overlap, cut down the middle of the overlap, square to the first
 *    member's box;
 * 3. the asides the caller found (`stitchAsidesOf`, `StitchCellOptions.asides`) taken out.
 *
 * Move, turn and uniform scale only (STV6): a cell is never warped, and a view that does not fit is
 * left out, not bent.
 *
 * **Stepping** (`stitchStepViews`): a level holds a group per kind of plan (framing and reinforcing
 * on TOWER1, both General), so a level or discipline change goes to the group that continues the
 * kind shown (`planKindOf`).
 */
import { intersectRegion, subtractRegions } from '../../geometry/regions'
import type { Region } from '../../geometry/topology'
import {
  boundsOf,
  type Box2,
  type Point2,
  pointInPolygon,
  pointRingDistance,
  signedArea,
} from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { isSupersededInRegister, type ProjectSheet } from '../../persistence/project-register'
import { foldSheetNumber } from '../drawing/title-block'
import { GENERAL_ASPECT } from './aspects'
import type { DocumentIndex, IndexedPageMatchLine } from './index-view'
import type { LevelList, LevelView, ListedLevel } from './level-list'
import { gridToView, type ViewFit, type ViewFitIndex, viewToGrid } from './view-fits'

/** Tuning of the groups and cells. */
export const STITCH = Object.freeze({
  /** A line belongs to a view when this share of it lies inside the view's box. */
  lineInBoxShare: 0.5,
  /** A named join stands when its line comes within this of the other member's box (real mm). */
  lineReachMm: 3000,
  /** Lines this close across (paper mm) and running along each other are one line drawn twice. */
  sameLinePaperMm: 2,
  /** Joined members' scales differ by at most this share. */
  scaleTolerance: 0.05,
  /** A plan runs this far past its gridlines as drawn (paper mm): their bubbles are in them. */
  extentGrowPaperMm: 5,
  /** Touch joins are off until the survey trusts them (see the plan's as-built). */
  touchJoins: false,
  /** Boxes this far apart at most touch (real mm)… */
  touchGapMm: 1500,
  /** …overlapping by at most this share of the smaller box… */
  touchMaxOverlap: 0.35,
  /** …along at least this share of the shorter of the two facing sides. */
  touchMinEdge: 0.3,
  /** An overlap smaller than this is the seam's own noise (real mm²): 100 mm by 100 mm. */
  minOverlapMm2: 10_000,
  /** An aside larger than this share of a member's plan is taken for part of the plan. */
  asideMaxPlanShare: 0.06,
})

/** A join's strength (see the file comment). */
export type StitchStrength = 'sure' | 'named' | 'touch'

/** A member of a group: a view with its fit, as the viewer reads it. */
export interface StitchMember {
  /** `documentId|viewId`. */
  key: string
  documentId: string
  pageId: string
  /** The view's entry id (`view:…`). */
  viewId: string
  sheetNumber: string | null
  title: string | null
  fit: ViewFit
  /**
   * The view's plan through its fit, grid mm, counterclockwise on the page: its box, cut to its
   * gridlines as drawn where they are known.
   */
  planGrid: Point2[]
}

/** Two members joined. */
export interface StitchJoin {
  a: string
  b: string
  strength: StitchStrength
  /** The seam, grid mm: the lines of the better fit, chained; null for a touch with no line. */
  seam: Point2[] | null
  /** The match lines read across it, both sides. */
  lines: IndexedPageMatchLine[]
}

export type StitchLeftOutReason =
  | 'unaligned'
  | 'poor-fit'
  | 'not-joined'
  | 'other-scale'
  | 'overall'
  | 'enlarged'
  | 'superseded'

/** A view of the level, discipline and aspect not in a group, and why. */
export interface StitchLeftOut {
  /** `documentId|viewId`. */
  key: string
  documentId: string
  pageId: string
  viewId: string
  sheetNumber: string | null
  title: string | null
  reason: StitchLeftOutReason
  /** In words, for the button's tooltip. */
  text: string
  /** A member's match line names its sheet: the gap beside that line is this view. */
  named: boolean
}

export interface StitchGroup {
  /** `levelId|discipline|aspect|n`, n from 0 among the groups of the three. */
  id: string
  level: Pick<ListedLevel, 'id' | 'name' | 'order'>
  discipline: string | null
  aspect: string
  members: StitchMember[]
  joins: StitchJoin[]
  /** The views of the same level, discipline and aspect in no group. */
  leftOut: StitchLeftOut[]
}

/** The part of the plan a member owns. */
export interface StitchCell {
  member: StitchMember
  /** Grid mm; empty where the cuts left it nothing. */
  polygon: Point2[]
  /** Grid mm: asides that fell inside the cell. */
  holes: Point2[][]
  /** The same in the view's page mm (unrotated, as `IndexedView.boxMm`). */
  pageMm: Point2[]
  holesPageMm: Point2[][]
}

/** What a page has: its member and group, or why there is none (`StitchGroups.page`). */
export interface StitchPage {
  group: StitchGroup | null
  /** The member of `group` on the page (the one holding the point asked about, else the largest). */
  member: StitchMember | null
  /** Every member's cell (empty without a group), the page's own among them. */
  cells: StitchCell[]
  /** The stitched outline's bounds, grid mm; null without a group. */
  boundsGrid: Box2 | null
  /** The group's left-out views, or the page's own views' reasons without a group. */
  leftOut: StitchLeftOut[]
}

/** The groups of a set. */
export interface StitchGroups {
  groups: StitchGroup[]
  /** Every view left out, of every level. */
  leftOut: StitchLeftOut[]
  /**
   * A page's group: its member holding `point` (page mm), else its largest. `levelId` says which
   * level of a typical floor (a view drawn once for several levels is in a group at each).
   */
  page(documentId: string, pageId: string, options?: StitchPageOptions): StitchPage
  /** What the page of a known member shows; null when the group or the member is gone. */
  member(
    groupId: string,
    memberKey: string,
    options?: Pick<StitchCellOptions, 'asides'>,
  ): StitchPage | null
}

/** Which member of a page (`StitchGroups.page`). */
export interface StitchPageOptions extends Pick<StitchCellOptions, 'asides'> {
  point?: Point2 | null
  levelId?: string | null
  /**
   * The member shown (`PdfStitchState`): kept while it is on the page, whatever `levelId` says of a
   * sheet reached from a neighbour, unless `levelAsked` says a jump chose that level.
   */
  keep?: { groupId: string | null; memberKey: string | null } | null
  levelAsked?: boolean
}

/** What groups are read from (a `LevelNavigation` serves). */
export interface StitchInput {
  list: LevelList
  fits: ViewFitIndex
  indexes: readonly DocumentIndex[]
  register: readonly ProjectSheet[] | undefined
}

export interface StitchOptions {
  /** Join members that touch with no line read (default `STITCH.touchJoins`). */
  touch?: boolean
}

export interface StitchCellOptions {
  /** The asides of a member's page to take out of its cell, page mm (`pageLayout`). */
  asides?: (member: StitchMember) => readonly PdfBox[]
}

const boxCorners = (box: PdfBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

const boxArea = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

const centroid = (points: readonly Point2[]): Point2 => {
  const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 })
  return { x: sum.x / points.length, y: sum.y / points.length }
}

const regionOf = (shell: readonly Point2[], holes: readonly Point2[][] = []): Region => ({
  shell: [...shell],
  holes: holes.map((hole) => [...hole]),
  areaMm2: Math.abs(signedArea(shell)),
})

const areaOf = (regions: readonly Region[]) => regions.reduce((sum, r) => sum + r.areaMm2, 0)

/** The share of the segment `a`–`b` inside `box`. */
function shareInBox(a: Point2, b: Point2, box: PdfBox): number {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [p, q] of [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return 0
      continue
    }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
  }
  return Math.max(0, t1 - t0)
}

/** How far `point` is from a convex polygon `ring`; 0 inside. */
function distanceToRing(point: Point2, ring: readonly Point2[]): number {
  const sign = Math.sign(signedArea(ring)) || 1
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const side = sign * ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x))
    if (side < 0) return pointRingDistance(point, ring)
  }
  return 0
}

/** How near `line` (a polyline) comes to the convex `ring`. */
const lineToRing = (line: readonly Point2[], ring: readonly Point2[]): number => {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i++)
    for (let k = 0; k <= 8; k++) {
      const t = k / 8
      const a = line[i]
      const b = line[i + 1]
      best = Math.min(
        best,
        distanceToRing({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, ring),
      )
    }
  return best
}

// ── Chaining lines ───────────────────────────────────────────────────────────────────────────

const lengthOf = (a: Point2, b: Point2) => Math.hypot(b.x - a.x, b.y - a.y)

/** Whether `b` is `a` drawn again: across it within `tolerance`, and overlapping along it. */
function sameLine(a: readonly [Point2, Point2], b: readonly [Point2, Point2], tolerance: number) {
  const length = lengthOf(a[0], a[1])
  if (!length) return false
  const ux = (a[1].x - a[0].x) / length
  const uy = (a[1].y - a[0].y) / length
  const across = (p: Point2) => Math.abs((p.x - a[0].x) * uy - (p.y - a[0].y) * ux)
  const along = (p: Point2) => (p.x - a[0].x) * ux + (p.y - a[0].y) * uy
  if (across(b[0]) > tolerance || across(b[1]) > tolerance) return false
  const lo = Math.min(along(b[0]), along(b[1]))
  const hi = Math.max(along(b[0]), along(b[1]))
  return hi >= 0 && lo <= length
}

/**
 * The lines of one view across one seam as one polyline, grid mm: a line drawn twice once, and the
 * rest joined at their nearest ends from the longest out (a jogged match line reads as several
 * straight lines). The bridges stand in for legs too short to be read.
 */
export function chainLines(
  lines: readonly (readonly [Point2, Point2])[],
  sameToleranceMm: number,
): Point2[] {
  const sorted = [...lines].sort((a, b) => lengthOf(b[0], b[1]) - lengthOf(a[0], a[1]))
  const kept: (readonly [Point2, Point2])[] = []
  for (const line of sorted)
    if (!kept.some((each) => sameLine(each, line, sameToleranceMm))) kept.push(line)
  if (!kept.length) return []
  const chain: Point2[] = [...kept[0]]
  const rest = kept.slice(1)
  while (rest.length) {
    let best = { at: 0, head: false, flip: false, gap: Infinity }
    rest.forEach((line, at) => {
      for (const head of [false, true])
        for (const flip of [false, true]) {
          const end = head ? chain[0] : chain.at(-1)!
          const gap = lengthOf(end, flip ? line[1] : line[0])
          if (gap < best.gap) best = { at, head, flip, gap }
        }
    })
    const [line] = rest.splice(best.at, 1)
    const near = best.flip ? line[1] : line[0]
    const far = best.flip ? line[0] : line[1]
    if (best.head) chain.unshift(far, near)
    else chain.push(near, far)
  }
  return chain.filter((p, i) => i === 0 || p.x !== chain[i - 1].x || p.y !== chain[i - 1].y)
}

// ── Groups ───────────────────────────────────────────────────────────────────────────────────

const aspectOf = (view: LevelView) => view.aspect ?? GENERAL_ASPECT

const nameOf = (view: LevelView) => view.sheetNumber ?? view.view.title ?? 'A view'

/** A view's box cut to its gridlines as drawn (see `STITCH.extentGrowPaperMm`). */
function planBox(view: LevelView): PdfBox {
  const box = view.view.boxMm
  const extent = view.view.grids?.extentMm
  if (!extent) return box
  const grow = STITCH.extentGrowPaperMm
  const cut = {
    minX: Math.max(box.minX, extent.minX - grow),
    minY: Math.max(box.minY, extent.minY - grow),
    maxX: Math.min(box.maxX, extent.maxX + grow),
    maxY: Math.min(box.maxY, extent.maxY + grow),
  }
  return cut.maxX > cut.minX && cut.maxY > cut.minY ? cut : box
}

const memberOf = (view: LevelView, fit: ViewFit): StitchMember | null => {
  const map = viewToGrid(fit)
  if (!map) return null
  const planGrid = boxCorners(planBox(view)).map(map)
  return {
    key: view.key,
    documentId: view.documentId,
    pageId: view.pageId,
    viewId: view.view.entryId,
    sheetNumber: view.sheetNumber,
    title: view.view.title,
    fit,
    planGrid,
  }
}

/** Why a view of a level cannot be a member, or null. */
function refusalOf(
  input: StitchInput,
  view: LevelView,
  fit: ViewFit | undefined,
): Pick<StitchLeftOut, 'reason' | 'text'> | null {
  const name = nameOf(view)
  if (isSupersededInRegister(input.register, view.documentId, view.pageId))
    return { reason: 'superseded', text: `${name} is an earlier revision` }
  if (view.view.planType === 'enlarged')
    return { reason: 'enlarged', text: `${name} is an enlarged plan` }
  const said = view.view.coverage
  if (said && !said.weak && said.coverage === 'overall')
    return { reason: 'overall', text: `${name} is an overall plan` }
  if (!fit?.transform) return { reason: 'unaligned', text: `${name} not fitted` }
  if (fit.quality === 'poor')
    return {
      reason: 'poor-fit',
      text: `${name} fits the grid poorly (${Math.round(fit.residualMm ?? 0)} mm)`,
    }
  return null
}

/** The candidates' match lines by view: a line goes to the view holding most of it on its page. */
function linesByView(
  input: StitchInput,
  views: readonly LevelView[],
): Map<string, IndexedPageMatchLine[]> {
  const out = new Map<string, IndexedPageMatchLine[]>()
  const pages = new Map<string, LevelView[]>()
  for (const view of views) {
    const key = `${view.documentId}|${view.pageId}`
    const list = pages.get(key)
    if (list) list.push(view)
    else pages.set(key, [view])
  }
  for (const index of input.indexes)
    for (const line of index.matchLines ?? []) {
      const here = pages.get(`${index.documentId}|${line.pageId}`)
      if (!here) continue
      let best: LevelView | null = null
      let bestShare: number = STITCH.lineInBoxShare
      for (const view of here) {
        const share = shareInBox(line.a, line.b, view.view.boxMm)
        if (share >= bestShare) {
          best = view
          bestShare = share
        }
      }
      if (!best) continue
      const list = out.get(best.key)
      if (list) list.push(line)
      else out.set(best.key, [line])
    }
  return out
}

/** A line of `member` through its fit. */
const lineInGrid = (member: StitchMember, line: IndexedPageMatchLine): [Point2, Point2] | null => {
  const map = viewToGrid(member.fit)
  return map ? [map(line.a), map(line.b)] : null
}

/** The seam of a join: the lines of the better fit, chained. */
function seamOf(
  a: StitchMember,
  b: StitchMember,
  lines: ReadonlyMap<string, readonly IndexedPageMatchLine[]>,
): Point2[] | null {
  const of = (member: StitchMember) => lines.get(member.key) ?? []
  const rank = (member: StitchMember) => member.fit.residualMm ?? Infinity
  const order = rank(a) <= rank(b) ? [a, b] : [b, a]
  const chosen = order.find((member) => of(member).length) ?? null
  if (!chosen) return null
  const scale = chosen.fit.scale ?? 1
  const chain = chainLines(
    of(chosen).flatMap((line) => {
      const inGrid = lineInGrid(chosen, line)
      return inGrid ? [inGrid] : []
    }),
    STITCH.sameLinePaperMm * scale,
  )
  return chain.length >= 2 ? chain : null
}

/** Whether two members are at one scale (see `STITCH.scaleTolerance`). */
const sameScale = (a: StitchMember, b: StitchMember) => {
  const x = a.fit.scale
  const y = b.fit.scale
  return !x || !y || Math.abs(x / y - 1) <= STITCH.scaleTolerance
}

/** Whether two boxes meet along an edge (see `STITCH`). */
function touching(a: StitchMember, b: StitchMember): boolean {
  const overlap = intersectRegion(regionOf(a.planGrid), b.planGrid)
  const areaA = Math.abs(signedArea(a.planGrid))
  const areaB = Math.abs(signedArea(b.planGrid))
  if (areaOf(overlap) > STITCH.touchMaxOverlap * Math.min(areaA, areaB)) return false
  // The sides of `a` facing `b`, measured square to the line between their centres.
  const ca = centroid(a.planGrid)
  const cb = centroid(b.planGrid)
  const d = Math.hypot(cb.x - ca.x, cb.y - ca.y)
  if (!d) return false
  const u = { x: (cb.x - ca.x) / d, y: (cb.y - ca.y) / d }
  const v = { x: -u.y, y: u.x }
  const span = (ring: readonly Point2[], axis: Point2) => {
    const values = ring.map((p) => p.x * axis.x + p.y * axis.y)
    return [Math.min(...values), Math.max(...values)] as const
  }
  const [, aEnd] = span(a.planGrid, u)
  const [bStart] = span(b.planGrid, u)
  if (bStart - aEnd > STITCH.touchGapMm) return false
  const [a0, a1] = span(a.planGrid, v)
  const [b0, b1] = span(b.planGrid, v)
  const shared = Math.min(a1, b1) - Math.max(a0, b0)
  return shared >= STITCH.touchMinEdge * Math.min(a1 - a0, b1 - b0)
}

function joinsOf(
  members: readonly StitchMember[],
  lines: ReadonlyMap<string, readonly IndexedPageMatchLine[]>,
  touch: boolean,
): StitchJoin[] {
  const bySheet = new Map<string, StitchMember[]>()
  for (const member of members) {
    if (!member.sheetNumber) continue
    const sheet = foldSheetNumber(member.sheetNumber)
    const list = bySheet.get(sheet)
    if (list) list.push(member)
    else bySheet.set(sheet, [member])
  }
  /** Each member's lines by the member they name: "a|b" → the lines on `a` naming `b`. */
  const named = new Map<string, IndexedPageMatchLine[]>()
  for (const member of members)
    for (const line of lines.get(member.key) ?? []) {
      if (!line.sheet && !line.text) continue
      const inGrid = lineInGrid(member, line)
      if (!inGrid) continue
      // Of the members on the sheet named, the nearest to the line: it may be the line's own sheet
      // with two parts of the floor on it. "MATCHLINE" naming no sheet can only mean that.
      const targets = line.sheet
        ? (bySheet.get(foldSheetNumber(line.sheet)) ?? [])
        : members.filter(
            (other) => other.documentId === member.documentId && other.pageId === member.pageId,
          )
      let best: StitchMember | null = null
      let bestMm: number = STITCH.lineReachMm
      for (const other of targets) {
        if (other === member || !sameScale(member, other)) continue
        const off = lineToRing(inGrid, other.planGrid)
        if (off <= bestMm) {
          best = other
          bestMm = off
        }
      }
      if (!best) continue
      const key = `${member.key}\n${best.key}`
      const list = named.get(key)
      if (list) list.push(line)
      else named.set(key, [line])
    }
  const joins: StitchJoin[] = []
  for (let i = 0; i < members.length; i++)
    for (let j = i + 1; j < members.length; j++) {
      const a = members[i]
      const b = members[j]
      const fromA = named.get(`${a.key}\n${b.key}`) ?? []
      const fromB = named.get(`${b.key}\n${a.key}`) ?? []
      const across = new Map([
        [a.key, fromA],
        [b.key, fromB],
      ])
      if (fromA.length || fromB.length)
        joins.push({
          a: a.key,
          b: b.key,
          strength: fromA.length && fromB.length ? 'sure' : 'named',
          seam: seamOf(a, b, across),
          lines: [...fromA, ...fromB],
        })
      else if (touch && sameScale(a, b) && touching(a, b))
        joins.push({ a: a.key, b: b.key, strength: 'touch', seam: null, lines: [] })
    }
  return joins
}

/** The joined parts of `members`, each in the members' order. */
function componentsOf(members: readonly StitchMember[], joins: readonly StitchJoin[]) {
  const parent = new Map(members.map((member) => [member.key, member.key]))
  const find = (key: string): string => {
    let at = key
    while (parent.get(at) !== at) at = parent.get(at)!
    return at
  }
  for (const join of joins) parent.set(find(join.a), find(join.b))
  const parts = new Map<string, StitchMember[]>()
  for (const member of members) {
    const root = find(member.key)
    const list = parts.get(root)
    if (list) list.push(member)
    else parts.set(root, [member])
  }
  return [...parts.values()]
}

/**
 * The stitch groups of a set (see the file comment). The public API of the viewer's Stitch: pass a
 * `LevelNavigation`, then ask `page` for what a page has.
 */
export function stitchGroups(input: StitchInput, options: StitchOptions = {}): StitchGroups {
  const touch = options.touch ?? STITCH.touchJoins
  const groups: StitchGroup[] = []
  const leftOut = new Map<string, StitchLeftOut>()
  // A view at several levels (a typical floor) keeps its firmest reason.
  const keepOut = (entry: StitchLeftOut) => {
    const was = leftOut.get(entry.key)
    if (!was || was.reason === 'not-joined') leftOut.set(entry.key, entry)
  }
  for (const level of input.list.levels) {
    const keys = new Map<string, LevelView[]>()
    for (const view of level.views) {
      const key = `${view.discipline ?? ''}|${aspectOf(view)}`
      const list = keys.get(key)
      if (list) list.push(view)
      else keys.set(key, [view])
    }
    for (const views of keys.values()) {
      const members: StitchMember[] = []
      const out: StitchLeftOut[] = []
      const outOf = (
        view: LevelView,
        why: Pick<StitchLeftOut, 'reason' | 'text'>,
      ): StitchLeftOut => ({
        key: view.key,
        documentId: view.documentId,
        pageId: view.pageId,
        viewId: view.view.entryId,
        sheetNumber: view.sheetNumber,
        title: view.view.title,
        named: false,
        ...why,
      })
      for (const view of views) {
        const fit = input.fits.fit(view.documentId, view.view.entryId)
        const refusal = refusalOf(input, view, fit)
        const member = !refusal && fit ? memberOf(view, fit) : null
        if (member) members.push(member)
        else if (refusal) out.push(outOf(view, refusal))
      }
      const lines = linesByView(input, views)
      const joins = joinsOf(members, lines, touch)
      const parts = componentsOf(members, joins)
      const joined = parts.filter((part) => part.length >= 2)
      for (const part of parts)
        if (part.length === 1) {
          const view = views.find((each) => each.key === part[0].key)!
          const reachesOut = (lines.get(view.key) ?? []).some(
            (line) =>
              !!line.sheet &&
              members.some(
                (other) =>
                  !sameScale(part[0], other) &&
                  !!other.sheetNumber &&
                  foldSheetNumber(other.sheetNumber) === foldSheetNumber(line.sheet!),
              ),
          )
          out.push(
            outOf(
              view,
              reachesOut
                ? { reason: 'other-scale', text: `${nameOf(view)} is at another scale` }
                : { reason: 'not-joined', text: `${nameOf(view)} continues no other sheet here` },
            ),
          )
        }
      const namedSheets = new Set(
        members.flatMap((member) =>
          (lines.get(member.key) ?? []).flatMap((line) =>
            line.sheet ? [foldSheetNumber(line.sheet)] : [],
          ),
        ),
      )
      const told = out.map((entry) => ({
        ...entry,
        named: !!entry.sheetNumber && namedSheets.has(foldSheetNumber(entry.sheetNumber)),
      }))
      for (const entry of told) keepOut(entry)
      joined.forEach((part, n) => {
        const keys = new Set(part.map((member) => member.key))
        const view = views[0]
        groups.push({
          id: `${level.id}|${view.discipline ?? ''}|${aspectOf(view)}|${n}`,
          level: { id: level.id, name: level.name, order: level.order },
          discipline: view.discipline,
          aspect: aspectOf(view),
          members: part,
          joins: joins.filter((join) => keys.has(join.a) && keys.has(join.b)),
          leftOut: told,
        })
      })
    }
  }
  const areaOfMember = (member: StitchMember) => boxArea(member.fit.boxMm)
  const onPage = (each: { documentId: string; pageId: string }, documentId: string, id: string) =>
    each.documentId === documentId && each.pageId === id
  const cellCache = new Map<StitchGroup, { asides: unknown; cells: StitchCell[] }>()
  const cellsOf = (group: StitchGroup, asides: StitchCellOptions['asides']) => {
    const known = cellCache.get(group)
    if (known && known.asides === asides) return known.cells
    const cells = stitchCells(group, asides ? { asides } : {})
    cellCache.set(group, { asides, cells })
    return cells
  }
  const pageOf = (
    group: StitchGroup,
    member: StitchMember,
    asides: StitchCellOptions['asides'],
  ): StitchPage => {
    const cells = cellsOf(group, asides)
    return {
      group,
      member,
      cells,
      boundsGrid: boundsOf(cells.flatMap((cell) => cell.polygon)),
      leftOut: group.leftOut,
    }
  }
  const held = (groupId: string, memberKey: string) => {
    const group = groups.find((each) => each.id === groupId)
    const member = group?.members.find((each) => each.key === memberKey)
    return group && member ? { group, member } : null
  }
  return {
    groups,
    leftOut: [...leftOut.values()],
    member(groupId, memberKey, { asides }: Pick<StitchCellOptions, 'asides'> = {}) {
      const found = held(groupId, memberKey)
      return found ? pageOf(found.group, found.member, asides) : null
    },
    page(documentId, pageId, options = {}) {
      const { point = null, levelId = null, keep = null, levelAsked = false, asides } = options
      const kept = keep?.groupId && keep.memberKey ? held(keep.groupId, keep.memberKey) : null
      if (
        kept &&
        onPage(kept.member, documentId, pageId) &&
        (!levelAsked || kept.group.level.id === levelId)
      )
        return pageOf(kept.group, kept.member, asides)
      const candidates = groups.flatMap((group) =>
        (levelId === null || group.level.id === levelId
          ? group.members.filter((member) => onPage(member, documentId, pageId))
          : []
        ).map((member) => ({ group, member })),
      )
      const holding = point
        ? candidates.filter(({ member }) => {
            const box = member.fit.boxMm
            return (
              point.x >= box.minX &&
              point.x <= box.maxX &&
              point.y >= box.minY &&
              point.y <= box.maxY
            )
          })
        : []
      const same = candidates.filter(({ member }) => member.key === keep?.memberKey)
      const pool = same.length ? same : holding.length ? holding : candidates
      const best = [...pool].sort((a, b) => areaOfMember(b.member) - areaOfMember(a.member))[0]
      if (!best)
        return {
          group: null,
          member: null,
          cells: [],
          boundsGrid: null,
          leftOut: [...leftOut.values()].filter((entry) => onPage(entry, documentId, pageId)),
        }
      return pageOf(best.group, best.member, asides)
    },
  }
}

// ── Stepping ─────────────────────────────────────────────────────────────────────────────────

/** Words of a title that say where a part of a plan is, or nothing of what it shows. */
const PLACE_WORDS = new Set(
  'PLAN PLANS LEVEL LEVELS FLOOR PART AREA SECTOR ZONE OVERALL ENLARGED NORTH SOUTH EAST WEST CENTER CENTRE LEFT RIGHT UPPER LOWER SHEET OF THE AND AT'.split(
    ' ',
  ),
)

/**
 * What kind of plan a title names: its words without the place, the level and numbers ("LEVEL B7
 * REINFORCING PLAN - NORTH" is `REINFORCING`). Empty when it says nothing.
 */
export function planKindOf(title: string | null, levelName: string | null = null): Set<string> {
  const words = (text: string | null) => (text ?? '').toUpperCase().match(/[A-Z0-9]+/g) ?? []
  const level = new Set(words(levelName))
  return new Set(
    words(title).filter(
      (word) => word.length > 1 && !/\d/.test(word) && !PLACE_WORDS.has(word) && !level.has(word),
    ),
  )
}

/** How much two kinds share, 0 to 1; null when either says nothing. */
export function planKindMatch(a: ReadonlySet<string>, b: ReadonlySet<string>): number | null {
  if (!a.size || !b.size) return null
  const shared = [...a].filter((word) => b.has(word)).length
  return shared / (a.size + b.size - shared)
}

const kindOfGroup = (group: StitchGroup) => {
  const kind = new Set<string>()
  for (const member of group.members)
    for (const word of planKindOf(member.title, group.level.name)) kind.add(word)
  return kind
}

/**
 * Of `views` (what a jump from a stitched plan could land on, at one level), those that continue
 * `from`: the members of the groups of its kind, best first; else views of its kind in no group
 * (Stitch then ends with its reason, on the right drawing); else any group's; else all of them.
 */
export function stitchStepViews<V extends { key: string; view: { title: string | null } }>(
  read: Pick<StitchGroups, 'groups'>,
  from: StitchGroup,
  views: readonly V[],
  levelName: string | null = null,
): readonly V[] {
  const kind = kindOfGroup(from)
  const keys = new Set(views.map((view) => view.key))
  const groups = read.groups.filter((group) => group.members.some((each) => keys.has(each.key)))
  const members = (list: readonly StitchGroup[]) => {
    const wanted = new Set(list.flatMap((group) => group.members.map((each) => each.key)))
    return views.filter((view) => wanted.has(view.key))
  }
  const scored = groups.map((group) => ({ group, match: planKindMatch(kind, kindOfGroup(group)) }))
  const best = Math.max(...scored.map((each) => each.match ?? 0), 0)
  if (best > 0) return members(scored.filter((each) => each.match === best).map((e) => e.group))
  const unsaid = scored.filter((each) => each.match === null).map((each) => each.group)
  if (unsaid.length) return members(unsaid)
  const alike = views.filter(
    (view) => (planKindMatch(kind, planKindOf(view.view.title, levelName)) ?? 0) > 0,
  )
  if (alike.length) return alike
  return groups.length ? members(groups) : views
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────

/** The largest piece of `regions`, or null. */
const largest = (regions: readonly Region[]): Region | null =>
  regions.reduce<Region | null>((best, r) => (!best || r.areaMm2 > best.areaMm2 ? r : best), null)

const without = (regions: readonly Region[], cut: readonly Region[]) =>
  subtractRegions([...regions], [...cut])

/** A ring without its closing point. */
const openRing = (ring: readonly Point2[]): Point2[] => {
  const last = ring.at(-1)
  return ring.length > 1 && last && last.x === ring[0].x && last.y === ring[0].y
    ? ring.slice(0, -1)
    : [...ring]
}

/**
 * The polygon on one side of `line` run on past its ends past `box`: the line with its two ends
 * carried to far beyond the box, closed round the far side. Which side is the caller's to read.
 */
function sideOf(line: readonly Point2[], box: Box2): Point2[] {
  const reach = 4 * (box.width + box.height) + 1
  const first = line[0]
  const last = line.at(-1)!
  const head = line[1]
  const tail = line.at(-2)!
  const out = (from: Point2, to: Point2): Point2 => {
    const length = lengthOf(from, to) || 1
    return {
      x: to.x + ((to.x - from.x) / length) * reach,
      y: to.y + ((to.y - from.y) / length) * reach,
    }
  }
  const start = out(head, first)
  const end = out(tail, last)
  const length = lengthOf(start, end) || 1
  const normal = { x: -(end.y - start.y) / length, y: (end.x - start.x) / length }
  const far = (p: Point2) => ({ x: p.x + normal.x * reach * 2, y: p.y + normal.y * reach * 2 })
  return [start, ...line, end, far(end), far(start)]
}

/** The cut along a seam: each member's side, or null where the seam does not part them. */
function cutBySeam(
  seam: readonly Point2[],
  a: readonly Region[],
  b: readonly Region[],
  boxA: readonly Point2[],
  boxB: readonly Point2[],
): { a: Region[]; b: Region[] } | null {
  const side = sideOf(seam, boundsOf([...boxA, ...boxB]))
  const sideRegion = regionOf(side)
  const onSide = (box: readonly Point2[]) => {
    const whole = Math.abs(signedArea(box))
    return areaOf(intersectRegion(regionOf(box), side)) >= whole / 2
  }
  const aOnSide = onSide(boxA)
  const bOnSide = onSide(boxB)
  if (aOnSide === bOnSide) return null
  const keep = (regions: readonly Region[], inside: boolean) =>
    inside
      ? regions.flatMap((region) => intersectRegion(region, side))
      : without(regions, [sideRegion])
  return { a: keep(a, aOnSide), b: keep(b, bOnSide) }
}

/** The overlap of `a` and `b` parted down its middle, square to `a`'s box. */
function cutOverlap(
  a: readonly Region[],
  b: readonly Region[],
  boxA: readonly Point2[],
  boxB: readonly Point2[],
): { a: Region[]; b: Region[] } | null {
  const overlap = a.flatMap((part) => b.flatMap((other) => intersectRegion(part, other.shell)))
  if (areaOf(overlap) < STITCH.minOverlapMm2) return null
  const ca = centroid(boxA)
  const cb = centroid(boxB)
  const shells = overlap.flatMap((part) => openRing(part.shell))
  const mid = centroid(shells)
  const between = { x: cb.x - ca.x, y: cb.y - ca.y }
  // The side of `a`'s box most square to the line between the centres runs along the cut.
  const e0 = { x: boxA[1].x - boxA[0].x, y: boxA[1].y - boxA[0].y }
  const e1 = { x: boxA[3].x - boxA[0].x, y: boxA[3].y - boxA[0].y }
  const lean = (e: Point2) =>
    Math.abs(e.x * between.x + e.y * between.y) / (Math.hypot(e.x, e.y) || 1)
  const along = lean(e0) <= lean(e1) ? e0 : e1
  const length = Math.hypot(along.x, along.y) || 1
  const seam = [
    { x: mid.x - along.x / length, y: mid.y - along.y / length },
    { x: mid.x + along.x / length, y: mid.y + along.y / length },
  ]
  const side = regionOf(sideOf(seam, boundsOf([...boxA, ...boxB])))
  const aInside = pointInPolygon(ca, side.shell)
  const inSide = overlap.flatMap((part) => intersectRegion(part, side.shell))
  const outSide = without(overlap, [side])
  return aInside
    ? { a: without(a, outSide), b: without(b, inSide) }
    : { a: without(a, inSide), b: without(b, outSide) }
}

/**
 * The part of the plan each member of `group` owns (see the file comment), in the members' order.
 * The public API of the neighbour layer, the cover and the seam split.
 */
export function stitchCells(group: StitchGroup, options: StitchCellOptions = {}): StitchCell[] {
  const at = new Map(group.members.map((member, i) => [member.key, i]))
  const regions: Region[][] = group.members.map((member) => [regionOf(member.planGrid)])
  for (const join of group.joins) {
    if (!join.seam || join.seam.length < 2) continue
    const i = at.get(join.a)
    const j = at.get(join.b)
    if (i === undefined || j === undefined) continue
    const cut = cutBySeam(
      join.seam,
      regions[i],
      regions[j],
      group.members[i].planGrid,
      group.members[j].planGrid,
    )
    if (!cut) continue
    regions[i] = cut.a
    regions[j] = cut.b
  }
  for (let i = 0; i < regions.length; i++)
    for (let j = i + 1; j < regions.length; j++) {
      const cut = cutOverlap(
        regions[i],
        regions[j],
        group.members[i].planGrid,
        group.members[j].planGrid,
      )
      if (!cut) continue
      regions[i] = cut.a
      regions[j] = cut.b
    }
  return group.members.map((member, i) => {
    const map = viewToGrid(member.fit)
    const asides = map
      ? (options.asides?.(member) ?? []).map((box) => regionOf(boxCorners(box).map(map)))
      : []
    const part = largest(without(regions[i], asides))
    const polygon = part ? openRing(part.shell) : []
    const holes = part ? part.holes.map(openRing) : []
    const back = gridToView(member.fit)
    return {
      member,
      polygon,
      holes,
      pageMm: back ? polygon.map(back) : [],
      holesPageMm: back ? holes.map((hole) => hole.map(back)) : [],
    }
  })
}
