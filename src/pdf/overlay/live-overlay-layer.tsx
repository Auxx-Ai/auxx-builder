/**
 * Live overlays on the pages: each source view drawn from its page's tiles (the tabs' own tile
 * cache, `LiveOverlaySources`) through the fit onto the target view (`overlayStackAffine`), clipped
 * to the view's box, in the page view's tool overlay slot as the model on the sheet is
 * (`../project/model-overlay.tsx`). Never printed, not markups, not pickable (no raycast).
 *
 * - **Look:** a shader keeps the ink and leaves the paper out (alpha from the darkness of each
 *   pixel), in the source's tint or its own colours, at the opacity chosen. Text and hatching are
 *   drawn as the tiles hold them: linework only waits for the vector path (LG15). In Two colors
 *   (`colors.multiply`) the ink is written as `mix(1, tint, ink × opacity)` at full alpha and
 *   multiplied onto the frame (`OVERLAY_MULTIPLY_BLEND`): where the sheet shown (tinted by the page
 *   view) and the overlay both have ink the result is black. Under multiplies onto the page's tiles
 *   only; over onto the markups too.
 * - **Dim and Dark**: the sheets follow the target page's look. The colors take the tone
 *   (`overlayDisplayColor`), the overlaid sheet's own colors and paper too, its photos stay as they
 *   are (`useSourcePageTone`, the page's own mechanism) and draw over what lies under them. Dark's
 *   Two colors takes two draws per tile (`overlayTileStages`, `overlay-blend.ts`): a line on one
 *   sheet is its color, a line on both the page's light ink. Each is a uniform or a blend on the
 *   same tile: no tile is drawn again when the look changes.
 * - **Under** draws over the page's images and under its highlights and markups (a raster page is
 *   opaque, so under cannot be behind it); **over** draws over the markups.
 * - **Flicker** shows and hides the overlay every `LIVE_OVERLAY.flickerMs`; **swipe** shows it on
 *   the left (or top) share of the view box only, its edge drawn across the box as a tinted
 *   divider with a knob, Apple-like (`liveOverlaySwipeItems`).
 *   With the Select tool, a press on the edge drags it back and forth, the cursor `ew-resize` over
 *   it (`ns-resize` top to bottom), a press on its knob too, and a button on the edge near its
 *   bottom (its right end, top to bottom) turns the swipe between left to right and top to
 *   bottom. The drag is drawn at once: it moves only the shader's clip and the edge, held here,
 *   and reaches the store (`onSwipe`) on release; the tiles are asked for the whole view box, so
 *   a swipe never changes them. Escape during the drag puts the swipe back.
 * - **Tiles:** the source page's low-resolution image at once, then its tiles at the level its size
 *   on screen needs, only those of the part in view (`overlaySourcePart`), held while shown. Each
 *   part is drawn by one image only (`overlayTilePatches`): a tile not drawn yet shows the
 *   previous level's tiles over it, or else the low-resolution image's part, never both, so a pan
 *   or a zoom changes only the parts it brings in, never the whole overlay. A finer level waits
 *   until the zoom has rested (`PDF_PAGE_VIEW.tileLevelSettleMs`), as the page's tiles do.
 * - **The fit is shown:** the view's box outlined in the tint, labelled with each source and its
 *   fit.
 */
