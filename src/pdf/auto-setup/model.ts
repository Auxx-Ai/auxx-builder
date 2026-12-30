/**
 * Auto-setup from the drawing index: what the registered steps (`./steps/index.ts`) suggest for the
 * PDF in front, as one checklist, and Apply's one mutation of the ticked rows of the ticked steps.
 *
 * - `loadAutoSetup` runs the steps' `load` (what they read beyond the index); `autoSetupOf` is
 *   pure over the document, its stored index and what was loaded.
 * - **State:** `indexing` while the index is still reading pages (rows of the pages read so far
 *   are offered), `ready` when a step has a row that can be applied, else `empty`.
 * - **Count** (AS4): the steps with at least one ticked row, and the split by discipline when it is
 *   offered and not blocked (`split`).
 * - **Split by discipline** (`split`): a section of its own before the steps, never part of Apply
 *   (a split makes new documents and is a project edit); its Review… opens the split dialog.
 * - **Levels that look like one** (`levelMerge`): a row of its own after the split, never part of
 *   Apply; its Review… opens Project › Levels and grids. It counts as work (the button's count and
 *   glow) like the split.
 * - **Apply** (AS5, AS11): `autoSetupMutation` combines the steps' mutations in registry order as
 *   one mutation, committed as one undo step labelled `AUTO_SETUP_LABEL`; nothing is written
 *   without it. **What works is applied**: a step that refuses (a throw, or the store's `checkView`
 *   after it) is taken back and listed in `skipped` with its reason, and a step that depends on a
 *   skipped one (`dependsOn`: scale regions on page scales) is skipped too; the whole is refused
 *   only when every step is.
 * - **By capability**: given the sheet store's `capabilities`, the steps it cannot write (labels
 *   and bookmarks on a project's sheets) are left out of both `loadAutoSetup` and `autoSetupOf`,
 *   and so of Apply, and the split by discipline (new files, a page edit) too.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { DocumentIndex } from '../drawing-index/index-view'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfAutoSetupStepKind } from '../model/auto-setup-mark'
import { type VolumeSplitOffer, volumeSplitOfferSignature } from '../volume-split/offer'
import { type LevelMergeOffer, levelMergeOfferSignature } from './level-merge-offer'
import type { SheetStoreCapabilities } from '../store/types'
import {
  type AnyAutoSetupStep,
  type AutoSetupChosenRow,
  type AutoSetupEnvironment,
  type AutoSetupReviewKind,
  type AutoSetupRow,
  type AutoSetupRowKind,
  autoSetupStepsFor,
  autoSetupWriteAllowed,
} from './step'
import { AUTO_SETUP_STEPS } from './steps'

/** The undo step's name of Apply (AS5). */
export const AUTO_SETUP_LABEL = 'Auto-setup'
export const AUTO_SETUP_NOTHING_MESSAGE = 'Auto-setup has nothing to apply.'

/** Rows per kind of a step. */
export type AutoSetupCounts = Record<AutoSetupRowKind, number>

/** One step of a computed Auto-setup. */
export interface AutoSetupStep {
  kind: PdfAutoSetupStepKind
  name: string
  rows: readonly AutoSetupRow[]
  counts: AutoSetupCounts
  /** Rows ticked by default. */
  ticked: number
  /** Where Review… goes. */
  review: AutoSetupReviewKind
}

export type AutoSetupState = 'indexing' | 'ready' | 'empty'

/** What Auto-setup offers for one PDF. */
export interface AutoSetup {
  documentId: string
  state: AutoSetupState
  /** Pages with every cheap pass of the index current, and the PDF's pages (the indexing note). */
  indexedPages: number
  pageCount: number
  /** One per registered step, in registry order (a step with no rows included). */
  steps: readonly AutoSetupStep[]
  /**
   * The split by discipline offered for the PDF, or null; not part of Apply.
   */
  split: VolumeSplitOffer | null
  /** Levels of the home project that look like one, or null. */
  levelMerge: LevelMergeOffer | null
  /**
   * The steps with at least one ticked row, an unblocked split and the levels that look like one
   * (AS4: the button's count).
   */
  count: number
  /** What the rows were computed from: Apply's mutation reads it (never shown). */
  readonly basis: AutoSetupBasis
}

/** What `autoSetupOf` computed from. */
export interface AutoSetupBasis {
  document: PdfDocument
  index: DocumentIndex
  data: ReadonlyMap<PdfAutoSetupStepKind, unknown>
  steps: readonly AnyAutoSetupStep[]
}

