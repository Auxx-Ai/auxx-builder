/**
 * The Ribbon options panel's pictures: hand-drawn SVGs in `GalleryPictureFrame`, theme colors, no
 * text. Keys:
 *
 * - `ribbon-show/<always | tabs>`: the top of a miniature window. Always: a tab row (the active tab
 *   underlined) over a row of buttons over the canvas. Tabs: the tab row only, the canvas starting
 *   right under it.
 * - `ribbon-buttons/<ToolbarDisplay>`: a closer look at the button row. Automatic: dense large
 *   buttons with an "A" badge and arrows closing in (it narrows with the window); Large: three big
 *   icon-over-label buttons; Icons and text: the same buttons running off the right edge over a
 *   scroll bar; Text only: small buttons with labels as bars; Icons only: small square icons.
 *
 * Shared classes come from gallery-pictures.css; this package's own go in ribbon-options.css.
 */
import type { ReactNode } from 'react'
import type { ToolbarDisplay } from '../toolbar-display'
import { Band, GalleryPictureFrame, usePatternId } from './frame'
import './ribbon-options.css'

/** An icon of `size` centered at `x`, `y`; `index` varies the glyph so a row reads as tools. */
function Icon({ x, y, size, index }: { x: number; y: number; size: number; index: number }) {
  const half = size / 2
  switch (index % 3) {
    case 0:
      return (
        <rect
          x={x - half}
          y={y - half}
          width={size}
          height={size}
          rx={size * 0.15}
          className="gp-ro-icon"
        />
      )
    case 1:
      return <circle cx={x} cy={y} r={half} className="gp-ro-icon" />
    default:
      return (
        <path
          d={`M${x} ${y - half} L${x + half} ${y + half} H${x - half} Z`}
          className="gp-ro-icon"
        />
      )
  }
}

/** A label as a bar of `width` and `height` centered at `x`, its top at `y`. */
const Label = ({
  x,
  y,
  width,
  height,
}: {
  x: number
  y: number
  width: number
  height: number
}) => (
  <rect
    x={x - width / 2}
    y={y}
    width={width}
    height={height}
    rx={height / 2}
    className="gp-ro-label"
  />
)

/** A large button: an icon over one or two label bars, centered at `x`. */
function LargeButton({
  x,
  top,
  size,
  index,
  twoLines = false,
}: {
  x: number
  top: number
  size: number
  index: number
  twoLines?: boolean
}) {
  const bar = Math.max(1.6, size * 0.16)
  const labelTop = top + size + size * 0.25
  return (
    <g>
      <Icon x={x} y={top + size / 2} size={size} index={index} />
      <Label x={x} y={labelTop} width={size} height={bar} />
      {twoLines && <Label x={x} y={labelTop + bar * 1.8} width={size * 0.65} height={bar} />}
    </g>
  )
}

// --- Show ribbon ------------------------------------------------------------------------------

const WINDOW = { x0: 6, x1: 114, y0: 6, y1: 74 } as const
/** The tab pills' left edges and widths; the second is active. */
const TABS: readonly (readonly [x: number, width: number])[] = [
  [10, 12],
  [25, 14],
  [42, 11],
  [56, 13],
]
const ACTIVE_TAB = 1
/** The miniature ribbon's buttons (centers), in groups split by a divider. */
const MINI_GROUPS: readonly (readonly number[])[] = [[15, 28, 41], [57, 70, 83], [99]]
const MINI_DIVIDERS = [49, 91] as const

/** A plan on the canvas, from `top` down, so the canvas reads as a drawing. */
function CanvasPlan({ top }: { top: number }) {
  const bottom = WINDOW.y1 - 8
  return (
    <g>
      <rect
        x={WINDOW.x0 + 2}
        y={top}
        width={WINDOW.x1 - WINDOW.x0 - 4}
        height={WINDOW.y1 - 2 - top}
        className="gp-ro-canvas"
      />
      <rect x={30} y={top + 6} width={60} height={bottom - top - 6} className="gp-outline" />
      <path d={`M62 ${top + 6} V${bottom}`} className="gp-outline" />
    </g>
  )
}

function ShowRibbon({ buttons }: { buttons: boolean }) {
  return (
    <GalleryPictureFrame>
      <rect
        x={WINDOW.x0}
        y={WINDOW.y0}
        width={WINDOW.x1 - WINDOW.x0}
        height={WINDOW.y1 - WINDOW.y0}
        rx={3}
        className="gp-ro-window"
      />
      {TABS.map(([x, width], index) => (
        <rect
          key={x}
          x={x}
          y={9.5}
          width={width}
          height={4}
          rx={2}
          className={index === ACTIVE_TAB ? 'gp-ro-tab-active' : 'gp-ro-tab'}
        />
      ))}
      <path
        d={`M${TABS[ACTIVE_TAB][0] + 1} 15.75 h${TABS[ACTIVE_TAB][1] - 2}`}
        className="gp-ro-underline"
      />
      {buttons && (
        <g>
          <Band x0={WINDOW.x0} x1={WINDOW.x1} y0={17.5} y1={36} className="gp-ro-strip" />
          {MINI_GROUPS.flat().map((x, index) => (
            <LargeButton key={x} x={x} top={20} size={7} index={index} />
          ))}
          {MINI_DIVIDERS.map((x) => (
            <path key={x} d={`M${x} 20 V33.5`} className="gp-ro-divider" />
          ))}
        </g>
      )}
      <CanvasPlan top={buttons ? 38 : 18} />
    </GalleryPictureFrame>
  )
}

