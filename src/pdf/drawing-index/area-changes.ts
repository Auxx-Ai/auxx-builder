/**
 * Changes inside an area between levels: pure, project grid mm and page mm in, the stack's clouds
 * and an area's timeline out.
 *
 * - **The input is LG-6's clip** (`AreaClip`, `./level-stack.ts` `areaClips`): the area on one
 *   level's covering view in one discipline, its region in that view's page mm, the view's fit to
 *   the project grid and its quality, read here as `AreaLevelClip` (`levelClipsOf`: missing cells
 *   left out, unaligned ones listed and not compared).
 * - **Adjacent levels** (`areaLevelPairs`): per discipline the clips in level order, each with the
 *   one below; the transform from the lower view's page mm to the upper's is the lower fit then the
 *   inverse of the upper (as `viewToView`). A pair with an unaligned view is listed, not compared.
 * - **Visual, first** (LG7): Compare's linework diff (`../compare/diff.ts`) of the two pages
 *   through that transform, each page whited out past its region (`whiteOutside`), so only the
 *   area's ink is compared; each changed region a cloud on both levels' pages (`areaClouds`), in
 *   each page's mm, colored as Compare's (added on the upper level, removed from the lower).
 * - **Semantic, next** (`compareAreaLevels`, `areaTimeline`): what the drawing index reads inside
 *   the area on each level (`AreaLevelReading`: walls, slab outlines with their thickness, openings,
 *   steps, columns with their size), in grid mm, compared level to level: walls ending, starting,
 *   moved or thinner; the slab outline or thickness changed; openings and steps added or removed;
 *   columns that do not stack or change size. A change is named at the first level it shows on
 *   ("wall on D ends at L9": on L8, not on L9). The timeline runs the levels upward: runs with no
 *   change ("as below L1–L8"), each changed level with its changes, and the top ("ends at ROOF");
 *   every step has a place to go to (the level's view, a page point and the grid point).
 *
 * A kind of reading a level lacks (walls without linework, regions or shapes passes not run) is
 * not compared there: its absence is no change.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { distance, midpoint, type Point2, polygonArea } from '../../geometry/vec2'
import { formatLength } from '../../units/length'
import type { PdfCompareChange } from '../model/link'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import {
  applySheetTransform,
  composeSheetTransforms,
  invertSheetTransform,
} from '../project/sheet-links'
import type { CompareBoxMm, CompareRegion } from '../compare/diff'
import { pointsBox } from './point-box'
import { normalOf, type ProjectGridLine } from './project-grid'
import type { AreaClip } from './level-stack'
import type { FitTransform, ViewFit, ViewRef } from './view-fits'

/** Tolerances of the comparison, real mm unless named otherwise. */
export const AREA_CHANGES = Object.freeze({
  /** Two walls, steps or openings this far apart are one (a fit's residual and drawing slack). */
  sameMm: 150,
  /** A wall this far from its place below (and no farther than `movedMaxMm`) moved. */
  movedMaxMm: 900,
  /** Walls or steps within this angle are parallel, degrees. */
  parallelDeg: 5,
  /** Wall pieces in one line with gaps up to this (door openings, a break) are one wall. */
  wallGapMm: 1500,
  /** Walls whose thickness differs by more than this are thinner or thicker. */
  thicknessMm: 25,
  /** Parallel overlap of the shorter wall for two walls to be the same wall. */
  overlapShare: 0.5,
  /** A wall this close to a parallel gridline is "on" it. */
  onGridMm: 600,
  /** A column this far from one below stacks on it. */
  columnMm: 300,
  /** Column sides differing by more than this are a size change. */
  columnSizeMm: 12,
  /** An opening whose area differs from its match by this share changed. */
  openingAreaShare: 0.25,
  /** Slab coverage samples across the area's box, at most per side. */
  slabSamples: 80,
  /** A slab outline changed when this share of the area's samples differs, and at least `slabMinSamples`. */
  slabShare: 0.02,
  slabMinSamples: 4,
})

// ── The input: LG-6's clip ───────────────────────────────────────────────────────────────────

/**
 * LG-6's clip as compared here (`levelClipsOf` of an `AreaClip`): the area's clip on one level and
 * discipline (the level stack's cell). `regionMm` is
 * the area mapped onto the view (`gridToView`), `transform` the view's fit (page mm → project grid
 * mm, `ViewFit.transform`), null while the view is unaligned.
 */
export interface AreaLevelClip {
  level: { id: string; name: string; order: number }
  discipline: string
  view: ViewRef & { pageId: string; sheetNumber: string | null; title?: string | null }
  /** The area on the view's page, page mm (three points or more). */
  regionMm: Point2[]
  transform: FitTransform | null
  fitQuality: ViewFit['quality']
}

/**
 * LG-6's clips (`areaClips`) as the clips compared here: a cell with no view (`missing`) is left
 * out; an unaligned one keeps its view with no region and no transform (listed, not compared).
 */
