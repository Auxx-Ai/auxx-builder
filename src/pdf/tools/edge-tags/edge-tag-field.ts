/**
 * The **Edge tags** chip of a tool's bar: the choices of the tags fields that apply to edges a tool
 * gives to edges, several per field. The chain measure tools' chip (every edge drawn takes them)
 * and the Tag edges tool's (the tags a click or a window adds or, with Alt, removes) share it.
 * Pure: the field, its summary, a change read from the chip, and the tags kept to what the document
 * still has.
 *
 * Since takeoff fields the chip's "sets" are the project's choice fields with several values in
 * tags mode that apply to edges (`edgeTagFieldsOf`), and its tags, `PdfEdgeTags` by field id, are
 * exactly what an edge holds of them in `PdfMeasureVertex.fields` (a `string[]` per field). The
 * chip's set id is the field's id.
 */
import type { PdfDocument } from '../../model/document'
import { isEdgeTagField, type PdfEdgeTags, tidyEdgeTags } from '../../model/edge-tags'
import type { PdfField, PdfFieldChoice } from '../../model/field'
import { categoryKey } from '../../model/zone'
import { type PdfToolStatusField, readEdgeTagChipValue } from '../common'

/** The swatch of a choice without a color of its own. */
const NO_COLOR = '#888888'

/**
 * The fields edge tags are (F10, F11): choice fields with several values in tags mode that apply to
 * edges or both, in list order.
 */
export function edgeTagFieldsOf(document: Pick<PdfDocument, 'records'>): PdfField[] {
  return (document.records.fields ?? []).filter(isEdgeTagField).sort((a, b) => a.order - b.order)
}

/** The tags field `fieldId`, if it is one (`edgeTagFieldsOf`). */
const edgeTagFieldOf = (
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfField | undefined => edgeTagFieldsOf(document).find((field) => field.id === fieldId)

/** The choice of `field` named `name` (`categoryKey`). */
const choiceNamed = (field: PdfField, name: string): PdfFieldChoice | undefined =>
  field.choices?.find((choice) => categoryKey(choice.name) === categoryKey(name))

/** The tags of tags fields the document has that apply to edges, tidied; undefined: none. */
export function liveEdgeTags(
  document: Pick<PdfDocument, 'records'>,
  tags: Readonly<PdfEdgeTags> | undefined,
): PdfEdgeTags | undefined {
  if (!tags) return undefined
  const fields = new Set(edgeTagFieldsOf(document).map((field) => field.id))
  return tidyEdgeTags(Object.fromEntries(Object.entries(tags).filter(([id]) => fields.has(id))))
}

/** What the chip reads: the values in field order ("Exterior · Glazing system"), else "Edge tags". */
export function edgeTagsSummary(
  document: Pick<PdfDocument, 'records'>,
  tags: Readonly<PdfEdgeTags> | undefined,
): string {
  const live = liveEdgeTags(document, tags)
  const names = edgeTagFieldsOf(document).flatMap((field) => live?.[field.id] ?? [])
  return names.length ? names.join(' · ') : 'Edge tags'
}

/**
 * The chip as a bar field; none while the document has no tags field that applies to edges. `tags`:
 * the chip's own tags, or the tags of several picked edges (Edit sketch's selected segments): a
 * value on only some of them is Mixed (`on: 'some'`), and the chip then reads "Mixed". Each field
 * offers the choices its Used by allows everywhere (stream H narrows per family on the Inspector; a
 * chip of a drawing tool has no family yet).
 */
export function edgeTagsStatusField(
  document: Pick<PdfDocument, 'records'>,
  field: string,
  tags: Readonly<PdfEdgeTags> | undefined | readonly (Readonly<PdfEdgeTags> | undefined)[],
  note: string,
): PdfToolStatusField[] {
  const fields = edgeTagFieldsOf(document)
  if (!fields.length) return []
  const list = (Array.isArray(tags) ? tags : [tags]).map((item) => liveEdgeTags(document, item))
  const has = (item: PdfEdgeTags | undefined, fieldId: string, name: string) =>
    !!item?.[fieldId]?.some((tag) => categoryKey(tag) === categoryKey(name))
  const mixed = list.some(
    (item) => edgeTagsSummary(document, item) !== edgeTagsSummary(document, list[0]),
  )
  return [
    {
      kind: 'edge-tags',
      field,
      label: 'Edge tags',
      summary: mixed ? 'Mixed' : edgeTagsSummary(document, list[0]),
      note,
      sets: fields.map((tagsField) => {
        const choices = tagsField.choices ?? []
        const colorOf = (name: string) => choiceNamed(tagsField, name)?.color ?? NO_COLOR
        const names: string[] = []
        for (const item of list)
          for (const name of item?.[tagsField.id] ?? [])
            if (!names.some((known) => categoryKey(known) === categoryKey(name))) names.push(name)
        return {
          id: tagsField.id,
          name: tagsField.name,
          values: names.map((name) => ({
            name,
            color: colorOf(name),
            ...(list.every((item) => has(item, tagsField.id, name)) ? {} : { on: 'some' as const }),
          })),
          options: choices.map((choice) => ({
            value: choice.name,
            label: choice.name,
            color: choice.color ?? NO_COLOR,
          })),
        }
      }),
    },
  ]
}

/**
 * The tags after the chip emitted `value` (a value added to or removed from a field), or null when
 * the value is not a chip change of a tags field that applies to edges. Undefined: no tag left. A
 * name the field lacks stays as typed: the write adds it to the field (F16).
 */
export function withEdgeTagChip(
  document: Pick<PdfDocument, 'records'>,
  tags: Readonly<PdfEdgeTags> | undefined,
  value: unknown,
): { tags: PdfEdgeTags | undefined } | null {
  const change = readEdgeTagChipValue(value)
  if (!change || !change.name.trim()) return null
  const field = edgeTagFieldOf(document, change.setId)
  if (!field) return null
  const current = liveEdgeTags(document, tags) ?? {}
  const names = current[field.id] ?? []
  const key = categoryKey(change.name)
  // A name the field has is kept as the field spells it.
  const spelled = choiceNamed(field, change.name)?.name ?? change.name.trim()
  const next =
    change.op === 'add' ? [...names, spelled] : names.filter((name) => categoryKey(name) !== key)
  return { tags: tidyEdgeTags({ ...current, [field.id]: next }) }
}
