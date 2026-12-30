/**
 * The register's rows at the top of the Projects dialog's pane (`setsDialogRegister`): Drawings
 * with their disciplines, Specifications and Issues, so a project of sheets does not look empty.
 * Sheets are not members, so these rows have no checkbox, drag or Remove: they read the register
 * and open the Sheets tab on the sheets they count.
 */
import { ExternalLink, FileText, History, LayoutGrid, Plus } from 'lucide-react'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { DRAWING_PHASE_LABELS, type DrawingPhase } from '../guides/phase'
import type { ProjectSheetsFilter } from '../shell/project-sheets-route'
import { CollapsibleChevron } from './components/collapsible'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from './data-table'
import { cn } from './lib/utils'
import { RowMenu, RowMenuItem } from './row-menu'
import type { SetsDialogRegister } from './sets-dialog-model'

const phaseLabel = (phase: DrawingPhase | null) => (phase ? DRAWING_PHASE_LABELS[phase] : '')
const joined = (...parts: readonly string[]) => parts.filter(Boolean).join(' · ')
const countOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** A nested row's name starts under its parent's: past the parent's icon and the gap after it. */
const NESTED_INDENT_PX = 22

/** A cell's text and how many of the three middle columns it takes (default one). */
interface RegisterCell {
  text: string
  span?: number
}

/**
 * The rows of a project's register, as one body of the pane's table. `onOpenSheets`: opens the
 * Sheets tab on a filter, absent where sheets cannot be opened here; `onAddDrawings`: takes PDFs
 * in as sheets, absent where intake is not lent.
 */
export function SetsDialogRegisterRows({
  register,
  onOpenSheets,
  onAddDrawings,
}: {
  register: SetsDialogRegister
  onOpenSheets?: (filter: ProjectSheetsFilter) => void
  onAddDrawings?: () => void
}) {
  const [drawingsOpen, setDrawingsOpen] = useState(true)
  const [issuesOpen, setIssuesOpen] = useState(false)
  const { disciplines, drawingCount, specCount, issues } = register
  const named = disciplines.filter((group) => group.discipline).length
  const latest = issues.at(-1)
  const opener = (filter: ProjectSheetsFilter) => onOpenSheets && (() => onOpenSheets(filter))
  return (
    <tbody data-testid="sets-dialog-register">
      {drawingCount > 0 && (
        <RegisterRow
          id="drawings"
          icon={<LayoutGrid aria-hidden />}
          name="Drawings"
          count={drawingCount}
          cells={[
            { text: 'Sheets' },
            { text: named ? countOf(named, 'discipline', 'disciplines') : '' },
            { text: phaseLabel(register.phase) },
          ]}
          open={drawingsOpen}
          onToggleOpen={() => setDrawingsOpen(!drawingsOpen)}
          onOpen={opener({ kinds: ['drawing'] })}
          onAddDrawings={onAddDrawings}
        />
      )}
      {drawingCount > 0 &&
        drawingsOpen &&
        disciplines.map((group) => (
          <RegisterRow
            key={group.discipline ?? 'none'}
            id={`discipline-${group.discipline ?? 'none'}`}
            name={group.label}
            count={group.count}
            nested
            onOpen={opener(group.filter)}
            onAddDrawings={onAddDrawings}
          />
        ))}
      {specCount > 0 && (
        <RegisterRow
          id="specs"
          icon={<FileText aria-hidden />}
          name="Specifications"
          count={specCount}
          cells={[{ text: 'Spec sections', span: 3 }]}
          onOpen={opener({ kinds: ['spec'] })}
          onAddDrawings={onAddDrawings}
        />
      )}
      {latest && (
        <RegisterRow
          id="issues"
          icon={<History aria-hidden />}
          name="Issues"
          count={issues.length}
          cells={[{ text: `Latest: ${joined(latest.name, latest.date)}`, span: 3 }]}
          open={issuesOpen}
          onToggleOpen={() => setIssuesOpen(!issuesOpen)}
        />
      )}
      {issuesOpen &&
        issues.map((issue) => (
          <RegisterRow
            key={issue.id}
            id={`issue-${issue.id}`}
            name={issue.name}
            count={issue.count}
            nested
            cells={[
              { text: 'Issue' },
              { text: joined(issue.date, phaseLabel(issue.phase)), span: 2 },
            ]}
            // No sheet is current from this issue: its filter would show nothing.
            onOpen={issue.count ? opener(issue.filter) : undefined}
          />
        ))}
    </tbody>
  )
}

/** One read-only row; `open`/`onToggleOpen` make it a group that a click folds. */
function RegisterRow({
  id,
  icon,
  name,
  count,
  cells = [{ text: '', span: 3 }],
  nested = false,
  open,
  onToggleOpen,
  onOpen,
  onAddDrawings,
}: {
  id: string
  icon?: ReactNode
  name: string
  count: number
  cells?: readonly RegisterCell[]
  nested?: boolean
  open?: boolean
  onToggleOpen?: () => void
  onOpen?: (() => void) | undefined
  onAddDrawings?: (() => void) | undefined
}) {
  // A menu's clicks bubble here through its portal; the row's own controls do their own thing.
  const onRow = (event: MouseEvent, run: (() => void) | undefined) => {
    if ((event.target as Element).closest('button, [role="menu"]')) return
    run?.()
  }
  return (
    <DataTableRow
      className={cn('group/tree-row cursor-default', !onToggleOpen && onOpen && 'cursor-pointer')}
      data-testid={`sets-dialog-register-${id}`}
      aria-expanded={onToggleOpen ? open : undefined}
      onClick={(event) => onRow(event, onToggleOpen)}
      onDoubleClick={(event) => onRow(event, onToggleOpen ? undefined : onOpen)}
    >
      <DataTableRowLabel>
        <div className={DATA_TABLE_LABEL_CLASS}>
          {icon && (
            <span className="flex shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
          )}
          <span
            className={cn(DATA_TABLE_TEXT_CLASS, 'w-auto min-w-0 shrink pe-0')}
            style={nested ? { marginInlineStart: NESTED_INDENT_PX } : undefined}
          >
            <span className="truncate" title={name}>
              {name}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{count}</span>
          </span>
          {onToggleOpen && (
            <button
              type="button"
              aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`}
              aria-expanded={open}
              className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
              onClick={onToggleOpen}
            >
              <CollapsibleChevron open={!!open} className="size-3.5" />
            </button>
          )}
        </div>
      </DataTableRowLabel>
      {cells.map((cell, index) => (
        <DataTableCell key={index} colSpan={cell.span}>
          <span className={cn(DATA_TABLE_TEXT_CLASS, 'truncate text-muted-foreground')}>
            {cell.text}
          </span>
        </DataTableCell>
      ))}
      <DataTableLastCell>
        {(onOpen || onAddDrawings) && (
          <RowMenu label={`${name} actions`}>
            {onOpen && (
              <RowMenuItem data-testid="sets-dialog-register-open" onSelect={onOpen}>
                <ExternalLink />
                Open sheets
              </RowMenuItem>
            )}
            {onAddDrawings && (
              <RowMenuItem data-testid="sets-dialog-register-add" onSelect={onAddDrawings}>
                <Plus />
                Add drawings…
              </RowMenuItem>
            )}
          </RowMenu>
        )}
      </DataTableLastCell>
    </DataTableRow>
  )
}
