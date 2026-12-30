/**
 * Gallery pictures of the rebar cage recipe line form: Placed on (`rebar-cage-placement/<kind>`),
 * Wrap as (`rebar-cage-wrap/<mode>`), End style (`rebar-cage-wrap-end/<style>`) and Face
 * (`rebar-cage-face/<wall | section>/<face>`).
 *
 * Drawn as the rebar tools' Placement pictures are (`rebar-placement.tsx`): a gray host with a thin
 * edge, the cover dashed, the bars the choice places in the accent (a rod along its length, a dot
 * cut in section) and another line's bars faint. A Face picture marks the chosen face's edge in the
 * accent. A wall's faces are drawn in plan section, Front face (`left`) at the bottom, Back face
 * (`right`) at the top, its two ends left and right, and its top and bottom in elevation; every
 * other host shows its cross-section with the literal edge marked, and its two ends in elevation.
 */
import type { ReactNode } from 'react'
import type {
  CageHostFace,
  CageLinePlacementKind,
  CageWrapBarMode,
  CageWrapEndStyle,
  RebarCageKind,
} from '../../model/picture-options'
import { Band, GalleryPictureFrame } from './frame'
import './gallery-pictures.css'
import './tier2-inspector.css'

/** The `galleryPicture` key of a Placed on tile. */
export const rebarCagePlacementGalleryKey = (kind: CageLinePlacementKind): string =>
  `rebar-cage-placement/${kind}`

/** The `galleryPicture` key of a Wrap as tile. */
export const rebarCageWrapGalleryKey = (mode: CageWrapBarMode): string => `rebar-cage-wrap/${mode}`

/** The `galleryPicture` key of a serpentine tie's End style tile. */
export const rebarCageWrapEndGalleryKey = (style: CageWrapEndStyle): string =>
  `rebar-cage-wrap-end/${style}`

/** The picture family of a host kind's faces: a wall's plan section, or a member's cross-section. */
const faceFamily = (hostKind: RebarCageKind): 'wall' | 'section' =>
  hostKind === 'wall' || hostKind === 'wall-corner' ? 'wall' : 'section'

/** The `galleryPicture` key of a Face tile; walls and wall corners have their own drawings. */
export const rebarCageFaceGalleryKey = (face: CageHostFace, hostKind: RebarCageKind): string =>
  `rebar-cage-face/${faceFamily(hostKind)}/${face}`

/** The host cut in section. */
const HOST = { x0: 12, x1: 108, y0: 14, y1: 66 } as const
const COVER = 8
const TOP = HOST.y0 + COVER
const BOTTOM = HOST.y1 - COVER
const LEFT = HOST.x0 + COVER
const RIGHT = HOST.x1 - COVER
/** The bars of a row cut in section. */
const XS = [LEFT + 4, 46, 74, RIGHT - 4] as const

function Host({ children }: { children?: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <Band x0={HOST.x0} x1={HOST.x1} y0={HOST.y0} y1={HOST.y1} className="gp-host gp-edge" />
      {children}
    </GalleryPictureFrame>
  )
}

/** A bar along its length. */
const Rod = ({ d, width = 3 }: { d: string; width?: number }) => (
  <path d={d} className="gp-condition" strokeWidth={width} strokeLinejoin="round" />
)

/** A bar cut in section: placed by the choice, or `faint` when it belongs to another line. */
const Dot = ({ x, y, faint }: { x: number; y: number; faint?: boolean }) =>
  faint ? (
    <circle cx={x} cy={y} r={3} className="gp-outline" />
  ) : (
    <circle cx={x} cy={y} r={3.2} className="gp-t2i-chosen" />
  )

