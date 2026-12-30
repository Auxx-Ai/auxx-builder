/**
 * The values an owned or file form shows (integration of `FA-g` and `FA-j`): `records.formValues`
 * with each resolved data link's value (`resolveFormLinks`) and then every calculated field
 * computed from them (`computedFormValues`), so a calculation that reads a linked field follows it.
 * Drawing, fill and export read the same values through this one function. The same object when
 * nothing differs.
 */
import { type PdfFormValues, sameFormValue } from '../model/form'
import { computedFormValues, type PdfCalculatedFormField } from './calculations'
import type { FormLinkResolution } from './links'

/** `values` with the linked fields' values of `links` (unresolved links keep their own). */
export function linkedFormValues(
  values: PdfFormValues | undefined,
  links: FormLinkResolution | null | undefined,
): PdfFormValues | undefined {
  if (!links?.byName.size) return values
  let out: PdfFormValues | undefined
  for (const resolved of links.byName.values()) {
    if (resolved.unresolved || resolved.value === null) continue
    const current =
      values && Object.hasOwn(values, resolved.name) ? values[resolved.name] : undefined
    if (current !== undefined && sameFormValue(current, resolved.value)) continue
    out ??= { ...values }
    out[resolved.name] = resolved.value
  }
  return out ?? values
}

/** What the fields of `form` show: linked values, then calculations (module notes). */
export function shownFormValues(
  values: PdfFormValues | undefined,
  form: { readonly fields: readonly PdfCalculatedFormField[] },
  links: FormLinkResolution | null | undefined,
): PdfFormValues | undefined {
  return computedFormValues(form, linkedFormValues(values, links))
}

/**
 * Per widget id, the value a page-dependent link shows on that widget where it differs from its
 * field's (FA35); null without such widgets.
 */
export function linkedWidgetValues(
  links: FormLinkResolution | null | undefined,
): ReadonlyMap<string, PdfFormValues[string] | null> | null {
  if (!links?.byName.size) return null
  let out: Map<string, PdfFormValues[string] | null> | null = null
  for (const resolved of links.byName.values()) {
    if (resolved.unresolved) continue
    for (const [widgetId, value] of resolved.widgetValues) {
      if (
        value === resolved.value ||
        (value !== null && resolved.value !== null && sameFormValue(value, resolved.value))
      )
        continue
      out ??= new Map()
      out.set(widgetId, value)
    }
  }
  return out
}
