/**
 * Choice fields in the PDF: a value by hand wins over a zone, a condition default fills the parts
 * outside every zone, the Summary breaks down by a field with hand values, a choice that brings
 * Repeat multiplies, the choice edits (one undo step each), a template's fields mapped by link, and
 * the quantity port's values and origins. A 1:1 calibration keeps real values equal to page
 * millimetres.
 */
import { describe, expect, it } from 'vitest'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { addFieldChoiceMutation, editFieldMutation } from '../commands/field-list'
import { setFieldValueMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { editConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testLine, testZone } from '../commands/test-fixtures'
import { zoneDrawColor } from './zones'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { type PdfField, type PdfFieldChoice, REPEAT_FIELD_ID } from '../model/field'
import {
  applyFillPatternPatch,
  fillPatternPatchRefusal,
  type PdfFillPatternPatch,
} from '../model/fill-pattern-edit'
import type { PdfMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import { ZONE_COLORS } from '../model/zone'
import { applyTemplateMutation } from '../template/apply'
import {
  COLOR_BY_NO_VALUE,
  colorByColor,
  measurementLook,
  patternByPattern,
} from '../markups/render/measurements'
import { fieldSplit } from './field-values'
import { conditionTotalsInDocument } from './quantities-scan'
import { repeatFactorOf } from './repeat'
import { summaryCellTexts, summaryTable } from './summary'
import { fileSheetQuery } from '../store/file-query'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

let n = 0
const id = () => `cat-${++n}`

/** Production: Tower typical brings Repeat 9 (M4, F7: the multiplier that was its property). */
const PRODUCTION: PdfField = {
  id: 'production',
  name: 'Production',
  kind: 'choice',
  order: 0,
  splitRows: true,
  choices: [
    { id: 'v-typical', name: 'Tower typical', brings: { [REPEAT_FIELD_ID]: 9 } },
    { id: 'v-podium', name: 'Podium' },
  ],
}

const LOCATION: PdfField = {
  id: 'location',
  name: 'Location',
  kind: 'choice',
  order: 1,
  splitRows: true,
  choices: [
    { id: 'v-tower', name: 'Tower' },
    { id: 'v-deck', name: 'Podium deck' },
  ],
}

/**
 * Production (zone Podium on the left half of page 1, a choice Tower typical without zones) and
 * Location (zone Tower over the whole page); a column condition with two counts: one in the Podium
 * zone, one outside every zone; and a slab area across the Podium zone's edge.
 */
function job(): { history: PdfHistory; columns: string; slab: string } {
  const history = markupHistory()
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  document.records.fields = [structuredClone(PRODUCTION), structuredClone(LOCATION)]
  const columns = document.records.measurementTypes.find((type) => type.kind === 'measure-count')!
  const slab = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
  document.records.markups.push(
    testZone({
      id: 'podium',
      setId: 'production',
      name: 'Podium',
      outline: square(0, 0, 100, 297),
    }),
    testZone({ id: 'tower', setId: 'location', name: 'Tower', outline: square(0, 0, 210, 297) }),
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        geometry: { points: [{ x: 50, y: 50 }] },
        author: 'Ann',
        at: T0,
      },
      () => 'col-in',
    ) as PdfMarkup,
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        geometry: { points: [{ x: 150, y: 50 }] },
        author: 'Ann',
        at: T0,
      },
      () => 'col-out',
    ) as PdfMarkup,
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [square(50, 100, 100, 10)] },
        author: 'Ann',
        at: T0,
      },
      () => 'slab',
    ) as PdfMarkup,
  )
  return { history: new PdfHistory(document), columns: columns.id, slab: slab.id }
}

type Mutation = Parameters<typeof runPdfCommand>[1]

const markupOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((markup) => markup.id === markupId)!
const run = (history: PdfHistory, mutate: Mutation) => {
  const result = runPdfCommand(history, mutate)
  if (result.status !== 'committed')
    throw new Error(`${result.status}: ${'errors' in result ? result.errors.join(' ') : ''}`)
  return result.document
}

