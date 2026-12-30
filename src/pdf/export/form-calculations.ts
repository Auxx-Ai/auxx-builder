/**
 * Form calculations in an exported or saved PDF (`FA-g`): each calculated field of the owned form
 * gets its `/AA /C` JavaScript (`calculationScript`: `AFSimple_Calculate` or Auxx's marked script)
 * and the `/AcroForm` its `/CO`, the calculated fields in calculation order (`calculationOrder`).
 * Fields are found by full name among the file's fields; one the file does not have is skipped
 * (`FA-c` writes owned fields from records and calls this after). The computed values themselves
 * are written as the fields' values (`computedFormValues`), so a viewer without JavaScript
 * (Preview) shows them too.
 */
import { PDFDict, type PDFDocument, PDFHexString, PDFName, type PDFRef } from 'pdf-lib'
import { calculationOrder, calculationScript } from '../forms/calculations'
import type { PdfFormFieldRecord } from '../model/owned-form'

const N = (name: string) => PDFName.of(name)

/** Writes the calculations of `fields` into `doc` (module notes). */
export function writeFormCalculations(
  doc: PDFDocument,
  fields: readonly Pick<PdfFormFieldRecord, 'name' | 'calculate'>[],
): void {
  const calculated = fields.filter((field) => field.calculate !== undefined)
  if (!calculated.length) return
  const acroForm = doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)
  if (!acroForm) return
  const refs = new Map<string, { ref: PDFRef; dict: PDFDict }>()
  for (const field of doc.getForm().getFields()) {
    const name = field.getName()
    if (!refs.has(name)) refs.set(name, { ref: field.ref, dict: field.acroField.dict })
  }
  const written = new Set<string>()
  for (const field of calculated) {
    const target = refs.get(field.name)
    const script = calculationScript(field)
    if (!target || script === null) continue
    let aa = target.dict.lookupMaybe(N('AA'), PDFDict)
    if (!aa) {
      aa = doc.context.obj({})
      target.dict.set(N('AA'), aa)
    }
    aa.set(
      N('C'),
      doc.context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFHexString.fromText(script) }),
    )
    written.add(field.name)
  }
  const order = calculationOrder({ fields: calculated })
    .filter((name) => written.has(name))
    .map((name) => refs.get(name)!.ref)
  if (order.length) acroForm.set(N('CO'), doc.context.obj(order))
}
