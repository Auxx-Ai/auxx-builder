import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementKind } from '../model/measurement'
import {
  defaultMeasurementTypeId,
  MEASUREMENT_SYSTEM_DEFAULTS,
  type PdfMeasurementOverrides,
} from '../model/measurement-type'
import { type PdfHistory, runPdfCommand } from './history'
import {
  addPdfMeasurementType,
  deleteMeasurementTypesMutation,
  duplicateMeasurementTypesMutation,
  deletableMeasurementTypeIds,
  LAST_TYPE_DELETE_MESSAGE,
  deletePdfMeasurementType,
  makeMeasurementTypeFromSelectionMutation,
  otherMeasurementTypeFollowers,
  updateMeasurementTypeFromSelectionMutation,
  duplicatePdfMeasurementType,
  editPdfMeasurementType,
  measurementTypeDeleteRefusal,
  renamePdfMeasurementType,
  resetPdfMeasurementsToType,
  resolveMeasurementChain,
  setMeasurementOverridesMutation,
  setMeasurementsTypeMutation,
  TYPE_IN_USE_MESSAGE,
} from './measurement-types'
import { measurementTypeTree } from '../measure/type-fields'
import { CONDITION_SWATCHES } from '../takeoff/swatches'
import { fileSheetQuery } from '../store/file-query'
import { markupHistory, T0, T1, testId, testLine } from './test-fixtures'

const at = { now: T1, newId: testId }
const LENGTH = 'measure-length' as const
const AREA = 'measure-area' as const

function measurement(
  history: PdfHistory,
  kind: PdfMeasurementKind,
  id: string,
  options: { typeId?: string; overrides?: PdfMeasurementOverrides; label?: string } = {},
): PdfMeasurementMarkup {
  const geometry =
    kind === AREA
      ? {
          loops: [
            [
              { x: 10, y: 10 },
              { x: 60, y: 10 },
              { x: 60, y: 60 },
            ],
          ],
        }
      : { a: { x: 10, y: 10 }, b: { x: 60, y: 10 }, offsetMm: 5 }
  return createMeasurementMarkup(
    history.document,
    { kind, pageId: 'page-1', geometry, author: 'Ann', at: T0, ...options } as never,
    () => id,
  ) as PdfMeasurementMarkup
}

/** A history holding the measurements `build` returns (added through the document's types). */
function historyWith(build: (history: PdfHistory) => PdfMarkup[]): PdfHistory {
  const seed = markupHistory()
  return markupHistory(build(seed))
}

const find = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as PdfMeasurementMarkup

function expectRefused(history: PdfHistory, run: () => { status: string }) {
  const before = structuredClone(history.document)
  expect(run().status).toBe('rejected')
  expect(history.document).toEqual(before)
}

describe('the chain', () => {
  it('resolves system defaults, then the type, then the measurement’s own values', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a'),
      measurement(h, LENGTH, 'b', {
        overrides: { style: { strokeColor: '#0000ff' }, quantities: { heightMm: 2400 } },
        label: 'Wall',
      }),
    ])
    const plain = resolveMeasurementChain(history.document, find(history, 'a'))
    expect(plain.subject).toBe('Length')
    expect(plain.lineEnds).toBe(MEASUREMENT_SYSTEM_DEFAULTS.lineEnds)
    expect(plain.labelText).toBe('[value]')
    expect(plain.quantities).toEqual({ wastePercent: 0 })
    expect([...plain.overridden]).toEqual([])

    const own = resolveMeasurementChain(history.document, find(history, 'b'))
    expect(own.style.strokeColor).toBe('#0000ff')
    expect(own.style.lineWidthMm).toBe(plain.style.lineWidthMm)
    expect(own.quantities).toMatchObject({ heightMm: 2400, wastePercent: 0 })
    // The own label.
    expect(own.labelText).toBe('Wall')
    expect([...own.overridden].sort()).toEqual(
      ['labelText', 'quantities.heightMm', 'style.strokeColor'].sort(),
    )
  })

  it('gives counts their symbol and perimeters includeCutouts from the chain', () => {
    const history = markupHistory()
    const count = resolveMeasurementChain(history.document, {
      ...measurement(history, LENGTH, 'x'),
      kind: 'measure-count',
      typeId: defaultMeasurementTypeId('measure-count'),
    } as never)
    expect(count.countSymbol).toBe('circle')
    expect(count.countSizeMm).toBe(MEASUREMENT_SYSTEM_DEFAULTS.countSizeMm)
  })
})

