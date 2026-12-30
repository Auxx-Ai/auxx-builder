import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMeasurementTypeMutation } from '../commands/measurement-types'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import {
  countFromLegend,
  countFromLegendMessage,
  legendConditionFor,
  legendResults,
} from './count-from-legend'
import type { LegendRow } from './legend'
import type { VisualBand, VisualHit, VisualSearchRun } from './model'

function document(): PdfDocument {
  return createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'E.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
    documentId: 'doc',
  })
}

const box = { minX: 0, minY: 0, maxX: 5, maxY: 5 }
const row = (id: string, description: string): LegendRow => ({
  id,
  description,
  boxMm: box,
  descriptionBoxMm: box,
  template: null,
  kind: 'vector',
  tag: null,
})

const hit = (
  pageIndex: number,
  x: number,
  y: number,
  band: VisualBand = 'exact',
  score = 1,
  extra: Partial<VisualHit> = {},
): VisualHit => ({
  id: `doc:${pageIndex}:${x}:${y}`,
  documentId: 'doc',
  pageIndex,
  pose: { x, y, rotation: 0.5, mirrored: false, scale: 1 },
  score,
  band,
  source: 'coverage',
  outlineMm: [],
  ...extra,
})

const runOf = (hits: VisualHit[]): VisualSearchRun => ({
  template: {
    kind: 'vector',
    source: { documentId: 'doc', pageIndex: 0, boxMm: box },
    segments: [],
    arcRadii: [],
    filled: false,
    radiusMm: 2,
    hash: null,
    mirrorHash: null,
    tag: null,
  },
  options: {
    anySize: false,
    sameRotation: false,
    scope: { kind: 'set' },
    countedViewKinds: ['plan', 'rcp'],
  },
  pages: [0, 1, 2].map((pageIndex) => ({
    documentId: 'doc',
    pageIndex,
    hits: hits.filter((h) => h.pageIndex === pageIndex),
    similar: [],
    ms: 1,
  })),
  done: true,
  progress: { done: 3, total: 3 },
})

describe('legendConditionFor', () => {
  it('takes the count condition named as the description, loosely, else a New condition', () => {
    let doc = document()
    const history = new PdfHistory(doc)
    runPdfCommand(history, addMeasurementTypeMutation('measure-count', 'Duplex receptacle'))
    doc = history.document
    expect(legendConditionFor(doc, 'DUPLEX  RECEPTACLE.')).toMatchObject({
      kind: 'existing',
      name: 'Duplex receptacle',
    })
    expect(legendConditionFor(doc, 'FLOOR BOX')).toEqual({ kind: 'new', name: 'FLOOR BOX' })
  })
})

describe('legendResults', () => {
  it('gives a symbol two rows found to the better row and links the two rows', () => {
    const rows = [row('r1', 'DUPLEX'), row('r2', 'JUNCTION BOX'), row('r3', 'GFCI DUPLEX')]
    const runs = [
      runOf([hit(0, 10, 10), hit(0, 50, 50, 'review', 0.8), hit(1, 10, 10)]),
      runOf([hit(0, 200, 200), hit(2, 5, 5, 'exact', 1, { excluded: 'legend' })]),
      runOf([hit(0, 50.4, 50, 'exact', 0.99)]),
    ]
    const { byRow, order } = legendResults(rows, runs)
    expect(byRow.get('r1')).toMatchObject({
      bands: { exact: 2, strong: 0, review: 0 },
      pages: 2,
      sharedWith: ['r3'],
    })
    expect(byRow.get('r3')?.hits.map((h) => h.pose.x)).toEqual([50.4])
    expect(byRow.get('r2')).toMatchObject({ notCounted: 1, pages: 1, sharedWith: [] })
    expect(order).toEqual([['r1', 'r3'], ['r2']])
  })
})

describe('countFromLegend', () => {
  it('writes the New conditions and one count per page and condition in one undo step', () => {
    const history = new PdfHistory(document())
    const before = history.document
    const { mutation, summary } = countFromLegend(
      before,
      [
        {
          condition: { kind: 'new', name: 'DUPLEX' },
          hits: [hit(0, 10, 10), hit(0, 30, 10, 'exact', 1, { mark: 'A' }), hit(2, 10, 10)],
        },
        // Two rows of one description count as one condition; the same place once.
        { condition: { kind: 'new', name: 'duplex' }, hits: [hit(0, 10.5, 10)] },
        {
          condition: { kind: 'new', name: 'FLOOR BOX' },
          hits: [{ ...hit(1, 1, 1), documentId: 'other' }],
        },
      ],
      'Tester',
    )
    expect(summary).toEqual({
      points: 3,
      pages: 2,
      alreadyCounted: 1,
      elsewhere: 1,
      newConditions: 1,
    })
    runPdfCommand(history, mutation!)
    const after = history.document
    const type = after.records.measurementTypes.find((t) => t.name === 'DUPLEX')!
    const counts = after.records.markups.filter((m) => m.kind === 'measure-count')
    expect(counts).toHaveLength(2)
    expect(counts.every((m) => m.typeId === type.id)).toBe(true)
    const first = counts.find((m) => m.pageId === after.pages[0].id)!
    expect(first.kind === 'measure-count' && first.geometry).toEqual({
      points: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
      ],
      rotations: [0.5, 0.5],
      marks: ['', 'A'],
    })
    expect(history.undo()?.records.markups).toEqual(before.records.markups)
    expect(countFromLegendMessage(summary)).toBe(
      'Counted 3 on 2 sheets (1 already counted, 1 on other PDFs of the set not counted here).',
    )
  })

  it('leaves out points an existing condition already has on the page', () => {
    const history = new PdfHistory(document())
    const first = countFromLegend(
      history.document,
      [{ condition: { kind: 'new', name: 'Smoke detector' }, hits: [hit(0, 10, 10)] }],
      'Tester',
    )
    runPdfCommand(history, first.mutation!)
    const condition = legendConditionFor(history.document, 'SMOKE DETECTOR')
    expect(condition.kind).toBe('existing')
    const again = countFromLegend(
      history.document,
      [{ condition, hits: [hit(0, 10.2, 10), hit(0, 40, 10)] }],
      'Tester',
    )
    expect(again.summary).toMatchObject({ points: 1, alreadyCounted: 1, newConditions: 0 })
    const none = countFromLegend(history.document, [{ condition, hits: [hit(0, 10, 10)] }], 'T')
    expect(none.mutation).toBeNull()
    expect(countFromLegendMessage(none.summary)).toBe('Nothing new to count (1 already counted).')
  })
})
