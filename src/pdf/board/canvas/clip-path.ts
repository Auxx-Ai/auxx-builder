/**
 * A clip's loops and masks on a 2D canvas, shared by the board canvas (`painter.ts`) and the
 * off-screen pictures (`clip-pictures.ts`, PNG export):
 *
 * - `traceLoops`: the path of closed loops in page mm under the context's current transform (page
 *   mm → device, a similarity), arcs as true arcs. Clip or fill it with `'evenodd'` so a loop
 *   inside another is a hole.
 * - `paintClipMasks`: each mask filled paper white (even-odd: a mask may have holes), then its
 *   outline in the board's line style, over the page and markups drawn inside the clip.
 */
import { arcOfBulge } from '../../../board/loops'
import type { BoardLoop, BoardMask } from '../../../board/model'
import { type Affine2 } from '../../../geometry/affine2'
import { BOARD_DASHES, dashes } from '../connector-drawing'

type PathContext = Pick<
  CanvasRenderingContext2D,
  'beginPath' | 'moveTo' | 'lineTo' | 'arc' | 'closePath'
>

/** Adds closed `loops` (page mm) to the current path, arcs as arcs; does not begin a path. */
export function traceLoops(ctx: PathContext, loops: readonly BoardLoop[]): void {
  for (const loop of loops) {
    if (loop.length < 2) continue
    ctx.moveTo(loop[0].x, loop[0].y)
    loop.forEach((start, index) => {
      const end = loop[(index + 1) % loop.length]
      const arc = arcOfBulge(start, end, start.bulge)
      if (arc)
        ctx.arc(
          arc.center.x,
          arc.center.y,
          arc.radius,
          arc.startAngle,
          arc.startAngle + arc.sweep,
          arc.sweep < 0,
        )
      else if (index < loop.length - 1) ctx.lineTo(end.x, end.y)
    })
    ctx.closePath()
  }
}

type MaskContext = PathContext &
  Pick<
    CanvasRenderingContext2D,
    | 'save'
    | 'restore'
    | 'setTransform'
    | 'fill'
    | 'stroke'
    | 'setLineDash'
    | 'fillStyle'
    | 'strokeStyle'
    | 'lineWidth'
    | 'globalAlpha'
  >

/**
 * Paints `masks` (DB23) through `toDevice` (page mm → device px): paper white with even-odd, then
 * each outline at its width (board mm, so `devicePxPerBoardMm`). Leaves the transform as found.
 */
export function paintClipMasks(
  ctx: MaskContext,
  masks: readonly BoardMask[] | undefined,
  toDevice: Affine2,
  options: { paper: string; devicePxPerBoardMm: number },
): void {
  if (!masks?.length) return
  for (const mask of masks) {
    ctx.save()
    ctx.setTransform(...toDevice)
    ctx.beginPath()
    traceLoops(ctx, mask.loops)
    ctx.fillStyle = options.paper
    ctx.fill('evenodd')
    ctx.restore()
    const outline = mask.outline
    if (!outline || !(outline.widthMm > 0)) continue
    ctx.save()
    ctx.setTransform(...toDevice)
    ctx.beginPath()
    traceLoops(ctx, mask.loops)
    // Line widths are in the path's units (page mm): board mm through the clip's scale.
    const scale = Math.hypot(toDevice[0], toDevice[1]) || 1
    const width = (outline.widthMm * options.devicePxPerBoardMm) / scale
    ctx.lineWidth = width
    ctx.strokeStyle = outline.color
    ctx.globalAlpha *= outline.opacity ?? 1
    ctx.setLineDash(dashes(BOARD_DASHES.style[outline.dash], width))
    ctx.stroke()
    ctx.restore()
  }
}
