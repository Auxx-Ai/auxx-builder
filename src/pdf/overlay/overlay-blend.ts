/**
 * How Two colors is drawn, pure and tested without a canvas:
 *
 * - **The sheet shown, tinted** (`overlayPageTint`, `withPageTint`): while a Two colors overlay is
 *   on, every page with an overlaid view that has sources takes the sheet's tint as a Lighten,
 *   `max(texel, tint)`: black ink takes the color, white paper stays white. The whole page, not the
 *   view's box (a region tint would leave the title block black beside the view). The page view
 *   patches its tile materials with one fragment line, the tint a uniform.
 * - **The overlaid sheet, multiplied** (`OVERLAY_MULTIPLY_BLEND`): the overlay's fragment is
 *   `mix(1, tint, ink × opacity)` with full alpha, blended as frame × overlay, so its paper changes
 *   nothing and its ink darkens what lies under it. Black + color and Own colors keep alpha
 *   blending.
 *
 * On Dim and Dark the Lighten comes before the page's tone, so a page's ink takes the tone of its
 * color. Dim's paper is white times one value, so the multiply still holds: a line on both is
 * black. Dark cannot multiply: a line on both must be the page's light ink, and red plus green
 * light is not white. `withPageCompare` writes the page's ink into the frame's alpha, the one
 * channel a blend can read that does not show, and `OVERLAY_DARK_INK_BLEND` and
 * `OVERLAY_DARK_SHARED_BLEND` mix the four colors from it, without reading the frame.
 */
import {
  AddEquation,
  OneFactor,
  OneMinusDstAlphaFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  SrcColorFactor,
  ZeroFactor,
} from 'three'
import { PAGE_TONE_UNIFORMS } from '../appearance/tone'
import type { LiveOverlayView, OverlayColorsInForce } from './live-overlay'

/** The page tint in force: its color and the pages it covers. */
export interface OverlayPageTint {
  color: string
  pageIds: ReadonlySet<string>
}

/**
 * The page tint of a pane's overlay: the sheet shown's color (`colors.page`, Two colors only) over
 * the pages holding an overlaid view with sources; null when there is none. Flicker and Swipe do
 * not change it: the page stays tinted while the overlay blinks or outside the swipe.
 */
export function overlayPageTint(
  overlay:
    | {
        views: ReadonlyMap<string, readonly LiveOverlayView[]>
        colors: Pick<OverlayColorsInForce, 'page'>
      }
    | null
    | undefined,
): OverlayPageTint | null {
  const color = overlay?.colors.page
  if (!overlay || !color) return null
  const pageIds = new Set<string>()
  for (const [pageId, views] of overlay.views)
    if (views.some((view) => view.sources.length > 0)) pageIds.add(pageId)
  return pageIds.size ? { color, pageIds } : null
}

/** The program cache key of a page tile patched by `withPageTint`. */
export const PAGE_TINT_PROGRAM_KEY = 'pdf-page-tint'

/** The uniform `withPageTint` reads (a linear `Color`; black leaves the tile as drawn). */
export const PAGE_TINT_UNIFORM = 'pageTint'

const MAP_FRAGMENT = '#include <map_fragment>'

/**
 * `meshBasicMaterial`'s fragment shader with the Lighten after the map is sampled:
 * `max(diffuse, pageTint)`. Throws when the shader has no map chunk (three.js changed).
 */
export function withPageTint(fragmentShader: string): string {
  if (!fragmentShader.includes(MAP_FRAGMENT))
    throw new Error('withPageTint: the fragment shader has no map chunk')
  return `uniform vec3 ${PAGE_TINT_UNIFORM};\n${fragmentShader.replace(
    MAP_FRAGMENT,
    `${MAP_FRAGMENT}\n\tdiffuseColor.rgb = max( diffuseColor.rgb, ${PAGE_TINT_UNIFORM} );`,
  )}`
}

/**
 * The overlay's blending in Two colors: the frame's color times the overlay's (`ZeroFactor`,
 * `SrcColorFactor`), the frame's alpha kept.
 */
export const OVERLAY_MULTIPLY_BLEND = Object.freeze({
  blendEquation: AddEquation,
  blendSrc: ZeroFactor,
  blendDst: SrcColorFactor,
  blendEquationAlpha: AddEquation,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
})

/** The uniform `withPageCompare` reads: 1 writes the page's ink into the frame's alpha (Dark). */
export const PAGE_INK_ALPHA_UNIFORM = 'pageInkAlpha'

/** The uniforms of the sheet's two colors on Dark, encoded: its paper and its ink. */
export const PAGE_COMPARE_PAPER_UNIFORM = 'pageComparePaper'
export const PAGE_COMPARE_INK_UNIFORM = 'pageCompareInkColor'

/** The program cache key of a page tile patched by `withPageCompare`. */
export const PAGE_COMPARE_PROGRAM_KEY = 'pdf-page-compare'

/** Darkness of a linear color, as the overlay's shader reads its ink. */
const LUMA = 'vec3( 0.2126, 0.7152, 0.0722 )'

/**
 * GLSL: 1 where a tile's uv lies on a photo left out of the tone (`withPageTone`'s uniforms, which
 * must be declared first), else 0. Without `withPageTone`'s rim: this asks what the pixel is, not how
 * its edge is hidden.
 */
export const PAGE_IMAGE_PHOTO_GLSL = /* glsl */ `
float pageImagePhoto( vec2 uv ) {
	vec3 at = vec3( uv, 1.0 );
	for ( int i = 0; i < ${PAGE_TONE_UNIFORMS.photoCount}; i ++ ) {
		float s = dot( ${PAGE_TONE_UNIFORMS.photoS}[ i ].xyz, at );
		float t = dot( ${PAGE_TONE_UNIFORMS.photoT}[ i ], at );
		vec4 clip = ${PAGE_TONE_UNIFORMS.photoClip}[ i ];
		if ( s >= 0.0 && s <= 1.0 && t >= 0.0 && t <= 1.0 && uv.x >= clip.x && uv.y >= clip.y && uv.x <= clip.z && uv.y <= clip.w ) return 1.0;
	}
	return 0.0;
}
`

