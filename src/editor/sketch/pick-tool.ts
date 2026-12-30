/**
 * Pick lines: hover visible pickable edges (walls, openings, object/lift extents, sketch
 * segments), cycle candidates with Tab/Shift+Tab, click to copy the finite extent as a segment.
 * Copies are not linked to their source. Consecutive picks whose ends coincide join into one chain.
 *
 * Pick walls (floor and joist-system sessions) is the same tool in its `walls` mode: the candidates
 * are the walls' exterior faces among the targets (`lockWallId`), and each picked segment carries a lock
 * intent for its wall (`SketchToolOutput.locks`), re-keyed when picks join. It is a mode and not a
 * tool kind of its own, so the tool lists keyed by `SketchToolKind` stay complete.
 *
 * A curved edge (a detail line's or region's arc or half-ellipse, `SnapSegmentTarget.curve`) is
 * picked as that curve: hovering measures to the curve and the copy keeps it on its start vertex.
 * Pick walls never sees one (wall faces are straight); Pick axis refuses one (the axis is straight).
 */
import { distance, pointLineDistance, type Point2 } from '../../geometry/vec2'
import {
  EDGE_LOCK_TOLERANCE_MM,
  INTERACTION_DEFAULTS,
  NUMERIC_TOLERANCE_MM as EPS,
} from '../../config/editor-policy'
import type { SketchVertex } from '../../model/sketch'
import {
  chainHasCurve,
  closestPointOnCurve,
  curveSideOf,
  curveTangentAt,
  joinChains,
  pointSegmentDistance,
  reverseCurve,
  setChainClosed,
  SketchEditError,
  type SketchChain,
  type SketchCurve,
} from '../../geometry/sketch'
import type { SnapTargets } from './inference'
import { type LockIntents, pickWallSegment } from './locks'
import type { SketchBodyHit, SketchPointer, SketchToolEnv, SketchToolStep } from './tool-types'

export interface PickCandidateChain {
  /** Ordered, head-to-tail segments of the connected chain or loop. */
  segments: PickCandidate[]
  /** Index of the hovered segment within `segments`. */
  pickedIndex: number
  /** True when the last segment's end meets the first segment's start. */
  closed: boolean
}

export interface PickCandidate {
  key: string
  start: Point2
  end: Point2
  distanceMm: number
  /** Pick walls: the wall this exterior face belongs to. */
  wallId?: string
  /** The edge is curved (from `start` to `end`); absent: straight. */
  curve?: SketchCurve
  /** Present on a Tab-cycled chain/loop candidate: all segments it highlights and commits. */
  chain?: PickCandidateChain
}

export interface PickToolState {
  tool: 'pick'
  candidates: PickCandidate[]
  index: number
  /** Cursor position where the current candidate list was built (cycle reset beyond it). */
  anchor: Point2 | null
  pointer: SketchPointer | null
  /**
   * Open chain the next coincident pick joins; null after a break or a closing pick. `locks` holds
   * the chain's lock intents in Pick walls, `side` the cursor's side of the first pick's edge
   * (`SketchToolOutput.side`).
   */
  chain: {
    vertices: SketchVertex[]
    locks?: LockIntents
    side?: 1 | -1
  } | null
  lastKey: string | null
  error: string
  /** Pick walls: only walls' exterior faces are picked, and each segment is locked to its wall. */
  walls?: boolean
  /**
   * Pick axis (a revolve's session): every edge under the cursor is a candidate (the session's
   * own lines and plane traces too), and one click sets it as the session's axis line.
   */
  axis?: boolean
}

export type PickToolEvent =
  | { type: 'move'; pointer: SketchPointer }
  | { type: 'cycle'; reverse: boolean }
  | { type: 'click'; pointer: SketchPointer }
  | { type: 'escape' }
  | { type: 'cancel' }

export const NO_PICK_MESSAGE = 'Pick a visible edge.'
export const NO_PICK_WALL_MESSAGE = 'Pick a wall.'
/** Key prefix for 3D edges already screen-space hit-tested and ranked by `sampleSketch3DPickEdges`. */
export const PICK_3D_SEGMENT_PREFIX = 'pick3d:'
/** Pick axis on a curved edge: the revolve axis is one straight line. */
export const PICK_AXIS_CURVE_MESSAGE =
  'The revolve axis must be a straight line. Pick a straight edge.'

