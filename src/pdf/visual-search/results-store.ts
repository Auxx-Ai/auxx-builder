/**
 * The Visual Search run of the PDF app: the template, the options, the page results as they stream
 * in, the user's decisions on hits, the current hit and the Review queue. Session only and never
 * saved (saved searches are `SSR-5`'s); nothing in it is written to the document before Count as
 * (P12).
 *
 * Results come page by page through `addPage` with the run id `begin` gave, so a page of a run
 * that was cancelled or replaced is dropped: `SSR-2`'s set walk (`./run.ts`, the
 * `pdf.visual-search` job) feeds it.
 *
 * A store outside React state, as the sidebar sections': the section, the overlay and the Review
 * bar subscribe with `useVisualSearchState`.
 */
import { useSyncExternalStore } from 'react'
import type { VisualHit, VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'
import { defaultVisualSearchOptions } from './options'
import { hitIncluded, pageKey, reviewQueue, type VisualDecision } from './results-model'
import { excludeOtherTags } from './tags'

export type VisualSearchPhase = 'idle' | 'preview' | 'running' | 'done'

export interface VisualSearchState {
  phase: VisualSearchPhase
  template: VisualTemplate | null
  /** The page the template was boxed on (the preview is drawn there). */
  templatePageId: string | null
  /** The saved search the template was opened from: Count as adds to it. */
  savedSearchId: string | null
  options: VisualSearchOptions
  /**
   * The pages searched so far, in the order they came, with the Only switch applied (hits with
   * another tag Not counted, `excludeOtherTags`); the run itself searches without it.
   */
  pages: readonly VisualPageResult[]
  /** The same pages as they were found, before the Only switch. */
  found: readonly VisualPageResult[]
  progress: { done: number; total: number }
  decisions: ReadonlyMap<string, VisualDecision>
  /** The hit selected in the list or on the page, or under Review. */
  currentHitId: string | null
  /** Review (`Y`, `N`, `→`, `←`, `Esc`): the position in the Review queue; null when off. */
  review: { index: number } | null
  /**
   * The page's segments around each hit for its thumbnail, `[ax, ay, bx, by]…` relative to the
   * hit's pose point, page mm; a hit without them is drawn from the posed template.
   */
  thumbnails: ReadonlyMap<string, readonly number[]>
  /** Hits written by Count as in this run: never written twice. */
  counted: ReadonlySet<string>
  /** Counts the run that `addPage` accepts (`begin` raises it). */
  runId: number
}

export { defaultVisualSearchOptions, elevationsCounted, withElevations } from './options'

const EMPTY_DECISIONS: ReadonlyMap<string, VisualDecision> = new Map()
const EMPTY_THUMBNAILS: ReadonlyMap<string, readonly number[]> = new Map()
const EMPTY_COUNTED: ReadonlySet<string> = new Set()

export function initialVisualSearchState(): VisualSearchState {
  return {
    phase: 'idle',
    template: null,
    templatePageId: null,
    savedSearchId: null,
    options: defaultVisualSearchOptions(),
    pages: [],
    found: [],
    progress: { done: 0, total: 0 },
    decisions: EMPTY_DECISIONS,
    currentHitId: null,
    review: null,
    thumbnails: EMPTY_THUMBNAILS,
    counted: EMPTY_COUNTED,
    runId: 0,
  }
}

/** Every hit of the state, excluded and similar ones included, by id. */
export function hitById(state: Pick<VisualSearchState, 'pages'>, id: string): VisualHit | null {
  for (const page of state.pages) {
    for (const hit of page.hits) if (hit.id === id) return hit
    for (const group of page.similar) for (const hit of group.hits) if (hit.id === id) return hit
  }
  return null
}

export class VisualSearchStore {
  private state: VisualSearchState = initialVisualSearchState()
  private readonly listeners = new Set<() => void>()

  getState = (): VisualSearchState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: Partial<VisualSearchState>) {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }

  /** A new template: its preview, the results of the run before gone. */
  setTemplate(
    template: VisualTemplate,
    pageId: string | null,
    saved?: { searchId: string; options: VisualSearchOptions },
  ) {
    this.set({
      ...initialVisualSearchState(),
      options: saved?.options ?? this.state.options,
      runId: this.state.runId + 1,
      phase: 'preview',
      template,
      templatePageId: pageId,
      savedSearchId: saved?.searchId ?? null,
    })
  }

  /** New options; a change of the Only value applies to the results at once. */
  setOptions(options: VisualSearchOptions) {
    const tagChanged = options.tagLiteral !== this.state.options.tagLiteral
    this.set({
      options,
      ...(tagChanged && {
        pages: this.state.found.map((page) => excludeOtherTags(page, options.tagLiteral)),
      }),
    })
  }

  /** Starts a run over `total` pages; its id for `addPage` and `finish`. */
  begin(total: number): number {
    const runId = this.state.runId + 1
    this.set({
      phase: 'running',
      pages: [],
      found: [],
      progress: { done: 0, total },
      decisions: EMPTY_DECISIONS,
      currentHitId: null,
      review: null,
      thumbnails: EMPTY_THUMBNAILS,
      counted: EMPTY_COUNTED,
      runId,
    })
    return runId
  }

  /** One page's result of run `runId` (dropped when another run started since). */
  addPage(
    runId: number,
    result: VisualPageResult,
    thumbnails?: ReadonlyMap<string, readonly number[]>,
  ): void {
    if (runId !== this.state.runId || this.state.phase !== 'running') return
    const key = pageKey(result.documentId, result.pageIndex)
    const other = (page: VisualPageResult) => pageKey(page.documentId, page.pageIndex) !== key
    const found = this.state.found.filter(other)
    const pages = this.state.pages.filter(other)
    // A page placed again (its index read, the raster fallback) replaces itself, not counted twice.
    const again = pages.length < this.state.pages.length
    found.push(result)
    pages.push(excludeOtherTags(result, this.state.options.tagLiteral))
    const merged = thumbnails?.size
      ? new Map([...this.state.thumbnails, ...thumbnails])
      : this.state.thumbnails
    this.set({
      pages,
      found,
      thumbnails: merged,
      progress: again
        ? this.state.progress
        : {
            done: Math.min(this.state.progress.total, this.state.progress.done + 1),
            total: this.state.progress.total,
          },
    })
  }

  /** The run's progress as the walk counts it (pages searched of all, the raster pages added). */
  setProgress(runId: number, done: number, total: number): void {
    if (runId !== this.state.runId || this.state.phase !== 'running') return
    this.set({ progress: { done, total } })
  }

  /** Run `runId` has every page (or was cancelled: the pages so far stay). */
  finish(runId: number): void {
    if (runId !== this.state.runId || this.state.phase !== 'running') return
    this.set({ phase: 'done' })
  }

  /** Back to nothing: no template, no results. */
  clear(): void {
    this.set({
      ...initialVisualSearchState(),
      options: this.state.options,
      runId: this.state.runId + 1,
    })
  }

  setCurrent(hitId: string | null): void {
    if (this.state.currentHitId !== hitId) this.set({ currentHitId: hitId })
  }

  decide(hitIds: readonly string[], decision: VisualDecision | null): void {
    const decisions = new Map(this.state.decisions)
    for (const id of hitIds) {
      if (decision) decisions.set(id, decision)
      else decisions.delete(id)
    }
    this.set({ decisions })
  }

  /** A click on a hit: in when it was out, out when it was in. */
  toggle(hitId: string): void {
    const hit = hitById(this.state, hitId)
    if (!hit) return
    this.decide([hitId], hitIncluded(hit, this.state.decisions) ? 'out' : 'in')
  }

  /** Count as saved the search: a later Count as of this run adds to it. */
  setSavedSearchId(searchId: string | null): void {
    if (this.state.savedSearchId !== searchId) this.set({ savedSearchId: searchId })
  }

  /** The hits written by Count as. */
  markCounted(hitIds: readonly string[]): void {
    this.set({ counted: new Set([...this.state.counted, ...hitIds]) })
  }

  // ── Review ──────────────────────────────────────────────────────────────────────────────────

  /** Starts Review at the first hit with no decision (else the first); false with none. */
  startReview(): VisualHit | null {
    const queue = reviewQueue(this.state.pages)
    if (!queue.length) return null
    const first = queue.findIndex((hit) => !this.state.decisions.has(hit.id))
    const index = first >= 0 ? first : 0
    this.set({ review: { index }, currentHitId: queue[index].id })
    return queue[index]
  }

  /** The hit under Review, or null when Review is off. */
  reviewHit(): VisualHit | null {
    const review = this.state.review
    if (!review) return null
    return reviewQueue(this.state.pages)[review.index] ?? null
  }

  /** Next (`→`, 1) or previous (`←`, -1); stays at the ends. */
  stepReview(step: 1 | -1): VisualHit | null {
    const review = this.state.review
    if (!review) return null
    const queue = reviewQueue(this.state.pages)
    const index = Math.max(0, Math.min(queue.length - 1, review.index + step))
    this.set({ review: { index }, currentHitId: queue[index]?.id ?? null })
    return queue[index] ?? null
  }

  /**
   * Keep (`Y`) or reject (`N`) the hit under Review and go to the next; at the last hit Review
   * ends. The next hit, or null when Review ended.
   */
  reviewDecide(decision: VisualDecision): VisualHit | null {
    const hit = this.reviewHit()
    if (!hit || !this.state.review) return null
    this.decide([hit.id], decision)
    const queue = reviewQueue(this.state.pages)
    const index = this.state.review.index + 1
    if (index >= queue.length) {
      this.endReview()
      return null
    }
    this.set({ review: { index }, currentHitId: queue[index].id })
    return queue[index]
  }

  endReview(): void {
    if (this.state.review) this.set({ review: null })
  }
}

/** The store's state in a component, rendered again when it changes. */
export function useVisualSearchState(store: VisualSearchStore): VisualSearchState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}