import { listenElement } from '../../ui/lib/listen-element'
import { listenAppWindows } from '../../app-windows/listen'
import { useThree } from '@react-three/fiber'
import { Columns2, Rows2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  Color,
  CustomBlending,
  DoubleSide,
  Matrix4,
  NormalBlending,
  type Texture,
  Vector3,
  Vector4,
} from 'three'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { type PageToneMode, withPageTone } from '../appearance/tone'
import { displayBatchItems } from '../markups/render/display-items'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import type { Affine2 } from '../../geometry/affine2'
import { layoutText } from '../../geometry/text-layout'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { type PdfPageScene, usePdfPageScene } from '../interaction/page-scene-context'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { releaseCapture } from '../../scene/interaction/pointer-drag'
import { useDomOverlay } from '../../scene/use-dom-overlay'
import { Button } from '../../ui/components/button'
import { type BatchItem, buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import { type PageSlot, stackToPageMm, stackToScreen, visibleRect } from '../view/page-layout'
import type { TileJob } from '../view/tile-schedule'
import {
  LIVE_OVERLAY,
  type LiveOverlayPlacement,
  type LiveOverlaySettings,
  type LiveOverlaySwipeAxis,
  type LiveOverlayView,
  type OverlayColorsInForce,
  overlaySourceLabel,
} from './live-overlay'
import {
  nearSwipeEdge,
  overlayClip,
  overlaySourcePart,
  overlayStackAffine,
  overlaySwipeAt,
  overlaySwipeEdge,
  overlaySwipeKnob,
  overlayTileLevel,
  overlayTilePatches,
} from './live-overlay-draw'
import type { LiveOverlaySources } from './live-overlay-sources'
import {
  OVERLAY_DARK_INK_BLEND,
  OVERLAY_DARK_SHARED_BLEND,
  OVERLAY_MULTIPLY_BLEND,
  PAGE_IMAGE_INK_GLSL,
  PAGE_IMAGE_PHOTO_GLSL,
} from './overlay-blend'
import {
  OVERLAY_STAGES,
  type OverlayStage,
  overlayDarkOwnLift,
  overlayDarkSharedLift,
  overlayDisplayColor,
  overlayTileStages,
} from './overlay-appearance'
import type { PageTone } from '../appearance/use-page-photos'
import { useSourcePageTone, useTileToneUniforms } from './use-source-tone'
import { useSourceTiles } from './use-source-tiles'

/** The look of the outline and label of an overlaid view. */
export const LIVE_OVERLAY_LOOK = Object.freeze({
  lineWidthMm: 0.35,
  dashMm: Object.freeze([4, 2] as const),
  labelHeightMm: 2.5,
  labelInsetMm: 1.2,
  labelOpacity: 0.95,
  minPx: 1,
  /** The swipe's divider, CSS px (`liveOverlaySwipeItems`). */
  swipe: Object.freeze({
    linePx: 2,
    knobRadiusPx: 14,
    rimPx: 0.5,
    rimOpacity: 0.12,
    /** Soft shadow layers, widest last. */
    shadows: Object.freeze([
      Object.freeze({ spreadPx: 1, opacity: 0.1 }),
      Object.freeze({ spreadPx: 2.5, opacity: 0.06 }),
      Object.freeze({ spreadPx: 4.5, opacity: 0.035 }),
    ]),
    shadowDropPx: 1,
    arrow: Object.freeze({ gapPx: 2, lengthPx: 4.5, widthPx: 7, color: '#6b7280' }),
  }),
  /** How near the line a press takes it, CSS px (the knob takes it anywhere on it). */
  swipeHitPx: 6,
  /** The direction button's centre from the edge's end (CSS px), kept this far inside the pane. */
  swipeButtonInsetPx: 24,
})

/**
 * Draw orders: under over the page's images (the page view's tiles reach `kept` 3.5) and under its
 * highlights (4); over above the markups and under the model on the sheet (`+ 5_500`).
 */
export const LIVE_OVERLAY_UNDER = { z: 3.75, renderOrder: 3.75 } as const

const LAYER = {
  under: LIVE_OVERLAY_UNDER,
  over: { z: MARKUP_LAYER_Z + 0.54, renderOrder: MARKUP_LAYER_RENDER_ORDER + 5_400 },
  label: { z: MARKUP_LAYER_Z + 0.545, renderOrder: MARKUP_LAYER_RENDER_ORDER + 5_450 },
} as const

const VERTEX = /* glsl */ `
uniform vec4 uvRect;
varying vec2 vMapUv;
varying vec2 vStack;
void main() {
  vMapUv = uvRect.xy + uv * uvRect.zw;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vStack = world.xy;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const STAGE = (stage: OverlayStage) => OVERLAY_STAGES.indexOf(stage)

/**
 * With `withPageTone`, for one program in every look: its step runs after the map chunk and leaves
 * `diffuseColor` the texel in Original, toned in Dim and Dark, a photo as it is.
 */
const FRAGMENT = withPageTone(/* glsl */ `
#include <common>
uniform sampler2D map;
uniform vec3 tint;
uniform float tinted;
uniform float opacity;
uniform int stage;
uniform vec3 sharedLift;
uniform float ownLift;
uniform vec4 clip;
varying vec2 vMapUv;
varying vec2 vStack;
${PAGE_IMAGE_PHOTO_GLSL}
${PAGE_IMAGE_INK_GLSL}
void main() {
  if (vStack.x < clip.x || vStack.y < clip.y || vStack.x > clip.z || vStack.y > clip.w) discard;
  vec4 texel = texture2D(map, vMapUv);
  vec4 diffuseColor = vec4(1.0);
  #include <map_fragment>
  bool toned = pageToneMode != 0;
  float ink = toned ? pageImageInk(texel.rgb) : 1.0 - dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722));
  bool twoDraws = stage == ${STAGE('dark-ink')} || stage == ${STAGE('dark-shared')};
  float alpha = (twoDraws ? pageImageCoverage(clamp(ink, 0.0, 1.0)) : clamp(ink, 0.0, 1.0)) * texel.a * opacity;
  if (toned && pageImagePhoto(vMapUv) > 0.5) {
    // A photo as it is, over what lies under it. Neither a multiply nor a lift can show it.
    if (stage == ${STAGE('multiply')} || stage == ${STAGE('dark-shared')}) discard;
    gl_FragColor = vec4(diffuseColor.rgb, texel.a * opacity);
  } else {
    if (alpha < 0.004 || stage == ${STAGE('photo')}) discard;
    // Two colors (OC-2): the paper white, the ink in the tint, full alpha, multiplied by the blend.
    gl_FragColor = stage == ${STAGE('multiply')}
      ? vec4(mix(vec3(1.0), tint, alpha), 1.0)
      : vec4(mix(diffuseColor.rgb * max(1.0, ownLift / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.001)), tint, tinted), alpha);
  }
  #include <colorspace_fragment>
  // Encoded already: added to the frame as it is.
  if (stage == ${STAGE('dark-shared')}) gl_FragColor = vec4(sharedLift * alpha, 1.0);
}
`)

const SHADER_DEFINES = Object.freeze({ USE_MAP: '' })

/** The blending of a draw of a tile. */
const STAGE_BLENDING = {
  plain: { blending: NormalBlending },
  photo: { blending: NormalBlending },
  multiply: { blending: CustomBlending, ...OVERLAY_MULTIPLY_BLEND },
  'dark-ink': { blending: CustomBlending, ...OVERLAY_DARK_INK_BLEND },
  'dark-shared': { blending: CustomBlending, ...OVERLAY_DARK_SHARED_BLEND },
} as const

/** A draw of one image of the source page over `rect`, through the shader. */
function TileStage(props: {
  stage: OverlayStage
  job: TileJob
  rect: PdfBox
  texture: Texture
  color: string
  colors: OverlayColorsInForce
  clip: PdfBox
  renderOrder: number
  mode: PageToneMode
  toneUniforms: ReturnType<typeof useTileToneUniforms>
}) {
  const { stage, job, texture, colors, clip, mode, toneUniforms } = props
  const uniforms = useMemo(
    () => ({
      ...toneUniforms,
      map: { value: texture },
      tint: { value: new Color() },
      tinted: { value: 1 },
      opacity: { value: 1 },
      stage: { value: 0 },
      sharedLift: { value: new Vector3() },
      ownLift: { value: 0 },
      clip: { value: new Vector4() },
      uvRect: { value: new Vector4(0, 0, 1, 1) },
    }),
    [texture, toneUniforms],
  )
  uniforms.map.value = texture
  // A multiply stays in the saved color: over a toned page it comes out as the tone does.
  uniforms.tint.value.set(
    stage === 'multiply' ? props.color : overlayDisplayColor(props.color, mode),
  )
  uniforms.tinted.value = colors.look === 'own' ? 0 : 1
  uniforms.opacity.value = colors.opacity
  uniforms.stage.value = STAGE(stage)
  if (stage === 'dark-shared')
    uniforms.sharedLift.value.fromArray(overlayDarkSharedLift(props.color))
  // Own colors on Dark: an edge's mid gray would sink into the paper, so a pixel takes its color at
  // the light ink's level, its ink saying how much of it shows. Everywhere else 0: no change.
  uniforms.ownLift.value = mode === 'dark' && colors.look === 'own' ? overlayDarkOwnLift() : 0
  uniforms.clip.value.set(clip.minX, clip.minY, clip.maxX, clip.maxY)
  // The part of the image under `rect` (uv runs with stack x and y over the image's rect).
  const { rect } = props
  const whole = job.rect
  const width = whole.maxX - whole.minX
  const height = whole.maxY - whole.minY
  uniforms.uvRect.value.set(
    (rect.minX - whole.minX) / width,
    (rect.minY - whole.minY) / height,
    (rect.maxX - rect.minX) / width,
    (rect.maxY - rect.minY) / height,
  )
  return (
    <mesh
      position={[(rect.minX + rect.maxX) / 2, (rect.minY + rect.maxY) / 2, 0]}
      scale={[rect.maxX - rect.minX, rect.maxY - rect.minY, 1]}
      renderOrder={props.renderOrder + OVERLAY_STAGES.indexOf(stage) * 0.0001}
      frustumCulled={false}
      raycast={() => {}}
    >
      <planeGeometry args={[1, 1]} />
      <shaderMaterial
        args={[
          { uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: SHADER_DEFINES },
        ]}
        transparent
        side={DoubleSide}
        depthWrite={false}
        depthTest={false}
        {...STAGE_BLENDING[stage]}
      />
    </mesh>
  )
}

/** One image of the source page over `rect` (source stack mm, inside its own), in its draws. */
function TileMesh(props: {
  job: TileJob
  rect: PdfBox
  texture: Texture
  color: string
  colors: OverlayColorsInForce
  clip: PdfBox
  renderOrder: number
  mode: PageToneMode
  tone: PageTone
  sourceSlot: PageSlot
}) {
  const { mode, tone, colors } = props
  const toneUniforms = useTileToneUniforms({
    mode,
    photos: tone.photos,
    white: tone.white,
    job: props.job,
    slot: props.sourceSlot,
  })
  return (
    <>
      {overlayTileStages(mode, colors.multiply, tone.photos.length).map((stage) => (
        <TileStage
          key={stage}
          stage={stage}
          job={props.job}
          rect={props.rect}
          texture={props.texture}
          color={props.color}
          colors={colors}
          clip={props.clip}
          renderOrder={props.renderOrder}
          mode={mode}
          toneUniforms={toneUniforms}
        />
      ))}
    </>
  )
}

/**
 * The tile level drawn: a coarser one at once, a finer one only once `wanted` has held for
 * `PDF_PAGE_VIEW.tileLevelSettleMs` (a zoom in passes levels it does not stay at).
 */
function useSettledLevel(wanted: number | null, invalidate: () => void): number | null {
  const shown = useRef(wanted)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const waiting = shown.current !== null && (wanted ?? 0) > shown.current
  if (!waiting) shown.current = wanted
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => {
      shown.current = wanted
      rerender()
      invalidate()
    }, PDF_PAGE_VIEW.tileLevelSettleMs)
    return () => clearTimeout(timer)
  }, [waiting, wanted, invalidate])
  return shown.current
}

/** One source drawn on one view of a page (see the file comment). */
function SourceTiles(props: {
  slot: PageSlot
  sources: LiveOverlaySources
  documentId: string
  pageId: string
  transform: Affine2
  boxMm: PdfBox
  color: string
  colors: OverlayColorsInForce
  placement: LiveOverlayPlacement
  /** The swipe's share; null: no swipe. */
  swipe: number | null
  swipeAxis: LiveOverlaySwipeAxis
  /** Bumps when a source arrives or a tile is drawn. */
  version: number
}) {
  const scene = usePdfPageScene()
  const gl = useThree((state) => state.gl)
  const { slot } = props
  const visible = visibleRect(scene.camera, scene.size)
  const clip = overlayClip(slot, props.boxMm, visible, props.swipe, props.swipeAxis)
  // The tiles of the whole box in view, swiped or not: a swipe's drag moves only the clip.
  const whole = overlayClip(slot, props.boxMm, visible)
  const part = whole ? overlaySourcePart(slot, props.transform, whole) : null
  const level = useSettledLevel(
    overlayTileLevel(scene.camera.zoom, gl.getPixelRatio(), props.transform),
    scene.invalidate,
  )
  const { sourceSlot, cache, jobs } = useSourceTiles(
    props.sources,
    props.documentId,
    props.pageId,
    part,
    level,
  )
  const matrix = useMemo(
    () =>
      sourceSlot
        ? new Matrix4().fromArray(
            affineMatrixElements(overlayStackAffine(slot, props.transform, sourceSlot), 0),
          )
        : null,
    [slot, props.transform, sourceSlot],
  )
  const textureOf = (job: TileJob) => {
    const state = cache?.state(job.key)
    return state?.status === 'ready' ? state.texture : null
  }
  const mode = usePageAppearance(slot.pageId)
  const previewOfSource = jobs[0] ?? null
  const tone = useSourcePageTone(
    mode,
    previewOfSource,
    previewOfSource && textureOf(previewOfSource),
    scene.invalidate,
  )
  const tiles = jobs.slice(1)
  // A new level's tiles show over the drawn ones of the levels before, not over the blurred image,
  // until they are all drawn.
  const shownLevel = useRef({ level, tiles })
  const older = useRef<readonly TileJob[]>([])
  if (shownLevel.current.level !== level) {
    const wanted = new Set(tiles.map((job) => job.key))
    const kept = new Map<string, TileJob>()
    for (const job of [...older.current, ...shownLevel.current.tiles])
      if (!wanted.has(job.key) && textureOf(job)) kept.set(job.key, job)
    older.current = [...kept.values()]
  }
  shownLevel.current = { level, tiles }
  if (tiles.every(textureOf)) older.current = []
  if (!cache || !matrix || !clip || !sourceSlot || tone.held) return null
  const patches = overlayTilePatches(
    jobs[0] ?? null,
    tiles,
    older.current,
    (job) => !!textureOf(job),
  )
  const base = LAYER[props.placement].renderOrder
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name="pdf-live-overlay:source">
      {patches.map(({ key, job, rect }) => {
        const texture = textureOf(job)
        return texture ? (
          <TileMesh
            key={key}
            job={job}
            rect={rect}
            texture={texture}
            color={props.color}
            colors={props.colors}
            clip={clip}
            renderOrder={base + (job.kind === 'preview' ? 0 : 0.01)}
            mode={mode}
            tone={tone}
            sourceSlot={sourceSlot}
          />
        ) : null
      })}
    </group>
  )
}

/** The outline and labels of the overlaid views of a page, page mm. */
export function liveOverlayLabelItems(views: readonly LiveOverlayView[]): BatchItem[] {
  const look = LIVE_OVERLAY_LOOK
  return views.flatMap((view) => {
    const color = view.sources[0]?.color ?? '#808080'
    const { minX, minY, maxX, maxY } = view.boxMm
    const ring: Point2[] = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ]
    const lines = view.sources.length ? view.sources.map(overlaySourceLabel) : [view.note ?? '']
    return [
      collectBatchItem(`live-overlay:${view.viewId}`, (out) => {
        out.line(ring, true, {
          widthMm: look.lineWidthMm,
          color,
          opacity: look.labelOpacity,
          minPx: look.minPx,
          dash: look.dashMm,
        })
        lines.forEach((text, index) => {
          if (!text) return
          out.text({
            layout: layoutText({
              text,
              heightMm: look.labelHeightMm,
              weight: 'bold',
              italic: false,
              align: 'left',
              anchor: 'top',
            }),
            at: {
              x: minX + look.labelInsetMm,
              y: minY - look.labelInsetMm - index * look.labelHeightMm * 1.4,
            },
            rotationRad: 0,
            color: view.sources[index]?.color ?? color,
            opacity: look.labelOpacity,
          })
        })
      }),
    ]
  })
}

/** A circle's ring of `segments` points around `center` (stack mm). */
const circle = (center: Point2, radius: number, segments = 40): Point2[] =>
  Array.from({ length: segments }, (_, index) => {
    const angle = (index / segments) * Math.PI * 2
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius }
  })

/**
 * The swipe's divider across each overlaid view of a page, page mm: a line in the source's tint
 * and a white knob in the middle of the part in view, each over a soft shadow (layers of faint
 * black, a pixel down), the knob with a hairline rim and two arrows along the swipe. Sized in
 * CSS px.
 */
export function liveOverlaySwipeItems(
  slot: PageSlot,
  views: readonly LiveOverlayView[],
  swipe: number,
  axis: LiveOverlaySwipeAxis,
  visible: PdfBox,
  mmPerPixel: number,
): BatchItem[] {
  const look = LIVE_OVERLAY_LOOK.swipe
  const px = (value: number) => value * mmPerPixel
  const toPage = (point: Point2) => stackToPageMm(slot, point)
  const ring = (points: Point2[]) => points.map(toPage)
  // Shadows fall a pixel down the screen (stack y runs up).
  const down = (point: Point2) => ({ x: point.x, y: point.y - px(look.shadowDropPx) })
  return views.flatMap((view) => {
    if (!view.sources.length) return []
    const color = view.sources[0]?.color ?? '#808080'
    const edge = overlaySwipeEdge(slot, view.boxMm, swipe, axis)
    const knob = overlaySwipeKnob(edge, visible)
    const radius = px(look.knobRadiusPx)
    return [
      collectBatchItem(`live-overlay-swipe:${view.viewId}`, (out) => {
        const line = [toPage(down(edge.from)), toPage(down(edge.to))]
        for (const shadow of look.shadows) {
          out.line(line, false, {
            widthMm: px(look.linePx + shadow.spreadPx * 2),
            color: '#000000',
            opacity: shadow.opacity,
            minPx: 0,
          })
        }
        out.line([toPage(edge.from), toPage(edge.to)], false, {
          widthMm: px(look.linePx),
          color,
          opacity: 1,
          minPx: 0,
        })
        for (const shadow of look.shadows) {
          out.fill([ring(circle(down(knob), radius + px(shadow.spreadPx)))], {
            color: '#000000',
            opacity: shadow.opacity,
          })
        }
        out.fill([ring(circle(knob, radius))], { color: '#ffffff', opacity: 1 })
        out.line(ring(circle(knob, radius)), true, {
          widthMm: px(look.rimPx),
          color: '#000000',
          opacity: look.rimOpacity,
          minPx: 0,
        })
        // Two arrows pointing along the swipe, either side of the knob's middle.
        const { gapPx, lengthPx, widthPx } = look.arrow
        for (const sign of [-1, 1]) {
          const tip = px(gapPx + lengthPx) * sign
          const base = px(gapPx) * sign
          const half = px(widthPx / 2)
          const arrow =
            axis === 'x'
              ? [
                  { x: knob.x + tip, y: knob.y },
                  { x: knob.x + base, y: knob.y + half },
                  { x: knob.x + base, y: knob.y - half },
                ]
              : [
                  { x: knob.x, y: knob.y + tip },
                  { x: knob.x - half, y: knob.y + base },
                  { x: knob.x + half, y: knob.y + base },
                ]
          out.fill([ring(arrow)], { color: look.arrow.color, opacity: 1 })
        }
      }),
    ]
  })
}

function LabelLayer({
  slot,
  views,
  swipe,
  swipeAxis,
  visible,
  mmPerPixel,
}: {
  slot: PageSlot
  views: readonly LiveOverlayView[]
  /** The swipe's share when its edge is drawn; null: none. */
  swipe: number | null
  swipeAxis: LiveOverlaySwipeAxis
  visible: PdfBox
  mmPerPixel: number
}) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER.label.z)),
    [slot],
  )
  const mode = usePageAppearance(slot.pageId)
  const labels = useMemo(
    () => buildPageBatches(displayBatchItems(liveOverlayLabelItems(views), mode)),
    [views, mode],
  )
  // The edge in the color shown; its white knob and soft shadow stay as they are on any page.
  const shownViews = useMemo(
    () =>
      mode === 'original'
        ? views
        : views.map((view) => ({
            ...view,
            sources: view.sources.map((source) => ({
              ...source,
              color: overlayDisplayColor(source.color, mode),
            })),
          })),
    [views, mode],
  )
  // Apart from the labels: a swipe's drag rebuilds only its edge.
  const edges = useMemo(
    () =>
      swipe === null
        ? null
        : buildPageBatches(
            liveOverlaySwipeItems(slot, shownViews, swipe, swipeAxis, visible, mmPerPixel),
          ),
    [
      slot,
      shownViews,
      swipe,
      swipeAxis,
      visible.minX,
      visible.minY,
      visible.maxX,
      visible.maxY,
      mmPerPixel,
    ],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-live-overlay-labels:${slot.pageId}`}>
      {[labels, edges].flatMap((each, index) =>
        each
          ? each.batches.map((batch) => (
              <PageBatchMesh
                key={`${index}|${batch.level}|${batch.key}`}
                batch={batch}
                renderOrder={LAYER.label.renderOrder + batch.order}
              />
            ))
          : [],
      )}
    </group>
  )
}

