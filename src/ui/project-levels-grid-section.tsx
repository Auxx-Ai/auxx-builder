/**
 * Project › Levels and grids' grid section (the proposed grid is `LR-5`'s). The page changes the
 * project only through `edit`, as the levels do. What is saved comes from the project (the draft),
 * and a proposal, view counts and names that do not fit from the review, which may be a moment
 * behind the draft.
 */
import { CheckCheck } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { applyLevelReviewPatch } from '../persistence/level-review-patch'
import { patchProjectDocument } from '../persistence/project-document'
import {
  confirmProjectGrid,
  type GridEdit,
  type ProjectGrid,
  setGridLineAliases,
} from '../persistence/project-levels'
import { IconButton } from './components/icon-button'
import { Notice } from './components/notice'
import {
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from './data-table'
import { TextCell } from './data-table-cells'
import type { LevelReviewState } from './level-review-port'
import { ProjectGridDiagram } from './project-grid-diagram'
import {
  gridEmptyReason,
  gridIndexingWarning,
  gridLineViewCounts,
  viewCountOfLine,
} from './project-levels-grid-model'
import { draftEdit, elevationText, type ProjectLevelsPageProps } from './project-levels-model'

interface GridTableLine {
  name: string
  offsetMm: number
  aliases?: readonly string[]
}

/** A line per gridline, family by family; the optional columns only where there is data for them. */
function GridTable({
  families,
  counts,
  aliasCell,
}: {
  families: readonly { angleDeg: number; lines: readonly GridTableLine[] }[]
  /** How many plan views read each line; null where the review has not been read. */
  counts: ReadonlyMap<string, number> | null
  /** A saved line's other names; left out for a proposal, which has none. */
  aliasCell?: (line: GridTableLine) => ReactNode
}) {
  return (
    <DataTable
      label="Project grid"
      data-testid="project-grid"
      columns={[
        { key: 'line', heading: 'Gridline', width: 90 },
        ...(aliasCell ? [{ key: 'aliases', heading: 'Also named', width: 200 }] : []),
        ...(counts ? [{ key: 'views', heading: 'Views', width: 60 }] : []),
        { key: 'family', heading: 'Direction', width: 80 },
      ]}
      last={{ heading: <span className="sr-only">Offset</span>, minWidth: 92 }}
      storageKey="auxx:project:grid-table:column-widths"
      scrollClassName="max-h-[min(40vh,20rem)]"
    >
      <tbody>
        {families.flatMap((family) =>
          family.lines.map((line) => (
            <DataTableRow key={line.name} data-project-gridline={line.name}>
              <DataTableRowLabel>
                <span className="px-2 text-xs">{line.name}</span>
              </DataTableRowLabel>
              {aliasCell && <DataTableCell>{aliasCell(line)}</DataTableCell>}
              {counts && (
                <DataTableCell>
                  <span
                    className="px-2 text-xs text-muted-foreground tabular-nums"
                    data-project-gridline-views
                  >
                    {viewCountOfLine(counts, line.name)}
                  </span>
                </DataTableCell>
              )}
              <DataTableCell>
                <span className="px-2 text-xs text-muted-foreground tabular-nums">
                  {Math.round(family.angleDeg)}°
                </span>
              </DataTableCell>
              <DataTableLastCell>
                <span className="px-2 text-xs text-muted-foreground tabular-nums">
                  {elevationText(line.offsetMm)}
                </span>
              </DataTableLastCell>
            </DataTableRow>
          )),
        )}
      </tbody>
    </DataTable>
  )
}

/** The names the plan views read that the grid has no line for (`unlisted`), if any. */
function UnlistedNames({ names, saved }: { names: readonly string[]; saved: boolean }) {
  if (!names.length) return null
  return (
    <p className="text-xs text-muted-foreground" data-testid="project-grid-unlisted">
      Named on plan views but not on this grid: {names.join(', ')}.
      {saved && ' If one is another name for a line, add it under Also named.'}
    </p>
  )
}

/**
 * The project grid: the saved one with its other names ("3A" where the grid says 3.5, so views
 * naming it so fit on the line) and its status, or the one the plan views agree on, which Confirm
 * grid saves with no saved fit needed (LR6). Both show a diagram, and view counts and names that do
 * not fit where the review has them.
 */
export function ProjectGridSection({
  project,
  edit,
  onInvalid,
  reviewState,
}: ProjectLevelsPageProps & { reviewState: LevelReviewState }) {
  const grid = project.grid
  const review = reviewState.state === 'ready' ? reviewState.review : null
  const reviewGrid = review?.grid ?? null
  const counts = useMemo(() => (reviewGrid ? gridLineViewCounts(reviewGrid) : null), [reviewGrid])
  const proposed = !grid && reviewGrid?.source === 'derived' ? reviewGrid : null
  const [refusal, setRefusal] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  /** Drafts an edit of the grid read from the project as it is then; a refusal is shown. */
  const change = (label: string, run: (grid: ProjectGrid) => GridEdit) =>
    setRefusal(
      draftEdit(project, edit, label, (current) => {
        if (!current.grid) return 'The project has no grid.'
        const next = run(current.grid)
        if ('refusal' in next) return next.refusal
        return patchProjectDocument(current, { grid: next })
      }),
    )
  const refusalLine = refusal && (
    <p className="text-xs text-destructive" role="alert">
      {refusal}
    </p>
  )
  const indexingWarning = proposed ? gridIndexingWarning(review?.status.indexing ?? 0) : null
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 pt-2">
        <h3 className="text-xs font-medium">Project grid</h3>
        {proposed && (
          <span className="text-xs text-muted-foreground" data-testid="project-grid-source">
            Proposed from {proposed.viewCount} plan view{proposed.viewCount === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {grid ? (
        <>
          <ProjectGridDiagram families={grid.families} />
          <GridTable
            families={grid.families}
            counts={counts}
            aliasCell={(line) => (
              <TextCell
                label={`Gridline ${line.name} aliases`}
                value={(line.aliases ?? []).join(', ')}
                placeholder="Other names, separated by commas"
                onCommit={(text) => {
                  const key = `gridline:${line.name}:aliases`
                  const aliases = text.split(',')
                  const next = setGridLineAliases(grid, line.name, aliases)
                  const reason = 'refusal' in next ? next.refusal : null
                  onInvalid?.(key, reason)
                  if (reason) return reason
                  change('Set gridline aliases', (current) =>
                    setGridLineAliases(current, line.name, aliases),
                  )
                  return null
                }}
              />
            )}
          />
          <UnlistedNames names={reviewGrid?.unlisted ?? []} saved />
          <div className="flex items-center gap-2">
            <IconButton
              size="xs"
              variant="outline"
              wrap
              tooltip="Marks the saved grid as confirmed"
              {...(grid.status === 'confirmed'
                ? { disabledReason: 'The grid is already confirmed.' }
                : {})}
              data-testid="project-confirm-grid"
              onClick={() =>
                change('Confirm project grid', (current) => confirmProjectGrid(current))
              }
            >
              <CheckCheck size={14} /> Confirm grid
            </IconButton>
            <span className="text-xs text-muted-foreground" data-testid="project-grid-status">
              {grid.status === 'confirmed'
                ? 'Confirmed'
                : 'Proposed: saved with a fit, awaiting your confirmation'}
            </span>
          </div>
          {refusalLine}
        </>
      ) : proposed && review ? (
        <>
          <ProjectGridDiagram families={proposed.families} />
          <GridTable families={proposed.families} counts={counts} />
          <UnlistedNames names={proposed.unlisted} saved={false} />
          {indexingWarning && (
            <div data-testid="project-grid-indexing">
              <Notice layout="box">{indexingWarning}</Notice>
            </div>
          )}
          <div className="flex items-center gap-2">
            <IconButton
              size="xs"
              variant="outline"
              wrap
              tooltip="Saves this grid as the project's, confirmed; saved fits are then measured in it"
              data-testid="project-confirm-grid"
              disabled={working}
              onClick={() => {
                setWorking(true)
                void review.actions
                  .run({ kind: 'confirm-grid' })
                  .then(
                    (result) => {
                      if ('refusal' in result) return result.refusal
                      edit('Confirm project grid', (current) =>
                        applyLevelReviewPatch(current, result),
                      )
                      return null
                    },
                    () => 'That could not be worked out. Try again.',
                  )
                  .then((reason) => {
                    setRefusal(reason)
                    setWorking(false)
                  })
              }}
            >
              <CheckCheck size={14} /> Confirm grid
            </IconButton>
          </div>
          {refusalLine}
        </>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="project-grid-empty">
          {gridEmptyReason(reviewState)}
        </p>
      )}
    </>
  )
}
