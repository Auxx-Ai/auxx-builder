/**
 * File's form data entries (FA38): a document's or the active set's form data members, and Import,
 * out of `pdf-app.tsx`. The root builds them once per render with that render's values; `appSet` is
 * declared after them in the root, so it is read through a getter when a command runs.
 */
import { toast } from '../../../ui/components/sonner'
import type { Platform } from '../../../platform/platform'
import { setFormValuesMutation } from '../../commands/form'
import { FORM_DATA_ACCEPT, readFormData } from '../../forms/data-io'
import { documentForm } from '../../forms/document-form'
import type { PdfFormFieldCache } from '../../forms/field-cache'
import { checkFormFieldText } from '../../forms/formats'
import {
  type FormDataMember,
  type FormDataReport,
  formDataImportPlans,
  formDataReport,
  formDataReportNeedsDialog,
  rowsNameDocuments,
} from '../../forms/form-data-transfer'
import { setScopeDocuments } from '../../project/set-scope'
import type { PdfSession } from '../../session/pdf-session'
import type { usePdfAppSet } from '../set-wiring'
import type { SheetStores } from '../use-sheet-stores'

/** What the form data commands read of the app's set (`usePdfAppSet`). */
export type FormDataAppSet = Pick<
  ReturnType<typeof usePdfAppSet>,
  'openMembers' | 'setSession' | 'scope'
>

export interface FormDataCommandsDeps {
  session: PdfSession | null
  activeId: string | null
  files: Pick<Platform['files'], 'pickFiles'>
  sheetStores: Pick<SheetStores, 'viewOf' | 'storeFor'>
  runFor: SheetStores['runFor']
  formFieldCache: PdfFormFieldCache | null
  /** Read when a command runs: declared after these in the root. */
  appSet: () => FormDataAppSet
  setFormDataReportShown: (report: FormDataReport | null) => void
}

export function createFormDataCommands(deps: FormDataCommandsDeps) {
  const { session, activeId, files, sheetStores, runFor, formFieldCache, setFormDataReportShown } =
    deps
  /** A document with its fields (the file's read through the field cache), for File's form data entries. */
  const formDataMember = async (documentId: string): Promise<FormDataMember | null> => {
    const document = sheetStores.viewOf(documentId)
    if (!document) return null
    const index =
      document.records.form ||
      !formFieldCache ||
      sheetStores.storeFor(documentId)?.capabilities.forms === false
        ? null
        : await formFieldCache.load(document.source.assetId).catch(() => null)
    return { document, form: documentForm(document, index) }
  }
  /** The active set's members as form data members, opened first (FA38). */
  const formDataSetMembers = async (): Promise<FormDataMember[]> => {
    if (!session) return []
    const appSet = deps.appSet()
    await appSet.openMembers()
    const scope = setScopeDocuments(appSet.setSession.getState().members, (id) =>
      sheetStores.viewOf(id),
    )
    if (scope.missing.length) toast.warning(`Not found, left out: ${scope.missing.join(', ')}.`)
    const members = await Promise.all(scope.documents.map((d) => formDataMember(d.documentId)))
    return members.filter((member): member is FormDataMember => !!member)
  }
  /**
   * File › Import › Form data (FA38): a CSV, FDF or XFDF file filled by name, one undo step per
   * PDF; a CSV naming documents fills the active set's members. The report lists what was not taken.
   */
  const importFormData = async () => {
    const documentId = activeId
    if (!session || !documentId) return
    const [file] = await files.pickFiles(FORM_DATA_ACCEPT)
    if (!file) return
    const read = readFormData(new Uint8Array(await file.arrayBuffer()))
    if ('refusal' in read) return void toast.error(read.refusal)
    const inSet = read.format === 'csv' && rowsNameDocuments(read.rows) && !!deps.appSet().scope
    const members = inSet
      ? await formDataSetMembers()
      : [await formDataMember(documentId)].filter((m): m is FormDataMember => !!m)
    // Typed values pass the fields' formats and ranges (FA25, FA27).
    const plans = formDataImportPlans(read.rows, members, {
      validate: checkFormFieldText,
    })
    if ('refusal' in plans) return void toast.error(plans.refusal)
    const refusals = new Map<string, string>()
    for (const { documentId: id, plan } of plans.plans) {
      if (!plan.values.length) continue
      const refusal = runFor(id)(setFormValuesMutation(plan.values))
      if (refusal) refusals.set(id, refusal)
    }
    const report = formDataReport(plans, refusals)
    if (formDataReportNeedsDialog(report)) setFormDataReportShown(report)
    else toast(`Filled ${report.filled === 1 ? 'one value' : `${report.filled} values`}.`)
  }
  return { formDataMember, formDataSetMembers, importFormData }
}
