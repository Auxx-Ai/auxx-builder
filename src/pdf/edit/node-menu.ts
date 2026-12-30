/**
 * The right-click menu on a node or an edge of the one selected chain markup: which node or edge
 * the right-click fell on, which entries it offers, and each entry's edit. On an edge: Add node
 * here, Split here (polylines and Linears), Make arc or Straighten (not clouds); on a node: Delete
 * node, Split at node (an inner node of a polyline or Linear), Fillet corner (with the Fillet
 * tool's size). Edge tags and Edit sketch stay the markup menu's. Every edit is one undo step;
 * Split here and Fillet corner run the Split and Fillet tools' own edits
 * (`MARKUP_SPLIT_TARGET.splitAt`, `pdfFilletEdit`).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { SketchEditError } from '../../geometry/sketch'
import type { Point2 } from '../../geometry/vec2'
import { LOCKED_MARKUP_MESSAGE, setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMarkup } from '../model/markup'
import { pdfFilletEdit } from './fillet'
import { lineChainId } from './line-kinds'
import { type PdfMarkupLinePick, pdfMarkupLinePicksAt } from './line-pick'
import { MARKUP_SPLIT_TARGET } from './line-target'
import {
  deleteMarkupNode,
  edgeIsArc,
  edgeWithBulge,
  hasNodes,
  insertMarkupNode,
  makeArcBulge,
  nodeAt,
  nodeChainsOf,
  nodeEdgeAt,
  nodeIsLineEnd,
  type PdfNodeMarkup,
  pointOnEdge,
} from './nodes'

/** What a right-click fell on: a node or an edge of the one selected chain markup. */
export interface PdfContextNode {
  markupId: string
  kind: 'node' | 'edge'
  ref: PdfEdgeRef
  /** The right-click's point on the page (on an edge: the nearest point on it). */
  point: Point2
}

/** The entries of the node and edge menus, in menu order. */
export const PDF_NODE_COMMANDS = [
  'add-node',
  'delete-node',
  'split-here',
  'make-arc',
  'straighten-edge',
  'fillet-corner',
] as const
export type PdfNodeCommand = (typeof PDF_NODE_COMMANDS)[number]

/** Each entry's label (Split here is Split at node on a node). */
export const PDF_NODE_COMMAND_LABELS: Readonly<Record<PdfNodeCommand, string>> = Object.freeze({
  'add-node': 'Add node here',
  'delete-node': 'Delete node',
  'split-here': 'Split here',
  'make-arc': 'Make arc',
  'straighten-edge': 'Straighten',
  'fillet-corner': 'Fillet corner',
})

/** Said by an entry with no node or edge right-clicked (the menu bar's Edit menu). */
export const NODE_COMMAND_UNAVAILABLE = 'Right-click a node or an edge of a selected line.'

/** Kinds Split here splits: the open lines. */
const SPLITS: ReadonlySet<string> = new Set(['polyline', 'measure-polylength'])
/** Kinds Fillet corner rounds (`pdfFilletEdit`'s). */
const FILLETS: ReadonlySet<string> = new Set([
  'polyline',
  'polygon',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
])

/**
 * The node, else the edge, of the one selected markup (when it has nodes) within `toleranceMm` of
 * `point`; null otherwise.
 */
export function contextNodeAt(
  selectedIds: readonly string[],
  markups: readonly PdfMarkup[],
  point: Point2,
  toleranceMm: number,
): PdfContextNode | null {
  if (selectedIds.length !== 1) return null
  const markup = markups.find((candidate) => candidate.id === selectedIds[0])
  if (!markup || !hasNodes(markup.kind)) return null
  const chained = markup as PdfNodeMarkup
  const node = nodeAt(chained, point, toleranceMm)
  if (node) {
    const vertex = nodeChainsOf(chained)[node.loop].vertices[node.index]
    return { markupId: markup.id, kind: 'node', ref: node, point: { x: vertex.x, y: vertex.y } }
  }
  const edge = nodeEdgeAt(chained, point, toleranceMm)
  if (!edge) return null
  const { vertices } = nodeChainsOf(chained)[edge.loop]
  const a = vertices[edge.index]
  const b = vertices[(edge.index + 1) % vertices.length]
  return { markupId: markup.id, kind: 'edge', ref: edge, point: pointOnEdge(a, b, point).point }
}

/** The settings an entry's edit reads: the Fillet tool's size at the corner, page mm. */
export interface PdfNodeCommandSettings {
  filletSizeMm(pageId: string, point: Point2): number
}

