/**
 * The Drawing index panel's tables on the grid (`TE-6` of
 * docs/plans/foundation/one-table-engine.md): the seven tables of `./drawing-index-panel.tsx` as
 * grid columns and rows of typed values, formatted by each column's field (choice fields for the
 * selects), and the grid's edits (an inline edit, a paste, a fill, a clear) as one change of the
 * set's findings, so each is one undo step of the set. The rows come from `./panel-model.ts`;
 * nothing here is saved.
 *
 * - **Sheets:** each sheet a line, expandable into its views (lines one level deeper, so a view's
 *   Level takes edits); Discipline (a choice of `SET_DISCIPLINES`) on sheets and Level (text) on
 *   views take edits; from `LG-1` the view tags too: Aspect (a choice of the aspect list) and
 *   Coverage (overall, partial) on plans, and the grid range read-only. A view's Aspect set by hand
 *   offers the phrase of its title the list lacks (`CellWrite.learn`, LG13). From `LG-3` the
 *   view's fit to the project grid, read-only (`fitText`).
 * - **Tables:** Kind (a choice of the schedule kinds) on every table and Key column (a choice of
 *   the table's headers) on the selected one, as before; Used for, read-only, follows the Kind
 *   (`scheduleKindUsedFor`).
 * - **Levels**: each level of the project's list a line (name, aliases, elevations per discipline,
 *   views by discipline, status, what is in doubt), expandable into its plan views; a view's Level
 *   (a choice of the list) takes edits, which places it at another level.
 * - **Notes:** the note's text.
 * - **Linked sheets, Table rows, Elements, Issues:** read-only.
 *
 * Rejected entries are dimmed rows. Pure: no React.
 */
import {
  disciplineMark,
  LEVEL_STATUS_NAMES,
  type LevelFilter,
  levelShown,
} from '../../ui/level-review-names'
import {
  choiceField,
  type GridChoice,
  type GridColumn,
  type GridField,
  numberField,
  textField,
} from '../../ui/grid/fields'
import type { GridEdit, GridRow } from '../../ui/grid/types'
import { compareValues, type GridView } from '../../ui/grid/view'
import { SET_DISCIPLINE_LABELS, SET_DISCIPLINES } from '../../persistence/set-disciplines'
import { type SetFinding, VIEW_COVERAGES } from '../../persistence/set-findings'
import { scheduleKindUsedFor } from '../drawing/schedule-kinds'
import { type AspectDef, BUILT_IN_ASPECTS, learnedPhrase } from './aspects'
import {
  classifyEntry,
  confidenceText,
  COVERAGE_NAMES,
  editNote,
  entryRef,
  type ElementRow,
  type FindingsChange,
  type IssueRow,
  type LinkedSheetRow,
  type NoteRow,
  type RowStatus,
  type SheetRow,
  SOURCE_NAMES,
  STATUS_NAMES,
  TABLE_KINDS,
  type TableRow,
  tableKindName,
  viewKindName,
  type ViewRow,
} from './panel-model'
import { fitText, type ViewFitIndex } from './view-fits'
import { isTaggedPlan } from './view-tags'
import {
  elevationText,
  type LevelList,
  type LevelView,
  type ListedLevel,
  levelRowKey,
  levelsForReview,
  placeView,
} from './level-list'

/** One table of the panel: its columns, rows, the model row behind each grid row, and its edits. */
export interface PanelGrid<T> {
  columns: GridColumn[]
  rows: GridRow[]
  byId: ReadonlyMap<string, T>
  /** Whether a cell takes edits (the grid asks at its write entry points). */
  editable(row: GridRow, columnId: string): boolean
  /** One cell's write as a change of the findings, with its undo label; absent: read-only. */
  write?(target: T, columnId: string, value: unknown): CellWrite | null
}

/** One cell's write: its undo label and the change of the findings. */
export interface CellWrite {
  label: string
  change(findings: readonly SetFinding[]): FindingsChange
  /** A view's aspect set by hand: the title phrase to offer to the aspect list (LG13). */
  learn?: AspectLearning
}