export interface AutoSetupInput {
  document: PdfDocument
  index: DocumentIndex
  /** What `loadAutoSetup` returned; absent: nothing loaded (steps without `load`). */
  data?: ReadonlyMap<PdfAutoSetupStepKind, unknown>
  /** The index's run of the PDF is going (pages yet to be read). */
  indexing?: boolean
  /** The split by discipline offered (`volumeSplitOffer`); absent: none. */
  split?: VolumeSplitOffer | null
  /** The levels that look like one (`levelMergeOffer`); absent: none. */
  levelMerge?: LevelMergeOffer | null
  /**
   * The sheet store's capabilities: the steps it cannot write are left out, and the split by
   * discipline where pages cannot change. Absent: every step.
   */
  capabilities?: SheetStoreCapabilities | null
}

const emptyCounts = (): AutoSetupCounts => ({
  add: 0,
  replace: 0,
  update: 0,
  choose: 0,
  skipped: 0,
})

/** A row's id: its step and its key. */
export const autoSetupRowId = (step: PdfAutoSetupStepKind, key: string): string => `${step}:${key}`

/** Whether `row` can be applied at all (not skipped). */
export const autoSetupRowApplicable = (row: Pick<AutoSetupRow, 'kind'>): boolean =>
  row.kind !== 'skipped'

/** A row's default tick: its draft's, else add and update; never a skipped or an unpicked choose row. */
const defaultTick = (kind: AutoSetupRowKind, ticked: boolean | undefined): boolean => {
  if (kind === 'skipped' || kind === 'choose') return false
  return ticked ?? (kind === 'add' || kind === 'update')
}

/** The steps' `load`, each step's result by kind (a step that fails loads nothing). */
export async function loadAutoSetup(
  document: PdfDocument,
  index: DocumentIndex,
  environment: AutoSetupEnvironment = {},
  options: {
    signal?: AbortSignal
    steps?: readonly AnyAutoSetupStep[]
    /** The sheet store's: the steps it cannot write load nothing. */
    capabilities?: SheetStoreCapabilities | null
  } = {},
): Promise<Map<PdfAutoSetupStepKind, unknown>> {
  const { signal, steps = AUTO_SETUP_STEPS } = options
  const data = new Map<PdfAutoSetupStepKind, unknown>()
  for (const step of autoSetupStepsFor(steps, options.capabilities)) {
    if (!step.load) continue
    try {
      data.set(step.kind, await step.load({ document, index, environment, signal }))
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === 'AbortError') throw error
    }
  }
  return data
}

/** What the steps suggest for `input.document` (see the file comment). Pure. */
export function autoSetupOf(
  input: AutoSetupInput,
  registered: readonly AnyAutoSetupStep[] = AUTO_SETUP_STEPS,
): AutoSetup {
  const { document, index, capabilities } = input
  const steps = autoSetupStepsFor(registered, capabilities)
  const data = input.data ?? new Map()
  const computed = steps.map((step): AutoSetupStep => {
    const seen = new Set<string>()
    const rows: AutoSetupRow[] = []
    const counts = emptyCounts()
    let ticked = 0
    const dataOf = (kind: PdfAutoSetupStepKind) => data.get(kind)
    for (const draft of step.rows({ document, index, data: data.get(step.kind), dataOf })) {
      // A key given twice is the step's mistake: the first row stands.
      if (seen.has(draft.key)) continue
      seen.add(draft.key)
      const row: AutoSetupRow = {
        ...draft,
        id: autoSetupRowId(step.kind, draft.key),
        step: step.kind,
        ticked: defaultTick(draft.kind, draft.ticked),
      }
      rows.push(row)
      counts[row.kind] += 1
      if (row.ticked) ticked += 1
    }
    return {
      kind: step.kind,
      name: step.name,
      rows,
      counts,
      ticked,
      review: step.review ?? 'table',
    }
  })
  // A split makes new files of the pages: not where pages cannot change (SG3).
  const pagesChange = !capabilities || autoSetupWriteAllowed('pages', capabilities)
  const split = pagesChange && input.split?.groups.length ? input.split : null
  const splitWork = !!split && !split.blocked
  const levelMerge = input.levelMerge?.pairs.length ? input.levelMerge : null
  const applicable =
    splitWork || !!levelMerge || computed.some((step) => step.rows.some(autoSetupRowApplicable))
  const indexing = !!input.indexing || index.state === 'partial'
  return {
    documentId: document.documentId,
    state: indexing ? 'indexing' : applicable ? 'ready' : 'empty',
    indexedPages: index.indexedPages,
    // The pages the index reads (a project tab's loaded sheets), not the view's.
    pageCount: index.pageCount,
    steps: computed,
    split,
    levelMerge,
    count:
      computed.filter((step) => step.ticked > 0).length +
      (splitWork ? 1 : 0) +
      (levelMerge ? 1 : 0),
    basis: { document, index, data, steps },
  }
}