/** Flicker's phase: shown, then hidden, every `LIVE_OVERLAY.flickerMs` while `on`. */
function useFlicker(on: boolean, invalidate: () => void): boolean {
  const [shown, setShown] = useState(true)
  useEffect(() => {
    if (!on) {
      setShown(true)
      return
    }
    const timer = setInterval(() => {
      setShown((value) => !value)
      invalidate()
    }, LIVE_OVERLAY.flickerMs)
    return () => clearInterval(timer)
  }, [on, invalidate])
  return shown
}

export interface LiveSheetOverlayProps {
  /** By page id: the overlaid views of the pane's PDF. */
  views: ReadonlyMap<string, readonly LiveOverlayView[]>
  settings: LiveOverlaySettings
  /** The colors in force (`overlayColorsOf`). */
  colors: OverlayColorsInForce
  placement: LiveOverlayPlacement
  sources: LiveOverlaySources
  /** Presses on the swipe's edge drag it (the Select tool, nothing being modified). */
  interactive?: boolean
  /**
   * A drag of the swipe's edge ended there, or its button turned it; absent: the edge is drawn but
   * neither dragged nor turned.
   */
  onSwipe?: (change: Pick<Partial<LiveOverlaySettings>, 'swipe' | 'swipeAxis'>) => void
}

