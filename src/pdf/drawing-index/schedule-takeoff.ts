/**
 * Take off from schedules…, the planner layer. One `TakeoffRecipePlanner` per offered recipe
 * (`./linear-takeoff-recipe.ts` for `linear`) says what a kind's marks, problems and proposals are,
 * and turns chosen ones into one mutation. This file holds that contract and the pure rows the
 * dialog shows over it, with no heavy imports, since the panel uses it to decide on its button;
 * `./schedule-takeoff-host.ts` runs the planners in order.
 *
 * Proposals are plain data, in page mm with their page, available before anything is applied, so
 * `TFI-5` can draw them as ghosts and apply them one at a time (`TakeoffChoice.proposals`).
 *
 * No text here names an agent tool (TFI13).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type ScheduleKind,
  scheduleKindOfElement,
  scheduleKindOffered,
  scheduleKindUsedFor,
  SCHEDULE_KIND_DEFS,
  SCHEDULE_KINDS,
  type TakeoffRecipe,
} from '../drawing/schedule-kinds'
import type { PdfDocument } from '../model/document'

/** A place a problem can be gone to, in the shape the panel's Go to takes. */
export interface TakeoffPlace {
  documentId: string
  pageId: string
  atMm: { x: number; y: number } | null
}

export type TakeoffProblemCode =
  /** A mark with no tag the takeoff can use. */
  | 'no-tags'
  /** Every tag of the mark failed: says why (the plan's steel risk). */
  | 'places-nothing'
  | 'unplaced'
  | 'no-depth'
  | 'width-from-drawing'
  | 'overlap'
  /** A sheet with no scale at all: what lands there has no length. */
  | 'no-scale'
  /** A sheet that Apply gives its view's scale. */
  | 'scale-given'
  | 'locked'
  | 'on-linked-sheet'
  | 'page-unread'
  | 'not-indexed'
  /** A mark whose schedule gives no size that could be read. */
  | 'no-size'
  /** The tags against the schedule's quantity. */
  | 'count-differs'
  /** Tags taken as the same elements in a view at another scale. */
  | 'other-scale'
  /** Points counted before whose tag or schedule row is gone; never deleted. */
  | 'tag-gone'
  /** Points or a condition at a size the schedule no longer gives. */
  | 'old-size'
  /** A fixture schedule with few tags: its plans may use symbols. */
  | 'symbols-likely'
  /** Tags that read as marks of two kinds. */
  | 'shared-tags'
  | 'on-other-pdf'

export interface TakeoffProblem {
  code: TakeoffProblemCode
  /** A full sentence for a person. */
  text: string
  /** What the row's summary says of it, in place of a tally of its code ("Schedule says 142"). */
  short?: string
  /** The row it belongs to; null: the scope as a whole. */
  kind: ScheduleKind | null
  /** The mark (`TakeoffMarkSurvey.key`) it belongs to; null: the kind's or the scope's. */
  markKey: string | null
  place: TakeoffPlace | null
}

/** A mark as the index gives it, before any linework is read. */
export interface TakeoffMarkSurvey {
  /** `kind|MARK` folded. */
  key: string
  kind: ScheduleKind
  mark: string
  /** The schedule's size as written, or formatted from its sides; null: none. */
  size: string | null
  /** Tags the takeoff would use in this scope. */
  tags: number
  /** False: nothing to take off for it (no tags, or tags that do not count); no tick box. */
  selectable: boolean
  /** What one placed thing of the mark is called; absent: a run. */
  placedNoun?: { one: string; many: string }
}

/** What a recipe finds in a scope at once, straight from the index. */
export interface RecipeSurvey {
  recipe: TakeoffRecipe
  /** The kinds of this recipe found in the drawings, whether or not they have marks here. */
  kinds: readonly ScheduleKind[]
  marks: readonly TakeoffMarkSurvey[]
  /** Marks left out because a narrower scope holds none of their tags, by kind. */
  noTagsHere: Readonly<Partial<Record<ScheduleKind, number>>>
  problems: readonly TakeoffProblem[]
  /** The pages `readPage` must read, in order. */
  pageIds: readonly string[]
}

