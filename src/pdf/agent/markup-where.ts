/**
 * `where` filters of the PDF agent's markup reads and edits: one typed filter that `list_markups`
 * and `get_measurements` read with, and that `delete_markups`, `assign_condition` and
 * `set_markup_properties` take instead of `ids`. A filtered edit resolves its targets against the
 * document it plans on (the current revision; inside `apply_batch`, the one the operations before
 * it made) and answers `where: { matched, key }`; the same call with `whereKey` set to a dry run's
 * `key` is refused as stale when the set it matches has changed since.
 */
import { z } from 'zod'
import { withInputAliases } from '../../agent/core/define'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfDocument } from '../model/document'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { conditionsOf, takeoffFolderSubtree } from '../model/takeoff-tree'
import { categoryKey } from '../model/zone'
import type { SheetQuery } from '../store/types'
import { isFieldRefRefusal, pdfFieldChoiceName, pdfFieldOf } from './field-refs'
import { matchFolder, noFolderRefusal, resolveConditionRef } from './condition-refs'
import { pageInput, resolveQueryPages } from './page-resolver'

/** The most records a filtered edit changes; more matched is refused, to be narrowed or split. */
export const MAX_WHERE_MATCHED = AGENT_LIMITS.maxRecordsPerBulkEdit

const nameOrId = z.string().min(1).max(200)

/**
 * The `where` input: every field given must hold (AND); at least one field. Its fields carry no
 * descriptions of their own and the whole one is long, so the in-app list (`TB-6`'s short schemas)
 * lists it by types alone, five tools over; MCP clients read the description in full.
 */
export const markupWhereInput = z
  .strictObject({
    conditionId: nameOrId.optional(),
    folderId: nameOrId.optional(),
    pageIds: z.array(pageInput).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    // takeoff-fields.md: `categorySetId` (and its older `set`) are the old names of `fieldId`.
    field: withInputAliases(
      z.strictObject({
        fieldId: nameOrId,
        value: z.string().min(1).max(200).nullable(),
      }),
      { categorySetId: 'fieldId', set: 'fieldId' },
    ).optional(),
    zone: nameOrId.optional(),
    noCondition: z.literal(true).optional(),
  })
  .refine((where) => Object.values(where).some((value) => value !== undefined), {
    message: 'Give at least one where field.',
  })
  .describe(
    "The markups matching every field given (conditionId: a takeoff condition's or measurement type's measurements, by id, id prefix, name or folder path; folderId: those of the conditions in a takeoff folder and its subfolders, by id, id prefix, name or path; pageIds: on these pages, by id, number or sheet number; field { fieldId, value }: takeoff objects with a part holding a choice field's value (the field and the choice by id, id prefix or name), by hand, zone, view or default, value null for (No value); zone: takeoff objects lying in part in a zone, by its id or a name unique among the zones; noCondition: true: takeoff objects still on their kind's Default). In a batch on a project's Sheets it misses markups the batch created: use $name",
  )

export type MarkupWhere = z.output<typeof markupWhereInput>

/** The `whereKey` input of a filtered edit: the `where.key` of its dry run. */
export const whereKeyInput = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe(
    "The where.key of this call's dry run, so the apply is refused as stale when the PDF changed since and the filter now matches another set",
  )

/** What a filter matched: the markup ids in order, how many, and the key of that set. */
export interface WhereMatch {
  ids: string[]
  matched: number
  key: string
}

/**
 * The markups `where` matches among the records of `query` (the whole set: a project's sheets,
 * loaded or not) and `document`'s setup (conditions, folders, fields), in record order;
 * `kinds` narrows them further (a read's own `kinds`, measurements only). Or the refusal of a
 * condition, folder, field, zone or page that is not there.
 */
