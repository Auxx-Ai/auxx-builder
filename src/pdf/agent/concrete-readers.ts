/**
 * The readers for concrete (follow-up D6), the pure parts: what `read_walls` and `read_footings`
 * (`./concrete-read-tools.ts`) make of what the drawing readers found. No document, no store; page
 * mm in, real mm and PDF points out.
 *
 * - **Walls.** Each wall centerline run of a plan (`../drawing/room-outputs.ts`: wall bodies joined
 *   into runs of one thickness, door openings bridged) with its thickness and length at the scale,
 *   and a height from the levels: the call's `height`, else two named levels' (base and top), else
 *   the plan's level up to the next level above (floor to floor: the wall may stop under a slab or
 *   a beam, so medium at best). Length × thickness × height gives a volume when the height is known
 *   (net of the door openings' length, not of their height).
 * - **Footings.** Each footing mark of the project: its schedule row (size: width, length, depth or
 *   a diameter) matched to its marks on the plans (`../drawing-index/elements.ts`), plus the plan
 *   marks of a footing schedule's family that no row lists. Rows with no plan mark and plan marks
 *   with no row are listed apart (`unmatched`).
 *
 * Confidence is C3's (`./review.ts`): `high | medium | low` with reasons, low readings kept and
 * counted in `needsReview`. The thresholds in `WALL_READING` are first guesses: tuning them needs
 * real drawings (follow-up A1).
 *
 * The tools (`./concrete-read-tools.ts`) page the lists with the shared helpers
 * (`../../agent/core/paging.ts`: `limit`, `cursor`, `nextCursor`, `total`, `truncated`).
 */
import { cappedList } from '../../agent/core/paging'
import type { Point2 } from '../../geometry/vec2'
import type { TagStack } from '../drawing/marks'
import { foldMark } from '../drawing/schedule'
import type { WallRun } from '../drawing/room-outputs'
import { countedTags, type DrawingElement } from '../drawing-index/elements'
import { mmToPt, pointToPt, round } from './define'
import { type Confidence, lowerOf, type Reviewed, reviewed } from './review'
import { scheduleSizeOf } from './schedule-conditions'

// ── Heights from levels ──────────────────────────────────────────────────────────────────────

/** A level of the project's list as the walls' heights read it (`ListedLevel`'s fields). */
export interface LevelLike {
  id: string
  name: string
  aliases: readonly string[]
  /** Its place from the lowest (0). */
  order: number
  elevations: readonly { discipline: string; elevationMm: number }[]
  /** What is in doubt about it (differing elevations, views in doubt). */
  checks: readonly string[]
}

/** A plan view as the level list places it (`LevelView`'s fields). */
export interface PlacedViewLike {
  documentId: string
  pageId: string
  boxMm: { minX: number; minY: number; maxX: number; maxY: number }
  levelId: string | null
  discipline: string | null
}

/** The height every wall of a read takes, with where it comes from. */
export interface WallHeight extends Reviewed {
  /** Real mm; null when no height was found. */
  heightMm: number | null
  from: 'input' | 'levels' | 'floor-to-floor' | null
  base?: { name: string; elevation: number }
  top?: { name: string; elevation: number }
}

const foldName = (name: string) => name.trim().replace(/\s+/g, ' ').toUpperCase()

/** The level `name` names (its name or an alias, case and spacing aside), or null. */
export function levelNamed<L extends LevelLike>(levels: readonly L[], name: string): L | null {
  const want = foldName(name)
  return (
    levels.find(
      (level) =>
        foldName(level.name) === want || level.aliases.some((alias) => foldName(alias) === want),
    ) ?? null
  )
}

/**
 * A level's elevation, mm: the discipline's (the plan's), else the structural one, else the first;
 * null when it has none.
 */
export function elevationOf(level: LevelLike, discipline: string | null): number | null {
  const of = (d: string | null) =>
    d ? level.elevations.find((e) => e.discipline === d)?.elevationMm : undefined
  return of(discipline) ?? of('structural') ?? level.elevations[0]?.elevationMm ?? null
}

