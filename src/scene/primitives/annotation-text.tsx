import { useShaderInputsSignal } from '../shader-preparation'
import { noRaycast } from './no-raycast'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  type Camera,
  DoubleSide,
  type Group,
  type Material,
  MeshBasicMaterial,
  Shape,
  Vector2,
} from 'three'
import type { Text } from 'troika-three-text'
import { ANNOTATION_SIZING } from '../../config/editor-policy'
import { drawableText, textFrameRing, textMask, type TextLayout } from '../../geometry/text-layout'
import { penScreenPx } from '../annotation-sizing'
import { useSceneTheme } from '../scene-theme'
import { ignoreClippingPlanes } from './ignore-clipping'
import { UNCLIPPED_COMPILE } from './shared-material-specs'
import { useKeptDisposal } from '../kept-views'
import { useSharedMaterial } from '../material-registry'
import { OverlayLine } from './overlay-line'
import { usePenPixelRatio } from './pen-pixel-ratio'
import { TEXT_FONT_URLS, textFontUrl } from './text-font-urls'
import { cameraZoom } from './zoom-scaled'
import { contentPropsEqual } from './content-props'
import type { RichListBullet, RichTextLayout } from '../../geometry/rich-text-layout'
import { FaceTextBatch } from '../text-batches/face-text-batch'
import { dragTextTag } from '../drag-node-tags'
import { keepTextLayouts, takeTextLayout } from '../text-batches/laid-out-text'
import { richTextFaceRuns } from '../text-batches/rich-text-runs'
import type { TextBatchLine } from '../text-batches/types'

/** `overlay`: drawn over the model like `OverlayText` (2D views); `depth`: depth-tested. */
type AnnotationTextDepthMode = 'overlay' | 'depth'

export interface AnnotationTextProps {
  /**
   * From `layoutText`, in paper mm around the insertion point. Its `frame`, if any, is drawn with
   * the text in `color` with the default pen, and scales and turns with it. With `rich` (a text
   * note's `layoutTextNote`), the glyphs are its runs, drawn per face through the shared text
   * batches with its underlines, strikethroughs and list bullets; `lines` are not drawn then.
   */
  layout: TextLayout & { rich?: RichTextLayout }
  /** Insertion point in the parent's coordinates; the text lies in the parent's XY plane. */
  at: readonly [number, number, number]
  /** Counter-clockwise about the parent's Z axis; 0 reads along +X. */
  rotationRad: number
  /**
   * Drawn model mm per paper mm: the view scale, or the clamped scale from the annotation sizing
   * (`SIZ-S`). Zoom-driven changes only rescale; they never lay the text out again.
   */
  scale: number
  /**
   * The drawn scale at a camera zoom, for text whose clamp follows the zoom between renders (a zoom
   * step re-lays out nothing). Overrides `scale` once a frame has drawn.
   */
  scaleAt?: (zoom: number) => number
  /** Turn to face the camera (screen-upright labels such as dimension text); ignores rotation. */
  faceCamera?: boolean
  color: string
  /**
   * `paper` masks what is underneath, inside the text box plus the background margin, or inside the
   * layout's frame (`textMask`).
   */
  background?: 'none' | 'paper'
  /** Mask colour instead of the theme's paper (dimension labels use the label background). */
  backgroundColor?: string
  /**
   * Margin of the paper mask around the text box, in paper mm; absent:
   * `ANNOTATION_TEXT.backgroundMarginMm` (a dimension type's text gap sets it).
   */
  backgroundMarginMm?: number
  /** The glyphs' draw order; a paper background draws half a step below it. */
  renderOrder: number
  depthMode?: AnnotationTextDepthMode
  /** Ignore the renderer's clipping planes (text of linework a cropped view draws in full). */
  unclipped?: boolean
  /**
   * Off while a badge or the inline editor stands in for the text: it stays mounted and laid out,
   * so showing it again waits for no layout. Default true.
   */
  visible?: boolean
  /**
   * Off while the inline editor shows the text being typed: the frame and the mask still draw, the
   * glyphs do not. Default true.
   */
  glyphs?: boolean
}

type TroikaModule = typeof import('troika-three-text')

let troikaModule: TroikaModule | undefined
let troikaLoad: Promise<TroikaModule> | undefined

