/**
 * Review on sheet for Take off from schedules…: the ticked marks' proposals, stepped through as
 * ghosts, whatever their recipe. Nothing enters the document until accepted. This file has no
 * React: `./schedule-takeoff-review-strip.tsx` draws it and mounts it in the app.
 *
 * - **What is reviewed:** the proposals of the ticked marks a plan says are `new` or `changed`, less
 *   the rejected ones. What is unchanged (what was accepted, too), locked or on a linked sheet has
 *   nothing to accept, so the strip only counts it. Problems with no geometry stay in the dialog.
 * - **Statuses are planned, not kept.** Each document change plans again (`ScheduleTakeoffRun.statuses`),
 *   so Undo of an Accept brings its ghost back, and a run that went stale ends the review with a
 *   message instead of applying.
 * - **A rejection lives in this review only:** no saved exclusion, so a later run proposes it again.
 *   Undo does not bring it back, since it is no document change.
 * - **Each Accept is one undo step; Accept all is one (TFI12)**, and it ends the review.
 */
import type { OverlayItem } from './panel-model'
import { pointsBox } from './point-box'
import {
  choiceTakes,
  type TakeoffChoice,
  type TakeoffProposal,
  type TakeoffProposalStatus,
} from './schedule-takeoff'
import type { ScheduleTakeoffRun } from './schedule-takeoff-host'

export type TakeoffStatuses = ReadonlyMap<string, TakeoffProposalStatus>

export interface TakeoffReviewState {
  /** The ticked marks' proposals, in stepping order; never changes in a review. */
  ordered: readonly TakeoffProposal[]
  statuses: TakeoffStatuses
  rejected: ReadonlySet<string>
  /** The proposal in view; null only with nothing left. */
  currentId: string | null
  /** An Accept is running. */
  busy: boolean
  /** A refusal that did not end the review. */
  message: string | null
  /** Problems of the ticked marks, which have no place on a sheet and stay in the dialog. */
  problems: number
}

/** A row of proposals on a page, page mm: closer than this reads as one line of the sheet. */
const READING_ROW_MM = 25

