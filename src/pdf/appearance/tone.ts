/**
 * The tone of a PDF page in Dim and Dark (chosen in `PA-0`, whose report holds the samples): pure
 * functions over a pixel, and the same rule in GLSL for the tile material (`withPageTone`), so the
 * rule is tested without a canvas. Values are sRGB-encoded, 0 to 1.
 *
 * - **Dim** multiplies by one value: the paper turns gray and every ratio between inks stays.
 * - **Dark** swaps a pixel's lightness and keeps its color. A neutral runs on one straight line
 *   from white (paper) to black (ink), per channel, so there is no threshold and every gray hatch
 *   and antialiased edge keeps its place on the ramp. Paper and ink carry the slight cool tint of
 *   the pane around the page: a true gray beside that blue reads warm, which the owner saw as
 *   brown. A saturated color has no good swapped lightness (blue would turn nearly white, yellow
 *   nearly black), so it moves toward a middle band readable on the paper and under ink, weighed by
 *   its chroma, then takes back as much of its chroma as fits in gamut.
 * - **Light warm colors** on Dark (yellow, gold, butter, cream, peach): dark yellow is olive and dark
 *   cream is brown, so the middle band is no place for them. They aim higher instead (`PAGE_TONE.warm`),
 *   pale ones less than saturated ones so a pale fill stays quiet. A dark yellow also leans a few degrees
 *   toward orange, because it reads as gold there and as olive at its own hue. Black text over them has
 *   to stay legible, which caps saturated yellow. Colors saved dark (olive, brown, tan) are what they
 *   are, and keep the middle band; the unmeasured yellowed paper of a scan stays out too.
 * - **The paper's own color** (`white`): a scanned sheet's measured paper. A pixel is divided by it
 *   first, so yellowed or gray paper reaches the same paper tone. `[1, 1, 1]` on any other page.
 *
 * Photographs are left out by the material (`pagePhotoCount`), not here: outside `toneDim` and
 * `toneDark` their pixels are not touched at all, nor converted. A photo marked `key` (a cut-out, an
 * ellipse clip), and a narrow band along every photo's edge, show the paper tone where they are white:
 * `keyedPhotoPixel`.
 *
 * The material's map is linear (an sRGB texture, decoded when sampled), so the GLSL encodes first and
 * decodes after; the patch comes after `withPageTint`, so with both on the Lighten runs first.
 */
import { clamp01 } from '../../units/numbers'

export type Rgb = readonly [number, number, number]

/** What a page's pixels are mapped by (`PdfEffectiveAppearance` of `./appearance`). */
export type PageToneMode = 'original' | 'dim' | 'dark'

/** Dark's paper as a color, for what is drawn in it: the hue of the dark pane around it (`#181d24`). */
export const DARK_PAGE_PAPER = '#282d34'
/** Dark's ink as a color: soft white, the same tint. */
export const DARK_PAGE_INK = '#dfe3e8'

const hexRgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

/** The tones, chosen from the samples in `PA-0`, Dark's paper and warm colors in `PA-4`. */
export const PAGE_TONE = Object.freeze({
  /** Dim's paper: white times this. */
  dimPaper: 0.76,
  /** Dark's paper: charcoal in the pane's hue, lighter than the pane. */
  darkPaper: hexRgb(DARK_PAGE_PAPER),
  /** Dark's ink: soft white. */
  darkInk: hexRgb(DARK_PAGE_INK),
  /** Chroma where a color starts leaving the neutral ramp, and where it has left it. */
  chromaFrom: 0.12,
  chromaTo: 0.55,
  /** A saturated color's lightness in Dark: base + perValue × value + perLuma × luma. */
  bandBase: 0.38,
  bandPerValue: 0.2,
  bandPerLuma: -0.12,
  /** Light warm colors in Dark; a color's share of this is warmth × light × vivid, each 0 to 1. */
  warm: Object.freeze({
    /** Warmth: (min(r, g) - b) / chroma, 1 at yellow, 0 at red and at green, 0.5 at pure orange. */
    warmthFrom: 0,
    warmthTo: 0.4,
    /** Light: by luma. Pure orange is just under it: it already reads as orange. */
    lightFrom: 0.55,
    lightTo: 0.9,
    /** Vivid: 2 × high + chroma, which keeps out a yellowed scan's paper (2.09) and tan (1.91). */
    vividFrom: 2.09,
    vividTo: 2.25,
    /** The lightness aimed for, from a pale color's to a saturated one's, by chroma. */
    paleAim: 0.5,
    saturatedAim: 0.67,
    aimFrom: 0.3,
    aimTo: 0.9,
    /** The share of green-over-blue given up, toward orange (about 8 degrees at pure yellow). */
    hueLean: 0.14,
  }),
  /** How white a pixel of a keyed photo is before it starts taking the paper, and is fully paper. */
  keyFrom: 0.88,
  keyTo: 0.995,
  /**
   * This many texels each side of a photo's edge are always keyed: pdf.js snaps an image to whole
   * pixels, so the picture can end short of its placement (a white hairline if left as it is) or
   * pass it (a toned hairline if toned).
   */
  photoRimTexels: 1.5,
})