export function initialPickTool(walls = false, axis = false): PickToolState {
  return {
    tool: 'pick',
    candidates: [],
    index: 0,
    anchor: null,
    pointer: null,
    chain: null,
    lastKey: null,
    error: '',
    ...(walls ? { walls: true } : {}),
    ...(axis ? { axis: true } : {}),
  }
}

/**
 * Pickable edges within the cursor face tolerance, nearest first (ties by key). With `walls` the
 * candidates are the walls' exterior faces (`lockWallId`) instead of the pickable edges; with `any`
 * (Pick axis) every edge is one, pickable or not.
 *
 * `bodyHits` (Pick walls in an oblique view): the walls whose 3D body the cursor is over come
 * first, in the order given, each measured from its own entry point on the plane (the whole wall,
 * then the span there); what `input` finds on the plane follows.
 */
/** Two leaving directions within this angle tie at a joint (matches `wallSelectionChain`, SCH3). */
const PICK_CHAIN_TIE_RADIANS = (1 * Math.PI) / 180

const orientPickCandidate = (candidate: PickCandidate, reverse: boolean): PickCandidate =>
  reverse
    ? {
        ...candidate,
        start: { ...candidate.end },
        end: { ...candidate.start },
        ...(candidate.curve ? { curve: reverseCurve(candidate.curve) } : {}),
      }
    : {
        ...candidate,
        start: { ...candidate.start },
        end: { ...candidate.end },
        ...(candidate.curve ? { curve: { ...candidate.curve } } : {}),
      }

const leavingTangent = (candidate: PickCandidate, atEnd: 'start' | 'end'): Point2 => {
  const seg = {
    start: candidate.start,
    end: candidate.end,
    ...(candidate.curve ? { curve: candidate.curve } : {}),
  }
  const t = curveTangentAt(seg, atEnd === 'start' ? 0 : 1)
  if (!t) {
    const dx = candidate.end.x - candidate.start.x
    const dy = candidate.end.y - candidate.start.y
    const len = Math.hypot(dx, dy) || 1
    return atEnd === 'start' ? { x: dx / len, y: dy / len } : { x: -dx / len, y: -dy / len }
  }
  return atEnd === 'start' ? t : { x: -t.x, y: -t.y }
}

const turnAngle2D = (arriving: Point2, leaving: Point2): number =>
  Math.abs(
    Math.atan2(
      arriving.x * leaving.y - arriving.y * leaving.x,
      arriving.x * leaving.x + arriving.y * leaving.y,
    ),
  )

const pointOnPickInterior = (point: Point2, candidate: PickCandidate, tol: number): boolean => {
  if (distance(point, candidate.start) <= tol || distance(point, candidate.end) <= tol) return false
  const d = candidate.curve
    ? closestPointOnCurve(
        { start: candidate.start, end: candidate.end, curve: candidate.curve },
        point,
      ).distance
    : pointSegmentDistance(point, candidate.start, candidate.end)
  return d <= tol
}

/**
 * Walks the connected chain or loop of touching edges in `pool` starting from `start` using the
 * smallest-angle rule (SCH3): stops at a T onto another segment's middle and on a 1° tie, and never
 * doubles back over a straight edge. Returns null when no other segment connects to `start`.
 */