const loadTroika = (): Promise<TroikaModule> =>
  (troikaLoad ??= import('troika-three-text').then((loaded) => (troikaModule = loaded)))

/** Loads troika on first use, so views without annotation text never fetch it. */
function useTroika(): TroikaModule | undefined {
  const [module, setModule] = useState(troikaModule)
  useEffect(() => {
    if (module) return
    let live = true
    void loadTroika().then((loaded) => live && setModule(loaded))
    return () => {
      live = false
    }
  }, [module])
  return module
}

/**
 * What dimensions, elevations and most notes print: digits, the unit, fraction and punctuation
 * characters and the basic letters (those the bundled subset has). One glyph each: listed apart,
 * so none joins its neighbour in a ligature.
 */
const PRELOAD_CHARACTERS = [
  ...new Set(
    drawableText(
      '0123456789 .,:;!?-+=/()[]#%&*@_<>\'"′″°±×⌀Ø⁄½¼¾–—²³µ' +
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    ),
  ),
]

let preload: Promise<void> | undefined
let preloaded = false

/**
 * Loads troika and the four faces and draws the glyphs of `PRELOAD_CHARACTERS` ahead of the first
 * label, so that label waits for its own layout only. Runs once; later calls return the same
 * promise. The first mounted text starts it when nothing called it earlier.
 */
export function preloadAnnotationText(): Promise<void> {
  return (preload ??= loadTroika()
    .then((troika) =>
      Promise.all(
        Object.values(TEXT_FONT_URLS.inter).map(
          (font) =>
            new Promise<void>((resolve) =>
              troika.preloadFont({ font, characters: PRELOAD_CHARACTERS }, () => resolve()),
            ),
        ),
      ),
    )
    .then(() => {
      preloaded = true
    }))
}

/** A CSS colour as a Three colour and opacity (`rgba(…)` keeps its alpha). */
export function maskColor(css: string): { color: string; opacity: number } {
  const rgba = /^rgba\(([^,]+),([^,]+),([^,]+),([^)]+)\)$/.exec(css.replace(/\s/g, ''))
  return rgba
    ? { color: `rgb(${rgba[1]},${rgba[2]},${rgba[3]})`, opacity: Number(rgba[4]) }
    : { color: css, opacity: 1 }
}

/**
 * The base material of annotation text blocks for a depth mode and clipping: shared per scene
 * (`material-registry.ts`, kind `custom` for the clipping patch), so the key names both inputs.
 */
export function annotationTextMaterialSpec(depthTest: boolean, unclipped: boolean) {
  return {
    kind: 'custom' as const,
    key: `annotation-text|${depthTest ? 'depth' : 'overlay'}|${unclipped ? 'unclipped' : 'clipped'}`,
    create: () => {
      const material = new MeshBasicMaterial({
        transparent: true,
        depthTest,
        depthWrite: false,
        toneMapped: false,
        side: DoubleSide,
      })
      return unclipped ? ignoreClippingPlanes(material) : material
    },
  }
}

/** `AnnotationText`'s memo comparator: the insertion point and layout by value, the rest by identity. */
export const annotationTextPropsEqual = contentPropsEqual<AnnotationTextProps>(['at', 'layout'])

/** The mask's outline as Three points (`textFrameRing`). */
const maskPoints = (mask: Parameters<typeof textFrameRing>[0]) =>
  textFrameRing(mask).map((p) => new Vector2(p.x, p.y))

/**
 * Annotation text (dimension labels, text notes, symbol and title-block text): one SDF
 * `troika-three-text` block per laid-out line, positioned from the shared layout, so troika never
 * wraps and every consumer breaks lines the same way. Not picked; callers hit-test the layout box.
 *
 * Readiness for off-screen renders and PDF: an object with `userData.textSyncing === true` (the
 * group while troika loads, a line while its layout is pending) is not drawn correctly yet.
 *
 * A parent's render that rebuilds an equal insertion point or layout does not render the text
 * (`annotationTextPropsEqual`, R4-C).
 */
