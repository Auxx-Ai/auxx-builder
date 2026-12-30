/**
 * The Cost tile (`ES-3`): the estimates of the PDF's Sets, read through the shell's link to the
 * Estimator (`useEstimateCosts`, which also auto-binds the PDF's priced conditions), as a narrow
 * list of the lines whose sources are on the current page (or every page), with their category
 * values, quantity, total and sync state (in sync, changed, source gone: E5), and the estimate's
 * total. A click on a line selects its objects on the page. A line that does not count in the bid
 * total (an Exercise or Excluded value's, an option's) is muted.
 *
 * ⚑ `TK-5`: built on the house `DataTable`, `Checkbox` and `Select` (was a raw `<table>`, a native
 * checkbox and a native select).
 */
import { useMemo, useState } from 'react'
import { Checkbox } from '../../ui/components/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { cn } from '../../ui/lib/utils'
import type { PdfDocument } from '../model/document'
import { costLineMarkups, costLinesOnPage, SYNC_STATE_LABELS } from './cost-lines'
import { useEstimateCosts } from './use-estimate-costs'

const COLUMNS = [
  { key: 'line', heading: 'Line', width: 200 },
  { key: 'category', heading: 'Category', width: 120 },
  { key: 'quantity', heading: 'Quantity', width: 96 },
  { key: 'total', heading: 'Total', width: 96 },
] as const

const locale = () => (typeof navigator === 'undefined' ? 'en-US' : navigator.language)

export function CostPanel({
  document,
  pageId,
  onShowObjects,
}: {
  document: PdfDocument
  pageId: string | null
  onShowObjects(ids: string[]): void
}) {
  const { lent, load, views } = useEstimateCosts(document)
  const [estimateId, setEstimateId] = useState<string | null>(null)
  const [allPages, setAllPages] = useState(false)

  const view = views.find((entry) => entry.estimateId === estimateId) ?? views[0] ?? null
  const lines = useMemo(
    () => (view ? costLinesOnPage(view, document, pageId, allPages) : []),
    [view, document, pageId, allPages],
  )
  const money = useMemo(
    () => new Intl.NumberFormat(locale(), { style: 'currency', currency: view?.currency || 'USD' }),
    [view?.currency],
  )
  const number = useMemo(() => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }), [])

  const message = !lent
    ? 'Estimates are not available here.'
    : load.state === 'loading'
      ? 'Reading estimates…'
      : load.state === 'failed'
        ? load.message
        : !views.length
          ? 'No estimate of a project that holds this PDF reads it. Add the PDF to a project: the work items of its takeoff sheet arrive in the project’s estimates as lines.'
          : null

  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-pdf-cost-tile="">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2">
        {views.length > 1 ? (
          <Select value={view?.estimateId ?? ''} onValueChange={setEstimateId}>
            <SelectTrigger size="sm" aria-label="Estimate" className="h-6 w-auto max-w-56 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {views.map((entry) => (
                <SelectItem key={entry.estimateId} value={entry.estimateId}>
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="truncate font-medium" data-cost-estimate>
            {view?.name ?? 'Cost'}
          </span>
        )}
        <label className="flex items-center gap-1.5 text-muted-foreground">
          <Checkbox
            checked={allPages}
            aria-label="All pages"
            onCheckedChange={(checked) => setAllPages(checked === true)}
          />
          All pages
        </label>
        <span className="flex-1" />
        {view && (
          <span className="tabular-nums" data-cost-total aria-label="Estimate total">
            Total {money.format(view.total)}
          </span>
        )}
      </div>
      {message ? (
        <p className="px-3 py-2 text-muted-foreground" data-cost-message>
          {message}
        </p>
      ) : !lines.length ? (
        <p className="px-3 py-2 text-muted-foreground" data-cost-message>
          {allPages ? 'No line reads this PDF.' : 'No line reads this page.'}
        </p>
      ) : (
        <DataTable
          // The tile's height: the table's scroll area fills it, the heading row stays on top.
          className="min-h-0 flex-1 [&>div]:h-full"
          label="Estimate lines on this page"
          columns={COLUMNS}
          last={{ heading: 'Source', minWidth: 88 }}
          storageKey="auxx:pdf:cost-tile:column-widths"
        >
          <tbody>
            {lines.map((line) => (
              <DataTableRow
                key={line.lineId}
                className={cn('cursor-pointer', !line.counted && 'text-muted-foreground')}
                data-cost-line={line.lineId}
                data-sync-state={line.state ?? ''}
                data-counted={line.counted || undefined}
                title={line.counted ? undefined : 'Not in the bid total (its role or variant)'}
                onClick={() => {
                  const ids = costLineMarkups(line, document, pageId, allPages)
                  if (ids.length) onShowObjects(ids)
                }}
              >
                <DataTableRowLabel>
                  {/* A click (or Enter) selects the line's objects: the row hears it. */}
                  <button
                    type="button"
                    className={cn(DATA_TABLE_CELL_CLASS, 'truncate')}
                    aria-label={`Select the objects of ${line.description}`}
                  >
                    <span className="truncate">{line.description}</span>
                  </button>
                </DataTableRowLabel>
                <DataTableCell>
                  <div className={cn(DATA_TABLE_TEXT_CLASS, 'truncate')} data-cost-category>
                    {line.category || '—'}
                  </div>
                </DataTableCell>
                <DataTableCell>
                  <div
                    className={cn(
                      DATA_TABLE_TEXT_CLASS,
                      'justify-end tabular-nums whitespace-nowrap',
                    )}
                  >
                    {number.format(line.quantity)} {line.unit}
                  </div>
                </DataTableCell>
                <DataTableCell>
                  <div className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end tabular-nums')}>
                    {money.format(line.total)}
                  </div>
                </DataTableCell>
                <DataTableLastCell>
                  <div
                    className={cn(
                      DATA_TABLE_TEXT_CLASS,
                      'justify-end whitespace-nowrap',
                      line.state === 'changed'
                        ? 'text-amber-600'
                        : line.state === 'gone'
                          ? 'text-destructive'
                          : 'text-muted-foreground',
                    )}
                  >
                    {line.state ? SYNC_STATE_LABELS[line.state] : ''}
                  </div>
                </DataTableLastCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      )}
    </div>
  )
}
