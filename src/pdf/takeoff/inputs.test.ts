/**
 * Inputs per markup: a markup's own value wins over its condition's default (one undo step, Reset
 * gives the default again), the Inspector's rows over several objects (Mixed, the override dot),
 * the reconcile step after a field's kind or choices change, the Pricing helpers (inputs as
 * variables, choice inputs as spec answers) and the quantity port (each part's values with their
 * origins; number inputs as measures).
 */
import { oldModel } from '../test-support/takeoff-fields-fixture'
import { describe, expect, it } from 'vitest'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMarkupInputsMutation } from '../commands/inputs'
import { setFieldValuesMutation } from '../commands/fields'
import { deleteFieldMutation, editFieldMutation } from '../commands/field-list'
import { markupHistory, T0 } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfConditionInputField } from '../model/measurement-type'
import { serializePdfDocument } from '../model/serialization'
import { moveOntoFields } from '../test-support/takeoff-fields-fixture'
import {
  inputFieldWithChoices,
  inputFieldWithKind,
  inputNameRefusal,
  markupInputs,
  newInputName,
  sharedInputFields,
} from './inputs'

const MIX: PdfConditionInputField = {
  id: 'mix',
  name: 'Mix',
  kind: 'choice',
  choices: ['5000 psi', '8000 psi'],
  default: '5000 psi',
}
const DENSITY: PdfConditionInputField = {
  id: 'density',
  name: 'Rebar density',
  kind: 'number',
  default: 4.5,
}
// Schema 75: a condition's input is a field it gives a default.
const FLAG: PdfConditionInputField = {
  id: 'exposed',
  name: 'Exposed',
  kind: 'boolean',
  default: false,
}

/** A column condition with Mix, Rebar density and Exposed, and three counts of it. */
function job(): { history: PdfHistory; columns: string } {
  const history = markupHistory()
  const document: PdfDocument = structuredClone(history.document)
  let n = 0
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      () => `cal-${++n}`,
    ),
  )
  const columns = document.records.measurementTypes.find((type) => type.kind === 'measure-count')!
  oldModel(columns).inputFields = [
    structuredClone(MIX),
    structuredClone(DENSITY),
    structuredClone(FLAG),
  ]
  for (const [id, x] of [
    ['c1', 20],
    ['c2', 60],
    ['c3', 100],
  ] as const)
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-count',
          pageId: 'page-1',
          geometry: { points: [{ x, y: 50 }] },
          author: 'Ann',
          at: T0,
        },
        () => id,
      ) as PdfMarkup,
    )
  // Schema 75: the condition's inputs as project fields with its defaults.
  moveOntoFields(document.records)
  return { history: new PdfHistory(document), columns: columns.id }
}

const markupOf = (document: PdfDocument, id: string) =>
  document.records.markups.find((markup) => markup.id === id)! as PdfMeasurementMarkup
const run = (history: PdfHistory, mutate: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutate)
  if (result.status !== 'committed')
    throw new Error(`${result.status}: ${'errors' in result ? result.errors.join(' ') : ''}`)
  return result.document
}
const refusalOf = (history: PdfHistory, mutate: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutate)
  return result.status === 'committed' ? null : 'errors' in result ? result.errors.join(' ') : ''
}
const values = (document: PdfDocument, id: string) =>
  Object.fromEntries(
    markupInputs(document, markupOf(document, id)).map((input) => [
      input.field.name,
      [input.value, input.origin],
    ]),
  )

