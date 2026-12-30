/**
 * The Count from legend dialog: the legend's rows (`./legend.ts`), each with its symbol's picture,
 * its description, what its template found across the scope with the bands, and the condition it
 * counts as (an existing count condition of its name, else New condition named from it). The ticked
 * rows are searched together in one Visual Search run when the dialog opens and again after the
 * ticks change; Count writes them in one undo step (`./count-from-legend.ts`). Rows whose templates
 * found the same symbols are shown together, each with the other named. The Review band is left out
 * unless Count the Review band too is on: it is reviewed in the Visual Search section.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import type { PdfBox } from '../../integrations/pdf'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  countConditionsOf,
  countFromLegend,
  countFromLegendMessage,
  type LegendCondition,
  legendConditionFor,
  legendResults,
  type LegendRowResult,
  type LegendSearchFn,
} from './count-from-legend'
import type { LegendReading, LegendRow } from './legend'
import type { VisualSearchOptions, VisualSearchRun, VisualTemplate } from './model'

/** A legend view the dialog can open on. */
export interface LegendViewRef {
  documentId: string
  pageId: string
  /** The view's title ("ELECTRICAL LEGEND"), or null. */
  title: string | null
  /** The sheet's number or the page's label. */
  sheet: string | null
  boxMm: PdfBox
  /** The view's title (bubble and text), left out of the rows; absent: not known. */
  titleBoxMm?: PdfBox | null
}

export interface CountFromLegendDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  document: PdfDocument
  legend: LegendViewRef | null
  /** Reads the legend's rows (the page's linework, text and table). */
  read(legend: LegendViewRef): Promise<LegendReading>
  /** `runVisualSearch` over the scope. */
  search: LegendSearchFn
  options: VisualSearchOptions
  /** Applies the mutation as one undo step: the refusal, or null. */
  apply(mutation: HistoryMutation<PdfDocument>): string | null
  /** The markups' author (asked for when not known yet). */
  author(): string | Promise<string>
  /** After Count: the message ("Counted 410 on 23 sheets"). */
  onCounted?(message: string): void
}

export function CountFromLegendDialog(props: CountFromLegendDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      size="lg"
      title="Count from legend"
      description="Count every symbol of a legend across the set, each as the condition named by its description, in one undo step."
    >
      {props.open && props.legend && <Contents {...props} legend={props.legend} />}
    </PdfDialog>
  )
}

/** One search over the ticked rows: what was asked and what came back. */
interface Search {
  key: string
  rows: readonly string[]
  runs: (VisualSearchRun | null)[]
  progress: { done: number; total: number }
  running: boolean
  error: string | null
}

const NEW = 'new'

