/**
 * Select, the board's default tool:
 *
 * - A click selects the item on top (Shift adds or removes it); a click on empty board clears the
 *   selection (Shift keeps it).
 * - A drag on an item moves the selection (the item alone when it was not selected), with what lies
 *   on a moved strip's band (`stripRiders`); a drag on empty board is a marquee that selects what
 *   lies wholly inside it (Shift adds).
 * - The grips of the selection: a single clip's corners (zoom about the opposite corner) and turn
 *   grip (right angles attract, Shift 15° steps); a single annotation's markup grips; a single
 *   connector's bends (drag; double-click removes) and leg middles (drag out a new bend).
 * - ⌘-click (Ctrl-click off macOS) on a clip opens its source page at its region (DB5) and changes nothing else.
 * - Double-click edits a text or note, else starts Edit sketch on a clip (it no longer opens the
 *   source).
 * - Locked clips and annotations show no grips and do not move: a drag on locked items alone moves
 *   nothing, and locked items in a moved selection stay.
 *
 * Each release is one undo step, through the pane (`onMove`, `onPlace`, `onBends`,
 * `onEditAnnotations`).
 */
import { boardItemFrame } from '../../../../board/connectors'
import { clipOutline, rotatedPlacement, zoomedPlacement } from '../../../../board/geometry'
import { boundsOf } from '../../../../geometry/vec2'
import {
  boardItemLocked,
  type BoardMarkupItem,
  type BoardPlacement,
  type BoardPoint,
} from '../../../../board/model'
import { stripRiders } from '../../../../board/strips'
import { type MarkupGripKey, markupGripEdit } from '../../../edit/grips'
import { annotationHasText, annotationWithGeometry } from '../../annotations'
import { itemMarkup, markupItemBounds } from '../../markups'
import { BOARD_DASHES, CONNECTOR_LOOK, dashes } from '../../connector-drawing'
import { BOARD_LOOK } from '../board-look'
import { annotationGrips, clipGrips, connectorHandleAt } from '../grips'
import type { BoardPreview } from '../scene'
import { type BoardCanvasTool, type BoardToolHost, opensSource } from './tool'

type SelectGesture =
  | { kind: 'press'; start: BoardPoint; board: BoardPoint; hit: string | null; additive: boolean }
  /** A drag on locked items (DB20): nothing moves (the press already selected them). */
  | { kind: 'held' }
  | { kind: 'move'; start: BoardPoint; ids: string[]; delta: BoardPoint }
  | { kind: 'turn'; id: string; from: BoardPoint; placement: BoardPlacement }
  | { kind: 'zoom'; id: string; anchor: BoardPoint; from: BoardPoint; placement: BoardPlacement }
  | { kind: 'marquee'; start: BoardPoint; end: BoardPoint; additive: boolean }
  /** A connector's bend dragged (`added`: pulled out of a leg's middle). */
  | {
      kind: 'bend'
      id: string
      index: number
      bends: BoardPoint[]
      added: boolean
      start: BoardPoint
      moved: boolean
    }
  | { kind: 'grip'; id: string; key: MarkupGripKey; preview: BoardMarkupItem }

/** A free turn within `turnAttractDeg` of a right angle lands on it. */
export function attractRightAngle(placement: BoardPlacement): BoardPlacement {
  const nearest = Math.round(placement.rotationDeg / 90) * 90
  return Math.abs(nearest - placement.rotationDeg) <= BOARD_LOOK.turnAttractDeg
    ? { ...placement, rotationDeg: nearest % 360 }
    : placement
}

/** The ids of the items wholly inside the box `start`–`end` (board mm), as drawn now. */
export function itemsInside(host: BoardToolHost, start: BoardPoint, end: BoardPoint): string[] {
  const scene = host.scene()
  const box = boundsOf([start, end])
  const within = (outline: { x: number; y: number; width: number; height: number }) =>
    outline.x >= box.x &&
    outline.y >= box.y &&
    outline.x + outline.width <= box.x + box.width &&
    outline.y + outline.height <= box.y + box.height
  const inside = [
    ...scene.clips
      .filter((clip) =>
        within(boundsOf(clipOutline(clip.source.region, clip.placement, scene.pageRotation(clip)))),
      )
      .map((clip) => clip.id),
    ...scene.annotations
      .filter((annotation) => within(markupItemBounds(annotation)))
      .map((annotation) => annotation.id),
    ...scene.strips
      .filter((strip) => within(boundsOf(boardItemFrame(strip)?.outline ?? [])))
      .map((strip) => strip.id),
  ]
  for (const route of scene.resolvedConnectors())
    if (
      route.points.every(
        (p) =>
          p.x >= box.x && p.y >= box.y && p.x <= box.x + box.width && p.y <= box.y + box.height,
      )
    )
      inside.push(route.id)
  return inside
}

