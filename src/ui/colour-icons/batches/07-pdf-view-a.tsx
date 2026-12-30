import type { ReactNode } from 'react'
import { Arrow, Bars, c, type IconDrawings, type IconDrawing, R, solid } from '../kit'

/**
 * The PDF View tab. Layouts are one slate frame with view panes, the active view blue. Page modes
 * are PDF pages (red band) in a light viewer, cut off where they scroll on. Panels are a window with
 * a title bar and the panel in blue. The appearances and the show toggles are in the -b file.
 */

const WHITE = c('paper', 0)
type Rect = readonly [x: number, y: number, w: number, h: number]

/* ------------------------------------------------------------------ layouts */

/** The panes of a layout, the active view first. Corners are whole units; the frame shows between. */
const layout = (lg: readonly Rect[], sm: readonly Rect[]): IconDrawing => ({
  lg: () => (
    <>
      <R x={1.5} y={1.5} w={29} h={29} r={2} hue="slate" tone={3} />
      {lg.map(([x, y, w, h], i) => (
        <g key={`${x}-${y}`}>
          <rect x={x} y={y} width={w} height={h} fill={i ? c('paper', 1) : c('blue', 1)} />
          <rect x={x} y={y} width={w} height={3} fill={i ? c('slate') : c('blue')} />
        </g>
      ))}
    </>
  ),
  sm: () => (
    <>
      <R x={0.5} y={0.5} w={15} h={15} r={1} hue="slate" tone={3} />
      {sm.map(([x, y, w, h], i) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={w}
          height={h}
          fill={i ? c('paper', 1) : c('blue', 1)}
        />
      ))}
    </>
  ),
})

/* ------------------------------------------------------------------ page modes */

/** The light viewer the pages lie in; its edge is drawn again over the pages that run past it. */
function Viewer({ small, children }: { small?: boolean; children: ReactNode }) {
  const box = small
    ? { x: 0.5, y: 0.5, width: 15, height: 15, rx: 1 }
    : { x: 1.5, y: 1.5, width: 29, height: 29, rx: 2 }
  return (
    <>
      <rect {...box} fill={c('slate')} />
      {children}
      <rect {...box} stroke={c('slate', 'e')} />
    </>
  )
}
/** A page from y0 to y1 with its red band; without a head it is the end of the page above. */
function Page({
  x,
  y,
  w,
  h,
  head = true,
  small,
}: {
  x: number
  y: number
  w: number
  h: number
  head?: boolean
  small?: boolean
}) {
  const band = small ? 2 : 4
  const top = head ? y + band + (small ? 1.5 : 4) : y + 3
  const step = small ? 2 : 4
  const pad = small ? 1 : 2.5
  const rows = Array.from({ length: 8 }, (_, i) => top + i * step).filter(
    (r) => r < y + h - (small ? 1 : 2),
  )
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={c('paper', 1)} />
      {head && <rect x={x} y={y} width={w} height={band} fill={c('red')} />}
      <Bars
        color={c('slate')}
        rows={rows.map((r, i) => [
          x + pad,
          r,
          (w - 2 * pad) * (i === rows.length - 1 && h > 9 ? 0.6 : 1),
        ])}
      />
      {!small && <rect x={x} y={y} width={w} height={h} stroke={c('paper', 'e')} />}
    </g>
  )
}

/* ------------------------------------------------------------------ panels */

/** The app window: a slate title bar over the document, whose page is at `page`. */
function Win({ small, page, children }: { small?: boolean; page?: Rect; children: ReactNode }) {
  if (small)
    return (
      <>
        <R x={0.5} y={0.5} w={15} h={15} r={1} hue="paper" tone={1} stroke="none" />
        <rect x={1} y={1} width={14} height={3} fill={c('slate', 3)} />
        {children}
        <rect x={0.5} y={0.5} width={15} height={15} rx={1} stroke={c('slate', 'e')} />
      </>
    )
  return (
    <>
      <rect x={1.5} y={1.5} width={29} height={29} rx={1.5} fill={c('slate', 1)} />
      <path d="M1.5 7.5 V3 Q1.5 1.5 3 1.5 H29 Q30.5 1.5 30.5 3 V7.5 Z" {...solid('slate', 3)} />
      <path d="M22.5 4.5 h0 M25 4.5 h0 M27.5 4.5 h0" stroke={c('slate', 0)} strokeWidth={1.5} />
      {page && <PageText r={page} />}
      {children}
      <rect x={1.5} y={1.5} width={29} height={29} rx={1.5} stroke={c('slate', 'e')} />
    </>
  )
}
/** The document's page: paper with gray text. */
function PageText({ r: [x, y, w, h] }: { r: Rect }) {
  const rows = Array.from({ length: 8 }, (_, i) => y + 4 + i * 4).filter((r) => r < y + h - 2)
  return (
    <g>
      <R x={x} y={y} w={w} h={h} hue="paper" tone={1} />
      <Bars
        color={c('slate')}
        rows={rows.map((r, i) => [x + 2.5, r, (w - 5) * (i === rows.length - 1 ? 0.6 : 1)])}
      />
    </g>
  )
}
const Pane = ({ r: [x, y, w, h] }: { r: Rect }) => <R x={x} y={y} w={w} h={h} hue="blue" tone={2} />
const Tiles = ({ at }: { at: readonly (readonly [...Rect, string?])[] }) => (
  <>
    {at.map(([x, y, w, h, fill = WHITE]) => (
      <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} fill={fill} />
    ))}
  </>
)

