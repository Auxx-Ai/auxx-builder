/**
 * The look of a pixel-width overlay line (`OverlayLine` with a numeric width): exactly the inputs
 * its `LineMaterial` is made of (`createPixelLineMaterial`), and the key under which lines of one
 * look borrow one material from their scene's registry.
 *
 * Per-object values never belong here: render order, painter priority and ordering token, positions,
 * frustum culling, and what is written per draw (screen dash scale, off-screen resolution).
 */
import { Color } from 'three'

/**
 * Depth behaviour: `occlude` tests and writes depth, `test` is hidden behind model content
 * without hiding anything itself, `overlay` ignores depth (draw order alone decides).
 */
export type OverlayDepth = 'occlude' | 'test' | 'overlay'

/**
 * Dash pattern. `world` lengths are millimeters along the line; `screen` lengths are CSS pixels
 * at any zoom (2D views, where zoom is CSS pixels per millimeter). Four values are dash, gap,
 * dash, gap; six (the `phantom` pattern) dash, gap, dash, gap, dash, gap.
 */
export interface OverlayDash {
  space: 'world' | 'screen'
  /**
   * Alternating on and off lengths, an even count of at least two (PT9: any number of pairs; the
   * line material draws every one).
   */
  pattern: readonly number[]
}

/** What `createPixelLineMaterial` builds: `OverlayLine`'s pixel-width props. */
export interface PixelLineMaterialOptions {
  color: string
  /** CSS pixels (already scaled for paper off screen). */
  lineWidth: number
  depth: OverlayDepth
  dash?: OverlayDash | null | undefined
  opacity?: number
  transparent?: boolean | undefined
  toneMapped?: boolean
  unclipped?: boolean
  depthBias?: boolean | number
}

/** `PixelLineMaterialOptions` with every default applied: equal looks make equal materials. */
export interface PixelLineLook {
  color: string
  lineWidth: number
  depth: OverlayDepth
  dash: OverlayDash | null
  opacity: number
  transparent: boolean
  toneMapped: boolean
  unclipped: boolean
  /** The bias cap in mm (`true` is `DEFAULT_DEPTH_BIAS_MM`), or false. */
  depthBias: number | false
}

/**
 * The bias cap of `depthBias: true` (mm), as the depth-bias patch applies it. The bias grows with
 * the zoom out, so the cap must stay below the thinnest layer that hides an edge under it: at
 * 20 mm, the tops of walls drew through a 5/8 in (15.9 mm) roof deck. Half a stroke widens the
 * reach further (its pixels keep the centreline's depth), hence the margin. A lower cap thins the
 * strokes of zoomed-out edges whose own faces come nearer beside them (inside corners, wall bases).
 */
const DEFAULT_DEPTH_BIAS_MM = 10

/** The look of a pixel-width line with these material inputs (defaults applied). */
export function pixelLineLook({
  color,
  lineWidth,
  depth,
  dash,
  opacity = 1,
  transparent,
  toneMapped = false,
  unclipped = false,
  depthBias = false,
}: PixelLineMaterialOptions): PixelLineLook {
  return {
    color,
    lineWidth,
    depth,
    dash: dash ?? null,
    opacity,
    transparent: transparent ?? opacity < 1,
    toneMapped,
    unclipped,
    depthBias: depthBias === true ? DEFAULT_DEPTH_BIAS_MM : depthBias || false,
  }
}

/**
 * The registry key of `look`: names every material input. The color keys by its hex, as the
 * material holds it; the dash keys by its space too (a world-dashed line never writes the dash
 * scale that a screen-dashed one writes per draw, so they must not share).
 */
export function pixelLineLookKey(look: PixelLineLook): string {
  const dash = look.dash ? `${look.dash.space}:${look.dash.pattern.join(',')}` : '-'
  return [
    'pixel-line',
    new Color(look.color).getHexString(),
    look.lineWidth,
    look.depth,
    dash,
    look.opacity,
    look.transparent ? 't' : 'f',
    look.toneMapped ? 't' : 'f',
    look.unclipped ? 't' : 'f',
    look.depthBias === false ? '-' : look.depthBias,
  ].join('|')
}
