/**
 * The review after Copy takeoff: what differs on the target pages (`CopyReviewItem`,
 * `./copy-takeoff.ts`), stepped through one by one, for the PDF app to mount over its pages as the
 * slab regions review is.
 *
 * - **Overlay** (`copyReviewOverlayItems`): edges off the linework as dashed paths, openings filled in
 *   their colour (a new opening orange, a missing one grey), the item in view drawn heavier; drawn with
 *   the drawing index's overlay. Derived, never saved.
 * - **Strip** (`CopyReviewStrip`): "Copy review · 3 of 12", the item's message, Previous / Next (each
 *   goes to its page and point), Select (selects its copied markups) and Close.
 * - **State** (`useCopyReview`): the items of the last copy and the one in view.
 */
import { ChevronLeft, ChevronRight, MousePointer2, X } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Button } from '../../ui/components/button'
import type { CopyReviewItem, CopyReviewKind } from './copy-takeoff'
import type { OverlayItem } from './panel-model'

/** Each kind's colour on the page. */
export const COPY_REVIEW_TINTS: Readonly<Record<CopyReviewKind, string>> = Object.freeze({
  'edge-off-linework': '#e8590c',
  'new-opening': '#e8590c',
  'missing-opening': '#868e96',
  scale: '#e8590c',
})

export const COPY_REVIEW_KIND_TEXT: Readonly<Record<CopyReviewKind, string>> = Object.freeze({
  'edge-off-linework': 'Edges off the drawing',
  'new-opening': 'New opening',
  'missing-opening': 'Opening not here',
  scale: 'Another scale',
})

export interface CopyReviewState {
  open: boolean
  items: readonly CopyReviewItem[]
  /** The item in view. */
  index: number
  /** What the copy did ("Copied 12 markups to 3 pages."). */
  message: string | null
}

const CLOSED: CopyReviewState = { open: false, items: [], index: 0, message: null }

/** The review's state and its changes. */
export function useCopyReview() {
  const [state, setState] = useState<CopyReviewState>(CLOSED)
  const start = useCallback(
    (items: readonly CopyReviewItem[], message: string | null) =>
      setState({ open: true, items, index: 0, message }),
    [],
  )
  const close = useCallback(() => setState(CLOSED), [])
  const go = useCallback(
    (index: number) =>
      setState((current) =>
        current.items.length
          ? { ...current, index: (index + current.items.length) % current.items.length }
          : current,
      ),
    [],
  )
  return { state, start, close, go }
}

/** The item in view, or null. */
export const currentCopyReviewItem = (state: CopyReviewState): CopyReviewItem | null =>
  state.open ? (state.items[state.index] ?? null) : null

/** The overlay items of the review on the pages of `documentId`, by page. */
export function copyReviewOverlayItems(state: CopyReviewState): Map<string, OverlayItem[]> {
  const out = new Map<string, OverlayItem[]>()
  if (!state.open) return out
  const add = (pageId: string, item: OverlayItem) => {
    const list = out.get(pageId)
    if (list) list.push(item)
    else out.set(pageId, [item])
  }
  for (const item of state.items) {
    const base = {
      id: item.id,
      kind: 'issue' as const,
      tab: 'issues' as const,
      label: item.message,
      boxMm: null,
      atMm: item.atMm,
      rejected: false,
    }
    if (item.pathsMm?.length)
      for (const path of item.pathsMm) add(item.pageId, { ...base, pathMm: path })
    else if (item.outlineMm && item.outlineMm.length > 2)
      add(item.pageId, { ...base, outlineMm: item.outlineMm, tint: COPY_REVIEW_TINTS[item.kind] })
    else add(item.pageId, base)
  }
  return out
}

export interface CopyReviewStripProps {
  state: CopyReviewState
  /** A page's label. */
  pageLabel(pageId: string): string
  /** Shows item `index` (goes to its page and point). */
  onGo(index: number): void
  /** Selects the copied markups an item is about. */
  onSelect(item: CopyReviewItem): void
  onClose(): void
}

/** The review strip (see the file comment). */
export function CopyReviewStrip(props: CopyReviewStripProps) {
  const { state } = props
  const item = currentCopyReviewItem(state)
  const count = state.items.length
  return (
    <div
      role="region"
      aria-label="Copy review"
      data-pdf-copy-review=""
      className="absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] z-[var(--z-control-status)] flex flex-col border-b bg-background text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 px-2 py-1">
        <span className="font-medium">Copy review</span>
        <span role="status" data-pdf-copy-review-status="">
          {count
            ? `${state.index + 1} of ${count}`
            : (state.message ?? 'Nothing differs on the target pages.')}
        </span>
        {item && (
          <span className="flex min-w-0 items-center gap-1" data-pdf-copy-review-item={item.id}>
            <span className="font-medium">{COPY_REVIEW_KIND_TEXT[item.kind]}</span>
            <span className="text-muted-foreground">{props.pageLabel(item.pageId)}</span>
            <span className="truncate">{item.message}</span>
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Previous difference"
            disabled={count < 2}
            onClick={() => props.onGo(state.index - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Next difference"
            disabled={count < 2}
            onClick={() => props.onGo(state.index + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            size="sm"
            disabled={!item?.markupIds.length}
            onClick={() => item && props.onSelect(item)}
          >
            <MousePointer2 className="size-4" />
            Select
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
            <X className="size-4" />
          </Button>
        </span>
      </div>
    </div>
  )
}
