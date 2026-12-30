/**
 * The Perimeter strip tool: picks a chain of edges on one clip. Each click is a corner (snapped to
 * the page's markup vertices; Shift keeps the edge square to the page); a click on the first corner
 * closes it; double-click or Enter ends it open; Alt-click takes the outline of the zone or area
 * under the pointer whole. The chain goes to the pane (`onStrip`), in page mm.
 */
import { applyAffine, invertAffine } from '../../../../geometry/affine2'
import type { BoardPagePoint, BoardPoint } from '../../../../board/model'
import { CONNECTOR_LOOK } from '../../connector-drawing'
import { paintStripDraft } from '../../strip-drawing'
import type { BoardCanvasTool, BoardToolHost } from './tool'

/** The chain so far: on one clip, page mm. */
interface StripDraft {
  clipId: string
  points: BoardPagePoint[]
}

export function createStripTool(): BoardCanvasTool {
  let draft: StripDraft | null = null
  let pointer: BoardPoint | null = null

  /** The chain picked so far as a strip, closed or open; the chain is dropped. */
  const finish = (host: BoardToolHost, closed: boolean) => {
    const done = draft
    draft = null
    if (done && done.points.length >= (closed ? 3 : 2))
      host.events.onStrip?.(done.clipId, done.points, closed)
    host.schedule()
  }

  return {
    id: 'strip',
    cursor: 'crosshair',
    hovers: true,
    busy: () => false,
    reset() {
      draft = null
    },
    cancel(host) {
      if (!draft) return false
      draft = null
      host.schedule()
      return true
    },

    down({ board, altKey, shiftKey }, host) {
      if (host.readOnly) return false
      const scene = host.scene()
      const current = draft
      const clip = current
        ? (scene.clips.find((item) => item.id === current.clipId) ?? null)
        : scene.clipAt(board)
      if (!clip) return false
      const frame = scene.frameOf(clip.id)
      if (!frame) return false
      let page = applyAffine(invertAffine(frame.toBoard), board)
      const tolerance =
        (CONNECTOR_LOOK.hitPx * 1.5 * host.mmPerPixel()) / scene.placementOf(clip).zoom
      if (altKey && !current) {
        const loop = host.events.stripLoopAt?.(clip, page)
        if (loop && loop.length >= 3) host.events.onStrip?.(clip.id, loop, true)
        host.schedule()
        return false
      }
      if (current && current.points.length >= 3) {
        const first = current.points[0]
        if (Math.hypot(first.x - page.x, first.y - page.y) <= tolerance) {
          finish(host, true)
          return false
        }
      }
      const snap = host.events.stripSnap?.(clip, page, tolerance) ?? null
      if (snap) page = snap
      else if (shiftKey && current?.points.length) {
        const last = current.points[current.points.length - 1]
        page =
          Math.abs(page.x - last.x) >= Math.abs(page.y - last.y)
            ? { x: page.x, y: last.y }
            : { x: last.x, y: page.y }
      }
      if (current) current.points.push(page)
      else draft = { clipId: clip.id, points: [page] }
      host.schedule()
      return false
    },

    move({ board }, host) {
      pointer = board
      if (draft) host.schedule()
    },
    up() {},
    leave() {
      pointer = null
    },

    doubleClick(_pointer, host) {
      finish(host, false)
    },

    keyDown(event, host) {
      if (event.key !== 'Enter' || !draft) return false
      event.preventDefault()
      event.stopPropagation()
      finish(host, false)
      return true
    },

    paint({ ctx, screen, dpr }, layer, host) {
      if (layer !== 'top' || !draft) return
      const frame = host.scene().frameOf(draft.clipId)
      if (frame)
        paintStripDraft(
          ctx,
          draft.points.map((p) => applyAffine(frame.toBoard, p)),
          pointer,
          screen,
          dpr,
        )
    },
  }
}
