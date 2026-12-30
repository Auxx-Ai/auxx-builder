/**
 * Gallery pictures of the rollout package `GR-C2` (gallery rollout, `GR-0` contract): Stamps (`stamp/<value>`), PDF page modes (`page-mode/<value>`), page layouts (`page-layout/<value>`), PDF appearances (`pdf-appearance/<value>`).
 * `<value>` is the option's saved value. Drawn as the pilot's pictures are: inside
 * `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`), no raster images.
 *
 * - `stamp/<PdfStandardStampId>`: `approved`, `reviewed`, `rejected`, `draft`, `for-construction`,
 *   `not-for-construction`. A stamp's frame in its meaning's theme color (good, accent, bad) with a
 *   mark and its words as bars (no text in pictures): one bar a word, as long as the word.
 * - `page-mode/<PdfPageMode>`: `single`, `continuous`, `side-by-side`, `continuous-side-by-side`.
 *   Pages in the view: the paged modes show whole pages, the continuous ones a column running off
 *   the top and bottom.
 * - `page-layout/<WorkspacePreset>`: `single`, `side-by-side`, `stacked`, `large-left`,
 *   `large-right`, `large-top`, `large-bottom`, `grid`. The window's panes, the large one stressed.
 * - `pdf-appearance/<PdfAppearancePreference>`: `follow-theme`, `original`, `dim`, `dark`. A page
 *   with a small plan and a red cloud in each look's paper and ink. These are fixed tones (they stand
 *   for the page's look, `src/pdf/appearance/tone.ts`, which does not follow the theme), as Visual
 *   style's materials are; Follow app theme is half Original, half Dark.
 *
 * Values are spelled out here: `src/ui` may not import `src/pdf`.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame, usePatternId } from './frame'

// --- Stamps ---------------------------------------------------------------------------------

type StampTone = 'good' | 'info' | 'bad'
type StampMark = 'check' | 'eye' | 'cross' | 'pencil' | 'hat' | 'no-hat'

const STAMP_FRAME = { x: 12, y: 22, width: 96, height: 36 } as const
const MARK_CENTER = { x: 30, y: 40 } as const
/** Where the word bars start, and the longest line of bars. */
const WORDS_X = 46
const WORDS_MAX = 54

/** The stamp's mark in a circle left of its words. */
function StampMarkGlyph({ mark }: { mark: StampMark }) {
  const { x, y } = MARK_CENTER
  switch (mark) {
    case 'check':
      return <path d={`M${x - 5} ${y} l3.5 4 l7 -8.5`} className="gp-stamp-mark" />
    case 'cross':
      return (
        <path d={`M${x - 4} ${y - 4} l8 8 M${x + 4} ${y - 4} l-8 8`} className="gp-stamp-mark" />
      )
    case 'eye':
      return (
        <>
          <path
            d={`M${x - 7} ${y} Q${x} ${y - 7} ${x + 7} ${y} Q${x} ${y + 7} ${x - 7} ${y} Z`}
            className="gp-stamp-mark"
          />
          <circle cx={x} cy={y} r={2} className="gp-stamp-dot" />
        </>
      )
    case 'pencil':
      return (
        <path
          d={`M${x - 5} ${y + 5} l1.2 -4 l7 -7 l2.8 2.8 l-7 7 Z M${x + 1.2} ${y - 4} l2.8 2.8`}
          className="gp-stamp-mark"
        />
      )
    case 'hat':
    case 'no-hat':
      // A hard hat: the crown, its ridge and the brim; Not for construction strikes it through.
      return (
        <>
          <path
            d={`M${x - 6} ${y + 3} Q${x - 6} ${y - 5} ${x} ${y - 5} Q${x + 6} ${y - 5} ${x + 6} ${y + 3} M${x - 8} ${y + 3} H${x + 8} M${x} ${y - 5} V${y - 1}`}
            className="gp-stamp-mark"
          />
          {mark === 'no-hat' && (
            <path d={`M${x - 7} ${y + 7} L${x + 7} ${y - 7}`} className="gp-stamp-mark" />
          )}
        </>
      )
  }
}