/** The shape of a proposal, page mm: what `TFI-5` draws. */
export type TakeoffProposalGeometry =
  | { shape: 'line'; points: readonly { x: number; y: number }[]; widthPaperMm: number | null }
  | { shape: 'point'; at: { x: number; y: number } }

/** One thing a recipe would make: a Linear per run, or (with `count`) a point per tag. */
export interface TakeoffProposal {
  /** `pageId|tagId` (`|kind` on a count), stable between runs on one reading; unique. */
  id: string
  recipe: TakeoffRecipe
  kind: ScheduleKind
  markKey: string
  mark: string
  /** What the strip calls it ("Beam B12"). */
  label: string
  documentId: string
  pageId: string
  tagIds: readonly string[]
  geometry: TakeoffProposalGeometry
}

export type TakeoffProposalStatus = 'new' | 'changed' | 'unchanged' | 'on-linked-sheet' | 'locked'

/**
 * Which proposals a plan takes: of `marks`, and when `proposals` is given only those (`TFI-5`'s
 * single Accept). Null: everything read.
 */
export interface TakeoffChoice {
  marks: ReadonlySet<string>
  proposals?: ReadonlySet<string>
}

export const choiceTakes = (
  choice: TakeoffChoice | null,
  proposal: Pick<TakeoffProposal, 'id' | 'markKey'>,
) =>
  !choice ||
  (choice.marks.has(proposal.markKey) && (!choice.proposals || choice.proposals.has(proposal.id)))

/** What one recipe would do with a choice. */
export interface RecipePlan {
  /** Null when nothing changes. Apply runs every recipe's in one step (TFI12). */
  mutate: HistoryMutation<PdfDocument> | null
  /** The state of each proposal taken, by id (TFI11). */
  statuses: ReadonlyMap<string, TakeoffProposalStatus>
  /** What applying would bring up: missing depths, scales given, locked, linked sheets. */
  problems: readonly TakeoffProblem[]
  /** The new markups' ids, to select them afterward if wanted. */
  markupIds: readonly string[]
  /** Sheets given a scale. */
  scalesGiven: number
  /** Which: two recipes can give one sheet its scale. */
  scalePageIds: readonly string[]
  /** Marks that need a depth (or what a recipe's condition still lacks). */
  depthsNeeded: number
}

/**
 * One recipe's planner. An instance belongs to one scope of one dialog opening and keeps what it
 * read. `survey` and `plan` are synchronous; only `readPage` is slow.
 */
export interface TakeoffRecipePlanner {
  recipe: TakeoffRecipe
  /** What one made thing is called, for the report. */
  noun: { one: string; many: string }
  /** At once from the index. Run again once the sheets are loaded (their scales may differ). */
  survey(): RecipeSurvey
  /** Reads one of `survey().pageIds`; a page that cannot be read becomes a problem, no rejection. */
  readPage(pageId: string): Promise<void>
  /** Every proposal read so far. Plain data. */
  proposals(): readonly TakeoffProposal[]
  /** What reading found so far: unplaced tags, overlaps, sheets with no scale, unread pages. */
  readProblems(): readonly TakeoffProblem[]
  /**
   * Plans `choice` on the document as it is now. `stamp` is for markups that will really be made;
   * a plan only shown does not need the author. A string is a refusal.
   */
  plan(choice: TakeoffChoice | null, stamp?: { author: string; now: string }): RecipePlan | string
  /**
   * A sentence when what was read no longer holds for the document as it is (a scale changed under
   * the proposals): Review on sheet ends rather than apply it. Absent: nothing a planner reads can go
   * stale.
   */
  stale?(): string | null
}

// ── What the drawings hold ──────────────────────────────────────────────────────────────────────

/** What a row calls a kind. Listed per kind so a new kind cannot go without a name. */
export const KIND_ROW_NAME: Readonly<Record<ScheduleKind, string>> = {
  door: 'Doors',
  window: 'Windows',
  column: 'Columns',
  beam: 'Beams',
  footing: 'Footings',
  finish: 'Finishes',
  room: 'Rooms',
  hardware: 'Hardware',
  fixture: 'Fixtures',
  equipment: 'Equipment',
  slab: 'Slab types',
  wall: 'Wall types',
  'grade-beam': 'Grade beams',
  pile: 'Piles',
  'drawing-list': 'Drawing list',
  'bar-bending': 'Bar bending',
  generic: 'Other tables',
}

