import { SNAP_GLYPH_STYLE } from '../../config/editor-policy'
import { noRaycast } from './no-raycast'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, type Group } from 'three'
import type { SnapGlyph } from '../../editor/snap'
import { sceneTelemetryEnabled, writeSceneTelemetryText } from '../scene-telemetry-core'
import { SCENE_FIXED_COLORS } from '../scene-theme'
import { acquiredMarkPaths, snapGlyphPaths } from '../snap-guide-model'

/** Stroke widths in CSS pixels: the coloured outline and its light backing; the centre dot radius. */
const STROKE_PX = SNAP_GLYPH_STYLE.strokeWidthPx
const BACKING_PX = SNAP_GLYPH_STYLE.backingWidthPx
const DOT_PX = SNAP_GLYPH_STYLE.dotRadiusPx

/** Square-capped quads along each polyline segment, as a flat triangle list in pixels. */
function strokeTriangles(paths: readonly (readonly [number, number])[][], width: number) {
  const h = width / 2
  const out: number[] = []
  for (const path of paths)
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1],
        [bx, by] = path[i]
      const length = Math.hypot(bx - ax, by - ay)
      if (length === 0) continue
      const dx = ((bx - ax) / length) * h,
        dy = ((by - ay) / length) * h
      // Extended by half the width at both ends so corners join without notches.
      const p0 = [ax - dx - dy, ay - dy + dx],
        p1 = [ax - dx + dy, ay - dy - dx],
        p2 = [bx + dx + dy, by + dy - dx],
        p3 = [bx + dx - dy, by + dy + dx]
      out.push(...p0, 0, ...p1, 0, ...p2, 0, ...p0, 0, ...p2, 0, ...p3, 0)
    }
  return new Float32Array(out)
}

const geometries = new Map<string, BufferGeometry>()
/** The shared stroke of `glyph` at `width` CSS pixels (y up, around the point); never disposed. */
export function snapGlyphGeometry(glyph: SnapGlyph, width: number): BufferGeometry {
  const key = `${glyph}:${width}`
  let geometry = geometries.get(key)
  if (!geometry) {
    geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(strokeTriangles(snapGlyphPaths(glyph), width), 3),
    )
    geometries.set(key, geometry)
  }
  return geometry
}

/**
 * Camera-facing snap glyph around a snapped point (square, triangle, cross, circle, hourglass or
 * right angle) with a small centre dot, sized in CSS pixels at any zoom. It follows the camera every
 * frame without a React render, never takes part in picking and ignores depth. Place it in a group
 * at the point; it replaces the point's dot or edit handle.
 * Telemetry: `data-snap-glyph` on the canvas names the shown glyph (absent when none).
 */
export function SnapGlyphMark({
  glyph,
  color,
  renderOrder = 28,
}: {
  glyph: SnapGlyph
  color: string
  /** Order of the backing; the outline and centre dot draw above it. */
  renderOrder?: number
}) {
  const group = useRef<Group>(null)
  const canvas = useThree((state) => state.gl.domElement)
  const camera = useThree((state) => state.camera)
  // Face the camera at its screen size before the first frame, so a new glyph never shows at model
  // scale for a frame (`frameloop="demand"` may not run one right away).
  useLayoutEffect(() => {
    group.current?.quaternion.copy(camera.quaternion)
    group.current?.scale.setScalar(1 / camera.zoom)
  }, [camera])
  useEffect(() => {
    writeSceneTelemetryText(canvas, 'snapGlyph', () => glyph)
    return () => {
      if (sceneTelemetryEnabled() && canvas.dataset.snapGlyph === glyph)
        delete canvas.dataset.snapGlyph
    }
  }, [canvas, glyph])
  useFrame(({ camera }) => {
    if (!group.current) return
    group.current.quaternion.copy(camera.quaternion)
    group.current.scale.setScalar(1 / camera.zoom)
  })
  const flat = {
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  } as const
  return (
    <group ref={group} userData={{ snapGlyph: glyph, dynamicMatrix: true }}>
      <mesh
        raycast={noRaycast}
        renderOrder={renderOrder}
        geometry={snapGlyphGeometry(glyph, BACKING_PX)}
        frustumCulled={false}
      >
        <meshBasicMaterial
          color={SCENE_FIXED_COLORS.handleFill}
          opacity={SNAP_GLYPH_STYLE.backingOpacity}
          {...flat}
        />
      </mesh>
      <mesh
        raycast={noRaycast}
        renderOrder={renderOrder + 1}
        geometry={snapGlyphGeometry(glyph, STROKE_PX)}
        frustumCulled={false}
      >
        <meshBasicMaterial color={color} {...flat} />
      </mesh>
      <mesh raycast={noRaycast} renderOrder={renderOrder + 1}>
        <circleGeometry args={[DOT_PX, 12]} />
        <meshBasicMaterial color={color} {...flat} />
      </mesh>
    </group>
  )
}

const acquiredGeometries = new Map<number, BufferGeometry>()
/** The shared stroke of the acquired point's `+` at `width` CSS pixels; never disposed. */
export function acquiredMarkGeometry(width: number): BufferGeometry {
  let geometry = acquiredGeometries.get(width)
  if (!geometry) {
    geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(strokeTriangles(acquiredMarkPaths(), width), 3),
    )
    acquiredGeometries.set(width, geometry)
  }
  return geometry
}

/**
 * The camera-facing `+` of an acquired tracking point (snap tracking), `SNAP_TRACKING.markerPx`
 * wide in CSS pixels at any zoom, over a light backing like the snap glyphs. Place it in a group at
 * the point; it never takes part in picking and ignores depth.
 */
export function AcquiredMark({ color, renderOrder = 28 }: { color: string; renderOrder?: number }) {
  const group = useRef<Group>(null)
  const camera = useThree((state) => state.camera)
  useLayoutEffect(() => {
    group.current?.quaternion.copy(camera.quaternion)
    group.current?.scale.setScalar(1 / camera.zoom)
  }, [camera])
  useFrame(({ camera }) => {
    if (!group.current) return
    group.current.quaternion.copy(camera.quaternion)
    group.current.scale.setScalar(1 / camera.zoom)
  })
  const flat = {
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  } as const
  return (
    <group ref={group} userData={{ acquiredMark: true, dynamicMatrix: true }}>
      <mesh
        raycast={noRaycast}
        renderOrder={renderOrder}
        geometry={acquiredMarkGeometry(BACKING_PX)}
        frustumCulled={false}
      >
        <meshBasicMaterial
          color={SCENE_FIXED_COLORS.handleFill}
          opacity={SNAP_GLYPH_STYLE.backingOpacity}
          {...flat}
        />
      </mesh>
      <mesh
        raycast={noRaycast}
        renderOrder={renderOrder + 1}
        geometry={acquiredMarkGeometry(STROKE_PX)}
        frustumCulled={false}
      >
        <meshBasicMaterial color={color} {...flat} />
      </mesh>
    </group>
  )
}
