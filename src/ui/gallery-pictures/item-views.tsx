/**
 * The View menu's pictures (`ItemViewGalleries`, the type dialogs' and pickers' View button):
 * hand-drawn SVGs in `GalleryPictureFrame`, theme colors, no text. A miniature list panel:
 *
 * - `item-view-mode/<ItemViewMode>`: Compact list, small icons beside names; List, a preview box
 *   beside each name with a muted count at the end; Icons, a grid of preview tiles with captions.
 * - `item-view-size/<list | icons>/<ItemViewSize>`: the same panel at Tiny, Small, Medium and Large,
 *   drawn as List rows or Icons tiles (the menu shows the current mode's), so the boxes grow.
 *
 * Each preview box holds a glyph (square, circle, triangle in turn) so the boxes read as samples.
 * Shared classes come from gallery-pictures.css; this package's own go in item-views.css.
 */
import type { ReactNode } from 'react'
import type { ItemViewMode, ItemViewSize } from '../components/item-view-model'
import { GalleryPictureFrame } from './frame'
import './item-views.css'

const PANEL = { x0: 5, x1: 115, y0: 5, y1: 75 } as const
const INSET = 5

/** A glyph of `size` centered at `x`, `y`; `index` varies it so the boxes read as samples. */
function Glyph({ x, y, size, index }: { x: number; y: number; size: number; index: number }) {
  const half = size / 2
  switch (index % 3) {
    case 0:
      return <rect x={x - half} y={y - half} width={size} height={size} className="gp-iv-glyph" />
    case 1:
      return <circle cx={x} cy={y} r={half} className="gp-iv-glyph" />
    default:
      return (
        <path
          d={`M${x} ${y - half} L${x + half} ${y + half} H${x - half} Z`}
          className="gp-iv-glyph"
        />
      )
  }
}

/** A preview box at `x`, `y` with a glyph in it. */
function Box({ x, y, w, h, index }: { x: number; y: number; w: number; h: number; index: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={Math.min(1.5, h / 6)} className="gp-iv-box" />
      <Glyph x={x + w / 2} y={y + h / 2} size={Math.min(w, h) * 0.55} index={index} />
    </g>
  )
}

/** A label as a bar from `x`, centered on `y`. */
const Bar = ({
  x,
  y,
  w,
  h = 2.4,
  muted = false,
}: {
  x: number
  y: number
  w: number
  h?: number
  muted?: boolean
}) => (
  <rect
    x={x}
    y={y - h / 2}
    width={w}
    height={h}
    rx={h / 2}
    className={muted ? 'gp-iv-end' : 'gp-iv-label'}
  />
)

/** The names' widths in turn, so the rows read as different items. */
const NAME_WIDTHS = [34, 26, 40, 30, 22, 36, 28]

function Panel({ children }: { children: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <rect
        x={PANEL.x0}
        y={PANEL.y0}
        width={PANEL.x1 - PANEL.x0}
        height={PANEL.y1 - PANEL.y0}
        rx={3}
        className="gp-iv-panel"
      />
      {children}
    </GalleryPictureFrame>
  )
}

/** Compact list: small square icons beside names, tight rows. */
function CompactRows() {
  const pitch = 8.5
  const rows: ReactNode[] = []
  for (let i = 0, y = PANEL.y0 + INSET + 2.5; y + 2.5 <= PANEL.y1 - INSET; i++, y += pitch)
    rows.push(
      <g key={i}>
        <rect x={PANEL.x0 + INSET} y={y - 2.5} width={5} height={5} rx={1} className="gp-iv-icon" />
        <Bar x={PANEL.x0 + INSET + 9} y={y} w={NAME_WIDTHS[i % NAME_WIDTHS.length]} />
      </g>,
    )
  return <>{rows}</>
}

