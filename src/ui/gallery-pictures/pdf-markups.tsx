/**
 * Gallery pictures of the rollout package `GR-C1` (gallery rollout, `GR-0` contract), the PDF
 * Inspector's rows and dialogs. Keys, `<value>` the option's saved value:
 *
 * - `text-markup/<value>`: `highlight`, `underline`, `strikeout` (a line of text marked).
 * - `color-mode/<value>`: `none`, `grayscale`, `black-and-white`, `colorize`, `modify` (a small
 *   landscape in each snapshot color mode).
 * - `board-type/<value>`: `floor`, `pour`, `element`, `free` (the board's layout).
 * - `link-appearance/<value>`: `hidden`, `outline`, `underline`, `highlight`; `link-hover/<value>`:
 *   `none`, `outline`, `invert` (a link over text, under the pointer for Hover).
 * - `board-line-start/<value>`, `board-line-end/<value>`: the board connector ends `none`, `arrow`,
 *   `open-arrow`, `dot`, `bar`, the shape at the line's first or last point.
 * - `perimeter-from/<value>`: `outer`, `inner`, `total` (the loops of an area with a hole counted).
 *
 * The PDF line ends and the measurement end marks have no pictures: their fields are the
 * `LineEndPopover` (ES3), a list with samples and a Size row. Note icons (13) stay a list with
 * their samples (GP8: about 8 tiles at most). The Count symbol's pictures are `GR-D`'s
 * (`count-symbol/<value>`, `takeoff-conditions.tsx`).
 *
 * The values are spelled out (`src/ui` is shared with the design app, which never imports
 * `src/pdf`); `pdf-markups.test.ts` checks them against the PDF app's lists. Drawn as the pilot's
 * pictures are: inside `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`, the
 * `GR-C1` block), no raster images, no text (words are bars).
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame } from './frame'

type Point = readonly [number, number]
const points = (pts: readonly Point[]) => pts.map(([x, y]) => `${x},${y}`).join(' ')

/** The value lists drawn (spelled out; see the header). */
export const GR_C1_VALUES = {
  'text-markup': ['highlight', 'underline', 'strikeout'],
  'color-mode': ['none', 'grayscale', 'black-and-white', 'colorize', 'modify'],
  'board-type': ['floor', 'pour', 'element', 'free'],
  'link-appearance': ['hidden', 'outline', 'underline', 'highlight'],
  'link-hover': ['none', 'outline', 'invert'],
  'board-line-start': ['none', 'arrow', 'open-arrow', 'dot', 'bar'],
  'board-line-end': ['none', 'arrow', 'open-arrow', 'dot', 'bar'],
  'perimeter-from': ['outer', 'inner', 'total'],
} as const

type Values<K extends keyof typeof GR_C1_VALUES> = (typeof GR_C1_VALUES)[K][number]

/* ---------------------------------------------------------------- Text: words as bars */

/** A line of words: each `[x0, x1]` a bar at `y`. */
function Words({ y, words, height = 7 }: { y: number; words: readonly Point[]; height?: number }) {
  return (
    <>
      {words.map(([x0, x1]) => (
        <rect
          key={x0}
          x={x0}
          y={y - height / 2}
          width={x1 - x0}
          height={height}
          rx={1.5}
          className="gp-c1-word"
        />
      ))}
    </>
  )
}

const CONTEXT_WORDS: readonly Point[] = [
  [12, 34],
  [38, 58],
  [62, 108],
]
const MARKED_WORDS: readonly Point[] = [
  [12, 26],
  [32, 58],
  [63, 86],
  [92, 108],
]
/** The marked span of the second line (its second and third words). */
const SPAN_WORDS: readonly Point[] = [
  [32, 58],
  [63, 86],
]
const SPAN = { x0: 30, x1: 88 } as const
const LINE_1 = 26
const LINE_2 = 46
const LINE_3 = 64