/** "Also tag titles with “BOT. REINF.” as Rebar bottom mat" (LG13). */
export interface AspectLearning {
  aspect: string
  phrase: string
}

/**
 * One grid edit as one step of the set: its label and the change of every cell it writes, with
 * the phrase to offer when it set one view's aspect (`learn`).
 */
export type PanelEdit =
  | {
      label: string
      change(findings: readonly SetFinding[]): FindingsChange
      learn?: AspectLearning
    }
  | { refusal: string }

const column = (
  id: string,
  header: string,
  width: number,
  field: GridField = textField(),
  editable = false,
): GridColumn => ({ id, header, width, field, editable })

const choices = (entries: Readonly<Record<string, string>>): GridChoice[] =>
  Object.entries(entries).map(([value, label]) => ({ value, label }))

/** Confidence: a level (High, Medium, Low) or the agent's share, shown as a percent. */
const confidenceField = (): GridField => {
  const text = (value: unknown) =>
    value === null || value === undefined
      ? ''
      : confidenceText(value as Parameters<typeof confidenceText>[0])
  return {
    ...textField(),
    align: 'end',
    format: text,
    seed: text,
    clip: (value) => [{ text: text(value) }],
  }
}

/** A count (rows, occurrences): a whole number, no total. */
const countField = () => numberField(0, undefined, 'none')

/** The empty choice of a select: the drawing's own reading again. */
const BLANK = '–'

const provenanceColumns = (): GridColumn[] => [
  column('source', 'Source', 80, choiceField(choices(SOURCE_NAMES))),
  column('confidence', 'Confidence', 90, confidenceField()),
  column('status', 'Status', 90, choiceField(choices(STATUS_NAMES))),
]

const documentColumns = (several: boolean): GridColumn[] =>
  several ? [column('document', 'PDF', 140)] : []

const provenanceValues = (
  row: {
    source: keyof typeof SOURCE_NAMES
    confidence: Parameters<typeof confidenceText>[0]
    status: RowStatus
    documentName?: string
  },
  several: boolean,
) => ({
  ...(several ? { document: row.documentName ?? null } : {}),
  source: row.source,
  confidence: row.confidence,
  status: row.status,
})

const line = (
  id: string,
  values: Record<string, unknown>,
  extra: Partial<GridRow> = {},
): GridRow => ({ id, kind: 'line', depth: 0, values, ...extra })

const noEdits = () => false

// ── Sheets ───────────────────────────────────────────────────────────────────────────────────

/** A view's Fit cell: its fit in words, "· poor" when the residual is over 25 mm. */
function fitCell(fits: ViewFitIndex | undefined, view: ViewRow): string | null {
  const fit = fits?.fit(view.documentId, view.entryId)
  if (!fit) return null
  return fit.quality === 'poor' ? `${fitText(fit)} · poor` : fitText(fit)
}

