/**
 * Gallery pictures of a gridline type's centre segment (the Edit type page's Centre segment): a
 * gridline across the tile with its head at the right end, the part of the line the choice draws in
 * the accent. Keys `gridline-centre/<GridlineCentre>`. Hand-drawn SVGs in `GalleryPictureFrame`,
 * theme colors, no text. Schematic, not to scale.
 *
 * - `continuous`: the whole line, dash-dot.
 * - `ends-only`: a stub at each end, nothing between (a faint guide shows where the line would be).
 * - `custom`: the ends in the type's pen, the centre in a thinner, different pen.
 */
import type { ReactNode } from 'react'
import type { GridlineCentre } from '../../model/picture-options'
import { GalleryPictureFrame } from './frame'
import './gridline-centre.css'

const Y = 40
const LEFT = 10
/** Where the line meets the head. */
const RIGHT = 92
const STUB = 20
const HEAD = { cx: 102, r: 10 }

function GridlineCentrePicture({ centre }: { centre: GridlineCentre }) {
  const stubs = (
    <>
      <line x1={LEFT} x2={LEFT + STUB} y1={Y} y2={Y} className="t2e-mark-line" />
      <line x1={RIGHT - STUB} x2={RIGHT} y1={Y} y2={Y} className="t2e-mark-line" />
    </>
  )
  return (
    <GalleryPictureFrame>
      {centre === 'continuous' && (
        <line
          x1={LEFT}
          x2={RIGHT}
          y1={Y}
          y2={Y}
          className="t2e-mark-line"
          strokeDasharray="16 5 0.1 5"
        />
      )}
      {centre === 'ends-only' && (
        <>
          <line
            x1={LEFT + STUB}
            x2={RIGHT - STUB}
            y1={Y}
            y2={Y}
            className="gc-gap"
            strokeDasharray="2 4"
          />
          {stubs}
        </>
      )}
      {centre === 'custom' && (
        <>
          <line
            x1={LEFT + STUB}
            x2={RIGHT - STUB}
            y1={Y}
            y2={Y}
            className="gc-centre"
            strokeDasharray="8 4"
          />
          {stubs}
        </>
      )}
      <circle cx={HEAD.cx} cy={Y} r={HEAD.r} className="gc-bubble" />
    </GalleryPictureFrame>
  )
}

/** This file's pictures by key. */
export const GRIDLINE_CENTRE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'gridline-centre/continuous': () => <GridlineCentrePicture centre="continuous" />,
  'gridline-centre/ends-only': () => <GridlineCentrePicture centre="ends-only" />,
  'gridline-centre/custom': () => <GridlineCentrePicture centre="custom" />,
}
