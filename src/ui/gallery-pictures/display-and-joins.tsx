/**
 * Gallery pictures of the view Display rows and Edit type's Geometry joins:
 *
 * - `ambient-shadows/<AmbientShadows>`: a shaded box on the ground, the soft contact shadow round
 *   its foot darker with each level; Off has none.
 * - `sun/<SunMode>`: Relative to view, the sun tied to the viewer's eye (no cast shadow); Fixed, the
 *   sun set against north with the box's cast shadow.
 * - `join-behavior/<JoinBehavior>`: two walls in plan meeting at a corner. Automatic, one cleaned-up
 *   outline; Manual, the same with the pointer that joins them; Never, two overlapping outlines and
 *   a no-entry mark.
 */
import type { ReactNode } from 'react'
import type { JoinBehavior } from '../../model/picture-options'
import type { AmbientShadows, SunMode } from '../../model/view-display'
import { Band, GalleryPictureFrame, usePatternId } from './frame'

/** The box, lit from the upper left (the Shaded style's tones), on a ground rhombus. */
const BOX = {
  top: 'M36 30 L60 20 L84 30 L60 40 Z',
  left: 'M36 30 L60 40 L60 62 L36 52 Z',
  right: 'M84 30 L60 40 L60 62 L84 52 Z',
} as const
const LIT = { top: '#e9dbb9', left: '#cdb588', right: '#a88d5e' } as const
const GROUND = 'M10 52 L60 74 L110 52 L60 30 Z'

function Box() {
  return (
    <g>
      <path d={BOX.top} fill={LIT.top} className="gp-edge" />
      <path d={BOX.left} fill={LIT.left} className="gp-edge" />
      <path d={BOX.right} fill={LIT.right} className="gp-edge" />
    </g>
  )
}

/** The ambient occlusion's blur and opacity by level. */
const OCCLUSION: Readonly<
  Record<Exclude<AmbientShadows, 'off'>, { blur: number; opacity: number }>
> = {
  low: { blur: 2, opacity: 0.3 },
  medium: { blur: 2.75, opacity: 0.55 },
  high: { blur: 3.5, opacity: 0.85 },
}

function Ambient({ level }: { level: AmbientShadows }) {
  const blur = usePatternId('occlusion')
  const occlusion = level === 'off' ? null : OCCLUSION[level]
  return (
    <GalleryPictureFrame>
      {occlusion && (
        <defs>
          <filter id={blur} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={occlusion.blur} />
          </filter>
        </defs>
      )}
      <path d={GROUND} className="gp-host gp-thin" />
      {occlusion && (
        <path
          d="M30 52 L60 66 L90 52 L60 39 Z"
          className="gp-occlusion"
          opacity={occlusion.opacity}
          filter={`url(#${blur})`}
        />
      )}
      <Box />
    </GalleryPictureFrame>
  )
}

/** A sun: a disc with eight rays. */
function Sun({ x, y }: { x: number; y: number }) {
  const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
  return (
    <g>
      {rays.map((angle) => (
        <line
          key={angle}
          x1={x + Math.cos(angle) * 7.5}
          y1={y + Math.sin(angle) * 7.5}
          x2={x + Math.cos(angle) * 10.5}
          y2={y + Math.sin(angle) * 10.5}
          className="gp-sun-ray"
        />
      ))}
      <circle cx={x} cy={y} r={5.5} className="gp-sun" />
    </g>
  )
}

function SunRelativeToView() {
  return (
    <GalleryPictureFrame>
      <path d={GROUND} className="gp-host gp-thin" />
      <Box />
      {/* The viewer's eye, the sun tied to it */}
      <path d="M10 70 L22 16" className="gp-sun-link" />
      <path d="M3 70 Q10 63 17 70 Q10 77 3 70 Z" className="gp-eye" />
      <circle cx={10} cy={70} r={2.25} className="gp-eye-pupil" />
      <Sun x={22} y={14} />
    </GalleryPictureFrame>
  )
}

