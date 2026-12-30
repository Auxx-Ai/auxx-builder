/**
 * The header strip over a grid (`TE-1` of one-table-engine.md): the house `TileToolbar` with the
 * title, the host's controls, an optional search field, an optional Columns picker, optional
 * Export CSV and the host's trailing buttons. It offers what the removed schedule table view's
 * header bar offered, so the PDF and builder tables kept their bar when they moved onto
 * `DataGrid` (`TE-7` removed that view); the Estimator's Line rows tile uses it too.
 *
 * The strip, left to right: title, `controls`, the search (or a spacer taking the room left),
 * `actions`, Columns, Export CSV, `trailing`. A host may wrap all but `trailing` (`wrapRow`), the Drawing index in the toolbar's
 * chevrons (`ToolbarScroll`): the search fills what the buttons leave down to a least width
 * (`.grid-toolbar-search`), and the row scrolls sideways when even that does not fit.
 *
 * The Columns picker takes its entries from the host (`choices` with a toggle), or from a personal
 * layout (`layoutColumnChoices` and `toggleLayoutColumn` in `layout.ts` build both from the
 * grid's columns, as the header menu's Hide column and Show hidden columns change it).
 *
 * The grid engine itself imports no app component; this strip is the one grid file that draws
 * with the house components (`src/ui/components/`), which import no design, PDF or estimate code.
 */
import { ChevronDown, Columns3, Download } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../components/button'
import { SearchMenu, type SearchMenuAction } from '../components/search-menu'
import { TileToolbar, TileToolbarTitle } from '../components/tile-toolbar'
import type { GridColumnChoice } from './layout'
import { TileToolbarSearch } from '../components/tile-toolbar-search'

/** The search field: it filters the host's rows (TE6); ⌘F find stays the grid's. */
export interface GridToolbarSearch {
  value: string
  onChange(value: string): void
  placeholder?: string
}

/** The Columns picker: every column the host offers, whether it shows, and a toggle. */
export interface GridToolbarColumns {
  choices: readonly GridColumnChoice[]
  onToggle(id: string, visible: boolean): void
  /** A heading over the list ("Columns for Deck"). */
  heading?: string
  /** Commands after the list (Custom columns…): always shown, whatever the search. */
  actions?: readonly SearchMenuAction[]
  /** An icon button (a strip with little room) instead of "Columns" with a chevron. */
  compact?: boolean
  /** The trigger's test id. */
  testId?: string
}

export interface GridToolbarProps {
  /** The title: the strip's first segment. Absent: none (a second strip over the same grid). */
  title?: ReactNode
  /** The title's test id. */
  titleTestId?: string
  /** The strip's accessible name. */
  label?: string
  /** The host's controls after the title (grouping, filters, a status line). */
  controls?: ReactNode
  search?: GridToolbarSearch
  /** The host's buttons before Columns (Group by). */
  actions?: ReactNode
  columns?: GridToolbarColumns
  /** Absent: no Export CSV button. */
  onExportCsv?(): void
  /** The host's buttons at the end (Add row, Maximize). */
  trailing?: ReactNode
  /** Wraps all but `trailing`, which the strip holds in one row (see the file comment). */
  wrapRow?(row: ReactNode): ReactNode
  className?: string
}

export function GridToolbar(props: GridToolbarProps) {
  const { search, columns } = props
  const row = (
    <>
      {props.title !== undefined && (
        <TileToolbarTitle data-testid={props.titleTestId}>{props.title}</TileToolbarTitle>
      )}
      {props.controls}
      {search ? (
        <TileToolbarSearch
          value={search.value}
          onChange={search.onChange}
          placeholder={search.placeholder}
        />
      ) : (
        <span aria-hidden className="grid-toolbar-spacer min-w-0 flex-1" />
      )}
      {props.actions}
      {columns && (
        // A search over the columns (a grid offers many), the list open while several are toggled.
        <SearchMenu
          label="Columns"
          // The compact trigger is an icon alone; the full one says Columns.
          tooltip={columns.compact ? 'Columns' : undefined}
          noun="columns"
          heading={columns.heading}
          several
          actions={columns.actions}
          options={columns.choices.map((choice) => ({
            id: choice.id,
            name: choice.header,
            checked: choice.visible,
          }))}
          onPick={(id) =>
            columns.onToggle(id, !columns.choices.find((choice) => choice.id === id)?.visible)
          }
          trigger={
            columns.compact ? (
              <Button variant="ghost" size="xs" aria-label="Columns" data-testid={columns.testId}>
                <Columns3 size={14} />
              </Button>
            ) : (
              <Button aria-label="Columns" data-testid={columns.testId}>
                <Columns3 />
                Columns
                <ChevronDown />
              </Button>
            )
          }
        />
      )}
      {props.onExportCsv && (
        <Button onClick={props.onExportCsv}>
          <Download />
          Export CSV
        </Button>
      )}
    </>
  )
  return (
    <TileToolbar aria-label={props.label} className={props.className}>
      {props.wrapRow ? props.wrapRow(row) : row}
      {props.trailing}
    </TileToolbar>
  )
}