/** The edge of the chosen face. */
const FaceEdge = ({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) => (
  <line x1={x1} y1={y1} x2={x2} y2={y2} className="gp-ref-arrow" />
)

const roundRect = (x0: number, y0: number, x1: number, y1: number, r = 4) =>
  `M${x0 + r} ${y0} H${x1 - r} Q${x1} ${y0} ${x1} ${y0 + r} V${y1 - r} Q${x1} ${y1} ${x1 - r} ${y1} H${x0 + r} Q${x0} ${y1} ${x0} ${y1 - r} V${y0 + r} Q${x0} ${y0} ${x0 + r} ${y0} Z`

/** The two rows of another line's bars a wrap line ties. */
function TargetBars() {
  return (
    <>
      {XS.map((x) => (
        <Dot key={`t${x}`} x={x} y={TOP + 3} faint />
      ))}
      {XS.map((x) => (
        <Dot key={`b${x}`} x={x} y={BOTTOM - 3} faint />
      ))}
    </>
  )
}

/** The outer faces of a tie round the target bars. */
const TIE_TOP = TOP - 3
const TIE_BOTTOM = BOTTOM + 3

// ——— Placed on ———

function FacePicture() {
  return (
    <Host>
      <line x1={HOST.x0 + 2} x2={HOST.x1 - 2} y1={BOTTOM} y2={BOTTOM} className="gp-empty" />
      {XS.map((x) => (
        <Dot key={x} x={x} y={BOTTOM} />
      ))}
    </Host>
  )
}

function PerimeterPicture() {
  return (
    <Host>
      <Rod d={roundRect(LEFT, TOP, RIGHT, BOTTOM)} />
      {/* The tie's hook tails at its closing corner. */}
      <Rod d={`M${LEFT + 4} ${TOP} L${LEFT + 12} ${TOP + 8}`} />
    </Host>
  )
}

function WrapBarsPicture() {
  return (
    <Host>
      <TargetBars />
      <Rod d={roundRect(XS[1] - 6, TIE_TOP, XS[2] + 6, TIE_BOTTOM, 5)} width={2.5} />
    </Host>
  )
}

/** A wall in elevation with an opening, bars along its jambs and lintel running past the corners. */
function OpeningEdgePicture() {
  return (
    <GalleryPictureFrame>
      <path d="M12 10 H108 V70 H76 V32 H44 V70 H12 Z" className="gp-host gp-edge" />
      <Rod d="M30 26 H90" />
      <Rod d="M38 20 V70" />
      <Rod d="M82 20 V70" />
    </GalleryPictureFrame>
  )
}

/** A footing in section with dowels standing out of its top face. */
function DowelGridPicture() {
  return (
    <GalleryPictureFrame>
      <Band x0={12} x1={108} y0={46} y1={70} className="gp-host gp-edge" />
      <path d="M40 46 V12 M80 46 V12" className="gp-empty" />
      {[48, 60, 72].map((x) => (
        <Rod key={x} d={`M${x} 16 V60 H${x + 7}`} width={2.5} />
      ))}
    </GalleryPictureFrame>
  )
}

/** A beam in elevation over a column, top bars reaching a part of the span each way. */
function BeamSupportTopPicture() {
  return (
    <GalleryPictureFrame>
      <Band x0={50} x1={70} y0={40} y1={72} className="gp-host gp-edge" />
      <Band x0={8} x1={112} y0={20} y1={42} className="gp-host gp-edge" />
      <Rod d="M30 26 H90" />
      <path d="M30 50 V56 M90 50 V56 M30 53 H50 M70 53 H90" className="gp-thin" />
    </GalleryPictureFrame>
  )
}

function CircularPerimeterPicture() {
  const bars = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
  return (
    <GalleryPictureFrame>
      <circle cx={60} cy={40} r={30} className="gp-host gp-edge" />
      <circle cx={60} cy={40} r={22} className="gp-empty" />
      {bars.map((angle) => (
        <Dot key={angle} x={60 + 22 * Math.cos(angle)} y={40 + 22 * Math.sin(angle)} />
      ))}
    </GalleryPictureFrame>
  )
}

/** A coupling beam in elevation between two walls, its two bundles crossing. */
function DiagonalBundlePicture() {
  return (
    <GalleryPictureFrame>
      <Band x0={8} x1={30} y0={8} y1={72} className="gp-host gp-edge" />
      <Band x0={90} x1={112} y0={8} y1={72} className="gp-host gp-edge" />
      <Band x0={30} x1={90} y0={22} y1={58} className="gp-host gp-edge" />
      <Rod d="M18 60 L102 20" />
      <Rod d="M18 20 L102 60" />
    </GalleryPictureFrame>
  )
}

// ——— Wrap as ———

/**
 * One bar weaving through the section: a leg down between every two pairs of bars, turning under
 * one pair and over the next, so each pair sits in its own bend of the same bar.
 */
function SerpentinePicture() {
  const r = 6
  const legs = [
    XS[0] - 8,
    (XS[0] + XS[1]) / 2,
    (XS[1] + XS[2]) / 2,
    (XS[2] + XS[3]) / 2,
    XS[3] + 8,
  ] as const
  let d = `M${legs[0]} ${TIE_TOP + 2}`
  legs.forEach((x, index) => {
    const down = index % 2 === 0
    const turnY = down ? TIE_BOTTOM : TIE_TOP
    const next = legs[index + 1]
    if (next === undefined) {
      d += ` V${down ? TIE_BOTTOM - 2 : TIE_TOP + 2}`
      return
    }
    const before = down ? turnY - r : turnY + r
    d += ` V${before} Q${x} ${turnY} ${x + r} ${turnY} H${next - r} Q${next} ${turnY} ${next} ${before}`
  })
  return (
    <Host>
      <TargetBars />
      <Rod width={2.5} d={d} />
    </Host>
  )
}

/** A crosstie on each pair of bars, its 135° and 90° ends alternating. */
function HairpinPicture() {
  return (
    <Host>
      <TargetBars />
      {XS.map((x, index) => {
        const flip = index % 2 === 1
        const top = TOP - 2
        const bottom = BOTTOM + 2
        return (
          <Rod
            key={x}
            width={2.5}
            d={
              flip
                ? `M${x - 7} ${top + 5} L${x - 4} ${top} H${x + 5} V${bottom} H${x - 3}`
                : `M${x - 3} ${top} H${x + 5} V${bottom} H${x - 4} L${x - 7} ${bottom - 5}`
            }
          />
        )
      })}
    </Host>
  )
}

/** A pair of U-shaped crossties (S9) spanning the cage length and wrapping end-bar pairs. */
function UCrosstiePicture() {
  const ys = [TOP + 4, BOTTOM - 4] as const
  const midY = (TOP + BOTTOM) / 2
  const xL = LEFT + 4
  const xR = RIGHT - 4
  return (
    <Host>
      {[xL, xR].map((x) => ys.map((y) => <Dot key={`${x}-${y}`} x={x} y={y} faint />))}
      <Rod width={2.5} d={`M${xR - 2} ${TOP - 2} H${xL - 4} V${midY - 2} H${xR - 2}`} />
      <Rod width={2.5} d={`M${xL + 2} ${midY + 2} H${xR + 4} V${BOTTOM + 2} H${xL + 2}`} />
    </Host>
  )
}

// ——— End style of a serpentine tie ———

/** The weave closed by a hoop round the whole section. */
function ClosedPerimeterPicture() {
  return (
    <Host>
      <TargetBars />
      <Rod width={2.5} d={roundRect(XS[0] - 6, TIE_TOP, XS[3] + 6, TIE_BOTTOM, 5)} />
      <Rod
        width={2.5}
        d={`M${XS[1] + 6} ${TIE_TOP} V${TIE_BOTTOM} M${XS[2] - 6} ${TIE_TOP} V${TIE_BOTTOM}`}
      />
    </Host>
  )
}

/** Two open pieces whose legs pass each other in the middle. */
function OpenInterlockingPicture() {
  return (
    <Host>
      <TargetBars />
      <Rod width={2.5} d={`M${XS[2] - 4} ${TIE_TOP} H${XS[0] - 6} V${TIE_BOTTOM} H${XS[2] - 4}`} />
      <Rod
        width={2.5}
        d={`M${XS[1] + 4} ${TIE_TOP + 5} H${XS[3] + 6} V${TIE_BOTTOM - 5} H${XS[1] + 4}`}
      />
    </Host>
  )
}

/** Separate loops, one round each pair of bars, no outer run. */
function LoopsOnlyPicture() {
  return (
    <Host>
      <TargetBars />
      <Rod width={2.5} d={roundRect(XS[0] - 6, TIE_TOP, XS[1] + 6, TIE_BOTTOM, 5)} />
      <Rod width={2.5} d={roundRect(XS[2] - 6, TIE_TOP, XS[3] + 6, TIE_BOTTOM, 5)} />
    </Host>
  )
}

// ——— Face ———

/** A section with the bars of one of its four edges: a row along it, just inside the cover. */
function SectionEdgePicture({
  box,
  edge,
}: {
  box: { x0: number; x1: number; y0: number; y1: number }
  edge: 'top' | 'bottom' | 'left' | 'right'
}) {
  const along = edge === 'top' || edge === 'bottom'
  const inner = { x0: box.x0 + COVER, x1: box.x1 - COVER, y0: box.y0 + COVER, y1: box.y1 - COVER }
  const spread = (from: number, to: number, count: number) =>
    Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1))
  const edgeY = edge === 'top' ? box.y0 : box.y1
  const edgeX = edge === 'left' ? box.x0 : box.x1
  return (
    <GalleryPictureFrame>
      <Band x0={box.x0} x1={box.x1} y0={box.y0} y1={box.y1} className="gp-host gp-edge" />
      {along ? (
        <>
          <FaceEdge x1={box.x0} x2={box.x1} y1={edgeY} y2={edgeY} />
          {spread(inner.x0 + 4, inner.x1 - 4, box.x1 - box.x0 > 70 ? 4 : 3).map((x) => (
            <Dot key={x} x={x} y={edge === 'top' ? inner.y0 : inner.y1} />
          ))}
        </>
      ) : (
        <>
          <FaceEdge x1={edgeX} x2={edgeX} y1={box.y0} y2={box.y1} />
          {spread(inner.y0 + 3, inner.y1 - 3, 3).map((y) => (
            <Dot key={y} x={edge === 'left' ? inner.x0 : inner.x1} y={y} />
          ))}
        </>
      )}
    </GalleryPictureFrame>
  )
}

