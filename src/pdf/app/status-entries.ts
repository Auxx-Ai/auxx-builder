/**
 * The PDF's own action bar field kinds (`PdfAppStatusField`) as entries of the command line at the
 * cursor. Each writes through the bar's `emit` with the value the drawn field emits
 * (`renderPdfStatusField`): a compound field (the Line row, the text style row) becomes one entry
 * per part under the part's field name, the Fields chip one entry per field and an Edge tags chip
 * one per set. The Signature dropdown, the Pattern and the breadcrumb are not typeable.
 *
 * Drilled into a count's item or an edge, the bar's fields are the same entries, each result naming
 * what it writes: `hei 4` reads "Height · 4.00 m (this item)"; a value the field refuses shows the
 * field's reason and Enter does nothing (`fieldBarCommandEntries` for the field rows alone).
 */
import { PDF_LINE_PATTERNS, type PdfLinePattern } from '../../model/sketch'
import type { BarCommandEntry, BarCommandResult } from '../../shell/command-line/contracts'
import { aliasesOf } from '../../shell/command-line/contracts'
import {
  choiceEntry,
  colorEntry,
  numberEntry,
  parsedNumber,
  refused,
  switchEntry,
  textEntry,
} from '../../shell/command-line/entry-kinds'
import { defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'
import { fieldRowMark } from '../inspector/field-rows'
import { fieldReadOnlyMessage } from '../model/field'
import { FIELD_MIXED, fieldNumberRefusal } from '../selection-bar/field-chip'
import { ZONE_LENGTH_FALLBACK } from '../takeoff/zone-values'
import type { StatusFieldTranslator } from '../../shell/command-line/status-bar-entries'
import type { StatusFieldEmit } from '../../shell/ui/tool-status-bar'
import {
  LINE_PATTERN_LABELS,
  MAX_FONT_SIZE_PT,
  MAX_LINE_WIDTH_PT,
} from '../inspector/markup-fields'
import {
  categoryChipValue,
  edgeTagChipValue,
  FIELD_RESET_VALUE,
  fieldChipValue,
  type PdfAppStatusField,
  type PdfBarOpacity,
  type PdfBarValue,
  type PdfFieldNumberStatusField,
  type PdfFieldsStatusField,
  type PdfToolStatusField,
} from '../tools/common'

/** What a mixed value reads. */
const MIXED = 'Mixed'

/** Emits `value` for the part `name` of a compound field (as `renderPdfStatusField` does). */
const part =
  (emit: StatusFieldEmit<PdfAppStatusField>, field: PdfAppStatusField) =>
  (name: string, value: number | string | boolean) =>
    emit({ ...field, field: name } as PdfToolStatusField, value)

/** A part's value, or "Mixed". */
const shown = <V>(state: PdfBarValue<V>): V | undefined => (state.mixed ? undefined : state.value)

/** A color's opacity part as its own entry. */
const opacityEntry = (
  opacity: PdfBarOpacity,
  label: string,
  set: (name: string, value: number) => void,
): BarCommandEntry =>
  numberEntry({
    id: opacity.field,
    label: `${label} opacity`,
    kind: 'number',
    ...(opacity.mixed ? { current: MIXED } : { value: opacity.value ?? 100 }),
    min: opacity.min,
    max: 100,
    unit: '%',
    set: (percent) => set(opacity.field, percent),
  })

export const translatePdfStatusField: StatusFieldTranslator<PdfAppStatusField> = (field, emit) => {
  if ('disabled' in field && field.disabled) return null
  switch (field.kind) {
    // Detect's split button: the switch, then the option.
    case 'detect':
      return [
        switchEntry({
          id: field.field,
          label: field.label,
          on: field.on,
          set: (on) => emit(field, on),
        }),
        choiceEntry({
          id: field.optionField,
          label: `${field.label} option`,
          value: field.option,
          options: field.choices.map(({ value, label }) => ({ value, label })),
          pick: (value) => emit({ ...field, field: field.optionField }, value),
        }),
      ]
    case 'toggle':
      return switchEntry({
        id: field.field,
        label: field.label,
        aliases: aliasesOf(field),
        on: field.on,
        set: (on) => emit(field, on),
      })
    case 'category-value': {
      // A name typed for a zone: a value of its first set (the first object set without one).
      const sets = field.sets.filter((row) => !row.readOnlyReason)
      const set = sets.find((row) => row.chosen.length) ?? sets[0]
      if (!set) return null
      return textEntry({
        id: field.field,
        label: field.label,
        aliases: aliasesOf(field),
        value: field.summary,
        set: (text) => {
          if (text.trim() && text.trim() !== set.chosen[0]?.name)
            emit(field, categoryChipValue(set.id, text.trim()))
        },
      })
    }
    case 'name':
      return textEntry({
        id: field.field,
        label: field.label,
        aliases: aliasesOf(field),
        value: field.value,
        set: (text) => {
          if (text.trim() !== field.value) emit(field, text.trim())
        },
      })
    case 'fill': {
      const color = colorEntry({
        id: field.field,
        label: field.label,
        aliases: aliasesOf(field),
        value: shown(field.value),
        allowNone: !field.noNone,
        set: (next) => emit(field, next ?? 'none'),
      })
      return field.opacity
        ? [color, opacityEntry(field.opacity, field.label, part(emit, field))]
        : color
    }
    case 'line-style': {
      const set = part(emit, field)
      const entries: BarCommandEntry[] = []
      if (field.widthPt)
        entries.push(
          numberEntry({
            id: 'style.lineWidthPt',
            label: 'Line width',
            aliases: ['width'],
            kind: 'number',
            ...(field.widthPt.mixed ? { current: MIXED } : { value: field.widthPt.value ?? 0 }),
            min: 0,
            max: MAX_LINE_WIDTH_PT,
            unit: 'pt',
            set: (pt) => set('style.lineWidthPt', pt),
          }),
        )
      if (field.pattern)
        entries.push(
          choiceEntry({
            id: 'style.linePattern',
            label: 'Line pattern',
            aliases: ['pattern'],
            ...(field.pattern.mixed
              ? { current: MIXED }
              : field.pattern.value !== undefined
                ? { value: field.pattern.value }
                : {}),
            options: PDF_LINE_PATTERNS.map((pattern: PdfLinePattern) => ({
              value: pattern,
              label: LINE_PATTERN_LABELS[pattern],
            })),
            pick: (pattern) => set('style.linePattern', pattern),
          }),
        )
      if (field.color)
        entries.push(
          colorEntry({
            id: 'style.strokeColor',
            label: field.colorLabel,
            aliases: ['line color'],
            value: shown(field.color),
            allowNone: field.allowNone,
            set: (color) => set('style.strokeColor', color ?? 'none'),
          }),
        )
      if (field.opacity) entries.push(opacityEntry(field.opacity, field.colorLabel, set))
      return entries
    }
    case 'text-style': {
      const set = part(emit, field)
      const entries: BarCommandEntry[] = []
      if (field.sizePt)
        entries.push(
          numberEntry({
            id: 'font.sizePt',
            label: 'Font size',
            aliases: ['size'],
            kind: 'number',
            ...(field.sizePt.mixed ? { current: MIXED } : { value: field.sizePt.value ?? 0 }),
            min: 1,
            max: MAX_FONT_SIZE_PT,
            unit: 'pt',
            set: (pt) => set('font.sizePt', pt),
          }),
        )
      const toggles = [
        ['font.bold', 'Bold', field.bold],
        ['font.italic', 'Italic', field.italic],
        ['font.underline', 'Underline', field.underline],
        ['font.strike', 'Strikethrough', field.strike],
      ] as const
      for (const [name, label, state] of toggles)
        if (state)
          entries.push(
            switchEntry({
              id: name,
              label,
              // A mixed style reads off: the name alone turns it on, as the button does.
              on: !state.mixed && !!state.value,
              set: (on) => set(name, on),
            }),
          )
      if (field.color)
        entries.push(
          colorEntry({
            id: 'font.color',
            label: 'Text color',
            value: shown(field.color),
            allowNone: false,
            set: (color) => {
              if (color) set('font.color', color)
            },
          }),
        )
      return entries
    }
    case 'fields':
      return fieldsChipEntries(field, emit)
    case 'field-number':
      return fieldNumberEntry(field, emit)
    case 'field-crumb':
    case 'field-rows':
    case 'slope-arrow':
      return null
    case 'edge-tags':
      return field.sets.map((set) => {
        const on = new Set(set.values.filter((v) => (v.on ?? 'all') === 'all').map((v) => v.name))
        // Picking a value toggles it on every edge: an applied value is removed, others added.
        const entry = choiceEntry({
          id: `${field.field}:${set.id}`,
          label: set.name,
          current: set.values.map((v) => v.name).join(', ') || 'None',
          options: set.options.map((option) => ({ value: option.value, label: option.label })),
          pick: (name) =>
            emit(field, edgeTagChipValue(set.id, on.has(name) ? 'remove' : 'add', name)),
        })
        return {
          ...entry,
          resolve: (rest: string) =>
            entry
              .resolve(rest)
              .map((row) =>
                row.invalid
                  ? row
                  : { ...row, detail: `${on.has(row.id) ? 'Remove' : 'Add'} ${row.detail}` },
              ),
        }
      })
    default:
      return null
  }
}

// ── Fields ──────────────────────────────────────────────────────

type FieldEmit = (field: PdfAppStatusField, value: number | string | boolean) => void

/** A detail with what it writes while drilled in: "4.00 m (this item)". */
const scoped = (detail: string, scope: string | undefined) =>
  scope ? `${detail} (${scope})` : detail

/** What typed after a field's name resets it ("hei reset", "pha clear"). */
const RESET_WORDS = ['reset', 'clear']

/** The id of a Reset result. */
const RESET_ID = '\u0000reset'

/**
 * The Fields chip as one entry per field (CL7: the bar's rows, in bar order): its choices to pick
 * (`pha tow` → Tower), Reset while a value is held here; on a field of several values the value
 * picked is added or taken off. Each detail names what it writes while drilled in.
 */
function fieldsChipEntries(field: PdfFieldsStatusField, emit: FieldEmit): BarCommandEntry[] {
  const send = (fieldId: string, op: 'set' | 'add' | 'remove' | 'clear', name = '') =>
    emit(field, fieldChipValue(fieldId, op, name))
  return field.rows.map((row) => {
    const mixed = !row.several && row.chosen.some((value) => value.on === 'some')
    const on = new Set(
      row.chosen.filter((value) => (value.on ?? 'all') === 'all').map((value) => value.name),
    )
    const current = mixed ? FIELD_MIXED : row.chosen.map((value) => value.name).join(', ')
    const sourceMark =
      row.source !== undefined
        ? {
            sourceMark: {
              ...fieldRowMark(row.source),
              label: row.origin ? `${row.name}: ${row.origin}` : row.name,
            },
          }
        : {}
    const entry = choiceEntry({
      id: `${field.field}:${row.id}`,
      label: row.name,
      ...(!row.several && !mixed && row.chosen[0]
        ? { value: row.chosen[0].name }
        : current
          ? { current }
          : {}),
      options: row.options.map((option) => ({ value: option.value, label: option.label })),
      pick: (name) =>
        row.several
          ? send(row.id, on.has(name) ? 'remove' : 'add', name)
          : send(row.id, 'set', name),
    })
    const reset: BarCommandResult = {
      id: RESET_ID,
      detail: scoped('Reset', field.scope),
      apply: () => send(row.id, 'clear'),
    }
    return {
      ...entry,
      ...sourceMark,
      resolve: (rest: string) => {
        // F23: `/` refuses with the reason, as the bar does.
        if (row.readOnly) return [refused('read-only', current, fieldReadOnlyMessage(row.name))]
        if (row.own !== 'none' && RESET_WORDS.includes(rest.trim().toLowerCase())) return [reset]
        return entry.resolve(rest).map((result) => {
          if (result.invalid) return result
          const detail = row.several
            ? `${on.has(result.id) ? 'Remove' : 'Add'} ${result.detail}`
            : result.detail
          return { ...result, detail: scoped(detail, field.scope) }
        })
      },
    }
  })
}

/** A number row's value as the bar shows it: "4.00 m", "×9", "40 kg/m³"; Mixed; '' for none. */
export function fieldNumberText(
  field: Pick<
    PdfFieldNumberStatusField,
    'numberKind' | 'preferences' | 'unit' | 'measured' | 'repeat' | 'mixed'
  >,
  value: number | null,
): string {
  if (value === null) return field.mixed ? FIELD_MIXED : ''
  if (field.repeat) return `×${value}`
  if (field.measured) return field.measured.text(value)
  if (field.numberKind === 'length')
    return formatDisplayLength(value, field.preferences ?? ZONE_LENGTH_FALLBACK)
  return field.unit ? `${value} ${field.unit}` : String(value)
}

/**
 * The value typed for a number row (a length in the row's units, "×9" or "9" for Repeat, a number
 * with or without its unit), or the field's reason it is refused.
 */
export function parseFieldNumber(
  field: Pick<
    PdfFieldNumberStatusField,
    'label' | 'numberKind' | 'preferences' | 'unit' | 'measured' | 'repeat' | 'disabledReason'
  >,
  text: string,
): { value: number } | { error: string } {
  if (field.disabledReason) return { error: field.disabledReason }
  const typed = text.trim()
  if (!typed) return { error: `Type a ${field.label.toLowerCase()}` }
  let value: number | null
  if (field.measured) {
    const parsed = field.measured.parse(typed)
    if (!parsed.ok) return { error: parsed.error }
    value = parsed.value
  } else if (field.numberKind === 'length') {
    const parsed = parseLength(typed, defaultUnitFor(field.preferences ?? ZONE_LENGTH_FALLBACK))
    if (!parsed.ok) return { error: parsed.error }
    value = parsed.millimeters
  } else {
    value = parsedNumber(field.repeat ? typed.replace(/^[×x*]\s*/i, '') : typed, field.unit)
    if (value === null) return { error: `Type a number for ${field.label}` }
  }
  const refusal = fieldNumberRefusal(field, value)
  return refusal ? { error: refusal } : { value }
}

/**
 * A number row as an entry: `hei 4` → "Height · 4.00 m (this item)"; Reset while a value is held
 * here; a value the field refuses (a length of 0, Repeat 2.5, a field the drawing reads on an item)
 * shows the field's reason.
 */
function fieldNumberEntry(field: PdfFieldNumberStatusField, emit: FieldEmit): BarCommandEntry {
  const current = fieldNumberText(field, field.value)
  return {
    id: field.field,
    label: field.label,
    kind: field.numberKind === 'length' ? 'length' : 'number',
    ...(current ? { current } : {}),
    ...(field.source !== undefined
      ? {
          sourceMark: {
            ...fieldRowMark(field.source),
            label: field.origin ? `${field.label}: ${field.origin}` : field.label,
          },
        }
      : {}),
    resolve: (rest) => {
      const typed = rest.trim()
      if (!typed)
        return [refused('current', current || '(No value)', `Type a ${field.label.toLowerCase()}`)]
      if (field.own !== 'none' && RESET_WORDS.includes(typed.toLowerCase()))
        return [
          {
            id: RESET_ID,
            detail: scoped('Reset', field.scope),
            apply: () => emit(field, FIELD_RESET_VALUE),
          },
        ]
      const parsed = parseFieldNumber(field, typed)
      if ('error' in parsed) return [refused('invalid', typed, parsed.error)]
      return [
        {
          id: String(parsed.value),
          detail: scoped(fieldNumberText({ ...field, mixed: false }, parsed.value), field.scope),
          apply: () => emit(field, parsed.value),
        },
      ]
    },
  }
}

/**
 * The bar's field rows as entries of the command line at the cursor (CL3, CL7) for a bar that
 * draws them outside a `StatusFields` row: the Fields chip and the number rows; others skipped.
 * Writes through `emit`, as a click in the bar does.
 */
export function fieldBarCommandEntries(
  rows: readonly PdfAppStatusField[],
  emit: FieldEmit,
): BarCommandEntry[] {
  return rows.flatMap((row) => {
    if (row.kind === 'fields') return fieldsChipEntries(row, emit)
    if (row.kind === 'field-number') return [fieldNumberEntry(row, emit)]
    return []
  })
}