/**
 * Whether `next` offers what `previous` does, row for row (state, counts, offers, every row with
 * its payload): a recompute that changed nothing keeps the setup it had, so the PDF app does not
 * render again for it. Apply reads only the rows, so the earlier basis serves.
 */
export function sameAutoSetup(previous: AutoSetup | null, next: AutoSetup | null): boolean {
  if (previous === next) return true
  if (!previous || !next) return false
  if (
    previous.documentId !== next.documentId ||
    previous.state !== next.state ||
    // Shown only while indexing; a project's page count moves with each sheet the scroll loads.
    (next.state === 'indexing' &&
      (previous.indexedPages !== next.indexedPages || previous.pageCount !== next.pageCount)) ||
    previous.count !== next.count ||
    previous.steps.length !== next.steps.length ||
    volumeSplitOfferSignature(previous.split) !== volumeSplitOfferSignature(next.split) ||
    !!previous.split?.blocked !== !!next.split?.blocked ||
    previous.split?.groups.length !== next.split?.groups.length ||
    levelMergeOfferSignature(previous.levelMerge) !== levelMergeOfferSignature(next.levelMerge)
  )
    return false
  return previous.steps.every((step, i) => {
    const other = next.steps[i]
    return (
      step.kind === other.kind &&
      step.rows.length === other.rows.length &&
      rowsText(step.rows) === rowsText(other.rows)
    )
  })
}

const rowsText = (rows: readonly AutoSetupRow[]): string => {
  try {
    return JSON.stringify(rows)
  } catch {
    // A payload that cannot be written out: never the same.
    return String(Math.random())
  }
}

/** Whether the split by discipline is offered and can be reviewed (not blocked). */
const autoSetupSplitOffered = (setup: AutoSetup | null): boolean =>
  !!setup?.split && !setup.split.blocked

/**
 * Whether Auto-setup has anything the user could apply or review (the button is enabled, AS1): a
 * step's applicable row, or the split by discipline.
 */
export const autoSetupHasWork = (setup: AutoSetup | null): boolean =>
  autoSetupSplitOffered(setup) ||
  !!setup?.levelMerge ||
  !!setup?.steps.some((step) => step.rows.some(autoSetupRowApplicable))

// ── Choosing rows ────────────────────────────────────────────────────────────────────────────

/**
 * What Apply writes (the popover's ticks, the review's, the agent's input), over the rows'
 * defaults.
 */
export interface AutoSetupSelection {
  /**
   * The steps to apply; absent: each step with a ticked row (a step with only unticked rows is
   * unticked, AS5).
   */
  steps?: readonly PdfAutoSetupStepKind[]
  /** Rows ticked or unticked over their defaults, by row id. */
  ticks?: Readonly<Record<string, boolean>>
  /** Only these rows (by id; of `steps` when given): the agent's `rows`. Ticks are ignored. */
  only?: readonly string[]
  /** The candidate picked for a choose row, by row id; picking one ticks the row. */
  choices?: Readonly<Record<string, string>>
}

/** A row's tick under `selection`. */
export function autoSetupRowTicked(row: AutoSetupRow, selection: AutoSetupSelection = {}): boolean {
  if (!autoSetupRowApplicable(row)) return false
  const choice = selection.choices?.[row.id]
  if (selection.only) return selection.only.includes(row.id)
  const tick = selection.ticks?.[row.id]
  if (tick !== undefined) return tick && (row.kind !== 'choose' || choice !== undefined)
  if (row.kind === 'choose') return choice !== undefined
  return row.ticked
}

/** The steps applied under `selection` (each with at least one ticked row). */
export function autoSetupStepTicked(
  step: AutoSetupStep,
  selection: AutoSetupSelection = {},
): boolean {
  if (selection.steps && !selection.steps.includes(step.kind)) return false
  return step.rows.some((row) => autoSetupRowTicked(row, selection))
}

