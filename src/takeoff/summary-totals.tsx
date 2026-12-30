/**
 * The Summary's block of totals: named numbers added up from the drawing, neat, labelled as such,
 * with no cross-check or Compare with. The rest of the Summary never waits for it: it mounts only
 * on the Summary tab, reads after the first paint, and says so quietly until the answer comes
 * (`summary-totals-model.ts`).
 *
 * It goes last on the Summary: a starter's list runs to 23 rows, which would push the sign-off and the
 * checks off the screen, and filling in last moves nothing a person is reading.
 *
 * Which show is a checkbox per total under Choose (a searchable `Command` list, as `RecordPicker`'s): the template sets the default, and a change here is
 * the project's own, one step of its history.
 */
import { useEffect, useRef, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import { Button } from '../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../ui/components/command'
import { Notice } from '../ui/components/notice'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/components/popover'
import { DataGrid } from '../ui/grid/data-grid'
import type { GridAdapter } from '../ui/grid/types'
import { recordMatches } from '../ui/record-picker'
import type { TakeoffUndoTarget } from './contract/write-port'
import type { TakeoffWorkbookSummary } from './summary-reader'
import {
  createTotalsReadTurns,
  totalsCoverageNote,
  totalsGrid,
  type TotalsReadTurns,
  withShownChoices,
} from './summary-totals-model'
import type { TakeoffTotalResult } from './total-results'
import { useWorkbookPorts } from './use-workbook-ports'

const READ_ONLY: GridAdapter = {
  readOnly: true,
  isEditable: () => false,
  applyEdit: () => ({ ok: false, reason: 'The Summary is read only.' }),
  undo: () => {},
  redo: () => {},
}

const NO_CHOICES: Readonly<Record<string, boolean>> = {}

/** The project's totals, read in turns and asked again with each of the Summary's reads. */
function useTakeoffTotals(
  workbook: TakeoffWorkbookSummary | null,
  projectId: string,
  tick: number,
) {
  const [answer, setAnswer] = useState<{
    projectId: string
    results: readonly TakeoffTotalResult[] | null
    refusal: string | null
  } | null>(null)
  const [pending, setPending] = useState(true)
  const turns = useRef<TotalsReadTurns | null>(null)
  useEffect(() => {
    if (!workbook) {
      setPending(false)
      return
    }
    const made = createTotalsReadTurns({
      read: () => workbook.totals(projectId),
      onPending: setPending,
      deliver: (read) => {
        if (!read.ok)
          setAnswer({
            projectId,
            results: null,
            refusal:
              read.error instanceof Error ? read.error.message : 'The totals cannot be read.',
          })
        else if ('refusal' in read.value)
          setAnswer({ projectId, results: null, refusal: read.value.refusal })
        else setAnswer({ projectId, results: read.value, refusal: null })
      },
    })
    turns.current = made
    return () => {
      made.stop()
      turns.current = null
    }
  }, [workbook, projectId])
  useEffect(() => turns.current?.ask(), [workbook, projectId, tick])
  const held = answer?.projectId === projectId ? answer : null
  return { results: held?.results ?? null, refusal: held?.refusal ?? null, pending }
}

export function TakeoffTotalsBlock({
  projectId,
  workbook,
  tick,
  onStep,
}: {
  projectId: string
  workbook: TakeoffWorkbookSummary | null
  /** Moves with each of the Summary's reads. */
  tick: number
  onStep?: (undo: TakeoffUndoTarget) => void
}) {
  const { results, refusal, pending } = useTakeoffTotals(workbook, projectId, tick)
  const ports = useWorkbookPorts()
  const [shownOver, setShownOver] = useState(NO_CHOICES)
  const [message, setMessage] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  // A read that has reached a choice takes over from it.
  useEffect(() => {
    if (!results) return
    setShownOver((over) => {
      const left = Object.entries(over).filter(
        ([id, shown]) => results.find((result) => result.id === id)?.shown !== shown,
      )
      return left.length === Object.keys(over).length ? over : Object.fromEntries(left)
    })
  }, [results])
  if (!workbook) return null
  // Nothing to show once read: a project with no totals keeps its Summary as it was.
  if (results && !results.length && !refusal) return null
  const shown = results ? withShownChoices(results, shownOver) : null
  const { columns, rows } = totalsGrid(shown ?? [])
  const coverage = totalsCoverageNote(shown ?? [])
  const blocked = ports?.writes.editRefusal(projectId)?.message
  const choose = async (id: string, next: boolean) => {
    if (!ports) return
    setShownOver((over) => ({ ...over, [id]: next }))
    const outcome = await ports.totals.setShown(projectId, id, next)
    if (!outcome.ok) {
      setShownOver((over) => {
        const { [id]: _gone, ...left } = over
        return left
      })
      setMessage(outcome.refusal.message)
      return
    }
    setMessage(null)
    if (outcome.undo) onStep?.(outcome.undo)
  }
  return (
    <section
      className="flex flex-col gap-1"
      data-takeoff-totals-block={projectId}
      aria-busy={pending || undefined}
    >
      <div className="flex items-baseline gap-2">
        <h2 className="shrink-0 text-sm font-medium">Totals from the drawing</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {pending && !results
            ? 'Adding up…'
            : `Added up from the takeoff, neat.${PDF_ONLY ? '' : ' Not the estimate’s quantities.'}`}
        </span>
        {shown?.length ? (
          <Popover onOpenChange={(open) => !open && setQuery('')}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="xs" data-testid="takeoff-totals-choose">
                {`Choose (${rows.length} of ${shown.length})`}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0" data-takeoff-totals-chooser="">
              <Command shouldFilter={false}>
                <CommandInput
                  aria-label="Search totals"
                  placeholder="Search…"
                  value={query}
                  onValueChange={setQuery}
                />
                <CommandList label="Totals shown on the Summary">
                  <CommandEmpty>Nothing found</CommandEmpty>
                  <CommandGroup>
                    {shown
                      .filter((result) => recordMatches(query, [result.name]))
                      .map((result) => (
                        <CommandDetailItem
                          key={result.id}
                          value={`total\u0000${result.id}`}
                          data-takeoff-total-shown={result.id}
                          title={result.name}
                          disabled={!!blocked}
                          selected={result.shown}
                          selectionMode="checkbox"
                          onSelect={() => void choose(result.id, !result.shown)}
                        />
                      ))}
                  </CommandGroup>
                </CommandList>
                {blocked ? (
                  <p className="m-0 border-t border-border/50 px-3 py-1.5 text-xs text-muted-foreground">
                    {blocked}
                  </p>
                ) : null}
              </Command>
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      {refusal ? (
        <Notice tone="neutral" layout="box">
          {refusal}
        </Notice>
      ) : null}
      {message ? <Notice layout="box">{message}</Notice> : null}
      {rows.length ? (
        <div data-takeoff-summary-grid="Totals from the drawing">
          <DataGrid
            label="Totals from the drawing"
            fitHeight
            columns={columns}
            rows={rows}
            frozenColumns={1}
            adapter={READ_ONLY}
          />
        </div>
      ) : shown ? (
        <p className="text-xs text-muted-foreground" data-takeoff-totals-none="">
          No totals chosen to show here.
        </p>
      ) : null}
      {coverage ? (
        <p className="text-xs text-muted-foreground" data-takeoff-totals-partial="">
          {coverage}
        </p>
      ) : null}
    </section>
  )
}
