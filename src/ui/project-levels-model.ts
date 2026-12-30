/**
 * The plain logic of Project › Levels and grids: the table's rows from what is saved and, when
 * lent, the review; the settings draft's refusals; and a reorder of saved levels among rows that
 * also hold proposals; a row's Up to and height in words.
 */
import { patchProjectDocument, type ProjectDocument } from '../persistence/project-document'
import {
  type HeightLevel,
  type LevelHeight,
  orderedLevels,
  type ProjectLevel,
} from '../persistence/project-levels'
import { SET_DISCIPLINE_LABELS } from '../persistence/set-disciplines'
import { formatLength } from '../units/length'
import { disciplineMark } from './level-review-names'
import type { LevelReview, LevelReviewRefusal, LevelReviewRow } from './level-review-port'

export interface ProjectLevelsPageProps {
  /** The project as the page shows it (the settings dialog's draft over the saved project). */
  project: ProjectDocument
  /** One change: a step of the settings dialog's draft, or of the project's history. */
  edit: (label: string, change: (project: ProjectDocument) => ProjectDocument) => void
  /** A typed field holds a value the list refuses: `reason`, or null once it does not. */
  onInvalid?: (key: string, reason: string | null) => void
  /** Out of the settings dialog, asking Save, Discard or Stay over pending edits; then `go` (LR9). */
  leave?: (go: () => void) => void
}

/** An elevation as the drawings write it (feet and inches). */
export const elevationText = (mm: number) =>
  formatLength(mm, 'imperial', { notation: 'marks', imperialDenominator: 8 })

/** What a drafted change gives: the project, or a refusal as the list (`string`) or review words it. */
export type Drafted = ProjectDocument | string | LevelReviewRefusal

const refusalOf = (result: Drafted): string | null =>
  typeof result === 'string' ? result : 'refusal' in result ? result.refusal : null

/**
 * `edit` of a change that may refuse: tried on the project shown first, a refusal is given back and
 * nothing drafted; drafted, a change refused on the project as it is at OK leaves it unchanged.
 */
export function draftEdit(
  project: ProjectDocument,
  edit: ProjectLevelsPageProps['edit'],
  label: string,
  change: (project: ProjectDocument) => Drafted,
): string | null {
  const refusal = refusalOf(change(project))
  if (refusal !== null) return refusal
  edit(label, (current) => {
    const next = change(current)
    return typeof next === 'string' || 'refusal' in next ? current : next
  })
  return null
}

/**
 * `project` with proposal `levelId` saved as it reads, as Edited, so an edit has a saved level to
 * change: placed by the review's rows (`rows`: lowest first), saved levels the review has not read
 * kept after them. A level already saved leaves it unchanged.
 */
export function keepProposedLevel(
  project: ProjectDocument,
  rows: readonly LevelReviewRow[],
  levelId: string,
): ProjectDocument | LevelReviewRefusal {
  const saved = project.levels ?? []
  if (saved.some((level) => level.id === levelId)) return project
  const row = rows.find((each) => each.id === levelId)
  if (!row?.asRead) return { refusal: 'That level is no longer proposed.' }
  const byId = new Map(saved.map((level) => [level.id, level]))
  const listed = rows.flatMap((each) => {
    if (each.id === levelId) return [row.asRead as ProjectLevel]
    const level = byId.get(each.id)
    return level ? [level] : []
  })
  const read = new Set(rows.map((each) => each.id))
  return patchProjectDocument(project, {
    levels: [...listed, ...saved.filter((level) => !read.has(level.id))].map((level, order) => ({
      ...level,
      order,
    })),
  })
}

/** A saved level's status as a row's. */
const savedStatus = (level: ProjectLevel): LevelReviewRow['status'] =>
  level.status === 'confirmed' ? 'confirmed' : 'saved'