function TextMarkup({ variant }: { variant: Values<'text-markup'> }) {
  return (
    <GalleryPictureFrame>
      <Words y={LINE_1} words={CONTEXT_WORDS} />
      {variant === 'highlight' && (
        <rect
          x={SPAN.x0}
          y={LINE_2 - 8}
          width={SPAN.x1 - SPAN.x0}
          height={16}
          className="gp-c1-highlight"
        />
      )}
      <Words y={LINE_2} words={MARKED_WORDS} />
      {variant === 'underline' && (
        <line x1={SPAN.x0} y1={LINE_2 + 7} x2={SPAN.x1} y2={LINE_2 + 7} className="gp-c1-mark" />
      )}
      {variant === 'strikeout' && (
        <line x1={SPAN.x0} y1={LINE_2} x2={SPAN.x1} y2={LINE_2} className="gp-c1-mark" />
      )}
      <Words y={LINE_3} words={CONTEXT_WORDS.slice(0, 2)} />
    </GalleryPictureFrame>
  )
}

/* ---------------------------------------------------------------- Snapshot color modes */

/** Classes of the landscape's parts. */
interface ScenePalette {
  sky: string
  sun: string
  hill: string
  wall: string
  roof: string
  window: string
}

const COLOR: ScenePalette = {
  sky: 'gp-c1-sky',
  sun: 'gp-c1-sun',
  hill: 'gp-c1-hill',
  wall: 'gp-c1-wall',
  roof: 'gp-c1-roof',
  window: 'gp-c1-window',
}
const PALETTES: Readonly<Record<Values<'color-mode'>, ScenePalette>> = {
  none: COLOR,
  grayscale: {
    sky: 'gp-c1-gray-1',
    sun: 'gp-c1-gray-0',
    hill: 'gp-c1-gray-3',
    wall: 'gp-c1-gray-2',
    roof: 'gp-c1-gray-4',
    window: 'gp-c1-gray-1',
  },
  // Light parts white, dark parts black.
  'black-and-white': {
    sky: 'gp-c1-white',
    sun: 'gp-c1-white gp-c1-black-line',
    hill: 'gp-c1-black',
    wall: 'gp-c1-white gp-c1-black-line',
    roof: 'gp-c1-black',
    window: 'gp-c1-black',
  },
  // Black becomes the color, white stays white.
  colorize: {
    sky: 'gp-c1-tint-1',
    sun: 'gp-c1-white',
    hill: 'gp-c1-tint-3',
    wall: 'gp-c1-tint-2',
    roof: 'gp-c1-tint-4',
    window: 'gp-c1-white',
  },
  // Each source color becomes its target: the roof and the hill changed.
  modify: { ...COLOR, roof: 'gp-c1-roof-swap', hill: 'gp-c1-hill-swap' },
}

function ColorMode({ mode }: { mode: Values<'color-mode'> }) {
  const p = PALETTES[mode]
  return (
    <GalleryPictureFrame>
      <rect x={10} y={8} width={100} height={64} className={p.sky} />
      <circle cx={88} cy={24} r={8} className={p.sun} />
      <path d="M10 56 Q38 34 66 50 T110 44 V72 H10 Z" className={p.hill} />
      <rect x={30} y={42} width={24} height={18} className={p.wall} />
      <path d="M26 43 L42 30 L58 43 Z" className={p.roof} />
      <rect x={38} y={48} width={8} height={7} className={p.window} />
      <rect x={10} y={8} width={100} height={64} className="gp-outline" />
    </GalleryPictureFrame>
  )
}

/* ---------------------------------------------------------------- Board types */

const BOARD = { x: 8, y: 8, width: 104, height: 64 } as const

function Board({ children, empty = false }: { children?: ReactNode; empty?: boolean }) {
  return (
    <GalleryPictureFrame>
      <rect
        x={BOARD.x}
        y={BOARD.y}
        width={BOARD.width}
        height={BOARD.height}
        rx={2}
        className={empty ? 'gp-c1-board gp-c1-board-empty' : 'gp-c1-board'}
      />
      {children}
    </GalleryPictureFrame>
  )
}