const NO_WHITE: Rgb = [1, 1, 1]

const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** `rgb` over the paper's own color, whites clipped. */
const overWhite = (rgb: Rgb, white: Rgb): Rgb => [
  Math.min(1, rgb[0] / white[0]),
  Math.min(1, rgb[1] / white[1]),
  Math.min(1, rgb[2] / white[2]),
]

/** Dim: the white point lowered, dark ink kept. */
export function toneDim(rgb: Rgb, white: Rgb = NO_WHITE): Rgb {
  const [r, g, b] = overWhite(rgb, white)
  return [r * PAGE_TONE.dimPaper, g * PAGE_TONE.dimPaper, b * PAGE_TONE.dimPaper]
}

/** Dark: lightness swapped along the ramp, color kept (see the module comment). */
export function toneDark(rgb: Rgb, white: Rgb = NO_WHITE): Rgb {
  const [r, g, b] = overWhite(rgb, white)
  const { darkInk, darkPaper, warm } = PAGE_TONE
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const value = Math.max(r, g, b)
  const low = Math.min(r, g, b)
  const chroma = value - low
  const band = PAGE_TONE.bandBase + PAGE_TONE.bandPerValue * value + PAGE_TONE.bandPerLuma * luma
  const weight = smoothstep(PAGE_TONE.chromaFrom, PAGE_TONE.chromaTo, chroma)
  const warmth = chroma > 0 ? (Math.min(r, g) - b) / chroma : 0
  const lift =
    smoothstep(warm.warmthFrom, warm.warmthTo, warmth) *
    smoothstep(warm.lightFrom, warm.lightTo, luma) *
    smoothstep(warm.vividFrom, warm.vividTo, 2 * value + chroma)
  const aim =
    warm.paleAim + (warm.saturatedAim - warm.paleAim) * smoothstep(warm.aimFrom, warm.aimTo, chroma)
  const target = (channel: 0 | 1 | 2) => {
    const ramp = darkInk[channel] + (darkPaper[channel] - darkInk[channel]) * luma
    const colored = ramp + (band - ramp) * weight
    return colored + (aim - colored) * lift
  }
  const tr = target(0)
  const tg = target(1)
  const tb = target(2)
  // As much of the color's distance from its luma as stays in gamut, the same for every channel.
  const up = value - luma
  const down = luma - low
  const fit = Math.min(
    1,
    up > 0 ? (1 - Math.max(tr, tg, tb)) / up : 1,
    down > 0 ? Math.min(tr, tg, tb) / down : 1,
  )
  const outG = tg + (g - luma) * fit
  const outB = tb + (b - luma) * fit
  return [tr + (r - luma) * fit, outG - warm.hueLean * lift * (outG - outB), outB]
}

/** A pixel of a page in `mode`; Original returns it as it is. */
export function tonePixel(mode: PageToneMode, rgb: Rgb, white: Rgb = NO_WHITE): Rgb {
  if (mode === 'dim') return toneDim(rgb, white)
  if (mode === 'dark') return toneDark(rgb, white)
  return rgb
}

/** The paper's tone in `mode`, 0 to 1, channel by channel. */
export function paperTone(mode: PageToneMode): Rgb {
  if (mode === 'dim') return [PAGE_TONE.dimPaper, PAGE_TONE.dimPaper, PAGE_TONE.dimPaper]
  if (mode === 'dark') return PAGE_TONE.darkPaper
  return NO_WHITE
}

