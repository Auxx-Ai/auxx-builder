/**
 * The line tools across the seams of a stitched plan: Join, Trim/Extend, Split, Offset, Fillet and
 * Align on markups of several sheets, or on a linked item's pieces, as one drawing.
 *
 * The edit runs on a working copy of the document read in the frame page's mm (the active sheet):
 * each linked item it reads is joined in grid mm into one markup there (as Reshape does,
 * pdf-stitch-view.md choice 13: the `recutSeam*` joins, read into one cell that holds everything),
 * and each other markup it reads on another sheet is carried there through the grid. The tool runs
 * unchanged on that copy. Its mutation is then run on the real document between the same
 * preparation and a restore, in one commit:
 *
 * - a joined item, or a takeoff the edit changed or made, is cut again by the plan, its records
 *   reused sheet by sheet (ids, comments and creation dates stay); left on one sheet it loses its
 *   link, across several it keeps (or gets) one `seamItemId`;
 * - an ordinary markup carried from another sheet that changed goes back to its sheet, whole
 *   (STS5); one that did not change is put back as it was, as is an item read but not changed.
 *
 * With Stitch off nothing here runs, and the tools keep their one-page rules and refusals.
 */
import { applyPoint, type Transform2D } from '../../editor/actions/transform'
import { type Point2, pointRingsDistance, pointSegmentDistance } from '../../geometry/vec2'
import { SketchEditError } from '../../geometry/sketch'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  markupCommandId,
  markupCommandTime,
  type MarkupCommandOptions,
  putMarkup,
  transformedMarkup,
} from '../commands/markups'
import { cutShape, isSeamCut, seamCutRefusal } from '../commands/seam-items'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { pointInPolygon } from '../model/polygon'
import {
  isSeamCutKind,
  recutSeamLength,
  recutSeamPath,
  recutSeamRegion,
  SEAM_CUT,
  type SeamCell,
  type SeamFrame,
} from '../takeoff/seam-cut'
import type { PdfLinePick } from './line-pick'
import { pdfMarkupLinePicksAt } from './line-pick'
import { markupLineChains } from './line-kinds'
import { type MarkupModifyStitch, seamCellOfPage, seamPageToPage } from './stitch-modify'

/** What the stitched edit is told: the document, its stitch (if any) and its ids. */
export interface LineStitchContext {
  document: PdfDocument
  commandOptions?: MarkupCommandOptions
  stitch?: MarkupModifyStitch | null
}

/** An edit as the line tools commit it. */
export interface LineStitchEdit {
  mutation: HistoryMutation<PdfDocument>
  selectIds: readonly string[]
}

/** How far a re-pick on a joined item looks for the picked point, frame page mm. */
const REPICK_MM = 0.05

const inPlan = (frame: SeamFrame, pageId: string) => !!seamCellOfPage(frame, pageId)

/** Whether `stitch` holds every one of `pageIds` (false without a stitch). */
export function stitchHoldsPages(
  stitch: MarkupModifyStitch | null | undefined,
  pageIds: Iterable<string>,
): boolean {
  if (!stitch || !inPlan(stitch.frame, stitch.pageId)) return false
  for (const pageId of pageIds) if (!inPlan(stitch.frame, pageId)) return false
  return true
}

/** Whether markups `a` and `b` are pieces of one linked item. */
export function sameSeamItem(document: PdfDocument, a: string, b: string): boolean {
  const item = (id: string) => document.records.markups.find((m) => m.id === id)?.seamItemId
  const first = item(a)
  return !!first && first === item(b)
}

const piecesOf = (document: PdfDocument, itemId: string) =>
  document.records.markups.filter((markup) => markup.seamItemId === itemId)

/**
 * Whether an edit reading `ids` and `picks` needs the stitched path: Stitch on, every page in the
 * plan, and either more than one page or a linked item of more than one piece.
 */