/** The swipe's edge under a pointer: the page and view box it lies on. */
function swipeEdgeAt(
  scene: PdfPageScene,
  props: LiveSheetOverlayProps,
  event: { clientX: number; clientY: number },
): { slot: PageSlot; boxMm: LiveOverlayView['boxMm'] } | null {
  const at = scene.toStack(event)
  const reach = LIVE_OVERLAY_LOOK.swipeHitPx * scene.mmPerPixel
  const knobReach = LIVE_OVERLAY_LOOK.swipe.knobRadiusPx * scene.mmPerPixel
  const visible = visibleRect(scene.camera, scene.size)
  for (const slot of scene.stack.slots) {
    for (const view of props.views.get(slot.pageId) ?? []) {
      if (!view.sources.length) continue
      const { swipe, swipeAxis } = props.settings
      const edge = overlaySwipeEdge(slot, view.boxMm, swipe, swipeAxis)
      const knob = overlaySwipeKnob(edge, visible)
      if (nearSwipeEdge(edge, at, reach) || Math.hypot(at.x - knob.x, at.y - knob.y) <= knobReach) {
        return { slot, boxMm: view.boxMm }
      }
    }
  }
  return null
}

/** Drags the swipe's edge (see the file comment); `setDragged` holds the swipe during the drag. */
function useSwipeDrag(props: LiveSheetOverlayProps, setDragged: (swipe: number | null) => void) {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { canvas } = scene
  const enabled = !!props.interactive && !!props.onSwipe && props.settings.compare === 'swipe'
  useEffect(() => {
    if (!enabled) return
    const now = () => latest.current
    let press: {
      pointer: number
      slot: PageSlot
      boxMm: LiveOverlayView['boxMm']
      last: number | null
    } | null = null
    // Whether this hook set the cursor (it clears only its own).
    let cursor = false
    const setCursor = (on: boolean) => {
      if (on === cursor) return
      cursor = on
      canvas.style.cursor = on
        ? now().props.settings.swipeAxis === 'x'
          ? 'ew-resize'
          : 'ns-resize'
        : ''
    }
    const end = () => {
      if (press) releaseCapture(canvas, press.pointer)
      press = null
      setDragged(null)
    }
    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && !!swipeEdgeAt(now().scene, now().props, event),
    )
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      const { scene: s, props: p } = now()
      const hit = swipeEdgeAt(s, p, event)
      if (!hit) return
      press = { pointer: event.pointerId, ...hit, last: null }
      canvas.setPointerCapture?.(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      const { scene: s, props: p } = now()
      if (!press) {
        setCursor(event.buttons === 0 && !!swipeEdgeAt(s, p, event))
        return
      }
      if (event.pointerId !== press.pointer) return
      press.last = overlaySwipeAt(press.slot, press.boxMm, s.toStack(event), p.settings.swipeAxis)
      setDragged(press.last)
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      if (press.last !== null) now().props.onSwipe?.({ swipe: press.last })
      end()
    }
    const cancel = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) end()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !press) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
    })
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      stopCanvas()
      stopKeys()
      end()
      setCursor(false)
    }
  }, [canvas, enabled, setDragged])
}