/** One entry's edit: one undo step and the markups to select after it, or why it cannot run. */
export type PdfNodeCommandEdit =
  | { mutation: HistoryMutation<PdfDocument>; selectIds: string[] }
  | { error: string }

/** The segment of `markup` at `at` on chain `loop` as the line tools pick it, or null. */
function linePickAt(
  document: PdfDocument,
  markup: PdfMarkup,
  loop: number,
  at: Point2,
): PdfMarkupLinePick | null {
  const chainId = lineChainId(markup.id, loop)
  return (
    pdfMarkupLinePicksAt({ document, pageId: markup.pageId, point: at, radiusMm: 1e-3 }).find(
      (pick) => pick.markupId === markup.id && pick.chainId === chainId,
    ) ?? null
  )
}

/** The geometry edit of `markup` as an entry's edit. */
const geometryEdit = (markup: PdfMarkup, geometry: PdfMarkup['geometry']): PdfNodeCommandEdit => ({
  mutation: setMarkupGeometriesMutation([{ id: markup.id, geometry }]),
  selectIds: [markup.id],
})

/**
 * The edit of entry `command` at `at`, or why it cannot run; null when the entry is not one of the
 * node's or edge's (it stays out of the menu).
 */
export function pdfNodeCommandEdit(
  document: PdfDocument,
  at: PdfContextNode,
  command: PdfNodeCommand,
  settings: PdfNodeCommandSettings,
): PdfNodeCommandEdit | null {
  const found = document.records.markups.find((markup) => markup.id === at.markupId)
  if (!found || !hasNodes(found.kind)) return null
  const markup = found as PdfNodeMarkup
  const onEdge = at.kind === 'edge'
  const refused = (edit: { refusal: string } | { geometry: PdfMarkup['geometry'] }) =>
    'refusal' in edit ? { error: edit.refusal } : geometryEdit(markup, edit.geometry)
  switch (command) {
    case 'add-node':
      return onEdge ? refused(insertMarkupNode(markup, at.ref, at.point)) : null
    case 'delete-node':
      return onEdge ? null : refused(deleteMarkupNode(markup, at.ref))
    case 'make-arc':
    case 'straighten-edge': {
      if (!onEdge || markup.kind === 'cloud') return null
      const arc = edgeIsArc(markup, at.ref)
      if (arc !== (command === 'straighten-edge')) return null
      const geometry = edgeWithBulge(markup, at.ref, arc ? undefined : makeArcBulge(markup, at.ref))
      return geometry ? geometryEdit(markup, geometry) : null
    }
    case 'split-here': {
      if (!SPLITS.has(markup.kind) || (!onEdge && nodeIsLineEnd(markup, at.ref))) return null
      const pick = linePickAt(document, markup, at.ref.loop, at.point)
      if (!pick) return null
      try {
        const { commit } = MARKUP_SPLIT_TARGET.splitAt(
          { document, ids: [markup.id] },
          { ...pick, point: at.point },
        )
        return { mutation: commit.mutation, selectIds: [...commit.selectIds] }
      } catch (error) {
        if (error instanceof SketchEditError) return { error: error.message }
        throw error
      }
    }
    case 'fillet-corner': {
      if (onEdge || !FILLETS.has(markup.kind) || nodeIsLineEnd(markup, at.ref)) return null
      const pick = linePickAt(document, markup, at.ref.loop, at.point)
      if (!pick) return null
      const size = settings.filletSizeMm(markup.pageId, at.point)
      return pdfFilletEdit(document, { ...pick, point: at.point }, 'fillet', size)
    }
  }
}

/**
 * Each entry the node or edge offers, with why it cannot run (null: it can; a locked markup's
 * entries say so). Entries it does not offer are absent.
 */
export function pdfNodeCommandReasons(
  document: PdfDocument,
  at: PdfContextNode,
  settings: PdfNodeCommandSettings,
): Partial<Record<PdfNodeCommand, string | null>> {
  const markup = document.records.markups.find((item) => item.id === at.markupId)
  const reasons: Partial<Record<PdfNodeCommand, string | null>> = {}
  if (!markup) return reasons
  for (const command of PDF_NODE_COMMANDS) {
    const edit = pdfNodeCommandEdit(document, at, command, settings)
    if (!edit) continue
    reasons[command] = markup.locked ? LOCKED_MARKUP_MESSAGE : 'error' in edit ? edit.error : null
  }
  return reasons
}