export function needsLineStitch(
  context: LineStitchContext,
  ids: readonly string[],
  picks: readonly PdfLinePick[] = [],
): boolean {
  const { stitch, document } = context
  if (!stitch) return false
  const markups = ids.flatMap((id) => document.records.markups.find((m) => m.id === id) ?? [])
  const pages = new Set([...picks.map((pick) => pick.pageId), ...markups.map((m) => m.pageId)])
  const linked = markups.some((m) => m.seamItemId && piecesOf(document, m.seamItemId).length > 1)
  for (const markup of markups)
    if (markup.seamItemId)
      for (const piece of piecesOf(document, markup.seamItemId)) pages.add(piece.pageId)
  if (!stitchHoldsPages(stitch, pages)) return false
  return pages.size > 1 || linked
}

// ── Preparation ──────────────────────────────────────────────────────────────────────────────

interface JoinedItem {
  itemId: string
  /** The working record's id: the piece on the frame page, else the first piece. */
  recordId: string
  /** The pieces as they were. */
  pieces: PdfMarkup[]
}

interface Prepared {
  joined: JoinedItem[]
  /** Ordinary markups carried onto the frame page, as they were. */
  carried: PdfMarkup[]
}

/** The cell a piece lies in: the one on its page, of two the one around its first point. */
function cellOfPiece(frame: SeamFrame, markup: PdfMarkup): SeamCell | null {
  const cells = frame.cells.filter((cell) => cell.pageId === markup.pageId)
  if (cells.length < 2) return cells[0] ?? null
  const geometry = markup.geometry as { loops?: Point2[][]; points?: Point2[]; a?: Point2 }
  const first = geometry.loops?.[0]?.[0] ?? geometry.points?.[0] ?? geometry.a
  if (!first) return cells[0]
  return (
    cells.find((cell) => pointInPolygon(cell.toGrid(first), [...cell.polygon]) !== 'outside') ??
    cells[0]
  )
}

/** `cell` grown to hold the whole plan and far around it, so a join is never cut. */
function wholeCell(frame: SeamFrame, cell: SeamCell): SeamCell {
  const points = frame.cells.flatMap((each) => each.polygon)
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [minX, maxX] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0]
  const [minY, maxY] = ys.length ? [Math.min(...ys), Math.max(...ys)] : [0, 0]
  const pad = Math.max(maxX - minX, maxY - minY, 1e5) * 10
  return {
    ...cell,
    polygon: [
      { x: minX - pad, y: minY - pad },
      { x: maxX + pad, y: minY - pad },
      { x: maxX + pad, y: maxY + pad },
      { x: minX - pad, y: maxY + pad },
    ],
    holes: [],
  }
}

/** The pieces joined in grid mm and read in the frame cell's page mm, or null. */
function joinedGeometry(
  frame: SeamFrame,
  frameCell: SeamCell,
  pieces: readonly PdfMarkup[],
): PdfMarkup['geometry'] | null {
  const located = pieces.map((markup) => ({ markup, cell: cellOfPiece(frame, markup) }))
  if (located.some((each) => !each.cell)) return null
  const one: SeamFrame = { ...frame, cells: [wholeCell(frame, frameCell)] }
  const read = located.map(({ markup, cell }) => ({
    geometry: markup.geometry as never,
    toGrid: (cell as SeamCell).toGrid,
  }))
  const kind = pieces[0].kind
  const joined =
    kind === 'measure-area' || kind === 'measure-perimeter'
      ? recutSeamRegion(read, one)
      : kind === 'measure-polylength'
        ? recutSeamPath(read, one)
        : kind === 'measure-length'
          ? recutSeamLength(read, one)
          : null
  if (joined?.length !== 1) return null
  const geometry = joined[0].geometry as PdfMarkup['geometry']
  if (kind !== 'measure-polylength') return geometry
  const { points } = geometry as { points: PdfMeasureVertex[] }
  return { ...geometry, points: withoutSeamVertices(points, frame, frameCell) } as never
}

/** How near a cell's edge, grid mm, a point of a cut lies (the cut's own tolerance, with room). */
const ON_SEAM_MM = SEAM_CUT.toleranceMm * 10

