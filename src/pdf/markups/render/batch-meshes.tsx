/**
 * The three.js objects of the markup batches (`batch-model.ts`): one draw call per batch.
 *
 * - Lines: three's screen-space `LineSegments2`, its shader taking a width (page mm, drawn at the
 *   camera's zoom, never below `minPx`, plus `extraPx`) and an opacity per segment and a color per
 *   segment, so pens of every width, color and dash share one geometry. Zooming rebuilds nothing:
 *   the zoom is a uniform read before every draw.
 * - Fills: one indexed mesh with a color and alpha per vertex.
 * - Text: the shared per-face text batches (`src/scene/text-batches/face-text-batch.tsx`), troika's
 *   `BatchedText` per family face with one SDF block per laid-out line or rich text glyph run, in
 *   page mm (the page view's scene units).
 * - Overflow markers (`OverflowMarkers`): a `+` in a square at a fixed screen size.
 *
 * Every object draws in the transparent pass in its `renderOrder`, ignores depth and never takes
 * part in raycasts (picking is `markupHitsAt`). `multiply` and `screen` blend as a highlighter.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DstColorFactor,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  type Object3D,
  OneFactor,
  OneMinusDstColorFactor,
  OneMinusSrcAlphaFactor,
} from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { ANNOTATION_SIZING } from '../../../config/editor-policy'
import { cameraZoom } from '../../../scene/primitives/zoom-scaled'
import { FaceTextBatch } from '../../../scene/text-batches/face-text-batch'
import type {
  BatchBlend,
  BatchOverflowMarker,
  FillBatch,
  LineBatch,
  PageBatch,
  TextBatch,
} from './batch-model'

const noRaycast = () => {}

/**
 * Highlighter blending (the shader premultiplies). `multiply`: destination × lerp(1, color, alpha).
 * `screen`, on a Dark page: destination + color × alpha × (1 - destination), which never darkens.
 */
function setBlending(material: LineMaterial | MeshBasicMaterial, blend: BatchBlend) {
  if (blend === 'normal') {
    material.blending = NormalBlending
    return
  }
  material.premultipliedAlpha = true
  material.blending = CustomBlending
  material.blendSrc = blend === 'multiply' ? DstColorFactor : OneMinusDstColorFactor
  material.blendDst = blend === 'multiply' ? OneMinusSrcAlphaFactor : OneFactor
}

function patch(source: string, find: string, replace: string): string {
  if (!source.includes(find)) throw new Error(`Markup line shader: "${find}" not found`)
  return source.replace(find, replace)
}

/**
 * `LineMaterial` with a width and opacity per segment (`instanceWidth`: page mm, opacity) and the
 * camera's zoom as a uniform (CSS px per page mm). Vertex colors on. A fill pattern's segments
 * carry their spacing (`instancePatternSpacing`, page mm; 0 for other lines): closer than
 * `minPatternPx` on screen they fade as `fillPatternLineAlpha` does, so the hatch reads as a tint.
 */
class MarkupBatchLineMaterial extends LineMaterial {
  constructor(blend: BatchBlend, minPx: number, extraPx: number) {
    super({
      color: 0xffffff,
      linewidth: 1,
      worldUnits: false,
      vertexColors: true,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    this.uniforms.markupZoom = { value: 1 }
    this.uniforms.markupMinPx = { value: minPx }
    this.uniforms.markupExtraPx = { value: extraPx }
    this.uniforms.markupPatternMinPx = { value: ANNOTATION_SIZING.minPatternPx }
    this.uniforms.markupPatternTint = { value: ANNOTATION_SIZING.patternTintOpacity }
    let vertex = patch(
      this.vertexShader,
      'attribute vec3 instanceColorEnd;',
      `attribute vec3 instanceColorEnd;
		attribute vec2 instanceWidth;
		attribute float instancePatternSpacing;
		uniform float markupPatternMinPx;
		uniform float markupPatternTint;
		uniform float markupZoom;
		uniform float markupMinPx;
		uniform float markupExtraPx;
		varying float vMarkupAlpha;`,
    )
    vertex = patch(
      vertex,
      'void main() {',
      `void main() {
			vMarkupAlpha = instanceWidth.y;
			float markupSpacingPx = instancePatternSpacing * markupZoom;
			if ( instancePatternSpacing > 0.0 && markupSpacingPx < markupPatternMinPx ) {
				float markupDrawnPx = max( markupMinPx, instanceWidth.x * markupZoom ) + markupExtraPx;
				float markupCoverage = max( min( 1.0, markupDrawnPx / markupSpacingPx ), 0.000001 );
				vMarkupAlpha *= min( 1.0, markupPatternTint / markupCoverage );
			}`,
    )
    vertex = patch(
      vertex,
      'offset *= linewidth;',
      'offset *= max( markupMinPx, instanceWidth.x * markupZoom ) + markupExtraPx;',
    )
    this.vertexShader = vertex
    let fragment = patch(
      this.fragmentShader,
      'uniform float linewidth;',
      'uniform float linewidth;\n\t\tvarying float vMarkupAlpha;',
    )
    fragment = patch(fragment, 'float alpha = opacity;', 'float alpha = opacity * vMarkupAlpha;')
    this.fragmentShader = fragment
    setBlending(this, blend)
  }
}

function LineBatchMesh({ batch, renderOrder }: { batch: LineBatch; renderOrder: number }) {
  const line = useMemo(() => {
    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(batch.positions)
    geometry.setColors(batch.colors)
    const widths = new InstancedInterleavedBuffer(batch.widths, 2, 1)
    geometry.setAttribute('instanceWidth', new InterleavedBufferAttribute(widths, 2, 0))
    const spacings = new InstancedInterleavedBuffer(batch.spacings, 1, 1)
    geometry.setAttribute('instancePatternSpacing', new InterleavedBufferAttribute(spacings, 1, 0))
    const material = new MarkupBatchLineMaterial(batch.blend, batch.minPx, batch.extraPx ?? 0)
    const object = new LineSegments2(geometry, material)
    // Zoom is CSS px per stack mm (the page view's camera); page mm are stack mm.
    const target = object as Object3D
    const base = target.onBeforeRender
    target.onBeforeRender = (...args) => {
      base.apply(object, args)
      material.uniforms.markupZoom.value = cameraZoom(args[2])
    }
    object.raycast = noRaycast
    object.frustumCulled = false
    object.name = `pdf-markup-batch:${batch.key}`
    return object
  }, [batch])
  line.renderOrder = renderOrder
  useEffect(
    () => () => {
      line.geometry.dispose()
      line.material.dispose()
    },
    [line],
  )
  if (!batch.widths.length) return null
  return <primitive object={line} dispose={null} />
}

function FillBatchMesh({ batch, renderOrder }: { batch: FillBatch; renderOrder: number }) {
  const mesh = useMemo(() => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(batch.positions, 3))
    geometry.setAttribute('color', new BufferAttribute(batch.colors, 4))
    geometry.setIndex(new BufferAttribute(batch.index, 1))
    const material = new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    setBlending(material, batch.blend)
    const object = new Mesh(geometry, material)
    object.raycast = noRaycast
    object.frustumCulled = false
    object.name = `pdf-markup-batch:${batch.key}`
    return object
  }, [batch])
  mesh.renderOrder = renderOrder
  useEffect(
    () => () => {
      mesh.geometry.dispose()
      mesh.material.dispose()
    },
    [mesh],
  )
  if (!batch.index.length) return null
  return <primitive object={mesh} dispose={null} />
}