/**
 * The paper's color in `mode`, for what is drawn before or instead of a page's image (the paper
 * rectangle, a page not open yet, the veils in the paper's color), so no white shows while tiles load.
 */
export function pagePaperColor(mode: PageToneMode): string {
  const byte = (value: number) =>
    Math.round(value * 255)
      .toString(16)
      .padStart(2, '0')
  const [r, g, b] = paperTone(mode)
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

/** A pixel of a keyed photo: its own color, turning to the paper's where it is white. */
export function keyedPhotoPixel(mode: PageToneMode, rgb: Rgb): Rgb {
  const paper = paperTone(mode)
  const amount = smoothstep(PAGE_TONE.keyFrom, PAGE_TONE.keyTo, Math.min(rgb[0], rgb[1], rgb[2]))
  return [
    rgb[0] + (paper[0] - rgb[0]) * amount,
    rgb[1] + (paper[1] - rgb[1]) * amount,
    rgb[2] + (paper[2] - rgb[2]) * amount,
  ]
}

/** The program cache key of a page tile patched by `withPageTone`. */
export const PAGE_TONE_PROGRAM_KEY = 'pdf-page-tone'

/** Photos one tile can leave out; the array sizes never change, so neither does the program. */
export const PAGE_TONE_MAX_PHOTOS = 24

/** The uniforms `withPageTone` reads. */
export const PAGE_TONE_UNIFORMS = Object.freeze({
  /** Int: 0 Original, 1 Dim, 2 Dark. */
  mode: 'pageToneMode',
  /** Vec3: the paper's own color. */
  white: 'pageToneWhite',
  /** Int: the photos of this tile in use. */
  photoCount: 'pagePhotoCount',
  /** Vec4 array: s = dot(xyz, (u, v, 1)), the tile's uv to the photo's unit square; w 1: keyed. */
  photoS: 'pagePhotoS',
  /** Vec3 array: t = dot(xyz, (u, v, 1)). */
  photoT: 'pagePhotoT',
  /** Vec4 array: the clip box in the tile's uv: min u, min v, max u, max v. */
  photoClip: 'pagePhotoClip',
})

/** The numbers of `PAGE_TONE` as GLSL literals. */
const glslNumber = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`)
const glslVec3 = (rgb: Rgb) => `vec3( ${rgb.map(glslNumber).join(', ')} )`
const WARM = PAGE_TONE.warm

const TONE_DECLARATIONS = `
uniform int pageToneMode;
uniform vec3 pageToneWhite;
uniform int pagePhotoCount;
uniform vec4 pagePhotoS[${PAGE_TONE_MAX_PHOTOS}];
uniform vec3 pagePhotoT[${PAGE_TONE_MAX_PHOTOS}];
uniform vec4 pagePhotoClip[${PAGE_TONE_MAX_PHOTOS}];
vec3 pageToneEncode( vec3 c ) {
	return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( vec3( 0.0031308 ), c ) );
}
vec3 pageToneDecode( vec3 c ) {
	return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( vec3( 0.04045 ), c ) );
}
vec3 pageToneDark( vec3 c ) {
	float luma = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float high = max( c.r, max( c.g, c.b ) );
	float low = min( c.r, min( c.g, c.b ) );
	float chroma = high - low;
	vec3 ramp = ${glslVec3(PAGE_TONE.darkInk)} + ( ${glslVec3(PAGE_TONE.darkPaper)} - ${glslVec3(PAGE_TONE.darkInk)} ) * luma;
	float band = ${glslNumber(PAGE_TONE.bandBase)} + ${glslNumber(PAGE_TONE.bandPerValue)} * high + ${glslNumber(PAGE_TONE.bandPerLuma)} * luma;
	vec3 target = mix( ramp, vec3( band ), smoothstep( ${glslNumber(PAGE_TONE.chromaFrom)}, ${glslNumber(PAGE_TONE.chromaTo)}, chroma ) );
	float warmth = chroma > 0.0 ? ( min( c.r, c.g ) - c.b ) / chroma : 0.0;
	float lift = smoothstep( ${glslNumber(WARM.warmthFrom)}, ${glslNumber(WARM.warmthTo)}, warmth ) * smoothstep( ${glslNumber(WARM.lightFrom)}, ${glslNumber(WARM.lightTo)}, luma ) * smoothstep( ${glslNumber(WARM.vividFrom)}, ${glslNumber(WARM.vividTo)}, 2.0 * high + chroma );
	float aim = mix( ${glslNumber(WARM.paleAim)}, ${glslNumber(WARM.saturatedAim)}, smoothstep( ${glslNumber(WARM.aimFrom)}, ${glslNumber(WARM.aimTo)}, chroma ) );
	target = mix( target, vec3( aim ), lift );
	float up = high - luma;
	float down = luma - low;
	float fit = min( 1.0, min( up > 0.0 ? ( 1.0 - max( target.r, max( target.g, target.b ) ) ) / up : 1.0, down > 0.0 ? min( target.r, min( target.g, target.b ) ) / down : 1.0 ) );
	vec3 toned = target + ( c - vec3( luma ) ) * fit;
	toned.g -= ${glslNumber(WARM.hueLean)} * lift * ( toned.g - toned.b );
	return toned;
}
`

const TONE_STEP = `
	if ( pageToneMode != 0 ) {
		float pagePhoto = -1.0;
		vec2 pageTexel = ${glslNumber(PAGE_TONE.photoRimTexels)} / vec2( textureSize( map, 0 ) );
		for ( int i = 0; i < pagePhotoCount; i ++ ) {
			vec3 at = vec3( vMapUv, 1.0 );
			float s = dot( pagePhotoS[ i ].xyz, at );
			float t = dot( pagePhotoT[ i ], at );
			vec4 clip = pagePhotoClip[ i ];
			float rimS = length( pagePhotoS[ i ].xy * pageTexel );
			float rimT = length( pagePhotoT[ i ].xy * pageTexel );
			vec4 inClip = vec4( vMapUv - clip.xy, clip.zw - vMapUv ) / vec4( pageTexel, pageTexel );
			float inside = min( min( min( s, 1.0 - s ) / rimS, min( t, 1.0 - t ) / rimT ), min( min( inClip.x, inClip.y ), min( inClip.z, inClip.w ) ) );
			if ( inside >= - 1.0 ) pagePhoto = max( pagePhoto, inside < 1.0 ? 1.0 : pagePhotoS[ i ].w );
		}
		vec3 pagePaper = pageToneMode == 1 ? vec3( ${glslNumber(PAGE_TONE.dimPaper)} ) : ${glslVec3(PAGE_TONE.darkPaper)};
		if ( pagePhoto < 0.0 ) {
			vec3 encoded = min( pageToneEncode( diffuseColor.rgb ) / pageToneWhite, vec3( 1.0 ) );
			diffuseColor.rgb = pageToneDecode( pageToneMode == 1 ? encoded * ${glslNumber(PAGE_TONE.dimPaper)} : pageToneDark( encoded ) );
		} else if ( pagePhoto > 0.0 ) {
			vec3 encoded = pageToneEncode( diffuseColor.rgb );
			float amount = smoothstep( ${glslNumber(PAGE_TONE.keyFrom)}, ${glslNumber(PAGE_TONE.keyTo)}, min( encoded.r, min( encoded.g, encoded.b ) ) );
			diffuseColor.rgb = pageToneDecode( mix( encoded, pagePaper, amount ) );
		}
	}`

const MAP_FRAGMENT = '#include <map_fragment>'
const COMMON = '#include <common>'
/** The line `withPageTint` adds (`../overlay/overlay-blend`); the tone follows it. */
const TINT_LINE = /diffuseColor\.rgb = max\( diffuseColor\.rgb, \w+ \);/

/**
 * `meshBasicMaterial`'s fragment shader, with or without `withPageTint`, with the tone after the map
 * is sampled and any tint applied. Throws when the shader has no map or common chunk (three.js
 * changed).
 */
export function withPageTone(fragmentShader: string): string {
  if (!fragmentShader.includes(MAP_FRAGMENT) || !fragmentShader.includes(COMMON))
    throw new Error('withPageTone: the fragment shader has no map or common chunk')
  const withDeclarations = fragmentShader.replace(COMMON, `${COMMON}\n${TONE_DECLARATIONS}`)
  const tint = withDeclarations.match(TINT_LINE)?.[0]
  return tint
    ? withDeclarations.replace(tint, `${tint}${TONE_STEP}`)
    : withDeclarations.replace(MAP_FRAGMENT, `${MAP_FRAGMENT}${TONE_STEP}`)
}