/** The level of the smallest placed plan view on `pageId` holding `at` (page mm), or null. */
export function viewLevelAt(
  views: readonly PlacedViewLike[],
  documentId: string,
  pageId: string,
  at: Point2,
): { levelId: string; discipline: string | null } | null {
  let best: PlacedViewLike | null = null
  let bestArea = Infinity
  for (const view of views) {
    if (view.documentId !== documentId || view.pageId !== pageId || !view.levelId) continue
    const b = view.boxMm
    if (at.x < b.minX || at.x > b.maxX || at.y < b.minY || at.y > b.maxY) continue
    const area = (b.maxX - b.minX) * (b.maxY - b.minY)
    if (area < bestArea) {
      best = view
      bestArea = area
    }
  }
  return best ? { levelId: best.levelId!, discipline: best.discipline } : null
}

/**
 * The walls' height (see the file comment): `input` (mm) first, then `levels` (two level names),
 * then the plan's level `at` to the next one above. A refusal when a named level is not in the list.
 */
export function wallHeightOf(args: {
  input?: number
  levels?: { base: string; top: string }
  list: readonly LevelLike[]
  at?: { levelId: string; discipline: string | null } | null
}): WallHeight | string {
  if (args.input !== undefined)
    return { heightMm: Math.round(args.input), from: 'input', ...reviewed('high') }
  const list = [...args.list].sort((a, b) => a.order - b.order)
  const point = (level: LevelLike, discipline: string | null) => {
    const elevation = elevationOf(level, discipline)
    return elevation === null ? null : { name: level.name, elevation: Math.round(elevation) }
  }
  if (args.levels) {
    const base = levelNamed(list, args.levels.base)
    const top = levelNamed(list, args.levels.top)
    const missing = [!base && args.levels.base, !top && args.levels.top].filter(Boolean)
    if (missing.length)
      return `No level is named ${missing.map((name) => `“${name}”`).join(' or ')}. The project's levels: ${list.map((level) => level.name).join(', ') || 'none (analyze_document, project_levels)'}.`
    const discipline = args.at?.discipline ?? null
    const from = point(base!, discipline)
    const to = point(top!, discipline)
    if (!from || !to)
      return {
        heightMm: null,
        from: null,
        ...reviewed('low', ['level-without-elevation']),
      }
    const height = to.elevation - from.elevation
    if (height <= 0)
      return `${top!.name} (${to.elevation} mm) is not above ${base!.name} (${from.elevation} mm).`
    const doubt = base!.checks.length > 0 || top!.checks.length > 0
    return {
      heightMm: height,
      from: 'levels',
      base: from,
      top: to,
      ...reviewed(doubt ? 'medium' : 'high', [doubt && 'levels-in-doubt']),
    }
  }
  const here = args.at ? list.find((level) => level.id === args.at!.levelId) : undefined
  if (!here)
    return {
      heightMm: null,
      from: null,
      ...reviewed('low', [list.length ? 'plan-at-no-level' : 'no-levels']),
    }
  const discipline = args.at?.discipline ?? null
  const from = point(here, discipline)
  const above = list.find(
    (level) =>
      level.order > here.order &&
      from !== null &&
      (point(level, discipline)?.elevation ?? -Infinity) > from.elevation,
  )
  const to = above ? point(above, discipline) : null
  if (!from || !to)
    return {
      heightMm: null,
      from: null,
      ...(from ? { base: from } : {}),
      ...reviewed('low', [from ? 'no-level-above' : 'level-without-elevation']),
    }
  const doubt = here.checks.length > 0 || above!.checks.length > 0
  return {
    heightMm: to.elevation - from.elevation,
    from: 'floor-to-floor',
    base: from,
    top: to,
    ...reviewed(doubt ? 'low' : 'medium', ['floor-to-floor', doubt && 'levels-in-doubt']),
  }
}

// ── Walls ────────────────────────────────────────────────────────────────────────────────────

/** First guesses (tune on real drawings, A1). */
export const WALL_READING = Object.freeze({
  /** A run shorter than this many thicknesses is a jamb, a column or a tread, not a wall: low. */
  minLengthThicknesses: 2,
  /** A run shorter than this, real mm, is short: medium. */
  shortRunMm: 900,
  /** Thicker than this, real mm, is more likely a footing, a beam or two walls read as one: medium. */
  thickMm: 450,
})