/** How far off its chord, page mm, a seam point may lie and still be on it (saved rounding). */
const STRAIGHT_MM = 0.005

const segmentValues = ({ x: _x, y: _y, ...rest }: PdfMeasureVertex) => JSON.stringify(rest)

/**
 * A joined path without the vertices its cut put on a seam: one where the path runs straight on
 * with the same segment values on both sides, so the tools see the path as drawn (Trim/Extend's
 * end segment, Fillet's corner).
 */
function withoutSeamVertices(
  points: readonly PdfMeasureVertex[],
  frame: SeamFrame,
  frameCell: SeamCell,
): PdfMeasureVertex[] {
  const out: PdfMeasureVertex[] = [points[0]]
  for (let index = 1; index < points.length - 1; index++) {
    const before = out[out.length - 1]
    const vertex = points[index]
    const next = points[index + 1]
    const grid = frameCell.toGrid(vertex)
    const onSeam = frame.cells.some(
      (cell) => pointRingsDistance(grid, [cell.polygon, ...cell.holes]) <= ON_SEAM_MM,
    )
    // On the chord from the kept point to the next, within the saved points' rounding.
    const straight = pointSegmentDistance(vertex, before, next) <= STRAIGHT_MM
    if (onSeam && straight && !before.bulge && segmentValues(before) === segmentValues(vertex))
      continue
    out.push(vertex)
  }
  out.push(points[points.length - 1])
  return out
}

/**
 * Prepares `document` in place for the edit of `ids`: linked items joined onto the frame page, other
 * markups carried there. Null: something lies outside the plan, or an item cannot be joined.
 */
function prepare(document: PdfDocument, stitch: MarkupModifyStitch, ids: readonly string[]) {
  const { frame, pageId: framePageId } = stitch
  const frameCell = seamCellOfPage(frame, framePageId)
  if (!frameCell) return null
  const wanted = new Set(ids)
  const involved = document.records.markups.filter((markup) => wanted.has(markup.id))
  const prepared: Prepared = { joined: [], carried: [] }
  const itemIds = new Set(involved.flatMap((markup) => markup.seamItemId ?? []))
  for (const itemId of itemIds) {
    const pieces = piecesOf(document, itemId)
    if (pieces.some((piece) => !inPlan(frame, piece.pageId))) return null
    const geometry = joinedGeometry(frame, frameCell, pieces)
    if (!geometry) return null
    const primary = pieces.find((piece) => piece.pageId === framePageId) ?? pieces[0]
    const record = structuredClone(primary)
    record.geometry = geometry as never
    record.pageId = framePageId
    // A takeoff joined is one markup for the tool: no link to refuse it (Join's seam refusal).
    delete record.seamItemId
    if (pieces.some((piece) => piece.locked)) record.locked = true
    const gone = new Set(pieces.map((piece) => piece.id))
    const at = document.records.markups.findIndex((markup) => markup.id === primary.id)
    document.records.markups = document.records.markups.filter((m) => !gone.has(m.id))
    document.records.markups.splice(Math.min(at, document.records.markups.length), 0, record)
    prepared.joined.push({ itemId, recordId: primary.id, pieces })
  }
  for (const markup of involved) {
    if (markup.seamItemId || markup.pageId === framePageId) continue
    const carry = seamPageToPage(frame, markup.pageId, framePageId)
    if (!carry) return null
    const at = document.records.markups.findIndex((m) => m.id === markup.id)
    document.records.markups[at] = { ...transformedMarkup(markup, carry), pageId: framePageId }
    prepared.carried.push(markup)
  }
  return prepared
}

// ── Restore ──────────────────────────────────────────────────────────────────────────────────

const sameRecord = (a: PdfMarkup | undefined, b: PdfMarkup | undefined) =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

/** Whether `markup` is cut at the seams when it changes (a takeoff kind with no own scale). */
const cuttable = (markup: PdfMarkup) => isSeamCutKind(markup.kind) && !('ownScale' in markup)

