/**
 * The overview's Documents table (project overview design; in place of the Estimate, Model,
 * Boards and Recent activity cards): the project's estimates, designs, boards and PDFs kept whole in
 * one `DataTable`, the most recently changed first. Each row: its name (a click opens it in its app),
 * its kind, what it holds (an estimate's live total and pending source changes, a design's model
 * status) and when it last changed. New offers a new estimate or design (their app's New dialog,
 * the document made joining this project) and a new board, made at once, its row a rename field
 * (`new-board.ts`). Estimate revisions are not rows: the Timeline lists them.
 */
import { PDF_ONLY } from '../../config/app-edition'
import { Calculator, Box, ChevronDown, LayoutDashboard, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { EstimateOverview } from '../../shell/estimate-link'
import { Button } from '../components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../data-table'
import type { ProjectEstimateRow, ProjectOverview, ProjectRow } from '../project-workspace'
import type { NewInProjectKind } from './new-in-project'
import { Card, Empty, formatDate, formatMoney, KIND_ICONS, ShowAll } from './parts'

/** How many documents the table shows before Show all. */
const DOCUMENT_ROWS = 6

const KIND_LABELS = { estimate: 'Estimate', design: 'Design', board: 'Board', pdf: 'PDF' } as const

const COLUMNS = [
  { key: 'name', heading: 'Name', width: 220 },
  { key: 'kind', heading: 'Kind', width: 90 },
  { key: 'detail', heading: 'Detail', width: 220 },
] as const

/** Newest first; never changed last, by name. */
const byChange = (a: ProjectRow, b: ProjectRow) =>
  (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '') || a.name.localeCompare(b.name)

/** The table's rows. A PDF split into sheets is hidden from `drawings`, so one listed stays whole. */
export const documentRows = (overview: ProjectOverview): ProjectRow[] =>
  [
    ...overview.estimates,
    ...overview.models,
    ...overview.boards,
    ...overview.drawings.flatMap((group) => group.rows),
  ].sort(byChange)

export function DocumentsCard({
  overview,
  live,
  onOpen,
  onNew,
  newBoard,
  className,
}: {
  overview: ProjectOverview
  /** The estimates' live totals and source changes, through the Estimator's link (when lent). */
  live: ReadonlyMap<string, EstimateOverview | null>
  onOpen: (row: ProjectRow) => void
  /** New estimate and New design: the app's New dialog, into this project; absent: not offered. */
  onNew?: (kind: NewInProjectKind) => void
  newBoard: {
    create: () => void
    row: (id: string, label: string) => { titleContent: ReactNode; actions: ReactNode } | null
  }
  className?: string
}) {
  const [all, setAll] = useState(false)
  const estimates = new Map<string, ProjectEstimateRow>(
    overview.estimates.map((row) => [row.id, row]),
  )
  const rows = documentRows(overview)
  const shown = all ? rows : rows.slice(0, DOCUMENT_ROWS)
  const detail = (row: ProjectRow): ReactNode => {
    const estimate = estimates.get(row.id)
    if (!estimate) return ''
    const now = live.get(row.id)
    const amount = now ?? (estimate.total !== undefined ? estimate : null)
    return (
      <>
        <span className="tabular-nums">
          {amount ? formatMoney(amount.total ?? 0, amount.currency) : '—'}
        </span>
        {now && now.pendingChanges > 0 && (
          <span className="rounded bg-amber-500/15 px-1 text-amber-700 dark:text-amber-400">
            {now.pendingChanges} source change{now.pendingChanges === 1 ? '' : 's'}
          </span>
        )}
      </>
    )
  }
  const newMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" data-testid="project-home-new">
          <Plus />
          New
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onNew && !PDF_ONLY && (
          <>
            <DropdownMenuItem
              data-testid="project-home-new-estimate"
              onSelect={() => onNew('estimate')}
            >
              <Calculator />
              Estimate…
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="project-home-new-design"
              onSelect={() => onNew('design')}
            >
              <Box />
              Design…
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem data-testid="project-home-new-board" onSelect={newBoard.create}>
          <LayoutDashboard />
          Board
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <Card title="Documents" action={newMenu} className={className}>
      {!rows.length ? (
        <Empty>
          No {PDF_ONLY ? 'board or PDF' : 'estimate, design, board or PDF'} in this project yet.
        </Empty>
      ) : (
        <DataTable
          label="Documents"
          data-testid="project-overview-documents"
          columns={COLUMNS}
          last={{ heading: 'Changed', minWidth: 90 }}
          storageKey="auxx:project:overview-documents:column-widths"
          allowScrollChaining
        >
          <tbody>
            {shown.map((row) => {
              const Icon = KIND_ICONS[row.kind]
              const renaming =
                row.kind === 'board' ? newBoard.row(row.id, `Name of ${row.name}`) : null
              return (
                <DataTableRow key={row.id} data-project-row={row.id}>
                  <DataTableRowLabel>
                    {renaming ? (
                      <span className={DATA_TABLE_LABEL_CLASS}>
                        <span className="min-w-0 flex-1">{renaming.titleContent}</span>
                        {renaming.actions}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`${DATA_TABLE_CELL_CLASS} [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground`}
                        onClick={() => onOpen(row)}
                      >
                        <Icon />
                        <span className="min-w-0 truncate">{row.name}</span>
                      </button>
                    )}
                  </DataTableRowLabel>
                  <DataTableCell>
                    <span className={`${DATA_TABLE_TEXT_CLASS} text-muted-foreground`}>
                      {KIND_LABELS[row.kind as keyof typeof KIND_LABELS]}
                    </span>
                  </DataTableCell>
                  <DataTableCell>
                    <span className={`${DATA_TABLE_TEXT_CLASS} truncate`}>{detail(row)}</span>
                  </DataTableCell>
                  <DataTableLastCell>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(row.modifiedAt)}
                    </span>
                  </DataTableLastCell>
                </DataTableRow>
              )
            })}
          </tbody>
        </DataTable>
      )}
      <ShowAll count={rows.length} limit={DOCUMENT_ROWS} all={all} onToggle={() => setAll(!all)} />
    </Card>
  )
}