/**
 * The buttons that turn the swipe, one on each overlaid view's edge in view, over the canvas (see
 * the file comment); none unless `onSwipe` and `interactive`.
 */
function SwipeAxisButtons(props: {
  views: LiveSheetOverlayProps['views']
  swipe: number | null
  axis: LiveOverlaySwipeAxis
  enabled: boolean
  onTurn: () => void
}) {
  const scene = usePdfPageScene()
  const visible = visibleRect(scene.camera, scene.size)
  const inset = LIVE_OVERLAY_LOOK.swipeButtonInsetPx * scene.mmPerPixel
  const at =
    props.enabled && props.swipe !== null
      ? scene.stack.slots.flatMap((slot) =>
          (props.views.get(slot.pageId) ?? []).flatMap((view) => {
            if (!view.sources.length || props.swipe === null) return []
            const { from, to } = overlaySwipeEdge(slot, view.boxMm, props.swipe, props.axis)
            // Near the bottom of a vertical edge, the right end of a horizontal one, in view.
            const point =
              props.axis === 'x'
                ? { x: from.x, y: Math.max(from.y, visible.minY) + inset }
                : { x: Math.min(to.x, visible.maxX) - inset, y: from.y }
            const inside =
              point.x >= Math.max(from.x, visible.minX) &&
              point.x <= Math.min(to.x, visible.maxX) &&
              point.y >= Math.max(from.y, visible.minY) &&
              point.y <= Math.min(to.y, visible.maxY)
            return inside
              ? [
                  {
                    key: `${slot.pageId}|${view.viewId}`,
                    ...stackToScreen(scene.camera, scene.size, point),
                  },
                ]
              : []
          }),
        )
      : []
  const label = props.axis === 'x' ? 'Swipe top to bottom' : 'Swipe left to right'
  useDomOverlay(
    scene.canvas.parentElement,
    at.length ? (
      <>
        {at.map((each) => (
          <Button
            key={each.key}
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            title={label}
            data-overlay-swipe-axis={props.axis}
            className="absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white text-neutral-500 shadow-[0_1px_3px_rgba(0,0,0,0.18),0_0_0_0.5px_rgba(0,0,0,0.12)] hover:bg-white hover:text-neutral-800"
            style={{ left: each.x, top: each.y }}
            onClick={props.onTurn}
          >
            {props.axis === 'x' ? <Rows2 /> : <Columns2 />}
          </Button>
        ))}
      </>
    ) : null,
  )
  return null
}

