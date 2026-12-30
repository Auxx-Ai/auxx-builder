/**
 * The hover links between the References panel and the canvas: a row hovered (or previewed) rings
 * its callout on the clip, and a callout hovered on a listed clip highlights its row. Drawn over
 * the canvas as a ring in screen px, so the painter is not touched; the callouts are the drawing
 * index's, as the Connector tool's spots (`calloutSpotsOf`).
 */
import { type PointerEvent as ReactPointerEvent, useRef } from 'react'
import { clipItemFrame } from '../../board/connectors'
import type { BoardDocument } from '../../board/document'
import type { BoardClip, BoardPoint } from '../../board/model'
import { applyAffine } from '../../geometry/affine2'
import type { PdfCamera } from '../workspace/contracts'
import { type BoardViewport, boardToScreen, screenToBoard } from './board-camera'
import { type BoardReferenceCache, calloutSpotsOf } from './board-references'
import type { ReferenceHighlight } from './use-board-reference-list'

/** The ring's radius, CSS px, and how far from a callout's centre a pointer still hovers it. */
const RING_PX = 16
const HOVER_SLACK_MM = 1.5

type RotationOf = (documentId: string, pageId: string) => number

const clipOf = (board: BoardDocument, id: string) =>
  board.items.find((item): item is BoardClip => item.kind === 'clip' && item.id === id) ?? null

/** Page point `point` of `clip` on the board. */
function boardPointOf(clip: BoardClip, point: BoardPoint, rotationOf: RotationOf): BoardPoint {
  const frame = clipItemFrame(
    clip,
    clip.placement,
    rotationOf(clip.source.documentId, clip.source.pageId),
  )
  return applyAffine(frame.toBoard, point)
}

/** The ring around the highlighted callout. */
export function BoardReferenceHighlight(props: {
  highlight: ReferenceHighlight
  board: BoardDocument
  camera: PdfCamera
  viewport: BoardViewport
  rotationOf: RotationOf
}) {
  const clip = clipOf(props.board, props.highlight.clipId)
  if (!clip || !props.viewport.width) return null
  const at = boardToScreen(
    props.camera,
    props.viewport,
    boardPointOf(clip, props.highlight.point, props.rotationOf),
  )
  const preview = props.highlight.kind === 'preview'
  return (
    <div
      aria-hidden
      data-reference-highlight={props.highlight.kind}
      className={`absolute rounded-full border-2 ${preview ? 'border-primary bg-primary/15' : 'border-primary/70 bg-primary/10'}`}
      style={{
        left: at.x - RING_PX,
        top: at.y - RING_PX,
        width: RING_PX * 2,
        height: RING_PX * 2,
      }}
    />
  )
}

/**
 * The canvas's pointer moves while the panel is open: the callout of a listed clip under the
 * pointer (or none) goes to `onHover`. Returns the props for the canvas's host.
 */
export function useCalloutHover(input: {
  enabled: boolean
  board: BoardDocument
  clipIds: readonly string[]
  camera: PdfCamera
  viewport: BoardViewport
  references: BoardReferenceCache
  rotationOf: RotationOf
  onHover(callout: { clipId: string; calloutId: string } | null): void
}) {
  const latest = useRef(input)
  latest.current = input
  const last = useRef<string | null>(null)
  const report = (hit: { clipId: string; calloutId: string } | null) => {
    const key = hit ? `${hit.clipId}|${hit.calloutId}` : null
    if (key === last.current) return
    last.current = key
    latest.current.onHover(hit)
  }
  if (!input.enabled) return {}
  return {
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const { board, clipIds, camera, viewport, references, rotationOf } = latest.current
      if (!clipIds.length || event.buttons) return
      const box = event.currentTarget.getBoundingClientRect()
      const at = screenToBoard(camera, viewport, {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      })
      const reading = references.current()
      let best: { clipId: string; calloutId: string; distance: number } | null = null
      for (const id of clipIds) {
        const clip = clipOf(board, id)
        if (!clip) continue
        for (const spot of calloutSpotsOf(clip, reading)) {
          const centre = boardPointOf(clip, spot.center, rotationOf)
          const reach = (Math.max(spot.widthMm, spot.heightMm) / 2) * clip.placement.zoom
          const distance = Math.hypot(at.x - centre.x, at.y - centre.y)
          if (distance > reach + HOVER_SLACK_MM) continue
          if (!best || distance < best.distance)
            best = { clipId: clip.id, calloutId: spot.id, distance }
        }
      }
      report(best ? { clipId: best.clipId, calloutId: best.calloutId } : null)
    },
    onPointerLeave() {
      report(null)
    },
  }
}