export function sheetsGrid(
  sheets: readonly SheetRow[],
  options: {
    several: boolean
    expanded: ReadonlySet<string>
    selectedKey: string | null
    /** The aspect list in force; the built-in one when absent. */
    aspects?: readonly AspectDef[]
    /** Every sheet open (a filter on the views' tags shows the views it keeps). */
    expandAll?: boolean
    /** Each plan view's fit to the project grid, for the Fit column. */
    fits?: ViewFitIndex
  },
): PanelGrid<SheetRow | ViewRow> {
  const { several, expanded, selectedKey } = options
  const aspects = options.aspects ?? BUILT_IN_ASPECTS
  const columns = [
    column('sheet', 'Sheet', 90),
    column('title', 'Title', 200),
    column('kind', 'Kind', 120),
    column(
      'discipline',
      'Discipline',
      120,
      choiceField(
        SET_DISCIPLINES.map((each) => ({ value: each, label: SET_DISCIPLINE_LABELS[each] })),
        { blank: BLANK },
      ),
      true,
    ),
    column('level', 'Level', 90, textField(), true),
    column(
      'aspect',
      'Aspect',
      130,
      choiceField(
        aspects.map((aspect) => ({ value: aspect.id, label: aspect.name })),
        { blank: BLANK },
      ),
      true,
    ),
    column(
      'coverage',
      'Coverage',
      90,
      choiceField(choices(COVERAGE_NAMES), { blank: BLANK }),
      true,
    ),
    column('grids', 'Grids', 110),
    column('fit', 'Fit', 150),
    column('scale', 'Scale', 90),
    ...documentColumns(several),
    ...provenanceColumns(),
  ]
  const rows: GridRow[] = []
  const byId = new Map<string, SheetRow | ViewRow>()
  for (const row of sheets) {
    byId.set(row.key, row)
    // A selected view (a click on the page) opens its sheet.
    const open =
      !!options.expandAll ||
      expanded.has(row.key) ||
      (!!selectedKey && row.views.some((view) => view.key === selectedKey))
    rows.push(
      line(
        row.key,
        {
          sheet: row.sheet.sheetNumber ?? `Page ${row.sheet.pageNumber}`,
          title: row.sheet.title,
          kind: row.views.length ? `Sheet · ${row.views.length} views` : 'Sheet',
          discipline: row.discipline.value,
          level: null,
          aspect: null,
          coverage: null,
          grids: null,
          fit: null,
          scale: row.sheet.scale,
          ...provenanceValues(row, several),
        },
        {
          dimmed: row.status === 'rejected',
          ...(row.views.length ? { expandable: true, expanded: open } : {}),
        },
      ),
    )
    if (!open) continue
    for (const view of row.views) {
      byId.set(view.key, view)
      // A line one level down, not a `child` row: a view's level takes edits.
      rows.push(
        line(
          view.key,
          {
            sheet: view.view.number ?? view.view.id,
            title: view.view.title,
            kind: viewKindName(view.view),
            discipline: view.discipline,
            level: view.level.value,
            aspect: view.aspect.value,
            coverage: view.coverage.value,
            grids: view.gridRange,
            fit: fitCell(options.fits, view),
            scale: view.view.scale,
            ...provenanceValues(view, several),
          },
          { depth: 1, dimmed: view.status === 'rejected' },
        ),
      )
    }
  }
  const isView = (target: SheetRow | ViewRow | undefined): target is ViewRow =>
    !!target && 'view' in target
  return {
    columns,
    rows,
    byId,
    editable: (row, columnId) => {
      const target = byId.get(row.id)
      if (!target?.pageId) return false
      if (columnId === 'discipline') return !isView(target)
      if (columnId === 'level') return isView(target)
      return (
        (columnId === 'aspect' || columnId === 'coverage') &&
        isView(target) &&
        isTaggedPlan(target.view)
      )
    },
    write: (target, columnId, value) => {
      if (!target.pageId) return null
      const view = isView(target)
      const ref = entryRef(target.documentId, {
        pageId: target.pageId,
        entryId: target.entryId,
        boxMm: view ? target.view.boxMm : target.sheet.titleBlockMm,
      })
      const text = typeof value === 'string' ? value.trim() : ''
      // Kept against the register sheet too: a new revision inherits it.
      const { target: on } = target
      if (columnId === 'discipline' && !view) {
        // The drawing's own reading again removes the classification.
        const next = !text || text === target.discipline.read ? null : text
        return {
          label: 'Set discipline',
          change: (findings) => classifyEntry(findings, ref, 'discipline', next, undefined, on),
        }
      }
      if (columnId === 'level' && view) {
        const next = !text || text === target.level.read ? null : text
        return {
          label: 'Set view level',
          change: (findings) => classifyEntry(findings, ref, 'level', next, undefined, on),
        }
      }
      if (columnId === 'aspect' && view) {
        const next = !text || text === target.aspect.read ? null : text
        const phrase = next ? learnedPhrase(target.view.title, next, aspects) : null
        return {
          label: 'Set view aspect',
          change: (findings) => classifyEntry(findings, ref, 'aspect', next, undefined, on),
          ...(next && phrase ? { learn: { aspect: next, phrase } } : {}),
        }
      }
      if (columnId === 'coverage' && view) {
        if (text && !(VIEW_COVERAGES as readonly string[]).includes(text)) return null
        const next = !text || text === target.coverage.read ? null : text
        return {
          label: 'Set view coverage',
          change: (findings) => classifyEntry(findings, ref, 'coverage', next, undefined, on),
        }
      }
      return null
    },
  }
}