/**
 * GLSL: how much ink a linear texel holds on a page in a tone, over the paper's own color
 * (`pageToneWhite`, encoded), so a scan's gray paper is not ink. Exact where that color is white.
 * `pageImageCoverage` is that ink as the encoded value runs, for Dark's Two colors, which mix their
 * four colors by it: an antialiased edge at half coverage is half ink and a gray hatch stays gray, as
 * on Dark's own ramp.
 */
export const PAGE_IMAGE_INK_GLSL = /* glsl */ `
float pageImageInk( vec3 texel ) {
	return clamp( 1.0 - dot( min( texel / pow( ${PAGE_TONE_UNIFORMS.white}, vec3( 2.2 ) ), vec3( 1.0 ) ), ${LUMA} ), 0.0, 1.0 );
}
float pageImageCoverage( float ink ) {
	return 1.0 - pow( 1.0 - ink, 1.0 / 2.2 );
}
`

const TINT_LINE = `diffuseColor.rgb = max( diffuseColor.rgb, ${PAGE_TINT_UNIFORM} );`
const MAIN = 'void main() {'
const LAST_CHUNK = '#include <dithering_fragment>'

/**
 * A page tile's fragment shader in a comparison on Dim and Dark, over `withPageTint`, before
 * `withPageTone`:
 *
 * - A photo keeps its colors: the Lighten skips it. Never on Original (`pageToneMode` 0), which runs
 *   the line it always did.
 * - With `pageInkAlpha` on (Dark's Two colors), the sheet is its paper and its ink's color mixed by
 *   its ink, as the overlay is, so a thin antialiased line keeps its hue. The frame's alpha holds
 *   `1 - ink`, for `OVERLAY_DARK_SHARED_BLEND`. A photo holds no ink and keeps its pixels.
 *   `OVERLAY_ALPHA_RESTORE_BLEND` puts the alpha back.
 *
 * Throws when the shader has no tint line or last chunk.
 */
export function withPageCompare(fragmentShader: string): string {
  if (
    !fragmentShader.includes(TINT_LINE) ||
    !fragmentShader.includes(LAST_CHUNK) ||
    !fragmentShader.includes(MAIN)
  )
    throw new Error('withPageCompare: the fragment shader has no tint line, main or last chunk')
  const tinted = /* glsl */ `float pageTintPhoto = ${PAGE_TONE_UNIFORMS.mode} != 0 && ${PAGE_TINT_UNIFORM} != vec3( 0.0 ) ? pageImagePhoto( vMapUv ) : 0.0;
	float pageCompareInk = ${PAGE_INK_ALPHA_UNIFORM} > 0.5 ? ( 1.0 - pageTintPhoto ) * pageImageCoverage( pageImageInk( diffuseColor.rgb ) ) : 0.0;
	vec3 pageTintHere = pageTintPhoto > 0.5 ? vec3( 0.0 ) : ${PAGE_TINT_UNIFORM};
	diffuseColor.rgb = max( diffuseColor.rgb, pageTintHere );`
  return fragmentShader
    .replace(
      MAIN,
      `uniform float ${PAGE_INK_ALPHA_UNIFORM};\nuniform vec3 ${PAGE_COMPARE_PAPER_UNIFORM};\nuniform vec3 ${PAGE_COMPARE_INK_UNIFORM};\n${PAGE_IMAGE_PHOTO_GLSL}${PAGE_IMAGE_INK_GLSL}${MAIN}`,
    )
    .replace(TINT_LINE, tinted)
    .replace(
      LAST_CHUNK,
      `${LAST_CHUNK}\n\tif ( ${PAGE_INK_ALPHA_UNIFORM} > 0.5 ) {\n\t\tif ( pageTintPhoto < 0.5 ) gl_FragColor.rgb = mix( ${PAGE_COMPARE_PAPER_UNIFORM}, ${PAGE_COMPARE_INK_UNIFORM}, pageCompareInk );\n\t\tgl_FragColor.a = 1.0 - pageCompareInk;\n\t}`,
    )
}

/**
 * Dark's Two colors, first draw: the overlay's ink over the frame in its color, the frame's alpha
 * (the page's ink) kept.
 */
export const OVERLAY_DARK_INK_BLEND = Object.freeze({
  blendEquation: AddEquation,
  blendSrc: SrcAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendEquationAlpha: AddEquation,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
})

/**
 * Dark's Two colors, second draw: adds (light ink - overlay's color) × overlay's ink × page's ink.
 * With the first this is exactly the mix of the four: paper, page's color, overlay's color and the
 * light ink, antialiased edges included. No draw reads the frame into a texture.
 */
export const OVERLAY_DARK_SHARED_BLEND = Object.freeze({
  blendEquation: AddEquation,
  blendSrc: OneMinusDstAlphaFactor,
  blendDst: OneFactor,
  blendEquationAlpha: AddEquation,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
})

/** Puts the frame's alpha back to 1 and leaves its color: the canvas must end opaque. */
export const OVERLAY_ALPHA_RESTORE_BLEND = Object.freeze({
  blendEquation: AddEquation,
  blendSrc: ZeroFactor,
  blendDst: OneFactor,
  blendEquationAlpha: AddEquation,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: ZeroFactor,
})

/** After everything a canvas draws. */
export const OVERLAY_ALPHA_RESTORE_ORDER = 10_000_000