function SunFixed() {
  return (
    <GalleryPictureFrame>
      <path d={GROUND} className="gp-host gp-thin" />
      {/* The cast shadow away from the sun (upper right), toward the lower left */}
      <path d="M36 52 L60 62 L84 52 L64 72 L40 76 L16 66 Z" className="gp-shadow" />
      <Box />
      <Sun x={102} y={14} />
      {/* North */}
      <path d="M104 78 L108 64 L112 78 L108 75 Z" className="gp-north" />
    </GalleryPictureFrame>
  )
}

/** The sun on its way over the box. */
function SunSite() {
  return (
    <GalleryPictureFrame>
      <path d={GROUND} className="gp-host gp-thin" />
      <path d="M36 52 L60 62 L84 52 L64 72 L40 76 L16 66 Z" className="gp-shadow" />
      <Box />
      <path d="M8 48 C22 -8 98 -8 112 48" fill="none" className="gp-sun-ray" />
      <circle cx={16} cy={28} r={2} className="gp-sun" />
      <circle cx={38} cy={10} r={2} className="gp-sun" />
      <circle cx={94} cy={16} r={2} className="gp-sun" />
      <circle cx={76} cy={8} r={6} className="gp-sun" />
    </GalleryPictureFrame>
  )
}

/** The two walls in plan: A along the top, B down the left. */
const WALL = { thickness: 12, left: 18, top: 18, right: 106, bottom: 74 } as const
const JOINED = `M${WALL.left} ${WALL.top} H${WALL.right} V${WALL.top + WALL.thickness} H${WALL.left + WALL.thickness} V${WALL.bottom} H${WALL.left} Z`

function JoinedWalls() {
  return <path d={JOINED} className="gp-core gp-edge" />
}

function JoinAutomatic() {
  return (
    <GalleryPictureFrame>
      <JoinedWalls />
    </GalleryPictureFrame>
  )
}

function JoinManual() {
  return (
    <GalleryPictureFrame>
      <JoinedWalls />
      {/* The pointer that runs Join on the corner */}
      <path d="M30 30 L30 52 L35 47 L39 56 L43 54 L39 45 L46 45 Z" className="gp-c1-pointer" />
    </GalleryPictureFrame>
  )
}

function JoinNever() {
  const { thickness, left, top, right, bottom } = WALL
  return (
    <GalleryPictureFrame>
      {/* Both walls run through the corner: two outlines, no clean-up */}
      <Band x0={left - 6} x1={right} y0={top} y1={top + thickness} className="gp-core gp-edge" />
      <Band x0={left} x1={left + thickness} y0={top - 6} y1={bottom} className="gp-core gp-edge" />
      <circle cx={58} cy={52} r={9} className="gp-condition" />
      <path d="M51.6 58.4 L64.4 45.6" className="gp-condition" />
    </GalleryPictureFrame>
  )
}

/** Ambient shadows pictures by key (`ambient-shadows/<AmbientShadows>`). */
export const AMBIENT_SHADOWS_PICTURES: Readonly<
  Record<`ambient-shadows/${AmbientShadows}`, () => ReactNode>
> = {
  'ambient-shadows/off': () => <Ambient level="off" />,
  'ambient-shadows/low': () => <Ambient level="low" />,
  'ambient-shadows/medium': () => <Ambient level="medium" />,
  'ambient-shadows/high': () => <Ambient level="high" />,
}

/** Sun pictures by key (`sun/<SunMode>`). */
export const SUN_PICTURES: Readonly<Record<`sun/${SunMode}`, () => ReactNode>> = {
  'sun/view': () => <SunRelativeToView />,
  'sun/fixed': () => <SunFixed />,
  'sun/site': () => <SunSite />,
}

/** Join behavior pictures by key (`join-behavior/<JoinBehavior>`). */
export const JOIN_BEHAVIOR_PICTURES: Readonly<
  Record<`join-behavior/${JoinBehavior}`, () => ReactNode>
> = {
  'join-behavior/automatic': () => <JoinAutomatic />,
  'join-behavior/manual': () => <JoinManual />,
  'join-behavior/never': () => <JoinNever />,
}