/** The sheet-to-sheet links under the sheets. */
export function linkedSheetsGrid(linked: readonly LinkedSheetRow[]): PanelGrid<LinkedSheetRow> {
  return {
    columns: [
      column('from', 'Sheet', 140),
      column('to', 'Drawn on', 200),
      column('level', 'Level', 100),
      column('fit', 'Grid fit (pt)', 100, numberField(2, undefined, 'none')),
      column('status', 'Status', 100),
    ],
    rows: linked.map((row) =>
      line(row.key, {
        from: row.from,
        to: row.to,
        level: row.level,
        fit: row.residualPt,
        status: row.confirmed ? 'Confirmed' : 'Proposed',
      }),
    ),
    byId: new Map(linked.map((row) => [row.key, row])),
    editable: noEdits,
  }
}

// ── Levels ──────────────────────────────────────────────────────────────────────────

export {
  LEVEL_FILTER_NAMES,
  LEVEL_FILTERS,
  LEVEL_STATUS_NAMES,
  type LevelFilter,
  levelShown,
} from '../../ui/level-review-names'

/**
 * The Levels tab: the levels `filter` shows (`levelShown`, default every level but the rejected),
 * in doubt first, then highest first (`levelsForReview`), each expandable into its plan views; the
 * rejected after them, each with the views naming it; the unplaced views last under a line of their
 * own.
 */
export function levelsGrid(
  list: LevelList,
  options: {
    several: boolean
    expanded: ReadonlySet<string>
    selectedKey: string | null
    aspects?: readonly AspectDef[]
    filter?: LevelFilter
  },
): PanelGrid<ListedLevel | LevelView> {
  const { several, expanded, selectedKey } = options
  const filter = options.filter ?? 'open'
  const aspects = options.aspects ?? BUILT_IN_ASPECTS
  const columns = [
    column(
      'level',
      'Level',
      140,
      choiceField(
        list.levels.map((level) => ({ value: level.id, label: level.name })),
        { blank: BLANK },
      ),
      true,
    ),
    column('status', 'Status', 90),
    column('views', 'Views', 110),
    column('elevations', 'Elevations', 170),
    column('aliases', 'Also named', 140),
    column('title', 'Title', 200),
    column(
      'aspect',
      'Aspect',
      120,
      choiceField(aspects.map((aspect) => ({ value: aspect.id, label: aspect.name }))),
    ),
    column('coverage', 'Coverage', 90, choiceField(choices(COVERAGE_NAMES))),
    column('check', 'Check', 260),
    ...documentColumns(several),
  ]
  const rows: GridRow[] = []
  const byId = new Map<string, ListedLevel | LevelView>()
  const viewLine = (view: LevelView) => {
    byId.set(view.key, view)
    rows.push(
      line(
        view.key,
        {
          level: view.levelId,
          aliases: null,
          elevations: view.slabMm === null ? null : `slab ${elevationText(view.slabMm)}`,
          views: `${disciplineMark(view.discipline)} ${view.sheetNumber ?? view.view.id}`,
          title: view.view.title,
          aspect: view.aspect,
          coverage: view.coverage,
          status: view.confirmed ? 'Confirmed' : 'Read',
          check: view.doubt,
          ...(several ? { document: view.documentName } : {}),
        },
        { depth: 1 },
      ),
    )
  }
  const shown = [...levelsForReview(list), ...[...list.rejected].reverse()].filter((level) =>
    levelShown(filter, level),
  )
  for (const level of shown) {
    const key = levelRowKey(level.id)
    byId.set(key, level)
    const open =
      expanded.has(key) || (!!selectedKey && level.views.some((view) => view.key === selectedKey))
    const counts = new Map<string, number>()
    for (const view of level.views) {
      const mark = disciplineMark(view.discipline)
      counts.set(mark, (counts.get(mark) ?? 0) + 1)
    }
    rows.push(
      line(
        key,
        {
          // A rejected level is no choice of the column: its name, as the cell shows it.
          level: level.status === 'rejected' ? level.name : level.id,
          aliases: level.aliases.join(', ') || null,
          elevations:
            level.elevations
              .map(
                (each) => `${disciplineMark(each.discipline)} ${elevationText(each.elevationMm)}`,
              )
              .join(' · ') || null,
          views: [...counts].map(([mark, count]) => `${mark} ${count}`).join(' · ') || null,
          title: null,
          aspect: null,
          coverage: null,
          status: LEVEL_STATUS_NAMES[level.status],
          check: level.checks.join('; ') || null,
          ...(several ? { document: null } : {}),
        },
        level.views.length ? { expandable: true, expanded: open } : {},
      ),
    )
    if (open) for (const view of level.views) viewLine(view)
  }
  if (list.unplaced.length && (filter === 'open' || filter === 'proposed' || filter === 'all')) {
    const key = 'level:'
    const open =
      expanded.has(key) || (!!selectedKey && list.unplaced.some((view) => view.key === selectedKey))
    rows.push(
      line(
        key,
        {
          level: null,
          views: `${list.unplaced.length} plan view${list.unplaced.length === 1 ? '' : 's'}`,
          status: null,
          check: 'no level: set one on each view',
        },
        { expandable: true, expanded: open },
      ),
    )
    if (open) for (const view of list.unplaced) viewLine(view)
  }
  const isView = (target: ListedLevel | LevelView | undefined): target is LevelView =>
    !!target && 'view' in target
  const levelById = new Map(list.levels.map((level) => [level.id, level]))
  return {
    columns,
    rows,
    byId,
    editable: (row, columnId) => columnId === 'level' && isView(byId.get(row.id)),
    write: (target, columnId, value) => {
      if (!isView(target) || columnId !== 'level') return null
      const level = typeof value === 'string' && value ? levelById.get(value) : null
      if (value && !level) return null
      if ((level?.id ?? null) === target.levelId && target.confirmed) return null
      return {
        label: level ? `Place view at ${level.name}` : 'Clear view level',
        change: (findings) => placeView(findings, target, level ?? null),
      }
    },
  }
}

