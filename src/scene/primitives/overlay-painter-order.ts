import type { RenderItem } from 'three/src/renderers/webgl/WebGLRenderLists.js'

/** Original opaque line or transparent object priority when a line anchors a shared batch. */
export interface OverlayLineOrderingToken {
  priority?: number
  transparentPriority?: number
}

/** Native transparent depth order, with only a batch's original object id substituted. */
export function overlayTransparentPainterSort(a: RenderItem, b: RenderItem): number {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  if (a.z !== b.z) return b.z - a.z
  const priority = (item: RenderItem) => {
    const token = item.object.userData.overlayLineOrderingToken as
      | OverlayLineOrderingToken
      | undefined
    return token?.transparentPriority ?? item.id
  }
  return priority(a) - priority(b)
}

let lastOverlayLinePriority = 0

/**
 * A new overlay line's opaque painter priority, taken where the line builds its object and again
 * whenever its look changes (where it used to make a new material). Priorities rise with creation,
 * as material ids did while every line made its own material, so the relative order of lines is
 * unchanged; keying on the line keeps lines that share one material apart.
 */
export function nextOverlayLinePriority(): number {
  lastOverlayLinePriority += 1
  return lastOverlayLinePriority
}

/**
 * Opaque plan overlays would otherwise sort by material id after their integer render order.
 * Encode the line's own priority (`nextOverlayLinePriority`) in the order instead, so lines that
 * share a material keep their creation order and replacing a strip with a new batch keeps its
 * place (the batch inherits its anchor line's priority through the token). Transparent lines
 * keep their existing depth/painter ordering; Isometric opts out entirely.
 */
export function overlayPainterOrder(
  renderOrder: number,
  linePriority: number,
  transparent: boolean,
  enabled: boolean,
  token?: OverlayLineOrderingToken,
): number {
  if (!enabled || transparent) return renderOrder
  if (token) token.priority ??= linePriority
  return renderOrder + (token?.priority ?? linePriority) * 1e-9
}
