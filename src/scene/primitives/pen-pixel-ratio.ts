import { useThree } from '@react-three/fiber'

/**
 * Device pixels per CSS pixel of the drawing at rest, for pen widths (`penScreenPx`). Not
 * `gl.getPixelRatio()`: a slow navigation lowers the renderer's own ratio for its frames
 * (`prepared-scene-renderer.tsx`), and a component that renders then would keep pens of twice their
 * width, since nothing renders it again when the ratio comes back.
 */
export const usePenPixelRatio = (): number => useThree((state) => state.viewport.dpr)
