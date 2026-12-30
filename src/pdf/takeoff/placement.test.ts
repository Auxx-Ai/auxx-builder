/**
 * Placement and Offset as fields: always there, set like any field, negative on Offset alone,
 * moving no quantity. The 3D tile reads them in `TP-2`.
 */
import { describe, expect, it } from 'vitest'
import {
  BUILT_IN_FIELD_IDS,
  fieldAllowsNegative,
  fieldCanVary,
  isOffsetField,
  isPlacementField,
  isViewingField,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  PLACEMENT_NAMES,
} from '../../project-records/fixed-fields'
import { defaultLengthValidator } from '../../ui/length-input'
import { parseLength } from '../../units/length'
import { setFieldDefaultMutation, setFieldZoneOptOutMutation } from '../commands/field-list'
import { setFieldValueMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation, setTakeoffFamilyMutation } from '../commands/takeoff'
import { T0, markupHistory } from '../commands/test-fixtures'
import { addZoneMutation } from '../commands/zones'
import { fieldLengthInputProps } from '../inspector/field-number-row'
import { fieldRowsOf } from '../inspector/field-rows'
import { fieldRefText, fieldIdNamed } from '../measure/label'
import { measureValue } from '../measure/scale'
import { fixedFieldOf, placementFieldOf, type PdfSizeRecords } from '../model/condition-inputs'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { fieldFormulaBlock, type PdfField } from '../model/field'
import { fieldDefaultRefusal, fieldValueRefusal } from '../model/field-validation'
import { segmentFieldRefusal } from '../model/linear-segments'
import type { PdfMeasurementMarkup } from '../model/markup'
import { zoneFieldRefusal } from '../model/zone'
import { fieldNumberRefusal } from '../selection-bar/field-chip'
import { fieldOf, fieldsInContext } from './field-list'
import { setFolderHiddenFieldsMutation } from './workbook-writes'
import { fieldFormulaRefusal, fieldValue } from './field-values'
import { conditionTakesPlacement, markupTakesPlacement, offsetOf, placementOf } from './placement'

const FOOT = 304.8
const RATIO = 48
const paper = (feet: number) => (feet * FOOT) / RATIO
let n = 0
const id = () => `pl-${++n}`

const rect = (w: number, h: number, x = 0, y = 0) => [
  { x: paper(x), y: paper(y) },
  { x: paper(x + w), y: paper(y) },
  { x: paper(x + w), y: paper(y + h) },
  { x: paper(x), y: paper(y + h) },
]

function start(): PdfHistory {
  const history = markupHistory()
  const document = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  return new PdfHistory(document)
}

type Added = Parameters<typeof addConditionMutation>[0]
function condition(history: PdfHistory, kind: Added['kind'], more: Partial<Added> = {}): string {
  let typeId = ''
  const result = runPdfCommand(
    history,
    addConditionMutation(
      { kind, name: `Condition ${++n}`, folderId: null, values: {}, ...more },
      { onAdded: (added: string) => (typeId = added) },
    ),
  )
  expect(result.status).toBe('committed')
  return typeId
}

function area(history: PdfHistory, typeId: string, x = 0): string {
  const markup = createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId,
      geometry: { loops: [rect(10, 10, x)] },
      author: 'Ann',
      at: T0,
    } as never,
    id,
  ) as PdfMeasurementMarkup
  expect(
    runPdfCommand(history, (candidate) => {
      candidate.records.markups.push(structuredClone(markup))
    }).status,
  ).toBe('committed')
  return markup.id
}

const markupOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((markup) => markup.id === markupId) as PdfMeasurementMarkup
const typeOf = (document: PdfDocument, typeId: string) =>
  document.records.measurementTypes.find((type) => type.id === typeId)!
const hand = (history: PdfHistory, markup: string, fieldId: string, value: number | string) =>
  runPdfCommand(history, setFieldValueMutation({ kind: 'markups', ids: [markup] }, fieldId, value))
const THICKNESS = 'input-depth'
const under = { kind: 'constant', value: PLACEMENT_NAMES.under } as const