export function levelClipsOf(clips: readonly AreaClip[]): AreaLevelClip[] {
  return clips.flatMap((clip) =>
    clip.view
      ? [
          {
            level: clip.level,
            discipline: clip.discipline,
            view: {
              documentId: clip.view.documentId,
              viewId: clip.view.viewId,
              pageId: clip.view.pageId,
              sheetNumber: clip.view.sheetNumber,
              title: clip.view.title,
            },
            regionMm: clip.status === 'aligned' && clip.regionMm ? clip.regionMm : [],
            transform: clip.status === 'aligned' ? clip.transform : null,
            fitQuality: clip.status === 'aligned' ? clip.fitQuality : null,
          },
        ]
      : [],
  )
}

/** The area's polygon in grid mm, as a stack names it. */
export interface AreaShape {
  name: string
  polygon: readonly Point2[]
}

const clipKey = (clip: Pick<AreaLevelClip, 'level' | 'discipline'>) =>
  `${clip.discipline}|${clip.level.id}`

/** A clip's place in the cloud and step lists: its discipline and level. */
export const areaClipKey = clipKey

/** Two adjacent levels of one discipline (see the file comment). */
export interface AreaLevelPair {
  discipline: string
  lower: AreaLevelClip
  upper: AreaLevelClip
  /** The lower view's page mm to the upper's; null when either view is unaligned. */
  lowerToUpperMm: FitTransform | null
  /** The worse of the two fits' qualities (null: unchecked or unaligned). */
  quality: ViewFit['quality']
}

/** The clips of each discipline in level order, each with the one below (see the file comment). */
export function areaLevelPairs(clips: readonly AreaLevelClip[]): AreaLevelPair[] {
  const out: AreaLevelPair[] = []
  for (const [discipline, list] of byDiscipline(clips)) {
    for (let i = 1; i < list.length; i++) {
      const lower = list[i - 1]
      const upper = list[i]
      const back = upper.transform && invertSheetTransform(upper.transform)
      const lowerToUpperMm =
        lower.transform && back ? composeSheetTransforms(lower.transform, back) : null
      const qualities = [lower.fitQuality, upper.fitQuality]
      out.push({
        discipline,
        lower,
        upper,
        lowerToUpperMm,
        quality: !lowerToUpperMm
          ? null
          : qualities.includes('poor')
            ? 'poor'
            : qualities.includes(null)
              ? null
              : 'good',
      })
    }
  }
  return out
}

/** The clips by discipline, each list in level order (one clip per level: the first kept). */
function byDiscipline(clips: readonly AreaLevelClip[]): Map<string, AreaLevelClip[]> {
  const out = new Map<string, AreaLevelClip[]>()
  const seen = new Set<string>()
  for (const clip of clips) {
    if (seen.has(clipKey(clip))) continue
    seen.add(clipKey(clip))
    const list = out.get(clip.discipline)
    if (list) list.push(clip)
    else out.set(clip.discipline, [clip])
  }
  for (const list of out.values()) list.sort((a, b) => a.level.order - b.level.order)
  return out
}

// ── Visual: the linework diff inside the area ────────────────────────────────────────────────

/**
 * A similarity affine as Compare's alignment (`PdfSimilarityTransform`); null for one with a
 * mirror or a skew (fits are similarities: no turn over).
 */
export function similarityOf(transform: FitTransform): PdfSimilarityTransform | null {
  const [a, b, c, d, e, f] = transform
  const scale = Math.hypot(a, b)
  if (!(scale > 0) || Math.abs(a - d) > 1e-6 * scale || Math.abs(b + c) > 1e-6 * scale) return null
  const deg = (Math.atan2(b, a) * 180) / Math.PI
  return { scale, rotationDeg: ((deg % 360) + 360) % 360, translateMm: { x: e, y: f } }
}

/** One page pair of the area's diff: the lower level's page as the older, the upper's the newer. */
export interface AreaDiffPair {
  pair: AreaLevelPair
  older: { documentId: string; pageId: string }
  newer: { documentId: string; pageId: string }
  transform: PdfSimilarityTransform
  olderClipMm: Point2[]
  newerClipMm: Point2[]
}

/**
 * The pairs to diff (`comparePdfPages`, one call per two files), with each page's clip; pairs
 * not aligned, or aligned by no similarity, are left out.
 */
export function areaDiffPairs(pairs: readonly AreaLevelPair[]): AreaDiffPair[] {
  return pairs.flatMap((pair) => {
    const transform = pair.lowerToUpperMm && similarityOf(pair.lowerToUpperMm)
    if (!transform) return []
    return [
      {
        pair,
        older: { documentId: pair.lower.view.documentId, pageId: pair.lower.view.pageId },
        newer: { documentId: pair.upper.view.documentId, pageId: pair.upper.view.pageId },
        transform,
        olderClipMm: pair.lower.regionMm,
        newerClipMm: pair.upper.regionMm,
      },
    ]
  })
}