/** A wall in plan section: Front face (`left`) the bottom edge, Back face (`right`) the top. */
const WALL_PLAN_EDGE = {
  left: 'bottom',
  right: 'top',
  start: 'left',
  end: 'right',
} as const

/** The wall in elevation: bars lying along its top or its bottom. */
function WallElevationPicture({ face }: { face: 'top' | 'bottom' }) {
  const y = face === 'top' ? 10 : 70
  const barY = face === 'top' ? 18 : 62
  return (
    <GalleryPictureFrame>
      <Band x0={24} x1={96} y0={10} y1={70} className="gp-host gp-edge" />
      <FaceEdge x1={24} x2={96} y1={y} y2={y} />
      <Rod d={`M32 ${barY} H88`} />
    </GalleryPictureFrame>
  )
}

function WallFacePicture({ face }: { face: CageHostFace }) {
  return face === 'top' || face === 'bottom' ? (
    <WallElevationPicture face={face} />
  ) : (
    <SectionEdgePicture box={HOST} edge={WALL_PLAN_EDGE[face]} />
  )
}

/** A member's cross-section (a beam's, a column's, a footing's or a slab's). */
const SECTION = { x0: 32, x1: 88, y0: 10, y1: 70 } as const
/** The member in elevation, along its length. */
const MEMBER = { x0: 10, x1: 110, y0: 24, y1: 56 } as const

