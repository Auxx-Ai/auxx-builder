/**
 * Field values through the clipboard (stream F): copied markups carry the project fields they hold
 * values of (by hand on an object, on a count's items, on edges, on a Linear's segments, and a
 * zone's `zoneFields`), so another document can take them. On paste a field is the target's of the
 * same id, else the target's of the same name and kind (`categoryKey`), else it is added (stream
 * H's `addFieldMutation`, keeping its id when free). A value of a field the target has under the
 * same name but of another kind is dropped. Built-in fields (Repeat, the measures) are never
 * copied: every document has them.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { addFieldMutation } from '../commands/field-list'
import type { PdfDocument } from '../model/document'
import {
  isBuiltInFieldId,
  isFieldRowsValue,
  type PdfField,
  type PdfFieldValues,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from '../model/field'
import { rowsVariableNamed } from '../model/rows-field'
import { clearOfBuiltInName } from '../model/field-validation'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { categoryKey } from '../model/zone'

/** Every values record `markup` holds (its own, its items', its edges', a zone's), to read or rewrite. */
function heldFieldRecords(markup: PdfMarkup): PdfFieldValues[] {
  const out: PdfFieldValues[] = []
  const own = markup as { fields?: PdfFieldValues; zoneFields?: PdfFieldValues }
  if (own.fields) out.push(own.fields)
  if (own.zoneFields) out.push(own.zoneFields)
  if (markup.kind === 'measure-count')
    for (const group of markup.geometry.itemGroups ?? []) if (group.fields) out.push(group.fields)
  const vertices: readonly PdfMeasureVertex[] =
    markup.kind === 'measure-polylength'
      ? markup.geometry.points
      : markup.kind === 'measure-area' || markup.kind === 'measure-perimeter'
        ? markup.geometry.loops.flat()
        : []
  for (const vertex of vertices) {
    if (vertex.fields) out.push(vertex.fields)
    if (vertex.segment?.fields) out.push(vertex.segment.fields)
  }
  return out
}

/** The project fields `markups` hold values of, in list order (built-ins left out). */
export function usedFields(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfField[] {
  const ids = new Set(
    markups.flatMap((markup) => heldFieldRecords(markup).flatMap((record) => Object.keys(record))),
  )
  return (document.records.fields ?? []).filter(
    (field) => ids.has(field.id) && !isBuiltInFieldId(field.id),
  )
}

/** `{ fields }` for a clipboard of `markups`: nothing when they hold no field value. */
export function copiedFields(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): { fields?: PdfField[] } {
  const fields = usedFields(document, markups)
  return fields.length ? { fields: structuredClone(fields) } : {}
}

/**
 * The target's id for each copied field (`fields`): its own of the same id, else of the same name
 * and kind; null: a field of that name but another kind (its values are dropped); absent: a field
 * the target lacks (added).
 */
function pastedFieldIds(
  target: Pick<PdfDocument, 'records'>,
  fields: readonly PdfField[],
): Map<string, string | null> {
  const held = target.records.fields ?? []
  const out = new Map<string, string | null>()
  for (const field of fields) {
    if (held.some((entry) => entry.id === field.id && entry.kind === field.kind)) {
      out.set(field.id, field.id)
      continue
    }
    const named = held.find((entry) => categoryKey(entry.name) === categoryKey(field.name))
    if (named) out.set(field.id, named.kind === field.kind ? named.id : null)
    else if (held.some((entry) => entry.id === field.id)) out.set(field.id, null)
  }
  return out
}

/** `record` with its field ids mapped by `ids` (null: dropped; absent: kept), in place. */
function remapRecord(record: PdfFieldValues, ids: ReadonlyMap<string, string | null>): void {
  for (const [fieldId, value] of Object.entries(record)) {
    if (!ids.has(fieldId)) continue
    const to = ids.get(fieldId)
    if (to === fieldId) continue
    delete record[fieldId]
    if (to) record[to] = value
  }
}

/**
 * Takes the copied `fields` into the candidate for the pasted `copies` (changed in place, before
 * they are added): each field mapped onto the target's or added, and the copies' values moved to
 * the target's ids. A paste into the same document changes nothing.
 */
export function adoptPastedFieldsMutation(
  copies: readonly PdfMarkup[],
  fields: readonly PdfField[],
  options?: {
    /** Hears a field added under another name (a measure's, "Area" as "Area (2)"). */
    onRenamed?: (from: string, to: string) => void
  },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!fields.length) return
    const ids = pastedFieldIds(candidate, fields)
    for (const field of fields)
      if (!ids.has(field.id)) {
        const taken = new Set(
          (candidate.records.fields ?? []).map((held) => held.name.trim().toLowerCase()),
        )
        const name = clearOfBuiltInName(field.name, taken)
        addFieldMutation({ ...structuredClone(field), name })(candidate, base)
        if (name !== field.name) options?.onRenamed?.(field.name, name)
        ids.set(field.id, field.id)
      }
    if ([...ids].every(([from, to]) => from === to)) return
    for (const copy of copies) {
      remapPastedRows(candidate, copy, fields, ids)
      for (const record of heldFieldRecords(copy)) remapRecord(record, ids)
      dropEmptyRecords(copy)
      // Segments left empty or equal go when the copy is written (`writeMarkup`).
    }
  }
}

/**
 * OP29: rows pasted onto a target's own field of the name hold values of its variables, by name: a
 * variable it lacks loses its value, as a choice it lacks does, and the row stays.
 */
function remapPastedRows(
  candidate: PdfDocument,
  copy: PdfMarkup,
  fields: readonly PdfField[],
  ids: ReadonlyMap<string, string | null>,
): void {
  const own = (copy as { fields?: PdfFieldValues }).fields
  if (!own) return
  for (const field of fields) {
    const held = own[field.id]
    const to = candidate.records.fields?.find((entry) => entry.id === ids.get(field.id))
    if (field.kind !== 'rows' || !isFieldRowsValue(held) || !to || to.id === field.id) continue
    own[field.id] = held.map((row) => ({
      id: row.id,
      values: Object.fromEntries(
        Object.entries(row.values).flatMap(([id, value]) => {
          if (id === REPEAT_FIELD_ID) return [[id, value]]
          const name = field.variables?.find((entry) => entry.id === id)?.name
          const target =
            name === undefined ? undefined : rowsVariableNamed<PdfRowsVariable>(to, name)
          return target ? [[target.id, value]] : []
        }),
      ),
    }))
  }
}

/**
 * `markup` without a values record left empty by a drop (its own, items', edges'). A zone keeps its
 * `zoneFields` (always present, F12): one left empty is refused by the document's validation.
 */
function dropEmptyRecords(markup: PdfMarkup): void {
  const empty = (record: PdfFieldValues | undefined) => !!record && !Object.keys(record).length
  const own = markup as { fields?: PdfFieldValues }
  if (empty(own.fields)) delete own.fields
  if (markup.kind === 'measure-count')
    for (const group of markup.geometry.itemGroups ?? [])
      if (empty(group.fields)) delete group.fields
  const vertices: PdfMeasureVertex[] =
    markup.kind === 'measure-polylength'
      ? markup.geometry.points
      : markup.kind === 'measure-area' || markup.kind === 'measure-perimeter'
        ? markup.geometry.loops.flat()
        : []
  for (const vertex of vertices) {
    if (empty(vertex.fields)) delete vertex.fields
    if (vertex.segment && empty(vertex.segment.fields)) delete vertex.segment.fields
  }
}