/** The object's parts by field `fieldId`: each value and its origin (F5, F6). */
const names = (document: PdfDocument, markupId: string, fieldId: string) =>
  fieldSplit(document, markupOf(document, markupId), [fieldId]).map((part) => [
    part.values[fieldId].value,
    part.values[fieldId].origin,
  ])

/** A value by hand on objects `ids` (null: Reset). */
const hand = (ids: string[], fieldId: string, value: string | null) =>
  setFieldValueMutation({ kind: 'markups', ids }, fieldId, value)

const fieldIn = (document: PdfDocument, fieldId = 'production') =>
  document.records.fields.find((field) => field.id === fieldId)!
const choiceIn = (document: PdfDocument, name: string) =>
  fieldIn(document).choices!.find((choice) => choice.name === name)

/** Production's choices through the field edit, as the Fields dialog sends them. */
const editChoices =
  (edit: (choices: PdfFieldChoice[]) => PdfFieldChoice[]): Mutation =>
  (candidate, base) => {
    const choices = edit(structuredClone(fieldIn(candidate).choices!))
    editFieldMutation('production', { choices })(candidate, base)
  }

/** Choice `name` of Production with `patch` over it. */
const editChoice = (name: string, patch: Partial<PdfFieldChoice>) =>
  editChoices((choices) =>
    choices.map((choice) => (choice.name === name ? { ...choice, ...patch } : choice)),
  )

/** Choice `name`'s hatch patched as the dialog's pattern cell does (`applyFillPatternPatch`). */
const patchPattern = (name: string, patch: PdfFillPatternPatch | null) =>
  editChoices((choices) =>
    choices.map((choice) => {
      if (choice.name !== name) return choice
      const { fillPattern, ...rest } = choice
      const next = patch && applyFillPatternPatch(fillPattern, patch, choice.color ?? '#000000')
      return next ? { ...rest, fillPattern: next } : rest
    }),
  )

const conditionDefault = (typeId: string, fieldId: string, value: string) =>
  editConditionMutation(typeId, {
    values: { fieldDefaults: { [fieldId]: { kind: 'constant', value } } },
  })

