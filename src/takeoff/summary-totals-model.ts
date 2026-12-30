/**
 * What the Summary's totals block shows and when it reads: pure, so the rows and the read's turns
 * are held by a unit test.
 *
 * - **Rows:** the shown totals in their order. An empty one reads "–" and keeps its row, with no mark
 *   (PO20). A total's error reads plain in its Note, marked; a note of corrections left out reads there
 *   with no mark. What covers only some of the project is one quiet line under the block, since it is
 *   the same for every total it applies to.
 * - **Turns:** a first read of many totals is long (1.0 s on 3,200 objects, 5.2 s on 9,600), so it
 *   starts after the tab has painted, never runs twice at once, and an ask during a read runs one
 *   more after it. The answer of a stopped read is dropped, though what it read stays held by
 *   revision.
 */
import { textField, type GridColumn } from '../ui/grid/fields'
import type { GridRow } from '../ui/grid/types'
import type { TakeoffTotalResult } from './total-results'

/** Long enough for the tab's first paint, short enough not to be seen. */
export const TOTALS_READ_DELAY_MS = 50

const text = (id: string, header: string, width: number, end = false): GridColumn => ({
  id,
  header,
  width,
  field: end ? { ...textField(), align: 'end' } : textField(),
  editable: false,
})

/** The results as shown now: `shownOver` holds a choice a person made that the read has not reached. */
export const withShownChoices = (
  results: readonly TakeoffTotalResult[],
  shownOver: Readonly<Record<string, boolean>>,
): TakeoffTotalResult[] =>
  results.map((result) =>
    shownOver[result.id] === undefined ? result : { ...result, shown: shownOver[result.id] },
  )

/** The block's columns and rows, of the totals with `shown`. */
export function totalsGrid(results: readonly TakeoffTotalResult[]) {
  const shown = results.filter((result) => result.shown)
  const noteOf = (result: TakeoffTotalResult) =>
    [result.error, result.correctionsNote].filter(Boolean).join(' ')
  const columns: GridColumn[] = [
    text('name', 'Total', 240),
    text('value', 'Value', 110, true),
    text('unit', 'Unit', 70),
    ...(shown.some(noteOf) ? [text('note', 'Note', 340)] : []),
  ]
  const rows: GridRow[] = shown.map((result) => ({
    id: result.id,
    kind: 'line',
    depth: 0,
    values: {
      name: result.name,
      value: result.text,
      unit: result.unit,
      note: noteOf(result),
    },
    ...(result.error
      ? { marks: { note: { kind: 'warning', title: 'This total’s formula has a problem.' } } }
      : {}),
  }))
  return { columns, rows }
}

/** What the shown totals say about covering only some of the project, each wording once. */
export const totalsCoverageNote = (results: readonly TakeoffTotalResult[]): string =>
  [
    ...new Set(results.flatMap((result) => (result.shown && result.partial ? result.partial : []))),
  ].join(' ')

/** One project's reads for the block. */
export interface TotalsReadTurns {
  ask(): void
  stop(): void
}

export function createTotalsReadTurns<T>({
  read,
  deliver,
  onPending,
  later = (run) => {
    const timer = setTimeout(run, TOTALS_READ_DELAY_MS)
    return () => clearTimeout(timer)
  },
}: {
  read(): Promise<T>
  deliver(answer: { ok: true; value: T } | { ok: false; error: unknown }): void
  onPending(pending: boolean): void
  /** Runs `run` after the paint; answers its cancel. */
  later?(run: () => void): () => void
}): TotalsReadTurns {
  let stopped = false
  let running = false
  let again = false
  let cancel: (() => void) | null = null
  const go = () => {
    cancel = null
    running = true
    again = false
    const settle = (answer: { ok: true; value: T } | { ok: false; error: unknown }) => {
      running = false
      if (stopped) return
      deliver(answer)
      if (again) schedule()
      else onPending(false)
    }
    read().then(
      (value) => settle({ ok: true, value }),
      (error: unknown) => settle({ ok: false, error }),
    )
  }
  const schedule = () => {
    cancel ??= later(go)
  }
  return {
    ask() {
      if (stopped) return
      onPending(true)
      if (running) again = true
      else schedule()
    },
    stop() {
      stopped = true
      cancel?.()
      cancel = null
    },
  }
}