/** The rows Apply writes, by step in registry order, or the reason it cannot. */
export function autoSetupChosenRows(
  setup: AutoSetup,
  selection: AutoSetupSelection = {},
): { kind: PdfAutoSetupStepKind; rows: AutoSetupChosenRow[] }[] | { refusal: string } {
  if (selection.only) {
    const known = new Set(setup.steps.flatMap((step) => step.rows.map((row) => row.id)))
    const unknown = selection.only.find((id) => !known.has(id))
    if (unknown) return { refusal: `Auto-setup has no row "${unknown}".` }
  }
  const out: { kind: PdfAutoSetupStepKind; rows: AutoSetupChosenRow[] }[] = []
  for (const step of setup.steps) {
    if (selection.steps && !selection.steps.includes(step.kind)) continue
    const rows: AutoSetupChosenRow[] = []
    for (const row of step.rows) {
      if (selection.only?.includes(row.id) && !autoSetupRowApplicable(row))
        return { refusal: `${row.id} is skipped: ${row.note ?? 'nothing to write'}.` }
      if (!autoSetupRowTicked(row, selection)) continue
      const choice = selection.choices?.[row.id]
      if (row.kind === 'choose') {
        if (choice === undefined) return { refusal: `Pick a candidate for ${row.id} first.` }
        if (!row.choices?.some((candidate) => candidate.id === choice))
          return { refusal: `${row.id} has no candidate "${choice}".` }
      }
      rows.push(choice === undefined ? row : { ...row, choice })
    }
    if (rows.length) out.push({ kind: step.kind, rows })
  }
  return out.length ? out : { refusal: AUTO_SETUP_NOTHING_MESSAGE }
}

/** A step of Apply that wrote. */
export interface AutoSetupAppliedStep {
  kind: PdfAutoSetupStepKind
  name: string
  rows: number
  summary: string
}

/** A step of Apply that was taken back (L2): its refusal, or the step it depends on skipped. */
export interface AutoSetupSkippedStep {
  kind: PdfAutoSetupStepKind
  name: string
  reason: string
}

/**
 * What Apply would write: the mutation, and the steps it applies and skips. Before the mutation
 * runs, `applied` lists every chosen step and `skipped` is empty; each run of the mutation (the
 * commit) sets both to what it wrote and took back (L2), so read them after the commit.
 */
export interface AutoSetupApplyPlan {
  mutate: HistoryMutation<PdfDocument>
  applied: AutoSetupAppliedStep[]
  skipped: AutoSetupSkippedStep[]
}

export interface AutoSetupApplyOptions {
  /**
   * The store's refusal of a candidate it would refuse at commit (`SheetStore.checkView`): asked
   * after each step, so a step whose writes the store cannot keep is skipped, not the whole.
   */
  check?: ((before: PdfDocument, after: PdfDocument) => string | null) | null
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** `target` made `source` again in place (a candidate taken back after a step refused). */
function restoreDocument(target: PdfDocument, source: PdfDocument): void {
  const out = target as unknown as Record<string, unknown>
  for (const key of Object.keys(out)) delete out[key]
  Object.assign(out, source)
}

/**
 * Apply's one mutation (AS5, L2): each applied step's mutation in registry order on the same
 * candidate. A step that throws, or whose result `options.check` refuses, is taken back (the
 * candidate as it was before it) and listed in `skipped`, as is a step whose `dependsOn` was
 * skipped; the mutation throws only when every step was skipped (the first reason). Or the reason
 * nothing can be applied.
 */
export function autoSetupMutation(
  setup: AutoSetup,
  selection: AutoSetupSelection = {},
  options: AutoSetupApplyOptions = {},
): AutoSetupApplyPlan | string {
  const chosen = autoSetupChosenRows(setup, selection)
  if ('refusal' in chosen) return chosen.refusal
  const { basis } = setup
  const parts = chosen.map(({ kind, rows }) => {
    const step = basis.steps.find((candidate) => candidate.kind === kind)!
    const input = {
      document: basis.document,
      index: basis.index,
      data: basis.data.get(kind),
      dataOf: (other: PdfAutoSetupStepKind) => basis.data.get(other),
    }
    return { step, rows, mutate: step.mutation(rows, input) }
  })
  const appliedOf = (part: (typeof parts)[number]): AutoSetupAppliedStep => ({
    kind: part.step.kind,
    name: part.step.name,
    rows: part.rows.length,
    summary: part.step.summary(part.rows.length),
  })
  const plan: AutoSetupApplyPlan = {
    mutate: (candidate, base) => {
      const applied: AutoSetupAppliedStep[] = []
      const skipped: AutoSetupSkippedStep[] = []
      for (const part of parts) {
        const { kind, name, dependsOn } = part.step
        const after = dependsOn && skipped.find((each) => each.kind === dependsOn)
        if (after) {
          skipped.push({ kind, name, reason: `${after.name} were skipped.` })
          continue
        }
        const before = clonePdfDocument(candidate)
        let reason: string | null
        try {
          part.mutate(candidate, base)
          reason = options.check?.(base, candidate) ?? null
        } catch (error) {
          reason = errorText(error)
        }
        if (reason === null) applied.push(appliedOf(part))
        else {
          restoreDocument(candidate, before)
          skipped.push({ kind, name, reason })
        }
      }
      plan.applied = applied
      plan.skipped = skipped
      if (!applied.length) throw new Error(skipped[0]?.reason ?? AUTO_SETUP_NOTHING_MESSAGE)
    },
    applied: parts.map(appliedOf),
    skipped: [],
  }
  return plan
}

/**
 * The toast after Apply: "Auto-setup: 112 scales, 37 regions", then what was skipped and why
 * (L2): "Skipped links: Sheet A-101 is not loaded yet. Try again."
 */
export const autoSetupAppliedText = (
  applied: AutoSetupApplyPlan['applied'],
  skipped: AutoSetupApplyPlan['skipped'] = [],
): string => {
  const head = `${AUTO_SETUP_LABEL}: ${applied.map((part) => part.summary).join(', ')}`
  if (!skipped.length) return head
  const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)
  return [
    sentence(head),
    ...skipped.map((part) => `Skipped ${part.name.toLowerCase()}: ${sentence(part.reason)}`),
  ].join(' ')
}