// ── Tables ───────────────────────────────────────────────────────────────────────────────────

/** The key column's choices: the selected table's headers (none when no table is selected). */
export const keyColumnChoices = (chosen: TableRow | undefined): GridChoice[] =>
  chosen ? [...new Set(chosen.headers.filter(Boolean))].map((h) => ({ value: h, label: h })) : []

export function tablesGrid(
  tables: readonly TableRow[],
  options: { several: boolean; selectedKey: string | null },
): PanelGrid<TableRow> {
  const { several, selectedKey } = options
  const byId = new Map(tables.map((row) => [row.key, row]))
  const chosen = selectedKey ? byId.get(selectedKey) : undefined
  const columns = [
    column('sheet', 'Sheet', 90),
    column('title', 'Title', 200),
    column(
      'kind',
      'Kind',
      140,
      choiceField(
        TABLE_KINDS.map((kind) => ({ value: kind, label: tableKindName(kind) })),
        { blank: BLANK },
      ),
      true,
    ),
    column('usedFor', 'Used for', 240),
    // One list for the column: the selected table's headers, so only it takes the edit.
    column('key', 'Key column', 120, choiceField(keyColumnChoices(chosen), { blank: BLANK }), true),
    column('rows', 'Rows', 70, countField()),
    ...documentColumns(several),
    ...provenanceColumns(),
  ]
  const rows = tables.map((row) =>
    line(
      row.key,
      {
        sheet: row.sheetNumber,
        title: row.table.title ?? 'Table',
        kind: row.kind.value,
        usedFor: scheduleKindUsedFor(row.kind.value),
        key: row.keyColumn.value,
        rows: row.body.length,
        ...provenanceValues(row, several),
      },
      { dimmed: row.status === 'rejected' },
    ),
  )
  return {
    columns,
    rows,
    byId,
    editable: (row, columnId) => {
      const target = byId.get(row.id)
      if (!target?.pageId) return false
      if (columnId === 'kind') return true
      return columnId === 'key' && target === chosen && target.headers.some(Boolean)
    },
    write: (target, columnId, value) => {
      if (!target.pageId) return null
      const ref = entryRef(target.documentId, {
        pageId: target.pageId,
        entryId: target.entryId,
        boxMm: target.table.boxMm,
      })
      const text = typeof value === 'string' ? value : null
      if (columnId === 'kind') {
        const next = !text || text === target.kind.read ? null : text
        return {
          label: 'Set table kind',
          change: (findings) => classifyEntry(findings, ref, 'kind', next),
        }
      }
      if (columnId === 'key') {
        const next = !text || text === target.keyColumn.read ? null : text
        return {
          label: 'Set key column',
          change: (findings) => classifyEntry(findings, ref, 'keyColumn', next),
        }
      }
      return null
    },
  }
}