/** The member in elevation: bars lying in its start (left) or its far (right) end. */
function MemberEndPicture({ face }: { face: 'start' | 'end' }) {
  const x = face === 'start' ? MEMBER.x0 : MEMBER.x1
  const barX = face === 'start' ? MEMBER.x0 + COVER : MEMBER.x1 - COVER
  return (
    <GalleryPictureFrame>
      <Band
        x0={MEMBER.x0}
        x1={MEMBER.x1}
        y0={MEMBER.y0}
        y1={MEMBER.y1}
        className="gp-host gp-edge"
      />
      <FaceEdge x1={x} x2={x} y1={MEMBER.y0} y2={MEMBER.y1} />
      <Rod d={`M${barX} ${MEMBER.y0 + 6} V${MEMBER.y1 - 6}`} />
    </GalleryPictureFrame>
  )
}

function SectionFacePicture({ face }: { face: CageHostFace }) {
  return face === 'start' || face === 'end' ? (
    <MemberEndPicture face={face} />
  ) : (
    <SectionEdgePicture box={SECTION} edge={face} />
  )
}

const FACES = ['top', 'bottom', 'left', 'right', 'start', 'end'] as const satisfies CageHostFace[]

/** Registry entries of the cage recipe line form's galleries. */
export const REBAR_CAGE_LINE_GALLERY_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  [rebarCagePlacementGalleryKey('face')]: () => <FacePicture />,
  [rebarCagePlacementGalleryKey('perimeter')]: () => <PerimeterPicture />,
  [rebarCagePlacementGalleryKey('wrap-bars')]: () => <WrapBarsPicture />,
  [rebarCagePlacementGalleryKey('opening-edge')]: () => <OpeningEdgePicture />,
  [rebarCagePlacementGalleryKey('dowel-grid')]: () => <DowelGridPicture />,
  [rebarCagePlacementGalleryKey('beam-support-top')]: () => <BeamSupportTopPicture />,
  [rebarCagePlacementGalleryKey('circular-perimeter')]: () => <CircularPerimeterPicture />,
  [rebarCagePlacementGalleryKey('diagonal-bundle')]: () => <DiagonalBundlePicture />,
  [rebarCageWrapGalleryKey('closed-hoop')]: () => <WrapBarsPicture />,
  [rebarCageWrapGalleryKey('continuous-l01')]: () => <SerpentinePicture />,
  [rebarCageWrapGalleryKey('hairpin-crosstie')]: () => <HairpinPicture />,
  [rebarCageWrapGalleryKey('u-crosstie')]: () => <UCrosstiePicture />,
  [rebarCageWrapEndGalleryKey('closed-perimeter')]: () => <ClosedPerimeterPicture />,
  [rebarCageWrapEndGalleryKey('open-interlocking')]: () => <OpenInterlockingPicture />,
  [rebarCageWrapEndGalleryKey('loops-only')]: () => <LoopsOnlyPicture />,
  ...Object.fromEntries(
    FACES.flatMap((face) => [
      [rebarCageFaceGalleryKey(face, 'wall'), () => <WallFacePicture face={face} />],
      [rebarCageFaceGalleryKey(face, 'beam'), () => <SectionFacePicture face={face} />],
    ]),
  ),
}
