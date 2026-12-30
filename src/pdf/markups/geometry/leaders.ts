/**
 * Leaders of text boxes and callouts (PDF schema 32). A leader branch leaves the midpoint of one
 * box side (the box's own, turning with it), bends at its knee and ends on each of its tips, so the
 * leaders of one side fan out from one knee. Drawing, picking, snapping, extent, export and grips
 * read the branches through these functions. Pure.
 */
import { type Point2, pointSegmentDistance } from '../../../geometry/vec2'
import type {
  PdfBoxSide,
  PdfLeaderBranch,
  PdfMarkupBox,
  PdfTextFrameGeometry,
} from '../../model/markup'
import { boxToPage, pageToBox } from './box'
import { PDF_CALLOUT } from './policy'

const DEG = Math.PI / 180

/**
 * The sides in the order of `boxSideMidpoints` (bottom, right, top, left): the order the nearest
 * side is looked for in, so a tie goes the way the leader drawing of PDF schema 31 went.
 */
const SIDES_BY_MIDPOINT: readonly PdfBoxSide[] = ['bottom', 'right', 'top', 'left']

/** A side's outward direction in box-local coordinates (x along the width, y up). */
const LOCAL_NORMALS: Readonly<Record<PdfBoxSide, Point2>> = {
  bottom: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
}

/** The midpoint of `side` of `box` on the page. */
export function boxSideMidpoint(box: PdfMarkupBox, side: PdfBoxSide): Point2 {
  const n = LOCAL_NORMALS[side]
  return boxToPage(box, { x: (n.x * box.widthMm) / 2, y: (n.y * box.heightMm) / 2 })
}

/** The page direction (unit) pointing out of `side` of `box`. */
export function boxSideNormal(box: PdfMarkupBox, side: PdfBoxSide): Point2 {
  const n = LOCAL_NORMALS[side]
  const a = box.rotationDeg * DEG
  return { x: n.x * Math.cos(a) - n.y * Math.sin(a), y: n.x * Math.sin(a) + n.y * Math.cos(a) }
}

/** The side of `box` whose midpoint is nearest `point` (the first of a tie, bottom first). */
export function nearestBoxSide(box: PdfMarkupBox, point: Point2): PdfBoxSide {
  let best: PdfBoxSide = SIDES_BY_MIDPOINT[0]
  let distance = Number.POSITIVE_INFINITY
  for (const side of SIDES_BY_MIDPOINT) {
    const mid = boxSideMidpoint(box, side)
    const d = Math.hypot(mid.x - point.x, mid.y - point.y)
    if (d < distance) {
      distance = d
      best = side
    }
  }
  return best
}

/**
 * A new leader's knee (L3): `PDF_CALLOUT.kneeLandingMm` straight out from the midpoint of `side`,
 * or less when `tip` lies nearer the side than that, so the leader never runs out past its tip and
 * back.
 */
export function leaderKnee(
  box: PdfMarkupBox,
  side: PdfBoxSide,
  tip?: Point2,
  landingMm: number = PDF_CALLOUT.kneeLandingMm,
): Point2 {
  const mid = boxSideMidpoint(box, side)
  const n = boxSideNormal(box, side)
  const out = tip ? (tip.x - mid.x) * n.x + (tip.y - mid.y) * n.y : landingMm
  const landing = Math.max(0, Math.min(landingMm, out))
  return { x: mid.x + n.x * landing, y: mid.y + n.y * landing }
}

/** A new leader to `tip` (the Callout tool, L3): on the side facing the tip, its knee landed. */
export function newLeaderBranch(box: PdfMarkupBox, tip: Point2): PdfLeaderBranch {
  const side = nearestBoxSide(box, tip)
  return { side, knee: leaderKnee(box, side, tip), tips: [{ x: tip.x, y: tip.y }] }
}

/**
 * A leader saved before PDF schema 32 (`{ knee?, tip }`) as a branch that draws the same: on the
 * side whose midpoint is nearest the knee (or the tip without one), its knee the saved one or,
 * without one, that side's midpoint (landing 0). Also the import of a `/CL` (two points: no knee).
 */
export function branchOfLeader(
  box: PdfMarkupBox,
  leader: { knee?: Point2; tip: Point2 },
): PdfLeaderBranch {
  const side = nearestBoxSide(box, leader.knee ?? leader.tip)
  const knee = leader.knee ?? boxSideMidpoint(box, side)
  return { side, knee: { x: knee.x, y: knee.y }, tips: [{ x: leader.tip.x, y: leader.tip.y }] }
}

