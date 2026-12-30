/**
 * VF1 as the owner amended it November 4: only fields set up to vary are offered Varies, the system
 * Thickness always is, and a field already varying on an object keeps its toggle and values.
 * Reading never asks the setting.
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffTemplateField } from '../../takeoff/contract/fields'
import { editFieldMutation } from '../commands/field-list'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { markupHistory, T0 } from '../commands/test-fixtures'
import {
  linkVaryingValueMutation,
  setVaryingArrowMutation,
  setVaryingValueMutation,
  VARYING_TEXTS,
} from '../commands/varying-fields'
import { fieldRowsForSelection } from '../inspector/field-rows'
import { pdfCommandRefusal } from '../inspector/run-command'
import { defaultOffersVaries } from '../measure/varying-read'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfField } from '../model/field'
import { fieldListErrors } from '../model/field-validation'
import type { PdfMarkup } from '../model/markup'
import { readPdfDocument, serializePdfDocument } from '../model/serialization'
import { templateFieldOf } from '../project/add-family-to-book'
import { projectFieldOf } from '../project/apply-takeoff-template'
import { fieldValue } from './field-values'

const FT = 304.8
const AREA = 'area'
const length = (id: string, name: string, more: Partial<PdfField> = {}): PdfField => ({
  id,
  name,
  kind: 'length',
  order: 0,
  ...more,
})
const FOAM = length('foam', 'Foam height')
const OWN = '8c20a89c-1f11-4c11-9a3e-depth'

const square = (fieldId?: string, values?: readonly number[]) =>
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ].map(([x, y], at) => ({
    x: x! * FT,
    y: y! * FT,
    ...(fieldId && values ? { varying: { [fieldId]: values[at]! } } : {}),
  }))

function job(
  fields: PdfField[],
  geometry: object = { loops: [square()] },
  change: (document: PdfDocument) => void = () => {},
): PdfDocument {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      () => 'scale',
    ),
  )
  document.records.fields = fields
  document.records.markups.push(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry,
        author: 'Ann',
        at: T0,
      } as never,
      () => AREA,
    ) as PdfMarkup,
  )
  change(document)
  return document
}

const areaOf = (document: PdfDocument) =>
  document.records.markups.find((markup) => markup.id === AREA)!
const rowsOf = (document: PdfDocument) => fieldRowsForSelection(document, [areaOf(document)])!.rows
const variesOf = (document: PdfDocument, fieldId: string) =>
  rowsOf(document).find((row) => row.field.id === fieldId)?.varies

describe('the Varies toggle (`offersVaries`)', () => {
  it('a length field not set up to vary has none', () => {
    expect(variesOf(job([FOAM]), 'foam')).toBeUndefined()
  })

  it('a length field with the setting has it', () => {
    const document = job([{ ...FOAM, canVary: true }])
    expect(variesOf(document, 'foam')).toEqual({ on: false, markupId: AREA })
  })

  it('the system Thickness has it with no flag, whatever a template names it', () => {
    expect(variesOf(job([length('input-depth', 'Depth')]), 'input-depth')).toBeDefined()
    expect(variesOf(job([length('input-depth', 'Thickness')]), 'input-depth')).toBeDefined()
  })

  it('a project’s linked uuid Depth has it with no flag, linked to the fixed id or a book field', () => {
    for (const templateId of ['input-depth', 'book-depth-uuid']) {
      const copy = length(OWN, 'Depth', { templateLink: { bookId: 'book', templateId } })
      expect(variesOf(job([copy]), OWN), templateId).toBeDefined()
    }
  })

  it('a book’s copy of the fixed field, named otherwise, has it beside the fixed field', () => {
    const copy = length(OWN, 'Slab', { templateLink: { bookId: 'b2', templateId: 'input-depth' } })
    expect(variesOf(job([length('input-depth', 'Depth'), copy]), OWN)).toBeDefined()
  })

  it('a field already varying here keeps its toggle and values with the setting off', () => {
    const values = [100, 100, 200, 200]
    const document = job([FOAM], {
      loops: [square('foam', values)],
      varyingFieldIds: ['foam'],
    })
    expect(variesOf(document, 'foam')).toEqual({ on: true, markupId: AREA })
    const read = fieldValue(document, areaOf(document), 'foam')
    expect(read.varying).toBe('complete')
    expect(read.value).toBeCloseTo(150, 6)
  })

  it('turning the setting off changes no saved value, and the toggle stays', () => {
    const values = [100, 100, 200, 200]
    const history = new PdfHistory(
      job([{ ...FOAM, canVary: true }], {
        loops: [square('foam', values)],
        varyingFieldIds: ['foam'],
      }),
    )
    const before = structuredClone(areaOf(history.document))
    const refusal = pdfCommandRefusal(
      runPdfCommand(history, editFieldMutation('foam', { canVary: undefined })),
    )
    expect(refusal).toBeNull()
    expect(history.document.records.fields![0]).not.toHaveProperty('canVary')
    expect(areaOf(history.document)).toEqual(before)
    expect(variesOf(history.document, 'foam')?.on).toBe(true)
  })

  it('of a 46-row list, only Depth has one', () => {
    const others = Array.from({ length: 45 }, (_, at) =>
      length(`size-${at}`, `Size ${at}`, { order: at + 1 }),
    )
    const rows = rowsOf(job([length('input-depth', 'Thickness'), ...others]))
    expect(rows.filter((row) => row.field.id.startsWith('size-') || row.varies).length).toBe(46)
    expect(rows.filter((row) => row.varies).map((row) => row.field.id)).toEqual(['input-depth'])
  })
})

describe('the mutations refuse a field not set up to vary', () => {
  const refusalOf = (document: PdfDocument, mutate: Parameters<typeof runPdfCommand>[1]) =>
    pdfCommandRefusal(runPdfCommand(new PdfHistory(document), mutate))
  const target = { markupId: AREA, fieldId: 'foam', points: [] }
  const message = VARYING_TEXTS.notSetUp('Foam height')

  it('turning it on, setting a point, and drawing an arrow', () => {
    expect(refusalOf(job([FOAM]), setVaryingValueMutation(target, null))).toBe(message)
    expect(
      refusalOf(
        job([FOAM]),
        setVaryingValueMutation({ ...target, points: [{ loop: 0, index: 0 }] }, 100),
      ),
    ).toBe(message)
    expect(
      refusalOf(
        job([FOAM]),
        setVaryingArrowMutation({
          markupId: AREA,
          fieldId: 'foam',
          tail: { x: 0, y: 0 },
          head: { x: 0, y: 10 * FT },
        }),
      ),
    ).toBe(message)
    expect(message).toContain('Can vary across an object')
  })

  it('a neighbour’s value, as a typed one', () => {
    const document = job([FOAM], undefined, (draft) => {
      const other = structuredClone(areaOf(draft))
      other.id = 'other'
      ;(other as { fields?: object }).fields = { foam: 300 }
      draft.records.markups.push(other)
    })
    expect(
      refusalOf(
        document,
        linkVaryingValueMutation({ ...target, points: [], neighbourId: 'other' }),
      ),
    ).toBe(message)
  })

  it('takes one with the setting, the linked Depth, or one already varying', () => {
    expect(
      refusalOf(job([{ ...FOAM, canVary: true }]), setVaryingValueMutation(target, null)),
    ).toBeNull()
    const copy = length(OWN, 'Depth', {
      templateLink: { bookId: 'book', templateId: 'book-depth-uuid' },
    })
    expect(
      refusalOf(job([copy]), setVaryingValueMutation({ ...target, fieldId: OWN }, null)),
    ).toBeNull()
    const varying = job([FOAM], { loops: [square()], varyingFieldIds: ['foam'] })
    expect(
      refusalOf(
        varying,
        setVaryingValueMutation({ ...target, points: [{ loop: 0, index: 0 }] }, 100),
      ),
    ).toBeNull()
  })
})

describe('a condition or family starting on Varies (VF28)', () => {
  const stampedBy = (fields: PdfField[], ids: string[]) => {
    const document = job(fields, undefined, (draft) => {
      const type = draft.records.measurementTypes.find(
        (entry) => entry.id === (areaOf(draft) as { typeId?: string }).typeId,
      )!
      type.fieldVaryingDefaults = ids
    })
    const history = new PdfHistory(document)
    const fresh = { ...structuredClone(areaOf(document)), id: 'fresh' } as PdfMarkup
    expect(pdfCommandRefusal(runPdfCommand(history, addMarkupsMutation([fresh])))).toBeNull()
    const added = history.document.records.markups.find((markup) => markup.id === 'fresh')!
    return (added.geometry as { varyingFieldIds?: string[] }).varyingFieldIds
  }

  it('stamps the system Thickness, its linked copy, and a field with the setting', () => {
    expect(stampedBy([length('input-depth', 'Thickness')], ['input-depth'])).toEqual([
      'input-depth',
    ])
    const copy = length(OWN, 'Depth', {
      templateLink: { bookId: 'book', templateId: 'input-depth' },
    })
    expect(stampedBy([copy], [OWN])).toEqual([OWN])
    expect(stampedBy([{ ...FOAM, canVary: true }], ['foam'])).toEqual(['foam'])
  })

  it('a saved default of a field not set up stays saved, and a new object starts constant', () => {
    expect(stampedBy([FOAM], ['foam'])).toBeUndefined()
  })

  it('the row offers it where set up, or where on, so it can be turned off', () => {
    expect(defaultOffersVaries(FOAM, false, false)).toBe(false)
    expect(defaultOffersVaries(FOAM, true, false)).toBe(true)
    expect(defaultOffersVaries(FOAM, false, true)).toBe(true)
    expect(defaultOffersVaries({ kind: 'number' }, true, true)).toBe(false)
    expect(defaultOffersVaries({ ...FOAM, drawingReads: true }, true, true)).toBe(false)
  })
})

describe('the setting on the record', () => {
  it('is a length field’s, saved as true', () => {
    expect(fieldListErrors([{ ...FOAM, canVary: true }])).toEqual([])
    expect(fieldListErrors([{ ...FOAM, kind: 'number', canVary: true }])).toEqual([
      expect.stringContaining('can vary'),
    ])
    expect(fieldListErrors([{ ...FOAM, canVary: false }])).toEqual([
      expect.stringContaining('can vary'),
    ])
  })

  it('goes when the kind stops being a length', () => {
    const history = new PdfHistory(job([{ ...FOAM, canVary: true }]))
    runPdfCommand(history, editFieldMutation('foam', { kind: 'number' }))
    expect(history.document.records.fields![0]).not.toHaveProperty('canVary')
  })

  it('round-trips through a PDF, with and without the setting', () => {
    const document = job([{ ...FOAM, canVary: true }, length('old', 'Old')])
    const read = readPdfDocument(JSON.parse(serializePdfDocument(document)))
    expect(read.status === 'ok' && read.document.records.fields).toEqual(document.records.fields)
  })

  it('round-trips from a project to the book and back to a project’s linked copy', () => {
    const refs = { field: () => undefined, family: () => undefined }
    const entry = templateFieldOf({ ...FOAM, canVary: true }, refs as never)
    expect(entry.canVary).toBe(true)
    const land = (from: TakeoffTemplateField) =>
      projectFieldOf(
        from,
        { bookId: 'book', template: { fields: [from] } } as never,
        'copy',
        0,
        { folder: () => undefined, field: () => undefined } as never,
        () => 'new',
      )
    expect(land(entry)).toMatchObject({
      canVary: true,
      templateLink: { bookId: 'book', templateId: 'foam' },
    })
    expect(templateFieldOf(FOAM, refs as never)).not.toHaveProperty('canVary')
    expect(land({ ...entry, canVary: undefined as never })).not.toHaveProperty('canVary')
  })
})
