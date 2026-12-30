import { markShaderInputsChanged } from '../shader-preparation'
import { noRaycast } from './no-raycast'
import { ignoreClippingPlanes } from './ignore-clipping'
import {
  createContext,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferGeometry,
  type Camera,
  Float32BufferAttribute,
  type InterleavedBufferAttribute,
  type LineDashedMaterial,
  type Material,
  type Object3D,
  Vector4,
} from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { type LinePositions, useStablePositions } from './stable-positions'
import { setSegmentLineDistances } from './segment-line-distances'
import {
  nextOverlayLinePriority,
  overlayPainterOrder,
  overlayTransparentPainterSort,
  type OverlayLineOrderingToken,
} from './overlay-painter-order'
import { useOffscreen, usePaperLineScale } from '../offscreen/offscreen-context'
import { useKeptDisposal } from '../kept-views'
import { SharedMaterial, type SharedMaterialSpec, useSharedMaterial } from '../material-registry'
import {
  type OverlayDash,
  type OverlayDepth,
  type PixelLineLook,
  type PixelLineMaterialOptions,
  pixelLineLook,
  pixelLineLookKey,
} from './pixel-line-look'
import { cameraZoom } from './zoom-scaled'

export type { OverlayLineOrderingToken } from './overlay-painter-order'
export type { OverlayDash, OverlayDepth, PixelLineMaterialOptions } from './pixel-line-look'
/** Plans preserve opaque painter priority across line batching; other views retain native order. */
export const OverlayPainterOrderContext = createContext(false)
// Offscreen viewports wrap the renderer in a proxy; `info` is the same actual renderer object.
const transparentOrderOwners = new WeakMap<object, number>()
/** Installs native transparent sorting with original batch-anchor priorities for this renderer. */
export function OverlayPainterOrderProvider({
  enabled,
  children,
}: {
  enabled: boolean
  children: ReactNode
}) {
  const renderer = useThree((state) => state.gl)
  const rendererIdentity = renderer.info
  useLayoutEffect(() => {
    if (!enabled) return
    transparentOrderOwners.set(
      rendererIdentity,
      (transparentOrderOwners.get(rendererIdentity) ?? 0) + 1,
    )
    renderer.setTransparentSort(overlayTransparentPainterSort)
    return () => {
      const remaining = (transparentOrderOwners.get(rendererIdentity) ?? 1) - 1
      if (remaining) transparentOrderOwners.set(rendererIdentity, remaining)
      else {
        transparentOrderOwners.delete(rendererIdentity)
        renderer.setTransparentSort(null)
      }
    }
  }, [renderer, rendererIdentity, enabled])
  return (
    <OverlayPainterOrderContext.Provider value={enabled}>
      {children}
    </OverlayPainterOrderContext.Provider>
  )
}

export interface OverlayLineProps {
  /** Flat world xyz coordinates. */
  positions: LinePositions
  /** `segments`: consecutive vertex pairs; `strip`: one continuous polyline. */
  topology: 'segments' | 'strip'
  /**
   * Segments only: cumulative start/end world distances, one pair per segment. Reset at each
   * source polyline boundary; include its closing edge. Omitted distances use the usual line
   * accumulation. Screen dash scaling still follows the camera without rebuilding buffers.
   */
  lineDistances?: readonly number[]
  /** Original material priority retained when an opaque plan line anchors a batch. */
  orderingToken?: OverlayLineOrderingToken
  color: string
  /**
   * CSS pixels; `hairline` is a native one-pixel GL line (segments only, two-value dashes only).
   */
  width: number | 'hairline'
  depth: OverlayDepth
  /** Pixel-width lines: bias toward the camera; true caps at 10 mm, a number supplies the cap in mm. */
  depthBias?: boolean | number
  dash?: OverlayDash | null
  opacity?: number
  /** Transparent pass regardless of opacity; defaults to `opacity < 1`. */
  transparent?: boolean
  renderOrder?: number
  /** Hairlines only: take part in R3F pointer raycasts. Pixel-width lines never do. */
  pickable?: boolean
  frustumCulled?: boolean
  /** Pixel-width lines only: apply the renderer's tone mapping (off by default). */
  toneMapped?: boolean
  /**
   * Undashed pixel-width segments only: positions at another zoom (CSS pixels per view-plane
   * millimetre), with as many coordinates as `positions`. Written into the existing GPU buffer
   * when the camera zoom changes, so a zoom step neither renders React nor rebuilds the line.
   */
  zoomPositions?: (zoom: number) => readonly number[]
  /**
   * Pixel-width lines only: ignore the renderer's clipping planes (the plan crop, the section crop
   * and the Isometric section box), for linework a cropped view draws in full (gridlines).
   */
  unclipped?: boolean
  /**
   * Pixel-width lines only: positions written from outside React (`LivePositions`, a drag store),
   * drawn instead of `positions` while it answers some, without a render.
   */
  live?: LivePositions
}

