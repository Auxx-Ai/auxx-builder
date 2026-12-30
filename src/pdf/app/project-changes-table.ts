/**
 * The Changes tile as a table (a table like the Markups List, Select as the target column):
 * `projectChangesRows` laid out as `DataGrid` rows. Pure; the tile is
 * `./project-changes-panel.tsx`.
 *
 * Two groups as before, **Drawing changes** and **Markups to check**, each grouped by sheet in
 * register order (`group-header` rows, depth 0 and 1). Lines, one per row of the tile:
 *
 * - a step's regions (Added, Removed, Changed), "Reissued without change", the narrative's lines
 *   and its cross-check note, with the step's revision and issue;
 * - the revision flags and the takeoff hint, with their markup count and, on a flag that names a
 *   revision page and is not `changed`, the Action link: Align… (`stays`) or Check alignment….
 *
 * Every line's target (`ChangesTableTarget`, the grid's row action and a plain click): a Drawing
 * changes line goes to its region or its step's page (an older issue's opens that revision, C8),
 * a Markups to check line selects its markups and goes to them.
 */
import { linkField, numberField, textField } from '../../ui/grid/fields'
import type { GridColumn } from '../../ui/grid/fields'
import type { GridRow } from '../../ui/grid/types'
import type {
  ChangesSheetGroup,
  CheckRow,
  ProjectChangesRows,
  ProjectChangesTarget,
} from './project-changes'
import type { RevisionFlagRow } from './project-revision-flags'

/** What a line's target (the row action, a plain click) does. */
export type ChangesTableTarget =
  | { kind: 'go'; target: ProjectChangesTarget }
  | { kind: 'select'; markupIds: readonly string[] }

/** The Action column's link on a flag row. */
export interface ChangesTableAlign {
  sheetId: string
  pageId: string
}

export interface ProjectChangesTable {
  rows: GridRow[]
  columns: GridColumn[]
  /** Each line's target by row id (lines without one are absent). */
  targets: ReadonlyMap<string, ChangesTableTarget>
  /** Each line with an Action link by row id. */
  aligns: ReadonlyMap<string, ChangesTableAlign>
  /** The line ids in shown order (Shift and ⌘/Ctrl selection). */
  itemIds: string[]
}

export type ChangesSection = 'drawing' | 'check'

export const CHANGES_COLUMNS: readonly GridColumn[] = [
  { id: 'change', header: 'Change', width: 140, field: textField(), editable: false },
  { id: 'description', header: 'Description', width: 360, field: textField(), editable: false },
  { id: 'revision', header: 'Revision', width: 80, field: textField(), editable: false },
  { id: 'issue', header: 'Issue', width: 140, field: textField(), editable: false },
  {
    id: 'markups',
    header: 'Markups',
    width: 80,
    field: numberField(0, undefined, 'none'),
    editable: false,
  },
  { id: 'action', header: 'Action', width: 130, field: linkField(), editable: false },
]

const CHANGE_TEXT = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const

/** The Change column of a revision flag. */
export function flagChangeText(flag: Pick<RevisionFlagRow, 'kind' | 'reason'>): string {
  if (flag.kind === 'poor') return 'Poor alignment'
  if (flag.kind === 'changed') return 'Changed under markups'
  switch (flag.reason) {
    case 'failed':
      return 'Alignment failed'
    case 'conflict':
      return 'Scale would collide'
    case 'left-over':
      return 'Left over'
    case 'unaligned':
      return 'Moved, not aligned'
    default:
      return 'Not aligned'
  }
}

/** The Action link of a flag row: only with a revision page, not `changed`. */
export function flagAlign(
  flag: Pick<RevisionFlagRow, 'kind' | 'pageId' | 'sheetId'>,
): (ChangesTableAlign & { label: string }) | null {
  if (!flag.pageId || flag.kind === 'changed') return null
  return {
    sheetId: flag.sheetId,
    pageId: flag.pageId,
    label: flag.kind === 'stays' ? 'Align…' : 'Check alignment…',
  }
}

/** The row id of a region row (`ChangeRegionRow.key`), as `]` / `[` remember it. */
export const changesRegionRowId = (key: string) => `region|${key}`

