/**
 * The export hooks of an owned form (integration of the form authoring packages): one place that
 * gives `writeOwnedForm` (`owned-form.ts`) what the later packages add, so every export and Save
 * writes them the same way:
 *
 * - **Formats** (FA27, `FA-f`): the shown text in appearances (`formatValue`) and the field's
 *   Acrobat `/AA /F`, `/K`, `/V` scripts (`fieldFormatScripts`).
 * - **Calculations** (FA26, `FA-g`): each calculated field's `/AA /C` (`calculationScript`) and the
 *   `/CO` order (`calculationOrder`, names turned into field ids). Written only here: the
 *   older `writeFormCalculations` pass after the form is not run for owned forms.
 * - **Tab order** (FA33, `FA-h`): the pages' widget order (`formExportTabOrder`).
 * - **Values** (FA26, FA35, `FA-g`, `FA-j`): linked fields' values (`formLinkExport`; per widget for
 *   page-dependent links) and the calculated fields' computed values (`shownFormValues`), so a
 *   viewer without JavaScript shows them too.
 *
 * - **Buttons and signature fields** (FA28, FA29, `FA-k`): a push button's `/A` (`buttonAction`)
 *   and `/SigFlags` (`sigFlags`). Buttons' images are embedded by the export
 *   (`embedFormButtonImages`) and given to the appearance writer as `images`.
 *
 * A caller's own hooks (`PdfMarkupExportOptions.formHooks`) win key by key.
 */
import type { PdfDocument } from '../model/document'
import type { PdfFormValue } from '../model/form'
import { documentForm } from '../forms/document-form'
import { calculationOrder, calculationScript } from '../forms/calculations'
import { fieldFormatScripts, fieldFormat, formatValue } from '../forms/formats'
import { type FormLinkContext, formLinkExport, resolveFormLinks } from '../forms/links'
import { shownFormValues } from '../forms/shown-values'
import { formExportTabOrder } from '../forms/tab-order-sort'
import { buttonAction, sigFlags } from './form-buttons'
import type { OwnedFormExportHooks, OwnedFormResolvedValue } from './owned-form'

/** The hooks for `document`'s owned form; `linkContext` resolves its data links (default: now). */
export function documentFormExportHooks(
  document: PdfDocument,
  linkContext: FormLinkContext = { now: new Date() },
): OwnedFormExportHooks {
  const form = documentForm(document, null)
  const links = form.fields.some((field) => field.link)
    ? resolveFormLinks(document, form, linkContext)
    : null
  const linkExport = links ? formLinkExport(links) : null
  const values = document.records.formValues
  const shown = shownFormValues(values, form, links)
  const tabOrder = new Map(
    formExportTabOrder(document).map((page) => [page.pageId, page.widgetIds] as const),
  )
  return {
    formatValue: (field, text) => (fieldFormat(field) ? formatValue(field, text) : text),
    formatActions: (field) => {
      const scripts = fieldFormatScripts(field.format)
      return scripts.format || scripts.keystroke || scripts.validate ? scripts : null
    },
    calculationScript: (field) => calculationScript(field),
    calculationOrder: (owned) => {
      const ids = new Map(owned.fields.map((field) => [field.name, field.id]))
      return calculationOrder(owned).flatMap((name) => {
        const id = ids.get(name)
        return id ? [id] : []
      })
    },
    pageWidgetOrder: (pageId, owned) => tabOrder.get(pageId) ?? owned.tabOrder[pageId] ?? [],
    resolvedValue: (field, saved): OwnedFormResolvedValue | null => {
      const linked = linkExport?.values.get(field.name)
      if (linked !== undefined) {
        const widgets = new Map<string, PdfFormValue | null>()
        for (const widget of field.widgets) {
          const own = linkExport?.widgetAppearances.get(widget.id)
          if (own !== undefined) widgets.set(widget.id, own)
        }
        return widgets.size ? { value: linked, widgets } : { value: linked }
      }
      if (field.calculate === undefined || shown === values) return null
      const computed = shown && Object.hasOwn(shown, field.name) ? shown[field.name] : undefined
      return computed === undefined || computed === saved ? null : { value: computed }
    },
    buttonAction,
    sigFlags,
  }
}