/**
 * Screen dashes of a hairline: the dashed material's distance scale follows the zoom (CSS pixels
 * per view-plane millimetre) at draw time, so zooming rebuilds nothing. A `LineDashedMaterial` is
 * not a shader material, so three uploads `scale` only on a material change (see
 * `writePerObjectUniform`): hairline materials must stay one per line while this writes per object.
 */
function screenDashScale(
  _renderer: unknown,
  _scene: unknown,
  camera: Camera,
  _geometry: unknown,
  material: Material,
) {
  ;(material as LineDashedMaterial).scale = cameraZoom(camera)
}

const DASH_TEST =
  /if\s*\(\s*mod\(\s*vLineDistance\s*\+\s*dashOffset,\s*dashSize\s*\+\s*gapSize\s*\)\s*>\s*dashSize\s*\)\s*discard;/

/**
 * Replaces LineMaterial's single dash/gap test with a pattern of any number of dash and gap pairs
 * (PT9: every segment of a line pattern record draws, as in print). The program is generated per
 * pair count (`customProgramCacheKey`), so patterns of equal length share it.
 *
 * The pattern values stay in a uniform owned by this material (the closure below), not per
 * object: the pattern is part of a line's look (`dashKey`), so lines that share a material by
 * look share the pattern too, and nothing writes the uniform after creation. Three calls
 * `onBeforeCompile` per material even when the program is cached, so each material uploads its
 * own pattern whenever it becomes the current material.
 */
function applyMultiDash(material: LineMaterial, pattern: readonly number[]) {
  const values = pattern.length % 2 ? [...pattern, ...pattern] : [...pattern]
  const count = values.length
  // Fallback if the shader patch ever fails to apply: the first dash/gap pair.
  material.dashSize = values[0]
  material.gapSize = values.slice(1).reduce((sum, v) => sum + v, 0)
  const uniform = { value: values }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sketchDashes = uniform
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'uniform float gapSize;',
        `uniform float gapSize;\nuniform float sketchDashes[${count}];`,
      )
      .replace(
        DASH_TEST,
        `{
            float sketchPeriod = 0.0;
            for ( int i = 0; i < ${count}; i ++ ) sketchPeriod += sketchDashes[ i ];
            float sketchD = mod( vLineDistance + dashOffset, sketchPeriod );
            bool sketchOn = false;
            float sketchAt = 0.0;
            for ( int i = 0; i < ${count}; i += 2 ) {
              if ( sketchD >= sketchAt && sketchD < sketchAt + sketchDashes[ i ] ) sketchOn = true;
              sketchAt += sketchDashes[ i ] + sketchDashes[ i + 1 ];
            }
            if ( ! sketchOn ) discard;
          }`,
      )
  }
  material.customProgramCacheKey = () => `sketch-dash-pattern-${count}`
}

/**
 * The material of a pixel-width overlay line (`OverlayLine`), shared with the pointer overlay,
 * which draws the same lines into buffers it keeps (`PointerOverlayLayer`). The caller sets
 * `resolution` and, for screen dashes, `followScreenDash`.
 */
