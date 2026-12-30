/**
 * Selection options pictures (pilot). Owned by `EC-2`. Hand-drawn SVGs in `GalleryPictureFrame`,
 * theme colours (the gallery's classes and `selection.css`); the selection highlight is the primary
 * colour. Keys are `selection/<row>` for the animated rows and `selection/<row>/off|on` for the
 * off/on pairs.
 *
 * Animated (CSS keyframes, 3 s loops, only while `animate` is true; otherwise the "on" end state,
 * still):
 * - `selection/selectThrough`: an isometric wall in front of a beam; the cursor clicks the wall
 *   where the beam runs behind it and the beam lights, its hidden part dashed.
 * - `selection/dragOnSelection`: the cursor presses an item, which lights and moves with the
 *   cursor, a dashed ghost left where it was.
 * - `selection/selectGroupMembers`: a click inside a dashed group box lights one member, not the
 *   group.
 * - `selection/selectMultiple`: three clicks light three items one after another.
 *
 * Off/on pairs: `selectLocked` (a padlocked item, not lit / lit), `selectByFace` (a floor slab
 * picked at its edge / its face lit), `selectLayers` (the whole wall / one layer lit),
 * `selectFeatures` (the whole part / one face lit), `featureCandidates` (a plain part / its faces,
 * edges and points drawn faintly), `featureChip` (a hovered edge / with a small "Edge" label at
 * the cursor), `semiTransparent` (an opaque selected item hiding what is behind / see-through).
 */
import type { CSSProperties, ReactNode } from 'react'
import { GalleryPictureFrame } from '../../gallery-pictures/frame'
import type { ExplainPictureDraw } from './index'
import './selection.css'

type Point = readonly [number, number]
const poly = (points: readonly Point[]) => points.map(([x, y]) => `${x},${y}`).join(' ')

/** The pointer with its tip at (x, y). */
function Cursor({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M0 0 V11 L2.8 8.4 L4.9 13 L6.9 12.1 L4.8 7.6 H8.6 Z" className="gp-c1-pointer" />
    </g>
  )
}

/** A click at (x, y): a ring that grows and fades `delay` seconds into the loop (hidden when still). */
function Ring({ x, y, delay }: { x: number; y: number; delay: number }) {
  const style: CSSProperties = { animationDelay: `${delay}s` }
  return <circle cx={x} cy={y} r={5} className="ex-sel-ring" style={style} />
}

/** The frame, with the animations switched on by `animate`. */
function Animated({ animate, children }: { animate: boolean; children: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <g className={animate ? 'ex-sel-play' : undefined}>{children}</g>
    </GalleryPictureFrame>
  )
}

// --- Shared shapes ------------------------------------------------------------------------------

/** A block in oblique view: front face, top face and right side. */
const BLOCK = {
  front: [
    [34, 34],
    [74, 34],
    [74, 66],
    [34, 66],
  ],
  top: [
    [34, 34],
    [48, 22],
    [88, 22],
    [74, 34],
  ],
  side: [
    [74, 34],
    [88, 22],
    [88, 54],
    [74, 66],
  ],
} as const satisfies Record<string, readonly Point[]>

function Block({ faces = 'plain' }: { faces?: 'plain' | 'selected' }) {
  const className = faces === 'selected' ? 'ex-sel-hi' : undefined
  return (
    <g>
      <polygon points={poly(BLOCK.front)} className={className ?? 'gp-host gp-edge'} />
      <polygon points={poly(BLOCK.top)} className={className ?? 'gp-face-paper gp-edge'} />
      <polygon points={poly(BLOCK.side)} className={className ?? 'gp-concrete gp-edge'} />
    </g>
  )
}

// --- Select through geometry --------------------------------------------------------------------

