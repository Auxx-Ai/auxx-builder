/**
 * Gallery pictures for structural rebar layout rules (`RebarLayoutRule` and
 * `RebarSystemLayoutRule`): keyed `rebar-layout-rule/<rule>`.
 *
 * Each picture shows a concrete host section outline (`x: 14..106, y: 26..66`) with rebar bars
 * distributed horizontally and accent annotations naming what the rule fixes (one bar, count,
 * equal spacing <= max, count at exact pitch, or face-to-face clear gap).
 */
import type { ReactNode } from 'react'
import type { RebarLayoutRule } from '../../model/picture-options'
import { GalleryPictureFrame } from './frame'
import './gallery-pictures.css'
import './tier2-inspector.css'

/** Short tile subtitles (<= 24 chars so `GallerySelect` and tool bars show them as line 2). */
export const REBAR_LAYOUT_RULE_SUBTITLES: Readonly<Record<RebarLayoutRule, string>> = Object.freeze(
  {
    single: 'One bar',
    'fixed-number': 'Exact bar count',
    'maximum-spacing': 'Even fit ≤ max pitch',
    'number-with-spacing': 'Count at exact pitch',
    'minimum-clear-spacing': 'Min face-to-face gap',
  },
)

/** The `galleryPicture` registry key for a rebar layout rule. */
export const rebarLayoutRuleGalleryKey = (rule: RebarLayoutRule): string =>
  `rebar-layout-rule/${rule}`

const HOST = { x: 14, y: 26, width: 92, height: 40 } as const
const BAR_Y = 30
const BAR_H = 32