function Contents({
  document,
  legend,
  read,
  search: searchFn,
  options,
  apply,
  author,
  onCounted,
  onOpenChange,
}: CountFromLegendDialogProps & { legend: LegendViewRef }) {
  const [reading, setReading] = useState<LegendReading | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [choices, setChoices] = useState<Readonly<Record<string, string>>>({})
  const [includeReview, setIncludeReview] = useState(false)
  const [search, setSearch] = useState<Search | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    let live = true
    read(legend).then(
      (result) => {
        if (!live) return
        setReading(result)
        setTicked(new Set(result.rows.map((row) => row.id)))
      },
      (failure: unknown) =>
        live && setReadError(failure instanceof Error ? failure.message : String(failure)),
    )
    return () => {
      live = false
      abort.current?.abort()
    }
  }, [read, legend])

  const rows = reading?.rows ?? []
  const tickedRows = rows.filter((row) => ticked.has(row.id) && row.template)
  const key = tickedRows.map((row) => row.id).join(',')

  const runSearch = (wanted: readonly LegendRow[]) => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const ids = wanted.map((row) => row.id)
    const started: Search = {
      key: ids.join(','),
      rows: ids,
      runs: [],
      progress: { done: 0, total: 0 },
      running: true,
      error: null,
    }
    setSearch(started)
    searchFn({
      templates: wanted.map((row) => row.template as VisualTemplate),
      options,
      signal: controller.signal,
      // Progress by the first template's pages: the run searches every template on each page.
      onPage: (index) => {
        if (index === 0)
          setSearch((last) =>
            last && last.key === started.key
              ? { ...last, progress: { ...last.progress, done: last.progress.done + 1 } }
              : last,
          )
      },
    }).then(
      (runs) => {
        if (controller.signal.aborted) return
        setSearch({
          ...started,
          runs,
          progress: runs[0]?.progress ?? started.progress,
          running: false,
        })
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return
        setSearch({
          ...started,
          running: false,
          error: failure instanceof Error ? failure.message : String(failure),
        })
      },
    )
  }

  // The first search: every row with a template, as soon as the legend is read.
  const searched = useRef(false)
  useEffect(() => {
    if (!reading || searched.current) return
    searched.current = true
    const wanted = reading.rows.filter((row) => row.template)
    if (wanted.length) runSearch(wanted)
  }, [reading])

  const current = search && search.key === key && !search.running && !search.error ? search : null
  const results = useMemo(() => {
    if (!search || search.running || search.error) return null
    const runs = rows.map((row) => {
      const at = search.rows.indexOf(row.id)
      return at >= 0 ? (search.runs[at] ?? null) : null
    })
    return legendResults(rows, runs)
  }, [search, rows])

  const conditions = countConditionsOf(document)
  const conditionOf = (row: LegendRow): LegendCondition => {
    const choice = choices[row.id]
    if (choice && choice !== NEW) {
      const found = conditions.find((type) => type.id === choice)
      if (found) return { kind: 'existing', typeId: found.id, name: found.name }
    }
    const proposed = legendConditionFor(document, row.description)
    return choice === NEW && proposed.kind === 'existing'
      ? { kind: 'new', name: row.description }
      : proposed
  }

  const submit = async () => {
    if (!current || !results) return runSearch(tickedRows)
    const counts = tickedRows.map((row) => {
      const run = current.runs[current.rows.indexOf(row.id)]
      return {
        condition: conditionOf(row),
        hits: (results.byRow.get(row.id)?.hits ?? []).filter(
          (hit) => includeReview || hit.band !== 'review',
        ),
        // Each row's search is saved with its counts: it re-runs on revisions.
        ...(row.template && run
          ? {
              save: {
                name: conditionOf(row).name,
                template: row.template,
                options,
                rejected: [],
                searchedPages: run.pages.flatMap((page) =>
                  page.pageId ? [{ documentId: page.documentId, pageId: page.pageId }] : [],
                ),
              },
            }
          : {}),
      }
    })
    const { mutation, summary } = countFromLegend(document, counts, await author())
    if (!mutation) return setError(countFromLegendMessage(summary))
    const refusal = apply(mutation)
    if (refusal) return setError(refusal)
    onCounted?.(countFromLegendMessage(summary))
    onOpenChange(false)
  }

  const byId = new Map(rows.map((row) => [row.id, row]))
  const groups = results?.order ?? rows.map((row) => [row.id])
  const status = readError
    ? `The legend could not be read: ${readError}`
    : !reading
      ? 'Reading the legend…'
      : !rows.length
        ? 'No symbol with a description was found in this legend.'
        : search?.running
          ? `Searching… ${search.progress.done} page${search.progress.done === 1 ? '' : 's'} searched`
          : (search?.error ?? null)

  return (
    <>
      <PdfDialogBody className="gap-2 p-3">
        <div className="text-xs text-muted-foreground">
          {[legend.sheet, legend.title ?? 'Legend'].filter(Boolean).join(' · ')}
          {reading?.source === 'table' ? ' · read as a table' : ''}
          {reading?.skipped.length
            ? ` · ${reading.skipped.length} symbol${reading.skipped.length === 1 ? '' : 's'} without a description left out`
            : ''}
        </div>
        {status && (
          <div className="panel-empty text-sm" data-testid="count-from-legend-status">
            {status}
          </div>
        )}
        <div className="flex flex-col" data-testid="count-from-legend-rows">
          {groups.map((group) => (
            <div
              key={group.join(',')}
              className={group.length > 1 ? 'rounded-md border border-border' : undefined}
            >
              {group.map((id) => {
                const row = byId.get(id)!
                const result = results?.byRow.get(id)
                const condition = conditionOf(row)
                const shared = (result?.sharedWith ?? [])
                  .map((other) => byId.get(other)?.description)
                  .filter(Boolean)
                return (
                  <div
                    key={id}
                    className="flex min-h-9 items-center gap-2 px-1.5 py-1"
                    data-legend-row={id}
                  >
                    <Checkbox
                      aria-label={`Count ${row.description}`}
                      checked={ticked.has(id)}
                      disabled={!row.template}
                      onCheckedChange={(on) => {
                        const next = new Set(ticked)
                        if (on === true) next.add(id)
                        else next.delete(id)
                        setTicked(next)
                        setError(null)
                      }}
                    />
                    <SymbolPicture template={row.template} />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm" title={row.description}>
                        {row.description}
                        {row.tag ? (
                          <span className="text-muted-foreground"> · {row.tag}</span>
                        ) : null}
                      </span>
                      <span className="truncate text-xs text-muted-foreground tabular-nums">
                        {result ? foundText(result) : ticked.has(id) ? '…' : 'Not searched'}
                        {shared.length ? ` · also matches ${shared.join(', ')}` : ''}
                      </span>
                    </div>
                    <div className="w-56 shrink-0">
                      <FieldInputAdapter
                        kind="select"
                        aria-label={`Condition for ${row.description}`}
                        value={condition.kind === 'existing' ? condition.typeId : NEW}
                        onValueChange={(value) => setChoices({ ...choices, [id]: value })}
                      >
                        <option value={NEW}>New condition “{row.description}”</option>
                        {conditions.map((type) => (
                          <option key={type.id} value={type.id}>
                            {type.name}
                          </option>
                        ))}
                      </FieldInputAdapter>
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {rows.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              aria-label="Count the Review band too"
              checked={includeReview}
              onCheckedChange={(on) => setIncludeReview(on === true)}
            />
            Count the Review band too
            <span className="text-xs text-muted-foreground">
              (otherwise review it in the Visual Search section)
            </span>
          </label>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        leadingAction={
          search?.running ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                abort.current?.abort()
                setSearch((last) =>
                  last ? { ...last, running: false, error: 'The search was stopped.' } : last,
                )
              }}
            >
              Stop
            </Button>
          ) : undefined
        }
        onCancel={() => onOpenChange(false)}
        submitLabel={current ? `Count ${tickedRows.length}` : 'Search'}
        submitDisabled={!tickedRows.length || !!search?.running}
        onSubmit={() => void submit()}
      />
    </>
  )
}

/** "412 found on 23 sheets · 398 Exact · 9 Strong · 5 Review · 4 not counted". */
function foundText(result: LegendRowResult): string {
  const total = result.hits.length
  const parts = [
    `${total} found${total ? ` on ${result.pages} sheet${result.pages === 1 ? '' : 's'}` : ''}`,
    ...(result.bands.exact ? [`${result.bands.exact} Exact`] : []),
    ...(result.bands.strong ? [`${result.bands.strong} Strong`] : []),
    ...(result.bands.review ? [`${result.bands.review} Review`] : []),
    ...(result.notCounted ? [`${result.notCounted} not counted`] : []),
  ]
  return parts.join(' · ')
}

/** The template's strokes, fitted in a 28 px square (paper up). */
export function SymbolPicture({ template }: { template: VisualTemplate | null }) {
  const size = 28
  if (!template || template.kind === 'text' || !template.segments.length)
    return (
      <span
        className="flex size-7 shrink-0 items-center justify-center rounded-sm border border-border text-xs"
        aria-hidden
      >
        {template?.text?.chars ?? '?'}
      </span>
    )
  const r = Math.max(template.radiusMm, 0.5) * 1.1
  const s = template.segments
  const lines = []
  for (let i = 0; i + 3 < s.length; i += 4)
    lines.push(<line key={i} x1={s[i]} y1={-s[i + 1]} x2={s[i + 2]} y2={-s[i + 3]} />)
  return (
    <svg
      className="shrink-0 rounded-sm border border-border text-foreground"
      width={size}
      height={size}
      viewBox={`${-r} ${-r} ${2 * r} ${2 * r}`}
      aria-hidden
    >
      <g stroke="currentColor" strokeWidth={(2 * r) / size} fill="none" strokeLinecap="round">
        {lines}
      </g>
    </svg>
  )
}
