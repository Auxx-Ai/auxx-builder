import { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import type { Group } from 'three'
import { noRaycast } from './no-raycast'
import { SCENE_FIXED_COLORS } from '../scene-theme'
import { cameraZoom } from './zoom-scaled'

const DYNAMIC_MATRIX = { dynamicMatrix: true }

/** The grip's shape in CSS pixels: the white square, the outline ring, turned 45°; draw orders. */
export const MIDPOINT_GRIP_SHAPE = Object.freeze({
  squarePx: 5,
  ring: [2.4, 3.4, 4] as const,
  turn: Math.PI / 4,
  fillOrder: 36,
  ringOrder: 37,
})

/**
 * A sketch session's midpoint grip: a camera-facing white diamond with an outline in `color`, at a
 * screen-constant size. Shared by the builder's sketch overlay and the PDF sketch session
 * (`SnapGuideLayerBase`'s `midpoint` markers).
 */
export function MidpointGrip({ color }: { color: string }) {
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
      <mesh
        raycast={noRaycast}
        renderOrder={MIDPOINT_GRIP_SHAPE.fillOrder}
        rotation={[0, 0, MIDPOINT_GRIP_SHAPE.turn]}
      >
        <planeGeometry args={[MIDPOINT_GRIP_SHAPE.squarePx, MIDPOINT_GRIP_SHAPE.squarePx]} />
        <meshBasicMaterial
          color={SCENE_FIXED_COLORS.handleFill}
          transparent
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <mesh
        raycast={noRaycast}
        renderOrder={MIDPOINT_GRIP_SHAPE.ringOrder}
        rotation={[0, 0, MIDPOINT_GRIP_SHAPE.turn]}
      >
        <ringGeometry args={[...MIDPOINT_GRIP_SHAPE.ring]} />
        <meshBasicMaterial color={color} transparent depthTest={false} depthWrite={false} />
      </mesh>
    </group>
  )
}