export function createPixelLineMaterial(options: PixelLineMaterialOptions): LineMaterial {
  // Built from the look alone, so lines whose looks key equal get equal materials.
  const { color, lineWidth, depth, dash, opacity, transparent, toneMapped, unclipped, depthBias } =
    pixelLineLook(options)
  const material = new LineMaterial({
    color,
    linewidth: lineWidth,
    worldUnits: false,
    dashed: !!dash,
    transparent,
    opacity,
    toneMapped,
    depthTest: depth !== 'overlay',
    depthWrite: depth === 'occlude',
    // A precision nudge supplements the width-aware view-space bias below.
    polygonOffset: depthBias !== false,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -1,
  })
  // A shader material compiles the clipping test only while `clipping` is set.
  if (unclipped) material.clipping = false
  if (dash && dash.pattern.length > 2) applyMultiDash(material, dash.pattern)
  else if (dash) {
    material.dashSize = dash.pattern[0]
    material.gapSize = dash.pattern[1]
  }
  if (depthBias !== false) {
    const baseCompile = material.onBeforeCompile
    const baseKey = material.customProgramCacheKey()
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile.call(material, shader, renderer)
      shader.vertexShader = shader.vertexShader.replace(
        'gl_Position = clip;',
        `
        // Widened strokes retain the centreline's depth. Move only their depth toward
        // the camera by a stroke-sized margin, bounded in model mm.
        vec4 edgeView = (position.y < 0.5) ? start : end;
        float edgeMmPerPixel = 2.0 * (perspective ? max(-edgeView.z, 0.001) : 1.0)
          / (abs(projectionMatrix[1][1]) * resolution.y);
        float edgeBiasMm = min(float(${depthBias}), edgeMmPerPixel * max(0.75, linewidth * 0.75));
        edgeView.z += edgeBiasMm;
        vec4 edgeClip = projectionMatrix * edgeView;
        clip.z = max(-clip.w + 0.000001, edgeClip.z / edgeClip.w * clip.w);
        gl_Position = clip;
      `,
      )
    }
    material.customProgramCacheKey = () => `${baseKey}|model-edge-depth-bias-v3:${depthBias}`
  }
  // `clipping = false` alone is not enough: a solid line shares its program (same cache key) with
  // the clipped solid lines a section draws, so it would be compiled with the clipping test. The
  // patch strips the test and keys the program apart (datum heads and hover outlines past a crop).
  if (unclipped) ignoreClippingPlanes(material)
  return material
}

/*
 * Values written to a line material per object, just before that object draws, must reach the
 * GPU for that draw even when several objects share the material. Three (0.186,
 * `build/three.module.js`, `renderObject` ~18193 then `setProgram` ~18407) calls the object's
 * `onBeforeRender` first; `setProgram` uploads the material's uniforms only when the program or
 * the material changed since the last draw (`material.id !== _currentMaterialId`, ~18609), so a
 * second consecutive object with the same material would draw with the first one's values. Its
 * one exception is a `ShaderMaterial` (LineMaterial is one) with `uniformsNeedUpdate` set, which
 * uploads again and clears the flag (~18832). Writers therefore flag a changed value; an unchanged
 * value is already what the GPU holds for this material (a different material drawn in between
 * makes three upload again anyway).
 */
function writePerObjectUniform(material: LineMaterial, changed: boolean) {
  if (changed) material.uniformsNeedUpdate = true
}

/**
 * Screen-constant dashes: the dash scale follows the camera's zoom at draw time. Written to the
 * material the object draws with (three's `material` argument), not one captured here: a shared
 * line material may be swapped for another look, or drawn as a copy (an unclipped group, the drag
 * preview's double-sided copies), after this is installed. `_material` is kept for callers.
 */
export function followScreenDash(object: Object3D, _material?: LineMaterial): void {
  const base = object.onBeforeRender
  // Distances are view-plane millimeters; zoom is CSS pixels per millimeter in every 2D view.
  object.onBeforeRender = (...args) => {
    base.apply(object, args)
    const material = args[4] as LineMaterial
    // A pass drawing with its own material (ambient occlusion's normals) has no dash to scale.
    if (!material.isLineMaterial) return
    const scale = cameraZoom(args[2])
    const changed = material.dashScale !== scale
    material.dashScale = scale
    writePerObjectUniform(material, changed)
  }
}

/**
 * Off screen: Line2's native callback reads the canvas's logical viewport even when rendering a
 * target. Offscreen pen widths are already target pixels, so use the active tile's pixel size,
 * written per object, to the drawn material, as `followScreenDash` does.
 */
export function followOffscreenResolution(object: Object3D, _material?: LineMaterial): void {
  const viewport = new Vector4()
  object.onBeforeRender = (renderer, _scene, _camera, _geometry, drawn) => {
    const material = drawn as LineMaterial
    if (!material.isLineMaterial) return
    renderer.getCurrentViewport(viewport)
    const resolution = material.resolution
    const changed = resolution.x !== viewport.z || resolution.y !== viewport.w
    resolution.set(viewport.z, viewport.w)
    writePerObjectUniform(material, changed)
  }
}