function buildPickChain(
  start: PickCandidate,
  pool: readonly PickCandidate[],
  walls: boolean,
): PickCandidateChain | null {
  const tol = EDGE_LOCK_TOLERANCE_MM
  const nextFrom = (
    from: PickCandidate,
    atEnd: 'start' | 'end',
  ): { seg: PickCandidate; entered: 'start' | 'end' } | null => {
    const point = atEnd === 'start' ? from.start : from.end
    const leaving = leavingTangent(from, atEnd)
    const arriving = { x: -leaving.x, y: -leaving.y }

    // Arriving along a branch that ends on another segment's middle: stop.
    for (const other of pool) {
      if (other.key === from.key) continue
      if (walls && from.wallId !== undefined && other.wallId === from.wallId) continue
      if (pointOnPickInterior(point, other, tol)) return null
    }

    const candidates: { seg: PickCandidate; entered: 'start' | 'end'; dir: Point2 }[] = []
    for (const other of pool) {
      if (other.key === from.key) continue
      if (walls && from.wallId !== undefined && other.wallId === from.wallId) continue
      const dStart = distance(point, other.start)
      const dEnd = distance(point, other.end)
      if (dStart > tol && dEnd > tol) continue
      const entered: 'start' | 'end' = dStart <= dEnd ? 'start' : 'end'
      const dir = leavingTangent(other, entered)
      // A straight edge that runs back over this one is not its continuation: the two would overlap.
      if (
        !from.curve &&
        !other.curve &&
        Math.PI - turnAngle2D(arriving, dir) < PICK_CHAIN_TIE_RADIANS
      )
        continue
      candidates.push({ seg: other, entered, dir })
    }
    if (candidates.length === 0) return null
    if (candidates.length === 1) return { seg: candidates[0].seg, entered: candidates[0].entered }

    const turns = candidates
      .map((c) => ({ ...c, turn: turnAngle2D(arriving, c.dir) }))
      .sort((a, b) => a.turn - b.turn)
    return turns[1].turn - turns[0].turn < PICK_CHAIN_TIE_RADIANS
      ? null
      : { seg: turns[0].seg, entered: turns[0].entered }
  }

  const seenKeys = new Set<string>([start.key])
  const seenWalls = new Set<string>(walls && start.wallId !== undefined ? [start.wallId] : [])
  const forward: PickCandidate[] = [orientPickCandidate(start, false)]
  let closed = false

  let current = start
  let exitEnd: 'start' | 'end' = 'end'
  for (;;) {
    const step = nextFrom(current, exitEnd)
    if (!step) break
    if (step.seg.key === start.key) {
      closed = step.entered === 'start' && forward.length >= 2
      break
    }
    if (seenKeys.has(step.seg.key)) break
    if (walls && step.seg.wallId !== undefined && seenWalls.has(step.seg.wallId)) break
    seenKeys.add(step.seg.key)
    if (walls && step.seg.wallId !== undefined) seenWalls.add(step.seg.wallId)
    // Entering `step.seg` at `start` means it already runs forward; entering at `end` reverses it.
    forward.push(orientPickCandidate(step.seg, step.entered === 'end'))
    current = step.seg
    exitEnd = step.entered === 'start' ? 'end' : 'start'
  }

  if (closed) {
    return { segments: forward, pickedIndex: 0, closed: true }
  }

  const backward: PickCandidate[] = []
  current = start
  exitEnd = 'start'
  for (;;) {
    const step = nextFrom(current, exitEnd)
    if (!step) break
    if (seenKeys.has(step.seg.key)) break
    if (walls && step.seg.wallId !== undefined && seenWalls.has(step.seg.wallId)) break
    seenKeys.add(step.seg.key)
    if (walls && step.seg.wallId !== undefined) seenWalls.add(step.seg.wallId)
    // Walking backward: the segment's `entered` end meets our current head, so we want `entered` to
    // be the oriented segment's `end` (reverse when `entered === 'start'`).
    backward.unshift(orientPickCandidate(step.seg, step.entered === 'start'))
    current = step.seg
    exitEnd = step.entered === 'start' ? 'end' : 'start'
  }

  const segments = [...backward, ...forward]
  if (segments.length <= 1) return null
  const isClosed =
    segments.length >= 2 && distance(segments[segments.length - 1].end, segments[0].start) <= tol
  return { segments, pickedIndex: backward.length, closed: isClosed }
}