/** Ids made during one run, made again in the same order on the next (dry run, then commit). */
function replayingOptions(options?: MarkupCommandOptions) {
  const made: string[] = []
  let at = 0
  const now = markupCommandTime(options)
  return {
    options: {
      now,
      newId: () => {
        if (at < made.length) return made[at++]
        const id = markupCommandId(options)
        made.push(id)
        at++
        return id
      },
    } satisfies MarkupCommandOptions,
    restart: () => {
      at = 0
    },
  }
}

interface RestoreRun {
  frame: SeamFrame
  frameCell: SeamCell
  options: Required<MarkupCommandOptions>
  /** Result id → the ids of the records it was written to. */
  written: Map<string, string[]>
}

/** Replaces the record `id` by `records` at its place. */
function replaceRecord(candidate: PdfDocument, id: string, records: readonly PdfMarkup[]): void {
  const markups = candidate.records.markups
  const at = markups.findIndex((markup) => markup.id === id)
  if (at < 0) markups.push(...structuredClone(records))
  else markups.splice(at, 1, ...structuredClone(records))
}

/**
 * `result` (on the frame page) cut by the plan and written over `sources`, reused sheet by sheet;
 * false when it is no takeoff to cut. A result that stays whole on its own page is left alone.
 */
function writeCut(
  candidate: PdfDocument,
  result: PdfMarkup,
  sources: readonly PdfMarkup[],
  run: RestoreRun,
  itemId?: string,
): boolean {
  if (!cuttable(result)) return false
  const pieces = cutShape(result, run.frameCell.toGrid, run.frame)
  if (!pieces) return false
  if (!sources.length && !result.seamItemId && !isSeamCut(pieces, result.pageId)) return true
  const refusal = seamCutRefusal(candidate, result.kind, pieces)
  if (refusal) throw new Error(refusal)
  const gone = new Set([result.id, ...sources.map((source) => source.id)])
  candidate.records.markups = candidate.records.markups.filter((m) => !gone.has(m.id))
  const free = [...sources]
  const taken = pieces.map((piece) => {
    const at = free.findIndex((source) => source.pageId === piece.cell.pageId)
    return at >= 0 ? free.splice(at, 1)[0] : null
  })
  // A shape that left its sheets entirely keeps its own record's id on the new one.
  if (!taken.some(Boolean))
    taken[0] = sources.find((source) => source.id === result.id) ?? sources[0] ?? null
  const link = pieces.length > 1 ? (itemId ?? run.options.newId()) : null
  const ids: string[] = []
  pieces.forEach((piece, index) => {
    const own = taken[index] ?? null
    const record = structuredClone(result)
    record.id = own?.id ?? (index === 0 && !sources.length ? result.id : run.options.newId())
    record.pageId = piece.cell.pageId
    record.geometry = piece.geometry as never
    if (own && own.id !== result.id) {
      record.comments = structuredClone(own.comments)
      record.createdAt = own.createdAt
    } else if (!own && record.id !== result.id) record.comments = []
    const group = own && own.pageId === piece.cell.pageId ? own.groupId : undefined
    if (group) record.groupId = group
    else if (!(record.id === result.id && piece.cell.pageId === result.pageId))
      delete record.groupId
    if (link) record.seamItemId = link
    else delete record.seamItemId
    putMarkup(candidate, record, run.options.now)
    ids.push(record.id)
  })
  run.written.set(result.id, ids)
  return true
}

/** `markup` (on the frame page) back on page `pageId`, whole. */
function carriedBack(run: RestoreRun, markup: PdfMarkup, pageId: string): PdfMarkup {
  const back = seamPageToPage(run.frame, run.frameCell.pageId, pageId)
  if (!back) throw new SketchEditError('The markup is no longer on the page.')
  return { ...transformedMarkup(markup, back), pageId }
}