const copyOf = (templateId: string, kind: PdfField['kind']): PdfField => ({
  id: 'book-copy',
  name: 'Copy',
  kind,
  order: 9,
  templateLink: { bookId: 'book', templateId },
})
const company: PdfField = { id: 'foam', name: 'Foam', kind: 'length', order: 3 }
const thickness: PdfField = { id: THICKNESS, name: 'Thickness', kind: 'length', order: 4 }
const offset: PdfField = { id: OFFSET_FIELD_ID, name: 'Offset', kind: 'length', order: 5 }
const placement = placementFieldOf([])

describe('the helpers', () => {
  it('know the fixed fields and a book’s copy, and nothing else', () => {
    expect(isPlacementField(placement)).toBe(true)
    expect(isPlacementField(copyOf(PLACEMENT_FIELD_ID, 'choice'))).toBe(true)
    expect(isOffsetField(offset)).toBe(true)
    expect(isOffsetField(copyOf(OFFSET_FIELD_ID, 'length'))).toBe(true)
    expect(isViewingField(copyOf(PLACEMENT_FIELD_ID, 'choice'))).toBe(true)
    expect(isViewingField(copyOf(OFFSET_FIELD_ID, 'length'))).toBe(true)
    expect(isViewingField(company)).toBe(false)
    expect(isViewingField(thickness)).toBe(false)
    expect(BUILT_IN_FIELD_IDS.has(PLACEMENT_FIELD_ID)).toBe(true)
    expect(BUILT_IN_FIELD_IDS.has(OFFSET_FIELD_ID)).toBe(true)
  })

  it('allow a negative on Offset alone', () => {
    expect(fieldAllowsNegative(offset)).toBe(true)
    expect(fieldAllowsNegative(copyOf(OFFSET_FIELD_ID, 'length'))).toBe(true)
    for (const other of [thickness, company, placement])
      expect(fieldAllowsNegative(other)).toBe(false)
  })

  it('never vary (VF1), and hold on no segment', () => {
    expect(fieldCanVary([offset], { ...offset, canVary: true })).toBe(false)
    expect(segmentFieldRefusal(offset)).toContain('whole Linear')
    expect(segmentFieldRefusal(placement)).toContain('whole Linear')
    expect(segmentFieldRefusal(company)).toBeNull()
  })

  it('take values only on Placement, and a formula on Offset', () => {
    expect(fieldFormulaBlock(placement)).toMatch(/^Placement\b.*values only/)
    expect(fieldFormulaBlock(copyOf(PLACEMENT_FIELD_ID, 'choice'))).toBe(
      'Placement takes values only.',
    )
    expect(fieldFormulaBlock(offset)).toBeNull()
  })

  it('offer areas, Linears, perimeters and sized counts, not Symbol counts', () => {
    const takes = (kind: string, more: object = {}) =>
      conditionTakesPlacement({ kind, ...more } as never)
    expect(takes('measure-area')).toBe(true)
    expect(takes('measure-polylength')).toBe(true)
    expect(takes('measure-perimeter')).toBe(true)
    expect(takes('measure-count', { countShape: 'round' })).toBe(true)
    expect(takes('measure-count', { countShape: 'rectangular' })).toBe(true)
    expect(takes('measure-count')).toBe(false)
  })
})

