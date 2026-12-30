import { noRaycast } from './no-raycast'
import { useLayoutEffect, useRef } from 'react'
import { SCENE_FIXED_COLORS } from '../scene-theme'
import { useFrame, useThree } from '@react-three/fiber'
import type { Group } from 'three'
import { ROUND_MARK_STYLE } from '../../config/editor-policy'
import { cameraZoom } from './zoom-scaled'

const DYNAMIC_MATRIX = { dynamicMatrix: true }

const { outerRadiusPx: OUTER_RADIUS_PX, innerRadiusPx: INNER_RADIUS_PX } = ROUND_MARK_STYLE
/** Segments of the disc and the ring. */
export const ROUND_MARK_SEGMENTS = 24

/**
 * A camera-facing round mark of a fixed size on screen: a white disc with a ring in `color`. Marks
 * show a point (a snap candidate, a kept or removed point of Simplify, a loose end, a modify
 * point); they are not edit handles, which are `MeshHandle`. This was the look of every Three.js
 * handle before the Solid accent handles.
 */
export function RoundMark({
  color = SCENE_FIXED_COLORS.handle,
  renderOrder = 24,
}: {
  color?: string
  /** The disc's transparent-pass order, the ring's one above; PDF's page marks sit far above 24. */
  renderOrder?: number | undefined
}) {
  const group = useRef<Group>(null)
  const camera = useThree((state) => state.camera)
  useLayoutEffect(() => {
    if (!group.current) return
    group.current.quaternion.copy(camera.quaternion)
    group.current.scale.setScalar(1 / cameraZoom(camera))
  }, [camera])
  useFrame(({ camera }) => {
    if (!group.current) return
    group.current.quaternion.copy(camera.quaternion)
    group.current.scale.setScalar(1 / cameraZoom(camera))
  })
  return (
    <group ref={group} userData={DYNAMIC_MATRIX}>
      <mesh raycast={noRaycast} renderOrder={renderOrder}>
        <circleGeometry args={[OUTER_RADIUS_PX, ROUND_MARK_SEGMENTS]} />
        <meshBasicMaterial
          color={SCENE_FIXED_COLORS.handleFill}
          transparent
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <mesh raycast={noRaycast} renderOrder={renderOrder + 1}>
        <ringGeometry args={[INNER_RADIUS_PX, OUTER_RADIUS_PX, ROUND_MARK_SEGMENTS]} />
        <meshBasicMaterial color={color} transparent depthTest={false} depthWrite={false} />
      </mesh>
    </group>
  )
}