export function resolveMarkupWhere(
  document: PdfDocument,
  query: SheetQuery,
  where: MarkupWhere,
  options: { measurementsOnly?: boolean } = {},
): WhereMatch | string {
  if (where.conditionId !== undefined && where.noCondition)
    return 'Give conditionId or noCondition, not both.'
  const types = document.records.measurementTypes
  let typeIds: Set<string> | null = null
  if (where.conditionId !== undefined) {
    // C1: by id, id prefix, name or folder path; several matches name the candidates.
    const type = resolveConditionRef(document, where.conditionId)
    if ('refusal' in type) return type.refusal
    typeIds = new Set([type.id])
  }
  if (where.folderId !== undefined) {
    const folder = matchFolder(document, where.folderId) ?? {
      refusal: noFolderRefusal(where.folderId),
    }
    if ('refusal' in folder) return folder.refusal
    const folders = takeoffFolderSubtree(document.records.takeoffFolders, folder.id)
    const inFolder = conditionsOf(document.records)
      .filter((type) => type.folderId !== undefined && folders.has(type.folderId))
      .map((type) => type.id)
    typeIds = new Set(typeIds ? inFolder.filter((id) => typeIds!.has(id)) : inFolder)
  }
  let pageIds: string[] | undefined
  if (where.pageIds) {
    const resolved = resolveQueryPages(query, where.pageIds)
    if (!Array.isArray(resolved)) return resolved.refusal
    pageIds = resolved
  }
  let refs = query.recordRefs({
    ...(pageIds ? { pageIds } : {}),
    ...(typeIds ? { typeIds: [...typeIds] } : {}),
  })
  if (typeIds && !typeIds.size) refs = []
  if (options.measurementsOnly || where.noCondition)
    refs = refs.filter((ref) => ref.typeId !== null)
  if (where.noCondition) {
    const known = new Set(types.map((type) => type.id))
    refs = refs.filter(
      (ref) =>
        isTakeoffKind(ref.kind) &&
        (ref.typeId === defaultMeasurementTypeId(ref.kind) || !known.has(ref.typeId!)),
    )
  }
  let only: Set<string> | null = null
  const narrow = (ids: Iterable<string>) => {
    const next = new Set(ids)
    only = only ? new Set([...only].filter((id) => next.has(id))) : next
  }
  if (where.field) {
    // C1: the field and the choice by id, name or id prefix.
    const field = pdfFieldOf(document, where.field.fieldId)
    if (isFieldRefRefusal(field)) return field.refusal
    if (field.kind !== 'choice')
      return `${field.name} is a ${field.kind} field; where.field takes a choice field.`
    const value = where.field.value === null ? null : pdfFieldChoiceName(field, where.field.value)
    if (isFieldRefRefusal(value)) return value.refusal
    // F1, F5: the objects with a part of that choice by the one order (`SheetQuery.fieldUse`).
    const use = query
      .fieldUse(field.id)
      .find((entry) =>
        value === null
          ? entry.name === null
          : entry.name !== null && categoryKey(entry.name) === categoryKey(value),
      )
    narrow((use?.objects ?? []).map((object) => object.id))
  }
  if (where.zone !== undefined) {
    const zone = zoneRestriction(query, where.zone)
    if (typeof zone === 'string') return zone
    narrow(
      query
        .objects({ zones: [zone], ...(pageIds ? { pageIds } : {}) })
        .map((object) => object.markup.id),
    )
  }
  const ids = [
    ...new Set((only ? refs.filter((ref) => only!.has(ref.id)) : refs).map((ref) => ref.id)),
  ]
  return { ids, matched: ids.length, key: whereKeyOf(ids) }
}

/** The zone restriction `zone` names: a zone's id, or a zone name unique among the sets. */
function zoneRestriction(
  query: SheetQuery,
  zone: string,
): { setId: string; names: ReadonlySet<string | null> } | string {
  const zones = query.zones()
  const exact = zones.find((row) => row.id === zone)
  if (exact) return { setId: exact.setId, names: new Set([exact.name]) }
  const named = zones.filter((row) => categoryKey(row.name) === categoryKey(zone))
  const sets = new Set(named.map((row) => row.setId))
  if (sets.size === 1) return { setId: named[0].setId, names: new Set([named[0].name]) }
  if (sets.size > 1)
    return `Zones named "${zone}" are in ${sets.size} category sets; give one zone's id, or field { fieldId, value }.`
  return `There is no zone "${zone}". See get_takeoff_setup.`
}

/** A short key of a set of ids (order aside): FNV-1a over the sorted ids, with the count. */
export function whereKeyOf(ids: readonly string[]): string {
  let hash = 0x811c9dc5
  for (const id of [...ids].sort()) {
    for (let i = 0; i < id.length; i++) {
      hash ^= id.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    hash ^= 0x2c
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${ids.length}-${hash.toString(16).padStart(8, '0')}`
}

/** The refusal of a filtered edit whose set changed since the dry run that answered `key`. */
export const staleWhereRefusal = (key: string, match: WhereMatch): string =>
  `The where filter now matches a different set (${match.matched} markups, key "${match.key}") than the dry run that answered key "${key}": the PDF changed since. Run the dry run again and check what it matches.`

/**
 * The markup ids an edit targets: its `ids`, or those its `where` matches (with `whereKey` checked
 * and the match bounded); exactly one of the two. Or the refusal.
 */
export function editTargets(
  document: PdfDocument,
  query: SheetQuery | null,
  input: { ids?: readonly string[]; where?: MarkupWhere; whereKey?: string },
): { ids: string[]; match?: WhereMatch } | string {
  if (input.ids && input.where) return 'Give ids or where, not both.'
  if (input.ids) {
    if (input.whereKey !== undefined) return 'whereKey goes with where.'
    return { ids: [...input.ids] }
  }
  if (!input.where) return 'Give ids, or a where filter.'
  if (!query) return 'This PDF cannot be filtered here; give ids.'
  const match = resolveMarkupWhere(document, query, input.where)
  if (typeof match === 'string') return match
  if (input.whereKey !== undefined && input.whereKey !== match.key)
    return staleWhereRefusal(input.whereKey, match)
  if (match.matched > MAX_WHERE_MATCHED)
    return `The where filter matches ${match.matched} markups, more than one edit changes (${MAX_WHERE_MATCHED}); narrow it (pageIds) or split it.`
  return { ids: match.ids, match }
}

/** The `where` part of a filtered edit's result. */
export const whereResult = (match: WhereMatch | undefined) =>
  match ? { where: { matched: match.matched, key: match.key } } : {}