/** What an ordered overlay line's `renderOrder` is worked out from (`orderOverlayLine`). */
interface LineOrder {
  renderOrder: number
  linePriority: number
  transparent: boolean
  painterOrder: boolean
  token: OverlayLineOrderingToken | undefined
}
const LINE_ORDER = Symbol('overlayLineOrder')
type Ordered = Object3D & { [LINE_ORDER]?: LineOrder }

/** The lines drawing with each token, written again when the token's priority changes. */
const tokenLines = new WeakMap<OverlayLineOrderingToken, Set<Object3D>>()

/** Writes `object.renderOrder` from its order inputs and its token's current priority. */
function writeLineOrder(object: Object3D): void {
  const order = (object as Ordered)[LINE_ORDER]
  if (!order) return
  object.renderOrder = overlayPainterOrder(
    order.renderOrder,
    order.linePriority,
    order.transparent,
    order.painterOrder,
    order.token,
  )
}

/**
 * The lines of `token`, watching its `priority` (RA-1 step 8): a new priority writes the
 * `renderOrder` of every line drawing with it at once, without a render. `renderOrder` stays a plain field: a getter per line made three.js's
 * per-object loops (projection, sorting) about three times slower.
 */
function linesOf(token: OverlayLineOrderingToken): Set<Object3D> {
  let lines = tokenLines.get(token)
  if (lines) return lines
  const watched = new Set<Object3D>()
  tokenLines.set(token, watched)
  let priority = token.priority
  Object.defineProperty(token, 'priority', {
    configurable: true,
    enumerable: true,
    get: () => priority,
    set: (value: number | undefined) => {
      if (value === priority) return
      priority = value
      for (const line of watched) writeLineOrder(line)
    },
  })
  return watched
}

/** Forgets `object`'s token (an unmounted line), so a later priority change no longer reaches it. */
export function releaseOverlayLineOrder(object: Object3D): void {
  const order = (object as Ordered)[LINE_ORDER]
  if (order?.token) tokenLines.get(order.token)?.delete(object)
}

/**
 * Draw order of an overlay line (pixel-width or hairline) from its own priority
 * (`nextOverlayLinePriority`), never its material's id, so lines sharing a material keep their
 * order. An opaque line anchoring a batch seeds the token with its priority; an opaque-looking
 * transparent one seeds the transparent sort with its object id. A token's new priority writes the
 * order of every line drawing with it at once (`linesOf`). Assigning `renderOrder` afterwards (R3F's
 * prop) replaces the order until the next call, which R3F's `onUpdate` makes.
 */
export function orderOverlayLine(
  object: Object3D,
  material: Pick<Material, 'transparent' | 'opacity'>,
  renderOrder: number,
  linePriority: number,
  painterOrder: boolean,
  token: OverlayLineOrderingToken | undefined,
): void {
  const ordered = object as Ordered
  const previous = ordered[LINE_ORDER]
  if (previous?.token && previous.token !== token) tokenLines.get(previous.token)?.delete(object)
  ordered[LINE_ORDER] = {
    renderOrder,
    linePriority,
    transparent: material.transparent,
    painterOrder,
    token,
  }
  // Seeds the token's priority (the first line drawing with it) and writes the order.
  if (token) linesOf(token).add(object)
  writeLineOrder(object)
  if (painterOrder && token && material.transparent && material.opacity === 1) {
    token.transparentPriority ??= object.id
    object.userData.overlayLineOrderingToken = token
  } else delete object.userData.overlayLineOrderingToken
}

/**
 * The scene registry's spec for the shared material of `look`: every line of one look in a scene
 * draws the same `LineMaterial`. Nothing writes it per line: draw order is the line's own priority
 * (`orderOverlayLine`), the screen dash scale and off-screen resolution are written per draw to the
 * drawn material and flagged for upload (`writePerObjectUniform`), the canvas resolution is the
 * same for every line of a scene, and the multi-dash, depth-bias and unclipped patches are
 * functions of the look. Copy owners (unclipped groups, edit focus, the drag preview) draw copies
 * of it.
 */
export function pixelLineMaterialSpec(look: PixelLineLook): SharedMaterialSpec {
  return {
    kind: 'custom',
    key: pixelLineLookKey(look),
    create: () => createPixelLineMaterial(look),
  }
}

/** What a pixel-width line's draw order was last worked out from (`PixelLine`). */
interface AppliedOrder {
  line: LineSegments2
  lookKey: string
  renderOrder: number
  painterOrder: boolean
  token: OverlayLineOrderingToken | undefined
  priority: number
}

