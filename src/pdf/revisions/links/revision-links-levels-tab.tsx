/**
 * The Revision links dialog's Levels tab: the levels two issues' drawings read lined up floor by
 * floor in one table with a column per discipline, gaps left empty, a shift offered as one fix and
 * the manual edits on each row. Nothing changes before the dialog's Apply: the edits are pending
 * state (`LevelEdit`), and `applyLevelEdits` writes them as one project edit, so one undo step. The
 * rows are worked out on the project with the pending edits applied, so an edit shows at once. Same
 * level as… is a picker where the plan says a drag. Sheet numbers are never touched (RL18).
 *
 * A link always goes on the newer issue, whichever row it was asked from, so the project keeps
 * showing the newest names (RL16); where that name is another saved level's, the link is kept
 * without the rename rather than refused.
 */
import { AlertTriangle, Link2, MoreHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  type LevelShift,
  type LevelShiftEdit,
  type LevelShiftInput,
  type LevelShiftProject,
  type LevelShiftProposal,
  type LevelsNotSame,
  numberedLevel,
  removeLevelShift,
} from '../../../persistence/level-shifts'
import type { ProjectDocument } from '../../../persistence/project-document'
import { levelKey } from '../../../persistence/project-levels'
import { SET_DISCIPLINE_LABELS } from '../../../persistence/set-disciplines'
import { Badge } from '../../../ui/components/badge'
import { Button } from '../../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { Notice } from '../../../ui/components/notice'
import { Spinner } from '../../../ui/components/spinner'
import { cn } from '../../../ui/lib/utils'
import { RecordPicker, type RecordPickerGroup } from '../../../ui/record-picker'
import type { DocumentIndex } from '../../drawing-index/index-view'
import { elevationText, readLevelList } from '../../drawing-index/level-list'
import { DISCIPLINE_CODES } from '../../panel/sheets-section/model'
import type { SheetStore } from '../../store/types'
import {
  applySuggestion,
  type IssueLevel,
  issueLevelsOf,
  levelCell,
  type LevelColumn,
  levelColumns,
  type LevelRow,
  type LevelRowSide,
  levelRows,
  levelShiftSuggestions,
  type LevelShiftSuggestion,
  linkLevels,
  markNotSameLevel,
  shiftFromHere,
} from './level-shifts'

// ── The pending edits ────────────────────────────────────────────────────────────────────────

/** One edit waiting for the dialog's Apply. A rule's `id` is the id it is saved with. */
export type LevelEdit =
  | {
      kind: 'suggestion'
      id: string
      shift: LevelShiftInput
      renames: boolean
      proposals?: readonly LevelShiftProposal[]
    }
  | {
      kind: 'shift'
      id: string
      issueId: string
      name: string
      step: 1 | -1
      direction: 'above' | 'below'
      /** Its issue's names become the project's: the newer issue's (RL16). */
      renames: boolean
      proposals?: readonly LevelShiftProposal[]
    }
  | { kind: 'link'; id: string; issueId: string; name: string; toName: string }
  | { kind: 'not-same'; pair: LevelsNotSame }
  | { kind: 'remove-rule'; id: string }
  | { kind: 'remove-not-same'; pair: LevelsNotSame }

/** What the edits read and write of a project. */
export type LevelEditProject = LevelShiftProject & { levelsNotSame?: readonly LevelsNotSame[] }

const samePair = (a: LevelsNotSame, b: LevelsNotSame) =>
  a.issueId === b.issueId &&
  a.otherIssueId === b.otherIssueId &&
  a.name === b.name &&
  a.otherName === b.otherName

function ruleEdit(project: LevelShiftProject, edit: LevelEdit): LevelShiftEdit | null {
  switch (edit.kind) {
    case 'suggestion':
      return applySuggestion(project, edit, { id: edit.id, proposals: edit.proposals })
    case 'shift':
      return shiftFromHere(project, edit, {
        id: edit.id,
        proposals: edit.proposals,
        rename: edit.renames,
      })
    case 'link': {
      const named = linkLevels(project, edit, { id: edit.id })
      return 'refusal' in named ? linkLevels(project, edit, { id: edit.id, rename: false }) : named
    }
    case 'remove-rule':
      return removeLevelShift(project, edit.id)
    default:
      return null
  }
}

/**
 * The project with `edits` applied in order, or the first refusal. Pure; the rules' ids are the
 * edits', so the same edits give the same project. An emptied list is left out, as saved.
 */
