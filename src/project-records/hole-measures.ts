/**
 * The names of what a hole measures by value (ET10 is the pattern): `Hole count · Hole type:
 * Blockout`, `Hole area · …`, `Hole perimeter · …` and `Untagged hole count`, `area` and
 * `perimeter`. Only names, so the PDF app, the book, the unit check and the estimate link read them
 * alike. Pure; imports only its neighbour `tag-reads.ts`.
 */
import { tagReadRenames } from './tag-reads'

/** What a hole measures. */
export type HoleMeasureKind = 'count' | 'area' | 'perimeter'

export const HOLE_MEASURE_KINDS: readonly HoleMeasureKind[] = ['count', 'area', 'perimeter']

/** The plain measure of each: every hole, whatever it holds. */
export const HOLE_MEASURE_NAMES: Readonly<Record<HoleMeasureKind, string>> = {
  count: 'Hole count',
  area: 'Hole area',
  perimeter: 'Hole perimeter',
}

/** How each reads as a quantity (`AgentTakeoffMeasure.quantity`, `PdfField.quantity`). */
export const HOLE_MEASURE_QUANTITIES: Readonly<
  Record<HoleMeasureKind, 'count' | 'area' | 'length'>
> = {
  count: 'count',
  area: 'area',
  perimeter: 'length',
}

const fold = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** "Hole area · Hole type: Blockout", the measure of one value. */
export const holeMeasureName = (kind: HoleMeasureKind, field: string, value: string): string =>
  `${HOLE_MEASURE_NAMES[kind]} · ${field}: ${value}`

/** "Untagged hole area": the holes with no value in any holes field. */
export const untaggedHoleMeasureName = (kind: HoleMeasureKind): string =>
  `Untagged ${HOLE_MEASURE_NAMES[kind].toLowerCase()}`

const BY_VALUE = /^hole (count|area|perimeter) · (.+?): (.+)$/
const UNTAGGED = /^untagged hole (count|area|perimeter)$/

/** The kind of a by-value hole measure (either form); null for any other name. */
export function holeValueMeasureKind(name: string): HoleMeasureKind | null {
  const key = fold(name)
  const match = BY_VALUE.exec(key) ?? UNTAGGED.exec(key)
  return match ? (match[1] as HoleMeasureKind) : null
}

/** Whether `name` is a by-value hole measure, or an untagged one (HF10), by its form alone. */
export const isHoleValueMeasureName = (name: string): boolean => holeValueMeasureKind(name) !== null

/** Whether `name` is anything a hole measures: a plain measure, by value, or untagged (HF10). */
export const isHoleMeasureName = (name: string): boolean =>
  isHoleValueMeasureName(name) ||
  HOLE_MEASURE_KINDS.some((kind) => fold(HOLE_MEASURE_NAMES[kind]) === fold(name))

/**
 * The field a by-value hole measure reads, by the name as written; null for an untagged one or any
 * other name. A field whose name holds a colon reads short here: only `used-by.ts` asks this.
 */
export function holeMeasureFieldName(name: string): string | null {
  const match = /^hole (?:count|area|perimeter) · (.+?): .+$/i.exec(
    name.trim().replace(/\s+/g, ' '),
  )
  return match ? match[1] : null
}

/** A field a by-value measure can name: its name and its choices. */
interface HoleMeasureField {
  id: string
  name: string
  choices?: readonly { id: string; name: string }[]
}

/** What a by-value hole measure names: one choice of one field, or the untagged holes. */
export type HoleMeasureRef<F> =
  | { kind: HoleMeasureKind; field: F; choice: NonNullable<HoleMeasureField['choices']>[number] }
  | { kind: HoleMeasureKind; untagged: true }

/**
 * What `name` reads among `fields` (the holes fields): a field and a choice, or the untagged holes.
 * Null for any other name, a field that is gone or a choice that is gone: it then reads as any name.
 */
export function holeMeasureRef<F extends HoleMeasureField>(
  fields: readonly F[],
  name: string,
): HoleMeasureRef<F> | null {
  const key = fold(name)
  const untagged = UNTAGGED.exec(key)
  if (untagged) return { kind: untagged[1] as HoleMeasureKind, untagged: true }
  const match = BY_VALUE.exec(key)
  if (!match) return null
  const kind = match[1] as HoleMeasureKind
  for (const field of fields)
    for (const choice of field.choices ?? [])
      if (fold(holeMeasureName(kind, field.name, choice.name)) === key)
        return { kind, field, choice }
  return null
}

/** A tags field or a holes field as a rename of it reads. */
interface MeasuredField {
  name: string
  appliesTo?: string
  several?: string
  kind?: string
  choices?: readonly { id: string; name: string }[]
}

/**
 * What the measures by value of `before` are called in `after` (HF-0 item 4): a field or a choice
 * renamed. A holes field's `Hole … · F: C`; a tags field on edges' `Edge length · F: C`, `F · C
 * length` and `F · C side area`; a choice field on objects' tag read `F: C` (WE28, `tag-reads.ts`).
 * A choice is told by its id.
 */
export function measureNameRenames(
  before: MeasuredField,
  after: MeasuredField,
): { from: string; to: string }[] {
  const names = (field: MeasuredField, choice: string): string[] => {
    if (field.appliesTo === 'holes')
      return HOLE_MEASURE_KINDS.map((kind) => holeMeasureName(kind, field.name, choice))
    if (field.appliesTo === 'edges' || field.appliesTo === 'both')
      return [
        `Edge length · ${field.name}: ${choice}`,
        `${field.name} · ${choice} length`,
        `${field.name} · ${choice} side area`,
      ]
    return []
  }
  const out: { from: string; to: string }[] = []
  for (const was of before.choices ?? []) {
    const now = after.choices?.find((choice) => choice.id === was.id)
    if (!now || (now.name === was.name && before.name === after.name)) continue
    const from = names(before, was.name)
    const to = names(after, now.name)
    from.forEach((name, at) => {
      if (to[at] !== undefined && to[at] !== name) out.push({ from: name, to: to[at] })
    })
  }
  return [...out, ...tagReadRenames(before, after)]
}
