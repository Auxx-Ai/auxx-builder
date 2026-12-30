/**
 * The words of a levels review, shared by the Drawing index's Levels (`pdf/drawing-index/
 * panel-grid.ts`) and Project › Levels and grids (LR14: "the two lists share their model, columns and
 * words"), here because the page may not import `src/pdf`.
 */

/** A discipline's short name in a level's line ("A", "S", "FP"). */
const DISCIPLINE_MARKS: Readonly<Record<string, string>> = {
  architectural: 'A',
  structural: 'S',
  civil: 'C',
  mechanical: 'M',
  electrical: 'E',
  plumbing: 'P',
  'fire-protection': 'FP',
  landscape: 'L',
  other: 'Other',
}
export const disciplineMark = (discipline: string | null) =>
  discipline ? (DISCIPLINE_MARKS[discipline] ?? discipline) : '?'

/** The statuses a level's row can have. */
export type LevelRowStatus = 'proposed' | 'saved' | 'confirmed' | 'rejected'

/** A level's status in words. */
export const LEVEL_STATUS_NAMES: Readonly<Record<LevelRowStatus, string>> = {
  proposed: 'Proposed',
  saved: 'Edited',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
}

/**
 * Which levels a list shows: `open`, the default, every level but the rejected (and the views at no
 * level); `proposed`, those still to confirm (proposed or edited); `confirmed`; `rejected`; `all`.
 */
export const LEVEL_FILTERS = ['open', 'proposed', 'confirmed', 'rejected', 'all'] as const
export type LevelFilter = (typeof LEVEL_FILTERS)[number]
export const LEVEL_FILTER_NAMES: Readonly<Record<LevelFilter, string>> = {
  open: 'Not rejected',
  proposed: 'To confirm',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  all: 'All',
}

/** Whether `filter` shows `level`. */
export function levelShown(filter: LevelFilter, level: { status: LevelRowStatus }): boolean {
  switch (filter) {
    case 'open':
      return level.status !== 'rejected'
    case 'proposed':
      return level.status === 'proposed' || level.status === 'saved'
    case 'confirmed':
      return level.status === 'confirmed'
    case 'rejected':
      return level.status === 'rejected'
    case 'all':
      return true
  }
}