describe('inputs per markup (TK-3)', () => {
  it('a markup’s own value wins over the default; one undo step; Reset gives the default', () => {
    const { history } = job()
    expect(values(history.document, 'c1')).toEqual({
      Mix: ['5000 psi', 'default'],
      'Rebar density': [4.5, 'default'],
      Exposed: [false, 'default'],
    })
    const document = run(
      history,
      setMarkupInputsMutation(['c1', 'c2'], { mix: '8000 psi', 'REBAR density': 6 }),
    )
    expect(markupOf(document, 'c1').fields).toEqual({ mix: '8000 psi', density: 6 })
    expect(values(document, 'c2')).toMatchObject({
      Mix: ['8000 psi', 'markup'],
      'Rebar density': [6, 'markup'],
    })
    expect(values(document, 'c3')).toMatchObject({ Mix: ['5000 psi', 'default'] })
    history.undo()
    expect(markupOf(history.document, 'c1')).not.toHaveProperty('fields')
    history.redo()
    const reset = run(
      history,
      setMarkupInputsMutation(['c1'], { Mix: null, 'Rebar density': null }),
    )
    expect(markupOf(reset, 'c1')).not.toHaveProperty('fields')
    expect(values(reset, 'c1').Mix).toEqual(['5000 psi', 'default'])
  })

  it('refuses a value its field cannot hold, an unknown field and a markup of another kind', () => {
    const { history } = job()
    expect(refusalOf(history, setMarkupInputsMutation(['c1'], { Mix: '3000 psi' }))).toMatch(
      /Mix needs one of its choices/,
    )
    expect(refusalOf(history, setMarkupInputsMutation(['c1'], { Exposed: 1 }))).toMatch(/yes or no/)
    expect(refusalOf(history, setMarkupInputsMutation(['c1'], { Slump: 4 }))).toMatch(
      /has no input “Slump” \(it has .*Mix, Rebar density, Exposed\)/,
    )
    expect(refusalOf(history, setMarkupInputsMutation(['nope'], { Mix: '8000 psi' }))).toMatch(
      /takeoff objects/,
    )
  })

  it('shares fields across conditions by name, kind and choices', () => {
    const { history, columns } = job()
    const document: PdfDocument = structuredClone(history.document)
    const area = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
    // Schema 75: one project field per name (F2); the area condition gives Mix only.
    area.fieldDefaults = { mix: { kind: 'constant', value: '8000 psi' } }
    const other = { ...markupOf(document, 'c1'), id: 'a1', kind: 'measure-area', typeId: area.id }
    expect(columns).not.toBe(area.id)
    const shared = sharedInputFields(document, [
      markupOf(document, 'c1'),
      other as unknown as PdfMarkup,
    ])
    expect(shared.map((field) => field.name)).toEqual(['Mix'])
  })

  it('a changed kind or choice list drops the values the field no longer holds', () => {
    // takeoff-fields.md F1, F2: inputs are project fields, a markup's own values its `fields`.
    const { history } = job()
    run(
      history,
      setFieldValuesMutation(
        { kind: 'markups', ids: ['c1'] },
        { mix: '8000 psi', density: 6 },
        { now: T0 },
      ),
    )
    const narrowed = inputFieldWithChoices(MIX, ['5000 psi', ' 6000 psi ', ''])
    expect(narrowed).toEqual({ ...MIX, choices: ['5000 psi', '6000 psi'] })
    run(
      history,
      editFieldMutation('mix', {
        choices: [
          { id: 'c-5000', name: '5000 psi' },
          { id: 'c-6000', name: '6000 psi' },
        ],
      }),
    )
    const document = run(history, editFieldMutation('density', { kind: 'length' }))
    // Mix 8000 psi is no longer offered; a number of 6 is still a length.
    expect(markupOf(document, 'c1').fields).toEqual({ density: 6 })
    const gone = run(history, deleteFieldMutation('density'))
    expect(markupOf(gone, 'c1')).not.toHaveProperty('fields')
  })

  it('drafts: a new name, a change of kind and the names an input may not take', () => {
    expect(newInputName([MIX, { name: 'Input 3' }])).toBe('Input 4')
    expect(inputFieldWithKind(DENSITY, 'choice')).toEqual({
      id: 'density',
      name: 'Rebar density',
      kind: 'choice',
      choices: ['Choice 1'],
    })
    expect(inputFieldWithKind(MIX, 'boolean')).toEqual({ id: 'mix', name: 'Mix', kind: 'boolean' })
    expect(inputNameRefusal([MIX], 'height')).toMatch(/already a measure/)
    expect(inputNameRefusal([MIX, DENSITY], ' mix ', 1)).toMatch(/already has an input/)
    expect(inputNameRefusal([MIX], 'mix', 0)).toBeNull()
  })

  it('the quantity port carries each part’s inputs, with number inputs as measures', async () => {
    // takeoff-fields.md F1, F2, F5: the inputs are project fields with the condition's defaults,
    // and a markup's own values its `fields`.
    const { history, columns } = job()
    expect(
      history.document.records.measurementTypes.find((entry) => entry.id === columns)!
        .fieldDefaults,
    ).toMatchObject({
      mix: { kind: 'constant', value: '5000 psi' },
      density: { kind: 'constant', value: 4.5 },
      exposed: { kind: 'constant', value: false },
    })
    const document = run(
      history,
      setFieldValuesMutation(
        { kind: 'markups', ids: ['c2'] },
        { mix: '8000 psi', density: 6, exposed: true },
        { now: T0 },
      ),
    )
    const reader = createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => JSON.parse(serializePdfDocument(document)),
        bytes: async () => null,
      },
      openPdfs: () => null,
    })
    const source = createPdfQuantitySource(reader)
    const parts = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['c1', 'c2'],
    })
    if ('refusal' in parts) throw new Error(parts.refusal)
    expect(parts.parts[0].inputs).toEqual([
      { fieldId: 'mix', name: 'Mix', kind: 'choice', value: '5000 psi', origin: 'default' },
      { fieldId: 'density', name: 'Rebar density', kind: 'number', value: 4.5, origin: 'default' },
      { fieldId: 'exposed', name: 'Exposed', kind: 'boolean', value: false, origin: 'default' },
    ])
    expect(parts.parts[1].inputs?.map((input) => [input.value, input.origin])).toEqual([
      ['8000 psi', 'markup'],
      [6, 'markup'],
      [true, 'markup'],
    ])
    const measure = (index: number, name: string) =>
      parts.parts[index].measures?.find((entry) => entry.name === name)
    expect(measure(0, 'Rebar density')).toEqual({
      name: 'Rebar density',
      quantity: 'number',
      value: 4.5,
    })
    // Yes 1, no 0.
    expect(measure(0, 'Exposed')?.value).toBe(0)
    expect(measure(1, 'Exposed')?.value).toBe(1)
    expect(measure(1, 'Count')?.value).toBe(1)
    const conditions = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in conditions) throw new Error(conditions.refusal)
    expect(conditions.conditions.find((entry) => entry.id === columns)?.inputFields).toEqual([
      MIX,
      DENSITY,
      FLAG,
    ])
    // A condition's totals leave inputs out.
    const totals = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: columns,
    })
    if ('refusal' in totals) throw new Error(totals.refusal)
    expect(totals.measures?.some((entry) => entry.name === 'Rebar density')).toBe(false)
  })

  it('saves and reads back markup input values', () => {
    const { history } = job()
    const document = run(history, setMarkupInputsMutation(['c3'], { Exposed: false }))
    const read = JSON.parse(serializePdfDocument(document)) as PdfDocument
    expect(markupOf(read, 'c3').fields).toEqual({ exposed: false })
  })
})