/**
 * The table of `rows`. `collapsed` holds the group keys closed: `drawing`, `check`, and
 * `drawing|<sheetId>` or `check|<sheetId>` for one sheet.
 */
export function projectChangesTable(
  rows: ProjectChangesRows,
  collapsed: ReadonlySet<string>,
): ProjectChangesTable {
  const out: GridRow[] = []
  const targets = new Map<string, ChangesTableTarget>()
  const aligns = new Map<string, ChangesTableAlign>()
  const itemIds: string[] = []
  const line = (id: string, values: Record<string, unknown>, target: ChangesTableTarget | null) => {
    out.push({ id, kind: 'line', depth: 2, values })
    itemIds.push(id)
    if (target) targets.set(id, target)
  }
  const section = <R>(
    key: ChangesSection,
    title: string,
    groups: ChangesSheetGroup<R>[],
    count: (row: R) => number,
    lines: (sheetId: string, row: R) => void,
  ) => {
    const total = groups.reduce(
      (sum, group) => sum + group.rows.reduce((n, row) => n + count(row), 0),
      0,
    )
    if (!total) return
    const open = !collapsed.has(key)
    out.push({
      id: `group:${key}`,
      kind: 'group-header',
      depth: 0,
      groupKey: key,
      label: `${title} (${total})`,
      values: {},
      expanded: open,
    })
    if (!open) return
    for (const group of groups) {
      const groupKey = `${key}|${group.sheetId}`
      const sheetOpen = !collapsed.has(groupKey)
      const n = group.rows.reduce((sum, row) => sum + count(row), 0)
      out.push({
        id: `group:${groupKey}`,
        kind: 'group-header',
        depth: 1,
        groupKey,
        label: `${group.number}${group.title ? ` · ${group.title}` : ''} (${n})`,
        values: {},
        expanded: sheetOpen,
      })
      if (sheetOpen) for (const row of group.rows) lines(group.sheetId, row)
    }
  }

  section(
    'drawing',
    'Drawing changes',
    rows.drawing,
    (step) =>
      step.regions.length + (step.reissued ? 1 : 0) + step.narrative.length + (step.note ? 1 : 0),
    (_sheetId, step) => {
      // C8: an older issue's step is list only on the tab; its target opens that revision.
      const older = step.current ? '' : 'Earlier revision: opens in Versions'
      const page: ChangesTableTarget = {
        kind: 'go',
        target: { pageId: step.pageId, current: step.current },
      }
      const common = { revision: step.revision, issue: step.issueName }
      for (const region of step.regions)
        line(
          changesRegionRowId(region.key),
          { ...common, change: CHANGE_TEXT[region.change], description: older },
          {
            kind: 'go',
            target: { pageId: step.pageId, boxMm: region.boxMm, current: step.current },
          },
        )
      if (step.reissued)
        line(
          `reissued|${step.key}`,
          { ...common, change: 'Reissued', description: 'Reissued without change' },
          page,
        )
      step.narrative.forEach((text, at) =>
        line(
          `narrative|${step.key}|${at}`,
          { ...common, change: 'Narrative', description: text },
          page,
        ),
      )
      if (step.note)
        line(`note|${step.key}`, { ...common, change: 'Note', description: step.note }, page)
    },
  )

  section(
    'check',
    'Markups to check',
    rows.check,
    () => 1,
    (_sheetId, row: CheckRow) => {
      if (row.kind === 'takeoff') {
        line(
          row.key,
          {
            change: 'Takeoff',
            description: row.hint.text,
            issue: row.issueName,
            markups: row.hint.markupIds.length,
          },
          { kind: 'select', markupIds: row.hint.markupIds },
        )
        return
      }
      const align = flagAlign(row.flag)
      const id = `flag|${row.key}`
      line(
        id,
        {
          change: flagChangeText(row.flag),
          description: row.text,
          issue: row.flag.issue ?? '',
          markups: row.flag.markupIds.length,
          action: align?.label ?? '',
        },
        { kind: 'select', markupIds: row.flag.markupIds },
      )
      if (align) aligns.set(id, { sheetId: align.sheetId, pageId: align.pageId })
    },
  )
  return { rows: out, columns: [...CHANGES_COLUMNS], targets, aligns, itemIds }
}