function BoardType({ type }: { type: Values<'board-type'> }) {
  switch (type) {
    case 'floor':
      // A level's whole plan: the outline and its partitions.
      return (
        <Board>
          <path
            d="M24 18 H96 V62 H24 Z M52 18 V46 M52 54 V62 M52 38 H74 M82 38 H96"
            className="gp-c1-plan-wall"
          />
        </Board>
      )
    case 'pour':
      // The plan clipped to one zone with a margin: the zone shaded, the plan cut at the clip.
      return (
        <Board>
          <rect x={18} y={16} width={60} height={48} className="gp-c1-clip" />
          <path d="M26 24 H78 M26 24 V56 H78 M52 24 V42 M52 50 V56" className="gp-c1-plan-wall" />
          <rect x={24} y={22} width={46} height={36} className="gp-takeoff-area" />
        </Board>
      )
    case 'element':
      // One hard item (a core wall) with its mark.
      return (
        <Board>
          <path d="M36 22 H70 V30 H44 V60 H36 Z" className="gp-poche gp-edge" />
          <line x1={70} y1={30} x2={82} y2={42} className="gp-thin" />
          <circle cx={86} cy={46} r={6} className="gp-c1-board gp-edge" />
        </Board>
      )
    case 'free':
      return (
        <Board empty>
          <path d="M60 32 V48 M52 40 H68" className="gp-c1-plus" />
        </Board>
      )
  }
}

/* ---------------------------------------------------------------- Links */

/** The link's box over the second line's span. */
const LINK = { x: 28, y: LINE_2 - 9, width: 62, height: 18 } as const

/** A mouse pointer with its tip at `(x, y)`. */
function Pointer({ x, y }: { x: number; y: number }) {
  const pts: Point[] = [
    [x, y],
    [x, y + 16],
    [x + 4, y + 12],
    [x + 7, y + 19],
    [x + 10, y + 17.5],
    [x + 7, y + 11],
    [x + 12, y + 11],
  ]
  return <polygon points={points(pts)} className="gp-c1-pointer" />
}

function LinkText({ children }: { children?: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <Words y={LINE_1} words={CONTEXT_WORDS} />
      {children}
      <Words y={LINE_3} words={CONTEXT_WORDS.slice(0, 2)} />
    </GalleryPictureFrame>
  )
}

function LinkAppearance({ look }: { look: Values<'link-appearance'> }) {
  return (
    <LinkText>
      {look === 'highlight' && <rect {...LINK} className="gp-c1-link-fill" />}
      <Words y={LINE_2} words={MARKED_WORDS} />
      {look === 'hidden' && <rect {...LINK} className="gp-c1-link-hidden" />}
      {look === 'outline' && <rect {...LINK} className="gp-c1-link-line" />}
      {look === 'underline' && (
        <line
          x1={LINK.x}
          y1={LINK.y + LINK.height}
          x2={LINK.x + LINK.width}
          y2={LINK.y + LINK.height}
          className="gp-c1-link-line"
        />
      )}
    </LinkText>
  )
}

function LinkHover({ hover }: { hover: Values<'link-hover'> }) {
  return (
    <LinkText>
      {hover === 'invert' && <rect {...LINK} className="gp-c1-invert" />}
      <Words
        y={LINE_2}
        words={hover === 'invert' ? [MARKED_WORDS[0]!, MARKED_WORDS[3]!] : MARKED_WORDS}
      />
      {hover === 'invert' && (
        <g className="gp-c1-inverted">
          <Words y={LINE_2} words={SPAN_WORDS} />
        </g>
      )}
      {hover === 'outline' && <rect {...LINK} className="gp-c1-link-line" />}
      <Pointer x={70} y={LINE_2 - 2} />
    </LinkText>
  )
}

/* ---------------------------------------------------------------- Board connector ends */

const LINE = { from: 16, to: 104, y: 40 } as const
/** An arrow's length and half width. */
const ARROW = { length: 16, half: 7 } as const

type EndShape = 'none' | 'open' | 'closed' | 'circle' | 'bar'

