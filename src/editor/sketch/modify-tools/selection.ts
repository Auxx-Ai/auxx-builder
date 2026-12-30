/**
 * What the session's modify tools act on, as pure functions of the working chains and the session
 * selection (`GripEditState.selection`): the affected vertices, a rigid transform of them with
 * stretching neighbours, copies of the selected segments, and the 90° quarter turn. Invalid edits
 * throw `SketchEditError` without partial results, like every chain operation.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { LineStyle } from '../../../model/sketch'
import {
  chainSegments,
  curveBounds,
  mirrorSegmentData,
  moveVerticesWithCleanup,
  plainVertex,
  SketchEditError,
  type SketchChain,
  withoutSegmentData,
} from '../../../geometry/sketch'
import { applyPoint, isMirror, rotationAbout, type Transform2D } from '../../actions/transform'
import type { SketchSelection } from '../grip-edit'

export const NOTHING_SELECTED_MESSAGE = 'Select lines or points in the sketch first.'
export const NO_SEGMENTS_SELECTED_MESSAGE = 'Select the lines to copy.'

/**
 * Chain id → vertex ids moved by the selection: every selected vertex and both ends of every
 * selected segment. Items no longer in `chains` are skipped.
 */
export function affectedVertices(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  const add = (chainId: string, vertexId: string) => {
    let set = result.get(chainId)
    if (!set) result.set(chainId, (set = new Set()))
    set.add(vertexId)
  }
  for (const item of selection) {
    const chain = chains.find((c) => c.id === item.chainId)
    if (!chain) continue
    if (item.kind === 'vertex') {
      if (chain.vertices.some((v) => v.id === item.vertexId)) add(chain.id, item.vertexId)
      continue
    }
    const segment = chainSegments(chain).find((s) => s.startVertexId === item.startVertexId)
    if (!segment) continue
    add(chain.id, segment.startVertexId)
    add(chain.id, segment.endVertexId)
  }
  return result
}

/** The positions of the affected vertices (for bounds, origins and snapping exclusions). */
export function affectedPoints(
  chains: readonly SketchChain[],
  affected: ReadonlyMap<string, ReadonlySet<string>>,
): Point2[] {
  return chains.flatMap((chain) => {
    const ids = affected.get(chain.id)
    return ids ? chain.vertices.filter((v) => ids.has(v.id)).map((v) => ({ x: v.x, y: v.y })) : []
  })
}

/**
 * The working chains with every affected vertex mapped through `transform`; unaffected neighbours
 * stay, so segments with one affected end stretch (as a vertex grip drag). Under a reflection a
 * segment with both ends affected has its per-segment data reflected (`mirrorSegmentData`).
 * Throws on a zero-length result.
 */
export function transformAffected(
  chains: readonly SketchChain[],
  affected: ReadonlyMap<string, ReadonlySet<string>>,
  transform: Transform2D,
): SketchChain[] {
  const mirror = isMirror(transform)
  return chains.map((chain) => {
    const ids = affected.get(chain.id)
    if (!ids?.size) return chain
    const positions: Record<string, Point2> = {}
    for (const vertex of chain.vertices)
      if (ids.has(vertex.id)) positions[vertex.id] = applyPoint(transform, vertex)
    const moved = moveVerticesWithCleanup(chain, positions)
    if (!mirror) return moved
    const reflected = new Set(
      chainSegments(moved)
        .filter((s) => ids.has(s.startVertexId) && ids.has(s.endVertexId))
        .map((s) => s.startVertexId),
    )
    return {
      ...moved,
      vertices: moved.vertices.map((v) => (reflected.has(v.id) ? mirrorSegmentData(v) : v)),
    }
  })
}

/**
 * Copies of the selected segments mapped through `transform`, with fresh chain and vertex ids:
 * every run of consecutive selected segments of a chain becomes one open chain, a closed chain
 * selected all the way round one closed chain. Segment styles follow their segments. Selected
 * vertices alone are not copied (empty result).
 */