describe('a negative length (TP5)', () => {
  const minusFive = () => {
    const parsed = parseLength(`-5'`, 'ft')
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.millimeters
  }

  it('is refused by default, and taken with the prop', () => {
    expect(minusFive()).toBeCloseTo(-1524)
    expect(defaultLengthValidator()(minusFive())).toBe('Enter a positive length.')
    expect(defaultLengthValidator()(0)).toBe('Enter a positive length.')
    expect(defaultLengthValidator(true)(minusFive())).toBeNull()
    expect(defaultLengthValidator(true)(0)).toBeNull()
    expect(defaultLengthValidator(true)(Number.POSITIVE_INFINITY)).not.toBeNull()
  })

  it('is taken in the row of Offset, and refused in that of Thickness or a company’s length', () => {
    expect(fieldLengthInputProps(offset)).toEqual({ allowNegative: true })
    for (const field of [thickness, company]) {
      const { validate, allowNegative } = fieldLengthInputProps(field)
      expect(allowNegative).toBeUndefined()
      expect(validate?.(minusFive())).not.toBeNull()
      // Zero stays with the model, which allows it on a default.
      expect(validate?.(0)).toBeNull()
    }
    // A number field that reads as a length has always taken any number.
    const run: PdfField = { id: 'run', name: 'Run', kind: 'number', quantity: 'length', order: 0 }
    expect(fieldLengthInputProps(run).validate?.(minusFive())).toBeNull()
  })

  it('is taken by the validators on Offset, and refused on Thickness and a company’s', () => {
    const NEGATIVE = { kind: 'constant', value: -1524 }
    expect(fieldValueRefusal(offset, -1524)).toBeNull()
    expect(fieldValueRefusal(copyOf(OFFSET_FIELD_ID, 'length'), -1524)).toBeNull()
    expect(fieldDefaultRefusal(offset, NEGATIVE)).toBeNull()
    expect(zoneFieldRefusal(offset, -1524)).toBeNull()
    expect(fieldValueRefusal(offset, Number.NaN)).toMatch(/^Offset\b.*length/)
    for (const field of [thickness, company]) {
      expect(fieldValueRefusal(field, -1524)).toBe(`${field.name} needs a length of zero or more.`)
      expect(fieldValueRefusal(field, 0)).toBeNull()
      expect(fieldDefaultRefusal(field, NEGATIVE)).not.toBeNull()
      expect(zoneFieldRefusal(field, -1524)).toBe(`${field.name} needs a length of zero or more.`)
    }
  })

  it('is taken by the bar on Offset alone', () => {
    const bar = { label: 'X', numberKind: 'length' as const }
    expect(fieldNumberRefusal(bar, -1)).toBe('X must be more than 0')
    expect(fieldNumberRefusal(bar, 0)).toBe('X must be more than 0')
    expect(fieldNumberRefusal({ ...bar, allowNegative: true }, -1)).toBeNull()
    expect(fieldNumberRefusal({ ...bar, allowNegative: true }, Number.NaN)).not.toBeNull()
  })

  it('is written by hand on Offset, and refused on Thickness and a company’s', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    expect(hand(history, markup, OFFSET_FIELD_ID, -1524).status).toBe('committed')
    expect(offsetOf(history.document, markupOf(history.document, markup))).toBe(-1524)
    expect(hand(history, markup, OFFSET_FIELD_ID, 0).status).toBe('committed')
    expect(offsetOf(history.document, markupOf(history.document, markup))).toBe(0)
    runPdfCommand(history, (candidate) => {
      fixedFieldOf(candidate.records as PdfSizeRecords, 'depthMm')
      candidate.records.fields!.push({ ...company, order: 50 })
    })
    for (const field of [THICKNESS, company.id]) {
      const refused = hand(history, markup, field, -1524)
      expect(refused.status).toBe('rejected')
    }
  })
})