export function pickCandidates(
  targets: SnapTargets,
  input: Point2,
  toleranceMm: number,
  walls = false,
  any = false,
  bodyHits: readonly SketchBodyHit[] = [],
): PickCandidate[] {
  const seen = new Set<string>()
  const extentKey = (start: Point2, end: Point2, curve?: SketchCurve): string => {
    const ends = [start, end].map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`)
    // A curve is the same extent only walked the same way with the same curve.
    return curve ? `${ends.join('|')}|${JSON.stringify(curve)}` : ends.sort().join('|')
  }
  const pick3d: PickCandidate[] = []
  if (!walls) {
    for (const segment of targets.segments) {
      if (!segment.key.startsWith(PICK_3D_SEGMENT_PREFIX)) continue
      if (!any && !segment.pickable) continue
      if (distance(segment.end, segment.start) <= EPS) continue
      const curve = segment.curve
      const extent = extentKey(segment.start, segment.end, curve)
      if (seen.has(extent)) continue
      seen.add(extent)
      pick3d.push({
        key: segment.key,
        start: { ...segment.start },
        end: { ...segment.end },
        distanceMm: 0,
        ...(curve ? { curve: { ...curve } } : {}),
      })
    }
  }
  const near = (from: Point2, wallId?: string): PickCandidate[] => {
    const result: PickCandidate[] = []
    for (const segment of targets.segments) {
      if (!walls && segment.key.startsWith(PICK_3D_SEGMENT_PREFIX)) continue
      if (walls ? segment.lockWallId === undefined : !any && !segment.pickable) continue
      if (wallId !== undefined && segment.lockWallId !== wallId) continue
      if (distance(segment.end, segment.start) <= EPS) continue
      // Pick walls measures from the wall body (the exterior face widened by `lockReach` on the
      // cursor's side).
      const reach = walls && segment.lockReach
      const cursorLeft =
        (segment.end.x - segment.start.x) * (from.y - segment.start.y) -
          (segment.end.y - segment.start.y) * (from.x - segment.start.x) >
        0
      // Pick walls copies an arc wall's face as its arc (SPL21); other wall faces are straight.
      const curve = segment.curve
      const arcReach = walls && curve && reach ? Math.max(reach.leftMm, reach.rightMm) : 0
      const distanceMm = curve
        ? Math.max(
            0,
            closestPointOnCurve({ start: segment.start, end: segment.end, curve }, from).distance -
              arcReach,
          )
        : Math.max(
            0,
            pointSegmentDistance(from, segment.start, segment.end) -
              (reach ? (cursorLeft ? reach.leftMm : reach.rightMm) : 0),
          )
      if (distanceMm > toleranceMm) continue
      // Coincident edges from different sources copy identical geometry; keep one per extent.
      const extent = extentKey(segment.start, segment.end, curve)
      if (seen.has(extent)) continue
      seen.add(extent)
      result.push({
        key: segment.key,
        start: { ...segment.start },
        end: { ...segment.end },
        distanceMm,
        ...(walls ? { wallId: segment.lockWallId } : {}),
        ...(curve ? { curve: { ...curve } } : {}),
      })
    }
    return result.sort((a, b) => a.distanceMm - b.distanceMm || a.key.localeCompare(b.key))
  }
  const singles = [
    ...(walls ? bodyHits.flatMap((hit) => near(hit.point, hit.wallId)) : pick3d),
    ...near(input),
  ]
  if (any || !singles.length) return singles

  // Offer the connected chain/loop of the nearest edge as the first Tab candidate (index 1).
  const first = singles[0]
  const poolSeen = new Set<string>([extentKey(first.start, first.end, first.curve)])
  const pool: PickCandidate[] = [first]
  const from3d = !walls && first.key.startsWith(PICK_3D_SEGMENT_PREFIX)
  for (const segment of targets.segments) {
    if (!walls && segment.key.startsWith(PICK_3D_SEGMENT_PREFIX) !== from3d) continue
    // A wall's spans lie on its whole face and would tie with it at every corner.
    if (walls ? segment.lockWallId === undefined || segment.lockSpan : !segment.pickable) continue
    if (distance(segment.end, segment.start) <= EPS) continue
    const curve = segment.curve
    const extent = extentKey(segment.start, segment.end, curve)
    if (poolSeen.has(extent)) continue
    poolSeen.add(extent)
    pool.push({
      key: segment.key,
      start: { ...segment.start },
      end: { ...segment.end },
      distanceMm: 0,
      ...(walls ? { wallId: segment.lockWallId } : {}),
      ...(curve ? { curve: { ...curve } } : {}),
    })
  }
  const chain = buildPickChain(first, pool, walls)
  if (!chain) return singles
  const chainCandidate: PickCandidate = {
    ...first,
    key: `${first.key}#chain`,
    chain,
  }
  return [first, chainCandidate, ...singles.slice(1)]
}

export const pickToleranceMm = (mmPerPixel: number) =>
  INTERACTION_DEFAULTS.cursorFaceTolerancePx * mmPerPixel

