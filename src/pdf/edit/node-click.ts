/**
 * ⌘/Ctrl clicks on nodes and edges of the selected chain markup, for the grip layer
 * (`./markup-grips`): which node a vertex grip stands on, what a click at a point does (remove the
 * node there, add one on the edge there, or nothing), and what the pointer would show with ⌘/Ctrl
 * held. The edit is saved as one `setMarkupGeometriesMutation`.
 */
import type { Point2 } from '../../geometry/vec2'
import { setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfSelectionStore } from '../interaction/selection'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import {
  deleteMarkupNode,
  hasNodes,
  insertMarkupNode,
  nodeAt,
  nodeChainsOf,
  nodeEdgeAt,
  type PdfNodeMarkup,
  pointOnEdge,
} from './nodes'

/** Whether a pointer event holds ⌘ (macOS) or Ctrl, the node modifier. */
export const nodeModifier = (event: { metaKey: boolean; ctrlKey: boolean }) =>
  event.metaKey || event.ctrlKey

/** The node a chain markup's vertex grip stands on (`vertex-<i>`, `cutout-<c>-<i>`), or null. */
export function nodeOfGripKey(key: string): PdfEdgeRef | null {
  const vertex = /^vertex-(\d+)$/.exec(key)
  if (vertex) return { loop: 0, index: Number(vertex[1]) }
  const cutout = /^cutout-(\d+)-(\d+)$/.exec(key)
  return cutout ? { loop: Number(cutout[1]) + 1, index: Number(cutout[2]) } : null
}

/** What a node click needs of the grip layer's props. */
export interface NodeClickProps {
  document: PdfDocument
  selection: Pick<PdfSelectionStore, 'get'>
  run: PdfRunCommand
  onMessage?(message: string | null): void
}

/** The one selected markup when it is `markupId`, has nodes and may change, else null. */
function nodeMarkupOf(props: NodeClickProps, markupId: string): PdfNodeMarkup | null {
  const ids = props.selection.get().ids
  if (ids.length !== 1 || ids[0] !== markupId) return null
  const markup = props.document.records.markups.find((m) => m.id === markupId)
  if (!markup || markup.locked || !hasNodes(markup.kind)) return null
  return markup as PdfNodeMarkup
}

/** How near a node or edge a ⌘/Ctrl click must be, page mm (the markup pick tolerance). */
export const nodeToleranceMm = (mmPerPixel: number) => MARKUP_GEOMETRY.pickTolerancePx * mmPerPixel

/**
 * What a ⌘/Ctrl click at `at` on the one selected chain markup does (N4, N5): on a node (`node`, or
 * the one within `toleranceMm`) removes it, on an edge adds a node there; saved as one
 * `setMarkupGeometriesMutation`, a refusal said by `onMessage`. False when the click is on neither
 * or the markup has no nodes (the click then toggles the selection as before).
 */
export function runNodeClick(
  props: NodeClickProps,
  markupId: string,
  at: Point2,
  toleranceMm: number,
  node: PdfEdgeRef | null = null,
): boolean {
  const markup = nodeMarkupOf(props, markupId)
  if (!markup) return false
  const onNode = node ?? nodeAt(markup, at, toleranceMm)
  const edge = onNode ? null : nodeEdgeAt(markup, at, toleranceMm)
  if (!onNode && !edge) return false
  const edit = onNode
    ? deleteMarkupNode(markup, onNode)
    : insertMarkupNode(markup, edge as PdfEdgeRef, at)
  if ('refusal' in edit) {
    props.onMessage?.(edit.refusal)
    return true
  }
  props.onMessage?.(
    props.run(setMarkupGeometriesMutation([{ id: markup.id, geometry: edit.geometry }])),
  )
  return true
}

/**
 * What a ⌘/Ctrl click at `at` would do (N6): add a node at the nearest point on the edge under it,
 * remove the node under it, or nothing (null) away from the markup.
 */
export function nodeGhostAt(
  markup: PdfNodeMarkup,
  at: Point2,
  toleranceMm: number,
): { kind: 'add'; point: Point2 } | { kind: 'remove' } | null {
  if (nodeAt(markup, at, toleranceMm)) return { kind: 'remove' }
  const edge = nodeEdgeAt(markup, at, toleranceMm)
  if (!edge) return null
  const { vertices } = nodeChainsOf(markup)[edge.loop]
  const a = vertices[edge.index]
  const b = vertices[(edge.index + 1) % vertices.length]
  return { kind: 'add', point: pointOnEdge(a, b, at).point }
}