describe('an input reads a place only through a Source (WB27, `WB-T7`)', () => {
  /** A set whose property, set name and value are named as the condition's inputs. */
  function named() {
    const { history, columns } = job()
    const document: PdfDocument = structuredClone(history.document)
    ;(oldModel(document.records).zoneSets ??= []).push({
      id: 'set-mix',
      name: 'Mix',
      order: 0,
      properties: [{ id: 'p-density', name: 'Rebar density', kind: 'number' }],
      values: [{ id: 'v-8000', name: '8000 psi', color: '#228be6', values: { 'p-density': 9 } }],
    })
    ;(oldModel(document.records).zoneSets ??= []).push({
      id: 'set-exp',
      name: 'Exposure',
      order: 1,
      values: [{ id: 'v-exp', name: 'Exposed', color: '#228be6' }],
    })
    const type = document.records.measurementTypes.find((entry) => entry.id === columns)!
    oldModel(type).categoryDefaults = { 'set-mix': '8000 psi', 'set-exp': 'Exposed' }
    return document
  }

  it('a property, a set or a value named as an input gives it nothing', () => {
    const document = named()
    expect(
      markupInputs(document, markupOf(document, 'c1')).map((input) => [input.value, input.origin]),
    ).toEqual([
      ['5000 psi', 'default'],
      [4.5, 'default'],
      [false, 'default'],
    ])
  })
})
