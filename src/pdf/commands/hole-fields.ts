/**
 * A hole's values of holes fields: the sheet's badge, the Inspector's rows, the Hole submenu and
 * the agent's tool, each one undo step. The values are saved beside the loops (`holeFields`), a
 * seam notch's beside its share (`seamHole.fields`); the reconcile step keeps them in normal form
 * (`model/hole-fields.ts`).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { isHoleField, type PdfField, type PdfFieldValue, type PdfFieldValues } from '../model/field'
import { fieldChoiceNames } from '../model/field-formula-result'
import { holeLoopIndexes } from '../model/hole-fields'
import { seamNotchesOf } from '../model/seam-item'
import { fieldReachesMarkup } from '../takeoff/field-list'
import { categoryKey } from '../model/zone'
import {
  type MarkupCommandOptions,
  markupById,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
} from './markups'

export const HOLE_FIELD_TEXTS = Object.freeze({
  notArea: 'Only an area’s holes hold these values.',
  noHole: 'Select a hole of the area first.',
  noValues: 'Name a field and a value.',
  notHole: (loop: number) => `Loop ${loop + 1} of the area is no hole.`,
  noNotch: 'That part of a hole is gone.',
  notHoleField: (name: string) => `${name} does not apply to holes.`,
  notUsed: (name: string) => `${name} is not used by this area’s family.`,
  gone: 'That field no longer exists.',
  notChoice: (name: string, field: string) => `"${name}" is not a choice of ${field}.`,
  notOne: (field: string) => `${field} holds one value.`,
  readOnly: (field: string) => `${field} is read-only: its value comes from its defaults.`,
})

/**
 * The holes of one area, by `PaperHole.loop` (`RealHole.loop`): a loop's index in `loops`; below 0 a
 * seam notch, whose run on this piece alone is written (a hole across a seam: write each piece).
 */
export interface PdfHoleFieldTarget {
  markupId: string
  loops: readonly number[]
}

/** `value` as `field` holds it on a hole: its choices' names as they are written, or refused. */
function heldHoleValue(field: PdfField, value: PdfFieldValue): PdfFieldValue {
  const names = fieldChoiceNames(value)
  if (!names.length && !(Array.isArray(value) && field.several === 'tags'))
    refuse(HOLE_FIELD_TEXTS.notChoice(String(value), field.name))
  if (field.several !== 'tags' && (typeof value !== 'string' || names.length !== 1))
    refuse(HOLE_FIELD_TEXTS.notOne(field.name))
  const spelled = names.map((name) => {
    const key = categoryKey(name)
    const choice = field.choices?.find((entry) => categoryKey(entry.name) === key)
    return choice ? choice.name : refuse(HOLE_FIELD_TEXTS.notChoice(name, field.name))
  })
  return field.several === 'tags' ? [...new Set(spelled)] : spelled[0]
}

/** `held` with `changes` written (null removes); null when nothing is left. */
function withHoleChanges(
  held: PdfFieldValues | null | undefined,
  changes: ReadonlyMap<string, PdfFieldValue | null>,
): PdfFieldValues | null {
  const next: PdfFieldValues = { ...(held ?? {}) }
  for (const [fieldId, value] of changes)
    if (value === null || (Array.isArray(value) && !value.length)) delete next[fieldId]
    else next[fieldId] = Array.isArray(value) ? structuredClone(value) : value
  return Object.keys(next).length ? next : null
}

/**
 * Sets `values` (by field id; null back to what the hole inherits, HF15) on some holes of one area as
 * one undo step. Refuses another kind of markup, a locked one, no hole, no values, a loop that bounds a
 * filled part, a field that is no holes field or does not reach the area's family, a read-only one and
 * a value that is none of its choices.
 */
export function setHoleFieldValuesMutation(
  target: PdfHoleFieldTarget,
  values: Readonly<Record<string, PdfFieldValue | null>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, target.markupId)
    if (markup.kind !== 'measure-area') refuse(HOLE_FIELD_TEXTS.notArea)
    refuseLocked([markup])
    if (!target.loops.length) refuse(HOLE_FIELD_TEXTS.noHole)
    if (!Object.keys(values).length) refuse(HOLE_FIELD_TEXTS.noValues)
    const loops = markup.geometry.loops
    const holes = holeLoopIndexes(loops)
    // Notches by `PaperHole.loop`, in `regionHoles`' order: after the holes, loop by loop.
    const notches = loops.flatMap((loop) => seamNotchesOf(loop))
    const notchAt = (loop: number) => notches[-1 - loop - holes.length]
    for (const loop of target.loops)
      if (loop < 0 ? !notchAt(loop) : !holes.includes(loop))
        refuse(loop < 0 ? HOLE_FIELD_TEXTS.noNotch : HOLE_FIELD_TEXTS.notHole(loop))
    const changes = new Map<string, PdfFieldValue | null>()
    for (const [fieldId, value] of Object.entries(values)) {
      const field =
        candidate.records.fields?.find((entry) => entry.id === fieldId) ??
        refuse(HOLE_FIELD_TEXTS.gone)
      if (!isHoleField(field)) refuse(HOLE_FIELD_TEXTS.notHoleField(field.name))
      if (field.readOnly) refuse(HOLE_FIELD_TEXTS.readOnly(field.name))
      if (!fieldReachesMarkup(candidate, markup, field.id))
        refuse(HOLE_FIELD_TEXTS.notUsed(field.name))
      changes.set(fieldId, value === null ? null : heldHoleValue(field, value))
    }
    const entries = loops.map((_, index) => markup.geometry.holeFields?.[index] ?? null)
    for (const loop of target.loops)
      if (loop >= 0) entries[loop] = withHoleChanges(entries[loop], changes)
    let nextLoops = loops
    const picked = target.loops.filter((loop) => loop < 0).map(notchAt)
    if (picked.length) {
      const runs = new Set(picked.flatMap((notch) => notch.vertices.slice(0, -1)))
      nextLoops = loops.map((loop) =>
        loop.map((vertex) => {
          if (!runs.has(vertex) || !vertex.seamHole) return vertex
          const { fields, ...seamHole } = vertex.seamHole
          const next = withHoleChanges(fields, changes)
          return { ...vertex, seamHole: next ? { ...seamHole, fields: next } : seamHole }
        }),
      )
    }
    // Written whole (one entry per loop); the reconcile step drops a list with no values.
    setMarkupGeometriesMutation(
      [{ id: markup.id, geometry: { ...markup.geometry, loops: nextLoops, holeFields: entries } }],
      options,
    )(candidate, base)
  }
}