/**
 * The branch of an imported `/CL` (tip, knee and box point, or tip and box point). Three points:
 * the knee as given (`branchOfLeader`). Two points: the knee on the box point when that lies off
 * the box, so the leader draws as in the file; on or inside the box, the side's midpoint (landing
 * 0), as Auxx drew a two-point `/CL` before PDF schema 32, so nothing runs along the box's edge.
 */
export function importedLeaderBranch(
  box: PdfMarkupBox,
  tip: Point2,
  knee: Point2 | null,
  boxPoint: Point2,
): PdfLeaderBranch {
  if (knee) return branchOfLeader(box, { knee, tip })
  const local = pageToBox(box, boxPoint)
  const outside =
    Math.abs(local.x) > box.widthMm / 2 + 1e-3 || Math.abs(local.y) > box.heightMm / 2 + 1e-3
  return outside ? branchOfLeader(box, { knee: boxPoint, tip }) : branchOfLeader(box, { tip })
}

/** One leader as drawn: the side it leaves, its attach point, the knee and the tip. */
export interface LeaderLine {
  side: PdfBoxSide
  /** Index of the tip in its branch. */
  tipIndex: number
  /** Box side midpoint → knee → tip, the knee left out when it lies on the attach point. */
  points: Point2[]
}

const samePoint = (a: Point2, b: Point2): boolean =>
  Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9

/** Every leader of `geometry` as a polyline, branch by branch and tip by tip. */
export function leaderLines(geometry: PdfTextFrameGeometry): LeaderLine[] {
  return geometry.leaders.flatMap((branch) => {
    const attach = boxSideMidpoint(geometry.box, branch.side)
    const head = samePoint(attach, branch.knee) ? [attach] : [attach, branch.knee]
    return branch.tips.map((tip, tipIndex) => ({
      side: branch.side,
      tipIndex,
      points: [...head, tip].filter((p, i, all) => i === 0 || !samePoint(p, all[i - 1])),
    }))
  })
}

/** The first leader's line (export's `/CL`), or null without a leader. */
export const firstLeaderLine = (geometry: PdfTextFrameGeometry): LeaderLine | null =>
  leaderLines(geometry)[0] ?? null

/** Every saved leader point (knees and tips) and every attach point: extent and snapping. */
export function leaderPoints(geometry: PdfTextFrameGeometry): Point2[] {
  return geometry.leaders.flatMap((branch) => [
    boxSideMidpoint(geometry.box, branch.side),
    branch.knee,
    ...branch.tips,
  ])
}

/**
 * The leaders after the box `from` became `to` (L4): each knee keeps its place against its side's
 * midpoint in the box's frame, so moving or resizing carries it by the midpoint's displacement and
 * turning turns it with the box; the tips stay on what they point at. New objects.
 */
export function leadersWithBox(
  leaders: readonly PdfLeaderBranch[],
  from: PdfMarkupBox,
  to: PdfMarkupBox,
): PdfLeaderBranch[] {
  return leaders.map((branch) => {
    const before = boxSideMidpoint(from, branch.side)
    const offset = pageToBox(
      { center: before, widthMm: 0, heightMm: 0, rotationDeg: from.rotationDeg },
      branch.knee,
    )
    const after = boxSideMidpoint(to, branch.side)
    return {
      side: branch.side,
      knee: boxToPage(
        { center: after, widthMm: 0, heightMm: 0, rotationDeg: to.rotationDeg },
        offset,
      ),
      tips: branch.tips.map((tip) => ({ x: tip.x, y: tip.y })),
    }
  })
}

/** `geometry` with its box `box` and its knees carried along (`leadersWithBox`). A new object. */
export function withFrameBox<G extends PdfTextFrameGeometry>(geometry: G, box: PdfMarkupBox): G {
  return { ...geometry, box, leaders: leadersWithBox(geometry.leaders, geometry.box, box) }
}

/** Every knee and tip of `leaders` mapped by `map` (a whole-markup transform). New objects. */
export function mappedLeaders(
  leaders: readonly PdfLeaderBranch[],
  map: (point: Point2) => Point2,
): PdfLeaderBranch[] {
  return leaders.map((branch) => ({
    side: branch.side,
    knee: map(branch.knee),
    tips: branch.tips.map(map),
  }))
}

/**
 * The side of `box` facing the way `direction` (a page direction) points: the side whose outward
 * direction is nearest it. A mirror maps a side's direction and keeps the box, so this finds the
 * side a mirrored branch leaves from.
 */
