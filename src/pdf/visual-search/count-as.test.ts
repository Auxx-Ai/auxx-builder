import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { markupHistory, T0, testId } from '../commands/test-fixtures'
import type { PdfMeasureCountGeometry } from '../model/measurement'
import { type CountAsInput, type CountAsReport, countAsMessage, countAsMutation } from './count-as'
import type { VisualHit, VisualTemplate } from './model'
import { defaultVisualSearchOptions } from './options'

const hit = (x: number, y: number, pageIndex = 0, mark?: string, rotation = 0): VisualHit => ({
  id: `doc-1:${pageIndex}:${x}:${y}`,
  documentId: 'doc-1',
  pageIndex,
  pose: { x, y, rotation, mirrored: false, scale: 1 },
  score: 1,
  band: 'exact',
  source: 'hash',
  outlineMm: [],
  ...(mark !== undefined ? { mark } : {}),
})

const pageIdOf = (h: VisualHit) =>
  h.pageIndex === 0 ? 'page-1' : h.pageIndex === 1 ? 'page-2' : null

function countAs(history: ReturnType<typeof markupHistory>, input: Partial<CountAsInput>) {
  let report: CountAsReport | null = null
  const result = runPdfCommand(
    history,
    countAsMutation(
      {
        hits: [],
        pageIdOf,
        condition: { kind: 'new', name: 'Duplex receptacle' },
        marks: 'per-mark',
        author: 'Ann',
        now: T0,
        newId: testId,
        ...input,
      },
      (written) => {
        report = written
      },
    ),
  )
  return {
    error: result.status === 'rejected' ? result.errors[0] : null,
    report: report as CountAsReport | null,
  }
}

const counts = (history: ReturnType<typeof markupHistory>) =>
  history.document.records.markups.filter((m) => m.kind === 'measure-count')
const typeName = (history: ReturnType<typeof markupHistory>, typeId: string) =>
  history.document.records.measurementTypes.find((t) => t.id === typeId)?.name

