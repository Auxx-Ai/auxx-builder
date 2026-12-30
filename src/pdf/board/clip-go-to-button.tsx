/**
 * Go to source on the board: a small icon button over the canvas while a clip is hovered or is the
 * one selected item. It sits right after the clip's title as the painter draws it
 * (`canvas/painter.ts`: over the clip's top-left corner, only when the clip is wider than
 * `CLIP_GO_TO.titleMinWidthPx` on screen); with no title shown it sits outside the clip, above its
 * top-left corner. It follows pan, zoom and turns (the title's place is the corner of the turned
 * outline's bounds) and stays upright. A click opens the clip's source page at its region, as
 * ⌘-click (Ctrl-click off macOS) on the clip, the selection bar and the menu do.
 */
import { ExternalLink } from 'lucide-react'
import type { BoardClip, BoardPoint } from '../../board/model'
import { clipOutlines } from '../../board/geometry'
import { boundsOf } from '../../geometry/vec2'
import { IconButton } from '../../ui/components/icon-button'
import { BOARD_LOOK } from './canvas/board-look'
import { sourceModifierName } from './canvas/tools/tool'

export const CLIP_GO_TO = {
  /** The painter draws a clip's title only when the clip is wider than this (CSS px). */
  titleMinWidthPx: 60,
  /** The button's side (CSS px, `icon-xs`). */
  sizePx: 24,
  /** Space between the title's end and the button (CSS px). */
  gapPx: 4,
  /** The title's baseline above the clip's top (CSS px), as the painter draws it. */
  titleLiftPx: 3,
  label: 'Go to source',
} as const

/** The button's tooltip: "Go to source (⌘-click)" on macOS, "(Ctrl-click)" elsewhere. */
export const clipGoToTooltip = () => `${CLIP_GO_TO.label} (${sourceModifierName()}-click)`

/** The title the painter draws over a clip, or null. */
export const clipTitle = (clip: BoardClip): string | null =>
  clip.name ?? clip.source.viewRef?.title ?? null

/** Where the button goes (CSS px of the canvas: its top-left corner) and whether a title is beside it. */
export interface ClipGoToSpot {
  left: number
  top: number
  besideTitle: boolean
}

/**
 * The button's place for `clip` placed at `placement`: after its title when the painter draws one
 * (`textWidth` measures the title in the caption's font, CSS px), else above the clip's top-left
 * corner. `toScreen` maps board mm to CSS px of the canvas (Y down).
 */
export function clipGoToSpot(input: {
  clip: BoardClip
  placement: BoardClip['placement']
  pageRotationCw: number
  toScreen(p: BoardPoint): BoardPoint
  textWidth(text: string): number
}): ClipGoToSpot {
  const { clip, placement, pageRotationCw, toScreen } = input
  const screen = clipOutlines(clip.source.region, placement, pageRotationCw)
    .flat()
    .map((p) => toScreen(p))
  const box = boundsOf(screen)
  const title = clipTitle(clip)
  const size = CLIP_GO_TO.sizePx
  // The title's middle: its baseline is `titleLiftPx` above the top, the text `captionPx` tall.
  const titleMiddle = box.y - CLIP_GO_TO.titleLiftPx - BOARD_LOOK.captionPx / 2
  if (title && box.width > CLIP_GO_TO.titleMinWidthPx) {
    const width = Math.min(input.textWidth(title), box.width)
    return {
      left: box.x + width + CLIP_GO_TO.gapPx,
      top: titleMiddle - size / 2,
      besideTitle: true,
    }
  }
  return { left: box.x, top: box.y - CLIP_GO_TO.titleLiftPx - size, besideTitle: false }
}

/** Measures text in the painter's caption font (CSS px); 0 without a canvas (tests). */
export function captionTextWidth(): (text: string) => number {
  let context: CanvasRenderingContext2D | null = null
  return (text) => {
    if (!context && typeof document !== 'undefined')
      context = document.createElement('canvas').getContext('2d')
    if (!context) return 0
    context.font = `${BOARD_LOOK.captionPx}px system-ui, sans-serif`
    return context.measureText(text).width
  }
}

export function ClipGoToButton(props: {
  clip: BoardClip
  spot: ClipGoToSpot
  onOpen(clip: BoardClip): void
}) {
  const { spot } = props
  return (
    <IconButton
      label={CLIP_GO_TO.label}
      tooltip={clipGoToTooltip()}
      size="icon-xs"
      variant="outline"
      className="absolute z-10 bg-background shadow-sm"
      style={{ left: spot.left, top: spot.top }}
      data-clip-go-to={props.clip.id}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        props.onOpen(props.clip)
      }}
    >
      <ExternalLink />
    </IconButton>
  )
}
