/**
 * What a project's store reports, for the status bar (before it the sheets tab's floating bar):
 * sheets in conflict with another tab, a setup or register conflict, sheets whose records could not
 * be read, setup changes still reaching other sheets (`jobs()` progress) and partial totals
 * (`query.coverage`). One status bar item names the most pressing of them
 * (`projectSheetsStatusItem`); its popover lists them all (`./project-sheets-status-control.tsx`).
 * Pure, React-free.
 */
import { coverageText } from '../store/coverage-text'
import type { ProjectSheetStore } from '../store/project-store'

/** The status lines of a project store now: setup jobs, unreadable sheets, partial totals. */
export function projectSheetsStatus(store: ProjectSheetStore): string[] {
  const lines: string[] = []
  const jobs = store.jobs()
  if (jobs.length) {
    const done = jobs.reduce((sum, job) => sum + job.progress().done, 0)
    const total = jobs.reduce((sum, job) => sum + job.progress().total, 0)
    lines.push(`Updating other sheets for a setup change: ${done} of ${total}.`)
  }
  const unreadable = store.unreadable()
  if (unreadable.length)
    lines.push(
      unreadable.length === 1
        ? '1 sheet’s markups could not be read; it is shown without them.'
        : `${unreadable.length} sheets’ markups could not be read; they are shown without them.`,
    )
  const unavailable = store.unavailableSheets().length
  if (unavailable)
    lines.push(
      unavailable === 1
        ? '1 sheet needs a connection; its markups are not on this device yet.'
        : `${unavailable} sheets need a connection; their markups are not on this device yet.`,
    )
  // The shared wording, loaded and indexed sheets counted as covered.
  const partial = coverageText(store.query.coverage)
  if (partial) lines.push(`${partial}.`)
  return lines
}

/** What the status bar item counts (`projectSheetsStatusCounts` reads them off a store). */
export interface ProjectSheetsStatusCounts {
  /** Sheets changed by someone else or in another tab (Keep mine / Take theirs each). */
  conflicts: number
  setupConflict: boolean
  registerConflict: boolean
  unreadable: number
  /** Sheets that could not be fetched (`unavailableSheets`). */
  unavailable?: number
  /** Setup jobs' progress over all running jobs; null with none. */
  jobs: { done: number; total: number } | null
  partial: boolean
}

/** The status bar item: a warning (conflicts, unreadable sheets) or a quiet note; null: none. */
export interface ProjectSheetsStatusItem {
  tone: 'warning' | 'info'
  /** "3 sheets in conflict", "Setup in conflict", "Updating sheets 4 of 9", "Partial totals". */
  text: string
}

export function projectSheetsStatusCounts(store: ProjectSheetStore): ProjectSheetsStatusCounts {
  const jobs = store.jobs()
  return {
    conflicts: store.conflicts().length,
    setupConflict: store.setupConflict,
    registerConflict: store.registerConflict,
    unreadable: store.unreadable().length,
    unavailable: store.unavailableSheets().length,
    jobs: jobs.length
      ? {
          done: jobs.reduce((sum, job) => sum + job.progress().done, 0),
          total: jobs.reduce((sum, job) => sum + job.progress().total, 0),
        }
      : null,
    partial: !!coverageText(store.query.coverage),
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * The item's text and tone, the most pressing first: conflicts (one kind named, several counted),
 * unreadable sheets, setup jobs, partial totals; null when the store has nothing to report.
 */
export function projectSheetsStatusItem(
  counts: ProjectSheetsStatusCounts,
): ProjectSheetsStatusItem | null {
  const kinds = [counts.conflicts > 0, counts.setupConflict, counts.registerConflict].filter(
    Boolean,
  ).length
  if (kinds > 1) {
    const total = counts.conflicts + Number(counts.setupConflict) + Number(counts.registerConflict)
    return { tone: 'warning', text: plural(total, 'conflict', 'conflicts') }
  }
  if (counts.conflicts)
    return {
      tone: 'warning',
      text: `${plural(counts.conflicts, 'sheet', 'sheets')} in conflict`,
    }
  if (counts.setupConflict) return { tone: 'warning', text: 'Setup in conflict' }
  if (counts.registerConflict) return { tone: 'warning', text: 'Register in conflict' }
  if (counts.unreadable)
    return {
      tone: 'warning',
      text: `${plural(counts.unreadable, 'sheet', 'sheets')} not readable`,
    }
  if (counts.unavailable)
    return {
      tone: 'warning',
      text: `${plural(counts.unavailable, 'sheet needs', 'sheets need')} a connection`,
    }
  if (counts.jobs)
    return { tone: 'info', text: `Updating sheets ${counts.jobs.done} of ${counts.jobs.total}` }
  if (counts.partial) return { tone: 'info', text: 'Partial totals' }
  return null
}
