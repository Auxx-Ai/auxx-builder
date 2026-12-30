/**
 * The text of a label (PDF schema 48): literal text with references in brackets by a stable key,
 * saved as one string (`labelText` on measurement types, markup types and markups). `Wall: [value]
 * TYP` writes `Wall: `, the value and ` TYP`; `\[` is a literal bracket and `\\` a literal
 * backslash before one. Line breaks are literal `\n`: a label may have several lines. An empty
 * label draws nothing.
 *
 * The keys (LB12): `value` (a dimension's value with its kind mark), `type` (the type's name),
 * `name` (a condition's or a zone's name), `q:1` to `q:3` (a condition's quantities),
 * `field:<fieldId>` (the value of any takeoff field: a choice's name, a number or length, Repeat as
 * ×N; on a zone, the value the zone gives; the id is all after the first colon, so Repeat's
 * `field:repeat` is `field:field:repeat`), `col:<columnId>` (a Markups List custom column),
 * `subject`, `author`, `status`, `layer` and `page` (the page label). Before takeoff fields,
 * `zone:<setId>` and `zone:<setId>:<propertyId>` named a category set's value and a property of it,
 * and `list:<name>` a condition's input or formula; they still read, as the field of that id or
 * name. A key nothing knows stays a reference: the field shows it as an unknown badge and it draws
 * nothing.
 *
 * The syntax itself (parts, escapes, lines, the value's line and the lines above a dimension line)
 * is shared with Auxx Builder's dimension labels and lives in `src/model/annotation-label.ts`; this
 * file re-exports it and keeps the PDF keys.
 *
 * Pure: no document. What a reference resolves to is `src/pdf/measure/label.ts`'s.
 */
import { ROWS_TOTAL_MARK } from '../../project-records/rows-names'
import {
  escapeLabelLiteral,
  LABEL_REF_KEYS,
  labelLines,
  parseLabelText,
  type LabelPart,
  type LabelReference,
} from '../../model/annotation-label'
import { PDF_DIMENSION_MEASUREMENT_KINDS, type PdfMeasurementKind } from './measurement'
import type { PdfMarkupKind } from './markup'

export {
  dimensionLinesAbove,
  escapeLabelLiteral,
  labelHasRef,
  labelLines,
  labelValueLine,
  parseLabelText,
  serializeLabelParts,
} from '../../model/annotation-label'

/** One part of a label: literal text, or a reference by its key (the shared `LabelPart`). */
export type PdfLabelPart = LabelPart

/** A reference read from its key; `unknown` for a key this build does not know. */
export type PdfLabelRef =
  | { kind: 'value' }
  | { kind: 'type' }
  | { kind: 'name' }
  | { kind: 'quantity'; number: 1 | 2 | 3 }
  /** takeoff-fields.md F12, F18: the part's value of a takeoff field (or a measure, or Repeat). */
  | { kind: 'field'; fieldId: string }
  /** Before takeoff fields: a category set's value, or a property of it (read as fields). */
  | { kind: 'zone'; setId: string; propertyId?: string }
  | { kind: 'column'; columnId: string }
  /** An input or formula of the condition's list by name; read as the field so named. */
  | { kind: 'list'; name: string }
  | { kind: 'subject' }
  | { kind: 'author' }
  | { kind: 'status' }
  | { kind: 'layer' }
  | { kind: 'page' }
  | { kind: 'unknown'; key: string }

/** The keys of the references (LB14), as the agent tools and the field write them. */
export const LABEL_KEYS = Object.freeze({
  value: LABEL_REF_KEYS.value,
  type: LABEL_REF_KEYS.type,
  name: 'name',
  quantity: (number: 1 | 2 | 3) => `q:${number}`,
  field: (fieldId: string) => `field:${fieldId}`,
  zone: (setId: string, propertyId?: string) =>
    propertyId === undefined ? `zone:${setId}` : `zone:${setId}:${propertyId}`,
  column: (columnId: string) => `col:${columnId}`,
  subject: 'subject',
  author: 'author',
  status: 'status',
  layer: 'layer',
  page: 'page',
})