export const AnnotationText = memo(function AnnotationText({
  layout,
  at,
  rotationRad,
  scale,
  scaleAt,
  faceCamera = false,
  color,
  background = 'none',
  backgroundColor,
  backgroundMarginMm,
  renderOrder,
  depthMode = 'overlay',
  unclipped = false,
  visible = true,
  glyphs = true,
}: AnnotationTextProps) {
  const troika = useTroika()
  const invalidate = useThree((state) => state.invalidate)
  // After this commit's lines asked for their layout, so the labels on screen are served first.
  useEffect(() => {
    if (!troika || preloaded) return
    void preloadAnnotationText().then(() => invalidate())
  }, [troika, invalidate])
  const palette = useSceneTheme()
  const group = useRef<Group>(null)
  const follow = useRef<((camera: Camera) => void) | null>(null)
  // Zoom-following scale and camera facing, applied every frame and again before each block draws
  // (renders outside the frame loop, such as PNG export, still size the text).
  follow.current =
    scaleAt || faceCamera
      ? (camera) => {
          const g = group.current
          if (!g) return
          let changed = false
          if (scaleAt) {
            const s = scaleAt(cameraZoom(camera))
            if (g.scale.x !== s || g.scale.y !== s || g.scale.z !== 1) {
              g.scale.set(s, s, 1)
              changed = true
            }
          }
          if (faceCamera && !g.quaternion.equals(camera.quaternion)) {
            g.quaternion.copy(camera.quaternion)
            changed = true
          }
          if (changed) {
            g.updateMatrix()
            g.updateMatrixWorld(true)
          }
        }
      : null
  useFrame(({ camera }) => follow.current?.(camera))
  const depthTest = depthMode === 'depth'
  // One base material per scene for each depth mode and clipping: troika derives each block's own
  // material from it, and only that derived material is written per block.
  const material = useSharedMaterial(annotationTextMaterialSpec(depthTest, unclipped))!
  const pixelRatio = usePenPixelRatio()
  const mask = maskColor(backgroundColor ?? palette.sketchColors.paper)
  // Shared per colour, depth mode and clipping: an unclipped label's mask is unclipped too.
  const maskMaterial = useSharedMaterial({
    kind: 'basic',
    params: {
      color: mask.color,
      opacity: mask.opacity,
      transparent: true,
      depthTest,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
    },
    ...(unclipped ? { compile: UNCLIPPED_COMPILE } : {}),
  })!
  const { frame } = layout
  // The masked area: a rectangle, or the frame's shape.
  const masked = background === 'paper' ? textMask(layout, backgroundMarginMm) : null
  const maskShape = useMemo(() => {
    const shaped = background === 'paper' ? textMask(layout, backgroundMarginMm) : null
    return shaped?.radius ? new Shape().setFromPoints(maskPoints(shaped)) : null
  }, [layout, background, backgroundMarginMm])
  const frameRing = frame ? textFrameRing(frame) : null
  useShaderInputsSignal(visible)
  return (
    <group
      ref={group}
      position={at as [number, number, number]}
      {...(faceCamera ? {} : { 'rotation-z': rotationRad })}
      scale={[scale, scale, 1]}
      visible={visible}
      // Instant drags: under Rotate, Mirror and Scale its glyphs stay readable.
      userData={{ ...dragTextTag, textSyncing: glyphs && !troika }}
    >
      {masked && (
        <mesh
          position={
            maskShape
              ? [0, 0, 0]
              : [
                  (masked.box.minX + masked.box.maxX) / 2,
                  (masked.box.minY + masked.box.maxY) / 2,
                  0,
                ]
          }
          renderOrder={renderOrder - 0.5}
          raycast={noRaycast}
        >
          {maskShape ? (
            <shapeGeometry args={[maskShape]} />
          ) : (
            <planeGeometry
              args={[masked.box.maxX - masked.box.minX, masked.box.maxY - masked.box.minY]}
            />
          )}
          {/* Transparent so it sorts by draw order with the other overlays it masks. */}
          <primitive object={maskMaterial} attach="material" dispose={null} />
        </mesh>
      )}
      {/* The frame, in this group so it scales, turns and follows the zoom with the text. */}
      {frameRing && (
        <OverlayLine
          positions={[...frameRing, frameRing[0]].flatMap((p) => [p.x, p.y, 0])}
          topology="strip"
          color={color}
          width={penScreenPx(ANNOTATION_SIZING.defaultPenMm, pixelRatio)}
          depth={depthTest ? 'test' : 'overlay'}
          // Transparent pass: sorts by draw order with the text and its mask.
          transparent
          renderOrder={renderOrder}
          unclipped={unclipped}
          // The group's scale follows the zoom between bounding updates: never culled.
          frustumCulled={false}
        />
      )}
      {troika && glyphs && layout.rich && (
        <RichGlyphs
          rich={layout.rich}
          color={color}
          renderOrder={renderOrder}
          depthTest={depthTest}
          unclipped={unclipped}
          follow={follow}
        />
      )}
      {troika &&
        glyphs &&
        !layout.rich &&
        layout.lines.map((line, index) => (
          <AnnotationTextLine
            // Lines have no identity of their own: the same index reuses its troika block.
            key={index}
            troika={troika}
            text={line.text}
            x={line.x}
            y={line.y}
            font={textFontUrl(layout.family ?? 'inter', layout.face)}
            fontSize={line.heightMm ?? layout.heightMm}
            scaleX={layout.widthFactor ?? 1}
            color={color}
            material={material}
            renderOrder={renderOrder}
            follow={follow}
          />
        ))}
      {/* A stacked fraction's bar, in the text colour and drawn with the text. */}
      {glyphs &&
        layout.rules?.map((rule, index) => (
          <mesh
            key={index}
            position={[(rule.x1 + rule.x2) / 2, rule.y, 0]}
            renderOrder={renderOrder}
            raycast={noRaycast}
          >
            <planeGeometry args={[rule.x2 - rule.x1, rule.thicknessMm]} />
            <meshBasicMaterial
              color={color}
              transparent
              depthTest={depthTest}
              depthWrite={false}
              toneMapped={false}
              side={DoubleSide}
              forceSinglePass
            />
          </mesh>
        ))}
    </group>
  )
}, annotationTextPropsEqual)