describe('where they are offered (VF16)', () => {
  const context = { target: 'objects' as const, familyIds: [] }
  const ids = (document: PdfDocument, kinds: string[]) =>
    fieldsInContext(document, { ...context, kinds: kinds as never }).map((field) => field.id)

  it('always exist on every kind, writing nothing until something sets them', () => {
    const { document } = start()
    for (const kind of ['measure-area', 'measure-polylength', 'measure-perimeter', 'measure-count'])
      expect(ids(document, [kind])).toEqual(
        expect.arrayContaining([PLACEMENT_FIELD_ID, OFFSET_FIELD_ID]),
      )
    expect(fieldOf(document, PLACEMENT_FIELD_ID)?.choices?.map((c) => c.name)).toEqual([
      'At plane',
      'Under',
      'On',
    ])
    expect(fieldOf(document, OFFSET_FIELD_ID)?.kind).toBe('length')
    expect(document.records.fields?.some(isViewingField)).toBeFalsy()
  })

  it('a zone is offered Offset and never Placement', () => {
    const { document } = start()
    const listed = fieldsInContext(document, { target: 'zone', familyIds: [], kinds: [] }).map(
      (field) => field.id,
    )
    expect(listed).toContain(OFFSET_FIELD_ID)
    expect(listed).not.toContain(PLACEMENT_FIELD_ID)
  })

  it('edges are offered neither', () => {
    const { document } = start()
    const listed = fieldsInContext(document, {
      target: 'edges',
      familyIds: [],
      kinds: ['measure-area'],
    }).map((field) => field.id)
    expect(listed).not.toContain(OFFSET_FIELD_ID)
    expect(listed).not.toContain(PLACEMENT_FIELD_ID)
  })

  it('a book’s copy stands for the fixed field, and no second one is offered', () => {
    const { document } = start()
    const copy = copyOf(OFFSET_FIELD_ID, 'length')
    document.records.fields = [...(document.records.fields ?? []), copy]
    const listed = ids(document, ['measure-area'])
    expect(listed).toContain(copy.id)
    expect(listed).not.toContain(OFFSET_FIELD_ID)
  })

  it('the Inspector lists them on an area, At plane and blank, and on no Symbol count', () => {
    const history = start()
    const markup = area(history, condition(history, 'measure-area'))
    const rows = fieldRowsOf(history.document, { kind: 'markups', ids: [markup] })?.rows ?? []
    const row = (fieldId: string) => rows.find((each) => each.field.id === fieldId)
    expect(row(PLACEMENT_FIELD_ID)?.state.value).toBe('At plane')
    expect(row(OFFSET_FIELD_ID)?.state.value ?? null).toBeNull()
    expect(markupTakesPlacement(history.document, markupOf(history.document, markup))).toBe(true)

    const symbolType = condition(history, 'measure-count')
    const symbol = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: symbolType,
        geometry: { points: [{ x: 1, y: 1 }] },
        author: 'Ann',
        at: T0,
      } as never,
      id,
    ) as PdfMeasurementMarkup
    runPdfCommand(history, (candidate) => {
      candidate.records.markups.push(structuredClone(symbol))
    })
    const rowsOfSymbol =
      fieldRowsOf(history.document, { kind: 'markups', ids: [symbol.id] })?.rows ?? []
    expect(rowsOfSymbol.some((each) => isViewingField(each.field))).toBe(false)
  })
})

describe('what names them before anything set them', () => {
  const FAMILY = 'family-1'
  const withFamily = () => {
    const history = start()
    runPdfCommand(history, (candidate) => {
      candidate.records.takeoffFolders.push({ id: FAMILY, name: 'Fam', parentId: null, order: 0 })
    })
    return history
  }
  const listed = (history: PdfHistory) =>
    (history.document.records.fields ?? []).filter(isViewingField).map((field) => field.id)

  it('a family’s default', () => {
    const history = withFamily()
    expect(
      runPdfCommand(
        history,
        setTakeoffFamilyMutation(FAMILY, {
          fieldDefaults: { [OFFSET_FIELD_ID]: { kind: 'constant', value: -1524 } },
        }),
      ).status,
    ).toBe('committed')
    expect(listed(history)).toEqual([OFFSET_FIELD_ID])
  })

  it('a hidden column', () => {
    const history = withFamily()
    expect(
      runPdfCommand(history, setFolderHiddenFieldsMutation(FAMILY, [PLACEMENT_FIELD_ID])).status,
    ).toBe('committed')
    expect(listed(history)).toEqual([PLACEMENT_FIELD_ID])
  })

  it('an opt-out from zones', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    expect(
      runPdfCommand(history, setFieldZoneOptOutMutation({ typeId: type }, OFFSET_FIELD_ID, true))
        .status,
    ).toBe('committed')
    expect(listed(history)).toEqual([OFFSET_FIELD_ID])
  })
})