const BEAM = {
  front: [
    [12, 34],
    [102, 34],
    [102, 42],
    [12, 42],
  ],
  top: [
    [12, 34],
    [22, 27],
    [112, 27],
    [102, 34],
  ],
  end: [
    [102, 34],
    [112, 27],
    [112, 35],
    [102, 42],
  ],
} as const satisfies Record<string, readonly Point[]>

const WALL = {
  front: [
    [44, 24],
    [74, 24],
    [74, 70],
    [44, 70],
  ],
  top: [
    [44, 24],
    [54, 17],
    [84, 17],
    [74, 24],
  ],
  side: [
    [74, 24],
    [84, 17],
    [84, 63],
    [74, 70],
  ],
} as const satisfies Record<string, readonly Point[]>

const selectThrough: ExplainPictureDraw = ({ animate }) => (
  <Animated animate={animate}>
    <polygon points={poly(BEAM.top)} className="gp-face-paper gp-edge" />
    <polygon points={poly(BEAM.front)} className="gp-face-paper gp-edge" />
    <polygon points={poly(BEAM.end)} className="gp-host gp-edge" />
    <g className="ex-sel-click-hi">
      <polygon points={poly(BEAM.top)} className="ex-sel-hi" />
      <polygon points={poly(BEAM.front)} className="ex-sel-hi" />
      <polygon points={poly(BEAM.end)} className="ex-sel-hi" />
    </g>
    <polygon points={poly(WALL.front)} className="gp-host gp-edge" />
    <polygon points={poly(WALL.top)} className="gp-face-paper gp-edge" />
    <polygon points={poly(WALL.side)} className="gp-concrete gp-edge" />
    {/* The beam's part behind the wall, as the selection shows it. */}
    <path d="M44 27 H84 M44 34 H84 M44 42 H84" className="ex-sel-click-hi ex-sel-hi-hidden" />
    <Ring x={58} y={38} delay={1.2} />
    <g transform="translate(58 38)">
      <g className="ex-sel-cursor-approach">
        <Cursor x={0} y={0} />
      </g>
    </g>
  </Animated>
)

// --- Drag on selection --------------------------------------------------------------------------

const DRAG_ITEM = { x: 18, y: 28, width: 26, height: 24 }

const dragOnSelection: ExplainPictureDraw = ({ animate }) => (
  <Animated animate={animate}>
    <rect {...DRAG_ITEM} className="ex-sel-ghost" />
    <g className="ex-sel-drag-move">
      <rect {...DRAG_ITEM} className="gp-host gp-edge" />
      <rect {...DRAG_ITEM} className="ex-sel-drag-hi ex-sel-hi" />
      <Ring x={31} y={40} delay={0.75} />
      <g transform="translate(31 40)">
        <g className="ex-sel-drag-cursor">
          <Cursor x={0} y={0} />
        </g>
      </g>
    </g>
  </Animated>
)

// --- Select group members -----------------------------------------------------------------------

const selectGroupMembers: ExplainPictureDraw = ({ animate }) => (
  <Animated animate={animate}>
    <rect x={10} y={16} width={100} height={50} rx={2} className="ex-sel-group" />
    <circle cx={32} cy={41} r={11} className="gp-host gp-edge" />
    <rect x={50} y={30} width={22} height={22} className="gp-host gp-edge" />
    <rect x={50} y={30} width={22} height={22} className="ex-sel-click-hi ex-sel-hi" />
    <polygon
      points={poly([
        [82, 52],
        [93, 30],
        [104, 52],
      ])}
      className="gp-host gp-edge"
    />
    <Ring x={61} y={41} delay={1.2} />
    <g transform="translate(61 41)">
      <g className="ex-sel-cursor-approach">
        <Cursor x={0} y={0} />
      </g>
    </g>
  </Animated>
)

// --- Select Multiple ----------------------------------------------------------------------------

