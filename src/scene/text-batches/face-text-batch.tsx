/**
 * Per-face text batches (first built for the PDF markup batches): troika's `BatchedText` per family
 * face, one SDF block per laid-out line or rich text glyph run as a member (its own size, colour
 * and clip rectangle), members kept across rebuilds by their key so an unchanged block is not laid
 * out again. One draw call per face.
 *
 * The block draws in the transparent pass in its `renderOrder`, ignores depth and never takes part
 * in raycasts. Who supplies the runs decides their units: without `toScene` they are scene units
 * (the PDF app's page mm); with it, the matrix maps them (paper mm) into the scene; with `frameOf`,
 * each run lies in a frame of its own that follows the camera (the heads of the Isometric datums).
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  type Camera,
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  Matrix4,
  MeshBasicMaterial,
  RGBAFormat,
} from 'three'
import type { Text } from 'troika-three-text'
import { parseTextFaceKey, type TextFaceKey } from '../../geometry/text-fonts'
import { useKeptDisposal } from '../kept-views'
import { preloadAnnotationText } from '../primitives/annotation-text'
import { ignoreClippingPlanes } from '../primitives/ignore-clipping'
import { textFontUrl } from '../primitives/text-font-urls'
import { keepTextLayouts, takeTextLayout } from './laid-out-text'
import {
  batchMemberColor,
  batchRunText,
  releaseTextBatchMembers,
  syncTextBatchMembers,
} from './members'
import type { TextBatchLine } from './types'

const noRaycast = () => {}

type TroikaModule = typeof import('troika-three-text')
let troikaModule: TroikaModule | undefined

/** Loads troika on first use (the module `AnnotationText` loads too). */
function useTroika(): TroikaModule | undefined {
  const [module, setModule] = useState(troikaModule)
  useEffect(() => {
    if (module) return
    let live = true
    void import('troika-three-text').then((loaded) => {
      troikaModule = loaded
      if (live) setModule(loaded)
    })
    return () => {
      live = false
    }
  }, [module])
  return module
}

export interface FaceTextBatchProps {
  /** The family face the batch draws with. */
  faceKey: TextFaceKey
  /** The font file; absent: the bundled file of `faceKey` (`textFontUrl`). */
  fontUrl?: string
  /** The runs to draw. A new array syncs the members (kept ones by key). */
  lines: readonly TextBatchLine[]
  renderOrder: number
  /** Runs of this item are not drawn (an inline editor shows them). */
  hiddenItemId?: string | null
  /** Run units (paper mm) → scene; absent: the runs are in scene units. */
  toScene?: Matrix4
  /**
   * Runs before the block draws, with the camera (a parent's zoom-following scale, applied for
   * renders outside the frame loop too, such as PNG export).
   */
  beforeRender?: (camera: Camera) => void
  /**
   * The block ignores the view's clipping planes (a datum head's or other overlay's text, as
   * `AnnotationText`'s `unclipped`); absent: clipped like the model.
   */
  unclipped?: boolean
  /**
   * The frame each run is laid out in, written into `target` before every draw, with the camera
   * that draws: runs that face it one by one, off screen too. False: it does not show the run.
   * Runs then draw in the order of `lines`, also after that order changed.
   */
  frameOf?: RunFrame
  /**
   * Draws each run in exactly its color. A block's own packing rounds a color to 8 linear bits
   * (`batchMemberColor`), a shade off for dark ones.
   */
  exactColors?: boolean
}

export type RunFrame = (line: TextBatchLine, camera: Camera, target: Matrix4) => boolean

/** The part of a troika `Text` that places it in its block. */
interface PlacedMember {
  matrix: Matrix4
}

/** A member with its run and its place in the run's frame. */
interface FramedRun {
  member: PlacedMember
  line: TextBatchLine
  local: Matrix4
}

const frame = new Matrix4()

/**
 * Places every run for `camera`. troika packs the members' matrices when the block draws, so this
 * reaches the draw it runs before. A run its frame does not show collapses to a point.
 */
export function placeFramedRuns(
  runs: Iterable<FramedRun>,
  frameOf: RunFrame,
  camera: Camera,
): void {
  for (const { member, line, local } of runs)
    if (frameOf(line, camera, frame)) member.matrix.multiplyMatrices(frame, local)
    else member.matrix.makeScale(0, 0, 0)
}

