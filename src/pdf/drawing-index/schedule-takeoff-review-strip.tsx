/**
 * Review on sheet for Take off from schedules…: the strip and the hook the PDF app mounts over its
 * pages, as the slab regions review is. The review itself is `./schedule-takeoff-review.ts`; the
 * ghosts are drawn with the drawing index's overlay, for the page in view only, derived and never
 * saved.
 *
 * It ends with a message when its PDF leaves the front, or the index it was read from changes.
 */
import { Check, ChevronLeft, ChevronRight, List, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '../../ui/components/button'
import type { PdfDocument } from '../model/document'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import { ReviewStripFrame } from './review-strip-parts'
import type { TakeoffProposal } from './schedule-takeoff'
import type { ScheduleTakeoffRun } from './schedule-takeoff-host'
import {
  createTakeoffReview,
  reviewNote,
  reviewPosition,
  type TakeoffReview,
  takeoffReviewOverlay,
  type TakeoffReviewState,
} from './schedule-takeoff-review'
import type { TakeoffScope } from './takeoff-scope'

/** What Back to list reopens the dialog on. */
export interface TakeoffReviewBack {
  scope: TakeoffScope
  unticked: ReadonlySet<string>
}

export interface UseTakeoffReviewOptions {
  /** The PDF in front; another one, or none, ends the review. */
  documentId: string | null
  document: PdfDocument | null
  /** `takeoffIndexStamp` of the index in the app. */
  indexStamp(): string
  pageStore: PdfPageStore
  presentationId: string | null
  show(proposal: TakeoffProposal): void
  onNotice(message: string): void
  onError(message: string): void
  onBack(back: TakeoffReviewBack): void
}

const NEVER = () => () => undefined
const NO_STATE = () => null
const failed = (review: TakeoffReview) => (error: unknown) =>
  review.end(error instanceof Error ? error.message : String(error), true)

/** The review's state and its overlay for the app. */
export function useTakeoffReview(options: UseTakeoffReviewOptions) {
  const latest = useRef(options)
  latest.current = options
  const [session, setSession] = useState<{
    review: TakeoffReview
    documentId: string
    back: TakeoffReviewBack
  } | null>(null)
  const state: TakeoffReviewState | null = useSyncExternalStore(
    session?.review.subscribe ?? NEVER,
    session?.review.get ?? NO_STATE,
    session?.review.get ?? NO_STATE,
  )
  // Only while a review is open does the app hear every page change.
  const pageInView = usePdfCurrentPage(options.pageStore, session ? options.presentationId : null)
  const start = useCallback(
    (
      documentId: string,
      run: ScheduleTakeoffRun,
      marks: ReadonlySet<string>,
      back: TakeoffReviewBack,
    ) => {
      const review = createTakeoffReview({
        run,
        marks,
        pageOrder: latest.current.document?.pages.map((page) => page.id) ?? [],
        show: (proposal) => latest.current.show(proposal),
        onEnd: (message, error) => {
          setSession((current) => (current?.review === review ? null : current))
          if (message) (error ? latest.current.onError : latest.current.onNotice)(message)
        },
      })
      setSession({ review, documentId, back })
      review.begin().catch(failed(review))
    },
    [],
  )
  const review = session?.review ?? null
  // The document moved (Undo, an edit, a sheet loaded): plan again, so no ghost goes stale.
  useEffect(() => {
    review?.refresh().catch(failed(review))
  }, [review, options.document])
  useEffect(() => {
    if (review && session?.documentId !== options.documentId)
      review.end('The review ended, since its PDF is no longer in front.')
  }, [review, session?.documentId, options.documentId])
  // The index under the proposals changed: they were made on another reading.
  const stampAtStart = useRef<string | null>(null)
  useEffect(() => {
    if (!review) {
      stampAtStart.current = null
      return
    }
    const stamp = latest.current.indexStamp()
    stampAtStart.current ??= stamp
    if (stampAtStart.current !== stamp)
      review.end(
        'The drawing index changed, so the review ended. Open it again to see what differs.',
      )
  })
  const currentId = state?.currentId ?? null
  const currentPageId = useMemo(
    () => state?.ordered.find((proposal) => proposal.id === currentId)?.pageId ?? null,
    [state?.ordered, currentId],
  )
  const overlay = useMemo(
    () =>
      state
        ? takeoffReviewOverlay(
            state,
            new Set([pageInView, currentPageId].filter((id): id is string => !!id)),
          )
        : null,
    [state, pageInView, currentPageId],
  )
  return {
    /** While one is open: the app reads the index. */
    open: !!session,
    start,
    state,
    review,
    overlay,
    currentId,
    back: () => {
      if (!session) return
      session.review.end(null)
      latest.current.onBack(session.back)
    },
  }
}

export interface TakeoffReviewStripProps {
  review: TakeoffReview
  state: TakeoffReviewState
  /** A page's label. */
  pageLabel(pageId: string): string
  onBack(): void
}

/** `Beam B12 · 3 of 318 ‹ › Accept Reject Accept all`. */
export function TakeoffReviewStrip({ review, state, pageLabel, onBack }: TakeoffReviewStripProps) {
  const { current, position, left } = reviewPosition(state)
  const note = reviewNote(state)
  return (
    <ReviewStripFrame label="Take off from schedules review" data-pdf-takeoff-review="">
      <div className="flex flex-wrap items-center gap-2 px-2 py-1">
        <span
          role="status"
          className="font-medium"
          data-pdf-takeoff-review-item={current?.id ?? ''}
        >
          {current ? `${current.label} · ${position} of ${left}` : 'Nothing left to review'}
        </span>
        {current && (
          <span className="text-muted-foreground">
            {pageLabel(current.pageId)}
            {state.statuses.get(current.id) === 'changed' ? ' · Changes what is there' : ''}
          </span>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Previous proposal"
          disabled={left < 2 || state.busy}
          onClick={() => review.step(-1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Next proposal"
          disabled={left < 2 || state.busy}
          onClick={() => review.step(1)}
        >
          <ChevronRight className="size-4" />
        </Button>
        <Button size="sm" disabled={!current || state.busy} onClick={() => void review.accept()}>
          <Check className="size-4" />
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!current || state.busy}
          title="Only for this review: a later run proposes it again"
          onClick={() => review.reject()}
        >
          <X className="size-4" />
          Reject
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!left || state.busy}
          title={`Accept what is left in one undo step (${left})`}
          onClick={() => void review.acceptAll()}
        >
          Accept all
        </Button>
        {state.message ? (
          <span role="alert" className="min-w-0 truncate text-destructive" title={state.message}>
            {state.message}
          </span>
        ) : (
          note && (
            <span className="min-w-0 truncate text-muted-foreground" title={note}>
              {note}
            </span>
          )
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" disabled={state.busy} onClick={onBack}>
            <List className="size-4" />
            Back to list
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close the review"
            disabled={state.busy}
            onClick={() => review.end(null)}
          >
            <X className="size-4" />
          </Button>
        </span>
      </div>
    </ReviewStripFrame>
  )
}