function PixelLine({
  positions,
  topology,
  lineDistances,
  orderingToken,
  color,
  width,
  depth,
  dash,
  opacity = 1,
  transparent,
  renderOrder = 0,
  frustumCulled = true,
  toneMapped = false,
  zoomPositions,
  unclipped = false,
  depthBias = false,
  live,
}: OverlayLineProps & { width: number }) {
  const painterOrder = useContext(OverlayPainterOrderContext)
  const offscreen = useOffscreen()
  const size = useThree((state) => state.size)
  // Off screen on paper a pixel width is a paper width (`PaperLineScaleContext`).
  const lineWidth = width * usePaperLineScale()
  const look = pixelLineLook({
    color,
    lineWidth,
    depth,
    dash,
    opacity,
    transparent,
    toneMapped,
    unclipped,
    depthBias,
  })
  const lookKey = pixelLineLookKey(look)
  // One material per look in this scene, disposed by the registry when its last line lets go.
  const material = useSharedMaterial(pixelLineMaterialSpec(look)) as LineMaterial
  const screenDash = dash?.space === 'screen'
  // The line object and geometry outlive a look change (a hover or selection color swaps the
  // material below); new positions are written into the existing geometry (`writeLinePositions`),
  // so a moved or restyled line keeps its GPU objects.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the material is attached in render below
  const line = useMemo(() => {
    const geometry = topology === 'strip' ? new LineGeometry() : new LineSegmentsGeometry()
    const object =
      topology === 'strip'
        ? new Line2(geometry as LineGeometry, material)
        : new LineSegments2(geometry, material)
    // Both write to the material each draw uses, whichever look or copy that is.
    if (offscreen) followOffscreenResolution(object)
    if (screenDash) followScreenDash(object)
    object.raycast = noRaycast
    return object
  }, [topology, offscreen, screenDash])
  // A new look: the line draws its shared material in place of the last one. Compared with the
  // material last attached, not `line.material`, which a copy owner may have swapped for a copy.
  const attached = useRef<{ line: LineSegments2; material: LineMaterial } | null>(null)
  const last = attached.current
  if (last?.line !== line || last.material !== material) {
    // A new line object was made with the current material already.
    if (last?.line === line) {
      line.material = material
      markShaderInputsChanged()
    }
    attached.current = { line, material }
  }
  line.frustumCulled = frustumCulled
  // A new painter priority whenever the line's look or order inputs change, taken during render in
  // creation order, as a new material's id gave it while every line made its own material (a
  // restyled line, such as a selected outline, still draws over its unchanged neighbours).
  const order = useRef<AppliedOrder | null>(null)
  const ordered = order.current
  if (
    ordered?.line !== line ||
    ordered.lookKey !== lookKey ||
    ordered.renderOrder !== renderOrder ||
    ordered.painterOrder !== painterOrder ||
    ordered.token !== orderingToken
  ) {
    const priority = nextOverlayLinePriority()
    orderOverlayLine(line, look, renderOrder, priority, painterOrder, orderingToken)
    order.current = { line, lookKey, renderOrder, painterOrder, token: orderingToken, priority }
  }
  // The positions (and distances) this line holds; written again only when they change.
  const dashed = !!dash
  const applied = useRef<AppliedPositions | null>(null)
  const held = applied.current
  if (
    held?.line !== line ||
    held.positions !== positions ||
    held.lineDistances !== lineDistances ||
    held.live !== live ||
    held.dashed !== dashed
  ) {
    const same = held?.line === line && held.positions === positions && held.dashed === dashed
    if (!same || held.lineDistances !== lineDistances || held.showingLive)
      writeLinePositions(line, positions, topology, dashed, lineDistances)
    // A live source (new, or over new props) is read again on the next frame.
    applied.current = {
      line,
      positions,
      lineDistances,
      live,
      dashed,
      liveVersion: NaN,
      showingLive: false,
    }
  }
  // The canvas size is the same for every line of a scene, so every line of a shared material
  // writes the same value (Line2's own `onBeforeRender` also writes the viewport per draw).
  if (material.resolution.x !== size.width || material.resolution.y !== size.height)
    material.resolution.set(size.width, size.height)
  // The geometry is the line's own; the material is the registry's (`useSharedMaterial`).
  useKeptDisposal(line.geometry)
  // An unmounted line leaves its token's lines (`releaseOverlayLineOrder`).
  useLayoutEffect(() => () => releaseOverlayLineOrder(line), [line])
  if (positions.length < 6) return null
  return (
    <>
      <primitive object={line} dispose={null} />
      {zoomPositions && topology === 'segments' && !dash && (
        <ZoomPositions line={line as LineSegments2} positions={zoomPositions} />
      )}
      {live && <LivePositionsDriver applied={applied} topology={topology} dashed={dashed} />}
    </>
  )
}