/** A row from a saved level alone: no port, or one the review has not read yet. */
function savedRow(level: ProjectLevel): LevelReviewRow {
  return {
    key: `level:${level.id}`,
    id: level.id,
    name: level.name,
    aliases: [...(level.aliases ?? [])],
    order: level.order,
    elevations: [...(level.elevations ?? [])],
    status: savedStatus(level),
    saved: true,
    asRead: null,
    views: [],
    checks: [],
    mergedFrom: level.mergedFrom ?? [],
    evidence: [],
  }
}

/**
 * The table's rows, top to bottom. With no review, the saved levels highest first. With one, its
 * order (doubtful first, LR8), then the rejected. The review is read a moment after each draft
 * change, so the draft's saved values win on a row, a level saved since is listed first, and a level
 * the draft has removed, rejected or restored since is not shown as it was.
 */
export function levelTableRows(
  project: Pick<ProjectDocument, 'levels' | 'rejectedLevels'>,
  review: Pick<LevelReview, 'levels' | 'reviewOrder' | 'rejected'> | null,
): LevelReviewRow[] {
  const saved = [...orderedLevels(project.levels ?? [])].reverse()
  if (!review) return saved.map(savedRow)
  const savedById = new Map(saved.map((level) => [level.id, level]))
  const rejectedIds = new Set((project.rejectedLevels ?? []).map((level) => level.id))
  const byKey = new Map(review.levels.map((row) => [row.key, row]))
  const read = new Set(review.levels.map((row) => row.id))
  const ordered = [
    ...review.reviewOrder.flatMap((key) => {
      const row = byKey.get(key)
      return row ? [row] : []
    }),
    // Whatever the order left out, so nothing listed goes missing.
    ...review.levels.filter((row) => !review.reviewOrder.includes(row.key)),
  ]
  const listed = ordered.flatMap((row): LevelReviewRow[] => {
    const level = savedById.get(row.id)
    if (level) {
      const own = level.elevations ?? []
      return [
        {
          ...row,
          name: level.name,
          aliases: [...(level.aliases ?? [])],
          elevations: [
            ...own,
            ...row.elevations.filter((each) =>
              own.every((other) => other.discipline !== each.discipline),
            ),
          ],
          status: savedStatus(level),
          saved: true,
          mergedFrom: level.mergedFrom ?? [],
        },
      ]
    }
    return row.saved || rejectedIds.has(row.id) ? [] : [row]
  })
  const added = saved.filter((level) => !read.has(level.id)).map(savedRow)
  const rejected = [...review.rejected]
    .reverse()
    .filter((row) => rejectedIds.has(row.id) && !savedById.has(row.id))
  return [...added, ...listed, ...rejected]
}

/**
 * The list `levelHeight` and `levelUpTo` read on this page: every row but the rejected, saved and
 * proposed, each with its elevations as the row shows them and its saved values.
 */
export function heightLevelsOf(
  project: Pick<ProjectDocument, 'levels'>,
  rows: readonly LevelReviewRow[],
): HeightLevel[] {
  const saved = new Map((project.levels ?? []).map((level) => [level.id, level]))
  return rows
    .filter((row) => row.status !== 'rejected')
    .map((row) => {
      const level = saved.get(row.id)
      return {
        id: row.id,
        name: row.name,
        aliases: row.aliases,
        order: row.order,
        elevations: row.elevations,
        mergedFrom: row.mergedFrom,
        ...(level?.role && { role: level.role }),
        ...(level?.upToLevelId !== undefined && { upToLevelId: level.upToLevelId }),
        ...(level?.heightMm !== undefined && { heightMm: level.heightMm }),
      }
    })
}

/** What a height reads in its row: "10′-0″, to LEVEL 3, structural", or blank. */
export function levelHeightText(height: LevelHeight): string {
  if (height.source === 'blank') return ''
  const length = elevationText(height.heightMm)
  return height.source === 'typed'
    ? `${length}, typed`
    : `${length}, to ${height.upTo.name}, ${SET_DISCIPLINE_LABELS[height.discipline].toLowerCase()}`
}