// --- Ribbon buttons ---------------------------------------------------------------------------

/** The ribbon's strip in the close-up, across the frame. */
const Strip = () => <Band x0={-1} x1={121} y0={8} y1={72} className="gp-ro-strip" />

/** A filled arrowhead with its tip at `x`, `y`, pointing right (`dir` 1) or left (-1). */
const Head = ({ x, y, dir }: { x: number; y: number; dir: 1 | -1 }) => (
  <path d={`M${x} ${y} l${-4 * dir} -2.5 v5 Z`} className="gp-ro-badge" />
)

function AutoButtons() {
  return (
    <GalleryPictureFrame>
      <Strip />
      {[14, 34, 54, 74, 94].map((x, index) => (
        <LargeButton key={x} x={x} top={24} size={13} index={index} twoLines />
      ))}
      {/* The "A" badge: the size follows the window */}
      <circle cx={110} cy={16} r={5.5} className="gp-ro-badge" />
      <path d="M107.5 19 L110 12.5 L112.5 19 M108.5 16.75 H111.5" className="gp-ro-badge-mark" />
      {/* Arrows closing in: the row narrows */}
      <path d="M6 61 H20 M114 61 H100" className="gp-ro-cue" />
      <Head x={24} y={61} dir={1} />
      <Head x={96} y={61} dir={-1} />
    </GalleryPictureFrame>
  )
}

function LargeButtons() {
  return (
    <GalleryPictureFrame>
      <Strip />
      {[24, 60, 96].map((x, index) => (
        <LargeButton key={x} x={x} top={18} size={22} index={index} twoLines />
      ))}
    </GalleryPictureFrame>
  )
}

function IconsTextButtons() {
  const clip = usePatternId('ribbon-row')
  return (
    <GalleryPictureFrame>
      <defs>
        <clipPath id={clip}>
          <rect x={0} y={8} width={120} height={50} />
        </clipPath>
      </defs>
      <Strip />
      <g clipPath={`url(#${clip})`}>
        {[14, 40, 66, 92, 118].map((x, index) => (
          <LargeButton key={x} x={x} top={16} size={18} index={index} />
        ))}
      </g>
      {/* The row scrolls: a scroll bar with its thumb at the start */}
      <path d="M8 64 H112" className="gp-ro-scroll-track" />
      <path d="M8 64 H62" className="gp-ro-scroll-thumb" />
    </GalleryPictureFrame>
  )
}

/** Text only: three columns of three small buttons, each with its label length. */
const TEXT_COLUMNS: readonly (readonly [x: number, labels: readonly number[]])[] = [
  [8, [20, 14, 24]],
  [44, [16, 24, 12]],
  [80, [22, 12, 18]],
]

function TextButtons() {
  return (
    <GalleryPictureFrame>
      <Strip />
      {TEXT_COLUMNS.map(([x, labels]) =>
        labels.map((width, row) => {
          const y = 18 + row * 15
          return (
            <g key={`${x}-${row}`}>
              <rect x={x} y={y} width={32} height={11} rx={2} className="gp-ro-button" />
              <Label x={x + 4 + width / 2} y={y + 4} width={width} height={3} />
            </g>
          )
        }),
      )}
    </GalleryPictureFrame>
  )
}

function IconButtons() {
  const size = 10
  return (
    <GalleryPictureFrame>
      <Strip />
      {[27, 43].map((top, row) =>
        [0, 1, 2, 3, 4, 5, 6].map((column) => {
          const x = 10 + column * 15
          const index = row * 7 + column
          return (
            <g key={index}>
              <rect x={x} y={top} width={size} height={size} rx={2} className="gp-ro-button" />
              <Icon x={x + size / 2} y={top + size / 2} size={6} index={index} />
            </g>
          )
        }),
      )}
    </GalleryPictureFrame>
  )
}

const RIBBON_BUTTONS: Readonly<Record<ToolbarDisplay, () => ReactNode>> = {
  auto: () => <AutoButtons />,
  large: () => <LargeButtons />,
  'icons-text': () => <IconsTextButtons />,
  text: () => <TextButtons />,
  icons: () => <IconButtons />,
}

/** This package's pictures by key. */
export const RIBBON_OPTION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'ribbon-show/always': () => <ShowRibbon buttons />,
  'ribbon-show/tabs': () => <ShowRibbon buttons={false} />,
  ...Object.fromEntries(
    Object.entries(RIBBON_BUTTONS).map(([display, draw]) => [`ribbon-buttons/${display}`, draw]),
  ),
}