/** A cloud of the visual diff on one level's page (see the file comment). */
export interface AreaCloud {
  /** The clip it is drawn on (`areaClipKey`). */
  clip: string
  levelId: string
  discipline: string
  documentId: string
  pageId: string
  /** Its side of the pair: the upper level (`newer`) or the lower (`older`). */
  side: 'upper' | 'lower'
  /** The other level of the pair. */
  otherLevelId: string
  change: PdfCompareChange
  /** The changed ink's bounds, page mm, within the region's box. */
  boxMm: CompareBoxMm
  /** The cloud's loop, page mm, counterclockwise (the box grown by Compare's cloud margin). */
  loopMm: Point2[]
  /** Compare's color of the change (`#rrggbb`). */
  color: string
}

/** `box` within `within`, or null when they do not meet. */
const clipBox = (box: CompareBoxMm, within: CompareBoxMm): CompareBoxMm | null => {
  const out = {
    minX: Math.max(box.minX, within.minX),
    minY: Math.max(box.minY, within.minY),
    maxX: Math.min(box.maxX, within.maxX),
    maxY: Math.min(box.maxY, within.maxY),
  }
  return out.minX <= out.maxX && out.minY <= out.maxY ? out : null
}

const changeColor = (change: PdfCompareChange) =>
  (change === 'added'
    ? PDF_COMPARE.addedColor
    : change === 'removed'
      ? PDF_COMPARE.removedColor
      : PDF_COMPARE.changedColor
  ).toLowerCase()

/** A box grown by `margin`, as a counterclockwise loop from its lower-left corner. */
const loopOf = (box: CompareBoxMm, margin: number): Point2[] => [
  { x: box.minX - margin, y: box.minY - margin },
  { x: box.maxX + margin, y: box.minY - margin },
  { x: box.maxX + margin, y: box.maxY + margin },
  { x: box.minX - margin, y: box.maxY + margin },
]

/**
 * Each changed region of a pair's diff (`diffBitmaps`, older the lower level) as a cloud on both
 * levels' pages, each box kept within its page's region box.
 */
export function areaClouds(
  pair: AreaLevelPair,
  regions: readonly CompareRegion[],
  marginMm: number = PDF_COMPARE.cloudMarginMm,
): AreaCloud[] {
  const out: AreaCloud[] = []
  const sides = [
    { side: 'upper' as const, clip: pair.upper, other: pair.lower, box: 'newerMm' as const },
    { side: 'lower' as const, clip: pair.lower, other: pair.upper, box: 'olderMm' as const },
  ]
  for (const region of regions)
    for (const { side, clip, other, box } of sides) {
      const kept = clipBox(region[box], pointsBox(clip.regionMm))
      if (!kept) continue
      out.push({
        clip: clipKey(clip),
        levelId: clip.level.id,
        discipline: clip.discipline,
        documentId: clip.view.documentId,
        pageId: clip.view.pageId,
        side,
        otherLevelId: other.level.id,
        change: region.change,
        boxMm: kept,
        loopMm: loopOf(kept, marginMm),
        color: changeColor(region.change),
      })
    }
  return out
}

// ── Semantic: what the index reads inside the area ───────────────────────────────────────────

/** A wall inside the area, grid mm: its centre line and thickness. */
export interface AreaWall {
  a: Point2
  b: Point2
  thicknessMm: number
}

/** A slab outline meeting the area, grid mm, with the thickness its callout gives. */
export interface AreaSlab {
  outline: Point2[]
  thicknessMm: number | null
  text: string | null
}

/** An opening inside the area, grid mm. */
export interface AreaOpening {
  outline: Point2[]
  text: string | null
}

/** A slab step inside the area, grid mm. */
export interface AreaStep {
  a: Point2
  b: Point2
  depthMm: number | null
}

/** A column inside the area, grid mm: its mark and size (the schedule's at the level, else drawn). */
export interface AreaColumn {
  at: Point2
  mark: string | null
  /** Sides, real mm (a round column: both its diameter); null when unknown. */
  widthMm: number | null
  depthMm: number | null
  /** The size as the schedule writes it ("24"x24""), when it gives it. */
  size: string | null
}

/** What one clip reads inside the area (`./area-readings.ts`), grid mm. */
export interface AreaLevelReading {
  clip: AreaLevelClip
  walls: AreaWall[]
  slabs: AreaSlab[]
  openings: AreaOpening[]
  steps: AreaStep[]
  columns: AreaColumn[]
  /** Which kinds were read at all (a kind not read is not compared). */
  read: { walls: boolean; regions: boolean; columns: boolean }
}

export type AreaChangeKind =
  | 'wall-ends'
  | 'wall-starts'
  | 'wall-moved'
  | 'wall-thinner'
  | 'wall-thicker'
  | 'slab-outline'
  | 'slab-thickness'
  | 'opening-added'
  | 'opening-removed'
  | 'opening-changed'
  | 'step-added'
  | 'step-removed'
  | 'column-stops'
  | 'column-starts'
  | 'column-size'