describe('type commands', () => {
  it('starts a new type of a kind that is not takeoff on the next unused swatch (TD19)', () => {
    const history = markupHistory()
    const typeOf = (id: string | null) =>
      history.document.records.measurementTypes.find((t) => t.id === id)!
    const a = typeOf(addPdfMeasurementType(history, LENGTH, 'A', at).typeId)
    const b = typeOf(addPdfMeasurementType(history, LENGTH, 'B', at).typeId)
    expect([a.style.strokeColor, a.textColor]).toEqual([
      CONDITION_SWATCHES[0].stroke,
      CONDITION_SWATCHES[0].text,
    ])
    expect(a.style.fillColor).toBeNull()
    expect(b.style.strokeColor).toBe(CONDITION_SWATCHES[1].stroke)
    // A condition added here keeps the system colors (the Condition dialog gives its swatch).
    const area = typeOf(addPdfMeasurementType(history, AREA, 'Slab', at).typeId)
    expect(area.style.strokeColor).toBe(MEASUREMENT_SYSTEM_DEFAULTS.textColor)
  })

  it('adds, duplicates and renames types with names unique per kind', () => {
    const history = markupHistory()
    const added = addPdfMeasurementType(history, LENGTH, 'Wall length', at)
    expect(added.result.status).toBe('committed')
    const copy = duplicatePdfMeasurementType(
      history,
      defaultMeasurementTypeId(LENGTH),
      undefined,
      at,
    )
    const types = history.document.records.measurementTypes
    expect(types.find((t) => t.id === copy.typeId)?.name).toBe('Default 2')
    expectRefused(history, () => renamePdfMeasurementType(history, copy.typeId!, ' wall LENGTH '))
    // Another kind may use the same name.
    expect(addPdfMeasurementType(history, AREA, 'Wall length', at).result.status).toBe('committed')
    expect(renamePdfMeasurementType(history, copy.typeId!, 'Partition').status).toBe('committed')
  })

  it('a type edit reaches every follower in one step, but not values they set themselves', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a'),
      measurement(h, LENGTH, 'b', { overrides: { style: { strokeColor: '#0000ff' } } }),
      measurement(h, AREA, 'c'),
      testLine('line'),
    ])
    const typeId = defaultMeasurementTypeId(LENGTH)
    const result = editPdfMeasurementType(
      history,
      typeId,
      { subject: 'Wall', style: { strokeColor: '#00ff00', lineWidthMm: 1 } },
      at,
    )
    expect(result.status).toBe('committed')
    expect(find(history, 'a').subject).toBe('Wall')
    expect(find(history, 'a').style.strokeColor).toBe('#00ff00')
    expect(find(history, 'a').modifiedAt).toBe(T1)
    expect(find(history, 'b').subject).toBe('Wall')
    expect(find(history, 'b').style).toMatchObject({ strokeColor: '#0000ff', lineWidthMm: 1 })
    // Another kind's measurement and plain markups are untouched.
    expect(find(history, 'c').subject).toBe('Area')
    expect(find(history, 'c').modifiedAt).toBe(T0)
    history.undo()
    expect(find(history, 'a').subject).toBe('Length')
    expect(history.document.records.measurementTypes.find((t) => t.id === typeId)?.subject).toBe(
      'Length',
    )
  })

  it('clears optional type values with null and refuses values the kind does not take', () => {
    const history = markupHistory()
    const typeId = defaultMeasurementTypeId(AREA)
    editPdfMeasurementType(history, typeId, { quantities: { depthMm: 100 }, label: 'Slab' })
    editPdfMeasurementType(history, typeId, { quantities: { depthMm: null }, label: null })
    const type = history.document.records.measurementTypes.find((t) => t.id === typeId)
    expect(type?.quantities).toEqual({})
    expect(type?.labelText).toBeUndefined()
    expectRefused(history, () => editPdfMeasurementType(history, typeId, { lineEnds: 'tick' }))
    expectRefused(history, () => editPdfMeasurementType(history, typeId, { textSizePt: null }))
  })

  it('sets and clears a Length type’s Snap distance, refused on other kinds and values', () => {
    const history = markupHistory()
    const typeId = defaultMeasurementTypeId(LENGTH)
    const type = () => history.document.records.measurementTypes.find((t) => t.id === typeId)
    editPdfMeasurementType(history, typeId, { snapDistanceMm: 10 })
    expect(type()?.snapDistanceMm).toBe(10)
    editPdfMeasurementType(history, typeId, { snapDistanceMm: null })
    expect(type()).not.toHaveProperty('snapDistanceMm')
    expectRefused(history, () => editPdfMeasurementType(history, typeId, { snapDistanceMm: 0 }))
    const area = defaultMeasurementTypeId(AREA)
    expectRefused(history, () => editPdfMeasurementType(history, area, { snapDistanceMm: 7 }))
  })

  it('refuses the last type of a kind or a type in use, and deletes an unused one', () => {
    const history = markupHistory()
    const used = addPdfMeasurementType(history, LENGTH, 'Used', at).typeId!
    const unused = addPdfMeasurementType(history, LENGTH, 'Unused', at).typeId!
    runPdfCommand(history, (candidate) => {
      candidate.records.markups.push(measurement(history, LENGTH, 'm', { typeId: used }))
    })
    const areaDefault = defaultMeasurementTypeId(AREA)
    const objects = (id: string) =>
      fileSheetQuery(history.document).usage({ kind: 'condition', id }).markupIds.length
    expect(measurementTypeDeleteRefusal(history.document, areaDefault, objects(areaDefault))).toBe(
      LAST_TYPE_DELETE_MESSAGE,
    )
    expect(objects(used)).toBe(1)
    expect(measurementTypeDeleteRefusal(history.document, used, objects(used))).toBe(
      TYPE_IN_USE_MESSAGE,
    )
    expect(measurementTypeDeleteRefusal(history.document, unused, objects(unused))).toBeNull()
    expectRefused(history, () => deletePdfMeasurementType(history, areaDefault))
    expectRefused(history, () => deletePdfMeasurementType(history, used))
    expect(deletePdfMeasurementType(history, unused).status).toBe('committed')
    expect(history.document.records.measurementTypes.some((t) => t.id === unused)).toBe(false)
    // The Default goes like any other type while another of its kind remains.
    const lengthDefault = defaultMeasurementTypeId(LENGTH)
    expect(deletePdfMeasurementType(history, lengthDefault).status).toBe('committed')
    expect(measurement(history, LENGTH, 'n')).toMatchObject({ typeId: used })
  })

  it('keeps one type of every kind when several are deleted together', () => {
    const history = markupHistory()
    const extra = addPdfMeasurementType(history, AREA, 'Extra', at).typeId!
    const areaDefault = defaultMeasurementTypeId(AREA)
    expect(deletableMeasurementTypeIds(history.document, [areaDefault, extra], () => 0)).toEqual([
      areaDefault,
    ])
    // A type in use is not deletable; the other of its kind is.
    expect(
      deletableMeasurementTypeIds(history.document, [areaDefault, extra], (id) =>
        id === extra ? 2 : 0,
      ),
    ).toEqual([areaDefault])
    expect(
      deletableMeasurementTypeIds(history.document, [extra, areaDefault], (id) =>
        id === extra ? 2 : 0,
      ),
    ).toEqual([areaDefault])
  })
})