/** A run as `read_walls` reads it: what `roomOutputs` gives. */
export type WallRunLike = Pick<
  WallRun,
  | 'points'
  | 'closed'
  | 'lengthRealMm'
  | 'openingLengthRealMm'
  | 'thicknessMm'
  | 'thicknessRealMm'
  | 'doors'
>

/** One wall run as `read_walls` lists it. */
export interface WallReading extends Reviewed {
  id: string
  /** The centerline, PDF points. */
  points: { x: number; y: number }[]
  closed: boolean
  /** Along the centerline, door openings included, real mm. */
  length: number
  /** Of which across door openings. */
  openingLength: number
  /** `length` less `openingLength`. */
  netLength: number
  thickness: number
  thicknessPt: number
  doors: number
  /** The read's height, real mm, or null. */
  height: number | null
  /** One face, net length × height, m². */
  faceAreaM2: number | null
  /** Net length × thickness × height, m³. */
  volumeM3: number | null
}

/** Why a run's own geometry is less than certain, and its level. */
function runReview(run: WallRunLike): Reviewed {
  const W = WALL_READING
  const stub = run.lengthRealMm < W.minLengthThicknesses * run.thicknessRealMm
  const short = run.lengthRealMm < W.shortRunMm
  const thick = run.thicknessRealMm > W.thickMm
  const level: Confidence = stub ? 'low' : short || thick ? 'medium' : 'high'
  return reviewed(level, [
    stub && 'shorter-than-twice-thickness',
    !stub && short && 'short-run',
    thick && 'thick-for-a-wall',
  ])
}

/**
 * The runs as `read_walls` lists them, longest first (ids `wall-1`… in that order), each with the
 * read's height and its confidence: the lower of its own and the height's (and medium at most when
 * the scale's sources disagree).
 */
export function wallReadings(
  runs: readonly WallRunLike[],
  height: WallHeight,
  scaleAgrees: boolean,
): WallReading[] {
  const sorted = [...runs].sort((a, b) => b.lengthRealMm - a.lengthRealMm)
  return sorted.map((run, i) => {
    const own = runReview(run)
    const scaleLevel: Confidence = scaleAgrees ? 'high' : 'medium'
    const level = lowerOf(lowerOf(own.confidence, height.confidence), scaleLevel)
    const length = Math.round(run.lengthRealMm)
    const openingLength = Math.round(run.openingLengthRealMm)
    const netLength = Math.max(0, length - openingLength)
    const thickness = Math.round(run.thicknessRealMm)
    const h = height.heightMm
    return {
      id: `wall-${i + 1}`,
      points: run.points.map(pointToPt),
      closed: run.closed,
      length,
      openingLength,
      netLength,
      thickness,
      thicknessPt: round(mmToPt(run.thicknessMm), 2),
      doors: run.doors,
      height: h,
      faceAreaM2: h === null ? null : round((netLength * h) / 1e6, 2),
      volumeM3: h === null ? null : round((netLength * thickness * h) / 1e9, 3),
      ...reviewed(level, [
        ...own.reasons,
        ...height.reasons,
        !scaleAgrees && 'scale-sources-disagree',
      ]),
    }
  })
}

/** The runs by thickness, thickest first: how many, their net length and volume. */
export function wallsByThickness(walls: readonly WallReading[]) {
  const groups = new Map<
    number,
    { thickness: number; runs: number; netLength: number; volumeM3: number | null }
  >()
  for (const wall of walls) {
    const group = groups.get(wall.thickness) ?? {
      thickness: wall.thickness,
      runs: 0,
      netLength: 0,
      volumeM3: wall.volumeM3 === null ? null : 0,
    }
    group.runs++
    group.netLength += wall.netLength
    if (group.volumeM3 !== null && wall.volumeM3 !== null)
      group.volumeM3 = round(group.volumeM3 + wall.volumeM3, 3)
    groups.set(wall.thickness, group)
  }
  return [...groups.values()].sort((a, b) => b.thickness - a.thickness)
}