/** The selected table's rows as read, under the list: one column per header. */
export function tableBodyGrid(chosen: TableRow): PanelGrid<string[]> {
  const width = Math.max(chosen.headers.length, ...chosen.body.map((cells) => cells.length))
  const columns = Array.from({ length: width }, (_, i) =>
    column(`c${i}`, chosen.headers[i] || `Column ${i + 1}`, 120),
  )
  const rows = chosen.body.map((cells, r) =>
    line(`r${r}`, Object.fromEntries(columns.map((c, i) => [c.id, cells[i] || null]))),
  )
  return {
    columns,
    rows,
    byId: new Map(chosen.body.map((cells, r) => [`r${r}`, cells])),
    editable: noEdits,
  }
}

// ── Elements, notes, issues ──────────────────────────────────────────────────────────────────

export function elementsGrid(
  elements: readonly ElementRow[],
  options: { several: boolean },
): PanelGrid<ElementRow> {
  return {
    columns: [
      column('kind', 'Kind', 110),
      column('mark', 'Mark', 90),
      column('count', 'Occurrences', 100, countField()),
      column('sheets', 'Sheets', 140),
      column('schedule', 'Schedule', 200),
      ...documentColumns(options.several),
      ...provenanceColumns(),
    ],
    rows: elements.map((row) =>
      line(row.key, {
        kind: row.kindName,
        mark: row.mark || null,
        count: row.occurrences,
        sheets: row.sheets.join(', ') || null,
        schedule: row.scheduleName,
        ...provenanceValues(row, options.several),
      }),
    ),
    byId: new Map(elements.map((row) => [row.key, row])),
    editable: noEdits,
  }
}

export function notesGrid(notes: readonly NoteRow[]): PanelGrid<NoteRow> {
  const byId = new Map(notes.map((row) => [row.key, row]))
  return {
    columns: [
      column('text', 'Note', 320, textField(), true),
      column('scope', 'Applies to', 160),
      ...provenanceColumns(),
    ],
    rows: notes.map((row) =>
      line(row.key, {
        text: row.finding.text,
        scope: row.scope,
        ...provenanceValues(row, false),
      }),
    ),
    byId,
    editable: (row, columnId) => columnId === 'text' && byId.has(row.id),
    write: (target, columnId, value) =>
      columnId === 'text'
        ? {
            label: 'Edit note',
            change: (findings) =>
              editNote(findings, target.key, typeof value === 'string' ? value : ''),
          }
        : null,
  }
}

export function issuesGrid(
  issues: readonly IssueRow[],
  options: { several: boolean },
): PanelGrid<IssueRow> {
  return {
    columns: [
      column('finding', 'Issue', 320),
      column('problem', 'Problem', 260),
      ...documentColumns(options.several),
      ...provenanceColumns(),
    ],
    rows: issues.map((row) =>
      line(row.key, {
        finding: row.text,
        problem: row.problem,
        ...provenanceValues(row, options.several),
      }),
    ),
    byId: new Map(issues.map((row) => [row.key, row])),
    editable: noEdits,
  }
}