/** A recipe in a row's words. */
export const RECIPE_ROW_NAME: Readonly<Record<TakeoffRecipe, string>> = {
  linear: 'Linear',
  count: 'Count',
  conditions: 'Conditions',
  none: '',
  check: '',
}

/** The kind an index element lists. */
export const kindOfElement = (element: {
  elementKind: string
  otherKind?: string
}): ScheduleKind | null =>
  scheduleKindOfElement(element.elementKind, element.otherKind)?.kind ?? null

/** Whether Take off from schedules… shows (TFI9): a kind found has a recipe that takes off. */
export const anyScheduleKindOffered = (
  elements: readonly { elementKind: string; otherKind?: string }[],
): boolean =>
  elements.some((element) => {
    const kind = kindOfElement(element)
    return !!kind && scheduleKindOffered(kind)
  })

/** A kind the drawings hold, with what a row with no action says of it. */
export interface FoundKind {
  kind: ScheduleKind
  /** Schedule tables of the kind. */
  tables: number
  /** Marks or types listed by its rows. */
  elements: number
}

/** The kinds found (TFI7): a schedule table of the kind, or an element of it. */
export function foundKinds(
  schedules: readonly { reading: { kind: ScheduleKind } }[],
  elements: readonly { elementKind: string; otherKind?: string }[],
): FoundKind[] {
  const tables = new Map<ScheduleKind, number>()
  for (const schedule of schedules)
    tables.set(schedule.reading.kind, (tables.get(schedule.reading.kind) ?? 0) + 1)
  const listed = new Map<ScheduleKind, number>()
  for (const element of elements) {
    const kind = kindOfElement(element)
    if (kind) listed.set(kind, (listed.get(kind) ?? 0) + 1)
  }
  return SCHEDULE_KINDS.filter((kind) => tables.has(kind) || listed.has(kind)).map((kind) => ({
    kind,
    tables: tables.get(kind) ?? 0,
    elements: listed.get(kind) ?? 0,
  }))
}

// ── The dialog's rows ───────────────────────────────────────────────────────────────────────────

export interface TakeoffTally {
  placed: number
  unplaced: number
  new: number
  changed: number
  unchanged: number
  onLinkedSheet: number
  locked: number
}

const emptyTally = (): TakeoffTally => ({
  placed: 0,
  unplaced: 0,
  new: 0,
  changed: 0,
  unchanged: 0,
  onLinkedSheet: 0,
  locked: 0,
})

export interface TakeoffMarkRow extends TakeoffMarkSurvey, TakeoffTally {
  problems: TakeoffProblem[]
}

export interface ScheduleTakeoffRow {
  kind: ScheduleKind
  name: string
  /** True: the row takes off, with a tick box. False: it only says what was found. */
  offered: boolean
  recipeName: string
  usedFor: string
  /** "42 marks", or "8 types" and "1 table" on a row with no action. */
  countText: string
  tags: number
  marks: TakeoffMarkRow[]
  tally: TakeoffTally
  /** Of the kind as a whole, not of one mark: sheets given a scale, unread sheets. */
  problems: TakeoffProblem[]
  /** Marks with no tag in a narrower scope. */
  noTagsHere: number
}

/** A planner's state as the rows read it. */
export interface RecipeState {
  survey: RecipeSurvey
  proposals: readonly TakeoffProposal[]
  readProblems: readonly TakeoffProblem[]
  /** Absent while its pages are being read. */
  plan?: Pick<RecipePlan, 'statuses' | 'problems'>
}

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

const STATUS_FIELD: Readonly<
  Record<TakeoffProposalStatus, 'new' | 'changed' | 'unchanged' | 'onLinkedSheet' | 'locked'>
> = {
  new: 'new',
  changed: 'changed',
  unchanged: 'unchanged',
  'on-linked-sheet': 'onLinkedSheet',
  locked: 'locked',
}

/**
 * The rows: offered kinds in the registry's order, then the kinds with no action with their Used
 * for words (TFI7, the plan's sketch). The rows fill in as `states` do: the tag counts come first
 * and placed and unplaced follow.
 */
