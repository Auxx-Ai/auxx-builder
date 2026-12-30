/**
 * Takeoff kind pictures, in the primary color: Linear a polyline with ticks, Area a hatched
 * polygon, Perimeter an emphasised polygon outline, Count a few markers.
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame, usePatternId } from './frame'

/**
 * The takeoff kinds drawn (`PdfTakeoffKind` of `src/pdf/model/takeoff.ts`, spelled out: `src/ui`
 * is shared with the design app, which never imports `src/pdf`).
 */
type TakeoffKind = 'measure-polylength' | 'measure-area' | 'measure-perimeter' | 'measure-count'

type Point = readonly [number, number]

const POLYLINE: readonly Point[] = [
  [14, 60],
  [40, 24],
  [72, 50],
  [106, 18],
]
const POLYGON: readonly Point[] = [
  [20, 22],
  [76, 12],
  [104, 38],
  [88, 68],
  [28, 62],
]
const MARKERS: readonly Point[] = [
  [26, 24],
  [62, 18],
  [96, 30],
  [40, 58],
  [82, 62],
]

const points = (pts: readonly Point[]) => pts.map(([x, y]) => `${x},${y}`).join(' ')

/** A tick across the line at each vertex, square to the mean direction of its segments. */
function ticks(pts: readonly Point[], half = 4): string {
  return pts
    .map(([x, y], i) => {
      const [px, py] = pts[Math.max(0, i - 1)]!
      const [nx, ny] = pts[Math.min(pts.length - 1, i + 1)]!
      const dx = nx - px
      const dy = ny - py
      const length = Math.hypot(dx, dy) || 1
      const ux = (-dy / length) * half
      const uy = (dx / length) * half
      return `M${x - ux} ${y - uy} L${x + ux} ${y + uy}`
    })
    .join(' ')
}

function Linear() {
  return (
    <GalleryPictureFrame>
      <polyline points={points(POLYLINE)} className="gp-takeoff-line" />
      <path d={ticks(POLYLINE)} className="gp-takeoff-tick" />
    </GalleryPictureFrame>
  )
}

function Area() {
  const hatch = usePatternId('area')
  return (
    <GalleryPictureFrame>
      <defs>
        <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M0 6 L6 0" className="gp-takeoff-area-hatch" />
        </pattern>
      </defs>
      <polygon points={points(POLYGON)} className="gp-takeoff-area" />
      <polygon points={points(POLYGON)} fill={`url(#${hatch})`} />
    </GalleryPictureFrame>
  )
}

function Perimeter() {
  return (
    <GalleryPictureFrame>
      <polygon points={points(POLYGON)} className="gp-takeoff-perimeter" />
      {POLYGON.map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r={2.5} className="gp-takeoff-vertex" />
      ))}
    </GalleryPictureFrame>
  )
}

function Count() {
  return (
    <GalleryPictureFrame>
      {MARKERS.map(([x, y]) => (
        <g key={`${x},${y}`}>
          <circle cx={x} cy={y} r={7} className="gp-takeoff-marker" />
          <circle cx={x} cy={y} r={2.25} className="gp-takeoff-marker-dot" />
        </g>
      ))}
    </GalleryPictureFrame>
  )
}

/** Takeoff kind pictures by key (`takeoff-kind/<TakeoffKind>`). */
export const TAKEOFF_KIND_PICTURES: Readonly<
  Record<`takeoff-kind/${TakeoffKind}`, () => ReactNode>
> = {
  'takeoff-kind/measure-polylength': () => <Linear />,
  'takeoff-kind/measure-area': () => <Area />,
  'takeoff-kind/measure-perimeter': () => <Perimeter />,
  'takeoff-kind/measure-count': () => <Count />,
}