/** One change between a level and the one below, named at the upper level. */
export interface AreaChange {
  kind: AreaChangeKind
  /** "wall on D ends", "opening added", "column C3 at D/5 24″×24″ → 18″×18″". */
  text: string
  /** Where it is, grid mm. */
  gridMm: Point2
}

/** The project grid's lines (`ProjectGrid`), to name places by. */
export interface AreaGrid {
  families: readonly { angleDeg: number; lines: readonly ProjectGridLine[] }[]
}

const T = AREA_CHANGES

const dirDeg = (a: Point2, b: Point2) => {
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  return ((deg % 180) + 180) % 180
}
/** Directions apart, degrees in [0, 90]. */
const angleApart = (a: number, b: number) => {
  const d = Math.abs(a - b) % 180
  return Math.min(d, 180 - d)
}

/**
 * A length in words as the set's drawings write thicknesses and sizes: inches to 1/8″ under 3′
 * ("10″", "11 3/4″", "24″"), feet and inches above.
 */
export function lengthText(mm: number): string {
  const eighths = Math.round((mm / 25.4) * 8)
  if (eighths >= 36 * 8)
    return formatLength(mm, 'imperial', { notation: 'marks', imperialDenominator: 8 })
  const whole = Math.floor(eighths / 8)
  let rest = eighths % 8
  let denominator = 8
  while (rest && rest % 2 === 0) {
    rest /= 2
    denominator /= 2
  }
  const fraction = rest ? `${rest}/${denominator}` : ''
  return `${[whole || (fraction ? '' : '0'), fraction].filter(Boolean).join(' ')}″`
}

/** A point inside `polygon` (even-odd). */
function inside(p: Point2, polygon: readonly Point2[]): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

const centroidOf = (points: readonly Point2[]): Point2 => {
  const n = points.length || 1
  return {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
  }
}

/** Gridline names, letters first ("D/5"). */
const spotText = (names: readonly string[]) =>
  [...names].sort((a, b) => Number(/^\d/.test(a)) - Number(/^\d/.test(b))).join('/')

/** The grid spot nearest `p` ("D/5"), or a family's line alone, or null without a grid. */
export function gridSpotOf(grid: AreaGrid | null, p: Point2): string | null {
  if (!grid) return null
  const names: string[] = []
  for (const family of grid.families) {
    const n = normalOf(family.angleDeg)
    const offset = n.x * p.x + n.y * p.y
    let best: ProjectGridLine | null = null
    for (const line of family.lines)
      if (!best || Math.abs(line.offsetMm - offset) < Math.abs(best.offsetMm - offset)) best = line
    if (best) names.push(best.name)
    if (names.length === 2) break
  }
  return names.length ? spotText(names) : null
}

/** Where `p` is in words: "D/5", else its grid mm in metres. */
const spotOrMetres = (grid: AreaGrid | null, p: Point2) =>
  gridSpotOf(grid, p) ?? `${(p.x / 1000).toFixed(1)} m, ${(p.y / 1000).toFixed(1)} m`

/** "at D/5" (a column, a wall off the grid's lines). */
const placeText = (grid: AreaGrid | null, p: Point2) => `at ${spotOrMetres(grid, p)}`

/** "(D/5)" (an opening, a step: "opening added (D/5) at L10"). */
const placeNote = (grid: AreaGrid | null, p: Point2) => `(${spotOrMetres(grid, p)})`

/** A wall in words: "wall on D" (a parallel gridline within `onGridMm`), else "wall at D/5". */
export function wallText(grid: AreaGrid | null, wall: Pick<AreaWall, 'a' | 'b'>): string {
  const centre = midpoint(wall.a, wall.b)
  const deg = dirDeg(wall.a, wall.b)
  let best: { name: string; off: number } | null = null
  for (const family of grid?.families ?? []) {
    if (angleApart(family.angleDeg, deg) > T.parallelDeg) continue
    const n = normalOf(family.angleDeg)
    const offset = n.x * centre.x + n.y * centre.y
    for (const line of family.lines) {
      const off = Math.abs(line.offsetMm - offset)
      if (off <= T.onGridMm && (!best || off < best.off)) best = { name: line.name, off }
    }
  }
  return best ? `wall on ${best.name}` : `wall ${placeText(grid, centre)}`
}

/** A wall's frame: its unit direction, the offset of its line, its extent along it. */
function wallFrame(wall: AreaWall) {
  const length = distance(wall.a, wall.b) || 1
  const u = { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length }
  const n = { x: -u.y, y: u.x }
  const along = (p: Point2) => u.x * p.x + u.y * p.y
  const t0 = along(wall.a)
  const t1 = along(wall.b)
  return {
    u,
    n,
    offset: n.x * wall.a.x + n.y * wall.a.y,
    from: Math.min(t0, t1),
    to: Math.max(t0, t1),
    deg: dirDeg(wall.a, wall.b),
  }
}