export const ICONS: IconDrawings = {
  'layout-single': layout([[4, 4, 24, 24]], [[2, 2, 12, 12]]),
  'layout-two-side': layout(
    [
      [4, 4, 11, 24],
      [17, 4, 11, 24],
    ],
    [
      [2, 2, 5, 12],
      [9, 2, 5, 12],
    ],
  ),
  'layout-two-stacked': layout(
    [
      [4, 4, 24, 11],
      [4, 17, 24, 11],
    ],
    [
      [2, 2, 12, 5],
      [2, 9, 12, 5],
    ],
  ),
  'layout-three-left': layout(
    [
      [4, 4, 13, 24],
      [19, 4, 9, 11],
      [19, 17, 9, 11],
    ],
    [
      [2, 2, 6, 12],
      [10, 2, 4, 5],
      [10, 9, 4, 5],
    ],
  ),
  'layout-three-right': layout(
    [
      [15, 4, 13, 24],
      [4, 4, 9, 11],
      [4, 17, 9, 11],
    ],
    [
      [8, 2, 6, 12],
      [2, 2, 4, 5],
      [2, 9, 4, 5],
    ],
  ),
  'layout-three-top': layout(
    [
      [4, 4, 24, 13],
      [4, 19, 11, 9],
      [17, 19, 11, 9],
    ],
    [
      [2, 2, 12, 6],
      [2, 10, 5, 4],
      [9, 10, 5, 4],
    ],
  ),
  'layout-three-bottom': layout(
    [
      [4, 15, 24, 13],
      [4, 4, 11, 9],
      [17, 4, 11, 9],
    ],
    [
      [2, 8, 12, 6],
      [2, 2, 5, 4],
      [9, 2, 5, 4],
    ],
  ),
  'layout-four': layout(
    [
      [4, 4, 11, 11],
      [17, 4, 11, 11],
      [4, 17, 11, 11],
      [17, 17, 11, 11],
    ],
    [
      [2, 2, 5, 5],
      [9, 2, 5, 5],
      [2, 9, 5, 5],
      [9, 9, 5, 5],
    ],
  ),

  'page-single': {
    lg: () => (
      <Viewer>
        <Page x={7.5} y={4.5} w={17} h={23} />
      </Viewer>
    ),
    sm: () => (
      <Viewer small>
        <Page small x={4} y={2} w={8} h={12} />
      </Viewer>
    ),
  },
  'page-continuous': {
    lg: () => (
      <Viewer>
        <Page x={4.5} y={1.5} w={15} h={11} head={false} />
        <Page x={4.5} y={15.5} w={15} h={15} />
        <Arrow from={[25, 6]} to={[25, 26]} />
      </Viewer>
    ),
    sm: () => (
      <Viewer small>
        <Page small x={2} y={1} w={7} h={5} head={false} />
        <Page small x={2} y={8} w={7} h={7} />
        <Arrow from={[12, 3]} to={[12, 13]} w={2} head={4} />
      </Viewer>
    ),
  },
  'page-side-by-side': {
    lg: () => (
      <Viewer>
        <Page x={3.5} y={4.5} w={11} h={23} />
        <Page x={17.5} y={4.5} w={11} h={23} />
      </Viewer>
    ),
    sm: () => (
      <Viewer small>
        <Page small x={2} y={2} w={5} h={12} />
        <Page small x={9} y={2} w={5} h={12} />
      </Viewer>
    ),
  },
  'page-continuous-side': {
    lg: () => (
      <Viewer>
        <Page x={3.5} y={1.5} w={8} h={11} head={false} />
        <Page x={20.5} y={1.5} w={8} h={11} head={false} />
        <Page x={3.5} y={15.5} w={8} h={15} />
        <Page x={20.5} y={15.5} w={8} h={15} />
        <Arrow from={[16, 6]} to={[16, 26]} />
      </Viewer>
    ),
    sm: () => (
      <Viewer small>
        <Page small x={1} y={1} w={4} h={5} head={false} />
        <Page small x={11} y={1} w={4} h={5} head={false} />
        <Page small x={1} y={8} w={4} h={7} />
        <Page small x={11} y={8} w={4} h={7} />
        <Arrow from={[8, 3]} to={[8, 13]} w={2} head={4} />
      </Viewer>
    ),
  },

  'panel-comments': {
    lg: () => (
      <Win page={[4.5, 10.5, 10, 17]}>
        <Pane r={[17.5, 7.5, 13, 23]} />
        <path d="M19.5 10 H28.5 V16 H24 L21.5 18.5 V16 H19.5 Z" fill={WHITE} />
        <path d="M19.5 20 H28.5 V26 H26.5 V28.5 L24 26 H19.5 Z" fill={c('blue', 1)} />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={7} y={4} width={8} height={11} fill={c('blue')} />
        <path d="M8 6 H14 V11 H11.5 L9 13.5 V11 H8 Z" fill={WHITE} />
      </Win>
    ),
  },
  'panel-drawing-index': {
    lg: () => (
      <Win page={[17.5, 10.5, 10, 17]}>
        <Pane r={[1.5, 7.5, 13, 23]} />
        <Tiles
          at={[
            [4, 10, 8, 5],
            [4, 17, 8, 5, c('blue', 1)],
            [4, 24, 8, 5, c('blue', 1)],
          ]}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={1} y={4} width={7} height={11} fill={c('blue')} />
        <Tiles
          at={[
            [2, 5, 5, 4],
            [2, 10, 5, 4],
          ]}
        />
      </Win>
    ),
  },
  'panel-markups-list': {
    lg: () => (
      <Win page={[4.5, 10.5, 9, 17]}>
        <Pane r={[16.5, 7.5, 14, 23]} />
        <Tiles
          at={[10, 15, 20, 25].flatMap(
            (y, i) =>
              [
                [18.5, y, 3, 3, [c('red', 1), c('gold', 1), c('green', 1), c('red', 1)][i]!],
                [23, y + 0.5, 5.5, 2],
              ] as const,
          )}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={7} y={4} width={8} height={11} fill={c('blue')} />
        <Tiles
          at={[
            [8, 5, 2, 2, c('red', 1)],
            [11, 5, 3, 2],
            [8, 8, 2, 2, c('gold', 1)],
            [11, 8, 3, 2],
            [8, 11, 2, 2, c('green', 1)],
            [11, 11, 3, 2],
          ]}
        />
      </Win>
    ),
  },
  'panel-sheet-bar': {
    lg: () => (
      <Win page={[5.5, 9.5, 21, 11]}>
        <Pane r={[1.5, 22.5, 29, 8]} />
        <Tiles
          at={[
            [4, 23, 7, 5],
            [12.5, 23, 7, 5, c('blue', 1)],
            [21, 23, 7, 5, c('blue', 1)],
          ]}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={1} y={10} width={14} height={5} fill={c('blue')} />
        <Tiles
          at={[
            [2, 11, 3, 3],
            [6, 11, 3, 3, c('blue', 1)],
            [10, 11, 3, 3, c('blue', 1)],
          ]}
        />
      </Win>
    ),
  },
  'panel-tool-chest': {
    lg: () => (
      <Win page={[4.5, 10.5, 9, 17]}>
        <Pane r={[16.5, 7.5, 14, 23]} />
        <Tiles
          at={[
            [19, 10, 4, 4],
            [24.5, 10, 4, 4, c('gold', 1)],
            [19, 16.5, 4, 4, c('green', 1)],
            [24.5, 16.5, 4, 4],
            [19, 23, 4, 4],
            [24.5, 23, 4, 4, c('red', 1)],
          ]}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={7} y={4} width={8} height={11} fill={c('blue')} />
        <Tiles
          at={[
            [8, 6, 2, 3],
            [12, 6, 2, 3, c('gold', 1)],
            [8, 11, 2, 3, c('green', 1)],
            [12, 11, 2, 3],
          ]}
        />
      </Win>
    ),
  },
  'panel-sidebar': {
    lg: () => (
      <Win page={[16.5, 10.5, 11, 17]}>
        <Pane r={[1.5, 7.5, 12, 23]} />
        <Bars
          color={WHITE}
          rows={[
            [4, 12, 7],
            [4, 16, 5],
            [4, 20, 7],
            [4, 24, 5],
          ]}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={1} y={4} width={6} height={11} fill={c('blue')} />
        <Bars
          color={WHITE}
          rows={[
            [2, 6.5, 4],
            [2, 9.5, 3],
            [2, 12.5, 4],
          ]}
        />
      </Win>
    ),
  },
  'panel-bottom': {
    lg: () => (
      <Win page={[8.5, 9.5, 15, 7]}>
        <Pane r={[1.5, 18.5, 29, 12]} />
        <Bars
          color={WHITE}
          rows={[
            [4.5, 22.5, 23],
            [4.5, 26.5, 15],
          ]}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={1} y={8} width={14} height={7} fill={c('blue')} />
        <Bars
          color={WHITE}
          rows={[
            [3, 10.5, 10],
            [3, 12.5, 6],
          ]}
        />
      </Win>
    ),
  },
  'navigator-page': {
    lg: () => (
      <Win>
        <PageText r={[4.5, 10.5, 23, 17]} />
        <R x={14.5} y={15.5} w={16} h={15} hue="blue" />
        <rect x={17} y={18} width={11} height={10} fill={WHITE} />
        <rect
          x={18.75}
          y={19.75}
          width={5.5}
          height={4.5}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
      </Win>
    ),
    sm: () => (
      <Win small>
        <rect x={6} y={7} width={9} height={8} fill={c('blue')} />
        <rect x={8} y={9} width={5} height={4} fill={WHITE} />
      </Win>
    ),
  },
}
