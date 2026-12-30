/**
 * The Markups List's grid fields: the rows carry typed values and each column's `GridField` writes
 * them as the list shows them.
 *
 * - Quantity columns hold a `MarkupsListMeasureValue` (a real quantity with the format of its
 *   markup's scale, or of a total's first calibrated measurement), written by
 *   `formatMeasureQuantity`, so one column mixes feet and meters as the list always has; copied,
 *   the number goes out in the format's unit for a spreadsheet.
 * - Custom number and formula columns hold numbers written with the column's decimals; Status and
 *   Layer hold ids (names across a set) shown by name; Comments a note's text or the reply count, as text.
 * - A cell may also hold plain text (Not calibrated, a point row's "Point 3", a formula's yes or
 *   no): every field here writes text as it is.
 */
import {
  choiceField,
  type GridChoice,
  type GridField,
  parseNumberText,
  textField,
} from '../../ui/grid/fields'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfCustomColumn } from '../model/markups-list'
import {
  formatMeasureQuantity,
  measureQuantityInUnit,
  type PdfMeasureQuantityKind,
} from '../measure/format'
import { formatCustomNumber } from './custom-columns'

/** A quantity cell: a real quantity (mm, mm², mm³, items) and the format it is written in. */
export interface MarkupsListMeasureValue {
  amount: number
  quantity: PdfMeasureQuantityKind
  /** `null`: no scale (a count needs none; other quantities show blank). */
  format: PdfMeasureFormat | null
}

export const isMeasureValue = (value: unknown): value is MarkupsListMeasureValue =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as MarkupsListMeasureValue).amount === 'number' &&
  typeof (value as MarkupsListMeasureValue).quantity === 'string'

/** A quantity's text: a count as is, others in the format, blank without one. */
export function formatMeasureValue(value: MarkupsListMeasureValue): string {
  if (value.quantity === 'count') return String(value.amount)
  return value.format ? formatMeasureQuantity(value.amount, value.quantity, value.format) : ''
}

const textOf = (value: unknown): string =>
  value == null ? '' : typeof value === 'string' ? value : String(value)

const refused = { ok: false, reason: 'read-only' } as const

/**
 * A Label cell: the label as shown (`EQ (measured 12′-3″)` for a dimension text without its value)
 * and its saved text with references in brackets (LB14), which the cell's editor starts from, so an
 * edit keeps the references.
 */
export interface MarkupsListLabelValue {
  shown: string
  text: string
}

export const isLabelValue = (value: unknown): value is MarkupsListLabelValue =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as MarkupsListLabelValue).shown === 'string' &&
  typeof (value as MarkupsListLabelValue).text === 'string'

/** The Label column: the label as shown at rest and copied, its saved text in the editor. */
export function labelListField(): GridField {
  const base = textField()
  const shown = (value: unknown) => (isLabelValue(value) ? value.shown : textOf(value))
  return {
    ...base,
    format: shown,
    seed: (value) => (isLabelValue(value) ? value.text : textOf(value)),
    // Typed text is saved as typed: an empty text follows the type again.
    parse: (text) => ({ ok: true, value: text === '' ? null : text }),
    clip: (value) => [{ text: shown(value) }],
  }
}

/** A quantity column: read only, written in its value's format, copied as a number. */
export function measureField(): GridField {
  const format = (value: unknown) =>
    isMeasureValue(value) ? formatMeasureValue(value) : textOf(value)
  return {
    type: 'number',
    align: 'end',
    format,
    seed: format,
    parse: () => refused,
    aggregate: 'none',
    clip: (value) => {
      if (!isMeasureValue(value)) return [{ text: textOf(value) }]
      const text = formatMeasureValue(value)
      if (!text) return [{ text }]
      const number =
        value.quantity === 'count' || !value.format
          ? value.amount
          : measureQuantityInUnit(value.amount, value.quantity, value.format)
      return [{ text, number, format: 'number' }]
    },
    // Another column's quantity never lands here as is (the column takes no edits anyway).
    accepts: () => false,
  }
}

/**
 * A custom number or formula column: numbers with the column's decimals (`formatCustomNumber`);
 * typed text reads as a number (a comma decimal too), blank clears it.
 */
export function customNumberField(decimals: number | undefined): GridField {
  const format = (value: unknown) =>
    typeof value === 'number' ? formatCustomNumber(value, decimals) : textOf(value)
  return {
    type: 'number',
    align: 'end',
    format,
    seed: (value) => (typeof value === 'number' ? String(value) : textOf(value)),
    parse: (text) => {
      const typed = text.trim()
      if (!typed) return { ok: true, value: null }
      const comma = Number(typed.replace(',', '.'))
      const number = Number.isFinite(comma) ? comma : parseNumberText(typed)
      return number === null ? { ok: false, reason: 'not-a-number' } : { ok: true, value: number }
    },
    aggregate: 'none',
    clip: (value) =>
      typeof value === 'number'
        ? [{ text: format(value), number: value, format: 'number' }]
        : [{ text: textOf(value) }],
    accepts: (value) => value === null || typeof value === 'number',
  }
}

/** Text, right aligned for the columns the list right-aligns (Factor, Rotation, Slope, Waste). */
export function listTextField(align: 'start' | 'end' = 'start'): GridField {
  return align === 'end' ? { ...textField(), align } : textField()
}

/** A custom choice column: one of its choices, or none. */
export const customChoiceField = (column: PdfCustomColumn): GridField =>
  choiceField((column.choices ?? []).map((choice) => ({ value: choice, label: choice })))

/** Status or Layer: ids (names across a set) shown by name. */
export const listChoiceField = (choices: readonly GridChoice[]): GridField => choiceField(choices)