export function scheduleTakeoffRows(
  states: readonly RecipeState[],
  found: readonly FoundKind[],
): ScheduleTakeoffRow[] {
  const offered: ScheduleTakeoffRow[] = []
  const planned = new Set<ScheduleKind>()
  for (const state of states) {
    const problems = [
      ...state.survey.problems,
      ...state.readProblems,
      ...(state.plan?.problems ?? []),
    ]
    const marks = new Map<string, TakeoffMarkRow>(
      state.survey.marks.map((mark) => [
        mark.key,
        { ...mark, ...emptyTally(), problems: [] as TakeoffProblem[] },
      ]),
    )
    for (const proposal of state.proposals) {
      const mark = marks.get(proposal.markKey)
      if (!mark) continue
      mark.placed++
      const status = state.plan?.statuses.get(proposal.id)
      if (status) mark[STATUS_FIELD[status]]++
    }
    for (const problem of problems) {
      const mark = problem.markKey ? marks.get(problem.markKey) : undefined
      if (!mark) continue
      mark.problems.push(problem)
      if (problem.code === 'unplaced') mark.unplaced++
    }
    for (const kind of state.survey.kinds) {
      planned.add(kind)
      const own = [...marks.values()].filter((mark) => mark.kind === kind)
      const tally = emptyTally()
      for (const mark of own)
        for (const field of Object.keys(tally) as (keyof TakeoffTally)[])
          tally[field] += mark[field]
      offered.push({
        kind,
        name: KIND_ROW_NAME[kind],
        offered: true,
        recipeName: RECIPE_ROW_NAME[state.survey.recipe],
        usedFor: scheduleKindUsedFor(kind),
        countText: counted(own.length, 'mark'),
        tags: own.reduce((sum, mark) => sum + mark.tags, 0),
        // Marks with something to take off first, then in the index's order.
        marks: [...own].sort((a, b) => Number(b.selectable) - Number(a.selectable)),
        tally,
        problems: problems.filter((problem) => problem.kind === kind && !problem.markKey),
        noTagsHere: state.survey.noTagsHere[kind] ?? 0,
      })
    }
  }
  const rest = found
    .filter(({ kind }) => !planned.has(kind))
    .map(({ kind, tables, elements }): ScheduleTakeoffRow => {
      const role = SCHEDULE_KIND_DEFS[kind].role
      return {
        kind,
        name: KIND_ROW_NAME[kind],
        offered: false,
        recipeName: '',
        usedFor: scheduleKindUsedFor(kind),
        countText: elements
          ? counted(elements, role === 'type' ? 'type' : 'mark')
          : counted(tables, 'table'),
        tags: 0,
        marks: [],
        tally: emptyTally(),
        problems: [],
        noTagsHere: 0,
      }
    })
  return [
    ...[...offered].sort((a, b) => SCHEDULE_KINDS.indexOf(a.kind) - SCHEDULE_KINDS.indexOf(b.kind)),
    ...rest,
  ]
}

/** The problems of the scope as a whole. */
export const scopeProblems = (states: readonly RecipeState[]): TakeoffProblem[] =>
  states.flatMap((state) =>
    [...state.survey.problems, ...state.readProblems, ...(state.plan?.problems ?? [])].filter(
      (problem) => !problem.kind,
    ),
  )

/** Every problem of a row: its marks' and its own. */
export const rowProblems = (row: ScheduleTakeoffRow): TakeoffProblem[] => [
  ...row.problems,
  ...row.marks.flatMap((mark) => mark.problems),
]

const PROBLEM_WORDS: readonly (readonly [TakeoffProblemCode, string])[] = [
  ['no-tags', 'no tags'],
  ['places-nothing', 'place nothing'],
  ['no-depth', 'no depth'],
  ['unplaced', 'unplaced'],
  ['no-scale', 'no scale'],
  ['scale-given', 'given a scale'],
  ['width-from-drawing', 'width from the drawing'],
  ['overlap', 'overlap'],
  ['locked', 'locked'],
  ['on-linked-sheet', 'on a linked sheet'],
  ['page-unread', 'unread'],
  ['not-indexed', 'not indexed'],
  ['no-size', 'no size'],
  ['count-differs', 'differ from the schedule'],
  ['other-scale', 'tagged at another scale too'],
  ['tag-gone', 'with points left from before'],
  ['old-size', 'at another size'],
  ['symbols-likely', 'may be shown by symbols'],
  ['shared-tags', 'share tags with another mark'],
  ['on-other-pdf', 'also on another PDF'],
]

