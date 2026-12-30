import { describe, expect, it } from 'vitest'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureRegionGeometry } from '../model/measurement'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { regionFilledArea } from '../model/region'
import { regionOverlapArea } from '../model/region-repair'
import { overlappingAreaIds, subtractAreaMutation } from './area-subtract'
import { PdfHistory, runPdfCommand } from './history'
import { markupHistory, T1, testMarkup } from './test-fixtures'
import { areaOverlapPrompt, type PdfAreaOverlapQuestion } from '../tools/area-overlap'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  type PdfMarkupDraft,
} from '../tools/common'

const SLAB = defaultMeasurementTypeId('measure-area')
const THICK = 'thick'

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

const area = (id: string, typeId: string, loops: { x: number; y: number }[][], pageId = 'page-1') =>
  ({
    ...testMarkup('measure-area', { loops }, id, pageId),
    typeId,
    overrides: {},
  }) as PdfMarkup

function historyWith(markups: PdfMarkup[], fields?: PdfField[]) {
  const document = structuredClone(markupHistory().document)
  if (fields) document.records.fields = fields
  const base = document.records.measurementTypes.find((type) => type.id === SLAB)!
  document.records.measurementTypes.push({ ...structuredClone(base), id: THICK, name: 'Thick' })
  document.records.markups = markups
  return new PdfHistory(document)
}

const loopsOf = (history: ReturnType<typeof historyWith>, id: string) =>
  (history.document.records.markups.find((m) => m.id === id)?.geometry as PdfMeasureRegionGeometry)
    ?.loops

describe('overlappingAreaIds (IL-90)', () => {
  it('names the Areas of other conditions on the page whose fill overlaps', () => {
    const history = historyWith([
      area('slab', SLAB, [rect(0, 0, 100, 100)]),
      area('touching', SLAB, [rect(100, 0, 50, 50)]),
      area('own', THICK, [rect(10, 10, 20, 20)]),
      area('other-page', SLAB, [rect(0, 0, 100, 100)], 'page-2'),
      { ...area('locked', SLAB, [rect(50, 50, 20, 20)]), locked: true },
    ])
    expect(
      overlappingAreaIds(history.document, {
        pageId: 'page-1',
        typeId: THICK,
        loops: [rect(80, 20, 20, 20)],
      }),
    ).toEqual(['slab'])
  })
})

describe('what counts as overlapping (VF-6, item 7)', () => {
  const overlaps = (cut: { x: number; y: number }[]) =>
    overlappingAreaIds(historyWith([area('slab', SLAB, [rect(0, 0, 100, 100)])]).document, {
      pageId: 'page-1',
      typeId: THICK,
      loops: [cut],
    })
  /** A regular octagon of `size` page mm² with its right side in the slab's right border. */
  const octagon = (size: number) => {
    const radius = Math.sqrt(size / (2 * Math.SQRT2))
    return Array.from({ length: 8 }, (_, at) => ({
      x: 100 - radius + radius * Math.cos((Math.PI / 4) * at),
      y: 50 + radius * Math.sin((Math.PI / 4) * at),
    }))
  }

  it('the sliver of band f18c8cc8 against area a437de29 is none', () => {
    const band = [
      { x: 204.91, y: 564.769 },
      { x: 204.76, y: 650.579 },
      { x: 736.473, y: 650.576 },
      { x: 736.473, y: 564.848 },
    ]
    const other = [
      { x: 681.694, y: 231.479 },
      { x: 681.694, y: 564.848 },
      { x: 736.473, y: 564.848 },
      { x: 736.473, y: 231.479 },
    ]
    // Subtraction still reads the sliver: only the question of an overlap ignores it.
    expect(regionOverlapArea([band], [other])).toBeCloseTo(0.22, 1)
    const history = historyWith([area('a437de29', SLAB, [other])])
    expect(
      overlappingAreaIds(history.document, { pageId: 'page-1', typeId: THICK, loops: [band] }),
    ).toEqual([])
  })

  it('a piece over 1 page mm² counts, wide enough at either size', () => {
    expect(overlaps(octagon(1.05))).toEqual(['slab'])
    expect(overlaps(octagon(0.95))).toEqual([])
  })

  it('a piece wider than 0.5 page mm counts, however long', () => {
    expect(overlaps(rect(99.48, 20, 10, 60))).toEqual(['slab'])
    expect(overlaps(rect(99.5, 20, 10, 60))).toEqual([])
  })

  it("the agent's subtractFrom: 'overlapping' leaves a sliver alone", () => {
    const history = historyWith([
      area('slab', SLAB, [rect(0, 0, 100, 100)]),
      area('cut', THICK, [rect(99.9, 20, 10, 60)]),
    ])
    const before = loopsOf(history, 'slab')
    runPdfCommand(history, subtractAreaMutation('cut', 'overlapping', { now: T1 }))
    expect(loopsOf(history, 'slab')).toEqual(before)
  })
})