/**
 * A stamp: a double frame in `tone`, slightly turned as a pressed stamp is, the mark and the words
 * as bars (`lines`: each line's words by letter count).
 */
function Stamp({
  tone,
  mark,
  lines,
  dashed = false,
}: {
  tone: StampTone
  mark: StampMark
  lines: readonly (readonly number[])[]
  dashed?: boolean
}) {
  const { x, y, width, height } = STAMP_FRAME
  const two = lines.length > 1
  const letter = two ? 4.4 : 5.5
  const gap = 5
  return (
    <GalleryPictureFrame>
      <g className={`gp-stamp gp-stamp-${tone}`} transform="rotate(-6 60 40)">
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          rx={5}
          className="gp-stamp-frame"
          strokeDasharray={dashed ? '5 3' : undefined}
        />
        <rect
          x={x + 3}
          y={y + 3}
          width={width - 6}
          height={height - 6}
          rx={3}
          className="gp-stamp-inner"
        />
        <circle cx={MARK_CENTER.x} cy={MARK_CENTER.y} r={10} className="gp-stamp-badge" />
        <StampMarkGlyph mark={mark} />
        {lines.map((words, row) => {
          const lineY = two ? MARK_CENTER.y - 6 + row * 12 : MARK_CENTER.y
          let cursor = WORDS_X
          return words.map((letters, index) => {
            const start = cursor
            const length = Math.min(letters * letter, WORDS_MAX - (start - WORDS_X))
            cursor += length + gap
            return (
              <path
                key={`${row}-${index}`}
                d={`M${start} ${lineY} h${length}`}
                className={two ? 'gp-stamp-words gp-stamp-words-small' : 'gp-stamp-words'}
              />
            )
          })
        })}
      </g>
    </GalleryPictureFrame>
  )
}

/** Stamp pictures by key (`stamp/<PdfStandardStampId>`). */
const STAMP_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'stamp/approved': () => <Stamp tone="good" mark="check" lines={[[8]]} />,
  'stamp/reviewed': () => <Stamp tone="info" mark="eye" lines={[[8]]} />,
  'stamp/rejected': () => <Stamp tone="bad" mark="cross" lines={[[8]]} />,
  'stamp/draft': () => <Stamp tone="bad" mark="pencil" lines={[[5]]} dashed />,
  'stamp/for-construction': () => <Stamp tone="good" mark="hat" lines={[[3], [12]]} />,
  'stamp/not-for-construction': () => <Stamp tone="bad" mark="no-hat" lines={[[3, 3], [12]]} />,
}

// --- Page modes -----------------------------------------------------------------------------

/** A page with a few lines of content, its top left at `x`, `y`. */
function Page({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const inset = width * 0.18
  const rows = [0.2, 0.32, 0.44, 0.62, 0.74]
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={1} className="gp-page gp-edge" />
      {rows.map((at, index) => (
        <path
          key={at}
          d={`M${x + inset} ${y + height * at} H${x + width - inset - (index % 2 ? width * 0.18 : 0)}`}
          className="gp-thin"
        />
      ))}
    </g>
  )
}

/** The view the pages are shown in (the frame's box, inset). */
const VIEW = { x0: 4, x1: 116, y0: 4, y1: 76 } as const

function ViewEdge() {
  return (
    <Band x0={VIEW.x0} x1={VIEW.x1} y0={VIEW.y0} y1={VIEW.y1} className="gp-page-view gp-thin" />
  )
}

/** A short scroll bar at the view's right edge (the continuous modes). */
function ScrollBar() {
  return <path d={`M${VIEW.x1 - 5} 26 V50`} className="gp-page-scroll" />
}

