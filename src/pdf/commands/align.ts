/**
 * Align and Distribute of markups (owner decision 5): line the selected markups up on an edge or a
 * centre of their joint bounds, or space them evenly, each one undoable step offered beside the
 * draw order commands.
 *
 * - **Units:** as the draw order, a markup's outermost group moves as one block (every member, so a
 *   group keeps its shape); other markups move alone. Bounds are the markups' extents in page mm
 *   (`markupExtent`), a unit's the union of its members'.
 * - **Pages:** a selection over several pages acts per page; each page needs two units to align and
 *   three to distribute.
 * - **Align** moves each unit so its edge (or centre) meets the same edge (or centre) of the page's
 *   selected bounds: Left, Center and Right along x; Top, Middle and Bottom along y (y up, so Top is
 *   the largest y).
 * - **Distribute** keeps the first and last unit along the axis and moves the others so the gaps
 *   between neighbouring units are equal (Bluebeam's and Office's equal spacing).
 * - **Locked** markups refuse the command, as Move does; nothing moves off its page.
 */
import { translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { topGroupLookup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import {
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  type MarkupExtent,
  markupExtent,
  refuse,
  transformMarkupsMutation,
} from './markups'

export const PDF_ALIGN_EDGES = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const
export type PdfAlignEdge = (typeof PDF_ALIGN_EDGES)[number]

export const PDF_DISTRIBUTE_AXES = ['horizontal', 'vertical'] as const
export type PdfDistributeAxis = (typeof PDF_DISTRIBUTE_AXES)[number]

export const ALIGN_REFUSALS = Object.freeze({
  nothing: 'Nothing selected',
  locked: 'The selection holds a locked markup',
  alignTooFew: 'Select two or more markups or groups on a page to align',
  distributeTooFew: 'Select three or more markups or groups on a page to distribute',
  aligned: 'Already aligned',
  distributed: 'Already evenly spaced',
})

/** Moves smaller than this (mm) are no move: the saved point grid is 0.01 mm. */
const EPSILON_MM = 0.005

interface AlignUnit {
  ids: string[]
  bounds: MarkupExtent
  /** A member is locked. */
  locked: boolean
}

/** The selection's units per page, in document order (`ids` filtered to markups that exist). */
function unitsByPage(document: PdfDocument, ids: readonly string[]): Map<string, AlignUnit[]> {
  const selected = new Set(ids)
  const { groups, markups } = document.records
  const topOf = topGroupLookup(groups)
  const keyOf = (markup: PdfMarkup) => {
    const top = topOf(markup)
    return top ? `g:${top}` : `m:${markup.id}`
  }
  const chosen = new Set(markups.filter((m) => selected.has(m.id)).map(keyOf))
  const units = new Map<string, { pageId: string; members: PdfMarkup[] }>()
  for (const markup of markups) {
    const key = keyOf(markup)
    if (!chosen.has(key)) continue
    const unit = units.get(key)
    if (unit) unit.members.push(markup)
    else units.set(key, { pageId: markup.pageId, members: [markup] })
  }
  const out = new Map<string, AlignUnit[]>()
  for (const { pageId, members } of units.values()) {
    const extents = members.map(markupExtent)
    const unit: AlignUnit = {
      ids: members.map((m) => m.id),
      locked: members.some((m) => m.locked),
      bounds: {
        minX: Math.min(...extents.map((e) => e.minX)),
        minY: Math.min(...extents.map((e) => e.minY)),
        maxX: Math.max(...extents.map((e) => e.maxX)),
        maxY: Math.max(...extents.map((e) => e.maxY)),
      },
    }
    const page = out.get(pageId)
    if (page) page.push(unit)
    else out.set(pageId, [unit])
  }
  return out
}

const along = (axis: 'x' | 'y', bounds: MarkupExtent) =>
  axis === 'x' ? { min: bounds.minX, max: bounds.maxX } : { min: bounds.minY, max: bounds.maxY }

/** The x or y offset that aligns `unit` on `edge` of `all`. */
function alignOffset(edge: PdfAlignEdge, unit: MarkupExtent, all: MarkupExtent): number {
  switch (edge) {
    case 'left':
      return all.minX - unit.minX
    case 'right':
      return all.maxX - unit.maxX
    case 'center':
      return (all.minX + all.maxX) / 2 - (unit.minX + unit.maxX) / 2
    case 'bottom':
      return all.minY - unit.minY
    case 'top':
      return all.maxY - unit.maxY
    case 'middle':
      return (all.minY + all.maxY) / 2 - (unit.minY + unit.maxY) / 2
  }
}

const axisOfEdge = (edge: PdfAlignEdge): 'x' | 'y' =>
  edge === 'left' || edge === 'center' || edge === 'right' ? 'x' : 'y'

/** One move per unit that moves: its markup ids and the offset in page mm. */
type AlignMoves = { ids: string[]; dx: number; dy: number }[]

function alignMoves(units: readonly AlignUnit[], edge: PdfAlignEdge): AlignMoves {
  const all: MarkupExtent = {
    minX: Math.min(...units.map((u) => u.bounds.minX)),
    minY: Math.min(...units.map((u) => u.bounds.minY)),
    maxX: Math.max(...units.map((u) => u.bounds.maxX)),
    maxY: Math.max(...units.map((u) => u.bounds.maxY)),
  }
  const axis = axisOfEdge(edge)
  return units.flatMap((unit) => {
    const offset = alignOffset(edge, unit.bounds, all)
    if (Math.abs(offset) < EPSILON_MM) return []
    return [{ ids: unit.ids, dx: axis === 'x' ? offset : 0, dy: axis === 'y' ? offset : 0 }]
  })
}

function distributeMoves(units: readonly AlignUnit[], axisName: PdfDistributeAxis): AlignMoves {
  const axis = axisName === 'horizontal' ? 'x' : 'y'
  const sorted = [...units].sort((a, b) => {
    const left = along(axis, a.bounds)
    const right = along(axis, b.bounds)
    return left.min + left.max - (right.min + right.max)
  })
  const first = along(axis, sorted[0].bounds)
  const last = along(axis, sorted[sorted.length - 1].bounds)
  const sizes = sorted.map((unit) => {
    const span = along(axis, unit.bounds)
    return span.max - span.min
  })
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const gap = (last.max - first.min - total) / (sorted.length - 1)
  const moves: AlignMoves = []
  let at = first.min
  sorted.forEach((unit, index) => {
    const offset = at - along(axis, unit.bounds).min
    at += sizes[index] + gap
    if (index === 0 || index === sorted.length - 1 || Math.abs(offset) < EPSILON_MM) return
    moves.push({ ids: unit.ids, dx: axis === 'x' ? offset : 0, dy: axis === 'y' ? offset : 0 })
  })
  return moves
}

/** One Align edge or one Distribute axis (the app's rows, the agent's tools). */
export type PdfAlignCommand =
  | { kind: 'align'; edge: PdfAlignEdge }
  | { kind: 'distribute'; axis: PdfDistributeAxis }

/** The moves of `request`, or why it is not offered; `pages`: the selection's units by page. */
function planned(
  document: PdfDocument,
  ids: readonly string[],
  request: PdfAlignCommand,
  pages = unitsByPage(document, ids),
): AlignMoves | string {
  if (!pages.size) return ALIGN_REFUSALS.nothing
  const needed = request.kind === 'align' ? 2 : 3
  const acting = [...pages.values()].filter((units) => units.length >= needed)
  if (!acting.length)
    return request.kind === 'align' ? ALIGN_REFUSALS.alignTooFew : ALIGN_REFUSALS.distributeTooFew
  if (acting.some((units) => units.some((unit) => unit.locked))) return ALIGN_REFUSALS.locked
  const moves = acting.flatMap((units) =>
    request.kind === 'align'
      ? alignMoves(units, request.edge)
      : distributeMoves(units, request.axis),
  )
  if (!moves.length)
    return request.kind === 'align' ? ALIGN_REFUSALS.aligned : ALIGN_REFUSALS.distributed
  return moves
}

/** Why each Align edge and each Distribute axis is not offered, or null where it is. */
export interface PdfAlignReasons {
  align: Record<PdfAlignEdge, string | null>
  distribute: Record<PdfDistributeAxis, string | null>
}

/** Why each Align edge and each Distribute axis is not offered for `ids`, or null when it is. */
export function alignAvailability(document: PdfDocument, ids: readonly string[]): PdfAlignReasons {
  // The units once for every edge and axis.
  const pages = unitsByPage(document, ids)
  const reason = (request: PdfAlignCommand) => {
    const moves = planned(document, ids, request, pages)
    return typeof moves === 'string' ? moves : null
  }
  return {
    align: Object.fromEntries(
      PDF_ALIGN_EDGES.map((edge) => [edge, reason({ kind: 'align', edge })]),
    ) as Record<PdfAlignEdge, string | null>,
    distribute: Object.fromEntries(
      PDF_DISTRIBUTE_AXES.map((axis) => [axis, reason({ kind: 'distribute', axis })]),
    ) as Record<PdfDistributeAxis, string | null>,
  }
}

function movesMutation(
  ids: readonly string[],
  request: PdfAlignCommand,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const moves = planned(candidate, ids, request)
    if (typeof moves === 'string')
      refuse(moves === ALIGN_REFUSALS.locked ? LOCKED_MARKUP_MESSAGE : moves)
    for (const move of moves)
      transformMarkupsMutation(
        move.ids,
        translation({ x: move.dx, y: move.dy }),
        options,
      )(candidate, base)
  }
}

/** Aligns the markups `ids` (their units) on `edge` of their bounds, per page, in one step. */
export function alignMarkupsMutation(
  ids: readonly string[],
  edge: PdfAlignEdge,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return movesMutation(ids, { kind: 'align', edge }, options)
}

/** Spaces the markups `ids` (their units) evenly along `axis`, per page, in one step. */
export function distributeMarkupsMutation(
  ids: readonly string[],
  axis: PdfDistributeAxis,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return movesMutation(ids, { kind: 'distribute', axis }, options)
}

/** The mutation of one Align or Distribute row. */
export function alignCommandMutation(
  ids: readonly string[],
  command: PdfAlignCommand,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return movesMutation(ids, command, options)
}