/** Whether the members `kept` and new `lines` share are in another order in each. */
export function runsReordered(
  kept: ReadonlyMap<string, unknown>,
  lines: readonly TextBatchLine[],
): boolean {
  const shared = new Set(lines.map(({ key }) => key))
  const before = [...kept.keys()].filter((key) => shared.has(key))
  return lines.filter(({ key }) => kept.has(key)).some(({ key }, i) => key !== before[i])
}

/** Texels of a new palette. */
const PALETTE_SIZE = 64

/**
 * The exact colors of a block's runs: a member's 24-bit color holds its index here, and the block's
 * material looks the color up (`patchRunPalette`).
 */
export class RunPalette {
  readonly uniform = { value: RunPalette.texture(PALETTE_SIZE) }
  private readonly indices = new Map<string, number>()

  /** The member color that draws as `css`. */
  indexOf(css: string): number {
    const known = this.indices.get(css)
    if (known !== undefined) return known
    const index = this.indices.size
    this.indices.set(css, index)
    let texture = this.uniform.value
    if (index >= texture.image.width) {
      const larger = RunPalette.texture(2 * texture.image.width)
      ;(larger.image.data as Float32Array).set(texture.image.data as Float32Array)
      texture.dispose()
      texture = this.uniform.value = larger
    }
    new Color(css).toArray(texture.image.data as Float32Array, index * 4)
    texture.needsUpdate = true
    return index
  }

  dispose(): void {
    this.uniform.value.dispose()
  }

  private static texture(width: number): DataTexture {
    const texture = new DataTexture(new Float32Array(width * 4), width, 1, RGBAFormat, FloatType)
    texture.needsUpdate = true
    return texture
  }
}

const DIFFUSE = 'vec4( diffuse, opacity )'

/** troika hands a member's 24 bits to the material as `diffuse`, 8 bits over 256 per channel. */
export function patchRunPalette(fragmentShader: string): string {
  if (!fragmentShader.includes(DIFFUSE))
    throw new Error('Text batches: the basic material no longer reads its color as expected.')
  return `uniform highp sampler2D runPalette;\n${fragmentShader.replace(
    DIFFUSE,
    `vec4( texelFetch( runPalette, ivec2(
      int( dot( floor( diffuse * 256.0 + 0.5 ), vec3( 65536.0, 256.0, 1.0 ) ) ), 0 ), 0 ).rgb, opacity )`,
  )}`
}

/** Tracks overlapping troika `syncstart`/`synccomplete` events on `block.userData.textSyncing`. */
export function trackTextBlockSyncing(
  block: Pick<Text, 'userData' | 'addEventListener'>,
  onSyncComplete: () => void,
): void {
  block.userData.textSyncing = true
  let pending = 0
  block.addEventListener('syncstart', () => {
    pending++
    block.userData.textSyncing = true
  })
  block.addEventListener('synccomplete', () => {
    pending = Math.max(0, pending - 1)
    block.userData.textSyncing = pending > 0
    onSyncComplete()
  })
}

/** One face's runs as one troika `BatchedText`, at `renderOrder`. */
export function FaceTextBatch(props: FaceTextBatchProps) {
  const troika = useTroika()
  if (!troika) {
    const hidden = props.hiddenItemId ?? null
    return props.lines.some((line) => line.itemId !== hidden) ? (
      <group userData={{ textSyncing: true }} />
    ) : null
  }
  return <TroikaFaceTextBatch {...props} troika={troika} />
}

