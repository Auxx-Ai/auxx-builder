/**
 * A cost book template's example rows worked out as a project would work them out: the cost book's
 * Takeoff template tab shows the workbook's grid on a few example rows, and each work item column
 * must read what a project's sheet gives for a row with the same values. So nothing is evaluated
 * here in a way of its own:
 *
 * - The project a template makes is made in memory, as Apply makes it (`planTakeoffTemplate` on an
 *   empty project), and resolved onto a blank PDF (`resolveTakeoffSetup`), as a member PDF reads it.
 * - Each family gets one condition, as the New condition dialog starts one in it (its preset
 *   formula fields, what the family gives, its drawn sizes).
 * - Each example row is then asked as the port's `rowFormulas` asks a project hand row
 *   (`rowFormulaMeasures`): its typed measures, and its typed values over its family's defaults.
 *
 * The made document is kept per template object, so typing an example value costs one evaluation.
 * It reads only, and writes nothing. Lent to the cost book through `src/shell/template-examples.ts`.
 */
import { createProjectDocument } from '../../persistence/project-document'
import type {
  TemplateExampleAnswer,
  TemplateExampleAsk,
  TemplateExampleBook,
} from '../../shell/template-examples'
import type { TakeoffDrawnAs, TakeoffFieldValue } from '../../takeoff/contract/fields'
import { applyConditionFamilies } from '../model/condition-family'
import { applyDrawFrom, applySimplePreset } from '../model/condition-inputs'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfField, PdfFieldValues } from '../model/field'
import type { PdfMeasurementKind } from '../model/measurement'
import {
  conditionDefaultOf,
  defaultMeasurementType,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { conditionFormulaFields } from '../measure/condition-formulas'
import { planTakeoffTemplate } from '../project/apply-takeoff-template'
import { resolveTakeoffSetup } from '../project/takeoff-setup'
import { rowFormulaMeasures } from './row-formulas'

const KIND: Readonly<Record<TakeoffDrawnAs, PdfMeasurementKind>> = {
  area: 'measure-area',
  linear: 'measure-polylength',
  perimeter: 'measure-perimeter',
  count: 'measure-count',
}

/** The example project's document and its conditions by family and drawing. */
interface ExampleSheet {
  document: PdfDocument
  /** The project's copy of each book field, by template id. */
  byTemplate: ReadonlyMap<string, PdfField>
  conditionOf(familyId: string, drawnAs: TakeoffDrawnAs): PdfMeasurementType | null
}

const sheets = new WeakMap<object, Map<string, ExampleSheet | null>>()

/** The project `book` makes, on a blank PDF; null when the plan refuses it. */
function exampleSheet(book: TemplateExampleBook): ExampleSheet | null {
  let byBook = sheets.get(book.template)
  if (!byBook) sheets.set(book.template, (byBook = new Map()))
  const key = `${book.bookId}\u0000${book.trade ?? ''}`
  if (byBook.has(key)) return byBook.get(key) ?? null
  const made = makeSheet(book)
  byBook.set(key, made)
  return made
}

function makeSheet(book: TemplateExampleBook): ExampleSheet | null {
  let next = 0
  const newId = () => `example-${next++}`
  const plan = planTakeoffTemplate(
    createProjectDocument({ name: 'Template example', documentId: 'template-example' }),
    {
      book: {
        bookId: book.bookId,
        bookName: book.bookName,
        revision: '',
        template: book.template,
        ...(book.trade ? { trade: book.trade } : {}),
      },
      labels: null,
      picked: [],
      newId,
    },
  )
  if (plan.refusal) return null
  const document = createPdfDocument(
    {
      assetId: '0'.repeat(64),
      fileName: 'template-example.pdf',
      byteLength: 0,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 841, heightMm: 594, rotation: 0 }],
      documentId: 'template-example-pdf',
    },
    newId,
  )
  document.records = resolveTakeoffSetup(document, plan.next).records
  const byTemplate = new Map<string, PdfField>()
  for (const field of document.records.fields ?? [])
    if (field.templateLink?.bookId === book.bookId)
      byTemplate.set(field.templateLink.templateId, field)
  const conditions = new Map<string, PdfMeasurementType | null>()
  const conditionOf = (familyId: string, drawnAs: TakeoffDrawnAs) => {
    const at = `${familyId}\u0000${drawnAs}`
    if (conditions.has(at)) return conditions.get(at) ?? null
    const folder = document.records.takeoffFolders.find(
      (entry) =>
        entry.templateLink?.bookId === book.bookId && entry.templateLink.templateId === familyId,
    )
    let type: PdfMeasurementType | null = null
    if (folder) {
      type = {
        ...defaultMeasurementType(KIND[drawnAs]),
        id: `example-condition-${conditions.size}`,
        name: `${folder.name} example`,
        folderId: folder.id,
      } as PdfMeasurementType
      applySimplePreset(type, document.records, folder.id)
      document.records.measurementTypes.push(type)
      // What a family gives a new condition of it, as the sample project runs it.
      applyConditionFamilies({ records: { ...document.records, measurementTypes: [] } }, document)
      applyDrawFrom(document.records, type)
    }
    conditions.set(at, type)
    return type
  }
  return { document, byTemplate, conditionOf }
}

/** A book value as the project's copy holds it: a choice by its copy's name, which is the book's here. */
const copyValue = (value: TakeoffFieldValue | null): PdfFieldValues[string] | null =>
  value === null ? null : (value as PdfFieldValues[string])

/**
 * Each ask's formula fields and its family's defaults, by template field id: the work items as a
 * project's sheet would show them for a hand row with these values. Null when the template cannot
 * be made into a project (the plan refuses it).
 */
export function templateExampleFormulas(
  book: TemplateExampleBook,
  asks: readonly TemplateExampleAsk[],
): TemplateExampleAnswer[] | null {
  const sheet = exampleSheet(book)
  if (!sheet) return null
  const { document, byTemplate } = sheet
  const templateOf = new Map<string, string>()
  for (const [templateId, field] of byTemplate) templateOf.set(field.id, templateId)
  return asks.map((ask) => {
    const type = sheet.conditionOf(ask.familyId, ask.drawnAs)
    if (!type) return { formulas: {}, formulasByName: {}, defaults: {} }
    const fields: Record<string, PdfFieldValues[string] | null> = {}
    for (const [templateId, value] of Object.entries(ask.values)) {
      const copy = byTemplate.get(templateId)
      if (copy) fields[copy.id] = copyValue(value)
    }
    const measured = rowFormulaMeasures(
      document,
      {
        conditionId: type.id,
        measures: Object.entries(ask.measures).map(([name, value]) => ({ name, value })),
        fields: fields as NonNullable<Parameters<typeof rowFormulaMeasures>[1]['fields']>,
      },
      null,
    )
    const formulaFields = conditionFormulaFields(type, document.records)
    const formulas: Record<string, number | null> = {}
    const formulasByName: Record<string, number | null> = {}
    measured.forEach((measure, at) => {
      const templateId = templateOf.get(formulaFields[at]?.id ?? '')
      if (templateId) formulas[templateId] = measure.value
      else formulasByName[measure.name] = measure.value
    })
    const defaults: Record<string, TakeoffFieldValue | null> = {}
    for (const [templateId, copy] of byTemplate) {
      const given = conditionDefaultOf(type, copy.id, document.records)?.default
      if (given?.kind === 'constant') defaults[templateId] = given.value as TakeoffFieldValue
    }
    return { formulas, formulasByName, defaults }
  })
}