/** A disc, a circle or a square list bullet, as one mesh. */
function RichBullet({
  bullet,
  material,
  renderOrder,
}: {
  bullet: RichListBullet
  material: Material
  renderOrder: number
}) {
  const { center, sizeMm, penMm, shape } = bullet
  const r = sizeMm / 2
  return (
    <mesh
      position={[center.x, center.y, 0]}
      renderOrder={renderOrder}
      raycast={noRaycast}
      material={material}
      frustumCulled={false}
    >
      {shape === 'square' ? (
        <planeGeometry args={[sizeMm, sizeMm]} />
      ) : shape === 'disc' ? (
        <circleGeometry args={[r, 24]} />
      ) : (
        <ringGeometry args={[Math.max(0, r - penMm / 2), r + penMm / 2, 24]} />
      )}
    </mesh>
  )
}

/**
 * A text note's rich glyphs (`layoutTextNote`'s `rich`, paper mm in the note's group): one shared
 * per-face text batch per face it uses (`FaceTextBatch`; a symbol run in the symbol face), then its
 * underlines, strikethroughs and bullets as filled shapes, all in `color` (one colour per note,
 * DRT1). The group's zoom-following scale applies before each batch draws.
 */
function RichGlyphs({
  rich,
  color,
  renderOrder,
  depthTest,
  unclipped,
  follow,
}: {
  rich: RichTextLayout
  color: string
  renderOrder: number
  depthTest: boolean
  /** The glyphs and decorations ignore the view's clipping planes (`AnnotationText`'s `unclipped`). */
  unclipped: boolean
  follow: { current: ((camera: Camera) => void) | null }
}) {
  const faces = useMemo(
    () =>
      [...richTextFaceRuns(rich, (p) => p, 0)].map(([faceKey, { runs }]) => ({
        faceKey,
        lines: runs.map(
          (run, index): TextBatchLine => ({ ...run, color, itemId: '', key: String(index) }),
        ),
      })),
    [rich, color],
  )
  // Never written per note: the scene's shared material for the colour and depth mode.
  const material = useSharedMaterial({
    kind: 'basic',
    params: {
      color,
      transparent: true,
      depthTest,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
    },
    ...(unclipped ? { compile: UNCLIPPED_COMPILE } : {}),
  })!
  const beforeRender = (camera: Camera) => follow.current?.(camera)
  return (
    <>
      {faces.map(({ faceKey, lines }) => (
        <FaceTextBatch
          key={faceKey}
          faceKey={faceKey}
          lines={lines}
          renderOrder={renderOrder}
          beforeRender={beforeRender}
          unclipped={unclipped}
        />
      ))}
      {rich.decorations.map((deco, index) =>
        deco.kind === 'bullet' ? (
          <RichBullet key={index} bullet={deco} material={material} renderOrder={renderOrder} />
        ) : deco.kind === 'highlight' ? null : (
          <mesh
            key={index}
            position={[(deco.x1 + deco.x2) / 2, deco.y, 0]}
            renderOrder={renderOrder}
            raycast={noRaycast}
            material={material}
            frustumCulled={false}
          >
            <planeGeometry args={[deco.x2 - deco.x1, deco.thicknessMm]} />
          </mesh>
        ),
      )}
    </>
  )
}