describe('placementOf', () => {
  it('is At plane with nothing set, and the document stays as it was', () => {
    const history = start()
    const markup = area(history, condition(history, 'measure-area'))
    const before = JSON.stringify(history.document.records)
    expect(placementOf(history.document, markupOf(history.document, markup))).toBe('atPlane')
    expect(JSON.stringify(history.document.records)).toBe(before)
  })

  it('reads by hand, over the condition, over the family', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    const read = () => placementOf(history.document, markupOf(history.document, markup))
    const folder = 'family-1'
    runPdfCommand(history, (candidate) => {
      candidate.records.takeoffFolders.push({
        id: folder,
        name: 'Fam',
        parentId: null,
        order: 0,
        family: {},
      })
      typeOf(candidate, type).folderId = folder
    })
    runPdfCommand(
      history,
      setFieldDefaultMutation({ folderId: folder } as never, PLACEMENT_FIELD_ID, {
        kind: 'constant',
        value: 'On',
      }),
    )
    expect(read()).toBe('on')
    runPdfCommand(history, setFieldDefaultMutation({ typeId: type }, PLACEMENT_FIELD_ID, under))
    expect(read()).toBe('under')
    expect(hand(history, markup, PLACEMENT_FIELD_ID, 'At plane').status).toBe('committed')
    expect(read()).toBe('atPlane')
  })

  it('reads a book’s copy under its own id, a condition default of it too', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [
        ...(candidate.records.fields ?? []),
        { ...placement, ...copyOf(PLACEMENT_FIELD_ID, 'choice'), choices: placement.choices },
      ]
      typeOf(candidate, type).fieldDefaults = { 'book-copy': under }
    })
    expect(placementOf(history.document, markupOf(history.document, markup))).toBe('under')
  })

  it('refuses a value that is none of its three, and adds none', () => {
    const history = start()
    const markup = area(history, condition(history, 'measure-area'))
    expect(hand(history, markup, PLACEMENT_FIELD_ID, 'Beside').status).toBe('rejected')
    expect(hand(history, markup, PLACEMENT_FIELD_ID, 'Under').status).toBe('committed')
    expect(
      fieldOf(history.document, PLACEMENT_FIELD_ID)?.choices?.map((choice) => choice.name),
    ).toEqual(['At plane', 'Under', 'On'])
  })

  it('takes no formula at any level, and no zone', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    expect(fieldFormulaRefusal(history.document, PLACEMENT_FIELD_ID, '"Under"')).toBe(
      'Placement takes values only.',
    )
    expect(
      runPdfCommand(
        history,
        setFieldDefaultMutation({ typeId: type }, PLACEMENT_FIELD_ID, {
          kind: 'formula',
          text: '"Under"',
        }),
      ).status,
    ).toBe('rejected')
    expect(zoneFieldRefusal(placement, 'Under')).toBe('A zone cannot set Placement.')
    expect(
      runPdfCommand(
        history,
        addZoneMutation({
          zoneFields: { [PLACEMENT_FIELD_ID]: 'Under' },
          name: 'High bay',
          pageId: 'page-1',
          loops: [rect(40, 40).map((point) => ({ ...point }))],
        }),
      ).status,
    ).toBe('rejected')
  })
})