/** A row's problems in a few words: "6 no depth, 11 unplaced" (TFI10: beside the kind). */
export function problemSummary(problems: readonly TakeoffProblem[]): string {
  const byCode = new Map<TakeoffProblemCode, number>()
  for (const problem of problems) byCode.set(problem.code, (byCode.get(problem.code) ?? 0) + 1)
  const shorts = new Map(
    problems.flatMap((problem) => (problem.short ? [[problem.code, problem.short] as const] : [])),
  )
  return PROBLEM_WORDS.flatMap(([code, words]) =>
    shorts.has(code)
      ? [shorts.get(code) as string]
      : byCode.has(code)
        ? [`${byCode.get(code)} ${words}`]
        : [],
  ).join(', ')
}

/** A tally's re-run words (TFI11): "5 new, 2 changed, 3 unchanged". */
export function statusSummary(tally: TakeoffTally): string {
  return [
    tally.new ? `${tally.new} new` : null,
    tally.changed ? `${tally.changed} changed` : null,
    tally.unchanged ? `${tally.unchanged} unchanged` : null,
  ]
    .filter(Boolean)
    .join(', ')
}

// ── Ticks ───────────────────────────────────────────────────────────────────────────────────────

/** The marks that can be chosen: unticked ones are kept apart, so every kind starts ticked (TFI10). */
export function chosenMarkKeys(
  rows: readonly ScheduleTakeoffRow[],
  unticked: ReadonlySet<string>,
): Set<string> {
  const chosen = new Set<string>()
  for (const row of rows)
    if (row.offered)
      for (const mark of row.marks)
        if (mark.selectable && !unticked.has(mark.key)) chosen.add(mark.key)
  return chosen
}

/** A row's tick box. A kind with nothing to take off here still reads ticked (TFI10). */
export function rowTick(
  row: Pick<ScheduleTakeoffRow, 'marks'>,
  unticked: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const marks = row.marks.filter((mark) => mark.selectable)
  const off = marks.filter((mark) => unticked.has(mark.key)).length
  return off === 0 ? true : off === marks.length ? false : 'indeterminate'
}

/** `unticked` with a whole row turned on or off. */
export function withRowTicked(
  row: Pick<ScheduleTakeoffRow, 'marks'>,
  unticked: ReadonlySet<string>,
  ticked: boolean,
): Set<string> {
  const next = new Set(unticked)
  for (const mark of row.marks) {
    if (ticked) next.delete(mark.key)
    else if (mark.selectable) next.add(mark.key)
  }
  return next
}

// ── The report ──────────────────────────────────────────────────────────────────────────────────

/** What a choice comes to, as the dialog's footer says it and Apply reports it. */
export interface TakeoffSummary {
  noun: { one: string; many: string }
  new: number
  changed: number
  unchanged: number
  onLinkedSheet: number
  locked: number
  scalesGiven: number
  depthsNeeded: number
  unplaced: number
  /** Whether Apply would change the document. */
  changes: boolean
}

/** A summary in words: `done` for the report after Apply, otherwise what Apply will do. */
export function takeoffSummaryText(summary: TakeoffSummary, done: boolean): string {
  const made = summary.new
    ? `${counted(summary.new, summary.noun.one, summary.noun.many)} ${done ? 'taken off' : 'to take off'}`
    : `No new ${summary.noun.many}`
  return [
    made,
    summary.changed ? `${summary.changed} ${done ? 'updated' : 'to update'}` : null,
    summary.unchanged ? `${summary.unchanged} unchanged` : null,
    summary.onLinkedSheet ? `${summary.onLinkedSheet} already measured on a linked sheet` : null,
    summary.locked ? `${summary.locked} locked, left as they are` : null,
    summary.scalesGiven
      ? `${counted(summary.scalesGiven, 'sheet')} ${done ? 'given a scale' : 'to be given a scale'}`
      : null,
    summary.depthsNeeded ? `${counted(summary.depthsNeeded, 'mark')} with no depth` : null,
    summary.unplaced ? `${counted(summary.unplaced, 'tag')} not placed` : null,
  ]
    .filter(Boolean)
    .join(', ')
}