/** Its props are values and stable objects: a parent's render with equal ones skips it. */
const AnnotationTextLine = memo(function AnnotationTextLine({
  troika,
  text,
  x,
  y,
  font,
  fontSize,
  scaleX,
  color,
  material,
  renderOrder,
  follow,
}: {
  troika: TroikaModule
  text: string
  x: number
  y: number
  font: string
  fontSize: number
  /** The layout's width factor, scaling the glyphs from the line's left end. */
  scaleX: number
  color: string
  /** The scene's shared base material (never written): the block draws its own derived copy. */
  material: Material
  renderOrder: number
  follow: { current: ((camera: Camera) => void) | null }
}) {
  // The root loop's `invalidate`, inside an off-screen portal too (its store mirrors the root's).
  const invalidate = useThree((state) => state.invalidate)
  const block = useMemo(() => createBlock(troika, invalidate), [troika, invalidate])
  useEffect(() => {
    const draw = block.onBeforeRender
    block.onBeforeRender = function (this: Text, ...args: Parameters<Text['onBeforeRender']>) {
      follow.current?.(args[2])
      draw.apply(this, args)
    }
    return () => {
      block.onBeforeRender = draw
    }
  }, [block, follow])
  useKeptDisposal(block)
  // The block's own text material, derived from the shared base (a prototype copy, no new
  // material constructed): troika writes its colour and uniforms there, never on the base. Made
  // here rather than by troika's getter, so it is freed with the block instead of with the base.
  const derived = useMemo(() => block.createDerivedMaterial(material), [block, material])
  useKeptDisposal(derived)
  useShaderInputsSignal(derived)
  useLayoutEffect(() => {
    block.text = drawableText(text)
    block.font = font
    block.fontSize = fontSize
    block.color = color
    block.material = derived
    block.renderOrder = renderOrder
    block.position.set(x, y, 0)
    block.scale.set(scaleX, 1, 1)
    // Text drawn before (merged with others, say) shows from the next frame on.
    if (!takeTextLayout(block)) block.sync()
  }, [block, text, font, fontSize, scaleX, color, derived, renderOrder, x, y])
  return <primitive object={block} />
})

/**
 * A troika block laid out by us: no wrapping, left end and baseline at its origin. `onSync` runs
 * each time a layout has been applied to the block.
 */
function createBlock(troika: TroikaModule, onSync: () => void): Text {
  const block = new troika.Text()
  block.whiteSpace = 'nowrap'
  block.anchorX = 'left'
  // One line per block, so the first line's baseline is the baseline. (`'baseline'` is not a
  // troika value: it fell back to `'top'`, drawing every glyph a text height below its box.)
  block.anchorY = 'top-baseline'
  block.raycast = noRaycast
  // The group's scale follows the zoom between bounding updates; never cull a label wrongly.
  block.frustumCulled = false
  // Pending until the first layout completes; syncs can overlap, so count them.
  block.userData.textSyncing = true
  let pending = 0
  block.addEventListener('syncstart', () => {
    pending++
    block.userData.textSyncing = true
  })
  block.addEventListener('synccomplete', () => {
    pending = Math.max(0, pending - 1)
    block.userData.textSyncing = pending > 0
    // The glyphs arrive after the frame of the commit that asked for them, and the canvas draws on
    // demand: draw again.
    onSync()
  })
  keepTextLayouts(block)
  return block
}