/** List rows with a preview box of `w` × `h`, as many as fit. */
function ListRows({ w, h }: { w: number; h: number }) {
  const gap = Math.max(2, h * 0.25)
  const bar = Math.max(2.2, Math.min(3.4, h * 0.22))
  const rows: ReactNode[] = []
  for (let i = 0, y = PANEL.y0 + INSET; y + h <= PANEL.y1 - INSET + 0.01; i++, y += h + gap) {
    const mid = y + h / 2
    const nameX = PANEL.x0 + INSET + w + 4
    rows.push(
      <g key={i}>
        <Box x={PANEL.x0 + INSET} y={y} w={w} h={h} index={i} />
        <Bar
          x={nameX}
          y={mid}
          w={Math.min(NAME_WIDTHS[i % NAME_WIDTHS.length], PANEL.x1 - INSET - 14 - nameX)}
          h={bar}
        />
        <Bar x={PANEL.x1 - INSET - 10} y={mid} w={10} h={bar * 0.8} muted />
      </g>,
    )
  }
  return <>{rows}</>
}

/** Icons tiles with a square box of `edge`, centered, as many as fit. */
function TileGrid({ edge }: { edge: number }) {
  const gap = Math.max(3, edge * 0.2)
  const caption = Math.max(2, edge * 0.12)
  const tileH = edge + 2 + caption
  const width = PANEL.x1 - PANEL.x0 - 2 * INSET
  const height = PANEL.y1 - PANEL.y0 - 2 * INSET
  const cols = Math.max(1, Math.floor((width + gap) / (edge + gap)))
  const rows = Math.max(1, Math.floor((height + gap) / (tileH + gap)))
  const left = PANEL.x0 + INSET + (width - (cols * edge + (cols - 1) * gap)) / 2
  const tiles: ReactNode[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = left + c * (edge + gap)
      const y = PANEL.y0 + INSET + r * (tileH + gap)
      const index = r * cols + c
      tiles.push(
        <g key={index}>
          <Box x={x} y={y} w={edge} h={edge} index={index} />
          <Bar x={x + edge * 0.15} y={y + edge + 2 + caption / 2} w={edge * 0.7} h={caption} />
        </g>,
      )
    }
  return <>{tiles}</>
}

/** A List row's box per size, in picture units (the 44×28 … 132×85 px boxes, scaled down). */
const LIST_BOX: Readonly<Record<ItemViewSize, { w: number; h: number }>> = {
  tiny: { w: 12, h: 7.5 },
  small: { w: 18, h: 11.5 },
  medium: { w: 25, h: 16 },
  large: { w: 36, h: 23 },
}
/** An Icons tile's box edge per size, in picture units. */
const TILE_EDGE: Readonly<Record<ItemViewSize, number>> = {
  tiny: 11,
  small: 15,
  medium: 21,
  large: 28,
}

const MODE_PICTURES: Record<ItemViewMode, () => ReactNode> = {
  compact: () => (
    <Panel>
      <CompactRows />
    </Panel>
  ),
  list: () => (
    <Panel>
      <ListRows {...LIST_BOX.small} />
    </Panel>
  ),
  icons: () => (
    <Panel>
      <TileGrid edge={TILE_EDGE.medium} />
    </Panel>
  ),
}

const SIZES: readonly ItemViewSize[] = ['tiny', 'small', 'medium', 'large']

export const ITEM_VIEW_PICTURES: Readonly<Record<string, () => ReactNode>> = Object.fromEntries([
  ...Object.entries(MODE_PICTURES).map(([mode, draw]) => [`item-view-mode/${mode}`, draw]),
  ...SIZES.flatMap((size) => [
    [
      `item-view-size/list/${size}`,
      () => (
        <Panel>
          <ListRows {...LIST_BOX[size]} />
        </Panel>
      ),
    ],
    [
      `item-view-size/icons/${size}`,
      () => (
        <Panel>
          <TileGrid edge={TILE_EDGE[size]} />
        </Panel>
      ),
    ],
  ]),
])
