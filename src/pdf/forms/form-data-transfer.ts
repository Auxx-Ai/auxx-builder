/**
 * File's form data entries (`FA-l`): the files Export writes and the plans Import applies, for one
 * PDF or a Set's members, over the pure writers and readers of `./data-io.ts`. The app supplies the
 * documents with their fields (the field cache's reading of a file's form), saves the file and runs
 * each member's plan as one undo step (`setFormValuesMutation`); the report dialog shows what was
 * not taken.
 */
import type { PdfDocument } from '../model/document'
import {
  FORM_DATA_EXTENSIONS,
  FORM_DATA_MIME,
  FORM_DATA_REFUSALS,
  type FormDataFormat,
  type FormDataImportPlan,
  type FormDataRow,
  type FormValueValidator,
  formDataItems,
  formDataRowFor,
  planFormDataImport,
  writeFormDataCsv,
  writeFormDataFdf,
  writeFormDataSetCsv,
  writeFormDataXfdf,
} from './data-io'
import type { PdfDocumentForm } from './document-form'

/** A PDF whose values are written or filled: its document and its fields. */
export interface FormDataMember {
  document: Pick<PdfDocument, 'documentId' | 'name' | 'records'>
  form: PdfDocumentForm
}

/** A file to save. */
export interface FormDataFile {
  bytes: Uint8Array
  fileName: string
  mime: string
}

export const FORM_DATA_MESSAGES = Object.freeze({
  noFields: 'This PDF has no form fields.',
  noSetFields: 'No PDF of the project has form fields.',
})

/** The PDF's name without `.pdf`, safe as a file name. */
const baseName = (name: string): string =>
  name
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim() || 'Form'

/** The name of a member in a Set's CSV: its PDF file name. */
export const formDataDocumentName = (name: string): string => `${baseName(name)}.pdf`

/** Export of one PDF's values (FA38): CSV, FDF or XFDF, named after the PDF. */
export function formDataExportFile(format: FormDataFormat, member: FormDataMember): FormDataFile {
  const items = formDataItems(member.form, member.document.records.formValues)
  const pdfName = formDataDocumentName(member.document.name)
  const content =
    format === 'csv'
      ? new TextEncoder().encode(writeFormDataCsv(items))
      : format === 'fdf'
        ? writeFormDataFdf(items, { fileName: pdfName })
        : new TextEncoder().encode(writeFormDataXfdf(items, { fileName: pdfName }))
  return {
    bytes: content,
    fileName: `${baseName(member.document.name)}${FORM_DATA_EXTENSIONS[format]}`,
    mime: FORM_DATA_MIME[format],
  }
}

/** Export of a Set's values (FA38): one CSV row per member with fields, a `document` column. */
export function formDataSetExportFile(
  setName: string,
  members: readonly FormDataMember[],
): FormDataFile | { refusal: string } {
  const rows = members
    .filter((member) => member.form.hasFields)
    .map((member) => ({
      document: formDataDocumentName(member.document.name),
      items: formDataItems(member.form, member.document.records.formValues),
    }))
  if (!rows.length) return { refusal: FORM_DATA_MESSAGES.noSetFields }
  return {
    bytes: new TextEncoder().encode(writeFormDataSetCsv(rows)),
    fileName: `${baseName(setName)} form data${FORM_DATA_EXTENSIONS.csv}`,
    mime: FORM_DATA_MIME.csv,
  }
}

/** One member's plan. */
export interface FormDataMemberPlan {
  documentId: string
  name: string
  plan: FormDataImportPlan
}

/** What an Import comes to before it runs: each member's plan and the members no row names. */
export interface FormDataImportPlans {
  plans: FormDataMemberPlan[]
  /** Members (by name) the file has no row for (a Set's CSV). */
  missing: string[]
}

/**
 * The plans of an Import (FA38): with one member, its row (the one row, or the one its document
 * column names); with several (a Set), each member's row by the document column, members without
 * one listed in `missing`. Refused when no member gets a row.
 */
export function formDataImportPlans(
  rows: readonly FormDataRow[],
  members: readonly FormDataMember[],
  options: { validate?: FormValueValidator } = {},
): FormDataImportPlans | { refusal: string } {
  const plans: FormDataMemberPlan[] = []
  const missing: string[] = []
  let refusal: string | null = null
  for (const member of members) {
    const { documentId, name } = member.document
    const row = formDataRowFor(rows, [name, formDataDocumentName(name), documentId])
    if ('refusal' in row) {
      refusal ??= row.refusal
      missing.push(name)
      continue
    }
    plans.push({ documentId, name, plan: planFormDataImport(member.form, row.items, options) })
  }
  if (!plans.length) return { refusal: refusal ?? FORM_DATA_REFUSALS.noRow }
  return { plans, missing }
}

/** Whether rows name their PDFs (a Set's CSV). */
export const rowsNameDocuments = (rows: readonly FormDataRow[]): boolean =>
  rows.some((row) => row.document !== undefined)

/** What the report dialog shows after an Import. */
export interface FormDataReport {
  /** Values filled, over every member. */
  filled: number
  /** Several PDFs: each line names its PDF. */
  several: boolean
  unknown: { document: string; name: string }[]
  refused: { document: string; name: string; value: string; reason: string }[]
  /** Members no row named, and members whose step was refused (with the reason). */
  skipped: { document: string; reason: string }[]
}

/**
 * The report of an Import whose plans ran: `refusals` the refusal of a member's step by document
 * id (its values not filled).
 */
export function formDataReport(
  plans: FormDataImportPlans,
  refusals: ReadonlyMap<string, string>,
): FormDataReport {
  const report: FormDataReport = {
    filled: 0,
    several: plans.plans.length + plans.missing.length > 1,
    unknown: [],
    refused: [],
    skipped: plans.missing.map((document) => ({ document, reason: FORM_DATA_REFUSALS.noRow })),
  }
  for (const { documentId, name, plan } of plans.plans) {
    const refusal = refusals.get(documentId)
    if (refusal) report.skipped.push({ document: name, reason: refusal })
    else report.filled += plan.values.length
    for (const unknown of plan.unknown) report.unknown.push({ document: name, name: unknown })
    for (const refused of plan.refused) report.refused.push({ document: name, ...refused })
  }
  return report
}

/** Whether the report has anything beyond the count (else a toast says it). */
export const formDataReportNeedsDialog = (report: FormDataReport): boolean =>
  report.unknown.length + report.refused.length + report.skipped.length > 0