function restore(
  candidate: PdfDocument,
  prepared: Prepared,
  snapshot: ReadonlyMap<string, PdfMarkup>,
  run: RestoreRun,
  sourcePageOf: (id: string) => string | null,
): void {
  const find = (id: string) => candidate.records.markups.find((markup) => markup.id === id)
  const handled = new Set<string>()
  for (const item of prepared.joined) {
    handled.add(item.recordId)
    const record = find(item.recordId)
    if (!record) continue
    if (sameRecord(record, snapshot.get(record.id))) {
      replaceRecord(candidate, record.id, item.pieces)
      continue
    }
    writeCut(candidate, record, item.pieces, run, item.itemId)
  }
  for (const original of prepared.carried) {
    handled.add(original.id)
    const record = find(original.id)
    if (!record) continue
    if (sameRecord(record, snapshot.get(record.id))) {
      replaceRecord(candidate, record.id, [original])
      continue
    }
    if (writeCut(candidate, record, [original], run)) continue
    replaceRecord(candidate, record.id, [carriedBack(run, record, original.pageId)])
  }
  const framePageId = run.frameCell.pageId
  for (const ids of run.written.values()) for (const id of ids) handled.add(id)
  for (const record of [...candidate.records.markups]) {
    if (handled.has(record.id) || record.pageId !== framePageId) continue
    const before = snapshot.get(record.id)
    if (before) {
      // A takeoff on the frame page the edit changed (a Join's kept Linear) is cut too.
      if (!sameRecord(record, before) && !record.seamItemId) writeCut(candidate, record, [], run)
      continue
    }
    // A new markup: a takeoff is cut as a new item; another goes to its source's sheet.
    const fresh = structuredClone(record)
    delete fresh.seamItemId
    if (cuttable(fresh)) {
      replaceRecord(candidate, record.id, [fresh])
      writeCut(candidate, fresh, [], run)
      continue
    }
    const pageId = sourcePageOf(record.id)
    if (pageId && pageId !== framePageId)
      replaceRecord(candidate, record.id, [carriedBack(run, record, pageId)])
  }
}

// ── The stitched edit ────────────────────────────────────────────────────────────────────────

/** The working copy an edit runs on, and the maps from the real picks into it. */
export interface LineStitchPlan<C extends LineStitchContext> {
  /** The context on the working copy (frame page mm, no stitch). */
  context: C
  /** A real pick as it reads on the working copy; throws when it cannot be read there. */
  pick(pick: PdfLinePick): PdfLinePick
  /** A markup id as it reads on the working copy (a piece's: its joined record's). */
  id(id: string): string
  /** Frame page mm per page mm of `pageId` (a distance or radius typed at a pick there). */
  scale(pageId: string): number
}

const pageScaleOf = (map: Transform2D) => Math.hypot(map.a, map.b)

/**
 * The stitched edit of the markups `ids` (every markup the edit reads, its picks' too): `build`
 * makes the edit on the working copy; it comes back as one mutation of the real document, after a
 * dry run (which throws the refusal). Null: no stitch is needed or possible (`needsLineStitch`), so
 * the tool runs as it does without Stitch. `sourceId`: the markup whose sheet a new ordinary markup
 * goes to (an Offset copy, a split piece).
 */
