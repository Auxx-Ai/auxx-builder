/**
 * The Categories section's answer without freezing the page (step 4). An answer that takes a few
 * milliseconds comes in the same render, as it always did. A cold scan runs in slices between
 * paints with the last answer on screen, and that answer's rows are inert until the new one comes
 * (`stale`); a newer revision abandons the scan, and an answer is only ever built whole from one
 * query, so the section never shows a mix of two revisions.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { yieldToMain } from '../intake/yield'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import type { CategoryFilters } from './category-filters'
import {
  type CategoryPanelSet,
  type CategoryPanelShown,
  categoryPanelSets,
  narrowedCategorySets,
} from './category-panel'

/** How long a render, and each slice after it, may scan, ms. */
export const CATEGORY_SCAN_SLICE_MS = 24

export interface CategoryPanelAnswer {
  sets: CategoryPanelSet[]
  /** The sets whose rows hold their objects; the others are collapsed and hold none. */
  scanned: ReadonlySet<string>
}

const answerOf = (
  sheets: SheetQuery,
  document: PdfDocument,
  ids: readonly string[],
): CategoryPanelAnswer => {
  const scanned = new Set(ids)
  return { sets: categoryPanelSets(sheets, document, scanned), scanned }
}

/** The answer on screen; `stale`: it is not this revision's, and its rows act on nothing. */
export interface CategoryPanelRead {
  answer: CategoryPanelAnswer | null
  stale: boolean
}

const NOTHING: readonly string[] = Object.freeze([])

/** What the section last showed, with its document: `<PdfCategoriesSection>` has no key, and outlives a tab. */
interface HeldForDocument<T> {
  documentId: string
  value: T
}

/** What is held, only for the document it was held for. */
const heldFor = <T>(held: HeldForDocument<T> | null, documentId: string): T | null =>
  held?.documentId === documentId ? held.value : null

/**
 * Runs the scan of `sheets` in slices, then builds the answer whole in a task of its own and hands it
 * to `onAnswer`, unless the returned stop was called first: nothing of that revision then runs again.
 * An error in it goes to `onFailure`: out of a render, it would reach no error boundary.
 */
export function scanCategorySetsInSlices(
  sheets: SheetQuery,
  document: PdfDocument,
  ids: readonly string[],
  onAnswer: (answer: CategoryPanelAnswer) => void,
  onFailure: (error: unknown) => void,
  nextTask: () => Promise<void> = yieldToMain,
): () => void {
  let stale = false
  void (async () => {
    do {
      await nextTask()
      if (stale) return
    } while (!sheets.warmFieldUse(ids, CATEGORY_SCAN_SLICE_MS))
    await nextTask()
    if (!stale) onAnswer(answerOf(sheets, document, ids))
  })().catch((error) => {
    if (!stale) onFailure(error)
  })
  return () => {
    stale = true
  }
}

/**
 * `actions`, each doing nothing while `stale`: a stale answer's rows name values and objects the
 * document may no longer hold, so what they would do is not done. Other entries stay as they are;
 * an action left absent stays absent.
 */
export function inertWhile<T extends object>(stale: boolean, actions: T): T {
  if (!stale) return actions
  return Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      typeof action === 'function' ? () => {} : action,
    ]),
  ) as T
}

/** The answer for `sheets` and the sets `setIds`, or the last one while that is worked out. */
export function useCategoryPanelSets(
  sheets: SheetQuery,
  document: PdfDocument,
  open: boolean,
  setIds: readonly string[],
): CategoryPanelRead {
  const idsKey = setIds.join('\n')
  // One object per revision and sets asked for: what tells an answer from a stale one.
  const asked = useMemo(
    () => ({ sheets, document, ids: idsKey ? idsKey.split('\n') : NOTHING }),
    [sheets, document, idsKey],
  )
  const ready = useMemo(() => {
    if (!open) return null
    return asked.sheets.warmFieldUse(asked.ids, CATEGORY_SCAN_SLICE_MS)
      ? answerOf(asked.sheets, asked.document, asked.ids)
      : null
  }, [open, asked])
  const [late, setLate] = useState<{ asked: unknown; answer: CategoryPanelAnswer } | null>(null)
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  // A scan's error, thrown where a render's would be: to the same error boundary.
  if (failure) throw failure.error
  const current = ready ?? (late?.asked === asked ? late.answer : null)
  const answered = !!current
  useEffect(() => {
    if (!open || answered) return
    return scanCategorySetsInSlices(
      asked.sheets,
      asked.document,
      asked.ids,
      (answer) => setLate({ asked, answer }),
      (error) => setFailure({ error }),
    )
  }, [open, asked, answered])
  const { documentId } = document
  const last = useRef<HeldForDocument<CategoryPanelAnswer> | null>(null)
  useEffect(() => {
    if (current) last.current = { documentId, value: current }
  }, [current, documentId])
  // Nothing on screen yet for this document: the sets and their rows, which need no scan, all
  // collapsed. It never reads as empty: a document with sets lists them.
  const first = useMemo(
    () => (!open || current ? null : answerOf(asked.sheets, asked.document, NOTHING)),
    [open, current, asked],
  )
  if (!open) return { answer: null, stale: false }
  return { answer: current ?? heldFor(last.current, documentId) ?? first, stale: !current }
}

/**
 * The sets and rows the section lists of `answer`. A filter by use over sets not scanned yet would
 * hide them, so what it left of this document stays until they are; with nothing of this document
 * yet, null: the section lists nothing rather than saying nothing matches.
 */
export function useNarrowedCategorySets(
  answer: CategoryPanelAnswer | null,
  documentId: string,
  query: string,
  filters: CategoryFilters,
  sticky: Readonly<Record<string, string>>,
  pageId: string | null,
): CategoryPanelShown[] | null {
  const { scope, setId, show } = filters
  const last = useRef<HeldForDocument<CategoryPanelShown[]> | null>(null)
  const shown = useMemo(() => {
    if (!answer) return null
    if (show !== 'all' && answer.sets.some((entry) => !answer.scanned.has(entry.set.id)))
      return heldFor(last.current, documentId)
    return narrowedCategorySets(answer.sets, {
      query,
      filters: { scope, setId, show },
      sticky,
      pageId,
    })
  }, [answer, documentId, query, scope, setId, show, sticky, pageId])
  useEffect(() => {
    last.current = shown && { documentId, value: shown }
  }, [shown, documentId])
  return shown
}