/**
 * Wall pieces in one line (parallel, within `sameMm` of one line, of one thickness, gaps up to
 * `wallGapMm`) joined into walls: a wall drawn in pieces between doors is one wall.
 */
export function joinWalls(walls: readonly AreaWall[]): AreaWall[] {
  const pieces = walls.map((wall) => ({ wall, frame: wallFrame(wall) }))
  pieces.sort((p, q) => q.frame.to - q.frame.from - (p.frame.to - p.frame.from))
  const used = new Array<boolean>(pieces.length).fill(false)
  const out: AreaWall[] = []
  for (let i = 0; i < pieces.length; i++) {
    if (used[i]) continue
    used[i] = true
    const base = pieces[i].frame
    let from = base.from
    let to = base.to
    let thickness = pieces[i].wall.thicknessMm
    let grew = true
    while (grew) {
      grew = false
      for (let j = 0; j < pieces.length; j++) {
        if (used[j]) continue
        const other = pieces[j]
        if (angleApart(other.frame.deg, base.deg) > T.parallelDeg) continue
        const c = midpoint(other.wall.a, other.wall.b)
        if (Math.abs(base.n.x * c.x + base.n.y * c.y - base.offset) > T.sameMm) continue
        if (Math.abs(other.wall.thicknessMm - thickness) > T.thicknessMm) continue
        const ta = base.u.x * other.wall.a.x + base.u.y * other.wall.a.y
        const tb = base.u.x * other.wall.b.x + base.u.y * other.wall.b.y
        const oFrom = Math.min(ta, tb)
        const oTo = Math.max(ta, tb)
        if (oFrom > to + T.wallGapMm || oTo < from - T.wallGapMm) continue
        used[j] = true
        grew = true
        thickness = Math.max(thickness, other.wall.thicknessMm)
        from = Math.min(from, oFrom)
        to = Math.max(to, oTo)
      }
    }
    const at = (t: number): Point2 => ({
      x: base.u.x * t + base.n.x * base.offset,
      y: base.u.y * t + base.n.y * base.offset,
    })
    out.push({ a: at(from), b: at(to), thicknessMm: thickness })
  }
  return out
}

/** How `upper` relates to `lower`: same line, moved by some mm, or not the same wall. */
function wallMatch(lower: AreaWall, upper: AreaWall): { offsetMm: number } | null {
  const f = wallFrame(lower)
  const g = wallFrame(upper)
  if (angleApart(f.deg, g.deg) > T.parallelDeg) return null
  const c = midpoint(upper.a, upper.b)
  const offsetMm = Math.abs(f.n.x * c.x + f.n.y * c.y - f.offset)
  if (offsetMm > T.movedMaxMm) return null
  const ta = f.u.x * upper.a.x + f.u.y * upper.a.y
  const tb = f.u.x * upper.b.x + f.u.y * upper.b.y
  const overlap = Math.min(f.to, Math.max(ta, tb)) - Math.max(f.from, Math.min(ta, tb))
  const shorter = Math.min(f.to - f.from, g.to - g.from)
  return overlap >= T.overlapShare * shorter ? { offsetMm } : null
}

/** Pairs of `lower` and `upper` items, nearest first, each item used once; the rest unmatched. */
function matchItems<A, B>(
  lower: readonly A[],
  upper: readonly B[],
  score: (a: A, b: B) => number | null,
): { pairs: [A, B][]; lowerOnly: A[]; upperOnly: B[] } {
  const candidates: { i: number; j: number; s: number }[] = []
  lower.forEach((a, i) =>
    upper.forEach((b, j) => {
      const s = score(a, b)
      if (s !== null) candidates.push({ i, j, s })
    }),
  )
  candidates.sort((p, q) => p.s - q.s)
  const usedL = new Set<number>()
  const usedU = new Set<number>()
  const pairs: [A, B][] = []
  for (const { i, j } of candidates) {
    if (usedL.has(i) || usedU.has(j)) continue
    usedL.add(i)
    usedU.add(j)
    pairs.push([lower[i], upper[j]])
  }
  return {
    pairs,
    lowerOnly: lower.filter((_, i) => !usedL.has(i)),
    upperOnly: upper.filter((_, j) => !usedU.has(j)),
  }
}