function withPointer(state: PickToolState, pointer: SketchPointer): PickToolState {
  const tolerance = pickToleranceMm(pointer.mmPerPixel)
  const stable = state.anchor && distance(pointer.input, state.anchor) <= tolerance / 3
  const candidates = pickCandidates(
    pointer.targets,
    pointer.input,
    tolerance,
    !!state.walls,
    !!state.axis,
    pointer.bodyHits,
  )
  if (stable) {
    // Keep the cycled candidate while the cursor stays put.
    const current = activePickCandidate(state)?.key
    const index = Math.max(
      0,
      candidates.findIndex((candidate) => candidate.key === current),
    )
    return { ...state, pointer, candidates, index }
  }
  return { ...state, pointer, candidates, index: 0, anchor: { ...pointer.input } }
}

export const activePickCandidate = (state: PickToolState): PickCandidate | null =>
  state.candidates.length
    ? state.candidates[
        ((state.index % state.candidates.length) + state.candidates.length) %
          state.candidates.length
      ]
    : null

/**
 * SLP10: a picked straight edge's ends land on session loose ends within the snap distance
 * (`SketchToolEnv.landOnLooseEnd`). A wall face's end lands only where the edge stays on the face
 * line (its lock holds it there); a curved edge is copied as it is.
 */
function landedCandidate(candidate: PickCandidate, env: SketchToolEnv): PickCandidate {
  const land = env.landOnLooseEnd
  if (!land || candidate.curve) return candidate
  const onFace = (point: Point2) =>
    candidate.wallId === undefined ||
    pointLineDistance(point, candidate.start, candidate.end) <= EDGE_LOCK_TOLERANCE_MM
  const end = (point: Point2) => {
    const next = land(point)
    return onFace(next) ? next : point
  }
  const start = end(candidate.start),
    finish = end(candidate.end)
  if (distance(start, finish) <= EPS) return candidate
  if (start === candidate.start && finish === candidate.end) return candidate
  return { ...candidate, start, end: finish }
}

/**
 * The tool after the session changed under it (Undo, Redo): its own chain may hold picks that are
 * gone, so it is dropped and the next pick starts a chain. The mode and the hover stay.
 */
export const pickToolAfterUndo = (state: PickToolState): PickToolState =>
  state.chain ? { ...state, chain: null, lastKey: null, error: '' } : state