// ── Footings ─────────────────────────────────────────────────────────────────────────────────

/** A plan mark of a footing schedule's family that no row lists (`unscheduled-tag` checks). */
export interface UnscheduledMark {
  mark: string
  documentId: string
  pageId: string | null
  atMm: Point2 | null
}

/** Where a footing mark is on a plan. */
export interface FootingPlace {
  documentId: string
  pageId: string
  sheet: string | null
  at: { x: number; y: number }
  /** RY7: the column type boxed over the tag (`C-A`), when its tag is a stack. */
  columnType?: string
  /** RY7: the top of footing elevation boxed under the tag, as written and in mm. */
  topOfFooting?: { text: string; elevationMm: number }
}

/** One footing mark as `read_footings` lists it. */
export interface FootingReading extends Reviewed {
  mark: string
  /** A schedule row and at least one plan mark. */
  matched: boolean
  schedule: {
    documentId: string
    pageId: string
    sheet: string | null
    title: string | null
    /** The row's index in the table (as read_table lists it). */
    row: number | null
    values: Record<string, string>
  } | null
  /** Real mm from the schedule; null when it gives none. */
  width: number | null
  length: number | null
  depth: number | null
  diameter: number | null
  sizeText: string | null
  /**
   * RY8: the schedule's size cell (its header and text) when it is filled but not read whole: the
   * sides it gives are partial or none.
   */
  sizeUnread?: { column: string; text: string }
  /** RY7: the top of footing elevations its stacked tags give, distinct, as written. */
  topsOfFooting?: string[]
  varies?: Record<string, string>
  /** Plan marks counted (the most at any one scale: a key plan is not counted twice). */
  planMarks: number
  places: FootingPlace[]
  /** Every place, when `places` lists only the first `FOOTING_PLACES` (C2: never silent). */
  placesTotal?: number
  /** The schedule's quantity, when it has one. */
  quantity?: number
  status: 'candidate' | 'agent' | 'confirmed' | 'unscheduled'
}

/** Places listed per footing at most (the count is `planMarks`). */
export const FOOTING_PLACES = 20

/**
 * The footings of the project (see the file comment), by mark: the footing elements (schedule rows
 * and element findings) and the unscheduled plan marks. `pageIds` keeps the marks tagged on those
 * pages (and their unscheduled marks); `marks` filters by mark.
 */