describe('offsetOf and `[Offset]` (TP6)', () => {
  it('reads 0 blank, a default, and by hand over it', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    const read = () => offsetOf(history.document, markupOf(history.document, markup))
    expect(read()).toBe(0)
    expect(
      runPdfCommand(
        history,
        setFieldDefaultMutation({ typeId: type }, OFFSET_FIELD_ID, {
          kind: 'constant',
          value: -1524,
        }),
      ).status,
    ).toBe('committed')
    expect(read()).toBe(-1524)
    hand(history, markup, OFFSET_FIELD_ID, 305)
    expect(read()).toBe(305)
  })

  it('takes a formula that gives a negative, and a zone’s value over a default', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type, 2)
    expect(
      runPdfCommand(
        history,
        setFieldDefaultMutation({ typeId: type }, OFFSET_FIELD_ID, {
          kind: 'formula',
          text: '0 - [Height] * 2',
        }),
      ).status,
    ).toBe('committed')
    hand(history, markup, 'input-height', 1000)
    runPdfCommand(history, (candidate) => {
      fixedFieldOf(candidate.records as PdfSizeRecords, 'heightMm')
    })
    expect(offsetOf(history.document, markupOf(history.document, markup))).toBe(-2000)

    const zoned = start()
    const zonedType = condition(zoned, 'measure-area')
    const zonedMarkup = area(zoned, zonedType, 2)
    runPdfCommand(
      zoned,
      setFieldDefaultMutation({ typeId: zonedType }, OFFSET_FIELD_ID, {
        kind: 'constant',
        value: -100,
      }),
    )
    expect(
      runPdfCommand(
        zoned,
        addZoneMutation({
          zoneFields: { [OFFSET_FIELD_ID]: -1828.8 },
          name: 'Pit',
          pageId: 'page-1',
          loops: [rect(40, 40)],
        }),
      ).status,
    ).toBe('committed')
    expect(
      fieldValue(zoned.document, markupOf(zoned.document, zonedMarkup), OFFSET_FIELD_ID).value,
    ).toBe(-1828.8)
    expect(offsetOf(zoned.document, markupOf(zoned.document, zonedMarkup))).toBe(-1828.8)
  })

  it('is read in a formula where nothing set it, as 0, and negative where set', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [
        ...(candidate.records.fields ?? []),
        { id: 'read', name: 'Reads offset', kind: 'length', order: 20 },
      ]
    })
    expect(fieldFormulaRefusal(history.document, 'read', '[Offset] + 100mm')).toBeNull()
    expect(
      runPdfCommand(
        history,
        setFieldDefaultMutation({ typeId: type }, 'read', {
          kind: 'formula',
          text: '[Offset] + 100mm',
        }),
      ).status,
    ).toBe('committed')
    const read = () => fieldValue(history.document, markupOf(history.document, markup), 'read')
    expect(read().value).toBe(100)
    hand(history, markup, OFFSET_FIELD_ID, -300)
    expect(read().value).toBe(-200)
  })

  it('leaves a company’s own Offset as it was: its name wins, and blank stays blank', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [
        ...(candidate.records.fields ?? []),
        { id: 'own', name: 'Offset', kind: 'length', order: 20 },
        { id: 'read', name: 'Reads offset', kind: 'length', order: 21 },
      ]
      typeOf(candidate, type).fieldDefaults = {
        read: { kind: 'formula', text: '[Offset] + 100mm' },
      }
    })
    expect(fieldIdNamed(history.document, 'Offset')).toBe('own')
    expect(
      fieldValue(history.document, markupOf(history.document, markup), 'read').value,
    ).toBeNull()
    expect(fieldOf(history.document, OFFSET_FIELD_ID)?.name).toBe('Offset (2)')
    expect(hand(history, markup, 'own', -1).status).toBe('rejected')
  })

  it('writes in a label, negative too, and nothing while blank', () => {
    const history = start()
    const markup = area(history, condition(history, 'measure-area'))
    const read = () =>
      fieldRefText(
        history.document,
        markupOf(history.document, markup),
        OFFSET_FIELD_ID,
        (mm) => `${mm} mm`,
      )
    expect(fieldIdNamed(history.document, 'Offset')).toBe(OFFSET_FIELD_ID)
    expect(fieldIdNamed(history.document, 'Placement')).toBe(PLACEMENT_FIELD_ID)
    expect(read()).toBe('')
    hand(history, markup, OFFSET_FIELD_ID, -1524)
    expect(read()).toEqual({ length: '-1524 mm' })
  })

  it('moves no quantity', () => {
    const history = start()
    const type = condition(history, 'measure-area')
    const markup = area(history, type)
    const before = measureValue(history.document, markupOf(history.document, markup)).quantities
    hand(history, markup, OFFSET_FIELD_ID, -1524)
    hand(history, markup, PLACEMENT_FIELD_ID, 'Under')
    expect(measureValue(history.document, markupOf(history.document, markup)).quantities).toEqual(
      before,
    )
  })

  it('holds the saved document valid once set: serialized and read back', () => {
    const history = start()
    const markup = area(history, condition(history, 'measure-area'))
    hand(history, markup, OFFSET_FIELD_ID, -1524)
    hand(history, markup, PLACEMENT_FIELD_ID, 'Under')
    const fields = history.document.records.fields ?? []
    expect(fields.some((field) => field.id === OFFSET_FIELD_ID)).toBe(true)
    expect(fields.some((field) => field.id === PLACEMENT_FIELD_ID)).toBe(true)
  })
})