export function pickToolReducer(
  state: PickToolState,
  event: PickToolEvent,
  env: SketchToolEnv,
): SketchToolStep<PickToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'cycle':
      if (!state.candidates.length) return { state }
      return { state: { ...state, index: state.index + (event.reverse ? -1 : 1) } }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      const found = activePickCandidate(moved)
      if (!found)
        return { state: { ...moved, error: moved.walls ? NO_PICK_WALL_MESSAGE : NO_PICK_MESSAGE } }
      if (moved.axis && found.curve) return { state: { ...moved, error: PICK_AXIS_CURVE_MESSAGE } }
      if (found.chain && !moved.axis) {
        const { segments, pickedIndex, closed } = found.chain
        const vertices: SketchVertex[] = []
        const locks: Record<string, string> = {}
        let hasLocks = false
        for (const seg of segments) {
          const id = env.newId()
          vertices.push({
            id,
            x: seg.start.x,
            y: seg.start.y,
            ...(seg.curve ? { curve: { ...seg.curve } } : {}),
          })
          if (seg.wallId !== undefined) {
            locks[id] = seg.wallId
            hasLocks = true
          }
        }
        if (!closed) {
          const last = segments[segments.length - 1]
          vertices.push({ id: env.newId(), x: last.end.x, y: last.end.y })
        }
        const ref = segments[pickedIndex] ?? segments[0]
        const side = curveSideOf(
          {
            start: ref.start,
            end: ref.end,
            ...(ref.curve ? { curve: ref.curve } : {}),
          },
          event.pointer.input,
        )
        const reset = { ...moved, anchor: null, index: 0, error: '' }
        return {
          state: { ...reset, chain: null, lastKey: null },
          output: {
            tool: 'pick',
            vertices,
            closed,
            ...(hasLocks ? { locks } : {}),
            side,
          },
        }
      }
      const candidate = moved.axis ? found : landedCandidate(found, env)
      // Pick walls: the segment lies on the wall's exterior face and carries the lock intent. An
      // arc wall's face (SPL21) is copied as an arc edge that carries it too.
      const picked =
        candidate.wallId !== undefined && !candidate.curve
          ? pickWallSegment(candidate.wallId, candidate, {
              chainId: 'pick',
              startVertexId: env.newId(),
              endVertexId: env.newId(),
            })
          : null
      const segment: SketchChain = picked?.chain ?? {
        id: 'pick',
        closed: false,
        vertices: [
          {
            id: env.newId(),
            x: candidate.start.x,
            y: candidate.start.y,
            ...(candidate.curve ? { curve: { ...candidate.curve } } : {}),
          },
          { id: env.newId(), x: candidate.end.x, y: candidate.end.y },
        ],
      }
      const pickedLocks: LockIntents | undefined =
        picked?.intents ??
        (candidate.wallId !== undefined && !moved.axis
          ? { [segment.vertices[0].id]: candidate.wallId }
          : undefined)
      // Pick axis: the edge is the axis; nothing joins and the tool ends.
      if (moved.axis)
        return {
          state: initialPickTool(false, true),
          output: { tool: 'pick', vertices: segment.vertices, closed: false, axis: true },
          done: true,
        }
      const reset = { ...moved, anchor: null, index: 0, error: '' }
      // The cursor's side of the picked edge, along the segment's direction (draw offset); a joined
      // chain keeps its first pick's side (a join never reverses the chain so far).
      const side = curveSideOf(
        {
          start: segment.vertices[0],
          end: segment.vertices[1],
          ...(segment.vertices[0].curve ? { curve: segment.vertices[0].curve } : {}),
        },
        event.pointer.input,
      )
      if (moved.chain && candidate.key !== moved.lastKey) {
        try {
          const current: SketchChain = { id: 'pick', closed: false, vertices: moved.chain.vertices }
          const { chain: joined, vertexIdMap } = joinChains(current, segment, env.newId)
          // The joined chain keeps the earlier intents; the new segment's intent is keyed by
          // whichever of its two vertices comes first in the joined chain (it may be reversed).
          const locks: LockIntents | undefined = pickedLocks
            ? {
                ...moved.chain.locks,
                [joined.vertices[
                  Math.min(
                    ...segment.vertices.map((vertex) =>
                      joined.vertices.findIndex((v) => v.id === vertexIdMap[vertex.id]),
                    ),
                  )
                ].id]: candidate.wallId!,
              }
            : undefined
          const ends = [joined.vertices[0], joined.vertices.at(-1)!]
          // Two curved picks close a loop of two vertices (a circle from its two arcs).
          const closes =
            joined.vertices.length >= (chainHasCurve(joined) ? 3 : 4) &&
            distance(ends[0], ends[1]) <= EPS
          if (closes) {
            const closed = setChainClosed(joined, true)
            return {
              state: { ...reset, chain: null, lastKey: null },
              output: {
                tool: 'pick',
                vertices: closed.vertices,
                closed: true,
                continues: true,
                ...(locks ? { locks } : {}),
                ...(moved.chain.side ? { side: moved.chain.side } : {}),
              },
            }
          }
          return {
            state: {
              ...reset,
              chain: {
                vertices: joined.vertices,
                ...(locks ? { locks } : {}),
                ...(moved.chain.side ? { side: moved.chain.side } : {}),
              },
              lastKey: candidate.key,
            },
            output: {
              tool: 'pick',
              vertices: joined.vertices,
              closed: false,
              continues: true,
              ...(locks ? { locks } : {}),
              ...(moved.chain.side ? { side: moved.chain.side } : {}),
            },
          }
        } catch (error) {
          if (!(error instanceof SketchEditError)) throw error
          // Not coincident (or not joinable): start a new chain below.
        }
      }
      return {
        state: {
          ...reset,
          chain: {
            vertices: segment.vertices,
            ...(pickedLocks ? { locks: pickedLocks } : {}),
            side,
          },
          lastKey: candidate.key,
        },
        output: {
          tool: 'pick',
          vertices: segment.vertices,
          closed: false,
          ...(pickedLocks ? { locks: pickedLocks } : {}),
          side,
        },
      }
    }
    case 'escape':
      if (state.chain) return { state: { ...state, chain: null, lastKey: null, error: '' } }
      return { state: initialPickTool(state.walls, state.axis), done: true }
    case 'cancel':
      return { state: initialPickTool(state.walls, state.axis), done: true }
  }
}
