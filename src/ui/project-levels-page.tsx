/**
 * Project › Levels and grids (the review of the drawings' levels) and the overview's levels ×
 * disciplines.
 *
 * One table of saved and proposed levels (`levelTableRows`, `./project-levels-model.ts`), doubtful
 * first: names (a renamed level keeps its old name as an alias), aliases, order (a saved level's grip
 * or its ⋯ menu), elevations per discipline, a level added or removed. The proposals and every
 * action on them come from `useLevelReview` (`./level-review-port.ts`), which reads the same stored
 * index as the Drawing index in any app; where there is no port, or until it has read, the page works
 * on the saved levels alone. Confirm, Confirm all, Reject, Restore and Merge into… mean what they mean
 * in the Drawing index, while editing a proposal saves it as Edited (`keepProposed`).
 *
 * Each level is a Floor or a Reference, and a floor has an Up to, a height calculated from it or
 * typed, and a Deduct above. A height differs by discipline, so the table shows one at a time
 * (Height from); the values themselves are plain ids and numbers on `ProjectLevel`.
 *
 * The page changes the project only through the `edit` it is given (the settings dialog's draft: OK
 * writes the changes as one step of the project's history, Cancel drops them); a change that
 * refuses is not drafted: a typed field reports it through `onInvalid` (OK waits), a button shows
 * it here.
 *
 * Merging levels: rows ticked and **Merge into…** pick the level that stays (preselected on the
 * newest drawings' name) and merge the others into it (names, elevations, the views naming them,
 * one step); suggestions lead the table with Merge… and Dismiss (remembered in the project); a
 * merged level is listed under the table with **Unmerge** (`unmergeProjectLevel`).
 *
 * A level's chevron opens its views, and the last row, At no level, the views the index places at
 * none (`./project-levels-views.tsx`): each view's level, aspect and coverage go through the draft,
 * and Go to and an elevation's source leave the dialog for the drawing (`leave`, LR8, LR9,
 * `./project-levels-go-to.ts`).
 *
 * Shifts stay in Check revision links: a notice above the table for each one detected and the
 * applied rules listed under it, read-only, each with the way to that dialog. Confirm on levels a
 * detected shift covers asks first (LR16, `./level-shift-warning.ts`); nothing else waits on them.
 *
 * The index status line: how much of the drawings the stored index has read. The grid is
 * `./project-levels-grid-section.tsx`.
 *
 * The overview's card (`ProjectLevelsCard`): a row per saved level (highest first) and a column per
 * discipline with sheets at a level, each cell the register sheets whose views the level
 * classifications put there; an empty cell is a check. A sheet opens its current revision's PDF.
 */
import { CheckCheck, ChevronDown, Layers, Merge, Plus, RotateCcw, Split, X } from 'lucide-react'
import { type ComponentProps, Fragment, type ReactNode, useMemo, useState } from 'react'
import {
  dismissLevelMerge,
  type LevelMergeChange,
  mergeProjectLevels,
  savedLevelMergeSuggestions,
  savedNewestLevelId,
  savedSuggestionLevels,
  unmergeProjectLevel,
} from '../persistence/level-merge'
import { applyLevelReviewPatch } from '../persistence/level-review-patch'
import { levelShiftWords } from '../persistence/level-shifts'
import { patchProjectDocument, type ProjectDocument } from '../persistence/project-document'
import {
  addLevel,
  confirmProjectLevels,
  defaultUpToLevel,
  levelDisciplineGrid,
  levelElevation,
  levelHeight,
  type LevelsEdit,
  levelUpTo,
  moveLevel,
  orderedLevels,
  type ProjectLevel,
  removeLevel,
  renameLevel,
  setLevelAliases,
  setLevelDeductAbove,
  setLevelElevation,
  setLevelHeight,
  setLevelRole,
  setLevelUpTo,
} from '../persistence/project-levels'
import {
  isSetDiscipline,
  SET_DISCIPLINE_LABELS,
  type SetDiscipline,
} from '../persistence/set-disciplines'
import { requestProjectDialog } from '../shell/project-dialog-request'
import { parseLength } from '../units/length'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import { DragCard } from './components/drag-ghost'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { IconButton } from './components/icon-button'
import { useConfirm } from './hooks/use-confirm'
import { Notice } from './components/notice'
import { toast } from './components/sonner'
import { ReorderList } from './components/reorder-list'
import { DataTable, type DataTableColumn, useDataTableExpanded } from './data-table'
import type { ExpandSource } from './lib/expand/scope'
import { type LevelMergeChoice, LevelMergeDialog } from './level-merge-dialog'
import {
  LEVEL_FILTER_NAMES,
  LEVEL_FILTERS,
  type LevelFilter,
  levelShown,
} from './level-review-names'
import {
  type LevelReviewAction,
  type LevelReviewRow,
  type LevelReviewStatus,
  useLevelReview,
} from './level-review-port'
import { confirmPastShifts } from './level-shift-warning'
import { ProjectGridSection } from './project-levels-grid-section'
import {
  confirmAllCount,
  confirmSavedLevels,
  draftEdit,
  type Drafted,
  elevationText,
  heightLevelsOf,
  keepProposedLevel,
  levelTableRows,
  type ProjectLevelsPageProps,
  savedMoveSteps,
  viewHoldsText,
} from './project-levels-model'
import { type LevelPlace, openLevelPlace, placeOfView } from './project-levels-go-to'
import { LevelGripSpace, type LevelRowValues, ProjectLevelRow } from './project-levels-row'
import { type LevelViewActions, LevelViewRows, ProjectUnplacedRow } from './project-levels-views'

