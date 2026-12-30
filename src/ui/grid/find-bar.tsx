/**
 * The grid's find bar (⌘F): find in the view, optionally in one column, with match case; Enter and
 * Shift+Enter go to the next and previous match. Replace shows a preview of the lines it changes
 * (and the cells it skips, with why) before "Replace all" commits them as one undo step.
 */
import { X } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '../lib/utils'
import type { EditPlan, GridData } from './clipboard'
import { reasonLabel } from './fields'
import { type FindMatch, FIND_LIMIT, findMatches, nextMatch, planReplace } from './find'

/** Adjustable: preview lines listed before "and N more". */
const PREVIEW_LINES = 50

export interface FindBarProps {
  data: GridData
  /** The active cell, where Next starts from. */
  active(): { rowIndex: number; colIndex: number } | null
  onGoTo(match: FindMatch): void
  onReplace(plan: EditPlan): void
  readOnly: boolean
  onClose(): void
}

export function FindBar(props: FindBarProps) {
  const { data } = props
  const [query, setQuery] = useState('')
  const [columnId, setColumnId] = useState<string>('')
  const [matchCase, setMatchCase] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [current, setCurrent] = useState(-1)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const deferred = useDeferredValue(query)
  const options = useMemo(() => ({ columnId: columnId || null, matchCase }), [columnId, matchCase])
  const matches = useMemo(() => findMatches(data, deferred, options), [data, deferred, options])
  const preview = useMemo(
    () =>
      replacing && deferred ? planReplace(matches, deferred, replacement, data, options) : null,
    [replacing, deferred, matches, replacement, data, options],
  )

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  useEffect(() => setCurrent(-1), [matches])

  const go = (backwards: boolean) => {
    const from = current >= 0 ? matches[current] : props.active()
    const i = nextMatch(matches, from, backwards)
    setCurrent(i)
    if (i >= 0) props.onGoTo(matches[i])
  }

  const count =
    deferred === ''
      ? ''
      : matches.length === 0
        ? 'No matches'
        : `${current >= 0 ? `${current + 1} of ` : ''}${matches.length.toLocaleString()}${matches.length >= FIND_LIMIT ? '+' : ''}`
  const changing = preview?.changes.filter((c) => !c.skipped) ?? []
  const skipped = preview?.changes.filter((c) => c.skipped) ?? []

  return (
    <div
      role="search"
      aria-label="Find in grid"
      data-grid-find=""
      className="flex flex-col gap-1 border-b border-border bg-muted/40 px-2 py-1.5 text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          props.onClose()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-56">
          <input
            ref={inputRef}
            aria-label="Find"
            placeholder="Find"
            data-grid-find-input=""
            className="h-7 w-full rounded border border-border bg-background pr-7 pl-2 outline-none focus:border-primary"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                go(e.shiftKey)
              }
            }}
          />
          {/* The look of `SearchClearButton`, which the grid engine may not import. */}
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              tabIndex={-1}
              data-search-clear=""
              className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
            >
              <X aria-hidden className="size-3" />
            </button>
          )}
        </div>
        <select
          aria-label="Look in"
          className="h-7 rounded border border-border bg-background px-1"
          value={columnId}
          onChange={(e) => setColumnId(e.target.value)}
        >
          <option value="">All columns</option>
          {data.columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.header}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={matchCase}
            onChange={(e) => setMatchCase(e.target.checked)}
          />
          Match case
        </label>
        <span aria-live="polite" data-grid-find-count="" className="min-w-20 text-muted-foreground">
          {count}
        </span>
        <button
          type="button"
          className={BUTTON}
          onClick={() => go(true)}
          aria-label="Previous match"
        >
          ↑
        </button>
        <button type="button" className={BUTTON} onClick={() => go(false)} aria-label="Next match">
          ↓
        </button>
        {!props.readOnly && (
          <button
            type="button"
            className={cn(BUTTON, replacing && 'bg-accent')}
            aria-pressed={replacing}
            onClick={() => setReplacing((r) => !r)}
          >
            Replace…
          </button>
        )}
        <button type="button" className={BUTTON} onClick={props.onClose} aria-label="Close find">
          ×
        </button>
      </div>
      {replacing && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              aria-label="Replace with"
              placeholder="Replace with"
              data-grid-replace-input=""
              className="h-7 w-56 rounded border border-border bg-background px-2 outline-none focus:border-primary"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
            />
            <button
              type="button"
              data-grid-replace-all=""
              className={BUTTON}
              disabled={changing.length === 0}
              onClick={() => preview && props.onReplace(preview)}
            >
              Replace all ({changing.length.toLocaleString()})
            </button>
            {skipped.length > 0 && (
              <span className="text-muted-foreground">
                {skipped.length.toLocaleString()} skipped (
                {reasonLabel(skipped[0].skipped as NonNullable<(typeof skipped)[0]['skipped']>)})
              </span>
            )}
          </div>
          {preview && preview.changes.length > 0 && (
            <ul
              aria-label="Replace preview"
              data-grid-replace-preview=""
              className="max-h-40 overflow-auto rounded border border-border bg-background text-xs"
            >
              {preview.changes.slice(0, PREVIEW_LINES).map((c) => (
                <li
                  key={`${c.rowId}:${c.columnId}`}
                  className={cn(
                    'flex gap-2 border-b border-border/50 px-2 py-0.5 tabular-nums',
                    c.skipped && 'text-muted-foreground',
                  )}
                >
                  <span className="w-28 truncate">
                    {data.columns.find((col) => col.id === c.columnId)?.header}, row{' '}
                    {c.rowIndex + 1}
                  </span>
                  <span className="truncate line-through">{c.before}</span>
                  <span aria-hidden>→</span>
                  <span className="truncate">
                    {c.skipped ? `skipped: ${reasonLabel(c.skipped)}` : c.after}
                  </span>
                </li>
              ))}
              {preview.changes.length > PREVIEW_LINES && (
                <li className="px-2 py-0.5 text-muted-foreground">
                  and {(preview.changes.length - PREVIEW_LINES).toLocaleString()} more
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const BUTTON =
  'h-7 min-w-7 rounded border border-border bg-background px-2 hover:bg-accent disabled:opacity-50'
