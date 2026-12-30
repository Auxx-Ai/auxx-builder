import { type ReactNode, useRef } from 'react'
import { type ThreeElements, useFrame, useThree } from '@react-three/fiber'
import type { Group, OrthographicCamera } from 'three'
import { dragZoomScaledTag } from '../drag-node-tags'

/** Local axes whose size is in CSS pixels (scaled by 1 / zoom); the others stay model units. */
export type ZoomAxes = 'xyz' | 'xy' | 'y'

/** Group scale that turns pixel-sized children into view-plane millimetres at `zoom`. */
export function zoomScale(axes: ZoomAxes, zoom: number): [number, number, number] {
  const s = 1 / zoom
  return axes === 'xyz' ? [s, s, s] : axes === 'xy' ? [s, s, 1] : [1, s, 1]
}

/** Group offset of `px` CSS pixels along its parent's axes at `zoom`. */
export function zoomOffset(
  px: readonly [number, number, number],
  zoom: number,
): [number, number, number] {
  return [px[0] / zoom, px[1] / zoom, px[2] / zoom]
}

/**
 * The zoom of an orthographic camera (CSS pixels per view-plane unit); 1 for a camera without one.
 */
export const cameraZoom = (camera: unknown): number => (camera as OrthographicCamera).zoom ?? 1

/**
 * Children sized in CSS pixels along `axes` at any zoom. The scale follows the camera every frame,
 * so a zoom step rebuilds no geometry and needs no React render.
 */
export function ZoomScaled({
  axes = 'xyz',
  children,
  ...props
}: { axes?: ZoomAxes; children: ReactNode } & Omit<ThreeElements['group'], 'scale' | 'ref'>) {
  const group = useRef<Group>(null)
  const camera = useThree((state) => state.camera)
  useFrame(({ camera }) => {
    if (group.current) group.current.scale.set(...zoomScale(axes, cameraZoom(camera)))
  })
  return (
    <group
      ref={group}
      scale={zoomScale(axes, cameraZoom(camera))}
      {...props}
      // Instant drags: keeps its screen size under Scale.
      userData={{ ...props.userData, ...dragZoomScaledTag }}
    >
      {children}
    </group>
  )
}

/** Children offset by `px` CSS pixels along the parent's axes at any zoom (see `ZoomScaled`). */
export function ZoomOffset({
  px,
  children,
}: {
  px: readonly [number, number, number]
  children: ReactNode
}) {
  const group = useRef<Group>(null)
  const camera = useThree((state) => state.camera)
  useFrame(({ camera }) => {
    if (group.current) group.current.position.set(...zoomOffset(px, cameraZoom(camera)))
  })
  return (
    <group ref={group} position={zoomOffset(px, cameraZoom(camera))}>
      {children}
    </group>
  )
}