export type { ProjectLevelsPageProps } from './project-levels-model'

/** The disciplines a level always shows an elevation for (others when one is saved). */
const ELEVATION_DISCIPLINES: readonly SetDiscipline[] = ['architectural', 'structural']

/** Said where Merge is offered (LR1): the two ways to line up names are easily confused. */
const MERGE_VERSUS_SHIFT =
  'A merge joins two names everywhere. A shift or Same level as…, in Check revision links, applies to one issue.'

/** The shift notice's second sentence: the Confirm-before-shift test's answer (LR4). */
const SHIFT_FIRST =
  'Fix this first: a rule added after Confirm all leaves views on the wrong floors and an extra level.'

/** Why an action needing the index waits or is missing. */
const READING_REASON = 'Still reading the drawing index.'
const WORKING_REASON = 'Working on the last change.'
const NO_INDEX_REASON = 'This needs the drawing index, which is not available here.'

/** The At no level row's key among the rows that open (no level's key, `levelRowKey`). */
const UNPLACED_ROW = 'unplaced'

/** The project after a merge or an unmerge (its levels, findings and dismissals), or the refusal. */
function withMerge(project: ProjectDocument, change: LevelMergeChange): ProjectDocument | string {
  if ('refusal' in change) return change.refusal
  return patchProjectDocument(project, {
    levels: change.levels,
    findings: change.findings,
    dismissedLevelMerges: change.dismissedLevelMerges as [string, string][],
  })
}

/** "Structural: 3 sheets, Architectural: 1 sheet" of a saved level, or its elevations' disciplines. */
function holdsText(disciplines: Partial<Record<string, number>>): string {
  return Object.entries(disciplines)
    .filter(([, count]) => count)
    .map(([discipline, count]) => {
      const label = SET_DISCIPLINE_LABELS[discipline as SetDiscipline] ?? discipline
      return `${label}: ${count} sheet${count === 1 ? '' : 's'}`
    })
    .join(', ')
}

/** The project with its level list after `edit`, or the refusal. */
function withLevels(project: ProjectDocument, edit: LevelsEdit): ProjectDocument | string {
  if ('refusal' in edit) return edit.refusal
  return patchProjectDocument(project, { levels: edit })
}

/**
 * The index status line (LR7): muted while reading and indexing; a `Notice` where the list says less
 * than the drawings do (not indexed on this device).
 */
function LevelIndexStatus({ status }: { status: LevelReviewStatus }) {
  if (!status.text) return null
  return status.state === 'not-indexed' ? (
    <div data-testid="project-levels-index-status">
      <Notice tone="info" layout="box">
        {status.text}
      </Notice>
    </div>
  ) : (
    <p className="text-xs text-muted-foreground" data-testid="project-levels-index-status">
      {status.text}
    </p>
  )
}

/** The way to the dialog that owns shifts (LR4). */
function CheckRevisionLinks({ onOpen }: { onOpen: () => void }) {
  return (
    <Button size="xs" variant="outline" className="shrink-0" onClick={onOpen}>
      Check revision links…
    </Button>
  )
}

/** A bar button: `reason`, when given, disables it and says why (never disabled without a reason). */
function LevelAction({
  reason,
  tooltip,
  ...props
}: { reason: string | null; tooltip: string } & Omit<
  ComponentProps<typeof IconButton>,
  'disabledReason' | 'tooltip'
>) {
  return (
    <IconButton
      size="xs"
      variant="outline"
      wrap
      tooltip={tooltip}
      {...(reason ? { disabledReason: reason } : {})}
      {...props}
    />
  )
}

const counted = (text: string, count: number) => (count > 1 ? `${text} (${count})` : text)

