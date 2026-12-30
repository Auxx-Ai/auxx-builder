/**
 * Take off from schedules…: a row per kind the drawings hold, in the Scope chosen, with its marks,
 * tags, recipe and problems; a row opens to its marks. Rows with no action come last with their
 * Used for words. Every kind found starts ticked. Nothing changes until Apply, one undo step.
 *
 * The tag counts show at once; placed and unplaced fill in as the sheets are read
 * (`ScheduleTakeoffRun.read`), and Apply waits for the last sheet so it runs what the dialog says.
 *
 * Review on sheet closes the dialog and hands the run and the ticked marks to the review
 * (`./schedule-takeoff-review-strip.tsx`); Back to list opens the dialog again on `initial`.
 */
import { ChevronRight, MapPin, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  chosenMarkKeys,
  problemSummary,
  rowProblems,
  rowTick,
  type ScheduleTakeoffRow,
  statusSummary,
  type TakeoffMarkRow,
  type TakeoffPlace,
  type TakeoffProblem,
  takeoffSummaryText,
  withRowTicked,
} from './schedule-takeoff'
import type { ScheduleTakeoffHost, ScheduleTakeoffRun } from './schedule-takeoff-host'
import type { TakeoffReviewBack } from './schedule-takeoff-review-strip'
import {
  TAKEOFF_SCOPE_ALL,
  type TakeoffScope,
  takeoffScopeIsPartial,
  takeoffScopeKey,
  takeoffScopePages,
} from './takeoff-scope'
import { TakeoffScopeControl, useTakeoffScopeReach } from './takeoff-scope-control'

export interface ScheduleTakeoffDialogProps {
  onClose: () => void
  /** The page in view when the dialog opened. */
  currentPageId: string | null
  /** The pages when no tab lends its pages. */
  fallbackPageIds: readonly string[]
  /** Loads the planners; rejects with the refusal. */
  open: () => Promise<ScheduleTakeoffHost>
  onNotice: (message: string) => void
  /** Goes to a place; the dialog closes first, since it covers the sheet. */
  onGoTo: (place: TakeoffPlace) => void
  /** Review on sheet: the dialog has closed. Absent: no button. */
  onReview?: (run: ScheduleTakeoffRun, marks: ReadonlySet<string>, back: TakeoffReviewBack) => void
  /** The scope and ticks to open on (Back to list). */
  initial?: TakeoffReviewBack | null
}

const NO_MARKS: ReadonlySet<string> = new Set()

function ProblemLine({
  problem,
  onGoTo,
}: {
  problem: TakeoffProblem
  onGoTo: (place: TakeoffPlace) => void
}) {
  return (
    <li className="flex items-baseline gap-1" data-schedule-takeoff-problem={problem.code}>
      <span>{problem.text}</span>
      {problem.place && (
        <Button
          size="xs"
          variant="ghost"
          className="h-4 shrink-0 px-1"
          onClick={() => onGoTo(problem.place!)}
        >
          <MapPin />
          Go to
        </Button>
      )}
    </li>
  )
}

function MarkLine({
  mark,
  ticked,
  onTick,
  reading,
  onGoTo,
}: {
  mark: TakeoffMarkRow
  ticked: boolean
  onTick: (ticked: boolean) => void
  reading: boolean
  onGoTo: (place: TakeoffPlace) => void
}) {
  const status = statusSummary(mark)
  return (
    <div className="py-0.5" data-schedule-takeoff-mark={mark.mark}>
      <div className="grid grid-cols-[1rem_6rem_minmax(0,8rem)_4rem_minmax(0,1fr)] items-center gap-2 text-xs">
        <Checkbox
          aria-label={`Mark ${mark.mark}`}
          checked={mark.selectable && ticked}
          disabled={!mark.selectable}
          onCheckedChange={(next) => onTick(next === true)}
        />
        <span className="truncate font-medium" title={mark.mark}>
          {mark.mark}
        </span>
        <span className="truncate text-muted-foreground" title={mark.size ?? undefined}>
          {mark.size ?? '—'}
        </span>
        <span className="text-muted-foreground">
          {mark.tags === 1 ? '1 tag' : `${mark.tags} tags`}
        </span>
        <span className="truncate text-muted-foreground">
          {mark.selectable && !reading
            ? [
                mark.placed === 1
                  ? `1 ${mark.placedNoun?.one ?? 'run'}`
                  : `${mark.placed} ${mark.placedNoun?.many ?? 'runs'}`,
                mark.unplaced ? `${mark.unplaced} unplaced` : null,
                status || null,
              ]
                .filter(Boolean)
                .join(', ')
            : ''}
        </span>
      </div>
      {mark.problems.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pl-6 text-xs text-muted-foreground">
          {mark.problems.map((problem, at) => (
            <ProblemLine key={`${problem.code}|${at}`} problem={problem} onGoTo={onGoTo} />
          ))}
        </ul>
      )}
    </div>
  )
}

