/**
 * The values the Edit form Inspector shows for selected field boxes (`FA-e`): one value per row, or
 * Mixed when the boxes (or their fields) differ, as the combined inspector. Pure: the component
 * reads these and writes through the session's queued commands.
 */
import type { FormulaFieldProblem, FormulaToken } from '../../ui/formula-field/formula-field'
import type { PdfDocumentForm, PdfDocumentPageWidget } from '../forms/document-form'
import type { PdfFormValue } from '../model/form'
import {
  formCalculationCycle,
  formCalculationError,
  parseFormCalculation,
  type PdfFieldFormat,
  type PdfFormFieldKind,
  type PdfFormFieldRecord,
  type PdfFormWidgetStyle,
} from '../model/owned-form'
import type { PdfFieldState } from './markup-fields'

/** The selected boxes that the form has, in selection order. */
export function selectedFormWidgets(
  form: PdfDocumentForm,
  widgetIds: readonly string[],
): PdfDocumentPageWidget[] {
  return widgetIds.flatMap((id) => {
    const entry = form.widgetById(id)
    return entry ? [entry] : []
  })
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** One value over `items` by `read`: the value, or Mixed. */
export function sharedValue<T, V>(items: readonly T[], read: (item: T) => V): PdfFieldState<V> {
  if (!items.length) return { value: undefined, mixed: false }
  const first = read(items[0])
  return items.every((item) => same(read(item), first))
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

/** The fields of the boxes, each once. */
export function selectedFormFields(entries: readonly PdfDocumentPageWidget[]) {
  const out: PdfDocumentPageWidget['field'][] = []
  for (const { field } of entries) if (!out.some((f) => f.id === field.id)) out.push(field)
  return out
}

/** The style a box shows: its record's, or the defaults for a file's box (adopted on change). */
export function widgetStyleOf(entry: PdfDocumentPageWidget): PdfFormWidgetStyle {
  return (
    entry.widget.record?.style ?? {
      font: 'helvetica',
      fontSize: entry.widget.fontSizePt || 'auto',
      textColor: '#000000',
      borderWidth: 1,
      borderStyle: 'solid',
    }
  )
}

/** The record of a field, or the parts a file's field shows. */
export function fieldRecordOf(field: PdfDocumentPageWidget['field']): Partial<PdfFormFieldRecord> {
  if (field.record) return field.record
  return {
    name: field.name,
    kind: field.kind,
    required: field.required,
    readOnly: field.readOnly,
    ...(field.tooltip !== undefined ? { tooltip: field.tooltip } : {}),
    ...(field.format ? { format: field.format } : {}),
    ...(field.calculate !== undefined ? { calculate: field.calculate } : {}),
    ...(field.options
      ? {
          choice: {
            options: field.options,
            ...(field.editable ? { editable: true } : {}),
            ...(field.multiSelect ? { multiSelect: true } : {}),
          },
        }
      : {}),
    ...(field.multiline !== undefined
      ? {
          text: {
            align: field.widgets[0]?.align ?? 'left',
            ...(field.multiline ? { multiline: true } : {}),
            ...(field.comb ? { comb: true } : {}),
            ...(field.password ? { password: true } : {}),
            ...(field.maxLength ? { maxLength: field.maxLength } : {}),
          },
        }
      : {}),
  }
}

/** The kind of the Kind section: one kind for every field, else null (no kind section). */
export function sharedKind(fields: readonly { kind: PdfFormFieldKind }[]): PdfFormFieldKind | null {
  const kinds = new Set(fields.map((field) => field.kind))
  return kinds.size === 1 ? [...kinds][0] : null
}

/** The Format section's kinds (FA27). */
export const FORMAT_KINDS = ['none', 'number', 'percent', 'date', 'time', 'special'] as const
export type FormatKind = (typeof FORMAT_KINDS)[number]

/** A format of `kind` with its defaults (None: undefined). */
export function defaultFormat(kind: FormatKind): PdfFieldFormat | undefined {
  switch (kind) {
    case 'number':
      return { kind: 'number', decimals: 2, separator: 'comma-dot', negative: 'minus' }
    case 'percent':
      return { kind: 'percent', decimals: 2, separator: 'comma-dot' }
    case 'date':
      return { kind: 'date', pattern: 'mm/dd/yyyy' }
    case 'time':
      return { kind: 'time', pattern: 'HH:MM' }
    case 'special':
      return { kind: 'special', special: 'zip' }
    default:
      return undefined
  }
}

/**
 * Why `formula` cannot be the calculation of `field` among `fields` (FA26), or null: the model's
 * check (syntax, names, translation) and a cycle through the other calculations.
 */
export function calculationEntryError(
  field: { name: string },
  formula: string,
  fields: readonly PdfFormFieldRecord[],
): string | null {
  if (!formula.trim()) return null
  const names = new Set(fields.map((f) => f.name))
  const error = formCalculationError(field.name, formula, names)
  if (error) return error
  const next = fields.map((f) => (f.name === field.name ? { ...f, calculate: formula } : f))
  const cycle = formCalculationCycle(next)
  return cycle ? `The calculations go round in a circle: ${cycle.join(' → ')}.` : null
}

/**
 * The names a calculation of `fields` may read, as formula field tokens: every other field of the
 * form, by name, with its kind.
 */
export function formCalculationTokens(
  fields: readonly { name: string }[],
  all: readonly Pick<PdfFormFieldRecord, 'id' | 'name' | 'kind'>[],
  kindLabel: (kind: PdfFormFieldKind) => string,
): FormulaToken[] {
  const own = new Set(fields.map((field) => field.name))
  return all
    .filter((field) => !own.has(field.name))
    .map((field) => ({
      kind: 'field',
      id: field.id,
      name: field.name,
      group: 'Fields',
      description: kindLabel(field.kind),
    }))
}

/**
 * The live check of a calculation of `fields`: where it does not parse, else what
 * `calculationEntryError` refuses for one of them.
 */
export const formCalculationCheck =
  (fields: readonly { name: string }[], all: readonly PdfFormFieldRecord[]) =>
  (formula: string): FormulaFieldProblem[] => {
    if (!formula.trim()) return []
    const parsed = parseFormCalculation(formula)
    if (!parsed.ok) return [{ message: parsed.error, from: parsed.from, to: parsed.to }]
    for (const field of fields) {
      const error = calculationEntryError(field, formula, all)
      if (error) return [{ message: error }]
    }
    return []
  }

/** A default value as text (text fields and dropdowns). */
export function defaultValueText(value: PdfFormValue | undefined): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.join(', ')
  return ''
}
