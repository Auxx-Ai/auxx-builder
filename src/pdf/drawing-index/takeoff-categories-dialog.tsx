/**
 * Add takeoff categories…: what the Level, Aspect, Discipline and Areas commands would do in the
 * chosen scope, with a tick per field. Nothing changes until Apply, which runs the plan shown,
 * ticks applied, as one undo step. The plan comes from the commands themselves
 * (`planTakeoffCategories`).
 */
import { TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Checkbox } from '../../ui/components/checkbox'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { TakeoffCategoriesInput, TakeoffCategoriesPlan } from '../commands/view-categories'
import {
  chosenTakeoffCategories,
  rowTicked,
  type TakeoffCategoryRow,
  type TakeoffCategoryRowKey,
  takeoffCategoryRows,
  takeoffCategoriesReplaceNote,
} from './takeoff-categories-rows'
import {
  TAKEOFF_SCOPE_ALL,
  type TakeoffScope,
  takeoffScopeIsPartial,
  takeoffScopeKey,
  takeoffScopePages,
} from './takeoff-scope'
import { TakeoffScopeControl, useTakeoffScopeReach } from './takeoff-scope-control'

export interface TakeoffCategoriesDialogProps {
  onClose: () => void
  /** The page in view when the dialog opened. */
  currentPageId: string | null
  /** The pages when no tab lends its pages. */
  fallbackPageIds: readonly string[]
  /** The aspect list's name for General. */
  generalName: string
  /** The plan's input for these pages; `partial`: they are fewer than the tab's. */
  inputFor: (pageIds: readonly string[], partial: boolean) => TakeoffCategoriesInput
  /** What the commands would do; may load sheets first. Rejects with the refusal. */
  plan: (input: TakeoffCategoriesInput) => Promise<TakeoffCategoriesPlan>
  /** Runs the commands as one step; what was done, or the refusal. */
  apply: (input: TakeoffCategoriesInput) => Promise<{ message: string; error?: true }>
  onNotice: (message: string) => void
}

const MAX_NAMES = 4

/** Names, with the rest as a count. */
function shortList(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMES).join(', ')
  return names.length > MAX_NAMES ? `${shown}…` : shown
}