function TextBatchMesh({
  batch,
  renderOrder,
  hiddenItemId,
}: {
  batch: TextBatch
  renderOrder: number
  hiddenItemId: string | null
}) {
  return (
    <FaceTextBatch
      faceKey={batch.faceKey}
      lines={batch.lines}
      renderOrder={renderOrder}
      hiddenItemId={hiddenItemId}
    />
  )
}

/** One batch as its three.js object, at `renderOrder`. */
export function PageBatchMesh({
  batch,
  renderOrder,
  hiddenItemId = null,
}: {
  batch: PageBatch
  renderOrder: number
  /** Text of this item is not drawn (the inline editor shows it). */
  hiddenItemId?: string | null
}) {
  switch (batch.kind) {
    case 'line':
      return <LineBatchMesh batch={batch} renderOrder={renderOrder} />
    case 'fill':
      return <FillBatchMesh batch={batch} renderOrder={renderOrder} />
    case 'text':
      return <TextBatchMesh batch={batch} renderOrder={renderOrder} hiddenItemId={hiddenItemId} />
  }
}

/** Look of a Fixed box's overflow marker, CSS px (fixed on screen, like the grips). */
export const OVERFLOW_MARKER = Object.freeze({
  /** Side of the square. */
  sizePx: 9,
  /** Gap between the square and the box's lower-right corner. */
  insetPx: 2,
  penPx: 1.25,
  /** Length of the `+` arms as a fraction of the side. */
  armFraction: 0.3,
})

/** The marker's segments in px around the box's lower-right corner (inside the box: x < 0, y > 0). */
function overflowMarkerPositions(): number[] {
  const { sizePx: s, insetPx: g, armFraction } = OVERFLOW_MARKER
  const x0 = -g - s
  const x1 = -g
  const y0 = g
  const y1 = g + s
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const arm = s * armFraction
  // prettier-ignore
  return [
    x0,
    y0,
    0,
    x1,
    y0,
    0,
    x1,
    y0,
    0,
    x1,
    y1,
    0,
    x1,
    y1,
    0,
    x0,
    y1,
    0,
    x0,
    y1,
    0,
    x0,
    y0,
    0,
    cx - arm,
    cy,
    0,
    cx + arm,
    cy,
    0,
    cx,
    cy - arm,
    0,
    cx,
    cy + arm,
    0,
  ]
}

/**
 * Overflow markers of Fixed boxes with text past their bottom: a `+` in a small square inside the
 * box's lower-right corner, turned with the box, its size fixed on screen (scaled by the camera's
 * zoom every frame, nothing rebuilt).
 */
export function OverflowMarkers({
  markers,
  renderOrder,
}: {
  markers: readonly (BatchOverflowMarker & { itemId: string })[]
  renderOrder: number
}) {
  const geometry = useMemo(
    () => new LineSegmentsGeometry().setPositions(overflowMarkerPositions()),
    [],
  )
  const objects = useMemo(
    () =>
      markers.map((marker) => {
        const material = new LineMaterial({
          color: marker.color,
          linewidth: OVERFLOW_MARKER.penPx,
          worldUnits: false,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        })
        const object = new LineSegments2(geometry, material)
        object.position.set(marker.at.x, marker.at.y, 0)
        object.rotation.set(0, 0, marker.rotationRad)
        object.raycast = noRaycast
        object.frustumCulled = false
        object.name = `pdf-markup-overflow:${marker.itemId}`
        return object
      }),
    [markers, geometry],
  )
  for (const object of objects) object.renderOrder = renderOrder
  useFrame(({ camera }) => {
    const scale = 1 / cameraZoom(camera)
    for (const object of objects) object.scale.setScalar(scale)
  })
  useEffect(
    () => () => {
      for (const object of objects) object.material.dispose()
    },
    [objects],
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <>
      {objects.map((object) => (
        <primitive key={object.name} object={object} dispose={null} />
      ))}
    </>
  )
}