/**
 * Positions a pixel-width line draws from outside React (a drag store, `detail-line-drag.ts`):
 * read on each frame whose `version()` differs from the last one read, and written into the
 * line's existing buffer. `positions()` answering null draws the line's own `positions`.
 */
export interface LivePositions {
  /** Changes whenever `positions()` may answer differently. */
  version(): number
  /** The positions to draw now (same layout as the line's `positions`), or null. */
  positions(): readonly number[] | null
}

interface AppliedPositions {
  line: LineSegments2
  positions: LinePositions
  lineDistances: readonly number[] | undefined
  live: LivePositions | undefined
  /** Whether the positions were written with dash distances. */
  dashed: boolean
  /** The `live.version()` last read (NaN: not read yet). */
  liveVersion: number
  /** The line draws the live positions, not `positions`. */
  showingLive: boolean
}

/** Writes a pixel-width line's live positions each frame they change (see `LivePositions`). */
function LivePositionsDriver({
  applied,
  topology,
  dashed,
}: {
  applied: { current: AppliedPositions | null }
  topology: 'segments' | 'strip'
  dashed: boolean
}) {
  useFrame(() => {
    const held = applied.current
    if (!held?.live) return
    const version = held.live.version()
    if (version === held.liveVersion) return
    held.liveVersion = version
    const positions = held.live.positions()
    if (positions) {
      writeLinePositions(held.line, positions, topology, dashed, undefined)
      held.showingLive = true
    } else if (held.showingLive) {
      writeLinePositions(held.line, held.positions, topology, dashed, held.lineDistances)
      held.showingLive = false
    }
  })
  return null
}

/**
 * Writes `positions` (flat xyz; a polyline for `strip`, vertex pairs for `segments`) into a
 * pixel-width line: into its existing instance buffer when the segment count is the same
 * (`in-place`), else into a new one after the old GPU buffers are released (`reallocated`; the
 * geometry and material objects stay). Dashed lines get their distances again: `lineDistances`
 * (segments) or the usual accumulation, in place when the count allows.
 */
export function writeLinePositions(
  line: LineSegments2,
  positions: LinePositions,
  topology: 'segments' | 'strip',
  dashed: boolean,
  lineDistances: readonly number[] | undefined,
): 'in-place' | 'reallocated' {
  const geometry = line.geometry
  const data = (geometry.attributes.instanceStart as InterleavedBufferAttribute | undefined)?.data
  const length = topology === 'strip' ? Math.max(0, 2 * (positions.length - 3)) : positions.length
  let result: 'in-place' | 'reallocated'
  if (data && data.array.length === length) {
    const target = data.array as Float32Array
    // [p0, p1, p2, ...] as segment pairs [p0, p1, p1, p2, ...], as `LineGeometry.setPositions`.
    if (topology === 'strip')
      for (let i = 0; i < positions.length - 3; i += 3)
        for (let k = 0; k < 6; k += 1) target[2 * i + k] = positions[i + k]
    else target.set(positions)
    data.needsUpdate = true
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    result = 'in-place'
  } else {
    // A replaced attribute's GPU buffer is freed only by a dispose; the geometry uploads again.
    if (data) geometry.dispose()
    const array = new Float32Array(length)
    if (topology === 'strip')
      for (let i = 0; i < positions.length - 3; i += 3)
        for (let k = 0; k < 6; k += 1) array[2 * i + k] = positions[i + k]
    else array.set(positions)
    // The segment form directly (a strip is converted above, as `LineGeometry.setPositions` does).
    LineSegmentsGeometry.prototype.setPositions.call(geometry, array)
    result = 'reallocated'
  }
  if (dashed) {
    if (topology === 'segments' && lineDistances) setSegmentLineDistances(geometry, lineDistances)
    else writeLineDistances(line)
  }
  return result
}

