/**
 * Explain pictures by key: hand-drawn SVGs in theme colours, drawn in the gallery's frame
 * (`GalleryPictureFrame`, `GALLERY_PICTURE_SIZE`). One file per package; a key not found here falls
 * back to the gallery's pictures.
 *
 * CONTRACT: `explainPicture`, `ExplainPictureDraw` and the per-package maps. `EC-2` owns
 * `selection.tsx`, `EC-4` owns `ribbon.tsx`. An animated drawing loops with CSS keyframes only
 * while `animate` is true, and draws its "on" state still otherwise (reduced motion, EC9).
 */
import type { ReactNode } from 'react'
import { galleryPicture } from '../../gallery-pictures'
import { RIBBON_EXPLAIN_PICTURES } from './ribbon'
import { SELECTION_EXPLAIN_PICTURES } from './selection'

export type ExplainPictureDraw = (props: { animate: boolean }) => ReactNode

const PICTURES: Readonly<Record<string, ExplainPictureDraw>> = {
  ...SELECTION_EXPLAIN_PICTURES,
  ...RIBBON_EXPLAIN_PICTURES,
}

/** The drawing for `key`, or the gallery's picture of that key, or null. */
export function explainPicture(key: string, options: { animate: boolean }): ReactNode {
  const draw = PICTURES[key]
  if (draw) return draw(options)
  return galleryPicture(key) ?? null
}