const selectMultiple: ExplainPictureDraw = ({ animate }) => (
  <Animated animate={animate}>
    <rect x={14} y={30} width={22} height={22} className="gp-host gp-edge" />
    <rect x={14} y={30} width={22} height={22} className="ex-sel-multi-hi-1 ex-sel-hi" />
    <circle cx={60} cy={41} r={11} className="gp-host gp-edge" />
    <circle cx={60} cy={41} r={11} className="ex-sel-multi-hi-2 ex-sel-hi" />
    <polygon
      points={poly([
        [84, 52],
        [95, 30],
        [106, 52],
      ])}
      className="gp-host gp-edge"
    />
    <polygon
      points={poly([
        [84, 52],
        [95, 30],
        [106, 52],
      ])}
      className="ex-sel-multi-hi-3 ex-sel-hi"
    />
    <Ring x={25} y={41} delay={0.54} />
    <Ring x={60} y={41} delay={1.38} />
    <Ring x={95} y={43} delay={2.22} />
    <g transform="translate(95 43)">
      <g className="ex-sel-multi-cursor">
        <Cursor x={0} y={0} />
      </g>
    </g>
  </Animated>
)

// --- Allow selecting locked items ---------------------------------------------------------------

function LockedItem({ selected }: { selected: boolean }) {
  return (
    <GalleryPictureFrame>
      <rect
        x={34}
        y={26}
        width={50}
        height={34}
        className={selected ? 'ex-sel-hi' : 'gp-host gp-edge'}
      />
      {/* The pin at the item's top left corner (`PinShape`). */}
      <path
        d="M27 15.5h6v1.7h-1l.3 3.4 2.3 2.1V24h-3.8v4.2h-1.6V24h-3.8v-1.3l2.3-2.1.3-3.4h-1z"
        className="ex-sel-lock"
      />
      <Cursor x={62} y={42} />
    </GalleryPictureFrame>
  )
}

// --- Select by face -----------------------------------------------------------------------------

const SLAB = {
  top: [
    [16, 52],
    [44, 26],
    [106, 26],
    [78, 52],
  ],
  front: [
    [16, 52],
    [78, 52],
    [78, 59],
    [16, 59],
  ],
  side: [
    [78, 52],
    [106, 26],
    [106, 33],
    [78, 59],
  ],
} as const satisfies Record<string, readonly Point[]>

function Slab({ by }: { by: 'edge' | 'face' }) {
  return (
    <GalleryPictureFrame>
      <polygon points={poly(SLAB.front)} className="gp-host gp-edge" />
      <polygon points={poly(SLAB.side)} className="gp-concrete gp-edge" />
      <polygon
        points={poly(SLAB.top)}
        className={by === 'face' ? 'ex-sel-hi' : 'gp-face-paper gp-edge'}
      />
      {by === 'edge' ? (
        <>
          <line x1={16} y1={52} x2={78} y2={52} className="ex-sel-hi-line" />
          <Cursor x={46} y={52} />
        </>
      ) : (
        <Cursor x={60} y={38} />
      )}
    </GalleryPictureFrame>
  )
}

// --- Select layers ------------------------------------------------------------------------------

function LayeredWall({ selected }: { selected: 'wall' | 'layer' }) {
  return (
    <GalleryPictureFrame>
      <rect x={10} y={26} width={100} height={6} className="gp-cladding" />
      <rect x={10} y={32} width={100} height={16} className="gp-core" />
      <rect x={10} y={48} width={100} height={6} className="gp-finish" />
      <path d="M10 32 H110 M10 48 H110" className="gp-thin" />
      <rect x={10} y={26} width={100} height={28} className="gp-edge" />
      {selected === 'wall' ? (
        <rect x={10} y={26} width={100} height={28} className="ex-sel-hi-see" />
      ) : (
        <rect x={10} y={32} width={100} height={16} className="ex-sel-hi-see" />
      )}
      <Cursor x={60} y={40} />
    </GalleryPictureFrame>
  )
}

// --- Select features ----------------------------------------------------------------------------