const PAGE_MODE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'page-mode/single': () => (
    <GalleryPictureFrame>
      <ViewEdge />
      <Page x={44} y={10} width={32} height={60} />
    </GalleryPictureFrame>
  ),
  'page-mode/continuous': () => (
    <GalleryPictureFrame>
      <ViewEdge />
      {[-22, 22, 66].map((y) => (
        <Page key={y} x={47} y={y} width={26} height={38} />
      ))}
      <ScrollBar />
    </GalleryPictureFrame>
  ),
  'page-mode/side-by-side': () => (
    <GalleryPictureFrame>
      <ViewEdge />
      <Page x={28} y={10} width={32} height={60} />
      <Page x={61} y={10} width={32} height={60} />
    </GalleryPictureFrame>
  ),
  'page-mode/continuous-side-by-side': () => (
    <GalleryPictureFrame>
      <ViewEdge />
      {[-22, 22, 66].map((y) => (
        <g key={y}>
          <Page x={34} y={y} width={26} height={38} />
          <Page x={61} y={y} width={26} height={38} />
        </g>
      ))}
      <ScrollBar />
    </GalleryPictureFrame>
  ),
}

// --- Page layouts ---------------------------------------------------------------------------

/** The window's inside, and the gap between its panes. */
const WINDOW = { x0: 10, x1: 110, y0: 10, y1: 70 } as const
const PANE_GAP = 3

type Pane = readonly [x0: number, y0: number, x1: number, y1: number]

/** The panes of a layout as fractions of the window; with `large`, the first is the large one. */
function Layout({ panes, large = false }: { panes: readonly Pane[]; large?: boolean }) {
  const w = WINDOW.x1 - WINDOW.x0
  const h = WINDOW.y1 - WINDOW.y0
  const half = PANE_GAP / 2
  /** A pane edge at `fraction`: the window's own edges as they are, inner ones half a gap in. */
  const at = (fraction: number, from: number, size: number, low: boolean) =>
    from + fraction * size + (fraction <= 0 || fraction >= 1 ? 0 : low ? half : -half)
  return (
    <GalleryPictureFrame>
      <Band
        x0={WINDOW.x0 - 2}
        x1={WINDOW.x1 + 2}
        y0={WINDOW.y0 - 2}
        y1={WINDOW.y1 + 2}
        className="gp-window gp-edge"
      />
      {panes.map(([x0, y0, x1, y1], index) => {
        const px0 = at(x0, WINDOW.x0, w, true)
        const px1 = at(x1, WINDOW.x0, w, false)
        const py0 = at(y0, WINDOW.y0, h, true)
        const py1 = at(y1, WINDOW.y0, h, false)
        const width = px1 - px0
        const height = py1 - py0
        // A small page in each pane: each view shows a PDF.
        const pageHeight = Math.min(height * 0.6, width * 0.9)
        const pageWidth = pageHeight * 0.72
        return (
          <g key={index}>
            <rect
              x={px0}
              y={py0}
              width={width}
              height={height}
              rx={1.5}
              className={large && index === 0 ? 'gp-pane-main gp-edge' : 'gp-pane gp-edge'}
            />
            <rect
              x={px0 + (width - pageWidth) / 2}
              y={py0 + (height - pageHeight) / 2}
              width={pageWidth}
              height={pageHeight}
              className="gp-page gp-thin"
            />
          </g>
        )
      })}
    </GalleryPictureFrame>
  )
}

/** Three panes: a large one on `side`, two beside it. */
const threePanes = (side: 'left' | 'right' | 'top' | 'bottom'): Pane[] => {
  const big = 0.6
  switch (side) {
    case 'left':
      return [
        [0, 0, big, 1],
        [big, 0, 1, 0.5],
        [big, 0.5, 1, 1],
      ]
    case 'right':
      return [
        [1 - big, 0, 1, 1],
        [0, 0, 1 - big, 0.5],
        [0, 0.5, 1 - big, 1],
      ]
    case 'top':
      return [
        [0, 0, 1, big],
        [0, big, 0.5, 1],
        [0.5, big, 1, 1],
      ]
    case 'bottom':
      return [
        [0, 1 - big, 1, 1],
        [0, 0, 0.5, 1 - big],
        [0.5, 0, 1, 1 - big],
      ]
  }
}