describe('measurement commands', () => {
  it('sets own values and resets them to the type per field and all at once', () => {
    const history = historyWith((h) => [measurement(h, LENGTH, 'a')])
    runPdfCommand(
      history,
      setMeasurementOverridesMutation(
        ['a'],
        { subject: 'Mine', style: { strokeColor: '#0000ff' }, label: 'Wall', textSizePt: 14 },
        at,
      ),
    )
    let saved = find(history, 'a')
    expect(saved.subject).toBe('Mine')
    expect(saved.style.strokeColor).toBe('#0000ff')
    // The own label; without the value, with its stale reference (LB4).
    expect(saved.labelText).toBe('Wall')
    expect(saved.labelReference).toBeDefined()
    expect(saved.overrides).toEqual({
      subject: 'Mine',
      style: { strokeColor: '#0000ff' },
      textSizePt: 14,
    })

    resetPdfMeasurementsToType(history, ['a'], ['style.strokeColor', 'labelText'], at)
    saved = find(history, 'a')
    expect(saved.style.strokeColor).toBe('#ff0000')
    expect(saved.labelText).toBeUndefined()
    expect(saved.labelReference).toBeUndefined()
    expect(saved.overrides).toEqual({ subject: 'Mine', textSizePt: 14 })

    resetPdfMeasurementsToType(history, ['a'], 'all', at)
    saved = find(history, 'a')
    expect(saved.subject).toBe('Length')
    expect(saved.overrides).toEqual({})
  })

  it('switches type within the kind, keeps own values and refuses another kind’s type', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a', { overrides: { style: { opacity: 0.25 } } }),
    ])
    const wall = addPdfMeasurementType(history, LENGTH, 'Wall', at).typeId!
    editPdfMeasurementType(history, wall, { subject: 'Wall', style: { strokeColor: '#00ff00' } })
    runPdfCommand(history, setMeasurementsTypeMutation(['a'], wall, at))
    const saved = find(history, 'a')
    expect(saved.typeId).toBe(wall)
    expect(saved.subject).toBe('Wall')
    expect(saved.style).toMatchObject({ strokeColor: '#00ff00', opacity: 0.25 })
    expectRefused(history, () =>
      runPdfCommand(history, setMeasurementsTypeMutation(['a'], defaultMeasurementTypeId(AREA))),
    )
  })

  it('refuses locked measurements', () => {
    const history = historyWith((h) => [{ ...measurement(h, LENGTH, 'a'), locked: true }])
    expectRefused(history, () =>
      runPdfCommand(history, setMeasurementOverridesMutation(['a'], { textSizePt: 12 })),
    )
  })
})

