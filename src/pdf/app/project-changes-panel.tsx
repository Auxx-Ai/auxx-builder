/**
 * The Changes tile (amended October 23: a table like the Markups List, Select as the target
 * column): a follower tile of the PDF workspace (`{ kind: 'project-changes' }`, View › Changes)
 * listing a project's drawing changes and the markups to check, every sheet in register order, off
 * the canvas (C5). The rows are `projectChangesRows` (`./project-changes.ts`) laid out by
 * `projectChangesTable` (`./project-changes-table.ts`) on the grid engine (`DataGrid`, read only);
 * the toolbar (the issue dropdown, On page, the search and the count) is the session's
 * `./project-changes-state.ts`, which the clouds on the canvas read too.
 *
 * Two groups, Drawing changes and Markups to check, each by sheet, collapsible as the Markups
 * List's groups. Each line's target (the crosshair in the grid's gutter, ⌘/Ctrl+Enter, and a
 * plain click, as in the Markups List): a Drawing changes line goes to its region (an older
 * issue's step opens that revision in Versions, C8); a Markups to check line selects its markups
 * and goes to them. ⌘/Ctrl and Shift clicks only select rows. The Action column's Align… / Check
 * alignment… opens the alignment of a flag that names a revision page.
 */
import { ChevronDown, Scan } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { Button } from '../../ui/components/button'
import { Count, countText } from '../../ui/components/count'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { DataGrid } from '../../ui/grid/data-grid'
import { gridExpandNodes } from '../../ui/grid/expand-keys'
import { GridToolbar } from '../../ui/grid/grid-toolbar'
import { usePersonalGridLayout } from '../../ui/grid/personal-layout'
import { rowActionOnce } from '../../ui/grid/row-action'
import { nextRowSelection } from '../../ui/grid/row-selection'
import type { GridAdapter, GridRow, GridRowAction } from '../../ui/grid/types'
import { type ExpandChange, withExpandChange } from '../../ui/lib/expand/levels'
import {
  changesChoiceKey,
  type ProjectChangesChoice,
  resolveChangesChoice,
} from '../compare/project-compare'
import type { PdfDocument } from '../model/document'
import { backgroundWork, onBackgroundWork } from './background-status'
import {
  changesChoiceOptions,
  changesSheetOf,
  type ProjectChangesRows,
  type ProjectChangesTarget,
  projectChangesEmptyText,
  projectChangesRows,
} from './project-changes'
import { setProjectChangesState, useProjectChangesState } from './project-changes-state'
import {
  type ChangesTableTarget,
  changesRegionRowId,
  projectChangesTable,
} from './project-changes-table'

export type { ProjectChangesTarget } from './project-changes'

/** The tile's personal column layout (widths, order, hidden columns), per browser. */
const LAYOUT_KEY = 'auxx:pdf:project-changes:layout'

/** The Changes table takes no edits. */
const READ_ONLY: GridAdapter = {
  readOnly: true,
  isEditable: () => false,
  applyEdit: () => ({ ok: false, reason: 'The Changes list is read only.' }),
  undo: () => {},
  redo: () => {},
}

const NO_IDS: readonly string[] = []

export interface ProjectChangesPanelProps {
  /** The followed tab's project; null: not a project's Sheets tab. */
  project: ProjectDocument | null
  /** The tab's view (its flags and takeoff markups). */
  view: PdfDocument | null
  /** The page in view (On page). */
  pageId: string | null
  /** The project store, to draw again on every load, edit and save; absent: none. */
  store?: {
    version: number
    subscribe(listener: () => void): () => void
  } | null
  onGo(target: ProjectChangesTarget): void
  /** Align… / Check alignment… on a flag row. */
  onAlign(target: { sheetId: string; pageId: string }): void
  /** A Markups to check line's target: select its markups and go to them. */
  onSelectMarkups(markupIds: readonly string[]): void
}

/** The rows the tile shows now (the app's `]` / `[` read the same, `useProjectChangesState`). */
export function projectChangesRowsNow(
  project: ProjectDocument | null,
  view: PdfDocument | null,
  pageId: string | null,
  state: { choice: ProjectChangesChoice; onPage: boolean; search: string },
): ProjectChangesRows {
  return projectChangesRows({
    project,
    view,
    choice: resolveChangesChoice(project, state.choice),
    sheetId: state.onPage ? (changesSheetOf(project, pageId) ?? '\u0000none') : null,
    search: state.search,
  })
}