// ── Text ─────────────────────────────────────────────────────────────────────────────────────

/** A step's counts in the popover: "112 · 8 to replace · 9 to choose · 3 updates". */
export function autoSetupCountsText(step: AutoSetupStep): string {
  const { add, replace, update, choose, skipped } = step.counts
  const parts: string[] = []
  if (add) parts.push(String(add))
  if (update) parts.push(update === 1 ? '1 update' : `${update} updates`)
  if (replace) parts.push(`${replace} to replace`)
  if (choose) parts.push(`${choose} to choose`)
  if (!parts.length) parts.push(skipped ? `${skipped} skipped` : 'Nothing found')
  return parts.join(' · ')
}

/** The button's tooltip (AS4): "112 page scales · 37 scale regions", or why it is disabled (AS1). */
export function autoSetupTooltip(setup: AutoSetup | null): string {
  if (!setup) return 'Reading the drawing index…'
  const work = setup.steps.filter((step) => step.rows.some(autoSetupRowApplicable))
  const split = autoSetupSplitOffered(setup)
    ? `${setup.split!.groups.length} files by discipline`
    : null
  const levels = setup.levelMerge
    ? setup.levelMerge.pairs.length === 1
      ? '1 pair of levels to merge'
      : `${setup.levelMerge.pairs.length} pairs of levels to merge`
    : null
  if (!work.length && !split && !levels)
    return setup.state === 'indexing'
      ? `Indexing, ${setup.indexedPages} of ${setup.pageCount} pages`
      : 'Nothing to set up from the drawing index'
  return [
    ...(split ? [split] : []),
    ...(levels ? [levels] : []),
    ...work.map((step) => {
      const rows = step.rows.filter(autoSetupRowApplicable).length
      return `${rows} ${step.name.toLowerCase()}`
    }),
  ].join(' · ')
}

/**
 * What new work is (AS3): the applicable rows and what they suggest. A signature that differs from
 * the one last seen for the document makes the button glow again.
 */
export function autoSetupWorkSignature(setup: AutoSetup | null): string {
  if (!setup) return ''
  const split = volumeSplitOfferSignature(setup.split)
  const levels = levelMergeOfferSignature(setup.levelMerge)
  const text = [
    ...(split ? [split] : []),
    ...(levels ? [levels] : []),
    ...setup.steps.flatMap((step) =>
      step.rows
        .filter(autoSetupRowApplicable)
        .map((row) => `${row.id}=${row.kind}:${row.suggestion ?? ''}`),
    ),
  ]
    .sort()
    .join('\n')
  return text ? hashText(text) : ''
}

/** A short hash of `text` (32 bits, base 36): only compared, never read back. */
function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}