/** Where the strip goes for a proposal: the line's middle, or the point. */
export function proposalAt(proposal: Pick<TakeoffProposal, 'geometry'>): { x: number; y: number } {
  const { geometry } = proposal
  if (geometry.shape === 'point') return geometry.at
  const { points } = geometry
  const middle = (points.length - 1) / 2
  const a = points[Math.floor(middle)]
  const b = points[Math.ceil(middle)]
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * The ticked marks' proposals in stepping order: the document's page order, then reading order on a
 * page (page mm has y up, so the top comes first). Pages not listed come last.
 */
export function reviewOrder(
  proposals: readonly TakeoffProposal[],
  marks: ReadonlySet<string>,
  pageOrder: readonly string[],
): TakeoffProposal[] {
  const pageAt = new Map(pageOrder.map((pageId, at) => [pageId, at]))
  const rank = (pageId: string) => pageAt.get(pageId) ?? pageOrder.length
  return proposals
    .filter((proposal) => choiceTakes({ marks }, proposal))
    .map((proposal) => ({ proposal, at: proposalAt(proposal) }))
    .sort(
      (a, b) =>
        rank(a.proposal.pageId) - rank(b.proposal.pageId) ||
        a.proposal.pageId.localeCompare(b.proposal.pageId) ||
        Math.round(b.at.y / READING_ROW_MM) - Math.round(a.at.y / READING_ROW_MM) ||
        a.at.x - b.at.x,
    )
    .map(({ proposal }) => proposal)
}

const hasSomethingToAccept = (status: TakeoffProposalStatus | undefined) =>
  status === 'new' || status === 'changed'

const inReview = (
  state: Pick<TakeoffReviewState, 'statuses' | 'rejected'>,
  proposal: Pick<TakeoffProposal, 'id'>,
) => hasSomethingToAccept(state.statuses.get(proposal.id)) && !state.rejected.has(proposal.id)

/** What is left to accept or reject, in stepping order. */
export const reviewItems = (
  state: Pick<TakeoffReviewState, 'ordered' | 'statuses' | 'rejected'>,
): TakeoffProposal[] => state.ordered.filter((proposal) => inReview(state, proposal))

/**
 * The proposal that takes over from `id` when it leaves: the next one still in review, wrapping
 * around, so stepping goes on from where it was.
 */
function followerOf(
  state: Pick<TakeoffReviewState, 'ordered' | 'statuses' | 'rejected'>,
  id: string | null,
): string | null {
  const { ordered } = state
  const from = ordered.findIndex((proposal) => proposal.id === id)
  for (let step = 1; step <= ordered.length; step++) {
    const proposal = ordered[(from + step) % ordered.length]
    if (inReview(state, proposal)) return proposal.id
  }
  return null
}

/** `state` with what a new plan says; the proposal in view stays while it is in review. */
export function withStatuses(
  state: TakeoffReviewState,
  statuses: TakeoffStatuses,
): TakeoffReviewState {
  const next = { ...state, statuses }
  const current = next.ordered.find((proposal) => proposal.id === state.currentId)
  return current && inReview(next, current)
    ? next
    : { ...next, currentId: followerOf(next, state.currentId) }
}

/** `state` with a proposal rejected: only this review forgets it. */
export function withRejected(state: TakeoffReviewState, id: string): TakeoffReviewState {
  const next = { ...state, rejected: new Set(state.rejected).add(id) }
  return state.currentId === id ? { ...next, currentId: followerOf(next, id) } : next
}

/** `state` moved `delta` proposals, wrapping around. */
export function stepped(state: TakeoffReviewState, delta: number): TakeoffReviewState {
  const items = reviewItems(state)
  if (!items.length) return state
  const at = items.findIndex((proposal) => proposal.id === state.currentId)
  const next = items[(at + delta + items.length * Math.max(1, Math.abs(delta))) % items.length]
  return { ...state, currentId: next.id }
}

export interface TakeoffReviewPosition {
  current: TakeoffProposal | null
  /** 1-based; 0 with nothing left. */
  position: number
  left: number
}

export function reviewPosition(state: TakeoffReviewState): TakeoffReviewPosition {
  const items = reviewItems(state)
  const at = items.findIndex((proposal) => proposal.id === state.currentId)
  return { current: items[at] ?? null, position: at + 1, left: items.length }
}

/** What the strip says beside the proposal: everything ticked that has no ghost, and why. */
export function reviewNote(state: TakeoffReviewState): string {
  const count = { unchanged: 0, linked: 0, locked: 0 }
  for (const proposal of state.ordered) {
    const status = state.statuses.get(proposal.id)
    if (status === 'unchanged') count.unchanged++
    else if (status === 'on-linked-sheet') count.linked++
    else if (status === 'locked') count.locked++
  }
  return [
    count.unchanged ? `${count.unchanged} in the takeoff` : null,
    state.rejected.size ? `${state.rejected.size} rejected` : null,
    count.linked ? `${count.linked} on a linked sheet` : null,
    count.locked ? `${count.locked} locked` : null,
    state.problems
      ? `${state.problems} ${state.problems === 1 ? 'problem' : 'problems'} in the list`
      : null,
  ]
    .filter(Boolean)
    .join(', ')
}

// ── The ghosts ──────────────────────────────────────────────────────────────────────────────────

/** A `changed` proposal's color; a `new` one's is the drawing index's own. */
export const TAKEOFF_REVIEW_TINTS: Readonly<Record<'new' | 'changed', string>> = Object.freeze({
  new: '#e8590c',
  changed: '#1971c2',
})

/** A segment as a band `width` wide, page mm. */
function band(
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
): { x: number; y: number }[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const nx = (-(b.y - a.y) / length) * (width / 2)
  const ny = ((b.x - a.x) / length) * (width / 2)
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ]
}