/** The walls' changes from `lower` to `upper`. */
function wallChanges(
  grid: AreaGrid | null,
  lower: readonly AreaWall[],
  upper: readonly AreaWall[],
): AreaChange[] {
  const out: AreaChange[] = []
  const { pairs, lowerOnly, upperOnly } = matchItems(
    joinWalls(lower),
    joinWalls(upper),
    (a, b) => wallMatch(a, b)?.offsetMm ?? null,
  )
  for (const wall of lowerOnly)
    out.push({
      kind: 'wall-ends',
      text: `${wallText(grid, wall)} ends`,
      gridMm: midpoint(wall.a, wall.b),
    })
  for (const wall of upperOnly)
    out.push({
      kind: 'wall-starts',
      text: `${wallText(grid, wall)} starts`,
      gridMm: midpoint(wall.a, wall.b),
    })
  for (const [below, above] of pairs) {
    const at = midpoint(above.a, above.b)
    const moved = wallMatch(below, above)!.offsetMm
    if (moved > T.sameMm)
      out.push({
        kind: 'wall-moved',
        text: `${wallText(grid, below)} moves ${lengthText(moved)}`,
        gridMm: at,
      })
    const change = above.thicknessMm - below.thicknessMm
    if (Math.abs(change) > T.thicknessMm)
      out.push({
        kind: change < 0 ? 'wall-thinner' : 'wall-thicker',
        text: `${wallText(grid, above)} ${change < 0 ? 'thinner' : 'thicker'} (${lengthText(below.thicknessMm)} → ${lengthText(above.thicknessMm)})`,
        gridMm: at,
      })
  }
  return out
}

/** The area's sample points (a grid over its box, those inside it) and each sample's area, mm². */
function areaSamples(area: readonly Point2[]): { points: Point2[]; cellMm2: number } {
  const box = pointsBox(area)
  const step = Math.max(box.maxX - box.minX, box.maxY - box.minY) / T.slabSamples || 1
  const points: Point2[] = []
  for (let y = box.minY + step / 2; y < box.maxY; y += step)
    for (let x = box.minX + step / 2; x < box.maxX; x += step)
      if (inside({ x, y }, area)) points.push({ x, y })
  return { points, cellMm2: step * step }
}

/** The slab at `p`: the smallest outline holding it (a stepped part inside a slab), or null. */
function slabAt(slabs: readonly AreaSlab[], p: Point2): AreaSlab | null {
  let best: AreaSlab | null = null
  let bestArea = Number.POSITIVE_INFINITY
  for (const slab of slabs) {
    if (!inside(p, slab.outline)) continue
    const area = polygonArea(slab.outline)
    if (area < bestArea) {
      best = slab
      bestArea = area
    }
  }
  return best
}

/** The slabs' changes inside the area: outline (coverage) and thickness, by samples. */
function slabChanges(
  area: readonly Point2[],
  lower: readonly AreaSlab[],
  upper: readonly AreaSlab[],
): AreaChange[] {
  if (!lower.length && !upper.length) return []
  const { points, cellMm2 } = areaSamples(area)
  if (!points.length) return []
  const gained: Point2[] = []
  const lost: Point2[] = []
  const thicker: Point2[] = []
  const thinner: Point2[] = []
  const thicknesses = new Map<string, number>()
  for (const p of points) {
    const below = slabAt(lower, p)
    const above = slabAt(upper, p)
    if (!below && above) gained.push(p)
    else if (below && !above) lost.push(p)
    else if (below && above && below.thicknessMm !== null && above.thicknessMm !== null) {
      const d = above.thicknessMm - below.thicknessMm
      if (Math.abs(d) <= 1) continue
      ;(d > 0 ? thicker : thinner).push(p)
      const key = `${below.thicknessMm}|${above.thicknessMm}`
      thicknesses.set(key, (thicknesses.get(key) ?? 0) + 1)
    }
  }
  const out: AreaChange[] = []
  const enough = (count: number) =>
    count >= T.slabMinSamples && count >= T.slabShare * points.length
  const m2 = (count: number) => `${((count * cellMm2) / 1e6).toFixed(1)} m²`
  if (enough(gained.length + lost.length)) {
    const parts = [
      ...(gained.length ? [`${m2(gained.length)} more`] : []),
      ...(lost.length ? [`${m2(lost.length)} less`] : []),
    ]
    out.push({
      kind: 'slab-outline',
      text: `slab outline changed (${parts.join(', ')})`,
      gridMm: centroidOf([...gained, ...lost]),
    })
  }
  if (enough(thicker.length + thinner.length)) {
    const [key] = [...thicknesses.entries()].sort((a, b) => b[1] - a[1])[0]
    const [from, to] = key.split('|').map(Number)
    out.push({
      kind: 'slab-thickness',
      text: `slab ${lengthText(from)} → ${lengthText(to)}`,
      gridMm: centroidOf([...thicker, ...thinner]),
    })
  }
  return out
}