/** Horizontal dimension segment with arrowheads in the gallery accent color. */
function DimArrow({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  return (
    <>
      <line x1={x1 + 2} y1={y} x2={x2 - 2} y2={y} className="gp-symbol-mark" strokeWidth={1} />
      <polygon
        points={`${x1},${y} ${x1 + 3.8},${y - 2.1} ${x1 + 3.8},${y + 2.1}`}
        className="gp-dim-head"
      />
      <polygon
        points={`${x2},${y} ${x2 - 3.8},${y - 2.1} ${x2 - 3.8},${y + 2.1}`}
        className="gp-dim-head"
      />
    </>
  )
}

/** Concrete host outline shared by all five layout rule pictures. */
function HostOutline() {
  return (
    <rect
      x={HOST.x}
      y={HOST.y}
      width={HOST.width}
      height={HOST.height}
      rx={1.5}
      className="gp-outline"
    />
  )
}

/** Single: one bar centered in the host. */
function SinglePicture() {
  const cx = 60
  return (
    <GalleryPictureFrame>
      <HostOutline />
      <rect x={cx - 2.5} y={BAR_Y} width={5} height={BAR_H} rx={2} className="gp-t2i-chosen" />
      <line x1={cx} y1={16} x2={cx} y2={BAR_Y - 2} className="gp-thin" />
      <circle cx={cx} cy={13} r={3.5} className="gp-ref-point" />
    </GalleryPictureFrame>
  )
}

/** Fixed number: an exact count of bars spread evenly from cover to cover. */
function FixedNumberPicture() {
  const centers = [24, 48, 72, 96]
  return (
    <GalleryPictureFrame>
      <HostOutline />
      {centers.map((cx) => (
        <rect
          key={cx}
          x={cx - 2}
          y={BAR_Y}
          width={4}
          height={BAR_H}
          rx={1.5}
          className="gp-t2i-chosen"
        />
      ))}
      <line x1={20} y1={14} x2={100} y2={14} className="gp-thin" />
      {centers.map((cx) => (
        <circle key={`dot-${cx}`} cx={cx} cy={14} r={3.2} className="gp-ref-point" />
      ))}
    </GalleryPictureFrame>
  )
}

/** Maximum spacing: as few evenly spaced bars as keep the center pitch within the maximum. */
function MaximumSpacingPicture() {
  const centers = [22, 41, 60, 79, 98]
  return (
    <GalleryPictureFrame>
      <HostOutline />
      {centers.map((cx) => (
        <rect
          key={cx}
          x={cx - 2}
          y={BAR_Y}
          width={4}
          height={BAR_H}
          rx={1.5}
          className="gp-plate gp-edge"
        />
      ))}
      {centers.map((cx) => (
        <line key={`ext-${cx}`} x1={cx} y1={13} x2={cx} y2={26} className="gp-thin" />
      ))}
      {/* Dashed max-pitch limit slightly wider than the actual equal pitch */}
      <line x1={22} y1={9} x2={47} y2={9} className="gp-t2i-dim-limit" />
      <line x1={22} y1={7} x2={22} y2={11} className="gp-t2i-dim-limit" />
      <line x1={47} y1={7} x2={47} y2={11} className="gp-t2i-dim-limit" />
      <DimArrow x1={22} x2={41} y={17} />
      <DimArrow x1={41} x2={60} y={17} />
      <DimArrow x1={60} x2={79} y={17} />
      <DimArrow x1={79} x2={98} y={17} />
    </GalleryPictureFrame>
  )
}

/** Number with spacing: an exact count of bars at an exact center pitch, leaving any remainder. */
function NumberWithSpacingPicture() {
  const centers = [23, 45, 67]
  return (
    <GalleryPictureFrame>
      <HostOutline />
      {centers.map((cx) => (
        <rect
          key={cx}
          x={cx - 2}
          y={BAR_Y}
          width={4}
          height={BAR_H}
          rx={1.5}
          className="gp-t2i-chosen"
        />
      ))}
      {centers.map((cx) => (
        <line key={`ext-${cx}`} x1={cx} y1={15} x2={cx} y2={26} className="gp-thin" />
      ))}
      <DimArrow x1={23} x2={45} y={18} />
      <DimArrow x1={45} x2={67} y={18} />
      {centers.map((cx) => (
        <circle key={`dot-${cx}`} cx={cx} cy={9.5} r={2.8} className="gp-ref-point" />
      ))}
      {/* Remainder of host beyond the count × spacing run */}
      <line x1={74} y1={46} x2={102} y2={46} className="gp-empty" />
    </GalleryPictureFrame>
  )
}

/** Minimum clear spacing: bars spaced by the clear face-to-face gap between them. */
function MinimumClearSpacingPicture() {
  const bars = [
    { x: 22, w: 8 },
    { x: 56, w: 8 },
    { x: 90, w: 8 },
  ]
  return (
    <GalleryPictureFrame>
      <HostOutline />
      {bars.map((bar) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={BAR_Y}
          width={bar.w}
          height={BAR_H}
          rx={2}
          className="gp-plate gp-edge"
        />
      ))}
      {/* Inner face ticks marking clear gap */}
      <line x1={30} y1={38} x2={30} y2={54} className="gp-condition" strokeWidth={1.25} />
      <line x1={56} y1={38} x2={56} y2={54} className="gp-condition" strokeWidth={1.25} />
      <line x1={64} y1={38} x2={64} y2={54} className="gp-condition" strokeWidth={1.25} />
      <line x1={90} y1={38} x2={90} y2={54} className="gp-condition" strokeWidth={1.25} />
      <DimArrow x1={30} x2={56} y={46} />
      <DimArrow x1={64} x2={90} y={46} />
    </GalleryPictureFrame>
  )
}

/** Registry entries keyed `rebar-layout-rule/<RebarLayoutRule>`. */
export const REBAR_LAYOUT_RULE_GALLERY_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'rebar-layout-rule/single': () => <SinglePicture />,
  'rebar-layout-rule/fixed-number': () => <FixedNumberPicture />,
  'rebar-layout-rule/maximum-spacing': () => <MaximumSpacingPicture />,
  'rebar-layout-rule/number-with-spacing': () => <NumberWithSpacingPicture />,
  'rebar-layout-rule/minimum-clear-spacing': () => <MinimumClearSpacingPicture />,
}