/** The shape `end` at the tip `x` of the line, pointing out along `dir` (+1 right, -1 left). */
function EndAt({ end, x, y, dir }: { end: EndShape; x: number; y: number; dir: 1 | -1 }) {
  const back = x - dir * ARROW.length
  const arrow = points([
    [back, y - ARROW.half],
    [x, y],
    [back, y + ARROW.half],
  ])
  switch (end) {
    case 'none':
      return null
    case 'open':
      return <polyline points={arrow} className="gp-c1-end-line" />
    case 'closed':
      return <polygon points={arrow} className="gp-c1-end-fill" />
    case 'circle':
      return <circle cx={x} cy={y} r={6} className="gp-c1-end-fill" />
    case 'bar':
      return <line x1={x} y1={y - 9} x2={x} y2={y + 9} className="gp-c1-end-line" />
  }
}

/** A line with `end` at its first (`start`) or last point. */
function LineEnd({ end, side }: { end: EndShape; side: 'start' | 'end' }) {
  const dir = side === 'end' ? 1 : -1
  const tip = side === 'end' ? LINE.to : LINE.from
  // A closed arrow's line stops at its base so the tip stays sharp.
  const stop = end === 'closed' ? tip - dir * ARROW.length : tip
  const [x1, x2] = side === 'end' ? [LINE.from, stop] : [stop, LINE.to]
  return (
    <GalleryPictureFrame>
      <line x1={x1} y1={LINE.y} x2={x2} y2={LINE.y} className="gp-c1-line" />
      <EndAt end={end} x={tip} y={LINE.y} dir={dir} />
    </GalleryPictureFrame>
  )
}

/** A board connector end as the PDF shape it draws like. */
const BOARD_END_SHAPES: Readonly<Record<Values<'board-line-end'>, EndShape>> = {
  none: 'none',
  arrow: 'closed',
  'open-arrow': 'open',
  dot: 'circle',
  bar: 'bar',
}

/* ---------------------------------------------------------------- Perimeter from */

const OUTER: readonly Point[] = [
  [14, 14],
  [106, 14],
  [106, 66],
  [14, 66],
]
const INNER: readonly Point[] = [
  [52, 30],
  [86, 30],
  [86, 52],
  [52, 52],
]
const ring = (pts: readonly Point[]) => `M${pts.map(([x, y]) => `${x} ${y}`).join(' L')} Z`

function PerimeterFrom({ from }: { from: Values<'perimeter-from'> }) {
  const outer = from !== 'inner'
  const inner = from !== 'outer'
  return (
    <GalleryPictureFrame>
      <path d={`${ring(OUTER)} ${ring(INNER)}`} fillRule="evenodd" className="gp-c1-area" />
      <path d={ring(OUTER)} className={outer ? 'gp-c1-counted' : 'gp-outline'} />
      <path d={ring(INNER)} className={inner ? 'gp-c1-counted' : 'gp-outline'} />
    </GalleryPictureFrame>
  )
}

/* ---------------------------------------------------------------- The registry */

/** `prefix/<value>` → the drawing of `value`, for every value of the list `prefix`. */
function keyed<K extends keyof typeof GR_C1_VALUES>(
  prefix: K,
  draw: (value: Values<K>) => ReactNode,
): Record<string, () => ReactNode> {
  return Object.fromEntries(
    (GR_C1_VALUES[prefix] as readonly Values<K>[]).map((value) => [
      `${prefix}/${value}`,
      () => draw(value),
    ]),
  )
}

export const PDF_MARKUP_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...keyed('text-markup', (variant) => <TextMarkup variant={variant} />),
  ...keyed('color-mode', (mode) => <ColorMode mode={mode} />),
  ...keyed('board-type', (type) => <BoardType type={type} />),
  ...keyed('link-appearance', (look) => <LinkAppearance look={look} />),
  ...keyed('link-hover', (hover) => <LinkHover hover={hover} />),
  ...keyed('board-line-start', (end) => <LineEnd end={BOARD_END_SHAPES[end]} side="start" />),
  ...keyed('board-line-end', (end) => <LineEnd end={BOARD_END_SHAPES[end]} side="end" />),
  ...keyed('perimeter-from', (from) => <PerimeterFrom from={from} />),
}