/** `computeLineDistances` into the existing distance buffer when its size still fits. */
function writeLineDistances(line: LineSegments2) {
  const geometry = line.geometry
  const starts = geometry.attributes.instanceStart as InterleavedBufferAttribute | undefined
  const ends = geometry.attributes.instanceEnd as InterleavedBufferAttribute | undefined
  const distances = (
    geometry.attributes.instanceDistanceStart as InterleavedBufferAttribute | undefined
  )?.data
  if (!starts || !ends || !distances || distances.array.length !== 2 * starts.count) {
    line.computeLineDistances()
    return
  }
  const target = distances.array as Float32Array
  let total = 0
  for (let i = 0; i < starts.count; i += 1) {
    const dx = ends.getX(i) - starts.getX(i),
      dy = ends.getY(i) - starts.getY(i),
      dz = ends.getZ(i) - starts.getZ(i)
    target[2 * i] = total
    total += Math.hypot(dx, dy, dz)
    target[2 * i + 1] = total
  }
  distances.needsUpdate = true
}

/** Rewrites a segment line's instance buffer in place for the current zoom (see `zoomPositions`). */
function ZoomPositions({
  line,
  positions,
}: {
  line: LineSegments2
  positions: (zoom: number) => readonly number[]
}) {
  const latest = useRef(positions)
  latest.current = positions
  const camera = useThree((state) => state.camera)
  // A new line holds the positions of the render that built it, made at that render's zoom.
  const applied = useRef<{ line: LineSegments2; zoom: number } | null>(null)
  if (applied.current?.line !== line) applied.current = { line, zoom: cameraZoom(camera) }
  useFrame(({ camera }) => {
    const zoom = cameraZoom(camera),
      current = applied.current!
    if (zoom === current.zoom) return
    current.zoom = zoom
    writeSegmentPositions(line.geometry, latest.current(zoom))
  })
  return null
}

/** Same-length position update of a segment geometry without a new GPU buffer. */
function writeSegmentPositions(
  geometry: LineSegmentsGeometry,
  positions: readonly number[],
): boolean {
  const data = (geometry.attributes.instanceStart as InterleavedBufferAttribute | undefined)?.data
  if (!data || data.array.length !== positions.length) return false
  data.array.set(positions)
  data.needsUpdate = true
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return true
}

/** The settings a hairline's material is made with (`Hairline`), read also for its draw order. */
export function hairlineLook({
  color,
  depth,
  opacity = 1,
  transparent,
}: Pick<OverlayLineProps, 'color' | 'depth' | 'opacity' | 'transparent'>) {
  return {
    color,
    transparent: transparent ?? opacity < 1,
    opacity,
    depthTest: depth !== 'overlay',
    depthWrite: depth === 'occlude',
  }
}

/**
 * The scene's shared material for a hairline, or null for one that keeps its own: a dashed
 * hairline, whose `LineDashedMaterial.scale` (screen dashes write it per object in
 * `onBeforeRender`) is not a uniform three uploads again between draws of the same material.
 * Nothing else writes a hairline's material after creation: its draw order is the line's own
 * priority (`orderOverlayLine`), hairlines have no `unclipped` or depth bias patch, and the drag
 * preview's double-sided and tint swaps work on copies.
 */
export function hairlineMaterialSpec(
  props: Pick<OverlayLineProps, 'color' | 'depth' | 'dash' | 'opacity' | 'transparent'>,
): SharedMaterialSpec | null {
  return props.dash ? null : { kind: 'lineBasic', params: hairlineLook(props) }
}

function Hairline({
  positions,
  topology,
  lineDistances,
  orderingToken,
  color,
  depth,
  dash,
  opacity = 1,
  transparent,
  renderOrder = 0,
  pickable = false,
  frustumCulled = true,
}: OverlayLineProps) {
  const painterOrder = useContext(OverlayPainterOrderContext)
  const look = hairlineLook({ color, depth, opacity, transparent })
  const shared = hairlineMaterialSpec({ color, depth, dash, opacity, transparent })
  // A new priority whenever the JSX below swaps between a dashed (own) and a solid (shared)
  // material, taken during render as the pixel-width line takes its own, so creation order
  // is kept across both kinds of line.
  const dashed = !!dash
  const priority = useRef<{ dashed: boolean; value: number } | null>(null)
  if (priority.current?.dashed !== dashed)
    priority.current = { dashed, value: nextOverlayLinePriority() }
  const linePriority = priority.current.value
  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions as ArrayLike<number>, 3))
    if (topology === 'segments' && lineDistances) setSegmentLineDistances(g, lineDistances)
    return g
  }, [positions, topology, lineDistances])
  useKeptDisposal(geometry)
  return (
    <lineSegments
      ref={releaseOnUnmount}
      geometry={geometry}
      onUpdate={(line) => {
        if (topology !== 'segments' || !lineDistances) line.computeLineDistances()
        // From the settings, not the attached material: a shared one may be swapped in after this.
        orderOverlayLine(line, look, renderOrder, linePriority, painterOrder, orderingToken)
      }}
      {...(dash?.space === 'screen' ? { onBeforeRender: screenDashScale } : {})}
      renderOrder={renderOrder}
      frustumCulled={frustumCulled}
      {...(pickable ? {} : { raycast: noRaycast })}
    >
      {shared ? (
        <SharedMaterial spec={shared} />
      ) : (
        dash && (
          <lineDashedMaterial {...look} dashSize={dash.pattern[0]} gapSize={dash.pattern[1]} />
        )
      )}
    </lineSegments>
  )
}

