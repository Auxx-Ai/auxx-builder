/** The Summary's totals block: its rows and the read's turns. */
import { describe, expect, it } from 'vitest'
import {
  createTotalsReadTurns,
  totalsCoverageNote,
  totalsGrid,
  withShownChoices,
} from './summary-totals-model'
import type { TakeoffTotalResult } from './total-results'

const result = (id: string, over: Partial<TakeoffTotalResult> = {}): TakeoffTotalResult => ({
  id,
  name: id,
  formula: '[Area]',
  shown: true,
  value: 12,
  text: '12',
  unit: 'sf',
  unitCode: 'sf',
  units: [],
  corrections: 0,
  ...over,
})

describe('the block’s rows', () => {
  it('lists only what is shown, in its order', () => {
    const { rows } = totalsGrid([result('a'), result('b', { shown: false }), result('c')])
    expect(rows.map((row) => row.id)).toEqual(['a', 'c'])
  })

  it('keeps an empty total’s row with "–" and no mark (PO20)', () => {
    const { rows, columns } = totalsGrid([result('a', { value: null, text: '–' })])
    expect(rows[0]!.values).toMatchObject({ value: '–', unit: 'sf' })
    expect(rows[0]!.marks).toBeUndefined()
    expect(columns.map((column) => column.id)).toEqual(['name', 'value', 'unit'])
  })

  it('shows an error plain, marked, beside a value that stands', () => {
    const { rows, columns } = totalsGrid([result('a', { error: 'There is no field called X.' })])
    expect(columns.map((column) => column.id)).toContain('note')
    expect(rows[0]!.values).toMatchObject({ value: '12', note: 'There is no field called X.' })
    expect(rows[0]!.marks?.note?.kind).toBe('warning')
  })

  it('shows corrections left out with no mark', () => {
    const { rows } = totalsGrid([result('a', { correctionsNote: 'Leaves out 3 corrections.' })])
    expect(rows[0]!.values.note).toBe('Leaves out 3 corrections.')
    expect(rows[0]!.marks).toBeUndefined()
  })

  it('says what covers only some of the project once, of what is shown', () => {
    expect(
      totalsCoverageNote([
        result('a', { partial: 'Covers 2 of 3 sheets.' }),
        result('b', { partial: 'Covers 2 of 3 sheets.' }),
        result('c', { partial: 'Hidden.', shown: false }),
      ]),
    ).toBe('Covers 2 of 3 sheets.')
    expect(totalsCoverageNote([result('a')])).toBe('')
  })

  it('stays quiet at a starter’s size: 41 totals, 23 shown, none with a value yet', () => {
    const results = Array.from({ length: 41 }, (_, at) =>
      result(`t${at}`, { value: null, text: '–', shown: at < 23 }),
    )
    const { rows, columns } = totalsGrid(results)
    expect(rows).toHaveLength(23)
    expect(rows.every((row) => row.values.value === '–' && !row.marks)).toBe(true)
    expect(columns.map((column) => column.id)).toEqual(['name', 'value', 'unit'])
    expect(totalsCoverageNote(results)).toBe('')
  })

  it('takes a person’s choice ahead of the read that has not reached it', () => {
    const shown = withShownChoices([result('a'), result('b')], { a: false })
    expect(shown.map((entry) => entry.shown)).toEqual([false, true])
  })
})

describe('the read’s turns', () => {
  const setup = () => {
    const pendingReads: ((value: number) => void)[] = []
    const scheduled: (() => void)[] = []
    const answers: number[] = []
    const pending: boolean[] = []
    let reads = 0
    const turns = createTotalsReadTurns<number>({
      read: () => {
        reads++
        return new Promise((resolve) => pendingReads.push(resolve))
      },
      deliver: (answer) => {
        if (answer.ok) answers.push(answer.value)
      },
      onPending: (next) => pending.push(next),
      later: (run) => {
        scheduled.push(run)
        return () => scheduled.splice(scheduled.indexOf(run), 1)
      },
    })
    const paint = () => scheduled.shift()?.()
    const settle = async (value: number) => {
      pendingReads.shift()?.(value)
      await Promise.resolve()
      await Promise.resolve()
    }
    return { turns, paint, settle, answers, pending, reads: () => reads, scheduled }
  }

  it('reads nothing until after the paint, and says it is pending at once', () => {
    const { turns, paint, reads, pending } = setup()
    turns.ask()
    expect(reads()).toBe(0)
    expect(pending).toEqual([true])
    paint()
    expect(reads()).toBe(1)
  })

  it('asks several times before the paint: one read', () => {
    const { turns, paint, reads, scheduled } = setup()
    turns.ask()
    turns.ask()
    expect(scheduled).toHaveLength(1)
    paint()
    expect(reads()).toBe(1)
  })

  it('never reads twice at once: an ask during a read runs one more after it', async () => {
    const { turns, paint, settle, reads, answers, pending } = setup()
    turns.ask()
    paint()
    turns.ask()
    turns.ask()
    expect(reads()).toBe(1)
    await settle(1)
    expect(answers).toEqual([1])
    expect(pending.at(-1)).toBe(true)
    paint()
    expect(reads()).toBe(2)
    await settle(2)
    expect(answers).toEqual([1, 2])
    expect(pending.at(-1)).toBe(false)
  })

  it('drops a stopped read’s answer, and a stop before the paint reads nothing', async () => {
    const first = setup()
    first.turns.ask()
    first.paint()
    first.turns.stop()
    await first.settle(1)
    expect(first.answers).toEqual([])
    const second = setup()
    second.turns.ask()
    second.turns.stop()
    expect(second.scheduled).toHaveLength(0)
    expect(second.reads()).toBe(0)
  })
})