describe('Count as (P11)', () => {
  it('writes one count per page, points at the pose with rotations, in one undo step', () => {
    const history = markupHistory()
    const before = history.document.records.measurementTypes.length
    const { error, report } = countAs(history, {
      hits: [hit(10, 10, 0, undefined, 1), hit(50, 50), hit(20, 20, 1)],
    })
    expect(error).toBeNull()
    expect(report).toMatchObject({ counted: 3, sheets: 2, alreadyCounted: 0 })
    expect(countAsMessage(report!)).toBe('Counted 3 on 2 sheets')
    const written = counts(history)
    expect(written.map((m) => m.pageId)).toEqual(['page-1', 'page-2'])
    const geometry = written[0].geometry as PdfMeasureCountGeometry
    expect(geometry.points).toEqual([
      { x: 10, y: 10 },
      { x: 50, y: 50 },
    ])
    expect(geometry.rotations).toEqual([1, 0])
    expect(geometry.marks).toBeUndefined()
    const typeId = (written[0] as { typeId: string }).typeId
    expect(typeName(history, typeId)).toBe('Duplex receptacle')
    expect(history.document.records.measurementTypes).toHaveLength(before + 1)
    // One step: Undo removes the condition and every point.
    history.undo()
    expect(counts(history)).toHaveLength(0)
    expect(history.document.records.measurementTypes).toHaveLength(before)
  })

  it('leaves out hits already counted, and running twice adds nothing', () => {
    const history = markupHistory()
    const hits = [hit(10, 10), hit(60, 60)]
    expect(countAs(history, { hits }).error).toBeNull()
    const typeId = (counts(history)[0] as { typeId: string }).typeId
    const again = countAs(history, {
      hits: [...hits, hit(10.5, 10), hit(90, 90)],
      condition: { kind: 'existing', typeId },
    })
    expect(again.report).toMatchObject({ counted: 1, alreadyCounted: 3 })
    expect(again.report?.alreadyHitIds).toHaveLength(3)
    const third = countAs(history, { hits, condition: { kind: 'existing', typeId } })
    expect(third.error).toBe('Nothing new to count: 2 already counted')
    expect(counts(history)).toHaveLength(2)
  })

  it('splits tagged hits into a condition per tag (SSR-D8), or keeps one with marks', () => {
    const history = markupHistory()
    const hits = [hit(10, 10, 0, 'D1'), hit(30, 30, 0, 'D2'), hit(50, 50, 0, 'D1'), hit(70, 70)]
    const { report } = countAs(history, { hits, condition: { kind: 'new', name: 'Door' } })
    expect(report?.conditions.map((c) => c.name)).toEqual(['Door D1', 'Door D2', 'Door'])
    const byName = new Map(
      counts(history).map((m) => [typeName(history, (m as { typeId: string }).typeId), m]),
    )
    expect((byName.get('Door D1')!.geometry as PdfMeasureCountGeometry).marks).toEqual(['D1', 'D1'])
    // An existing condition: the per-tag conditions are copies of it, reused by name.
    const other = markupHistory()
    const base = other.document.records.measurementTypes.find((t) => t.kind === 'measure-count')!
    countAs(other, {
      hits: [hit(10, 10, 0, 'D1')],
      condition: { kind: 'existing', typeId: base.id },
    })
    countAs(other, {
      hits: [hit(40, 40, 0, 'D1')],
      condition: { kind: 'existing', typeId: base.id },
    })
    const names = other.document.records.measurementTypes.map((t) => t.name)
    expect(names.filter((n) => n === `${base.name} D1`)).toHaveLength(1)
    // One condition with marks.
    const one = markupHistory()
    countAs(one, { hits, condition: { kind: 'new', name: 'Door' }, marks: 'with-marks' })
    expect(counts(one)).toHaveLength(1)
    expect((counts(one)[0].geometry as PdfMeasureCountGeometry).marks).toEqual([
      'D1',
      'D2',
      'D1',
      '',
    ])
  })

  it('sizes a new condition from the footprint, and refuses hits off the document', () => {
    const history = markupHistory()
    countAs(history, {
      hits: [hit(10, 10)],
      condition: { kind: 'new', name: 'Pad', footprint: { shape: 'round', diameterMm: 600 } },
    })
    const typeId = (counts(history)[0] as { typeId: string }).typeId
    const type = history.document.records.measurementTypes.find((t) => t.id === typeId)
    expect(type).toMatchObject({ countShape: 'round', countDiameterMm: 600 })
    expect(countAs(markupHistory(), { hits: [hit(10, 10, 7)] }).error).toBe(
      'None of the hits is on a page of this PDF.',
    )
  })

  it('saves the search with its counts in the same step (SSR-5), and adds to it later', () => {
    const history = markupHistory()
    const template: VisualTemplate = {
      kind: 'vector',
      source: { documentId: 'doc-1', pageIndex: 0, boxMm: { minX: 0, minY: 0, maxX: 4, maxY: 4 } },
      originMm: { x: 2, y: 2 },
      segments: [-1, 0, 1, 0],
      widths: [Number.NaN],
      arcRadii: [],
      filled: false,
      radiusMm: 1,
      hash: null,
      mirrorHash: null,
      tag: null,
    }
    const save = {
      template,
      options: defaultVisualSearchOptions(),
      rejected: [hit(90, 90)],
      searchedPages: [{ documentId: 'doc-1', pageId: 'page-1' }],
    }
    const first = countAs(history, { hits: [hit(10, 10), hit(30, 30)], save })
    const id = first.report?.searchId
    expect(id).toBeTruthy()
    expect(counts(history).every((m) => (m as { searchId?: string }).searchId === id)).toBe(true)
    const saved = history.document.records.visualSearches ?? []
    expect(saved).toHaveLength(1)
    expect(saved[0].template.widths).toEqual([-1])
    expect(saved[0].searched[0].points).toHaveLength(4)
    expect(saved[0].decisions).toHaveLength(1)
    // Undo takes the counts and the saved search back together.
    history.undo()
    expect(history.document.records.visualSearches ?? []).toHaveLength(0)
    history.redo()
    // A later Count as of the same search adds to it.
    countAs(history, { hits: [hit(50, 50)], save: { ...save, id, extend: true } })
    const after = history.document.records.visualSearches ?? []
    expect(after).toHaveLength(1)
    expect(after[0].searched[0].points).toHaveLength(6)
  })
})