export function applyLevelEdits<P extends LevelEditProject>(
  project: P,
  edits: readonly LevelEdit[],
): P | string {
  let next: LevelEditProject = project
  for (const edit of edits) {
    if (edit.kind === 'not-same') {
      const marked = markNotSameLevel(next, edit.pair)
      if ('refusal' in marked) return marked.refusal
      next = { ...next, levelsNotSame: marked.levelsNotSame }
      continue
    }
    if (edit.kind === 'remove-not-same') {
      next = {
        ...next,
        levelsNotSame: (next.levelsNotSame ?? []).filter((pair) => !samePair(pair, edit.pair)),
      }
      continue
    }
    const change = ruleEdit(next, edit)
    if (!change) continue
    if ('refusal' in change) return change.refusal
    next = { ...next, levels: change.levels, levelShifts: change.levelShifts }
  }
  if (next === project) return project
  const { levels, levelShifts, levelsNotSame, ...rest } = next
  return {
    ...rest,
    ...(levels?.length ? { levels } : {}),
    ...(levelShifts?.length ? { levelShifts } : {}),
    ...(levelsNotSame?.length ? { levelsNotSame } : {}),
  } as P
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────

const shortName = (name: string) => {
  const level = numberedLevel(name)
  return level && !level.family ? `L${level.number}${level.suffix}` : (levelKey(name) ?? name)
}

/** A saved rule in words ("From L14 up, 100CD names each level one higher."). */
export function levelRuleWords(rule: LevelShift, issueName: string): string {
  if (rule.toName)
    return `In ${issueName}, ${shortName(rule.fromKey)} is ${shortName(rule.toName)}.`
  const through = rule.throughKey ? ` through ${shortName(rule.throughKey)}` : ''
  return `From ${shortName(rule.fromKey)} ${rule.down ? 'down' : 'up'}${through}, ${issueName} names each level one ${(rule.step ?? 1) > 0 ? 'higher' : 'lower'}.`
}

const elevationsOf = (level: IssueLevel) => {
  const list = level.elevations ?? []
  return list.map((each) =>
    list.length > 1 && each.discipline
      ? `${each.discipline} ${elevationText(each.elevationMm)}`
      : elevationText(each.elevationMm),
  )
}

const sheetsWord = (level: IssueLevel) => {
  const count = level.sheets?.length ?? 0
  return `${count} ${count === 1 ? 'sheet' : 'sheets'}`
}

// ── The tab ──────────────────────────────────────────────────────────────────────────────────

const STEPS = [
  { step: 1, direction: 'above', label: 'Shift +1, this row and above' },
  { step: 1, direction: 'below', label: 'Shift +1, this row and below' },
  { step: -1, direction: 'above', label: 'Shift −1, this row and above' },
  { step: -1, direction: 'below', label: 'Shift −1, this row and below' },
] as const

/** Sticky cells cover what scrolls under them, so a problem row's tint is opaque. */
const STICKY_CELL = 'sticky z-10 bg-background dark:bg-primary-100'
const PROBLEM_CELLS =
  '[&>td]:bg-[color-mix(in_srgb,var(--severity-warning-fg)_12%,var(--background))]'

function LevelName({ side, issueName }: { side: LevelRowSide | null; issueName: string }) {
  if (!side)
    return (
      <span className="text-muted-foreground" data-level-gap>
        Not in {issueName}
      </span>
    )
  const shifted = levelKey(side.mappedName) !== levelKey(side.name)
  return (
    <span className="font-medium">
      {side.name}
      {shifted && <span className="font-normal text-muted-foreground"> → {side.mappedName}</span>}
    </span>
  )
}

const columnLabel = (column: LevelColumn) =>
  column ? SET_DISCIPLINE_LABELS[column] : 'No discipline'
const columnCode = (column: LevelColumn) => (column ? DISCIPLINE_CODES[column] : '–')

export interface RevisionLinksLevelsTabProps {
  /** The project as saved; the pending edits are applied on it here. */
  project: ProjectDocument
  /** Where the two issues' drawing indexes are read from. */
  store: Pick<SheetStore, 'indexOf'>
  newerIssueId: string
  olderIssueId: string
  /** The edits waiting for Apply; the dialog holds them and passes them to `applyLevelEdits`. */
  pending: readonly LevelEdit[]
  onChange(pending: LevelEdit[]): void
}

export function RevisionLinksLevelsTab({
  project,
  store,
  newerIssueId,
  olderIssueId,
  pending,
  onChange,
}: RevisionLinksLevelsTabProps) {
  const [indexes, setIndexes] = useState<readonly DocumentIndex[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { sheets } = project
  useEffect(() => {
    let current = true
    setIndexes(null)
    const refs = (sheets ?? []).flatMap((sheet) =>
      sheet.kind === 'spec'
        ? []
        : sheet.revisions
            .filter(
              (revision) => revision.issueId === newerIssueId || revision.issueId === olderIssueId,
            )
            .map(({ documentId, pageId }) => ({ documentId, pageId })),
    )
    void store.indexOf(refs).then(
      (read) => current && setIndexes(read),
      () => current && setIndexes([]),
    )
    return () => {
      current = false
    }
  }, [store, sheets, newerIssueId, olderIssueId])

  const preview = useMemo(() => {
    const applied = applyLevelEdits(project, pending)
    return typeof applied === 'string' ? project : applied
  }, [project, pending])
  const levelsByIssue = useMemo(() => issueLevelsOf(indexes ?? [], sheets), [indexes, sheets])
  const rows = useMemo(
    () => levelRows(preview, newerIssueId, olderIssueId, levelsByIssue),
    [preview, newerIssueId, olderIssueId, levelsByIssue],
  )
  const suggestions = useMemo(
    () => levelShiftSuggestions(preview, newerIssueId, olderIssueId, levelsByIssue),
    [preview, newerIssueId, olderIssueId, levelsByIssue],
  )
  const issueName = (id: string) => project.issues?.find((issue) => issue.id === id)?.name ?? id
  const [olderName, newerName] = [issueName(olderIssueId), issueName(newerIssueId)]

  /** The next pending edits, unless applying them is refused. */
  const change = (next: LevelEdit[]) => {
    const applied = applyLevelEdits(project, next)
    if (typeof applied === 'string') return setError(applied)
    setError(null)
    onChange(next)
  }
  const add = (edit: LevelEdit) => change([...pending, edit])
  /** The drawings' levels not saved yet, which a shift saves to rename them (RL16). */
  const proposals = (): LevelShiftProposal[] =>
    readLevelList(indexes ?? [], {
      levels: preview.levels,
      rejectedLevels: preview.rejectedLevels,
      levelShifts: preview.levelShifts,
      register: sheets,
    })
      .levels.filter((level) => level.status === 'proposed')
      .map(({ id, name, aliases, elevations }) => ({ id, name, aliases, elevations }))
  const newRuleId = () => `level-shift-${crypto.randomUUID()}`

  const applyShift = (suggestion: LevelShiftSuggestion) =>
    add({
      kind: 'suggestion',
      id: newRuleId(),
      shift: suggestion.shift,
      renames: suggestion.renames,
      proposals: proposals(),
    })
  const shiftRow = (row: LevelRow, step: 1 | -1, direction: 'above' | 'below') => {
    const side = row.newer ?? row.older
    if (!side) return
    const onNewer = !!row.newer
    add({
      kind: 'shift',
      id: newRuleId(),
      issueId: onNewer ? newerIssueId : olderIssueId,
      name: side.name,
      step,
      direction,
      renames: onNewer,
      proposals: proposals(),
    })
  }
  /** Same level as…: the pair as one rule on the newer issue. */
  const linkRow = (newer: LevelRowSide, older: LevelRowSide) =>
    add({
      kind: 'link',
      id: newRuleId(),
      issueId: newerIssueId,
      name: newer.name,
      toName: older.mappedName,
    })
  const notSame = (row: LevelRow) => {
    if (!row.older || !row.newer) return
    add({
      kind: 'not-same',
      pair: {
        issueId: olderIssueId,
        name: row.older.name,
        otherIssueId: newerIssueId,
        otherName: row.newer.name,
      },
    })
  }

  // Same level as… offers the other column's levels.
  const sidesOf = (column: 'older' | 'newer') =>
    rows.flatMap((row) => {
      const side = row[column]
      return side ? [side] : []
    })
  const groupOf = (sides: readonly LevelRowSide[], heading: string): RecordPickerGroup[] => [
    {
      id: heading,
      heading,
      options: sides.map((side) => ({
        value: side.name,
        title: side.name,
        secondary: elevationsOf(side.level).join(' · ') || undefined,
        trailing: sheetsWord(side.level),
      })),
    },
  ]

  // The rules of these two issues, and the pairs kept apart, each with its way back.
  const pendingRule = new Set(
    pending.flatMap((edit) => (edit.kind === 'remove-rule' ? [] : 'id' in edit ? [edit.id] : [])),
  )
  const inPair = (issueId: string) => issueId === newerIssueId || issueId === olderIssueId
  const rules = [
    ...(preview.levelShifts ?? [])
      .filter((rule) => inPair(rule.issueId))
      .map((rule) => ({
        key: rule.id,
        words: levelRuleWords(rule, issueName(rule.issueId)),
        state: pendingRule.has(rule.id) ? ('adding' as const) : null,
        act: () =>
          change(
            pendingRule.has(rule.id)
              ? pending.filter((edit) => !('id' in edit && edit.id === rule.id))
              : [...pending, { kind: 'remove-rule', id: rule.id }],
          ),
      })),
    ...pending.flatMap((edit) => {
      if (edit.kind !== 'remove-rule') return []
      const rule = project.levelShifts?.find((each) => each.id === edit.id)
      return rule
        ? [
            {
              key: rule.id,
              words: levelRuleWords(rule, issueName(rule.issueId)),
              state: 'removing' as const,
              act: () => change(pending.filter((each) => each !== edit)),
            },
          ]
        : []
    }),
    ...(preview.levelsNotSame ?? [])
      .filter((pair) => inPair(pair.issueId) && inPair(pair.otherIssueId))
      .map((pair) => {
        const added = pending.find((edit) => edit.kind === 'not-same' && samePair(edit.pair, pair))
        return {
          key: `not-same|${pair.issueId}|${pair.name}|${pair.otherName}`,
          words: `${shortName(pair.name)} in ${issueName(pair.issueId)} and ${shortName(pair.otherName)} in ${issueName(pair.otherIssueId)} are not the same level.`,
          state: added ? ('adding' as const) : null,
          act: () =>
            change(
              added
                ? pending.filter((edit) => edit !== added)
                : [...pending, { kind: 'remove-not-same', pair }],
            ),
        }
      }),
    ...pending.flatMap((edit) =>
      edit.kind === 'remove-not-same'
        ? [
            {
              key: `not-same|${edit.pair.issueId}|${edit.pair.name}|${edit.pair.otherName}`,
              words: `${shortName(edit.pair.name)} in ${issueName(edit.pair.issueId)} and ${shortName(edit.pair.otherName)} in ${issueName(edit.pair.otherIssueId)} are not the same level.`,
              state: 'removing' as const,
              act: () => change(pending.filter((each) => each !== edit)),
            },
          ]
        : [],
    ),
  ]

  const matches =
    !suggestions.length &&
    rows.length > 0 &&
    rows.every((row) => row.older && row.newer && !row.problem)

  const columns = useMemo(() => levelColumns(rows), [rows])
  return (
    <div
      role="group"
      aria-label="Levels of the two issues"
      className="min-h-0 flex-1 overflow-auto"
      data-revision-levels-tab
      data-revision-level-rows
      // The dialog's letter keys act on its Sheets rows; ⌘/Ctrl Enter still applies.
      onKeyDown={(event) => {
        if (!event.metaKey && !event.ctrlKey) event.stopPropagation()
      }}
    >
      <div className="sticky left-0">
        {error && <Notice tone="error">{error}</Notice>}
        {suggestions.map((suggestion) => (
          <Notice
            key={suggestion.key}
            tone="info"
            action={
              <Button
                variant="link"
                size="xs"
                data-level-apply-shift
                onClick={() => applyShift(suggestion)}
              >
                Apply the shift
              </Button>
            }
          >
            <span data-level-suggestion={suggestion.needsConfirm ? 'confirm' : 'firm'}>
              {suggestion.needsConfirm
                ? `Possibly: ${suggestion.words} No elevations to check this against, so look over the rows first.`
                : suggestion.words}
            </span>
          </Notice>
        ))}
        {indexes && matches && <Notice tone="neutral">Levels match between these issues</Notice>}
        {rules.length > 0 && (
          <div className="border-b px-3 py-1" data-level-rules>
            {rules.map((rule) => (
              <div key={rule.key} className="flex items-center gap-2 text-xs" data-level-rule>
                <span
                  className={cn(
                    'min-w-0 flex-1',
                    rule.state === 'removing' && 'text-muted-foreground line-through',
                  )}
                >
                  {rule.words}
                </span>
                {rule.state && (
                  <Badge>{rule.state === 'adding' ? 'On Apply' : 'Removed on Apply'}</Badge>
                )}
                <Button variant="ghost" size="xs" data-level-rule-remove onClick={rule.act}>
                  {rule.state === 'removing' ? 'Keep' : 'Remove'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      {!indexes ? (
        <p className="panel-empty flex items-center justify-center gap-1 p-6 text-center">
          <Spinner className="size-3" /> Reading the drawing index…
        </p>
      ) : !rows.length ? (
        <p className="panel-empty p-6 text-center">No levels read for these issues yet.</p>
      ) : (
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="[&>th]:sticky [&>th]:top-0 [&>th]:z-20 [&>th]:border-b [&>th]:bg-background [&>th]:px-2 [&>th]:py-1 [&>th]:font-medium [&>th]:whitespace-nowrap [&>th]:text-muted-foreground dark:[&>th]:bg-primary-100">
              <th className="left-0 z-30! w-44 min-w-44 text-left">{olderName}</th>
              <th className="left-44 z-30! w-8 min-w-8" aria-label="Status" />
              <th className="left-52 z-30! w-44 min-w-44 text-left">{newerName}</th>
              {columns.map((column) => (
                <th
                  key={column ?? 'none'}
                  className="text-right"
                  title={columnLabel(column)}
                  data-level-column={column ?? 'none'}
                >
                  {columnCode(column)}
                </th>
              ))}
              <th className="text-right">Sheets</th>
              <th className="right-0 z-30! w-36 min-w-36" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const numbered = !!numberedLevel((row.newer ?? row.older)?.name ?? '')
              const sheetNames = (row.newer ?? row.older)?.level.sheets ?? []
              return (
                <tr
                  key={row.key}
                  data-revision-level-row={row.key}
                  {...(row.problem && { 'data-level-problem': '' })}
                  className={cn(
                    '[&>td]:border-b [&>td]:px-2 [&>td]:py-0.5',
                    row.problem && PROBLEM_CELLS,
                  )}
                >
                  <td className={cn(STICKY_CELL, 'left-0')}>
                    <LevelName side={row.older} issueName={olderName} />
                  </td>
                  <td className={cn(STICKY_CELL, 'left-44')} title={row.problem ?? undefined}>
                    {row.problem ? (
                      <AlertTriangle
                        aria-label={row.problem}
                        className="mx-auto size-3.5 text-(--severity-warning-fg)"
                      />
                    ) : row.older && row.newer ? (
                      <Link2 className="mx-auto size-3.5 text-muted-foreground" />
                    ) : null}
                  </td>
                  <td className={cn(STICKY_CELL, 'left-52')}>
                    <LevelName side={row.newer} issueName={newerName} />
                  </td>
                  {columns.map((column) => {
                    const cell = levelCell(row, column)
                    return (
                      <td
                        key={column ?? 'none'}
                        className={cn(
                          'text-right whitespace-nowrap tabular-nums',
                          cell?.differs && 'font-semibold',
                          !cell && 'text-muted-foreground',
                        )}
                        title={columnLabel(column)}
                        data-level-cell={column ?? 'none'}
                      >
                        {cell ? elevationText(cell.elevationMm) : '–'}
                        {cell?.wasMm != null && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            was {elevationText(cell.wasMm)}
                          </span>
                        )}
                      </td>
                    )
                  })}
                  <td
                    className="text-right tabular-nums"
                    title={sheetNames.join(', ') || undefined}
                  >
                    {sheetNames.length}
                  </td>
                  <td className={cn(STICKY_CELL, 'right-0')}>
                    <div className="flex items-center justify-end gap-0.5">
                      <RecordPicker
                        aria-label="Same level as"
                        groups={
                          row.newer
                            ? groupOf(sidesOf('older'), olderName)
                            : groupOf(sidesOf('newer'), newerName)
                        }
                        value=""
                        onValueChange={(name) => {
                          const other = sidesOf(row.newer ? 'older' : 'newer').find(
                            (side) => side.name === name,
                          )
                          if (!other) return
                          if (row.newer) linkRow(row.newer, other)
                          else if (row.older) linkRow(other, row.older)
                        }}
                        searchPlaceholder="Search levels…"
                        contentClassName="min-w-80"
                        trigger={
                          <Button variant="ghost" size="xs" data-level-fix="link">
                            Same level as…
                          </Button>
                        }
                      />
                      {(numbered || (row.older && row.newer)) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="More for this level"
                              data-level-fix="more"
                            >
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {numbered &&
                              STEPS.map(({ step, direction, label }) => (
                                <DropdownMenuItem
                                  key={label}
                                  data-level-fix="shift"
                                  onSelect={() => shiftRow(row, step, direction)}
                                >
                                  {label}
                                </DropdownMenuItem>
                              ))}
                            {row.older && row.newer && (
                              <DropdownMenuItem
                                data-level-fix="not-same"
                                onSelect={() => notSame(row)}
                              >
                                Not the same level
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