describe('subtractAreaMutation (IL-90)', () => {
  it('takes the cut out of the overlapping Areas in one step', () => {
    const history = historyWith([
      area('slab', SLAB, [rect(0, 0, 100, 100)]),
      area('cut', THICK, [rect(80, 20, 40, 20)]),
    ])
    let heard: unknown = null
    const result = runPdfCommand(
      history,
      subtractAreaMutation('cut', 'overlapping', { now: T1, onResult: (r) => (heard = r) }),
    )
    expect(result.status).toBe('committed')
    expect(heard).toEqual({ subtracted: ['slab'], removed: [], skipped: [] })
    expect(regionFilledArea(loopsOf(history, 'slab'))).toBeCloseTo(9600, 3)
    expect(history.document.records.markups.find((m) => m.id === 'slab')?.modifiedAt).toBe(T1)
  })

  it('deletes an Area the cut covers whole', () => {
    const history = historyWith([
      area('small', SLAB, [rect(10, 10, 10, 10)]),
      area('cut', THICK, [rect(0, 0, 100, 100)]),
    ])
    runPdfCommand(history, subtractAreaMutation('cut', 'overlapping'))
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['cut'])
  })

  it('refuses named targets that are locked, elsewhere, not Areas or the cut itself', () => {
    const history = historyWith([
      { ...area('locked', SLAB, [rect(0, 0, 100, 100)]), locked: true },
      area('far', SLAB, [rect(0, 0, 50, 50)], 'page-2'),
      area('cut', THICK, [rect(80, 20, 40, 20)]),
    ])
    for (const target of ['locked', 'far', 'cut', 'missing']) {
      const result = runPdfCommand(history, subtractAreaMutation('cut', [target]))
      expect(result.status).toBe('rejected')
    }
  })
})

describe('drawing an Area over another condition’s offers to subtract it (IL-90, app)', () => {
  const draft = (loops: { x: number; y: number }[][]): PdfMarkupDraft =>
    ({
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops },
      style: testMarkup('measure-area', { loops }).style,
      measurement: { typeId: THICK },
    }) as PdfMarkupDraft

  async function commitWith(answer: boolean | null) {
    const history = historyWith([area('slab', SLAB, [rect(0, 0, 100, 100)])])
    const asked: PdfAreaOverlapQuestion[] = []
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
        newId: () => 'new',
        ...(answer === null
          ? {}
          : {
              areaOverlap: async (question: PdfAreaOverlapQuestion) => {
                asked.push(question)
                return answer
              },
            }),
      },
      [draft([rect(80, 20, 40, 20)])],
    )
    return { history, asked, result }
  }

  it('subtracts on Subtract, with the add, as one undo step', async () => {
    const { history, asked, result } = await commitWith(true)
    expect(result.status).toBe('committed')
    expect(asked).toEqual([{ count: 1, conditions: ['Default'] }])
    expect(regionFilledArea(loopsOf(history, 'slab'))).toBeCloseTo(9600, 3)
    history.undo()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['slab'])
    expect(regionFilledArea(loopsOf(history, 'slab'))).toBeCloseTo(10000, 3)
  })

  it('keeps the overlap on Keep overlap, and never asks without the port', async () => {
    const kept = await commitWith(false)
    expect(kept.asked).toHaveLength(1)
    expect(regionFilledArea(loopsOf(kept.history, 'slab'))).toBeCloseTo(10000, 3)
    const silent = await commitWith(null)
    expect(silent.result.status).toBe('committed')
    expect(regionFilledArea(loopsOf(silent.history, 'slab'))).toBeCloseTo(10000, 3)
  })

  it('words the question with the conditions', () => {
    expect(areaOverlapPrompt({ count: 2, conditions: ['Slab 8″'] })).toMatchObject({
      title: 'Overlapping area',
      confirmText: 'Subtract',
      cancelText: 'Keep overlap',
    })
    expect(areaOverlapPrompt({ count: 2, conditions: ['Slab 8″'] }).description).toContain(
      '2 Areas of “Slab 8″”',
    )
  })
})

describe('subtractAreaMutation keeps hole values (HF6)', () => {
  const FIELD = {
    id: 'hole-type',
    name: 'Hole type',
    kind: 'choice' as const,
    order: 0,
    appliesTo: 'holes' as const,
    choices: [
      { id: 'opening', name: 'Opening' },
      { id: 'blockout', name: 'Blockout' },
    ],
  }
  const valuesOf = (history: ReturnType<typeof historyWith>, id: string) => {
    const geometry = history.document.records.markups.find((m) => m.id === id)
      ?.geometry as PdfMeasureAreaGeometry
    return geometry.loops.map((loop, i) => ({
      x: Math.min(...loop.map((p) => p.x)),
      value: geometry.holeFields?.[i]?.['hole-type'] ?? null,
    }))
  }

  it('each hole keeps its own value when the cut merges another hole', () => {
    const slab = area('slab', SLAB, [
      rect(0, 0, 100, 100),
      rect(60, 60, 10, 10),
      rect(10, 10, 10, 10),
    ])
    ;(slab.geometry as PdfMeasureAreaGeometry).holeFields = [
      null,
      null,
      { 'hole-type': 'Blockout' },
    ]
    const history = historyWith([slab, area('cut', THICK, [rect(55, 55, 20, 20)])], [FIELD])
    runPdfCommand(history, subtractAreaMutation('cut', 'overlapping'))
    const values = valuesOf(history, 'slab')
    expect(values).toHaveLength(3)
    expect(values.find((loop) => loop.x === 10)?.value).toBe('Blockout')
    expect(values.find((loop) => loop.x === 55)?.value).toBe(null)
  })

  it('a new hole cut into an Area holds none, the old ones keep theirs', () => {
    const slab = area('slab', SLAB, [rect(0, 0, 100, 100), rect(10, 10, 10, 10)])
    ;(slab.geometry as PdfMeasureAreaGeometry).holeFields = [null, { 'hole-type': 'Opening' }]
    const history = historyWith([slab, area('cut', THICK, [rect(50, 50, 20, 20)])], [FIELD])
    runPdfCommand(history, subtractAreaMutation('cut', 'overlapping'))
    const values = valuesOf(history, 'slab')
    expect(values).toHaveLength(3)
    expect(values.find((loop) => loop.x === 10)?.value).toBe('Opening')
    expect(values.find((loop) => loop.x === 50)?.value).toBe(null)
  })
})