/** Why a height is blank, on hover; what to do about it. */
export function levelHeightBlankText(height: LevelHeight): string | undefined {
  if (height.source !== 'blank') return undefined
  switch (height.reason) {
    case 'reference':
      return undefined
    case 'top':
      return 'No floor above: type a height'
    case 'no-shared-elevation':
      return `No elevation in one discipline on this level and ${height.upTo?.name}: type a height`
    case 'not-above':
      return `${height.upTo?.name} is not above this level: repoint Up to, or type a height`
  }
}

/** What Confirm all's count says: levels to confirm and views to confirm, as the Drawing index. */
export function confirmAllCount(rows: readonly LevelReviewRow[]): number {
  const open = rows.filter((row) => row.status !== 'rejected')
  return (
    open.filter((row) => row.status !== 'confirmed').length +
    // A typical floor once, though it is listed at each of its levels (LG19).
    new Set(
      open
        .flatMap((row) => row.views)
        .filter((view) => !view.confirmed)
        .map((view) => view.key),
    ).size
  )
}

/** A level's views by discipline, "A 1 · S 2", or null. */
export function viewCountsText(views: LevelReviewRow['views']): string | null {
  const counts = new Map<string, number>()
  for (const view of views) {
    const mark = disciplineMark(view.discipline)
    counts.set(mark, (counts.get(mark) ?? 0) + 1)
  }
  return [...counts].map(([mark, count]) => `${mark} ${count}`).join(' · ') || null
}

/** What a level holds, in the merge dialog's words ("Structural: 3 views"), by discipline label. */
export function viewHoldsText(
  views: LevelReviewRow['views'],
  labelOf: (discipline: string) => string,
): string {
  const counts = new Map<string, number>()
  for (const view of views)
    counts.set(view.discipline ?? 'other', (counts.get(view.discipline ?? 'other') ?? 0) + 1)
  return [...counts]
    .map(([discipline, count]) => `${labelOf(discipline)}: ${count} view${count === 1 ? '' : 's'}`)
    .join(', ')
}

/** Elevations this close read as one: a rounding, not another height (mm), as Revision links. */
const SAME_ELEVATION_MM = 1

/** Not the height most disciplines read on this floor (RL25): drawn bold. */
export function oddElevation(elevations: LevelReviewRow['elevations'], mm: number): boolean {
  const tally: { elevationMm: number; count: number }[] = []
  for (const each of elevations) {
    const known = tally.find(
      (other) => Math.abs(other.elevationMm - each.elevationMm) <= SAME_ELEVATION_MM,
    )
    if (known) known.count++
    else tally.push({ elevationMm: each.elevationMm, count: 1 })
  }
  const common = tally.reduce<(typeof tally)[number] | null>(
    (best, each) => (!best || each.count > best.count ? each : best),
    null,
  )
  return !!common && Math.abs(common.elevationMm - mm) > SAME_ELEVATION_MM
}

/** Confirm on the ticked levels with no review: only their saved status changes. */
export function confirmSavedLevels(
  levels: readonly ProjectLevel[],
  ids: ReadonlySet<string>,
): ProjectLevel[] {
  return levels.map((level) => (ids.has(level.id) ? { ...level, status: 'confirmed' } : level))
}

/**
 * The steps `moveLevel` takes (it counts up) for level `id` dropped at place `toIndex` of the rows
 * shown. Rows shown are not the saved order (doubtful first, a filter), so the level goes directly
 * under the shown row it lands below, or above the one it lands above, in the saved order.
 *
 * `savedIds`: every saved level, highest first; `shownIds`: the saved rows shown, top to bottom.
 */
export function savedMoveSteps(
  savedIds: readonly string[],
  shownIds: readonly string[],
  id: string,
  toIndex: number,
): number {
  const from = savedIds.indexOf(id)
  if (from < 0) return 0
  const others = shownIds.filter((each) => each !== id)
  const rest = savedIds.filter((each) => each !== id)
  const above = others[toIndex - 1]
  const below = others[toIndex]
  const to =
    above !== undefined ? rest.indexOf(above) + 1 : below !== undefined ? rest.indexOf(below) : from
  return from - to
}