export function copySelectedSegments(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  transform: Transform2D,
  ids: { newVertexId: () => string; newChainId: () => string },
): SketchChain[] {
  const mirror = isMirror(transform)
  const copies: SketchChain[] = []
  for (const chain of chains) {
    const selected = new Set(
      selection
        .filter((item) => item.kind === 'segment' && item.chainId === chain.id)
        .map((item) => (item as Extract<SketchSelection, { kind: 'segment' }>).startVertexId),
    )
    const segments = chainSegments(chain)
    if (!segments.some((s) => selected.has(s.startVertexId))) continue
    const whole = segments.every((s) => selected.has(s.startVertexId))
    // Runs of consecutive selected segments; a closed chain's last run may wrap into its first.
    const runs: (typeof segments)[] = []
    let current: typeof segments = []
    for (const segment of segments) {
      if (selected.has(segment.startVertexId)) current.push(segment)
      else if (current.length) {
        runs.push(current)
        current = []
      }
    }
    if (current.length) runs.push(current)
    if (chain.closed && !whole && runs.length > 1) {
      const first = runs[0],
        last = runs.at(-1)!
      if (first[0].index === 0 && last.at(-1)!.index === segments.length - 1) {
        runs[0] = [...last, ...first]
        runs.pop()
      }
    }
    for (const run of runs) {
      // Each copied segment's start keeps its per-segment data; an open run's last vertex starts
      // no copied segment.
      const source =
        whole && chain.closed
          ? run.map((s) => s.start)
          : [...run.map((s) => s.start), withoutSegmentData(run.at(-1)!.end)]
      const rename = new Map<string, string>()
      const vertices = source.map((vertex) => {
        const id = ids.newVertexId()
        rename.set(vertex.id, id)
        const copy = { ...plainVertex(vertex, id), ...applyPoint(transform, vertex) }
        return mirror ? mirrorSegmentData(copy) : copy
      })
      const styles: Record<string, LineStyle> = {}
      for (const segment of run) {
        const style = chain.segmentStyles?.[segment.startVertexId]
        const id = rename.get(segment.startVertexId)
        if (style && id) styles[id] = { ...style }
      }
      copies.push({
        id: ids.newChainId(),
        vertices,
        closed: whole && chain.closed,
        ...(Object.keys(styles).length ? { segmentStyles: styles } : {}),
      })
    }
  }
  return copies
}

/**
 * The points whose bounds give the quarter turn's pivot: the affected vertices, and the corners of
 * the exact bounds (`curveBounds`) of every curved segment with both ends affected, so a selected
 * arc turns about the centre of the arc, not of its chord (sketch curves). A circle's two vertices
 * already span its diameter; its bounds add nothing. A curved segment with one end affected
 * stretches and is not counted.
 */
function pivotPoints(
  chains: readonly SketchChain[],
  affected: ReadonlyMap<string, ReadonlySet<string>>,
): Point2[] {
  const points = affectedPoints(chains, affected)
  for (const chain of chains) {
    const ids = affected.get(chain.id)
    if (!ids) continue
    for (const segment of chainSegments(chain)) {
      if (!segment.curve || !ids.has(segment.startVertexId) || !ids.has(segment.endVertexId))
        continue
      const box = curveBounds(segment)
      points.push({ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY })
    }
  }
  return points
}

/** Centre of the bounding box of `points` (the quarter turn's pivot). */
export function boundsCenter(points: readonly Point2[]): Point2 {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
}

/**
 * The Space quarter turn of a session selection: the affected vertices turn 90° counterclockwise
 * about the centre of their bounds, curves included (`pivotPoints`) (`clockwise` for a mirrored plane, so it reads the same on
 * screen). Throws without a selection or on a zero-length result.
 */
export function quarterTurnSelection(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  clockwise = false,
): SketchChain[] {
  const affected = affectedVertices(chains, selection)
  const points = pivotPoints(chains, affected)
  if (!points.length) throw new SketchEditError(NOTHING_SELECTED_MESSAGE)
  return transformAffected(
    chains,
    affected,
    rotationAbout(boundsCenter(points), ((clockwise ? -1 : 1) * Math.PI) / 2),
  )
}