export function boxSideFacing(box: PdfMarkupBox, direction: Point2): PdfBoxSide {
  let best: PdfBoxSide = SIDES_BY_MIDPOINT[0]
  let score = Number.NEGATIVE_INFINITY
  for (const side of SIDES_BY_MIDPOINT) {
    const n = boxSideNormal(box, side)
    const dot = n.x * direction.x + n.y * direction.y
    if (dot > score + 1e-9) {
      score = dot
      best = side
    }
  }
  return best
}

// ── Adding, deleting and moving leaders ──────────────────────────────────

/** One leader of a geometry: the side of its branch and the index of its tip there. */
export interface LeaderRef {
  side: PdfBoxSide
  tip: number
}

/**
 * The branch a new leader to `tip` belongs to (Add Leader, L6): the branch already on the side
 * nearest the tip with the tip added (its knee kept, Bluebeam's shared knee), else a new branch
 * with its knee landed (`newLeaderBranch`). `index` is its place in `leaders` (`-1`: a new one).
 */
export function leaderBranchFor(
  geometry: PdfTextFrameGeometry,
  tip: Point2,
): { branch: PdfLeaderBranch; index: number } {
  const side = nearestBoxSide(geometry.box, tip)
  const index = geometry.leaders.findIndex((branch) => branch.side === side)
  if (index < 0) return { branch: newLeaderBranch(geometry.box, tip), index }
  const branch = geometry.leaders[index]
  return {
    branch: { side, knee: { ...branch.knee }, tips: [...branch.tips, { x: tip.x, y: tip.y }] },
    index,
  }
}

/** `geometry` with a leader to `tip` added (`leaderBranchFor`); the new tip is the last of its branch. */
export function withLeaderTip<G extends PdfTextFrameGeometry>(geometry: G, tip: Point2): G {
  const { branch, index } = leaderBranchFor(geometry, tip)
  const leaders = structuredClone(geometry.leaders)
  if (index < 0) leaders.push(branch)
  else leaders[index] = branch
  return { ...geometry, leaders }
}

/**
 * `geometry` without the leader `ref` (Delete Leader, L7): a branch left with no tip goes too, and
 * the markup may end with no leader at all (L1). Null when it has no such leader.
 */
export function withoutLeaderTip<G extends PdfTextFrameGeometry>(
  geometry: G,
  ref: LeaderRef,
): G | null {
  const index = geometry.leaders.findIndex((branch) => branch.side === ref.side)
  const branch = geometry.leaders[index]
  if (!branch || !Number.isInteger(ref.tip) || ref.tip < 0 || ref.tip >= branch.tips.length)
    return null
  const leaders = structuredClone(geometry.leaders)
  const tips = leaders[index].tips.filter((_, i) => i !== ref.tip)
  if (tips.length) leaders[index].tips = tips
  else leaders.splice(index, 1)
  return { ...geometry, leaders }
}

/**
 * `geometry` with the branch on `from` moved to side `to` with its knee at `knee` (a knee dragged
 * nearer another side, L4), its tips kept. Onto a side that has a branch already, the two merge:
 * the tips join that branch, which keeps its own knee. Null when `from` has no branch; `geometry`
 * itself when `from` is `to`.
 */
export function withLeaderBranchMoved<G extends PdfTextFrameGeometry>(
  geometry: G,
  from: PdfBoxSide,
  to: PdfBoxSide,
  knee: Point2,
): G | null {
  const index = geometry.leaders.findIndex((branch) => branch.side === from)
  if (index < 0) return null
  if (from === to) return geometry
  const leaders = structuredClone(geometry.leaders)
  const [moved] = leaders.splice(index, 1)
  const into = leaders.find((branch) => branch.side === to)
  if (into) into.tips.push(...moved.tips)
  else leaders.splice(index, 0, { side: to, knee: { x: knee.x, y: knee.y }, tips: moved.tips })
  return { ...geometry, leaders }
}

/**
 * The leader whose drawn line passes within `toleranceMm` of `point` (the nearest), or null: the
 * right-click's leader target (L7). The part a branch's tips share (side to knee) is the first
 * tip's.
 */
export function leaderAt(
  geometry: PdfTextFrameGeometry,
  point: Point2,
  toleranceMm: number,
): LeaderRef | null {
  let best: (LeaderRef & { distance: number }) | null = null
  for (const line of leaderLines(geometry))
    for (let i = 1; i < line.points.length; i++) {
      const distance = pointSegmentDistance(point, line.points[i - 1], line.points[i])
      if (distance <= toleranceMm && (!best || distance < best.distance - 1e-9))
        best = { side: line.side, tip: line.tipIndex, distance }
    }
  return best && { side: best.side, tip: best.tip }
}