/** The openings' changes: added, removed, or a different size in the same place. */
function openingChanges(
  grid: AreaGrid | null,
  lower: readonly AreaOpening[],
  upper: readonly AreaOpening[],
): AreaChange[] {
  const placed = (opening: AreaOpening) => ({
    at: centroidOf(opening.outline),
    area: polygonArea(opening.outline),
  })
  const { pairs, lowerOnly, upperOnly } = matchItems(
    lower.map(placed),
    upper.map(placed),
    (a, b) => {
      const d = distance(a.at, b.at)
      const reach = Math.max(T.sameMm * 2, Math.sqrt(Math.max(a.area, b.area)) / 2)
      return d <= reach ? d : null
    },
  )
  return [
    ...upperOnly.map((o) => ({
      kind: 'opening-added' as const,
      text: `opening added ${placeNote(grid, o.at)}`,
      gridMm: o.at,
    })),
    ...lowerOnly.map((o) => ({
      kind: 'opening-removed' as const,
      text: `opening ${placeNote(grid, o.at)} closed`,
      gridMm: o.at,
    })),
    ...pairs.flatMap(([a, b]) =>
      Math.abs(b.area - a.area) > T.openingAreaShare * Math.max(a.area, b.area)
        ? [
            {
              kind: 'opening-changed' as const,
              text: `opening ${placeNote(grid, b.at)} ${b.area > a.area ? 'larger' : 'smaller'}`,
              gridMm: b.at,
            },
          ]
        : [],
    ),
  ]
}

/** The steps' changes: added or removed. */
function stepChanges(
  grid: AreaGrid | null,
  lower: readonly AreaStep[],
  upper: readonly AreaStep[],
): AreaChange[] {
  const { lowerOnly, upperOnly } = matchItems(lower, upper, (a, b) => {
    if (angleApart(dirDeg(a.a, a.b), dirDeg(b.a, b.b)) > T.parallelDeg) return null
    const d = distance(midpoint(a.a, a.b), midpoint(b.a, b.b))
    return d <= Math.max(T.sameMm * 2, distance(a.a, a.b) / 2) ? d : null
  })
  return [
    ...upperOnly.map((s) => ({
      kind: 'step-added' as const,
      text: `step added ${placeNote(grid, midpoint(s.a, s.b))}`,
      gridMm: midpoint(s.a, s.b),
    })),
    ...lowerOnly.map((s) => ({
      kind: 'step-removed' as const,
      text: `step ${placeNote(grid, midpoint(s.a, s.b))} gone`,
      gridMm: midpoint(s.a, s.b),
    })),
  ]
}

const columnName = (grid: AreaGrid | null, column: AreaColumn) =>
  `column${column.mark ? ` ${column.mark}` : ''} ${placeText(grid, column.at)}`

const sizeText = (column: AreaColumn) =>
  column.size ??
  (column.widthMm !== null && column.depthMm !== null
    ? column.widthMm === column.depthMm
      ? `${lengthText(column.widthMm)}`
      : `${lengthText(column.widthMm)}×${lengthText(column.depthMm)}`
    : '?')

/** The columns' changes: not stacking (stopping or starting) and size changes. */
function columnChanges(
  grid: AreaGrid | null,
  lower: readonly AreaColumn[],
  upper: readonly AreaColumn[],
): AreaChange[] {
  const { pairs, lowerOnly, upperOnly } = matchItems(lower, upper, (a, b) => {
    const d = distance(a.at, b.at)
    return d <= T.columnMm ? d : null
  })
  const sides = (c: AreaColumn) =>
    c.widthMm !== null && c.depthMm !== null
      ? [Math.min(c.widthMm, c.depthMm), Math.max(c.widthMm, c.depthMm)]
      : null
  return [
    ...lowerOnly.map((c) => ({
      kind: 'column-stops' as const,
      text: `${columnName(grid, c)} stops`,
      gridMm: c.at,
    })),
    ...upperOnly.map((c) => ({
      kind: 'column-starts' as const,
      text: `${columnName(grid, c)} starts (not on one below)`,
      gridMm: c.at,
    })),
    ...pairs.flatMap(([a, b]) => {
      const s = sides(a)
      const t = sides(b)
      const differs =
        s && t
          ? Math.abs(s[0] - t[0]) > T.columnSizeMm || Math.abs(s[1] - t[1]) > T.columnSizeMm
          : !!a.size && !!b.size && a.size !== b.size
      return differs
        ? [
            {
              kind: 'column-size' as const,
              text: `${columnName(grid, b)} ${sizeText(a)} → ${sizeText(b)}`,
              gridMm: b.at,
            },
          ]
        : []
    }),
  ]
}

/**
 * What changed inside `area` (grid mm) from the level below (`lower`) to `upper`, kinds read on
 * both levels only (see the file comment).
 */
export function compareAreaLevels(
  area: readonly Point2[],
  lower: AreaLevelReading,
  upper: AreaLevelReading,
  grid: AreaGrid | null = null,
): AreaChange[] {
  return [
    ...(lower.read.walls && upper.read.walls ? wallChanges(grid, lower.walls, upper.walls) : []),
    ...(lower.read.regions && upper.read.regions
      ? [
          ...slabChanges(area, lower.slabs, upper.slabs),
          ...openingChanges(grid, lower.openings, upper.openings),
          ...stepChanges(grid, lower.steps, upper.steps),
        ]
      : []),
    ...(lower.read.columns && upper.read.columns
      ? columnChanges(grid, lower.columns, upper.columns)
      : []),
  ]
}