/** The live overlays on a pane's pages, inside the page view's tool overlay slot. */
export function LiveSheetOverlay(props: LiveSheetOverlayProps) {
  const scene = usePdfPageScene()
  const [version, bump] = useReducer((n: number) => n + 1, 0)
  const { invalidate } = scene
  useEffect(
    () =>
      props.sources.subscribe(() => {
        bump()
        invalidate()
      }),
    [props.sources, invalidate],
  )
  const shown = useFlicker(props.settings.compare === 'flicker', invalidate)
  const [dragged, setDragged] = useState<number | null>(null)
  useSwipeDrag(props, setDragged)
  const swipe = props.settings.compare === 'swipe' ? (dragged ?? props.settings.swipe) : null
  const { swipeAxis } = props.settings
  // A frame once the moved clip and edge are committed (the canvas draws on demand).
  useLayoutEffect(() => invalidate(), [swipe, swipeAxis, invalidate])
  const visible = visibleRect(scene.camera, scene.size)
  return (
    <>
      <SwipeAxisButtons
        views={props.views}
        swipe={swipe}
        axis={swipeAxis}
        enabled={!!props.interactive && !!props.onSwipe}
        onTurn={() => props.onSwipe?.({ swipeAxis: swipeAxis === 'x' ? 'y' : 'x' })}
      />
      {scene.stack.slots.map((slot) => {
        const views = props.views.get(slot.pageId)
        if (!views?.length) return null
        const onScreen =
          slot.right > visible.minX &&
          slot.left < visible.maxX &&
          slot.top > visible.minY &&
          slot.bottom < visible.maxY
        if (!onScreen) return null
        return (
          <group key={slot.pageId} name={`pdf-live-overlay:${slot.pageId}`}>
            {shown &&
              views.flatMap((view) =>
                view.sources.map((source) => (
                  <SourceTiles
                    key={`${view.viewId}|${source.documentId}|${source.viewId}`}
                    slot={slot}
                    sources={props.sources}
                    documentId={source.documentId}
                    pageId={source.pageId}
                    transform={source.transform}
                    boxMm={view.boxMm}
                    color={source.color}
                    colors={props.colors}
                    placement={props.placement}
                    swipe={swipe}
                    swipeAxis={swipeAxis}
                    version={version}
                  />
                )),
              )}
            <LabelLayer
              slot={slot}
              views={views}
              swipe={swipe}
              swipeAxis={swipeAxis}
              visible={visible}
              mmPerPixel={scene.mmPerPixel}
            />
          </group>
        )
      })}
    </>
  )
}