const PAGE_LAYOUT_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'page-layout/single': () => <Layout panes={[[0, 0, 1, 1]]} />,
  'page-layout/side-by-side': () => (
    <Layout
      panes={[
        [0, 0, 0.5, 1],
        [0.5, 0, 1, 1],
      ]}
    />
  ),
  'page-layout/stacked': () => (
    <Layout
      panes={[
        [0, 0, 1, 0.5],
        [0, 0.5, 1, 1],
      ]}
    />
  ),
  'page-layout/large-left': () => <Layout panes={threePanes('left')} large />,
  'page-layout/large-right': () => <Layout panes={threePanes('right')} large />,
  'page-layout/large-top': () => <Layout panes={threePanes('top')} large />,
  'page-layout/large-bottom': () => <Layout panes={threePanes('bottom')} large />,
  'page-layout/grid': () => (
    <Layout
      panes={[
        [0, 0, 0.5, 0.5],
        [0.5, 0, 1, 0.5],
        [0, 0.5, 0.5, 1],
        [0.5, 0.5, 1, 1],
      ]}
    />
  ),
}

// --- PDF appearances ------------------------------------------------------------------------

type PageLook = 'original' | 'dim' | 'dark'

const SHEET = { x: 34, y: 8, width: 52, height: 64 } as const

/** A sheet in one look: paper, a small plan and text lines in ink, a red cloud. */
function Sheet({ look }: { look: PageLook }) {
  const { x, y, width, height } = SHEET
  return (
    <g className={`gp-sheet gp-sheet-${look}`}>
      <rect x={x} y={y} width={width} height={height} className="gp-sheet-paper" />
      <path
        d={`M${x + 8} ${y + 10} H${x + 44} V${y + 42} H${x + 8} Z M${x + 26} ${y + 10} V${y + 22} M${x + 26} ${y + 30} V${y + 42} M${x + 8} ${y + 26} H${x + 20}`}
        className="gp-sheet-ink"
      />
      <path
        d={`M${x + 8} ${y + 50} H${x + 30} M${x + 8} ${y + 55} H${x + 36} M${x + 34} ${y + 50} H${x + 44}`}
        className="gp-sheet-ink gp-sheet-ink-thin"
      />
      <path
        d={`M${x + 30} ${y + 16} q2 -3 5 -1 q3 -2 5 1 q3 1 1 4 q2 3 -1 4 q-1 3 -5 1 q-3 2 -5 -1 q-3 -1 -1 -4 q-2 -3 1 -4 Z`}
        className="gp-sheet-markup"
      />
    </g>
  )
}

function SheetEdge() {
  const { x, y, width, height } = SHEET
  return <rect x={x} y={y} width={width} height={height} className="gp-edge" />
}

/** Follow app theme: Original on the upper left, Dark on the lower right, split on the diagonal. */
function FollowTheme() {
  const clip = usePatternId('follow-theme')
  const { x, y, width, height } = SHEET
  return (
    <GalleryPictureFrame>
      <defs>
        <clipPath id={clip}>
          <path d={`M${x + width} ${y} V${y + height} H${x} Z`} />
        </clipPath>
      </defs>
      <Sheet look="original" />
      <g clipPath={`url(#${clip})`}>
        <Sheet look="dark" />
      </g>
      <path d={`M${x + width} ${y} L${x} ${y + height}`} className="gp-thin" />
      <SheetEdge />
    </GalleryPictureFrame>
  )
}

function OneLook({ look }: { look: PageLook }) {
  return (
    <GalleryPictureFrame>
      <Sheet look={look} />
      <SheetEdge />
    </GalleryPictureFrame>
  )
}

const PDF_APPEARANCE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'pdf-appearance/follow-theme': () => <FollowTheme />,
  'pdf-appearance/original': () => <OneLook look="original" />,
  'pdf-appearance/dim': () => <OneLook look="dim" />,
  'pdf-appearance/dark': () => <OneLook look="dark" />,
}

/** Every key of this file, in the header's order. */
export const PDF_VIEW_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...STAMP_PICTURES,
  ...PAGE_MODE_PICTURES,
  ...PAGE_LAYOUT_PICTURES,
  ...PDF_APPEARANCE_PICTURES,
}
