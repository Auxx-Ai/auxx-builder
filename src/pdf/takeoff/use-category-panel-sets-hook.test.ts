/**
 * The Categories answer over renders of one mounted section: it has no key and outlives a tab, so
 * nothing held of one document may reach the next. The repository has no DOM test library, so React's
 * hooks stand on a small runtime here (as `use-scene-drag.test.ts`), which runs effects after each
 * render and keeps state between them. Made-up numbers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { NO_CATEGORY_FILTERS } from './category-filters'
import { useCategoryPanelSets, useNarrowedCategorySets } from './use-category-panel-sets'

const hooks = vi.hoisted(() => {
  let cells: any[] = []
  let at = 0
  let due: (() => void)[] = []
  const same = (a?: readonly unknown[], b?: readonly unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  return {
    useState<T>(initial: T) {
      const index = at++
      if (!cells[index]) {
        const cell = {
          value: initial,
          set: (next: T) => {
            cell.value = next
          },
        }
        cells[index] = cell
      }
      return [cells[index].value, cells[index].set]
    },
    useRef<T>(current: T) {
      const index = at++
      cells[index] ??= { current }
      return cells[index]
    },
    useMemo<T>(make: () => T, deps: readonly unknown[]) {
      const index = at++
      if (!same(cells[index]?.deps, deps)) cells[index] = { deps, value: make() }
      return cells[index].value
    },
    useEffect(effect: () => (() => void) | undefined, deps: readonly unknown[]) {
      const index = at++
      const old = cells[index]
      if (same(old?.deps, deps)) return
      cells[index] = { deps }
      due.push(() => {
        old?.cleanup?.()
        cells[index].cleanup = effect()
      })
    },
    render<T>(body: () => T): T {
      at = 0
      const out = body()
      const effects = due
      due = []
      for (const effect of effects) effect()
      return out
    },
    reset() {
      cells = []
      due = []
    },
  }
})
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useMemo: hooks.useMemo,
  useEffect: hooks.useEffect,
}))

const documentOf = (documentId: string, setId: string, value: string): PdfDocument =>
  ({
    documentId,
    records: {
      fields: [
        { id: setId, name: setId, kind: 'choice', order: 0, choices: [{ id: 'c', name: value }] },
      ],
      markups: [],
      measurementTypes: [],
      zoneSets: [],
    },
  }) as unknown as PdfDocument

/** A query whose first read of a cold scan says it is not done, as a large project's does. */
const queryOf = (warm: boolean, objects = [{ id: 'm1', pageId: 'p1', order: 0 }]) =>
  ({
    warmFieldUse: (
      (reads = 0) =>
      () =>
        warm || reads++ > 0
    )(),
    fieldUse: () => [{ name: objects.length ? 'x' : null, objects, edgeLengthMm: 0 }],
  }) as unknown as SheetQuery

const names = ({ answer }: ReturnType<typeof useCategoryPanelSets>) =>
  answer?.sets.flatMap((entry) => [entry.set.name, ...entry.values.map((value) => value.name)])

const panel = (sheets: SheetQuery, document: PdfDocument, open = true) =>
  hooks.render(() =>
    useCategoryPanelSets(
      sheets,
      document,
      open,
      document.records.fields?.map((set) => set.id) ?? [],
    ),
  )

/** Lets a scan's tasks run. */
const settled = async () => {
  for (let task = 0; task < 8; task++) await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => hooks.reset())