// ── Edits and sort ───────────────────────────────────────────────────────────────────────────

/**
 * One grid edit (TE4: an inline edit, a paste, a fill or a clear) as one change of the findings:
 * each editable cell's write in turn, so the whole edit is one step of the set and one undo. The
 * label is the cells' own ("Set discipline") when they are of one kind. Cells that take no edit
 * are skipped; nothing to write is a refusal.
 */
export function panelEdit<T>(grid: PanelGrid<T>, edit: GridEdit): PanelEdit {
  if (!grid.write) return { refusal: 'This table takes no edits.' }
  const writes: CellWrite[] = []
  for (const update of edit.updates) {
    const target = grid.byId.get(update.rowId)
    const row = grid.rows.find((each) => each.id === update.rowId)
    if (target === undefined || !row || !grid.editable(row, update.columnId)) continue
    const write = grid.write(target, update.columnId, update.value)
    if (write) writes.push(write)
  }
  if (!writes.length) return { refusal: 'Nothing here takes that edit.' }
  const labels = new Set(writes.map((write) => write.label))
  // One view's aspect set by hand offers its title's phrase (LG13); a fill of many does not.
  const learn = writes.length === 1 ? writes[0].learn : undefined
  return {
    label: labels.size === 1 ? writes[0].label : 'Edit drawing index',
    ...(learn ? { learn } : {}),
    change: (findings) => {
      let current: readonly SetFinding[] = findings
      for (const write of writes) {
        const next = write.change(current)
        if ('refusal' in next) return next
        current = next.findings
      }
      return { findings: [...current] }
    },
  }
}

/**
 * The rows the toolbar's search keeps: every word of `query` somewhere in a row's shown cells, in
 * any case. A top line that matches keeps the rows under it; a deeper row that matches keeps its
 * top line. Rows not expanded are not there to match. An empty query keeps all.
 */
export function searchPanelRows(
  rows: readonly GridRow[],
  columns: readonly GridColumn[],
  query: string,
): GridRow[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return [...rows]
  const matches = (row: GridRow) => {
    const text = columns
      .map((column) => {
        const value = row.values[column.id]
        return value == null ? '' : column.field.format(value)
      })
      .join(' ')
      .toLowerCase()
    return terms.every((term) => text.includes(term))
  }
  const kept: GridRow[] = []
  let head: GridRow | null = null
  let headKept = false
  let whole = false
  for (const row of rows) {
    if (row.depth === 0 || !head) {
      head = row
      whole = matches(row)
      headKept = whole
      if (whole) kept.push(row)
    } else if (whole) kept.push(row)
    else if (matches(row)) {
      if (!headKept) kept.push(head)
      headKept = true
      kept.push(row)
    }
  }
  return kept
}

/**
 * The rows in the order a header click asks for (TE5; session state, as the tables kept no sort
 * before): the top lines by each level in turn, each with the deeper rows under it (a sheet's
 * views) kept below it in their own order. Choices sort by their label.
 */
export function sortPanelRows(
  rows: readonly GridRow[],
  columns: readonly GridColumn[],
  sort: GridView['sort'],
): GridRow[] {
  if (!sort?.length) return [...rows]
  const blocks: GridRow[][] = []
  for (const row of rows) {
    if (row.depth > 0 && blocks.length) blocks[blocks.length - 1].push(row)
    else blocks.push([row])
  }
  const byId = new Map(columns.map((each) => [each.id, each]))
  const key = (row: GridRow, field: string) => {
    const field_ = byId.get(field)?.field
    const value = row.values[field]
    return field_ && field_.type !== 'number' && value != null ? field_.format(value) : value
  }
  const ordered = blocks
    .map((block, at) => ({ block, at }))
    .sort((a, b) => {
      for (const level of sort) {
        const order = compareValues(key(a.block[0], level.field), key(b.block[0], level.field))
        if (order) return level.descending ? -order : order
      }
      return a.at - b.at
    })
  return ordered.flatMap((entry) => entry.block)
}