/** Project › Levels and grids (see the file comment). */
export function ProjectLevelsPage({ project, edit, onInvalid, leave }: ProjectLevelsPageProps) {
  const reviewState = useLevelReview(project)
  const review = reviewState.state === 'ready' ? reviewState.review : null
  const reading = reviewState.state === 'loading'
  /** An action is being worked out off this thread: buttons wait, the page stays usable. */
  const [working, setWorking] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const [filter, setFilter] = useState<LevelFilter>('open')
  /** The discipline the Height column reads (PLV12); the sheet's, once takeoff reads it. */
  const [heightDiscipline, setHeightDiscipline] = useState<SetDiscipline>('structural')
  const [merging, setMerging] = useState<{ ids: string[]; preselected: string | null } | null>(null)
  const [confirm, ConfirmDialog] = useConfirm()
  const expanded = useDataTableExpanded()
  const levels = [...orderedLevels(project.levels ?? [])].reverse()
  const rows = useMemo(() => levelTableRows(project, review), [project, review])
  const shown = rows.filter((row) => levelShown(filter, row))
  const heightLevels = useMemo(() => heightLevelsOf(project, rows), [project, rows])
  const valuesOf = (row: LevelReviewRow): LevelRowValues => {
    const own = heightLevels.find((level) => level.id === row.id)
    const upTo = levelUpTo(heightLevels, row.id)
    const fallback = defaultUpToLevel(heightLevels, row.id)
    return {
      reference: own?.role === 'reference',
      // A level named by hand, unless it no longer reads as one: then the default stands.
      upToId: own?.upToLevelId && upTo && upTo.id !== fallback?.id ? upTo.id : null,
      defaultUpTo: fallback?.name ?? null,
      upToChoices: [...heightLevels]
        .sort((a, b) => b.order - a.order)
        .filter((level) => level.id !== row.id)
        .map(({ id, name }) => ({ id, name })),
      height: levelHeight(heightLevels, row.id, heightDiscipline),
      deductAboveMm: project.levels?.find((level) => level.id === row.id)?.deductAboveMm ?? null,
    }
  }
  const shownSaved = shown.filter((row) => row.saved).map((row) => row.id)
  const savedIds = levels.map((level) => level.id)
  const chosen = shown.filter((row) => ticked.has(row.id))
  const chosenOpen = chosen.filter((row) => row.status !== 'rejected')
  const chosenRejected = chosen.filter((row) => row.status === 'rejected')
  const rejectedCount = rows.filter((row) => row.status === 'rejected').length
  const suggestions = review
    ? review.suggestions
    : savedLevelMergeSuggestions(project).map(({ levels: [a, b], text, detail }) => ({
        levels: [a.id, b.id] as [string, string],
        text,
        detail,
      }))
  const suggestionLevels = new Map(savedSuggestionLevels(project).map((each) => [each.id, each]))
  const mergeChoices: LevelMergeChoice[] | null = merging
    ? merging.ids.flatMap((id) => {
        const row = rows.find((each) => each.id === id)
        if (!row) return []
        const holds = review
          ? viewHoldsText(row.views, (discipline) =>
              isSetDiscipline(discipline) ? SET_DISCIPLINE_LABELS[discipline] : discipline,
            )
          : holdsText(suggestionLevels.get(id)?.disciplines ?? {})
        return [{ id, name: row.name, aliases: row.aliases, ...(holds && { holds }) }]
      })
    : null
  const openMerge = (ids: string[]) =>
    setMerging({
      ids,
      preselected: review ? review.actions.newestLevel(ids) : savedNewestLevelId(project, ids),
    })
  /** Drafts a whole-project change; a refusal is shown. Whether it was drafted. */
  const changeProject = (label: string, run: (current: ProjectDocument) => Drafted) => {
    const refused = draftEdit(project, edit, label, run)
    setRefusal(refused)
    return refused === null
  }
  /**
   * An action of the review: worked out by the worker on the draft as shown, then its plain patch
   * drafted, replayed on the project as it is at OK. A refusal is shown. Whether it was drafted.
   */
  const runAction = async (label: string, action: LevelReviewAction) => {
    if (!review || working) return false
    setWorking(true)
    try {
      const result = await review.actions.run(action)
      if ('refusal' in result) {
        setRefusal(result.refusal)
        return false
      }
      setRefusal(null)
      edit(label, (current) => applyLevelReviewPatch(current, result))
      return true
    } catch {
      setRefusal('That could not be worked out. Try again.')
      return false
    } finally {
      setWorking(false)
    }
  }
  /** Drafts a change of the ticked rows, whose ticks it takes off. */
  const changeTicked = (label: string, run: (current: ProjectDocument) => Drafted) => {
    if (changeProject(label, run)) setTicked(new Set())
  }
  /** `runAction` on the ticked rows, whose ticks it takes off. */
  const actOnTicked = (label: string, action: LevelReviewAction) => {
    void runAction(label, action).then((done) => done && setTicked(new Set()))
  }
  const merged = levels.flatMap((level) =>
    (level.mergedFrom ?? []).map((merge) => ({ level, merge })),
  )
  const disciplines = [
    ...ELEVATION_DISCIPLINES,
    ...new Set(
      rows
        .flatMap((row) => row.elevations)
        .map((each) => each.discipline)
        .filter((discipline) => !ELEVATION_DISCIPLINES.includes(discipline)),
    ),
  ]
  const allTicked = shown.length > 0 && chosen.length === shown.length
  /** The views at no level: under the same filters as the Drawing index lists them. */
  const unplaced = review && filter !== 'confirmed' && filter !== 'rejected' ? review.unplaced : []
  /** Out of the dialog to a place on a drawing, asking about pending edits first (LR9). */
  const goTo = (place: LevelPlace) => {
    const open = () => {
      if (!openLevelPlace(project, place)) toast.error('That sheet cannot be opened here.')
    }
    if (leave) leave(open)
    else open()
  }
  const viewActions: LevelViewActions | null = review && {
    levels: rows
      .filter((row) => row.status !== 'rejected')
      .sort((a, b) => b.order - a.order)
      .map((row) => ({ value: row.id, label: row.name })),
    aspects: review.viewChoices.aspects,
    coverages: review.viewChoices.coverages,
    setLevels: (view, levelIds) => {
      void runAction('Set view levels', { kind: 'view-levels', viewKey: view.key, levelIds })
    },
    place: (view, levelId) => {
      void runAction(levelId ? 'Place view at level' : 'Clear view level', {
        kind: 'place-view',
        viewKey: view.key,
        levelId,
      })
    },
    setAspect: (view, aspect) => {
      void runAction('Set view aspect', { kind: 'view-aspect', viewKey: view.key, value: aspect })
    },
    setCoverage: (view, coverage) => {
      void runAction('Set view coverage', {
        kind: 'view-coverage',
        viewKey: view.key,
        value: coverage,
      })
    },
    goTo: (view) => goTo(placeOfView(view)),
  }
  // The expand and collapse keys: the levels with views, and At no level, one level; only where the
  // rows open to their views.
  const expandSource: ExpandSource | null =
    review && viewActions
      ? {
          nodes: () => [
            ...shown.map((row) => ({
              id: row.key,
              parentId: null,
              hasChildren: row.views.length > 0,
              open: expanded.isOpen(row.key),
            })),
            {
              id: UNPLACED_ROW,
              parentId: null,
              hasChildren: unplaced.length > 0,
              open: expanded.isOpen(UNPLACED_ROW),
            },
          ],
          apply: expanded.apply,
        }
      : null
  const columns: DataTableColumn[] = [
    {
      key: 'name',
      heading: (
        <span className="flex items-center gap-1">
          <LevelGripSpace />
          <Checkbox
            aria-label="Select every level shown"
            checked={allTicked ? true : chosen.length ? 'indeterminate' : false}
            data-testid="project-levels-select-all"
            onCheckedChange={(checked) =>
              setTicked(new Set(checked === true ? shown.map((row) => row.id) : []))
            }
          />
          Level
        </span>
      ),
      width: review ? 240 : 210,
    },
    { key: 'aliases', heading: 'Also named', width: 150 },
    { key: 'type', heading: 'Type', width: 90 },
    ...disciplines.map((discipline) => ({
      key: discipline,
      heading: SET_DISCIPLINE_LABELS[discipline],
      width: 100,
      widthKey: 'elevation',
    })),
    { key: 'upTo', heading: 'Up to', width: 130 },
    { key: 'height', heading: 'Height', width: 210 },
    { key: 'deductAbove', heading: 'Deduct above', width: 90 },
    ...(review ? [{ key: 'views', heading: 'Views', width: 90 }] : []),
    { key: 'status', heading: 'Status', width: 90 },
    ...(review ? [{ key: 'check', heading: 'Check', width: 200 }] : []),
  ]
  /** Drafts an edit of the list read from the project as it is then; a refusal is shown. */
  const change = (label: string, run: (levels: readonly ProjectLevel[]) => LevelsEdit) =>
    changeProject(label, (current) => withLevels(current, run(current.levels ?? [])))
  /** A typed field's refusal (or none) reported to the dialog, and given back to the cell. */
  const field = (key: string, reason: string | null) => {
    onInvalid?.(key, reason)
    return reason
  }
  /**
   * Drafts an edit of one row's level; a proposal is saved first, as Edited, so it has a saved level
   * to change. The refusal is given back to the typed cell.
   */
  const editRow = (
    row: LevelReviewRow,
    label: string,
    run: (levels: readonly ProjectLevel[]) => LevelsEdit,
    /** Another level the edit names: a proposal is saved too, so what is saved names a saved level. */
    alsoKeep?: string,
  ) =>
    draftEdit(project, edit, label, (current) => {
      const kept =
        row.saved || !review ? current : keepProposedLevel(current, review.levels, row.id)
      if ('refusal' in kept) return kept
      const both = alsoKeep && review ? keepProposedLevel(kept, review.levels, alsoKeep) : kept
      if ('refusal' in both) return both
      return withLevels(both, run(both.levels ?? []))
    })
  /** A typed length of a floor (blank removes it); text as the cell showed it changes nothing. */
  const lengthField = (
    row: LevelReviewRow,
    key: string,
    label: string,
    unit: 'ft' | 'in',
    shown: string,
    hasOwn: boolean,
    run: (levels: readonly ProjectLevel[], mm: number | null) => LevelsEdit,
    text: string,
  ) => {
    if (!text.trim()) {
      if (!hasOwn) return field(key, null)
      return field(
        key,
        editRow(row, label, (list) => run(list, null)),
      )
    }
    if (text.trim() === shown) return field(key, null)
    const parsed = parseLength(text, unit)
    if (!parsed.ok) return field(key, parsed.error)
    return field(
      key,
      editRow(row, label, (list) => run(list, parsed.millimeters)),
    )
  }
  const fieldsOf = (row: LevelReviewRow, values: LevelRowValues) => ({
    role: (role: 'floor' | 'reference') =>
      setRefusal(editRow(row, 'Set level type', (list) => setLevelRole(list, row.id, role))),
    upTo: (levelId: string | null) =>
      setRefusal(
        editRow(
          row,
          'Set level up to',
          (list) => setLevelUpTo(list, row.id, levelId),
          levelId ?? undefined,
        ),
      ),
    height: (text: string) =>
      lengthField(
        row,
        `level:${row.id}:height`,
        'Set level height',
        'ft',
        values.height.heightMm === null ? '' : elevationText(values.height.heightMm),
        values.height.source === 'typed',
        (list, mm) => setLevelHeight(list, row.id, mm),
        text,
      ),
    deductAbove: (text: string) =>
      lengthField(
        row,
        `level:${row.id}:deduct-above`,
        'Set level deduct above',
        'in',
        values.deductAboveMm === null ? '' : elevationText(values.deductAboveMm),
        values.deductAboveMm !== null,
        (list, mm) => setLevelDeductAbove(list, row.id, mm),
        text,
      ),
    name: (text: string) => {
      const key = `level:${row.id}:name`
      if (!text.trim() || text.trim() === row.name) return field(key, null)
      return field(
        key,
        editRow(row, 'Rename level', (list) => renameLevel(list, row.id, text)),
      )
    },
    aliases: (text: string) => {
      const key = `level:${row.id}:aliases`
      if (text === row.aliases.join(', ')) return field(key, null)
      const aliases = text.split(',')
      return field(
        key,
        editRow(row, 'Set level aliases', (list) => setLevelAliases(list, row.id, aliases)),
      )
    },
    elevation: (discipline: SetDiscipline, text: string) => {
      const key = `level:${row.id}:elevation:${discipline}`
      const own = row.elevations.find((each) => each.discipline === discipline)
      if (!text.trim()) {
        if (!own) return field(key, null)
        return field(
          key,
          editRow(row, 'Remove level elevation', (list) =>
            setLevelElevation(list, row.id, discipline, null),
          ),
        )
      }
      const parsed = parseLength(text, 'ft')
      if (!parsed.ok) return field(key, parsed.error)
      if (own && Math.abs(own.elevationMm - parsed.millimeters) < 0.01) return field(key, null)
      return field(
        key,
        editRow(row, 'Set level elevation', (list) =>
          setLevelElevation(list, row.id, discipline, parsed.millimeters),
        ),
      )
    },
  })
  /** Level `id` to row `toIndex` of the saved rows shown, highest first (RO3). */
  const move = (id: string, toIndex: number) =>
    change('Move level', (list) =>
      moveLevel(list, id, savedMoveSteps(savedIds, shownSaved, id, toIndex)),
    )
  /**
   * Check revision links… on the newer issue `issueId` (null: the latest), in the PDF app, asking
   * about pending edits first (LR9).
   */
  const openRevisionLinks = (issueId: string | null) => {
    const open = () => {
      if (
        !requestProjectDialog({ projectId: project.documentId, dialog: 'revision-links', issueId })
      )
        toast.error('Check revision links cannot be opened here.')
    }
    if (leave) leave(open)
    else open()
  }
  /** Runs a Confirm of the levels named (null: all), asking first past a detected shift (LR16). */
  const pastShifts = (names: readonly string[] | null, run: () => void) => {
    void confirmPastShifts(confirm, review?.shiftNotices ?? [], names, openRevisionLinks).then(
      (go) => {
        if (go) run()
      },
    )
  }
  const issueNames = new Map((project.issues ?? []).map((issue) => [issue.id, issue.name]))
  const rules = (project.levelShifts ?? []).map((shift) => ({
    id: shift.id,
    text: levelShiftWords(shift, issueNames.get(shift.issueId) ?? 'A removed issue'),
  }))
  const pending = confirmAllCount(rows)
  const chosenKeys = chosenOpen.map((row) => row.key)
  const toConfirm = review
    ? review.actions.rowsToConfirm(chosenKeys)
    : chosenOpen.filter((row) => row.status !== 'confirmed').length
  const confirmReason = reading
    ? READING_REASON
    : working
      ? WORKING_REASON
      : !chosenOpen.length
        ? 'Tick the levels to confirm.'
        : !toConfirm
          ? 'The ticked levels and their views are already confirmed.'
          : null
  const confirmAllReason = reading
    ? READING_REASON
    : working
      ? WORKING_REASON
      : !pending
        ? 'Every level is confirmed.'
        : null
  const indexReason = reading
    ? READING_REASON
    : working
      ? WORKING_REASON
      : review
        ? null
        : NO_INDEX_REASON
  const mergeReason = working
    ? WORKING_REASON
    : chosenOpen.length < 2
      ? 'Tick two or more levels to merge into one.'
      : null
  const mergeOffered = rows.length > 1
  return (
    <section className="flex flex-col gap-2" data-testid="project-settings-levels">
      <p className="text-xs text-muted-foreground">
        {reviewState.state === 'unavailable'
          ? 'The building’s levels, with their elevations per discipline. OK saves the changes as one step.'
          : 'The building’s levels across the drawings, with their elevations per discipline. Levels the sheets propose are listed with the saved ones, the doubtful ones first: check them here, then confirm. OK saves the changes as one step. To check a level beside its plan, use the Drawing index.'}
      </p>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {review && <LevelIndexStatus status={review.status} />}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" aria-label="Height from" data-testid="project-levels-height-from">
              {`Height from: ${SET_DISCIPLINE_LABELS[heightDiscipline]}`}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {disciplines.map((each) => (
              <DropdownMenuItem key={each} onSelect={() => setHeightDiscipline(each)}>
                {SET_DISCIPLINE_LABELS[each]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="xs"
              aria-label="Show levels"
              aria-pressed={filter !== 'open'}
              data-testid="project-levels-filter"
            >
              {`Show: ${LEVEL_FILTER_NAMES[filter]}`}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {LEVEL_FILTERS.map((each) => (
              <DropdownMenuItem key={each} onSelect={() => setFilter(each)}>
                {LEVEL_FILTER_NAMES[each]}
                {each === 'rejected' && rejectedCount ? ` (${rejectedCount})` : ''}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {review && review.shiftNotices.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="project-level-shift-notices">
          {review.shiftNotices.map(({ key, text, issueId }) => (
            <Notice
              key={key}
              layout="box"
              action={<CheckRevisionLinks onOpen={() => openRevisionLinks(issueId)} />}
            >
              {text} {SHIFT_FIRST}
            </Notice>
          ))}
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="project-level-merge-suggestions">
          {suggestions.map(({ levels: [a, b], text, detail }) => (
            <div key={`${a}|${b}`} data-level-merge-suggestion={`${a}|${b}`}>
              <Notice
                layout="box"
                action={
                  <span className="flex shrink-0 items-center gap-1">
                    <Button size="xs" variant="outline" onClick={() => openMerge([a, b])}>
                      <Merge size={14} /> Merge…
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={`Dismiss: ${text}`}
                      onClick={() =>
                        changeProject('Dismiss level merge', (current) =>
                          patchProjectDocument(current, {
                            dismissedLevelMerges: dismissLevelMerge(
                              current.dismissedLevelMerges,
                              a,
                              b,
                            ) as [string, string][],
                          }),
                        )
                      }
                    >
                      <X size={14} /> Dismiss
                    </Button>
                  </span>
                }
              >
                <span className="font-medium">{text}</span> ({detail})
              </Notice>
            </div>
          ))}
        </div>
      )}
      {shown.length || unplaced.length ? (
        <ReorderList
          ids={shownSaved}
          onMove={([id], toIndex) => move(id, toIndex)}
          renderGhost={(id) => (
            <DragCard
              key={id}
              icon={<Layers />}
              name={rows.find((row) => row.id === id)?.name ?? ''}
            />
          )}
        >
          {/* LR12: wider than the settings pane on purpose; the table scrolls sideways. */}
          <DataTable
            label="Levels"
            data-testid="project-levels"
            columns={columns}
            last={{ heading: <span className="sr-only">Actions</span>, minWidth: review ? 72 : 40 }}
            storageKey="auxx:project:levels-table:column-widths"
            scrollClassName="max-h-[min(50vh,24rem)]"
            expand={expandSource}
          >
            <tbody>
              {shown.map((row) => {
                const values = valuesOf(row)
                return (
                  <Fragment key={row.key}>
                    <ProjectLevelRow
                      row={row}
                      disciplines={disciplines}
                      showIndexColumns={!!review}
                      ticked={ticked.has(row.id)}
                      onTick={(on) =>
                        setTicked((last) => {
                          const next = new Set(last)
                          if (on) next.add(row.id)
                          else next.delete(row.id)
                          return next
                        })
                      }
                      fields={fieldsOf(row, values)}
                      values={values}
                      saved={
                        row.saved
                          ? {
                              index: shownSaved.indexOf(row.id),
                              count: shownSaved.length,
                              onMove: (toIndex) => move(row.id, toIndex),
                              onRemove: () =>
                                change('Remove level', (list) => removeLevel(list, row.id)),
                            }
                          : null
                      }
                      expansion={
                        review
                          ? {
                              open: expanded.isOpen(row.key),
                              onToggle: () => expanded.toggle(row.key),
                            }
                          : null
                      }
                      onGoTo={goTo}
                    />
                    {viewActions && expanded.isOpen(row.key) && (
                      <LevelViewRows
                        views={row.views}
                        disciplines={disciplines}
                        actions={viewActions}
                      />
                    )}
                  </Fragment>
                )
              })}
              {viewActions && unplaced.length > 0 && (
                <>
                  <ProjectUnplacedRow
                    count={unplaced.length}
                    open={expanded.isOpen(UNPLACED_ROW)}
                    onToggle={() => expanded.toggle(UNPLACED_ROW)}
                    disciplines={disciplines}
                  />
                  {expanded.isOpen(UNPLACED_ROW) && (
                    <LevelViewRows
                      views={unplaced}
                      disciplines={disciplines}
                      actions={viewActions}
                    />
                  )}
                </>
              )}
            </tbody>
          </DataTable>
        </ReorderList>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="project-levels-empty">
          {rows.length
            ? `No levels to show under ${LEVEL_FILTER_NAMES[filter]}.`
            : reading
              ? 'Reading the drawing index…'
              : review
                ? 'No levels saved or proposed yet.'
                : 'No levels saved yet.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="xs"
          variant="outline"
          data-testid="project-add-level"
          onClick={() => {
            // One id for every replay of the draft, so the row's menu finds the level it shows.
            const id = `level-${crypto.randomUUID()}`
            const proposals = rows.filter((row) => !row.saved)
            change('Add level', (list) =>
              addLevel(list, nextLevelName([...list, ...proposals]), id),
            )
          }}
        >
          <Plus size={14} /> Add level
        </Button>
        <LevelAction
          reason={confirmAllReason}
          tooltip={
            review
              ? 'Saves every level as confirmed, with each view’s level and the links between views of a level'
              : 'Confirms every saved level'
          }
          data-testid="project-confirm-levels"
          onClick={() =>
            pastShifts(null, () =>
              review
                ? actOnTicked('Confirm levels', { kind: 'confirm', keys: null })
                : changeTicked('Confirm levels', (current) =>
                    withLevels(current, confirmProjectLevels(current.levels ?? [])),
                  ),
            )
          }
        >
          <CheckCheck size={14} /> {pending ? `Confirm all (${pending})` : 'Confirm all'}
        </LevelAction>
        <LevelAction
          reason={confirmReason}
          tooltip="Confirms the ticked levels, with their views’ levels and the links between them"
          data-testid="project-confirm-ticked-levels"
          onClick={() =>
            pastShifts(
              chosenOpen.flatMap((row) => [row.name, ...row.aliases]),
              () =>
                review
                  ? actOnTicked('Confirm levels', { kind: 'confirm', keys: chosenKeys })
                  : changeTicked('Confirm levels', (current) =>
                      withLevels(
                        current,
                        confirmSavedLevels(
                          current.levels ?? [],
                          new Set(chosenOpen.map((row) => row.id)),
                        ),
                      ),
                    ),
            )
          }
        >
          <CheckCheck size={14} /> {counted('Confirm', chosenOpen.length)}
        </LevelAction>
        <LevelAction
          reason={mergeReason}
          tooltip={`Merge the ticked levels into one: one floor named two ways (B8 and P8). ${MERGE_VERSUS_SHIFT}`}
          data-testid="project-merge-levels"
          onClick={() => openMerge(chosenOpen.map((row) => row.id))}
        >
          <Merge size={14} /> Merge into…
        </LevelAction>
        <LevelAction
          reason={indexReason ?? (chosenOpen.length ? null : 'Tick the levels to reject.')}
          tooltip="The ticked levels are no longer proposed. Show Rejected to restore them."
          data-testid="project-reject-levels"
          onClick={() => {
            actOnTicked(chosenOpen.length > 1 ? 'Reject levels' : 'Reject level', {
              kind: 'reject',
              keys: chosenKeys,
            })
          }}
        >
          <X size={14} /> {counted('Reject', chosenOpen.length)}
        </LevelAction>
        {rejectedCount > 0 && (
          <LevelAction
            reason={
              indexReason ?? (chosenRejected.length ? null : 'Tick the rejected levels to restore.')
            }
            tooltip="The ticked rejected levels are proposed from the drawings again."
            data-testid="project-restore-levels"
            onClick={() => {
              actOnTicked(chosenRejected.length > 1 ? 'Restore levels' : 'Restore level', {
                kind: 'restore',
                keys: chosenRejected.map((row) => row.key),
              })
            }}
          >
            <RotateCcw size={14} /> {counted('Restore', chosenRejected.length)}
          </LevelAction>
        )}
      </div>
      {mergeOffered && (
        <p className="text-xs text-muted-foreground" data-testid="project-levels-merge-note">
          {MERGE_VERSUS_SHIFT}
        </p>
      )}
      {rules.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="project-level-shift-rules">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 text-xs font-medium">Renumbering rules</h3>
            <CheckRevisionLinks onOpen={() => openRevisionLinks(null)} />
          </div>
          <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            {rules.map((rule) => (
              <li key={rule.id} data-level-shift-rule={rule.id}>
                {rule.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {merged.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs" data-testid="project-merged-levels">
          {merged.map(({ level, merge }) => (
            <li
              key={`${level.id}|${merge.id}`}
              className="flex items-center gap-2"
              data-level-merged={merge.id}
            >
              <span className="min-w-0 flex-1 text-muted-foreground">
                {level.name}: merged from <span className="text-foreground">{merge.name}</span>
                {merge.aliases?.length ? ` (${merge.aliases.join(', ')})` : ''}
              </span>
              <Button
                size="xs"
                variant="ghost"
                data-testid="project-unmerge-level"
                onClick={() =>
                  changeProject('Unmerge level', (current) =>
                    withMerge(
                      current,
                      unmergeProjectLevel(current, { level: level.id, from: merge.id }),
                    ),
                  )
                }
              >
                <Split size={14} /> Unmerge
              </Button>
            </li>
          ))}
        </ul>
      )}
      <LevelMergeDialog
        levels={mergeChoices}
        preselected={merging?.preselected ?? null}
        onCancel={() => setMerging(null)}
        onMerge={(into) => {
          const ids = merging?.ids ?? []
          setMerging(null)
          if (review) actOnTicked('Merge levels', { kind: 'merge', into, levels: ids })
          else
            changeTicked('Merge levels', (current) =>
              withMerge(current, mergeProjectLevels(current, { into, levels: ids })),
            )
        }}
      />
      <ConfirmDialog />
      {refusal && (
        <p className="text-xs text-destructive" role="alert" data-testid="project-levels-refusal">
          {refusal}
        </p>
      )}
      <ProjectGridSection
        project={project}
        edit={edit}
        reviewState={reviewState}
        {...(onInvalid && { onInvalid })}
      />
    </section>
  )
}

/**
 * The name Add level offers: one above the highest numbered level, saved or proposed, else "New
 * level".
 */
function nextLevelName(levels: readonly { name: string }[]): string {
  const numbers = levels.flatMap((level) => {
    const match = /^LEVEL (\d+)$/i.exec(level.name.trim())
    return match ? [Number(match[1])] : []
  })
  const taken = new Set(levels.map((level) => level.name.trim().toUpperCase()))
  const name = numbers.length ? `LEVEL ${Math.max(...numbers) + 1}` : 'New level'
  let candidate = name
  for (let n = 2; taken.has(candidate.toUpperCase()); n++) candidate = `${name} ${n}`
  return candidate
}

/**
 * The overview's levels × disciplines: a row per saved level, highest first, with its elevation; a
 * cell per discipline listing the sheets at that level (a click opens the sheet's current
 * revision), an empty cell a check. Absent when the project has no level saved.
 */
export function ProjectLevelsCard({
  project,
  onOpenSheet,
  empty,
}: {
  project: ProjectDocument
  /** `sheetId`: the register sheet, so an `sf-` revision opens in the Sheets tab. */
  onOpenSheet: (sheet: { documentId: string; pageId: string; sheetId: string }) => void
  /** Shown when no level is saved. */
  empty: ReactNode
}) {
  const grid = levelDisciplineGrid(project)
  if (!grid.rows.length) return <>{empty}</>
  return (
    <div className="overflow-x-auto" data-project-levels>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="px-2 py-1 font-medium">Level</th>
            {grid.disciplines.map((discipline) => (
              <th key={discipline} className="px-2 py-1 font-medium">
                {SET_DISCIPLINE_LABELS[discipline]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map(({ level, cells }) => {
            const elevation = levelElevation(level, 'architectural')
            return (
              <tr key={level.id} className="border-t border-border" data-project-level={level.id}>
                <th className="px-2 py-1 text-left font-medium whitespace-nowrap">
                  {level.name}
                  {elevation && (
                    <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                      {elevationText(elevation.elevationMm)}
                    </span>
                  )}
                </th>
                {grid.disciplines.map((discipline) => {
                  const sheets = cells[discipline] ?? []
                  return (
                    <td
                      key={discipline}
                      className="px-2 py-1"
                      data-level-cell={`${level.id}:${discipline}`}
                    >
                      {sheets.length ? (
                        <span className="flex flex-wrap gap-1">
                          {sheets.map((sheet) => (
                            <button
                              key={sheet.sheetId}
                              type="button"
                              className="rounded px-1 hover:bg-accent"
                              onClick={() => onOpenSheet(sheet)}
                            >
                              {sheet.number}
                            </button>
                          ))}
                        </span>
                      ) : (
                        <span
                          className="text-amber-700 dark:text-amber-400"
                          title={`No ${SET_DISCIPLINE_LABELS[discipline].toLowerCase()} sheet at ${level.name}`}
                        >
                          —
                        </span>
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
