import { describe, expect, it } from 'vitest'
import { measurementFieldStates } from '../inspector/measurement-fields'
import { paperBand } from '../measure/band'
import { measureValue } from '../measure/scale'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfBandJustification } from '../model/measurement-type'
import {
  MEASUREMENT_JUSTIFICATION_FIELD,
  resolvePdfSelectionBar,
  pdfSelectionBarWrite,
} from '../selection-bar/resolve'
import { withJustificationIcons } from '../selection-bar/justification-icons'
import { PdfHistory, runPdfCommand } from './history'
import {
  JUSTIFICATION_NOT_BAND_MESSAGE,
  resetMeasurementsToTypeMutation,
  setMeasurementsJustificationMutation,
} from './measurement-types'
import { addConditionMutation } from './takeoff'
import { markupHistory, T0, T1 } from './test-fixtures'

let n = 0
const id = () => `j-${++n}`
const at = { now: T1 }

/** A path with a right-angle and a sharp corner (paper mm). */
const PATH: PdfMeasureVertex[] = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 60, y: 40 },
]

/** An L path with an arc on its last leg (paper mm). */
const ARC_PATH: PdfMeasureVertex[] = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110, bulge: 0.3 },
  { x: 60, y: 150 },
]

/**
 * A history on a 1/4″ = 1′-0″ page (ratio 48) with a Wall band condition (8″, Center), a Line
 * condition, and Linear measurements: `a` and `b` on the band (`b` Left of its own), `c` a Line.
 */