function Features({ selected }: { selected: 'part' | 'face' }) {
  return (
    <GalleryPictureFrame>
      {selected === 'part' ? (
        <Block faces="selected" />
      ) : (
        <>
          <Block />
          <polygon points={poly(BLOCK.top)} className="ex-sel-hi" />
        </>
      )}
      <Cursor x={62} y={28} />
    </GalleryPictureFrame>
  )
}

// --- Show pickable features ---------------------------------------------------------------------

const BLOCK_POINTS: readonly Point[] = [
  [34, 34],
  [74, 34],
  [74, 66],
  [34, 66],
  [48, 22],
  [88, 22],
  [88, 54],
]

function Candidates({ shown }: { shown: boolean }) {
  return (
    <GalleryPictureFrame>
      <Block />
      {shown && (
        <>
          <polygon points={poly(BLOCK.front)} className="ex-sel-candidate-face" />
          <polygon points={poly(BLOCK.top)} className="ex-sel-candidate-face" />
          <polygon points={poly(BLOCK.side)} className="ex-sel-candidate-face" />
          <path
            d="M34 34 H74 V66 H34 Z M34 34 L48 22 H88 L74 34 M88 22 V54 L74 66"
            className="ex-sel-candidate-edge"
          />
          {BLOCK_POINTS.map(([x, y]) => (
            <circle key={`${x},${y}`} cx={x} cy={y} r={1.6} className="ex-sel-candidate-point" />
          ))}
        </>
      )}
    </GalleryPictureFrame>
  )
}

// --- Name feature at cursor ---------------------------------------------------------------------

function FeatureChip({ named }: { named: boolean }) {
  return (
    <GalleryPictureFrame>
      <Block />
      <line x1={34} y1={34} x2={74} y2={34} className="ex-sel-hi-line" />
      <Cursor x={54} y={34} />
      {named && (
        <g>
          <rect x={64} y={45} width={24} height={10} rx={2} className="ex-sel-chip" />
          <text x={76} y={52.3} textAnchor="middle" className="ex-sel-chip-text">
            Edge
          </text>
        </g>
      )}
    </GalleryPictureFrame>
  )
}

// --- Semi-transparent selection -----------------------------------------------------------------

function SemiTransparent({ seeThrough }: { seeThrough: boolean }) {
  return (
    <GalleryPictureFrame>
      {/* What is behind it. */}
      <circle cx={74} cy={36} r={16} className="gp-face-paper gp-edge" />
      <rect
        x={22}
        y={34}
        width={52}
        height={32}
        className={seeThrough ? 'ex-sel-hi-see' : 'ex-sel-hi'}
      />
    </GalleryPictureFrame>
  )
}

export const SELECTION_EXPLAIN_PICTURES: Readonly<Record<string, ExplainPictureDraw>> = {
  'selection/selectThrough': selectThrough,
  'selection/dragOnSelection': dragOnSelection,
  'selection/selectGroupMembers': selectGroupMembers,
  'selection/selectMultiple': selectMultiple,
  'selection/selectLocked/off': () => <LockedItem selected={false} />,
  'selection/selectLocked/on': () => <LockedItem selected />,
  'selection/selectByFace/off': () => <Slab by="edge" />,
  'selection/selectByFace/on': () => <Slab by="face" />,
  'selection/selectLayers/off': () => <LayeredWall selected="wall" />,
  'selection/selectLayers/on': () => <LayeredWall selected="layer" />,
  'selection/selectFeatures/off': () => <Features selected="part" />,
  'selection/selectFeatures/on': () => <Features selected="face" />,
  'selection/featureCandidates/off': () => <Candidates shown={false} />,
  'selection/featureCandidates/on': () => <Candidates shown />,
  'selection/featureChip/off': () => <FeatureChip named={false} />,
  'selection/featureChip/on': () => <FeatureChip named />,
  'selection/semiTransparent/off': () => <SemiTransparent seeThrough={false} />,
  'selection/semiTransparent/on': () => <SemiTransparent seeThrough />,
}