describe('a band’s fill (pdf-fill-opacity.md, `FO-4`)', () => {
  const POLY = 'measure-polylength' as const
  const edited = (patch: Parameters<typeof editPdfMeasurementType>[2]) => {
    const history = markupHistory()
    const id = defaultMeasurementTypeId(POLY)
    expect(editPdfMeasurementType(history, id, patch, at).status).toBe('committed')
    return history.document.records.measurementTypes.find((type) => type.id === id)!.style
  }

  it('gives whatever makes a band a soft fill, and keeps a fill the patch states', () => {
    expect(edited({ drawAs: 'band' })).toMatchObject({ fillColor: '#ff0000', fillOpacity: 0.4 })
    expect(edited({ drawAs: 'band', style: { fillColor: null } }).fillColor).toBeNull()
    expect(edited({ drawAs: 'band', style: { fillColor: '#00ff00' } }).fillColor).toBe('#00ff00')
  })
})

describe('several types at once', () => {
  it('duplicates and deletes them as one step each, or deletes none', () => {
    const history = markupHistory()
    const types = () => history.document.records.measurementTypes
    const before = types().length
    const defaults = [defaultMeasurementTypeId(LENGTH), defaultMeasurementTypeId(AREA)]
    expect(runPdfCommand(history, duplicateMeasurementTypesMutation(defaults)).status).toBe(
      'committed',
    )
    const copies = types()
      .slice(before)
      .map((type) => type.id)
    expect(copies).toHaveLength(2)
    expect(
      runPdfCommand(history, deleteMeasurementTypesMutation([...copies, defaults[0]])),
    ).toMatchObject({ status: 'rejected', errors: [LAST_TYPE_DELETE_MESSAGE] })
    expect(types()).toHaveLength(before + 2)
    expect(runPdfCommand(history, deleteMeasurementTypesMutation(copies)).status).toBe('committed')
    expect(types()).toHaveLength(before)
    history.undo()
    expect(types()).toHaveLength(before + 2)
    history.undo()
    expect(types()).toHaveLength(before)
  })

  it('lists the kinds of a search with the matching types', () => {
    const history = markupHistory()
    const kinds = (query: string) =>
      measurementTypeTree(history.document, query).map((group) => group.kind)
    expect(kinds('')).toHaveLength(9)
    expect(kinds(' ARC ')).toEqual(['measure-arc-length'])
    expect(kinds('no such type')).toEqual([])
    const [area] = measurementTypeTree(history.document, 'area')
    expect(area.types.map((type) => type.kind)).toEqual(['measure-area'])
  })
})

