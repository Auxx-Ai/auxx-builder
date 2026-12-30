/**
 * Review: the Review band one hit at a time, the view zoomed to it and the template beside it in a
 * small bar over the pane: `Y` keep, `N` reject, `→` / `←` next and previous, `Esc` ends; keeping
 * or rejecting moves to the next, and the last ends Review. The keys are taken before the app's
 * (capture) while Review runs and focus is not in a field.
 */
import { isHTMLElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { PDF_VISUAL_SEARCH } from '../../../config/pdf-policy'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '../../../ui/components/button'
import { IconButton } from '../../../ui/components/icon-button'
import { Kbd } from '../../../ui/components/kbd'
import type { VisualHit } from '../model'
import { reviewQueue } from '../results-model'
import { useVisualSearchState, type VisualSearchStore } from '../results-store'
import { posedTemplateSegments, SegmentsPicture } from './symbol-picture'

const inField = (target: EventTarget | null) =>
  isHTMLElement(target) &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** The review keys over the window while Review runs; `show` brings a hit into view. */
export function useVisualSearchReviewKeys(
  store: VisualSearchStore,
  show: (hit: VisualHit) => void,
): void {
  const state = useVisualSearchState(store)
  const showRef = useRef(show)
  showRef.current = show
  const reviewing = !!state.review
  useEffect(() => {
    if (!reviewing) return
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || inField(event.target)) return
      let next: VisualHit | null | undefined
      switch (event.key) {
        case 'y':
        case 'Y':
          next = store.reviewDecide('in')
          break
        case 'n':
        case 'N':
          next = store.reviewDecide('out')
          break
        case 'ArrowRight':
          next = store.stepReview(1)
          break
        case 'ArrowLeft':
          next = store.stepReview(-1)
          break
        case 'Escape':
          store.endReview()
          next = null
          break
        default:
          return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (next) showRef.current(next)
    }
    return listenAppWindows('window', 'keydown', key, true)
  }, [reviewing, store])
}

/** The bar over the pane while Review runs. */
export function VisualSearchReviewBar({
  store,
  show,
}: {
  store: VisualSearchStore
  show: (hit: VisualHit) => void
}) {
  const state = useVisualSearchState(store)
  if (!state.review || !state.template) return null
  const queue = reviewQueue(state.pages)
  const hit = queue[state.review.index]
  if (!hit) return null
  const look = PDF_VISUAL_SEARCH.ui
  const decision = state.decisions.get(hit.id)
  const thumbnail = state.thumbnails.get(hit.id) ?? posedTemplateSegments(state.template, hit)
  const act = (next: VisualHit | null) => {
    if (next) show(next)
  }
  return (
    <div
      role="toolbar"
      aria-label="Visual Search review"
      data-testid="pdf-visual-search-review"
      className="absolute bottom-16 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-accent-500 bg-background/95 px-2 py-1.5 text-xs shadow-sm"
    >
      <SegmentsPicture
        segments={state.template.segments}
        sizePx={look.templatePicturePx / 1.5}
        label="Template"
      />
      <SegmentsPicture
        segments={thumbnail}
        sizePx={look.templatePicturePx / 1.5}
        label="This hit"
      />
      <div className="flex flex-col gap-0.5 whitespace-nowrap">
        <span className="font-medium">
          Review {state.review.index + 1} of {queue.length}
        </span>
        <span className="text-muted-foreground tabular-nums">
          Score {Math.round(hit.score * 100)}%{hit.mark ? ` · ${hit.mark}` : ''}
          {decision ? ` · ${decision === 'in' ? 'Kept' : 'Rejected'}` : ''}
        </span>
      </div>
      <IconButton
        variant="ghost"
        size="icon-xs"
        label="Previous hit"
        shortcut="←"
        onClick={() => act(store.stepReview(-1))}
      >
        <ChevronLeft />
      </IconButton>
      <Button variant="outline" size="xs" onClick={() => act(store.reviewDecide('in'))}>
        <Check /> Keep{' '}
        <Kbd variant="ghost" size="sm">
          Y
        </Kbd>
      </Button>
      <Button variant="outline" size="xs" onClick={() => act(store.reviewDecide('out'))}>
        <X /> Reject{' '}
        <Kbd variant="ghost" size="sm">
          N
        </Kbd>
      </Button>
      <IconButton
        variant="ghost"
        size="icon-xs"
        label="Next hit"
        shortcut="→"
        onClick={() => act(store.stepReview(1))}
      >
        <ChevronRight />
      </IconButton>
      <Button variant="ghost" size="xs" onClick={() => store.endReview()}>
        End <Kbd shortcut="esc" variant="ghost" size="sm" />
      </Button>
    </div>
  )
}