describe('choice values (TK-1)', () => {
  it('a value without zones, assigned by hand, wins over the zone', () => {
    const { history } = job()
    expect(names(history.document, 'col-in', 'production')).toEqual([['Podium', 'zone']])
    const document = run(history, hand(['col-in', 'slab'], 'production', 'tower TYPICAL'))
    // The choice's own spelling; the hand value is the whole object's, across the zone's edge.
    expect(names(document, 'col-in', 'production')).toEqual([['Tower typical', 'hand']])
    expect(names(document, 'slab', 'production')).toEqual([['Tower typical', 'hand']])
    expect(fieldSplit(document, markupOf(document, 'slab'), ['production'])[0].share).toBe(1)
    // One undo step; Reset (null) gives the zone again.
    history.undo()
    expect(names(history.document, 'col-in', 'production')).toEqual([['Podium', 'zone']])
    history.redo()
    expect(names(history.document, 'col-in', 'production')).toEqual([['Tower typical', 'hand']])
    const reset = run(history, hand(['col-in'], 'production', null))
    expect(markupOf(reset, 'col-in')).not.toHaveProperty('fields')
    expect(names(reset, 'col-in', 'production')).toEqual([['Podium', 'zone']])
  })

  it('a condition default fills the parts outside every zone', () => {
    const { history, columns, slab } = job()
    run(history, conditionDefault(columns, 'production', 'Tower typical'))
    const document = run(history, conditionDefault(slab, 'production', 'Tower typical'))
    expect(names(document, 'col-out', 'production')).toEqual([['Tower typical', 'condition']])
    expect(names(document, 'col-in', 'production')).toEqual([['Podium', 'zone']])
    expect(names(document, 'slab', 'production')).toEqual([
      ['Podium', 'zone'],
      ['Tower typical', 'condition'],
    ])
    expect(
      conditionTotalsInDocument(document, columns, {
        zone: { fieldId: 'production', name: 'Tower typical' },
      })?.objectCount,
    ).toBe(1)
  })

  it('clips by the other fields of a split and keeps the hand value whole', () => {
    const { history } = job()
    const document = run(history, hand(['slab'], 'location', 'Podium deck'))
    const split = fieldSplit(document, markupOf(document, 'slab'), ['production', 'location'])
    const text = (part: (typeof split)[number], fieldId: string) =>
      `${part.values[fieldId].value}:${part.values[fieldId].origin}`
    expect(
      split.map((part) => [`${text(part, 'production')} · ${text(part, 'location')}`, part.share]),
    ).toEqual([
      ['Podium:zone · Podium deck:hand', 0.5],
      ['null:null · Podium deck:hand', 0.5],
    ])
  })

  it('the Summary breaks down by a field with hand values', () => {
    const { history, columns } = job()
    const document = run(history, hand(['col-out'], 'production', 'Tower typical'))
    const key = `condition:${columns}`
    const table = summaryTable(
      fileSheetQuery(document),
      document,
      { ...defaultTakeoffSummarySetup(), breakdown: [{ kind: 'field', fieldId: 'production' }] },
      { expanded: new Set([key]) },
    )
    const rows = table.rows.map((row) => summaryCellTexts(table, row).slice(0, 3).join(' | '))
    const at = rows.findIndex((row) => row.startsWith('Default | Count'))
    // In the field's choice order; Tower typical brings Repeat 9 (F7, F18): it counts nine times.
    expect(rows.slice(at + 1, at + 3)).toEqual(['Tower typical |  | 9', 'Podium |  | 1'])
    expect(repeatFactorOf(document, markupOf(document, 'col-out'))).toBe(9)
  })

  it('adds, edits, renames and deletes a choice with its zones, hands and defaults', () => {
    const { history, columns } = job()
    run(history, addFieldChoiceMutation('production', 'Tower basement', { color: '#1971c2' }))
    // A name the field has already adds nothing.
    expect(runPdfCommand(history, addFieldChoiceMutation('production', ' podium '))).toMatchObject({
      status: 'no-change',
    })
    expect(fieldIn(history.document).choices!.map((choice) => choice.name)).toEqual([
      'Tower typical',
      'Podium',
      'Tower basement',
    ])
    run(history, hand(['col-out'], 'production', 'Podium'))
    run(history, conditionDefault(columns, 'production', 'Podium'))
    // Its zones without a color of their own draw its swatch (D3).
    let document = run(history, editChoice('Podium', { color: '#c2255c' }))
    expect(markupOf(document, 'podium').style.strokeColor).toBeNull()
    expect(zoneDrawColor(document, markupOf(document, 'podium') as never)).toBe('#c2255c')
    document = run(history, editChoice('Podium', { name: 'Podium L1–L6' }))
    expect(markupOf(document, 'podium')).toMatchObject({
      zoneFields: { production: 'Podium L1–L6' },
      subject: 'Podium L1–L6',
    })
    expect(markupOf(document, 'col-out')).toMatchObject({
      fields: { production: 'Podium L1–L6' },
    })
    const columnsOf = (at: PdfDocument) =>
      at.records.measurementTypes.find((type) => type.id === columns)!
    expect(columnsOf(document).fieldDefaults).toEqual({
      production: { kind: 'constant', value: 'Podium L1–L6' },
    })
    expect(
      runPdfCommand(history, editChoice('Podium L1–L6', { name: 'Tower typical' })),
    ).toMatchObject({ status: 'rejected' })
    document = run(
      history,
      editChoices((choices) => choices.filter((choice) => choice.name !== 'Podium L1–L6')),
    )
    expect(document.records.markups.some((markup) => markup.id === 'podium')).toBe(false)
    expect(markupOf(document, 'col-out')).not.toHaveProperty('fields')
    expect(columnsOf(document).fieldDefaults?.production).toBeUndefined()
    expect(fieldIn(document).choices!.map((choice) => choice.name)).toEqual([
      'Tower typical',
      'Tower basement',
    ])
  })

  it('refuses a hand value on markups that are no takeoff objects', () => {
    const { history } = job()
    const line = testLine('line')
    run(history, (candidate) => {
      candidate.records.markups.push(line)
    })
    expect(runPdfCommand(history, hand(['line'], 'production', 'Podium'))).toMatchObject({
      status: 'rejected',
    })
    expect(runPdfCommand(history, hand(['col-in'], 'gone', 'Podium'))).toMatchObject({
      status: 'rejected',
    })
  })

  it('a template applied to another PDF maps the condition’s fields by link (F2)', () => {
    const { history, columns } = job()
    const link = { bookId: 'book', templateId: 't-production' }
    run(history, (candidate) => {
      fieldIn(candidate).templateLink = link
    })
    run(history, conditionDefault(columns, 'production', 'Podium'))
    const source = history.document
    const target = markupHistory()
    run(target, (candidate) => {
      ;(candidate.records.fields ??= []).push({
        id: 'their-production',
        name: 'Production here',
        kind: 'choice',
        order: 0,
        choices: [],
        templateLink: link,
      })
    })
    const type = source.records.measurementTypes.find((entry) => entry.id === columns)!
    const document = run(
      target,
      applyTemplateMutation(
        {
          fields: structuredClone(source.records.fields),
          conditions: {
            folders: [],
            conditions: [structuredClone({ ...type, id: 'tpl-col', name: 'Columns' }) as never],
          },
        },
        { choices: new Map([['fields:Field:production', 'replace']]) },
      ),
    )
    const applied = document.records.measurementTypes.find((entry) => entry.name === 'Columns')!
    expect(applied.fieldDefaults).toEqual({
      'their-production': { kind: 'constant', value: 'Podium' },
    })
    expect(fieldIn(document, 'their-production').choices?.[0]).toMatchObject({
      name: 'Tower typical',
    })
  })

  it('Color by draws values in their swatches (TK17)', () => {
    const { history } = job()
    run(history, editChoice('Tower typical', { color: '#e03131' }))
    const document = run(history, hand(['slab'], 'production', 'Tower typical'))
    // Podium has no swatch of its own: the palette's at its place.
    expect(colorByColor(document, markupOf(document, 'col-in') as never, 'production')).toBe(
      ZONE_COLORS[1],
    )
    expect(colorByColor(document, markupOf(document, 'col-out') as never, 'production')).toBe(
      COLOR_BY_NO_VALUE,
    )
    const slab = markupOf(document, 'slab') as never
    expect(measurementLook(document, slab, { colorBy: 'production' })).toMatchObject({
      strokeColor: '#e03131',
      fillColor: '#e03131',
    })
    expect(measurementLook(document, slab).strokeColor).not.toBe('#e03131')
  })

  it('saves a choice’s hatch and removes it (FP-5)', () => {
    const { history } = job()
    run(history, editChoice('Tower typical', { color: '#1971c2' }))
    let document = run(history, patchPattern('Tower typical', { pattern: 'diagonal' }))
    // A new pattern takes the choice's color and the default spacing and angle.
    expect(choiceIn(document, 'Tower typical')?.fillPattern).toEqual({
      pattern: 'diagonal',
      color: '#1971c2',
      spacingMm: 3,
      angleDeg: 45,
      units: 'paper',
    })
    document = run(history, patchPattern('Tower typical', { spacingMm: 5 }))
    expect(choiceIn(document, 'Tower typical')?.fillPattern).toMatchObject({
      pattern: 'diagonal',
      spacingMm: 5,
    })
    document = run(history, patchPattern('Podium', { pattern: 'brick' }))
    expect(choiceIn(document, 'Podium')?.fillPattern?.pattern).toBe('brick')
    document = run(history, patchPattern('Tower typical', null))
    expect(choiceIn(document, 'Tower typical')?.fillPattern).toBeUndefined()
    expect(fillPatternPatchRefusal({ spacingMm: 0 })).toMatch(/spacing/)
  })

  it('Pattern by draws a choice’s hatch instead of the own pattern; no value keeps it (FP-5)', () => {
    const { history, slab } = job()
    run(
      history,
      editConditionMutation(slab, { values: { style: { fillPattern: { pattern: 'brick' } } } }),
    )
    run(history, patchPattern('Podium', { pattern: 'diagonal' }))
    let document = run(history, hand(['slab'], 'production', 'Podium'))
    const slabMarkup = () => markupOf(document, 'slab') as never
    const pattern = choiceIn(document, 'Podium')!.fillPattern
    expect(patternByPattern(document, slabMarkup(), 'production')).toEqual(pattern)
    expect(
      measurementLook(document, slabMarkup(), { patternBy: 'production' }).fillPattern,
    ).toEqual(pattern)
    // Without Pattern by: the condition's own pattern; Color by alone does not change it.
    expect(measurementLook(document, slabMarkup()).fillPattern?.pattern).toBe('brick')
    expect(
      measurementLook(document, slabMarkup(), { colorBy: 'production' }).fillPattern?.pattern,
    ).toBe('brick')
    // Both at once: the choice's color and the choice's hatch.
    run(history, editChoice('Podium', { color: '#1971c2' }))
    document = history.document
    expect(
      measurementLook(document, slabMarkup(), { colorBy: 'production', patternBy: 'production' }),
    ).toMatchObject({ fillColor: '#1971c2', fillPattern: { pattern: 'diagonal' } })
    // A choice without a pattern, and no value, keep the own pattern.
    document = run(history, hand(['slab'], 'production', 'Tower typical'))
    expect(patternByPattern(document, slabMarkup(), 'production')).toBeNull()
    expect(
      measurementLook(document, slabMarkup(), { patternBy: 'production' }).fillPattern?.pattern,
    ).toBe('brick')
    document = run(history, (candidate) => {
      candidate.records.fields.push({ id: 'scope', name: 'Scope', kind: 'choice', order: 2 })
    })
    expect(patternByPattern(document, slabMarkup(), 'scope')).toBeNull()
    expect(
      measurementLook(document, slabMarkup(), { patternBy: 'scope' }).fillPattern?.pattern,
    ).toBe('brick')
  })

  it('the quantity port carries each part’s values and origins', async () => {
    const { history, columns } = job()
    run(history, hand(['col-out'], 'production', 'Tower typical'))
    const document = run(history, conditionDefault(columns, 'location', 'Podium deck'))
    const reader = createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => JSON.parse(serializePdfDocument(document)),
        bytes: async () => null,
      },
      openPdfs: () => null,
    })
    const source = createPdfQuantitySource(reader)
    const answer = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['col-in', 'col-out'],
      fieldIds: ['production'],
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    const valuesOf = (at: number) =>
      Object.fromEntries(
        (answer.parts[at].fields ?? [])
          .filter((field) => field.fieldId === 'production' || field.fieldId === 'location')
          .map((field) => [field.fieldId, [field.value, field.origin]]),
      )
    // The zone Tower holds both points, over the condition's Podium deck (F5).
    expect(valuesOf(0)).toEqual({ production: ['Podium', 'zone'], location: ['Tower', 'zone'] })
    expect(valuesOf(1)).toEqual({
      production: ['Tower typical', 'hand'],
      location: ['Tower', 'zone'],
    })
    // Tower typical brings Repeat 9 to the part it is held on (F7, F18).
    expect(answer.parts.map((part) => part.repeat ?? 1)).toEqual([1, 9])
  })
})