describe('a type area and volume format (schema 72)', () => {
  const edit = (
    history: PdfHistory,
    id: string,
    quantityFormat: Parameters<typeof editPdfMeasurementType>[2]['quantityFormat'],
  ) => editPdfMeasurementType(history, id, { quantityFormat }, at).status
  const saved = (history: PdfHistory, id: string) =>
    history.document.records.measurementTypes.find((type) => type.id === id)!.quantityFormat

  it('saves the fields and clears back to the scale', () => {
    const type = defaultMeasurementTypeId(AREA)
    const history = markupHistory()
    expect(edit(history, type, { areaUnit: 'yd2', areaDecimals: 1 })).toBe('committed')
    expect(saved(history, type)).toEqual({ areaUnit: 'yd2', areaDecimals: 1 })
    edit(history, type, { areaUnit: null, areaDecimals: null })
    expect(saved(history, type)).toBeUndefined()
  })

  it('is refused on a kind with no area or volume, and on a bad unit', () => {
    const history = markupHistory()
    expect(edit(history, defaultMeasurementTypeId('measure-radius'), { areaUnit: 'yd2' })).not.toBe(
      'committed',
    )
    expect(edit(history, defaultMeasurementTypeId(AREA), { areaUnit: 'acres' as never })).not.toBe(
      'committed',
    )
  })

  it('is refused on a measurement', () => {
    const history = historyWith((h) => [measurement(h, AREA, 'a')])
    expectRefused(history, () =>
      runPdfCommand(
        history,
        setMeasurementOverridesMutation(['a'], { quantityFormat: { areaUnit: 'yd2' } }, at),
      ),
    )
  })
})

describe('update type from selection (type-update-from-instance.md)', () => {
  it('writes the own values into the type; other followers keep their own', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a', {
        overrides: { style: { strokeColor: '#0000ff' }, textSizePt: 14 },
      }),
      measurement(h, LENGTH, 'b'),
      measurement(h, LENGTH, 'c', { overrides: { textSizePt: 9 } }),
    ])
    const result = runPdfCommand(history, updateMeasurementTypeFromSelectionMutation(['a'], at))
    expect(result.status).toBe('committed')
    const type = history.document.records.measurementTypes.find(
      (t) => t.id === defaultMeasurementTypeId(LENGTH),
    )!
    expect(type.style.strokeColor).toBe('#0000ff')
    expect(type.textSizePt).toBe(14)
    expect(find(history, 'a').overrides).toEqual({})
    expect(find(history, 'a').style.strokeColor).toBe('#0000ff')
    // A follower takes the new values; one with its own keeps it.
    expect(find(history, 'b').style.strokeColor).toBe('#0000ff')
    expect(find(history, 'c').overrides).toEqual({ textSizePt: 9 })
    expect(otherMeasurementTypeFollowers(history.document, type.id, ['a'])).toBe(2)
  })

  it('refuses own values that differ across the selection, and a locked one', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a', { overrides: { textSizePt: 14 } }),
      measurement(h, LENGTH, 'b', { overrides: { textSizePt: 9 } }),
      { ...measurement(h, LENGTH, 'c', { overrides: { textSizePt: 9 } }), locked: true },
    ])
    expectRefused(history, () =>
      runPdfCommand(history, updateMeasurementTypeFromSelectionMutation(['a', 'b'])),
    )
    expectRefused(history, () =>
      runPdfCommand(history, updateMeasurementTypeFromSelectionMutation(['c'])),
    )
  })

  it('saves the own values as a new type the selection then follows', () => {
    const history = historyWith((h) => [
      measurement(h, LENGTH, 'a', { overrides: { style: { strokeColor: '#0000ff' } } }),
      measurement(h, LENGTH, 'b'),
    ])
    let made = ''
    runPdfCommand(
      history,
      makeMeasurementTypeFromSelectionMutation(['a'], {
        ...at,
        onAdded: (id) => (made = id),
      }),
    )
    const copy = history.document.records.measurementTypes.find((t) => t.id === made)!
    expect(copy.style.strokeColor).toBe('#0000ff')
    expect(find(history, 'a').typeId).toBe(made)
    expect(find(history, 'a').overrides).toEqual({})
    expect(find(history, 'b').style.strokeColor).not.toBe('#0000ff')
  })
})
