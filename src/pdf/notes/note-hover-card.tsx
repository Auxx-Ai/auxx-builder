/**
 * The hover card of notes on the page (text markups' notes): after `PDF_NOTE_HOVER.delayMs` over a
 * note's icon (or a highlight, underline or strikeout with a note) a read-only card shows beside it
 * at screen size, and goes when the pointer leaves. The pane mounts `usePdfNoteHover`'s `bridge` in
 * the page view's tool slot (it reads the scene and the pointer) and its `card` anywhere
 * (portalled, fixed in the window).
 */
import { MessageSquare } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { PDF_NOTE_HOVER } from '../../config/pdf-policy'
import { usePortalContainer } from '../../ui/components/portal-container'
import { RichTextView } from '../../ui/rich-text-view'
import { type ClientRect, linkClientRect } from '../interaction/link-hover'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { linkPreviewPlacement } from '../links/preview/preview-model'
import type { PdfMarkup } from '../model/markup'
import {
  hoveredNoteMarkup,
  hoverNoteOf,
  noteCardCommentsLabel,
  noteCardOf,
  noteHoverPointer,
} from './note-hover'

/** The card asked for: the markup and its box on screen, client px. */
interface NoteHoverShown {
  markupId: string
  pageId: string
  rect: ClientRect
}

export interface PdfNoteHoverOptions {
  /** The pane's markups as drawn (hidden ones left out). */
  markups: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
  /** Dimmed markups: never picked, so no card. */
  dimmedMarkupIds?: ReadonlySet<string> | null
  /** Cards may show (`noteHoverAllowed`). */
  enabled: boolean
}

/** The hover card's parts: the scene `bridge` (tool slot) and the `card` layer. */
export function usePdfNoteHover(options: PdfNoteHoverOptions): {
  bridge: ReactNode
  card: ReactNode
} {
  const { markups, hiddenLayerIds, dimmedMarkupIds, enabled } = options
  const [shown, setShown] = useState<NoteHoverShown | null>(null)
  useEffect(() => {
    if (!enabled) setShown(null)
  }, [enabled])
  const picked = useMemo(
    () => (dimmedMarkupIds?.size ? markups.filter((m) => !dimmedMarkupIds.has(m.id)) : markups),
    [markups, dimmedMarkupIds],
  )
  const bridge = enabled ? (
    <NoteHoverBridge markups={picked} hiddenLayerIds={hiddenLayerIds} onShow={setShown} />
  ) : null
  // The card follows the live markup: gone, or its popup opened (a click), it closes.
  const markup = shown ? picked.find((m) => m.id === shown.markupId) : undefined
  const note = markup ? hoverNoteOf(markup) : null
  const card =
    enabled && shown && markup && note && !note.popup.open ? (
      <NoteHoverCard markup={markup} rect={shown.rect} />
    ) : null
  return { bridge, card }
}

const sameShown = (a: NoteHoverShown | null, b: NoteHoverShown | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.markupId === b.markupId &&
    a.pageId === b.pageId &&
    a.rect.left === b.rect.left &&
    a.rect.top === b.rect.top &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height)

/** In the page view's canvas: the note under the pointer, after the delay, and its box on screen. */
function NoteHoverBridge(props: {
  markups: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
  onShow(shown: NoteHoverShown | null): void
}) {
  const scene = usePdfPageScene()
  const { markups, hiddenLayerIds, onShow } = props
  const pickable = useMemo(
    () => ({ byPage: markupsByPage(markups), hiddenLayerIds }),
    [markups, hiddenLayerIds],
  )
  const latest = useRef({ scene, pickable })
  latest.current = { scene, pickable }
  // The note shown, once the pointer has rested on it for the delay.
  const [target, setTarget] = useState<{ markupId: string; pageId: string } | null>(null)
  const { canvas } = scene

  useEffect(() => {
    let hovered: string | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const set = (next: { markupId: string; pageId: string } | null) => {
      const key = next ? `${next.pageId}|${next.markupId}` : null
      if (key === hovered) return
      hovered = key
      if (timer) clearTimeout(timer)
      timer = null
      setTarget(null)
      if (next) timer = setTimeout(() => setTarget(next), PDF_NOTE_HOVER.delayMs)
    }
    const move = (event: PointerEvent) => {
      if (!noteHoverPointer(event)) return set(null)
      const { scene: now, pickable: picks } = latest.current
      const candidates = markupCandidatesAt(now.stack, picks, now.toStack(event), now.mmPerPixel)
      const markup = hoveredNoteMarkup(candidates, (id, pageId) =>
        picks.byPage.get(pageId)?.find((m) => m.id === id),
      )
      set(markup ? { markupId: markup.id, pageId: markup.pageId } : null)
    }
    const leave = () => set(null)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointerdown', leave)
    canvas.addEventListener('wheel', leave, { passive: true })
    return () => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointerdown', leave)
      canvas.removeEventListener('wheel', leave)
      if (timer) clearTimeout(timer)
    }
  }, [canvas])

  // The box on screen, again as the view moves.
  const last = useRef<NoteHoverShown | null>(null)
  useLayoutEffect(() => {
    const rect = target
      ? linkClientRect(
          { stack: scene.stack, camera: scene.camera, size: scene.size, pickable },
          canvas.getBoundingClientRect(),
          target.markupId,
          target.pageId,
        )
      : null
    const next = target && rect ? { ...target, rect } : null
    if (sameShown(last.current, next)) return
    last.current = next
    onShow(next)
  }, [target, scene.stack, scene.camera, scene.size, pickable, canvas, onShow])
  useEffect(() => () => onShow(null), [onShow])
  return null
}

/** The read-only card beside the note's box (`rect`), kept in the window. */
function NoteHoverCard({ markup, rect }: { markup: PdfMarkup; rect: ClientRect }) {
  const card = useMemo(() => noteCardOf(markup), [markup])
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const win = ownerWindow(element)
    const place = linkPreviewPlacement(
      rect,
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: win.innerWidth, height: win.innerHeight },
      PDF_NOTE_HOVER.gapPx,
    )
    setAt((current) =>
      current && current.left === place.left && current.top === place.top
        ? current
        : { left: place.left, top: place.top },
    )
  }, [rect, card])
  const container = usePortalContainer()
  const tile = useTileWindow()
  if (!card) return null
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      data-testid="pdf-note-hover-card"
      data-markup-id={markup.id}
      className="pointer-events-none fixed z-50 flex flex-col gap-2 rounded-2xl border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-md"
      style={{
        width: PDF_NOTE_HOVER.widthPx,
        left: at?.left ?? -10_000,
        top: at?.top ?? -10_000,
        visibility: at ? 'visible' : 'hidden',
      }}
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="author">
          {card.author}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="date">
          {card.modified}
        </span>
      </div>
      <RichTextView
        value={card.content}
        className="gap-1 text-[13px] leading-snug break-words"
        aria-label="Note text"
      />
      <div
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        data-testid="comments"
      >
        <MessageSquare className="size-3.5" aria-hidden="true" />
        {noteCardCommentsLabel(card.comments)}
      </div>
    </div>,
    container ?? tile.document.body,
  )
}