/** A key's reference (`unknown` when the key names nothing this build knows). */
export function parseLabelKey(key: string): PdfLabelRef {
  switch (key) {
    case 'value':
    case 'type':
    case 'name':
    case 'subject':
    case 'author':
    case 'status':
    case 'layer':
    case 'page':
      return { kind: key }
  }
  const quantity = /^q:([123])$/.exec(key)
  if (quantity) return { kind: 'quantity', number: Number(quantity[1]) as 1 | 2 | 3 }
  const zone = /^zone:([^:\]]+)(?::([^:\]]+))?$/.exec(key)
  if (zone)
    return zone[2] === undefined
      ? { kind: 'zone', setId: zone[1] }
      : { kind: 'zone', setId: zone[1], propertyId: zone[2] }
  // Split on the first colon only: a field id may hold colons (Repeat's `field:repeat`).
  const field = /^field:([^\]]+)$/.exec(key)
  if (field) return { kind: 'field', fieldId: field[1] }
  const column = /^col:([^\]]+)$/.exec(key)
  if (column) return { kind: 'column', columnId: column[1] }
  const list = /^list:([^\]]+)$/.exec(key)
  if (list) return { kind: 'list', name: list[1] }
  // OP19: `[Field · Variable]` as a person writes it reads as the list key of that name.
  if (key.includes(ROWS_TOTAL_MARK)) return { kind: 'list', name: key }
  return { kind: 'unknown', key }
}

const DIMENSION_KINDS: ReadonlySet<string> = new Set(PDF_DIMENSION_MEASUREMENT_KINDS)

/** The plain markup kinds that take a label (LB8): closed shapes, lines, arrows and polylines. */
export const PDF_LABELED_PLAIN_KINDS = [
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
] as const satisfies readonly PdfMarkupKind[]

/** Whether markups of `kind` may have a label: measurements, zones and `PDF_LABELED_PLAIN_KINDS`. */
export const takesLabel = (kind: string): boolean =>
  kind.startsWith('measure-') ||
  kind === 'zone' ||
  (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(kind)

/**
 * The label a markup of `kind` shows when nothing in its chain sets one (LB15): a dimension its
 * value, a takeoff object its first quantity, a zone its name, a plain markup none.
 */
export function defaultLabelText(kind: PdfMarkupKind | PdfMeasurementKind): string {
  if (DIMENSION_KINDS.has(kind)) return `[${LABEL_KEYS.value}]`
  if (kind.startsWith('measure-')) return `[${LABEL_KEYS.quantity(1)}]`
  if (kind === 'zone') return `[${LABEL_KEYS.name}]`
  return ''
}

/**
 * A moved label's leader (LB19, LB32, DLB13): past its own height from home, drawn straight
 * (`away`, the shared engine's Line), as an arc (`arc`, schema 69), as an elbow (`elbow`, schema
 * 94: along the labelled line's direction, then square into it), or never.
 */
export const PDF_LABEL_LEADERS = ['away', 'arc', 'elbow', 'never'] as const
export type PdfLabelLeader = (typeof PDF_LABEL_LEADERS)[number]

/**
 * Where a moved label stands (drawn from `LB-3`), paper mm in the frame of what it labels: a
 * dimension along and across its dimension line (an arc's along and off the arc), an Area's or
 * Perimeter's from its largest loop's centroid (x, y), a Count's from its first point, a Linear's
 * `alongMm` the distance along its path from the start and `acrossMm` off it, a plain markup's from
 * its default place in the markup's frame. Absent: at its default place.
 */
export interface PdfLabelOffset {
  alongMm: number
  acrossMm: number
}

/**
 * The value a dimension label without `[value]` was written at (LB4, the stale guard): real mm
 * (degrees for an Angle); `measuredMm` absent when it was written without a value (not calibrated).
 */
export type PdfLabelReference = LabelReference

/**
 * The literal text before a label's value on its first line, without a closing colon (`Wall: [value]`
 * → `Wall`): Bluebeam's `/Label`. Empty when the first line does not start with text and then the
 * value (`[value]` or `[q:1]`).
 */
export function labelPrefixText(text: string): string {
  const [first = []] = labelLines(parseLabelText(text))
  const at = first.findIndex((part) => part.kind === 'ref')
  const ref = first[at]
  if (at <= 0 || ref?.kind !== 'ref') return ''
  if (ref.key !== LABEL_KEYS.value && ref.key !== LABEL_KEYS.quantity(1)) return ''
  return first
    .slice(0, at)
    .map((part) => (part.kind === 'text' ? part.text : ''))
    .join('')
    .trim()
    .replace(/:$/, '')
    .trim()
}

/**
 * The label that shows `prefix` before a measurement's value (`Wall: [value]`, `Wall: [q:1]`): the
 * inverse of `labelPrefixText`, as Bluebeam's `/Label` imports. An empty prefix gives the value.
 */
export function labelTextWithPrefix(kind: PdfMeasurementKind, prefix: string): string {
  const value = DIMENSION_KINDS.has(kind) ? `[${LABEL_KEYS.value}]` : `[${LABEL_KEYS.quantity(1)}]`
  return prefix ? `${escapeLabelLiteral(prefix)}: ${value}` : value
}