function Row({
  row,
  ticked,
  onTick,
  removing,
  onRemoving,
}: {
  row: TakeoffCategoryRow
  ticked: boolean
  onTick: (ticked: boolean) => void
  removing: boolean
  onRemoving: (removing: boolean) => void
}) {
  const skipped = row.skipped.length
  return (
    <div className="flex flex-col gap-1 py-1" data-takeoff-category-row={row.key}>
      <label className="grid grid-cols-[1rem_6rem_5rem_5rem_minmax(0,1fr)] items-center gap-2 text-sm">
        <Checkbox
          aria-label={row.name}
          checked={ticked}
          disabled={row.refused}
          onCheckedChange={(next) => onTick(next === true)}
        />
        <span className="font-medium">{row.name}</span>
        <span className="text-muted-foreground">{row.valuesText}</span>
        <span className="text-muted-foreground">{row.placesText}</span>
        <span className="truncate text-muted-foreground" title={row.names.join(', ')}>
          {shortList(row.names)}
        </span>
      </label>
      <div className="flex flex-col gap-1 pl-6 text-xs text-muted-foreground">
        {row.reason && <p className="m-0">{row.reason}</p>}
        {row.unused.length > 0 && (
          <label className="flex items-center gap-2" data-takeoff-category-unused={row.key}>
            <Checkbox
              aria-label={`Remove unused choices of ${row.name}`}
              checked={removing}
              disabled={!ticked}
              onCheckedChange={(next) => onRemoving(next === true)}
            />
            <span title={row.unused.join(', ')}>
              {`${row.unused.length} unused ${row.unused.length === 1 ? 'choice stays' : 'choices stay'}. Remove unused: ${shortList(row.unused)}`}
            </span>
          </label>
        )}
        {row.unusedKept.length > 0 && (
          <p className="m-0" title={row.unusedKept.join(', ')}>
            {`${row.unusedKept.length} set up by hand ${row.unusedKept.length === 1 ? 'stays' : 'stay'}: ${shortList(row.unusedKept)}`}
          </p>
        )}
        {skipped > 0 && (
          <div data-takeoff-category-skipped="">
            <p className="m-0 flex items-center gap-1 text-(--severity-warning-fg)">
              <TriangleAlert size={12} />
              {`${skipped} skipped`}
            </p>
            <ul className="m-0 list-none p-0 pl-4">
              {row.skipped.map((zone) => (
                <li key={`${zone.where}|${zone.name}`}>
                  {`${zone.name} on ${zone.where}: ${zone.reason}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

/** Mounted while open: each opening starts on the whole scope. */
export function TakeoffCategoriesDialog(props: TakeoffCategoriesDialogProps) {
  const { reach, source } = useTakeoffScopeReach(props.currentPageId, props.fallbackPageIds)
  const [scope, setScope] = useState<TakeoffScope>(TAKEOFF_SCOPE_ALL)
  const [planned, setPlanned] = useState<{
    input: TakeoffCategoriesInput
    rows: TakeoffCategoryRow[]
  } | null>(null)
  const [ticks, setTicks] = useState<ReadonlyMap<TakeoffCategoryRowKey, boolean>>(new Map())
  const [removing, setRemoving] = useState<ReadonlySet<TakeoffCategoryRowKey>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const latest = useRef(props)
  latest.current = props
  const scopeKey = takeoffScopeKey(scope, reach)
  useEffect(() => {
    let current = true
    setPlanned(null)
    setError(null)
    const { inputFor, plan, generalName } = latest.current
    const input = inputFor(takeoffScopePages(scope, reach), takeoffScopeIsPartial(scope, reach))
    plan(input).then(
      (answer) => {
        if (current) setPlanned({ input, rows: takeoffCategoryRows(answer, generalName) })
      },
      (refusal: unknown) => {
        if (current) setError(refusal instanceof Error ? refusal.message : String(refusal))
      },
    )
    return () => {
      current = false
    }
    // A plan for each scope: the input is read as it is then (see `planned`).
  }, [scopeKey])
  const rows = planned?.rows ?? []
  const anyTicked = rows.some((row) => rowTicked(row, ticks))
  const note = takeoffCategoriesReplaceNote(rows, ticks, takeoffScopeIsPartial(scope, reach))
  const apply = async () => {
    if (!planned) return
    setBusy(true)
    setError(null)
    try {
      const done = await props.apply(chosenTakeoffCategories(planned.input, rows, ticks, removing))
      if (done.error) setError(done.message)
      else {
        props.onNotice(done.message)
        props.onClose()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => open || props.onClose()}
      title="Add takeoff categories…"
      description="Level, Aspect and Discipline by view, and the project’s areas as zones, in the takeoff. Nothing changes until Apply."
      size="md"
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
        <div data-testid="takeoff-categories-rows">
          {!planned && !error && <p className="muted m-0">Reading the sheets…</p>}
          {planned && !rows.length && (
            <p className="muted m-0">
              No view here has a level, an aspect or a discipline, and no area falls on one.
            </p>
          )}
          {rows.map((row) => (
            <Row
              key={row.key}
              row={row}
              ticked={rowTicked(row, ticks)}
              onTick={(ticked) => setTicks((last) => new Map(last).set(row.key, ticked))}
              removing={removing.has(row.key)}
              onRemoving={(remove) =>
                setRemoving((last) => {
                  const next = new Set(last)
                  if (remove) next.add(row.key)
                  else next.delete(row.key)
                  return next
                })
              }
            />
          ))}
          {note && (
            <p className="m-0 pt-2 text-xs text-muted-foreground" data-takeoff-categories-note="">
              {note}
            </p>
          )}
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel="Apply"
        onSubmit={() => void apply()}
        submitDisabled={!anyTicked}
        busy={busy}
      />
    </PdfDialog>
  )
}