describe('the answer across documents', () => {
  const a = documentOf('doc-a', 'a-set', 'A value')
  const b = documentOf('doc-b', 'b-set', 'B value')

  it('a tab switch to a cold document shows its own sets, not the last document’s rows', () => {
    expect(names(panel(queryOf(true), a))).toEqual(['a-set', 'A value'])
    const switched = panel(queryOf(false), b)
    expect(names(switched)).toEqual(['b-set', 'B value'])
    // Its own rows, which need no scan, collapsed until it answers: no "No category sets" flash.
    expect(switched.answer?.sets).toHaveLength(1)
    expect(switched.answer?.scanned.size).toBe(0)
  })

  it('section closed, tab switched, section reopened: the same', () => {
    expect(names(panel(queryOf(true), a))).toEqual(['a-set', 'A value'])
    expect(panel(queryOf(true), a, false)).toEqual({ answer: null, stale: false })
    const sheets = queryOf(false)
    expect(panel(sheets, b, false)).toEqual({ answer: null, stale: false })
    expect(names(panel(sheets, b))).toEqual(['b-set', 'B value'])
  })

  it('a new revision of one document keeps its last answer, names and all', () => {
    panel(queryOf(true), a)
    const renamed = documentOf('doc-a', 'a-set', 'A renamed')
    expect(names(panel(queryOf(false), renamed))).toEqual(['a-set', 'A value'])
  })

  it('back on a document, what it held is its own', () => {
    panel(queryOf(true), a)
    expect(names(panel(queryOf(false), b))).toEqual(['b-set', 'B value'])
    expect(names(panel(queryOf(false), a))).toEqual(['a-set', 'A value'])
  })
})

describe('stale', () => {
  const a = documentOf('doc-a', 'a-set', 'A value')

  it('is true just while the answer on screen is not this revision’s', async () => {
    expect(panel(queryOf(true), a).stale).toBe(false)
    // A rename on a large project: the old answer, stale, until the scan answers.
    const renamed = documentOf('doc-a', 'a-set', 'A renamed')
    const sheets = queryOf(false)
    expect(panel(sheets, renamed).stale).toBe(true)
    await settled()
    const answered = panel(sheets, renamed)
    expect(answered.stale).toBe(false)
    expect(names(answered)).toEqual(['a-set', 'A renamed'])
  })

  it('is true on a cold document’s first rows too', () => {
    expect(panel(queryOf(false), a).stale).toBe(true)
  })
})

describe('a scan that throws', () => {
  it('throws from the next render, to the section’s error boundary', async () => {
    const a = documentOf('doc-a', 'a-set', 'A value')
    let reads = 0
    const sheets = {
      warmFieldUse: () => {
        if (reads++ > 0) throw new Error('boom')
        return false
      },
    } as unknown as SheetQuery
    panel(sheets, a)
    await settled()
    expect(() => panel(sheets, a)).toThrow('boom')
  })
})

describe('what a filter by use lists', () => {
  const USED = { ...NO_CATEGORY_FILTERS, show: 'used' as const }
  const a = documentOf('doc-a', 'a-set', 'x')
  /** The set's answer: with its object when scanned, as a collapsed set has none. */
  const answerOf = (scanned: boolean) =>
    hooks.render(() => useCategoryPanelSets(queryOf(true), a, true, scanned ? ['a-set'] : []))
      .answer
  const list = (answer: ReturnType<typeof answerOf>, documentId: string) =>
    hooks.render(() => useNarrowedCategorySets(answer, documentId, '', USED, {}, null))
  const answers = () => {
    const warm = answerOf(true)
    hooks.reset()
    const cold = answerOf(false)
    hooks.reset()
    return { warm, cold }
  }

  it('holds the last rows of the document while its sets are not scanned', () => {
    const { warm, cold } = answers()
    expect(list(warm, 'doc-a')?.map((row) => row.entry.set.id)).toEqual(['a-set'])
    expect(list(cold, 'doc-a')?.map((row) => row.entry.set.id)).toEqual(['a-set'])
  })

  it('on a new document lists nothing of the last one, and does not say none match', () => {
    const { warm, cold } = answers()
    list(warm, 'doc-a')
    expect(list(cold, 'doc-b')).toBeNull()
    // And what it held is cleared, not kept for the way back.
    expect(list(cold, 'doc-a')).toBeNull()
  })

  it('a cold document with no filter by use lists its sets at once', () => {
    const { cold } = answers()
    const shown = hooks.render(() =>
      useNarrowedCategorySets(cold, 'doc-b', '', NO_CATEGORY_FILTERS, {}, null),
    )
    expect(shown?.map((row) => row.entry.set.id)).toEqual(['a-set'])
  })
})