export function footingReadings(args: {
  elements: readonly DrawingElement[]
  unscheduled: readonly UnscheduledMark[]
  sheetOf: (documentId: string, pageId: string) => string | null
  pageIds?: ReadonlySet<string> | null
  marks?: readonly string[] | null
}): {
  footings: FootingReading[]
  unmatched: { rows: string[]; marks: (FootingPlace & { mark: string })[] }
} {
  const wanted = args.marks?.length ? new Set(args.marks.map(foldMark)) : null
  const onPages = (pageId: string | null) => !args.pageIds || (!!pageId && args.pageIds.has(pageId))
  const placeOf = (
    documentId: string,
    pageId: string,
    atMm: Point2,
    stack?: TagStack,
  ): FootingPlace => ({
    documentId,
    pageId,
    sheet: args.sheetOf(documentId, pageId),
    at: pointToPt(atMm),
    ...(stack?.above ? { columnType: stack.above } : {}),
    ...(stack?.elevation
      ? { topOfFooting: { text: stack.elevation.text, elevationMm: stack.elevation.mm } }
      : {}),
  })
  const footings: FootingReading[] = []
  const rowsWithoutMarks: string[] = []
  const known = new Set<string>()
  for (const element of args.elements) {
    if (element.elementKind !== 'footing') continue
    if (wanted && !wanted.has(foldMark(element.mark))) continue
    known.add(foldMark(element.mark))
    const occurrences = element.occurrences.filter((o) => onPages(o.pageId))
    const schedule = element.schedule
    if (args.pageIds && !occurrences.length) {
      if (schedule) rowsWithoutMarks.push(element.mark)
      continue
    }
    const row = schedule?.row ?? null
    const size = scheduleSizeOf(element)
    const round1 = (v: number | undefined) => (v === undefined ? null : Math.round(v))
    const diameter = size && size.sides.length === 1 && row?.diameterMm ? row.diameterMm : null
    const width = diameter ? null : round1(size?.sides[0])
    const length = diameter ? null : round1(size?.sides[1])
    const depth = round1(size?.heightMm)
    const counted = args.pageIds ? countedTags({ occurrences }) : countedTags(element)
    const planMarks = counted || occurrences.length
    const varies = row?.varies && Object.keys(row.varies).length ? row.varies : undefined
    const sizeUnread = row?.sizeUnread
    const tops = [
      ...new Set(occurrences.flatMap((o) => (o.stack?.elevation ? [o.stack.elevation.text] : []))),
    ]
    const level: Confidence =
      !schedule || !occurrences.length || !size
        ? 'low'
        : (!diameter && length === null) ||
            depth === null ||
            varies ||
            sizeUnread ||
            (element.quantity !== undefined && element.quantity !== planMarks)
          ? 'medium'
          : 'high'
    const confirmed = element.status === 'confirmed'
    if (schedule && !occurrences.length) rowsWithoutMarks.push(element.mark)
    footings.push({
      mark: element.mark,
      matched: !!schedule && occurrences.length > 0,
      schedule: schedule
        ? {
            documentId: schedule.documentId,
            pageId: schedule.pageId,
            sheet: args.sheetOf(schedule.documentId, schedule.pageId),
            title: schedule.title,
            row: row?.index ?? null,
            values: row?.values ?? {},
          }
        : null,
      width,
      length,
      depth,
      diameter: diameter ? Math.round(diameter) : null,
      sizeText: row?.size ?? null,
      ...(sizeUnread ? { sizeUnread } : {}),
      ...(tops.length ? { topsOfFooting: tops } : {}),
      ...(varies ? { varies } : {}),
      planMarks,
      // C2: the first FOOTING_PLACES, with placesTotal past it.
      ...cappedList('places', occurrences, FOOTING_PLACES, (o) =>
        placeOf(o.documentId, o.pageId, o.atMm, o.stack),
      ),
      ...(element.quantity !== undefined ? { quantity: element.quantity } : {}),
      status: element.status,
      ...reviewed(confirmed && level !== 'low' ? 'high' : level, [
        !schedule && 'no-schedule-row',
        !occurrences.length && 'no-plan-mark',
        schedule && !size && 'no-size',
        size && !diameter && length === null && 'size-partial',
        size && depth === null && 'no-depth',
        varies && 'size-varies',
        sizeUnread && 'size-unread',
        element.quantity !== undefined && element.quantity !== planMarks && 'count-differs',
      ]),
    })
  }
  // Plan marks with no row: one reading per mark, its places together.
  const loose = new Map<string, { mark: string; places: FootingPlace[] }>()
  const looseList: (FootingPlace & { mark: string })[] = []
  for (const tag of args.unscheduled) {
    if (!tag.pageId || !tag.atMm || !onPages(tag.pageId)) continue
    const key = foldMark(tag.mark)
    if (known.has(key) || (wanted && !wanted.has(key))) continue
    const place = placeOf(tag.documentId, tag.pageId, tag.atMm)
    looseList.push({ mark: tag.mark, ...place })
    const entry = loose.get(key) ?? { mark: tag.mark, places: [] }
    entry.places.push(place)
    loose.set(key, entry)
  }
  for (const { mark, places } of loose.values())
    footings.push({
      mark,
      matched: false,
      schedule: null,
      width: null,
      length: null,
      depth: null,
      diameter: null,
      sizeText: null,
      planMarks: places.length,
      ...cappedList('places', places, FOOTING_PLACES, (place) => place),
      status: 'unscheduled',
      ...reviewed('low', ['no-schedule-row']),
    })
  footings.sort((a, b) => a.mark.localeCompare(b.mark, undefined, { numeric: true }))
  return {
    footings,
    unmatched: {
      rows: rowsWithoutMarks.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      marks: looseList,
    },
  }
}