// ── The timeline ─────────────────────────────────────────────────────────────────────────────

/** Where a step goes: its level's view, the page point (page mm) and the grid point. */
export interface AreaGoTo {
  levelId: string
  documentId: string
  pageId: string
  viewId: string
  sheetNumber: string | null
  pageMm: Point2
  gridMm: Point2
}

export interface AreaTimelineStep {
  /**
   * `same`: levels with no change from the one below (`fromLevel` to `level`); `changes`: the level
   * where `changes` show; `unaligned`: a level not compared (its or the lower view unaligned);
   * `top`: the highest level of the area (with `fromLevel` when the levels from it are as below).
   */
  kind: 'same' | 'changes' | 'unaligned' | 'top'
  /** The step's level (a `same` run's last). */
  level: { id: string; name: string }
  /** A `same` run's first level (a `top` step's, when it ends one). */
  fromLevel?: { id: string; name: string }
  changes: AreaChange[]
  /** "as below L1–L8", "wall on D ends at L9", "ends at ROOF". */
  text: string
  goTo: AreaGoTo | null
}

/** One discipline's timeline of an area. */
export interface AreaTimeline {
  area: string
  discipline: string
  steps: AreaTimelineStep[]
  /** "Core: as below L1–L8, wall on D ends at L9, opening added at L10, ends at ROOF". */
  text: string
}

const levelOf = (clip: AreaLevelClip) => ({ id: clip.level.id, name: clip.level.name })

/** The place of `gridMm` on `clip`'s view, or null while it is unaligned. */
export function goToOf(clip: AreaLevelClip, gridMm: Point2): AreaGoTo | null {
  const back = clip.transform && invertSheetTransform(clip.transform)
  if (!back) return null
  return {
    levelId: clip.level.id,
    documentId: clip.view.documentId,
    pageId: clip.view.pageId,
    viewId: clip.view.viewId,
    sheetNumber: clip.view.sheetNumber,
    pageMm: applySheetTransform(back, gridMm),
    gridMm,
  }
}

/**
 * The timelines of `area` (one per discipline) from each clip's reading (see the file comment),
 * the levels upward. `readings` may come in any order; one reading per level and discipline.
 */
export function areaTimeline(
  area: AreaShape,
  readings: readonly AreaLevelReading[],
  grid: AreaGrid | null = null,
): AreaTimeline[] {
  const byClip = new Map(readings.map((reading) => [clipKey(reading.clip), reading]))
  const centre = centroidOf(area.polygon)
  const out: AreaTimeline[] = []
  for (const [discipline, clips] of byDiscipline(readings.map((reading) => reading.clip))) {
    const steps: AreaTimelineStep[] = []
    let runFrom = clips[0]
    let runTo = clips[0]
    const closeRun = () => {
      if (runFrom === runTo) return
      steps.push({
        kind: 'same',
        level: levelOf(runTo),
        fromLevel: levelOf(runFrom),
        changes: [],
        text: `as below ${runFrom.level.name}–${runTo.level.name}`,
        goTo: goToOf(runFrom, centre),
      })
    }
    for (let i = 1; i < clips.length; i++) {
      const lower = clips[i - 1]
      const upper = clips[i]
      if (!lower.transform || !upper.transform) {
        closeRun()
        const unaligned = !upper.transform ? upper : lower
        steps.push({
          kind: 'unaligned',
          level: levelOf(upper),
          changes: [],
          text: `${upper.level.name} not compared (${unaligned.view.sheetNumber ?? unaligned.level.name} unaligned)`,
          goTo: null,
        })
        runFrom = upper
        runTo = upper
        continue
      }
      const changes = compareAreaLevels(
        area.polygon,
        byClip.get(clipKey(lower))!,
        byClip.get(clipKey(upper))!,
        grid,
      )
      if (!changes.length) {
        runTo = upper
        continue
      }
      closeRun()
      steps.push({
        kind: 'changes',
        level: levelOf(upper),
        changes,
        text: `${changes.map((change) => change.text).join(', ')} at ${upper.level.name}`,
        goTo: goToOf(upper, changes[0].gridMm),
      })
      runFrom = upper
      runTo = upper
    }
    // The last run after a change reads as the top's ("…, opening added at L10, ends at ROOF");
    // a stack with no change at all keeps its run ("as below L1–L8, ends at L8").
    if (runFrom === clips[0]) {
      closeRun()
      runFrom = runTo
    }
    const top = clips[clips.length - 1]
    steps.push({
      kind: 'top',
      level: levelOf(top),
      ...(runFrom !== top && { fromLevel: levelOf(runFrom) }),
      changes: [],
      text: `ends at ${top.level.name}`,
      goTo: goToOf(top, centre),
    })
    out.push({
      area: area.name,
      discipline,
      steps,
      text: `${area.name}: ${steps.map((step) => step.text).join(', ')}`,
    })
  }
  return out
}