/** How one proposal draws: a line as its band, or dashed with no width; a point as a ring. */
export function proposalOverlayItems(
  proposal: TakeoffProposal,
  status: TakeoffProposalStatus | undefined,
): OverlayItem[] {
  const base = {
    id: proposal.id,
    kind: 'issue' as const,
    tab: 'issues' as const,
    label: proposal.label,
    atMm: null,
    rejected: false,
  }
  const { geometry } = proposal
  if (geometry.shape === 'point') return [{ ...base, boxMm: null, atMm: geometry.at }]
  const { points, widthPaperMm: width } = geometry
  if (!width) {
    const pathMm = points.map((p) => ({ x: p.x, y: p.y }))
    return [{ ...base, boxMm: pointsBox(points, 0.5), pathMm }]
  }
  const tint = TAKEOFF_REVIEW_TINTS[status === 'changed' ? 'changed' : 'new']
  return points.slice(1).map((point, at) => {
    const outlineMm = band(points[at], point, width)
    return { ...base, boxMm: pointsBox(outlineMm, 0), outlineMm, tint }
  })
}

/**
 * The ghosts of `pageIds` only, by page: hundreds of proposals stay smooth since only what is in view
 * is drawn. Derived, never saved.
 */
export function takeoffReviewOverlay(
  state: TakeoffReviewState,
  pageIds: ReadonlySet<string>,
): Map<string, OverlayItem[]> {
  const out = new Map<string, OverlayItem[]>()
  for (const proposal of reviewItems(state)) {
    if (!pageIds.has(proposal.pageId)) continue
    const items = proposalOverlayItems(proposal, state.statuses.get(proposal.id))
    const list = out.get(proposal.pageId)
    if (list) list.push(...items)
    else out.set(proposal.pageId, items)
  }
  return out
}

/**
 * What the run read from the index, in numbers. When it moves, the proposals were made on another
 * index. Not the pages indexed: a background run reaching other pages does not end a review.
 */
export const takeoffIndexStamp = (
  documents: readonly {
    documentId: string
    tags: readonly unknown[]
    tables: readonly unknown[]
  }[],
  findings: readonly unknown[],
): string =>
  `${findings.length}|${documents
    .map((index) => `${index.documentId}:${index.tags.length}:${index.tables.length}`)
    .join('|')}`

// ── A review ────────────────────────────────────────────────────────────────────────────────────

/** Reviewed run, as far as a review needs it. */
export type TakeoffReviewRun = Pick<ScheduleTakeoffRun, 'proposals' | 'rows' | 'statuses' | 'apply'>

export interface TakeoffReviewOptions {
  run: TakeoffReviewRun
  /** The ticked marks. */
  marks: ReadonlySet<string>
  pageOrder: readonly string[]
  /** Goes to a proposal's page and place. */
  show(proposal: TakeoffProposal): void
  /** The review is over; `message` for the person, if any. */
  onEnd(message: string | null, error?: boolean): void
}

export interface TakeoffReview {
  get(): TakeoffReviewState
  subscribe(listener: () => void): () => void
  /** Plans, and goes to the first proposal; with nothing to review it ends. */
  begin(): Promise<void>
  /** Plans again on the document as it is now. */
  refresh(): Promise<void>
  accept(): Promise<void>
  acceptAll(): Promise<void>
  reject(): void
  step(delta: number): void
  /** A ghost clicked: true when it is in the review. */
  pick(id: string): boolean
  /** Ends it from outside, saying why; what was accepted stays. */
  end(message: string | null, error?: boolean): void
}

const sameStatuses = (a: TakeoffStatuses, b: TakeoffStatuses) =>
  a.size === b.size && [...a].every(([id, status]) => b.get(id) === status)

