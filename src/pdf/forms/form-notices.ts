/**
 * The form notices (`FORM-f`): what the app says once per document in a session about a form it can
 * show but not fully run. Scripts (`/AA`, JavaScript actions) do not run, but the calculations Auxx
 * recognizes (FA26, `calculations.ts`) do, so the notice names only the other fields; a pure XFA
 * form cannot be filled (its page draws as before); an encrypted file's fields are shown read-only,
 * since pdf-lib cannot write an encrypted file (backlog B11).
 */
import type { PdfFormFields } from '../../integrations/pdf'
import { unrecognizedScriptFields } from './calculations'

export const PDF_FORM_SCRIPTS_NOTICE = "This form's automatic calculations don't run in Auxx."

/** The scripts notice for the fields `names` (FA26: only the fields whose scripts do not run). */
export function pdfFormScriptsNotice(names: readonly string[]): string {
  const quoted = names.slice(0, 3).map((name) => `"${name}"`)
  const more = names.length - quoted.length
  const list =
    more > 0
      ? `${quoted.join(', ')} and ${more} more`
      : quoted.length > 1
        ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`
        : quoted[0]
  return `The scripts of ${names.length > 1 ? 'the fields' : 'the field'} ${list} don't run in Auxx.`
}
export const PDF_FORM_XFA_NOTICE = "This form uses XFA, which Auxx can't fill."
export const PDF_FORM_ENCRYPTED_NOTICE =
  "This PDF is encrypted, so Auxx can't fill its form. Its fields are shown read-only."

/** The notices a source's form calls for, in the order they are shown. */
export function pdfFormNotices(
  form: Pick<PdfFormFields, 'fields' | 'hasScripts' | 'isXfa' | 'encrypted' | 'strayScripts'>,
): string[] {
  const notices: string[] = []
  if (form.isXfa) notices.push(PDF_FORM_XFA_NOTICE)
  if (form.encrypted && form.fields.length > 0) notices.push(PDF_FORM_ENCRYPTED_NOTICE)
  else if (form.hasScripts && form.fields.length > 0) {
    // Recognized calculations run (FA26): the notice names only the fields whose scripts do not.
    const names = unrecognizedScriptFields(form)
    if (names === null) notices.push(PDF_FORM_SCRIPTS_NOTICE)
    else if (names.length) notices.push(pdfFormScriptsNotice(names))
  }
  return notices
}