const GROUP_PREFIX = 'group:'

/** The group keys of a change made of `GridRow.id`s (`group:<groupKey>`). */
function groupKeysOf(change: ExpandChange): {
  open: string[]
  close: string[]
} {
  const keys = (ids: readonly string[]) =>
    ids.filter((id) => id.startsWith(GROUP_PREFIX)).map((id) => id.slice(GROUP_PREFIX.length))
  return { open: keys(change.open), close: keys(change.close) }
}

export function ProjectChangesPanel(props: ProjectChangesPanelProps) {
  const { project, view, pageId, store } = props
  const state = useProjectChangesState()
  const [, setVersion] = useState(0)
  useEffect(() => store?.subscribe(() => setVersion((n) => n + 1)), [store])
  const [aligning, setAligning] = useState(() => backgroundWork().aligning)
  useEffect(() => onBackgroundWork((work) => setAligning(work.aligning)), [])
  // The sheets closed in either group (the two groups' own state is the session's, `collapsed`).
  const [closedSheets, setClosedSheets] = useState<ReadonlySet<string>>(() => new Set())
  const [selection, setSelection] = useState<{
    selected: readonly string[]
    anchorId: string | null
  }>({ selected: NO_IDS, anchorId: null })
  const [layout, setLayout] = usePersonalGridLayout(LAYOUT_KEY)
  // The target button runs as a plain click, which acts already: the target runs once.
  const [targetOnce] = useState(rowActionOnce)
  // A press on the Action link selects its row without running the target (the link acts).
  const linkPress = useRef<string | null>(null)
  const choice = resolveChangesChoice(project, state.choice)
  const options = changesChoiceOptions(project)
  const chosen = options.find((each) => changesChoiceKey(each.choice) === changesChoiceKey(choice))
  const rows = projectChangesRowsNow(project, view, pageId, state)
  const collapsed = useMemo(() => {
    const keys = new Set(closedSheets)
    if (state.collapsed.drawing) keys.add('drawing')
    if (state.collapsed.check) keys.add('check')
    return keys
  }, [closedSheets, state.collapsed])
  const table = projectChangesTable(rows, collapsed)
  const empty = projectChangesEmptyText(rows, {
    aligning,
    onPage: state.onPage,
    search: state.search,
    projectTab: !!project,
  })
  const runTarget = (target: ChangesTableTarget) => {
    if (target.kind === 'go') props.onGo(target.target)
    else props.onSelectMarkups(target.markupIds)
  }
  const toggleGroup = (groupKey: string) => {
    if (groupKey === 'drawing' || groupKey === 'check') {
      setProjectChangesState({
        collapsed: {
          ...state.collapsed,
          [groupKey]: !state.collapsed[groupKey],
        },
      })
      return
    }
    setClosedSheets((current) => {
      const next = new Set(current)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }
  // The expand and collapse keys. `GridRow.id`s are `group:<groupKey>`; the tree is read from the
  // table with everything open, so ⌘[ reaches sheets inside a closed section.
  const expandKeys = {
    nodes: () =>
      gridExpandNodes(projectChangesTable(rows, new Set()).rows, {
        lines: false,
      }).map((node) => ({
        ...node,
        open: !collapsed.has(node.id.slice(GROUP_PREFIX.length)),
      })),
    apply: (change: ExpandChange) => {
      const keys = groupKeysOf(change)
      const sections = (kind: 'open' | 'close') =>
        keys[kind].filter((key) => key === 'drawing' || key === 'check')
      const closed = withExpandChange(
        new Set(Object.entries(state.collapsed).flatMap(([key, on]) => (on ? [key] : []))),
        'collapsed',
        { open: sections('open'), close: sections('close') },
      )
      setProjectChangesState({
        collapsed: {
          drawing: closed.has('drawing'),
          check: closed.has('check'),
        },
      })
      const sheets = (kind: 'open' | 'close') =>
        keys[kind].filter((key) => key !== 'drawing' && key !== 'check')
      setClosedSheets((current) =>
        withExpandChange(current, 'collapsed', {
          open: sheets('open'),
          close: sheets('close'),
        }),
      )
    },
  }
  const rowAction: GridRowAction = {
    label: 'Go to',
    has: (row) => table.targets.has(row.id),
    onActivate: (row) => {
      const target = table.targets.get(row.id)
      if (target) targetOnce.run(row.id, () => runTarget(target))
    },
  }
  const activateRow = (row: GridRow, modifiers: { shift: boolean; toggle: boolean }) => {
    if (row.kind !== 'line') return
    const next = nextRowSelection(table.itemIds, selection, row.id, modifiers)
    setSelection(next)
    if (modifiers.shift || modifiers.toggle) return
    // A plain click acts as the Markups List's: the row's target (not on the Action link).
    if (linkPress.current === row.id) return
    const target = table.targets.get(row.id)
    if (!target) return
    runTarget(target)
    targetOnce.did(row.id)
  }
  const selected = new Set(selection.selected)
  // The region `]` / `[` framed last is the row shown selected when nothing else is.
  const lastRegion = state.lastKey ? changesRegionRowId(state.lastKey) : null
  const selectedRowIds = selected.size
    ? selection.selected
    : lastRegion && table.itemIds.includes(lastRegion)
      ? [lastRegion]
      : NO_IDS
  return (
    <div className="flex h-full min-h-0 flex-col text-sm" data-pdf-project-changes="">
      <GridToolbar
        title={
          <>
            Changes
            <span className="ml-2 font-normal text-muted-foreground tabular-nums">
              <Count
                value={rows.count}
                title={countText(rows.count, 'row', 'rows')}
                testId="project-changes-count"
              />
            </span>
          </>
        }
        label="Changes"
        controls={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="Changes of which issues"
                  disabled={!project}
                  data-project-changes-choice={changesChoiceKey(choice)}
                >
                  {chosen?.label ?? 'Latest issue'}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={changesChoiceKey(choice)}
                  onValueChange={(key) => {
                    const next = options.find((each) => changesChoiceKey(each.choice) === key)
                    if (next)
                      setProjectChangesState({
                        choice: next.choice,
                        lastKey: null,
                      })
                  }}
                >
                  {options.map((each) => (
                    <DropdownMenuRadioItem
                      key={changesChoiceKey(each.choice)}
                      value={changesChoiceKey(each.choice)}
                    >
                      {each.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              aria-pressed={state.onPage}
              aria-label="Only the sheet in view"
              disabled={!project}
              data-project-changes-on-page
              onClick={() => setProjectChangesState({ onPage: !state.onPage, lastKey: null })}
            >
              <Scan />
              On page
            </Button>
          </>
        }
        search={{
          value: state.search,
          onChange: (search) => setProjectChangesState({ search, lastKey: null }),
          placeholder: 'Search changes',
        }}
      />
      <DataGrid
        // Clear of the floating toolbar at the tile's bottom, as the Markups List.
        bottomInset={96}
        label="Changes"
        className="min-h-0 flex-1"
        rows={table.rows}
        columns={table.columns}
        adapter={READ_ONLY}
        frozenColumns={1}
        layout={layout}
        onLayoutChange={setLayout}
        // The tile's order is the rows' (`]` / `[` step through it): no header sort.
        sortOnHeaderClick={false}
        stickyGroupHeaders
        emptyText={empty ?? undefined}
        expandKeys={expandKeys}
        onToggleGroup={toggleGroup}
        rowAction={rowAction}
        onActivateCell={(row, columnId) => {
          const align = columnId === 'action' ? table.aligns.get(row.id) : undefined
          if (align) props.onAlign(align)
        }}
        onRowPointerDown={(row, event) => {
          const onLink = (event.target as Element).closest('[data-grid-link]')
          linkPress.current = onLink ? row.id : null
          if (onLink)
            queueMicrotask(() => {
              linkPress.current = null
            })
        }}
        rowSelection={{
          selectedRowIds,
          onActivateRow: activateRow,
          revealRowId: lastRegion,
        }}
      />
    </div>
  )
}