/** The ids of the board's locked items (clips and markups save a lock). */
export function lockedIds(host: Pick<BoardToolHost, 'board'>): Set<string> {
  return new Set(host.board.items.filter(boardItemLocked).map((item) => item.id))
}

export function createSelectTool(): BoardCanvasTool {
  let gesture: SelectGesture | null = null
  const near = (a: BoardPoint, b: BoardPoint, px: number) => Math.hypot(a.x - b.x, a.y - b.y) <= px

  return {
    id: 'select',
    hovers: true,
    busy: () => gesture !== null,
    reset() {
      gesture = null
    },
    cancel() {
      if (!gesture) return false
      gesture = null
      return true
    },

    preview(): BoardPreview | null {
      switch (gesture?.kind) {
        case 'move':
          return { move: { ids: gesture.ids, delta: gesture.delta } }
        case 'turn':
        case 'zoom':
          return { placement: { id: gesture.id, placement: gesture.placement } }
        case 'bend':
          return { bends: { id: gesture.id, bends: gesture.bends } }
        case 'grip':
          return { annotation: gesture.preview }
        default:
          return null
      }
    },

    down(pointer, host) {
      const { at, board, shiftKey } = pointer
      const ids = host.selection.get().ids
      const scene = host.scene()
      // ⌘-click (Ctrl-click off macOS) on a clip opens its source (DB5): no selection change, no drag.
      if (opensSource(pointer)) {
        const hit = scene.hitIdAt(board, host.mmPerPixel())
        const clip = hit ? scene.clips.find((item) => item.id === hit) : undefined
        if (clip) {
          host.events.onOpenSource(clip)
          return false
        }
      }
      const handle = host.readOnly ? null : connectorHandleAt(scene, ids, at, host.toScreen)
      if (handle) {
        gesture = {
          kind: 'bend',
          id: handle.connector.id,
          index: handle.index,
          bends: handle.bends,
          added: handle.added,
          start: at,
          moved: false,
        }
        return true
      }
      const annotation = scene.selectedAnnotation(ids)
      // A locked item shows a padlock and no grips (DB20): nothing to turn, zoom or reshape.
      if (annotation && !annotation.markup.locked && !host.readOnly) {
        const grip = annotationGrips(annotation, host.mmPerPixel()).find((candidate) =>
          near(host.toScreen(candidate.point), at, BOARD_LOOK.gripPx),
        )
        if (grip) {
          gesture = { kind: 'grip', id: annotation.id, key: grip.key, preview: annotation }
          return true
        }
      }
      const single = scene.selectedClip(ids)
      if (single && !single.locked && !host.readOnly) {
        const grips = clipGrips(scene, single, host.toScreen)
        if (near(grips.turn, at, BOARD_LOOK.gripPx)) {
          gesture = { kind: 'turn', id: single.id, from: board, placement: single.placement }
          return true
        }
        const corner = grips.corners.findIndex((p) => near(p, at, BOARD_LOOK.gripPx))
        if (corner >= 0) {
          gesture = {
            kind: 'zoom',
            id: single.id,
            anchor: grips.cornersBoard[(corner + 2) % 4],
            from: grips.cornersBoard[corner],
            placement: single.placement,
          }
          return true
        }
      }
      gesture = {
        kind: 'press',
        start: at,
        board,
        hit: scene.hitIdAt(board, host.mmPerPixel()),
        additive: shiftKey,
      }
      return true
    },

    move({ at, board, shiftKey }, host) {
      const current = gesture
      if (!current) return
      if (current.kind === 'bend') {
        if (Math.hypot(at.x - current.start.x, at.y - current.start.y) >= BOARD_LOOK.dragStartPx)
          current.moved = true
        if (current.moved) current.bends[current.index] = board
        host.schedule()
        return
      }
      if (current.kind === 'press') {
        if (Math.hypot(at.x - current.start.x, at.y - current.start.y) < BOARD_LOOK.dragStartPx)
          return
        const selection = host.selection.get().ids
        if (current.hit && !host.readOnly) {
          const ids = selection.includes(current.hit) ? [...selection] : [current.hit]
          if (!selection.includes(current.hit)) host.selection.select(ids)
          // Locked items stay where they are (DB20); a drag on locked items alone moves nothing.
          const locked = lockedIds(host)
          const movable = ids.filter((id) => !locked.has(id))
          if (!movable.length) {
            gesture = { kind: 'held' }
            return
          }
          // What lies on a moved strip's band moves with it (DB16).
          const riders = stripRiders(host.board.items, movable, host.scene().frameOf).filter(
            (id) => !locked.has(id),
          )
          gesture = {
            kind: 'move',
            start: current.board,
            ids: [...movable, ...riders],
            delta: { x: 0, y: 0 },
          }
        } else
          gesture = {
            kind: 'marquee',
            start: current.board,
            end: board,
            additive: current.additive,
          }
      }
      const next = gesture
      if (next?.kind === 'move')
        next.delta = { x: board.x - next.start.x, y: board.y - next.start.y }
      else if (next?.kind === 'marquee') next.end = board
      else if (next?.kind === 'grip') {
        const annotation = host.scene().annotations.find((item) => item.id === next.id)
        const geometry = annotation
          ? markupGripEdit(itemMarkup(annotation), next.key, board, {
              mmPerPixel: host.mmPerPixel(),
              shiftKey,
            })
          : null
        if (annotation && geometry) next.preview = annotationWithGeometry(annotation, geometry)
      } else if (next?.kind === 'turn') {
        const clip = host.scene().clips.find((item) => item.id === next.id)
        if (clip) {
          const free = rotatedPlacement(clip.placement, next.from, board)
          next.placement = shiftKey
            ? rotatedPlacement(clip.placement, next.from, board, BOARD_LOOK.turnStepDeg)
            : attractRightAngle(free)
        }
      } else if (next?.kind === 'zoom') {
        const clip = host.scene().clips.find((item) => item.id === next.id)
        if (clip) next.placement = zoomedPlacement(clip.placement, next.anchor, next.from, board)
      }
      host.schedule()
    },

    up(_pointer, host) {
      const current = gesture
      gesture = null
      if (!current) return
      const { events, selection } = host
      if (current.kind === 'bend') {
        if (current.moved)
          events.onBends?.(current.id, current.bends, current.added ? 'Add bend' : 'Move bend')
      } else if (current.kind === 'press') {
        if (!current.hit) {
          if (!current.additive) selection.clear()
        } else selection.select([current.hit], current.additive ? 'toggle' : 'replace')
      } else if (current.kind === 'move') {
        if (current.delta.x || current.delta.y) events.onMove(current.ids, current.delta)
      } else if (current.kind === 'turn')
        events.onPlace(current.id, current.placement, 'Rotate clip')
      else if (current.kind === 'zoom') events.onPlace(current.id, current.placement, 'Zoom clip')
      else if (current.kind === 'grip') {
        const before = host.scene().annotations.find((item) => item.id === current.id)
        if (before && current.preview !== before)
          events.onEditAnnotations?.([current.preview], 'Edit annotation')
      } else if (current.kind === 'marquee') {
        const inside = itemsInside(host, current.start, current.end)
        selection.select(inside, current.additive ? 'add' : 'replace')
      }
    },

    doubleClick(pointer, host) {
      const { at, board } = pointer
      // The second click of a ⌘ (Ctrl off macOS) double-click opened the source again: nothing more.
      if (opensSource(pointer)) return
      const scene = host.scene()
      const ids = host.selection.get().ids
      // A double-click on a bend of the selected connector removes it.
      const handle = host.readOnly ? null : connectorHandleAt(scene, ids, at, host.toScreen)
      if (handle && !handle.added) {
        host.events.onBends?.(
          handle.connector.id,
          handle.bends.filter((_, index) => index !== handle.index),
          'Remove bend',
        )
        return
      }
      const annotation = scene.annotationAt(board, host.mmPerPixel())
      if (annotation) {
        if (annotationHasText(annotation) && !annotation.markup.locked && !host.readOnly)
          host.events.onEditText?.(annotation)
        return
      }
      if (scene.connectorAt(board, CONNECTOR_LOOK.hitPx * host.mmPerPixel())) return
      const hit = scene.clipAt(board)
      if (hit && !host.readOnly) host.events.onEditClip?.(hit.id)
    },

    paint({ ctx, dpr, colors }, layer, host) {
      if (layer !== 'top' || gesture?.kind !== 'marquee') return
      const a = host.toScreen(gesture.start)
      const b = host.toScreen(gesture.end)
      ctx.strokeStyle = colors.selection
      ctx.lineWidth = dpr
      ctx.setLineDash(dashes(BOARD_DASHES.marquee, dpr))
      ctx.strokeRect(
        Math.min(a.x, b.x) * dpr,
        Math.min(a.y, b.y) * dpr,
        Math.abs(a.x - b.x) * dpr,
        Math.abs(a.y - b.y) * dpr,
      )
      ctx.setLineDash([])
    },
  }
}