function fixture(path: PdfMeasureVertex[] = PATH) {
  const setup = markupHistory()
  const typeIds: string[] = []
  for (const values of [
    { drawAs: 'band' as const, thicknessMm: 203.2, quantities: { heightMm: 2438.4 } },
    { drawAs: 'line' as const },
  ])
    expect(
      runPdfCommand(
        setup,
        addConditionMutation(
          { kind: 'measure-polylength', name: `C${typeIds.length}`, folderId: null, values },
          { onAdded: (added) => typeIds.push(added) },
        ),
      ).status,
    ).toBe('committed')
  const document = structuredClone(setup.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  const add = (typeId: string, own?: PdfBandJustification) => {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        typeId,
        geometry: { points: structuredClone(path) },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMeasurementMarkup
    if (own) markup.overrides.justification = own
    document.records.markups.push(markup as PdfMarkup)
    return markup.id
  }
  const ids = { a: add(typeIds[0]), b: add(typeIds[0], 'left'), c: add(typeIds[1]) }
  return { history: new PdfHistory(document), ids }
}

const markupOf = (history: PdfHistory, markupId: string) =>
  history.document.records.markups.find((m) => m.id === markupId) as PdfMeasurementMarkup & {
    geometry: { points: PdfMeasureVertex[] }
  }

/** The band's faces and quantities, to compare before and after. */
function snapshot(history: PdfHistory, markupId: string) {
  const markup = markupOf(history, markupId)
  const band = paperBand(history.document, markup)!
  return {
    left: band.leftFace,
    right: band.rightFace,
    quantities: measureValue(history.document, markup).quantities!,
  }
}

/** `tolerance`: paper mm the faces may move (exact on straight paths). */
function expectSameBand(
  a: ReturnType<typeof snapshot>,
  b: ReturnType<typeof snapshot>,
  tolerance = 1e-9,
) {
  for (const [p, q] of [
    [a.left, b.left],
    [a.right, b.right],
  ]) {
    expect(q).toHaveLength(p.length)
    p.forEach((vertex, i) => {
      expect(Math.abs(q[i].x - vertex.x)).toBeLessThan(tolerance)
      expect(Math.abs(q[i].y - vertex.y)).toBeLessThan(tolerance)
      expect(q[i].bulge ?? 0).toBeCloseTo(vertex.bulge ?? 0, 9)
    })
  }
  for (const key of ['lengthMm', 'planAreaMm2', 'wallAreaMm2', 'volumeMm3'] as const) {
    const before = a.quantities[key] as number
    expect(Math.abs((b.quantities[key] as number) - before)).toBeLessThanOrEqual(
      Math.max(1e-6, before * (tolerance > 1e-6 ? 1e-3 : 1e-12)),
    )
  }
}

describe('justification of placed bands (LJ-3, J6)', () => {
  it('keeps the band and its quantities and moves the path, in one undo step', () => {
    const { history, ids } = fixture()
    const before = snapshot(history, ids.a)
    for (const justification of ['left', 'right', 'center'] as const) {
      const result = runPdfCommand(
        history,
        setMeasurementsJustificationMutation([ids.a], justification, at),
      )
      expect(result.status).toBe('committed')
      const markup = markupOf(history, ids.a)
      expect(markup.overrides.justification).toBe(justification)
      expect(paperBand(history.document, markup)!.justification).toBe(justification)
      expectSameBand(before, snapshot(history, ids.a))
    }
    // Left: the path is the band's left face.
    runPdfCommand(history, setMeasurementsJustificationMutation([ids.a], 'left', at))
    const moved = markupOf(history, ids.a).geometry.points
    expect(moved[0].y).toBeCloseTo(10 + 203.2 / 48 / 2, 9)
    expect(markupOf(history, ids.a).modifiedAt).toBe(T1)
    history.undo()
    expect(markupOf(history, ids.a).overrides.justification).toBe('center')
    history.undo()
    history.undo()
    history.undo()
    expect(markupOf(history, ids.a).overrides.justification).toBeUndefined()
    expect(markupOf(history, ids.a).geometry.points).toEqual(PATH)
  })

  it('keeps a band with an arc in place within the miter approximation of its faces', () => {
    const { history, ids } = fixture(ARC_PATH)
    const before = snapshot(history, ids.a)
    for (const justification of ['left', 'right', 'center'] as const) {
      runPdfCommand(history, setMeasurementsJustificationMutation([ids.a], justification, at))
      expect(paperBand(history.document, markupOf(history, ids.a))!.justification).toBe(
        justification,
      )
      // The face vertex where a straight leg meets the arc is a miter of tangents, not a point on
      // the concentric arc, so each change moves it by up to about 0.01 paper mm.
      expectSameBand(before, snapshot(history, ids.a), 0.05)
    }
  })

  it('moves each band of a mixed selection by its own band', () => {
    const { history, ids } = fixture()
    const a = snapshot(history, ids.a)
    const b = snapshot(history, ids.b)
    expect(
      runPdfCommand(history, setMeasurementsJustificationMutation([ids.a, ids.b], 'right', at))
        .status,
    ).toBe('committed')
    expectSameBand(a, snapshot(history, ids.a))
    expectSameBand(b, snapshot(history, ids.b))
  })

  it('resets to the condition’s value with the path moved back', () => {
    const { history, ids } = fixture()
    const before = snapshot(history, ids.b)
    expect(
      runPdfCommand(history, resetMeasurementsToTypeMutation([ids.b], ['justification'], at))
        .status,
    ).toBe('committed')
    const markup = markupOf(history, ids.b)
    expect(markup.overrides.justification).toBeUndefined()
    expect(paperBand(history.document, markup)!.justification).toBe('center')
    expectSameBand(before, snapshot(history, ids.b))
    // Clearing by the command (null) does the same; Reset to type of all fields too.
    const { history: other, ids: more } = fixture()
    runPdfCommand(other, setMeasurementsJustificationMutation([more.b], null, at))
    expectSameBand(before, snapshot(other, more.b))
    const { history: third, ids: last } = fixture()
    runPdfCommand(third, resetMeasurementsToTypeMutation([last.b], 'all', at))
    expect(markupOf(third, last.b).overrides.justification).toBeUndefined()
    expectSameBand(before, snapshot(third, last.b))
  })

  it('refuses a Linear drawn as a line, alone or in a selection', () => {
    const { history, ids } = fixture()
    for (const selection of [[ids.c], [ids.a, ids.c]]) {
      const result = runPdfCommand(
        history,
        setMeasurementsJustificationMutation(selection, 'left', at),
      )
      expect(result.status).not.toBe('committed')
      expect(JSON.stringify(result)).toContain(JUSTIFICATION_NOT_BAND_MESSAGE)
    }
    expect(markupOf(history, ids.a).geometry.points).toEqual(PATH)
  })

  it('shows Justification with its override mark in the Inspector and the selection bar', () => {
    const { history, ids } = fixture()
    const document = history.document
    const markups = [ids.a, ids.b, ids.c].map((markupId) => markupOf(history, markupId))
    const fields = measurementFieldStates(document, markups)!
    expect(fields.justification).toMatchObject({ mixed: true, overridden: 'some' })
    expect(fields.bandIds).toEqual([ids.a, ids.b])
    expect(measurementFieldStates(document, [markups[2]])!.justification).toBeNull()

    const bar = resolvePdfSelectionBar(document, [ids.a])!
    expect(
      bar.fields.find((f) => 'field' in f && f.field === MEASUREMENT_JUSTIFICATION_FIELD),
    ).toMatchObject({
      value: 'center',
    })
    const drawn = withJustificationIcons(bar.fields).find(
      (f) => 'field' in f && f.field === MEASUREMENT_JUSTIFICATION_FIELD,
    )
    expect(drawn?.kind === 'choice' && drawn.options.every((option) => option.icon)).toBe(true)
    const write = pdfSelectionBarWrite(document, [ids.a], MEASUREMENT_JUSTIFICATION_FIELD, 'left')
    expect(write).not.toBeNull()
    expect(runPdfCommand(history, write!).status).toBe('committed')
    expect(markupOf(history, ids.a).overrides.justification).toBe('left')
  })
})

describe('a placed band of mixed justifications (pdf-drawing-step-back.md, B16)', () => {
  /** Left on the first segment and Right on the second; the third follows the item. */
  const MIXED: PdfMeasureVertex[] = PATH.map((point, index) => ({
    ...point,
    ...(index < 2 ? { justification: index ? ('right' as const) : ('left' as const) } : {}),
  }))
  /** Every segment saves `justification`. */
  const uniform = (justification: PdfBandJustification): PdfMeasureVertex[] =>
    PATH.map((point, index) => (index < PATH.length - 1 ? { ...point, justification } : point))
  const mixedFixture = () => fixture(MIXED)
  const barField = (history: PdfHistory, markupId: string) =>
    resolvePdfSelectionBar(history.document, [markupId])!.fields.find(
      (f) => 'field' in f && f.field === MEASUREMENT_JUSTIFICATION_FIELD,
    )

  it('shows Mixed in the Inspector and the selection bar, overridden', () => {
    const { history, ids } = mixedFixture()
    const fields = measurementFieldStates(history.document, [markupOf(history, ids.a)])!
    expect(fields.justification).toMatchObject({ mixed: true, overridden: 'all' })
    expect(fields.justification!.value).toBeUndefined()
    expect(fields.anyOverridden).toBe(true)
    expect(barField(history, ids.a)).toMatchObject({ value: '', mixed: true })
    // A band whose segments all save the same value shows that value, not the item's.
    const { history: same, ids: more } = fixture(uniform('right'))
    expect(
      measurementFieldStates(same.document, [markupOf(same, more.a)])!.justification,
    ).toMatchObject({ value: 'right', mixed: false, overridden: 'all' })
    expect(barField(same, more.a)).toMatchObject({ value: 'right' })
  })

  it('sets every segment: the path stays, the vertex values go, in one undo step', () => {
    for (const justification of ['left', 'center', 'right', null] as const) {
      const { history, ids } = mixedFixture()
      const before = structuredClone(markupOf(history, ids.a).geometry.points)
      expect(paperBand(history.document, markupOf(history, ids.a))!.mixed).toBe(true)
      expect(
        runPdfCommand(history, setMeasurementsJustificationMutation([ids.a], justification, at))
          .status,
      ).toBe('committed')
      const markup = markupOf(history, ids.a)
      expect(markup.geometry.points).toEqual(PATH)
      expect(markup.geometry.points.some((point) => 'justification' in point)).toBe(false)
      expect(markup.overrides.justification).toBe(justification ?? undefined)
      const band = paperBand(history.document, markup)!
      expect(band.mixed).toBe(false)
      expect(band.justification).toBe(justification ?? 'center')
      expect(measurementFieldStates(history.document, [markup])!.justification).toMatchObject({
        value: justification ?? 'center',
        mixed: false,
      })
      expect(markup.modifiedAt).toBe(T1)
      history.undo()
      expect(markupOf(history, ids.a).geometry.points).toEqual(before)
      expect(markupOf(history, ids.a).overrides.justification).toBeUndefined()
    }
  })

  it('Reset to type clears the segments’ values as the command does', () => {
    const { history, ids } = mixedFixture()
    expect(
      runPdfCommand(history, resetMeasurementsToTypeMutation([ids.a], ['justification'], at))
        .status,
    ).toBe('committed')
    expect(markupOf(history, ids.a).geometry.points).toEqual(PATH)
    expect(paperBand(history.document, markupOf(history, ids.a))!.mixed).toBe(false)
    const { history: other, ids: more } = mixedFixture()
    runPdfCommand(other, resetMeasurementsToTypeMutation([more.a], 'all', at))
    expect(JSON.stringify(markupOf(other, more.a).geometry)).not.toContain('justification')
  })

  it('moves the path of a band whose segments all save one value, as J6', () => {
    const { history, ids } = fixture(uniform('left'))
    const before = snapshot(history, ids.a)
    runPdfCommand(history, setMeasurementsJustificationMutation([ids.a], 'right', at))
    const markup = markupOf(history, ids.a)
    expect(JSON.stringify(markup.geometry)).not.toContain('justification')
    expect(markup.geometry.points).not.toEqual(PATH)
    expectSameBand(before, snapshot(history, ids.a))
  })
})