export function stitchedLineEdit<C extends LineStitchContext, E extends LineStitchEdit>(
  context: C,
  ids: readonly string[],
  picks: readonly PdfLinePick[],
  build: (plan: LineStitchPlan<C>) => E,
  sourceId?: string,
): (E & { selectIds: string[] }) | null {
  const { stitch } = context
  if (!stitch || !needsLineStitch(context, ids, picks)) return null
  const working = clonePdfDocument(context.document)
  const prepared = prepare(working, stitch, ids)
  if (!prepared) return null
  const { frame, pageId: framePageId } = stitch
  const frameCell = seamCellOfPage(frame, framePageId) as SeamCell
  const pieceOf = new Map<string, string>()
  for (const item of prepared.joined)
    for (const piece of item.pieces) pieceOf.set(piece.id, item.recordId)
  const originals = new Map(context.document.records.markups.map((m) => [m.id, m]))
  const toFrame = (pageId: string): Transform2D => {
    const map = pageId === framePageId ? null : seamPageToPage(frame, pageId, framePageId)
    if (pageId !== framePageId && !map) throw new SketchEditError('Pick on a sheet of this plan.')
    return map ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
  }
  const plan: LineStitchPlan<C> = {
    context: { ...context, document: working, stitch: undefined },
    id: (id) => pieceOf.get(id) ?? id,
    scale: (pageId) => pageScaleOf(toFrame(pageId)),
    pick(pick) {
      const map = toFrame(pick.pageId)
      const at = (p: Point2) => applyPoint(map, p)
      const moved = {
        ...pick,
        pageId: framePageId,
        start: at(pick.start),
        end: at(pick.end),
        point: at(pick.point),
      }
      if (pick.kind !== 'markup') return moved
      const recordId = pieceOf.get(pick.markupId)
      if (!recordId) return moved
      return repick(working, framePageId, recordId, moved.point, freeEndAt(pick, originals, at))
    },
  }
  const edit = build(plan)
  const replay = replayingOptions(context.commandOptions)
  let written = new Map<string, string[]>()
  const sourcePage = sourceId ? (originals.get(sourceId)?.pageId ?? null) : null
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    replay.restart()
    written = new Map()
    const ready = prepare(candidate, stitch, ids)
    if (!ready) throw new Error('The markups are no longer on the sheets of this plan.')
    const readyBase = clonePdfDocument(base)
    prepare(readyBase, stitch, ids)
    const snapshot = new Map(
      candidate.records.markups.map((markup) => [markup.id, structuredClone(markup)]),
    )
    edit.mutation(candidate, readyBase)
    restore(
      candidate,
      ready,
      snapshot,
      { frame, frameCell, options: replay.options, written },
      () => sourcePage,
    )
  }
  const after = clonePdfDocument(context.document)
  mutation(after, context.document)
  const present = new Set(after.records.markups.map((markup) => markup.id))
  const selectIds = [...new Set(edit.selectIds.flatMap((id) => written.get(id) ?? [id]))].filter(
    (id) => present.has(id),
  )
  return { ...edit, mutation, selectIds }
}

/** The point of the picked piece's free end, on the frame page, if the pick names one. */
function freeEndAt(
  pick: PdfLinePick & { kind: 'markup' },
  originals: ReadonlyMap<string, PdfMarkup>,
  at: (p: Point2) => Point2,
): Point2 | null {
  if (!pick.freeEnd) return null
  const markup = originals.get(pick.markupId)
  const vertex = markup
    ? markupLineChains(markup)
        .find((chain) => chain.id === pick.chainId)
        ?.vertices.find((v) => v.id === pick.freeEnd)
    : undefined
  return vertex ? at(vertex) : null
}

/**
 * The segment of joined record `recordId` under `point`, as a pick; a free end kept only where the
 * piece's free end is the joined chain's (an end at a seam is no free end once joined).
 */
function repick(
  working: PdfDocument,
  pageId: string,
  recordId: string,
  point: Point2,
  freeEnd: Point2 | null,
): PdfLinePick {
  const found = pdfMarkupLinePicksAt({
    document: working,
    pageId,
    point,
    radiusMm: REPICK_MM,
  }).find((pick) => pick.markupId === recordId)
  if (!found) throw new SketchEditError('The markup is no longer on the page.')
  const { freeEnd: _end, ...pick } = found
  const result = { ...pick, point }
  if (!freeEnd) return result
  const chain = markupLineChains(
    working.records.markups.find((markup) => markup.id === recordId) as PdfMarkup,
  ).find((each) => each.id === pick.chainId)
  if (!chain || chain.closed) return result
  const end = [chain.vertices[0], chain.vertices.at(-1)!].find(
    (v) => Math.hypot(v.x - freeEnd.x, v.y - freeEnd.y) <= REPICK_MM,
  )
  return end ? { ...result, freeEnd: end.id } : result
}