function TroikaFaceTextBatch({
  faceKey,
  fontUrl,
  lines,
  renderOrder,
  hiddenItemId = null,
  toScene,
  beforeRender,
  unclipped = false,
  frameOf,
  exactColors = false,
  troika,
}: FaceTextBatchProps & { troika: TroikaModule }) {
  const invalidate = useThree((state) => state.invalidate)
  const font = useMemo(() => {
    if (fontUrl) return fontUrl
    const { family, face } = parseTextFaceKey(faceKey)
    return textFontUrl(family, face)
  }, [faceKey, fontUrl])
  const palette = useMemo(() => (exactColors ? new RunPalette() : null), [exactColors])
  const material = useMemo(() => {
    const base = new MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
    })
    if (palette) {
      base.onBeforeCompile = (shader) => {
        shader.uniforms.runPalette = palette.uniform
        shader.fragmentShader = patchRunPalette(shader.fragmentShader)
      }
      base.customProgramCacheKey = () => 'text-run-palette'
    }
    return unclipped ? ignoreClippingPlanes(base) : base
  }, [unclipped, palette])
  // One batched block per face and level: kept while the layer is mounted, so its members are too.
  const text = useMemo(() => {
    const block = new troika.BatchedText()
    block.font = font
    block.material = material
    block.raycast = noRaycast
    block.frustumCulled = false
    // The glyphs arrive after the frame that asked for them; the canvas draws on demand.
    trackTextBlockSyncing(block, invalidate)
    return block
  }, [troika, font, material, invalidate])
  const members = useMemo(() => ({ current: new Map<string, Text>() }), [text])
  const framed = useRef(new Map<string, FramedRun>())
  const ownFrames = !!frameOf
  const [shown, setShown] = useState(0)
  useLayoutEffect(() => {
    // Members draw in the order they joined the block: a new order takes them out first.
    if (ownFrames && runsReordered(members.current, lines))
      for (const member of members.current.values()) text.removeText(member)
    framed.current.clear()
    const kept = syncTextBatchMembers(
      text,
      members.current,
      lines,
      hiddenItemId,
      () => {
        const member = new troika.Text()
        member.whiteSpace = 'nowrap'
        member.anchorX = 'left'
        member.anchorY = 'top-baseline'
        member.font = font
        keepTextLayouts(member)
        return member
      },
      (member, line) => {
        member.text = batchRunText(line.text, faceKey)
        member.fontSize = line.fontSize
        member.color = palette ? palette.indexOf(line.color) : batchMemberColor(line.color)
        member.fillOpacity = line.opacity
        member.clipRect = line.clipRect
        member.position.set(line.x, line.y, 0)
        member.rotation.set(0, 0, line.rotationRad)
        // A text style's width factor (RATQ4): scaled along the run, before the turn.
        member.scale.set(line.scaleX ?? 1, 1, 1)
        // Text drawn before needs no wait for the worker: it is packed before the next frame.
        takeTextLayout(member)
        if (!ownFrames) return
        member.matrixAutoUpdate = false
        const local = new Matrix4().compose(member.position, member.quaternion, member.scale)
        framed.current.set(line.key, { member, line, local })
      },
    )
    members.current = kept
    setShown(kept.size)
    if (kept.size) text.sync()
    invalidate()
  }, [lines, hiddenItemId, text, troika, font, faceKey, palette, ownFrames, invalidate])
  useLayoutEffect(() => {
    if (!toScene) return
    text.matrixAutoUpdate = false
    text.matrix.copy(toScene)
    text.matrixWorldNeedsUpdate = true
    invalidate()
  }, [text, toScene, invalidate])
  text.renderOrder = renderOrder
  const before = useRef(beforeRender)
  before.current = beforeRender
  const frames = useRef(frameOf)
  frames.current = frameOf
  const follows = !!beforeRender || ownFrames
  useLayoutEffect(() => {
    if (!follows) return
    const draw = text.onBeforeRender
    text.onBeforeRender = function (this: Text, ...args: Parameters<Text['onBeforeRender']>) {
      before.current?.(args[2])
      if (frames.current) placeFramedRuns(framed.current.values(), frames.current, args[2])
      draw.apply(this, args)
    }
    return () => {
      text.onBeforeRender = draw
    }
  }, [text, follows])
  useEffect(() => {
    void preloadAnnotationText().then(() => invalidate())
  }, [invalidate])
  // Kept across `<Activity>` hides (`useKeptDisposal`); on real disposal (and StrictMode cleanups
  // outside `KeptViews`) members leave the block so none stay drawn as ghosts.
  const disposal = useMemo(
    () => ({
      dispose() {
        releaseTextBatchMembers(text, members.current)
        members.current = new Map()
        text.dispose()
        material.dispose()
        palette?.dispose()
      },
    }),
    [text, members, material, palette],
  )
  useKeptDisposal(disposal)
  // An empty batch packs a zero-sized data texture: not drawn.
  if (!shown) return null
  return <primitive object={text} dispose={null} />
}