function Row({
  row,
  unticked,
  onUnticked,
  open,
  onOpen,
  reading,
  onGoTo,
}: {
  row: ScheduleTakeoffRow
  unticked: ReadonlySet<string>
  onUnticked: (next: ReadonlySet<string>) => void
  open: boolean
  onOpen: (open: boolean) => void
  reading: boolean
  onGoTo: (place: TakeoffPlace) => void
}) {
  if (!row.offered)
    return (
      <div
        className="grid grid-cols-[2.5rem_8rem_5rem_minmax(0,1fr)] items-center gap-2 py-1 text-sm text-muted-foreground"
        data-schedule-takeoff-row={row.kind}
      >
        <span className="text-center">—</span>
        <span>{row.name}</span>
        <span>{row.countText}</span>
        <span className="truncate">{row.usedFor}</span>
      </div>
    )
  const problems = rowProblems(row)
  const summary = problemSummary(problems)
  const status = statusSummary(row.tally)
  const selectable = row.marks.some((mark) => mark.selectable)
  const opens = row.marks.length > 0 || row.problems.length > 0
  return (
    <div className="flex flex-col py-1" data-schedule-takeoff-row={row.kind}>
      <div className="grid grid-cols-[1rem_1rem_8rem_5rem_5rem_4rem_minmax(0,1fr)] items-center gap-2 text-sm">
        <button
          type="button"
          className="flex h-4 w-4 items-center justify-center disabled:opacity-0"
          disabled={!opens}
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Open'} ${row.name}`}
          onClick={() => onOpen(!open)}
        >
          <ChevronRight size={12} className={open ? 'rotate-90' : ''} />
        </button>
        <Checkbox
          aria-label={row.name}
          checked={rowTick(row, unticked)}
          disabled={!selectable}
          onCheckedChange={(next) => onUnticked(withRowTicked(row, unticked, next === true))}
        />
        <span className="font-medium">{row.name}</span>
        <span className="text-muted-foreground">{row.countText}</span>
        <span className="text-muted-foreground">
          {row.tags === 1 ? '1 tag' : `${row.tags} tags`}
        </span>
        <span className="text-muted-foreground">{row.recipeName}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {summary && <TriangleAlert size={12} className="shrink-0 text-(--severity-warning-fg)" />}
          <span className="truncate" title={[status, summary].filter(Boolean).join(' · ')}>
            {[reading ? null : status, summary].filter(Boolean).join(' · ')}
          </span>
        </span>
      </div>
      {row.noTagsHere > 0 && (
        <p className="m-0 pl-12 text-xs text-muted-foreground">
          {`${row.noTagsHere} more ${row.noTagsHere === 1 ? 'mark has' : 'marks have'} no tags in this scope.`}
        </p>
      )}
      {open && (
        <div className="flex flex-col pl-6 pt-1" data-schedule-takeoff-marks={row.kind}>
          {row.problems.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pb-1 text-xs text-muted-foreground">
              {row.problems.map((problem, at) => (
                <ProblemLine key={`${problem.code}|${at}`} problem={problem} onGoTo={onGoTo} />
              ))}
            </ul>
          )}
          {row.marks.map((mark) => (
            <MarkLine
              key={mark.key}
              mark={mark}
              ticked={!unticked.has(mark.key)}
              reading={reading}
              onGoTo={onGoTo}
              onTick={(ticked) => {
                const next = new Set(unticked)
                if (ticked) next.delete(mark.key)
                else next.add(mark.key)
                onUnticked(next)
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Mounted while open: each opening starts on the whole scope, every kind ticked. */
export function ScheduleTakeoffDialog(props: ScheduleTakeoffDialogProps) {
  const { reach, source } = useTakeoffScopeReach(props.currentPageId, props.fallbackPageIds)
  const [scope, setScope] = useState<TakeoffScope>(props.initial?.scope ?? TAKEOFF_SCOPE_ALL)
  const [run, setRun] = useState<ScheduleTakeoffRun | null>(null)
  /** Bumped as a run reads: the rows and the progress are read from it. */
  const [, setRead] = useState(0)
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(props.initial?.unticked ?? NO_MARKS)
  /** The first run keeps `initial`'s ticks; another scope resets them. */
  const firstRun = useRef(true)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const latest = useRef(props)
  latest.current = props
  const hostRef = useRef<Promise<ScheduleTakeoffHost> | null>(null)
  const scopeKey = takeoffScopeKey(scope, reach)
  useEffect(() => {
    let current = true
    let started: ScheduleTakeoffRun | null = null
    setRun(null)
    setError(null)
    if (!firstRun.current) setUnticked(NO_MARKS)
    firstRun.current = false
    const fail = (refusal: unknown) => {
      if (current) setError(refusal instanceof Error ? refusal.message : String(refusal))
    }
    hostRef.current ??= latest.current.open()
    hostRef.current.then((host) => {
      if (!current) return
      started = host.start(takeoffScopePages(scope, reach), takeoffScopeIsPartial(scope, reach))
      setRun(started)
      started
        .read(() => {
          if (current) setRead((last) => last + 1)
        })
        .catch(fail)
    }, fail)
    return () => {
      current = false
      started?.cancel()
    }
    // A run for each scope: its pages are read as they are then.
  }, [scopeKey])

  const ready = !!run?.ready()
  const rows = run?.rows() ?? []
  const chosen = useMemo(() => chosenMarkKeys(rows, unticked), [run, ready, unticked])
  const summary = useMemo(
    () => (run && ready ? run.summary({ marks: chosen }) : null),
    [run, ready, chosen],
  )
  const progress = run?.progress()
  const scopeWide = run?.scopeProblems() ?? []
  const apply = async () => {
    if (!run) return
    setBusy(true)
    setError(null)
    try {
      const done = await run.apply({ marks: chosen })
      if (done.error) setError(done.message)
      else {
        props.onNotice(done.message)
        props.onClose()
      }
    } finally {
      setBusy(false)
    }
  }
  const goTo = (place: TakeoffPlace) => {
    props.onClose()
    props.onGoTo(place)
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => open || props.onClose()}
      title="Take off from schedules…"
      description="Each kind these drawings schedule, with its tags and problems. Nothing changes until Apply."
      size="lg"
      dismissable={!busy}
      navActions={
        <TakeoffScopeControl
          value={scope}
          onChange={setScope}
          reach={reach}
          source={source}
          disabled={busy}
        />
      }
    >
      <PdfDialogBody className="gap-0 p-4">
        <div data-testid="schedule-takeoff-rows">
          {!run && !error && <p className="muted m-0">Reading the index…</p>}
          {run && !rows.length && (
            <p className="muted m-0">These drawings have no schedule the takeoff can use.</p>
          )}
          {rows.map((row) => (
            <Row
              key={row.kind}
              row={row}
              unticked={unticked}
              onUnticked={setUnticked}
              reading={!ready}
              open={opened.has(row.kind)}
              onOpen={(open) =>
                setOpened((last) => {
                  const next = new Set(last)
                  if (open) next.add(row.kind)
                  else next.delete(row.kind)
                  return next
                })
              }
              onGoTo={goTo}
            />
          ))}
          {scopeWide.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pt-2 text-xs text-muted-foreground">
              {scopeWide.map((problem, at) => (
                <ProblemLine key={`${problem.code}|${at}`} problem={problem} onGoTo={goTo} />
              ))}
            </ul>
          )}
          <p
            className="m-0 pt-2 text-xs text-muted-foreground"
            data-schedule-takeoff-summary=""
            aria-live="polite"
          >
            {progress && !ready
              ? progress.loading
                ? 'Loading the sheets…'
                : `Reading the sheets: ${progress.done} of ${progress.total}…`
              : summary && typeof summary !== 'string'
                ? takeoffSummaryText(summary, false)
                : null}
          </p>
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        leadingAction={
          props.onReview && (
            <Button
              size="sm"
              variant="outline"
              data-testid="schedule-takeoff-review"
              disabled={
                busy || !ready || !summary || typeof summary === 'string' || !summary.changes
              }
              title="Show the ticked marks as ghosts on the sheets, to accept or reject one by one"
              onClick={() => {
                if (!run) return
                props.onClose()
                props.onReview!(run, chosen, { scope, unticked })
              }}
            >
              Review on sheet
            </Button>
          )
        }
        error={error ?? (typeof summary === 'string' ? summary : null)}
        onCancel={props.onClose}
        submitLabel="Apply"
        onSubmit={() => void apply()}
        submitDisabled={!ready || !summary || typeof summary === 'string' || !summary.changes}
        busy={busy}
      />
    </PdfDialog>
  )
}