type NumericArray = readonly number[] | Float32Array | Float64Array

function sameNumberArray(a: NumericArray, b: NumericArray): boolean {
  if (a === b) return true
  const len = a.length
  if (len !== b.length) return false
  for (let i = 0; i < len; i += 1) {
    if (!Object.is(a[i], b[i])) return false
  }
  return true
}

function sameOptionalNumberArray(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return sameNumberArray(a, b)
}

function sameDash(a: OverlayDash | null | undefined, b: OverlayDash | null | undefined): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b) return false
  return a.space === b.space && sameNumberArray(a.pattern, b.pattern)
}

/**
 * `OverlayLine`'s memo comparator: fast shallow numeric-array equality on `positions`,
 * `lineDistances`, and `dash` (`space` + `pattern`), and `Object.is` on every other prop
 * (including `zoomPositions` and `live`).
 */
export function sameOverlayLineProps(
  prev: Readonly<OverlayLineProps>,
  next: Readonly<OverlayLineProps>,
): boolean {
  if (prev === next) return true
  return (
    Object.is(prev.topology, next.topology) &&
    Object.is(prev.color, next.color) &&
    Object.is(prev.width, next.width) &&
    Object.is(prev.depth, next.depth) &&
    Object.is(prev.depthBias, next.depthBias) &&
    Object.is(prev.opacity, next.opacity) &&
    Object.is(prev.transparent, next.transparent) &&
    Object.is(prev.renderOrder, next.renderOrder) &&
    Object.is(prev.pickable, next.pickable) &&
    Object.is(prev.frustumCulled, next.frustumCulled) &&
    Object.is(prev.toneMapped, next.toneMapped) &&
    Object.is(prev.unclipped, next.unclipped) &&
    Object.is(prev.orderingToken, next.orderingToken) &&
    Object.is(prev.zoomPositions, next.zoomPositions) &&
    Object.is(prev.live, next.live) &&
    sameDash(prev.dash, next.dash) &&
    sameOptionalNumberArray(prev.lineDistances, next.lineDistances) &&
    sameNumberArray(prev.positions, next.positions)
  )
}

/** Alias retained for existing callers/tests importing `overlayLinePropsEqual`. */
export const overlayLinePropsEqual = sameOverlayLineProps

/**
 * The one line primitive for overlays, presentation edges and sketch linework. Display only:
 * never picking (except opted-in hairlines) or dimensional geometry. Equal coordinates keep their
 * GPU geometry across renders, and a parent's render that rebuilds equal coordinates, distances or
 * dash objects does not render the line at all (R4-C).
 */
export const OverlayLine = memo(function OverlayLine(props: OverlayLineProps) {
  const positions = useStablePositions(props.positions)
  const distances = useStablePositions(props.lineDistances ?? EMPTY_DISTANCES)
  const lineDistances = props.lineDistances ? distances : undefined
  return props.width === 'hairline' ? (
    <Hairline {...props} positions={positions} lineDistances={lineDistances} />
  ) : (
    <PixelLine {...props} width={props.width} positions={positions} lineDistances={lineDistances} />
  )
}, sameOverlayLineProps)

const EMPTY_DISTANCES: readonly number[] = []

/** A hairline's ref: the object it held leaves its token's lines when it unmounts. */
function releaseOnUnmount(object: Object3D | null): (() => void) | undefined {
  return object ? () => releaseOverlayLineOrder(object) : undefined
}