export function createTakeoffReview(options: TakeoffReviewOptions): TakeoffReview {
  const { run, marks } = options
  const choice: TakeoffChoice = { marks }
  const listeners = new Set<() => void>()
  let ended = false
  /** `begin` has planned: until then a refresh has nothing to add. */
  let begun = false
  /** The last plan asked for: an older answer is dropped. */
  let asked = 0
  const chosenProblems = () =>
    run
      .rows()
      .flatMap((row) => row.marks)
      .filter((mark) => marks.has(mark.key))
      .reduce((sum, mark) => sum + mark.problems.length, 0)
  let state: TakeoffReviewState = {
    ordered: reviewOrder(run.proposals(), marks, options.pageOrder),
    statuses: new Map(),
    rejected: new Set(),
    currentId: null,
    busy: false,
    message: null,
    problems: chosenProblems(),
  }
  const set = (next: TakeoffReviewState) => {
    state = next
    for (const listener of listeners) listener()
  }
  const end = (message: string | null, error?: boolean) => {
    if (ended) return
    ended = true
    asked++
    options.onEnd(message, error)
  }
  const showCurrent = () => {
    const { current } = reviewPosition(state)
    if (current) options.show(current)
  }
  /** Takes a plan: with nothing left to review, it ends. */
  const adopt = (statuses: TakeoffStatuses, emptyMessage: string) => {
    set(withStatuses(state, statuses))
    if (!state.currentId) end(emptyMessage)
  }
  const accepted = async (ids: readonly string[], all: boolean) => {
    if (ended || state.busy || !ids.length) return
    const was = state.currentId
    asked++
    set({ ...state, busy: true, message: null })
    try {
      // Not on stale data: a run that went stale ends here, before anything is applied.
      const before = await run.statuses(choice)
      if (ended) return
      if (typeof before === 'string') return end(before, true)
      const live = ids.filter((id) => hasSomethingToAccept(before.get(id)))
      if (!live.length) return adopt(before, 'Nothing left to review.')
      const done = await run.apply({ marks, proposals: new Set(live) })
      if (ended) return
      if (done.error) {
        set({ ...state, message: done.message })
        return
      }
      if (all) return end(done.message)
      const after = await run.statuses(choice)
      if (ended) return
      if (typeof after === 'string') return end(after, true)
      adopt(after, 'Nothing left to review.')
      if (!ended && state.currentId !== was) showCurrent()
    } catch (error) {
      if (!ended) set({ ...state, message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (!ended) set({ ...state, busy: false })
    }
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async begin() {
      const statuses = await run.statuses(choice)
      if (ended) return
      if (typeof statuses === 'string') return end(statuses, true)
      begun = true
      set(withStatuses(state, statuses))
      if (!state.currentId)
        return end('Nothing to review: the ticked marks have nothing new or changed.')
      showCurrent()
    },
    async refresh() {
      if (ended || !begun || state.busy) return
      const token = ++asked
      const statuses = await run.statuses(choice)
      if (ended || token !== asked || state.busy) return
      if (typeof statuses === 'string') return end(statuses, true)
      if (sameStatuses(statuses, state.statuses)) return
      adopt(statuses, 'Nothing left to review.')
    },
    accept() {
      return accepted(state.currentId ? [state.currentId] : [], false)
    },
    acceptAll() {
      return accepted(
        reviewItems(state).map((proposal) => proposal.id),
        true,
      )
    },
    reject() {
      if (ended || state.busy || !state.currentId) return
      set(withRejected(state, state.currentId))
      if (!state.currentId) return end('Nothing left to review.')
      showCurrent()
    },
    step(delta) {
      if (ended || state.busy) return
      set({ ...stepped(state, delta), message: null })
      showCurrent()
    },
    pick(id) {
      if (ended || !reviewItems(state).some((proposal) => proposal.id === id)) return false
      if (!state.busy) set({ ...state, currentId: id, message: null })
      return true
    },
    end,
  }
}
