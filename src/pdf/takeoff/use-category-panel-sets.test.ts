/**
 * The Categories scan in slices (step 4): an answer is built whole from one query, once its scan is
 * done; a stopped scan does nothing more. And step 3: a collapsed set lists the same rows with or
 * without its objects, while the filters read no use. Made-up numbers.
 */
import { describe, expect, it, vi } from 'vitest'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { categoryPanelSets, narrowedCategorySets } from './category-panel'
import { NO_CATEGORY_FILTERS } from './category-filters'
import { scanCategorySetsInSlices } from './use-category-panel-sets'
import { defaultMeasurementType } from '../model/measurement-type'
import { hasTakeoffObjects } from './use-estimate-costs'

const documentOf = (): PdfDocument =>
  ({
    records: {
      fields: [
        {
          id: 'a',
          name: 'Set A',
          kind: 'choice',
          order: 0,
          choices: [
            { id: 'x', name: 'X' },
            { id: 'y', name: 'Y' },
          ],
        },
        { id: 'b', name: 'Set B', kind: 'choice', order: 1, choices: [{ id: 'z', name: 'Z' }] },
      ],
      markups: [],
      measurementTypes: [],
      zoneSets: [],
    },
  }) as unknown as PdfDocument

const USE = [
  { name: 'X', objects: [{ id: 'm1', pageId: 'p1', order: 0 }], edgeLengthMm: 0 },
  { name: null, objects: [{ id: 'm2', pageId: 'p2', order: 1 }], edgeLengthMm: 0 },
]

const queryOf = (slices: number) => {
  let left = slices
  return {
    warmFieldUse: vi.fn(() => --left <= 0),
    fieldUse: vi.fn(() => USE),
  } as unknown as SheetQuery
}

/** Steps a scan by hand, a task at a time. */
const stepper = () => {
  const waiting: (() => void)[] = []
  return {
    nextTask: () => new Promise<void>((resolve) => waiting.push(resolve)),
    step: async () => {
      waiting.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
  }
}

const onFailure = () => {
  throw new Error('This scan should not fail')
}

describe('a scan in slices', () => {
  it('answers once, in a task after its last slice, with what the query says then', async () => {
    const { nextTask, step } = stepper()
    const sheets = queryOf(3)
    const onAnswer = vi.fn()
    scanCategorySetsInSlices(sheets, documentOf(), ['a'], onAnswer, onFailure, nextTask)
    expect(sheets.warmFieldUse).not.toHaveBeenCalled()
    for (let slice = 1; slice <= 3; slice++) {
      await step()
      expect(sheets.warmFieldUse).toHaveBeenCalledTimes(slice)
      expect(sheets.fieldUse).not.toHaveBeenCalled()
      expect(onAnswer).not.toHaveBeenCalled()
    }
    await step()
    expect(onAnswer).toHaveBeenCalledTimes(1)
    const [answer] = onAnswer.mock.calls[0]
    expect([...answer.scanned]).toEqual(['a'])
    expect(answer.sets[0].values[0].objects.ids).toEqual(['m1'])
    expect(answer.sets[0].noValue.ids).toEqual(['m2'])
    // The set not asked for stays without objects and asks for none.
    expect(sheets.fieldUse).toHaveBeenCalledTimes(1)
    expect(answer.sets[1].values[0].objects.ids).toEqual([])
  })

  it('stopped by a newer revision, it scans and answers nothing more', async () => {
    const { nextTask, step } = stepper()
    const stale = queryOf(5)
    const onStale = vi.fn()
    const stop = scanCategorySetsInSlices(stale, documentOf(), ['a'], onStale, onFailure, nextTask)
    await step()
    expect(stale.warmFieldUse).toHaveBeenCalledTimes(1)
    stop()
    for (let tick = 0; tick < 8; tick++) await step()
    expect(stale.warmFieldUse).toHaveBeenCalledTimes(1)
    expect(onStale).not.toHaveBeenCalled()
  })

  it('stopped after its last slice, it builds nothing', async () => {
    const { nextTask, step } = stepper()
    const sheets = queryOf(1)
    const onAnswer = vi.fn()
    const stop = scanCategorySetsInSlices(
      sheets,
      documentOf(),
      ['a'],
      onAnswer,
      onFailure,
      nextTask,
    )
    await step()
    stop()
    await step()
    expect(onAnswer).not.toHaveBeenCalled()
    expect(sheets.fieldUse).not.toHaveBeenCalled()
  })
})

describe('a scan that throws', () => {
  const boom = new Error('boom')

  it('hands the error over, from a slice or from the answer, instead of rejecting', async () => {
    const { nextTask, step } = stepper()
    const failed = vi.fn()
    const sheets = queryOf(1)
    vi.mocked(sheets.warmFieldUse).mockImplementation(() => {
      throw boom
    })
    scanCategorySetsInSlices(sheets, documentOf(), ['a'], vi.fn(), failed, nextTask)
    await step()
    expect(failed).toHaveBeenCalledWith(boom)

    const building = stepper()
    const atAnswer = vi.fn()
    const answerSheets = queryOf(1)
    vi.mocked(answerSheets.fieldUse).mockImplementation(() => {
      throw boom
    })
    const onAnswer = vi.fn()
    scanCategorySetsInSlices(
      answerSheets,
      documentOf(),
      ['a'],
      onAnswer,
      atAnswer,
      building.nextTask,
    )
    await building.step()
    await building.step()
    expect(atAnswer).toHaveBeenCalledWith(boom)
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('stopped first, it says nothing: that revision is over', async () => {
    const { nextTask, step } = stepper()
    const failed = vi.fn()
    const sheets = queryOf(2)
    const stop = scanCategorySetsInSlices(sheets, documentOf(), ['a'], vi.fn(), failed, nextTask)
    await step()
    stop()
    await step()
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('a collapsed set', () => {
  it('lists the same rows without its objects while the filters read no use', () => {
    const document = documentOf()
    const sheets = queryOf(1)
    const narrowed = (scanned?: ReadonlySet<string>, query = '') =>
      narrowedCategorySets(categoryPanelSets(sheets, document, scanned), {
        query,
        filters: NO_CATEGORY_FILTERS,
        pageId: null,
      }).map((row) => [row.entry.set.id, row.values.map((value) => value.name), row.noValue])
    for (const query of ['', 'set a', 'x', 'no such', 'value'])
      expect(narrowed(new Set(), query)).toEqual(narrowed(undefined, query))
  })
})

describe('use-estimate-costs', () => {
  const documentOf = (
    types: { id: string; kind: Parameters<typeof defaultMeasurementType>[0] }[],
    markups: { id: string; typeId?: string }[],
  ) =>
    ({
      records: {
        measurementTypes: types.map(({ id, kind }) => ({ ...defaultMeasurementType(kind), id })),
        markups,
      },
    }) as unknown as Pick<PdfDocument, 'records'>

  describe('hasTakeoffObjects', () => {
    it('is true for a markup of any condition, with no pricing anywhere', () => {
      const document = documentOf(
        [{ id: 'slab', kind: 'measure-area' }],
        [{ id: 'a', typeId: 'slab' }],
      )
      expect(hasTakeoffObjects(document)).toBe(true)
    })

    it('is false with conditions but no objects, or objects of no condition', () => {
      expect(hasTakeoffObjects(documentOf([{ id: 'slab', kind: 'measure-area' }], []))).toBe(false)
      expect(
        hasTakeoffObjects(
          documentOf(
            [{ id: 'dim', kind: 'measure-length' }],
            [{ id: 'a', typeId: 'dim' }, { id: 'b' }],
          ),
        ),
      ).toBe(false)
    })
  })
})
