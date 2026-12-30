/**
 * Id prefixes in PDF edit tools: models shorten UUIDs on their own (`39016bac` for `39016bac-…`),
 * so an edit tool takes a unique prefix of 8 characters or more wherever it takes a record id, as
 * git takes a commit's. A full id costs nothing extra: a value of a full UUID's length is never
 * looked at, and any other is matched exactly first. An ambiguous prefix is refused with its
 * candidates; an unknown one (or one shorter than 8) reaches the tool as it is, which refuses it as
 * before.
 */
import {
  ID_PREFIX_SHAPE,
  listCandidates,
  MIN_REF_PREFIX_LENGTH,
} from '../../agent/core/record-refs'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'

/** The whole-set ids a store answers: its pages and markup records. */
export type IdPrefixQuery = Pick<SheetQuery, 'pages' | 'recordRefs'>

/** The fewest characters a prefix needs: the one length of every record reference (C1). */
export const MIN_ID_PREFIX_LENGTH = MIN_REF_PREFIX_LENGTH
/** The most candidates an ambiguous prefix's refusal lists. */
export const MAX_ID_PREFIX_CANDIDATES = 5

const FULL_UUID_LENGTH = 36
/** `…Id` fields that name a document or a revision, never a record of this PDF. */
const NOT_A_RECORD_KEY = /(documentid|documentids|revisionid)$/i

/** Whether `key` names a field holding record ids: `id`, `ids`, `markupId`, `layerIds`, … */
const isIdKey = (key: string): boolean =>
  (key === 'id' || key === 'ids' || /[a-z0-9]Ids?$/.test(key)) && !NOT_A_RECORD_KEY.test(key)

const mayBePrefix = (value: string): boolean =>
  value.length >= MIN_ID_PREFIX_LENGTH &&
  value.length < FULL_UUID_LENGTH &&
  ID_PREFIX_SHAPE.test(value)

/**
 * Every record id of `document` an edit can name: pages and their old versions, layers, statuses,
 * and the items of each list in `records` (markups, groups, calibrations, measurement types,
 * takeoff folders and views, headers and footers, zone sets, saved scales, outline entries,
 * saved Visual Searches); with `query`, also every page and markup of the whole set (a project
 * tab's document holds the loaded sheets' records only, so a prefix is unique across all sheets).
 */
export function pdfRecordIds(document: PdfDocument, query?: IdPrefixQuery | null): string[] {
  const ids: string[] = []
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      const id = (item as { id?: unknown } | null)?.id
      if (typeof id === 'string') ids.push(id)
    }
  }
  add(document.pages)
  add(document.pageVersions)
  add(document.layers)
  add(document.markupStatuses)
  for (const list of Object.values(document.records)) add(list)
  if (query) {
    add(query.pages())
    add(query.recordRefs())
  }
  return ids
}

/** The refusal of `prefix`, which starts more than one id of `candidates`. */
export function ambiguousIdPrefix(prefix: string, candidates: readonly string[]): string {
  return `The id prefix "${prefix}" matches ${candidates.length} records: ${listCandidates(candidates, (id) => `"${id}"`, MAX_ID_PREFIX_CANDIDATES)}. Give more characters or the full id.`
}

/**
 * `input` with each unique id prefix (8 characters or more, in an `id`, `ids`, `…Id` or `…Ids`
 * field at any depth, document ids aside) replaced by the full record id of `document` (and of
 * `query`'s whole set) it starts, or the refusal of the first ambiguous one. Exact ids, unknown ids
 * and anything else stay as they are; `input` itself is returned when nothing changed, and is never
 * modified.
 */
export function resolveIdPrefixes<T>(
  document: PdfDocument,
  input: T,
  query?: IdPrefixQuery | null,
): { input: T } | { refusal: string } {
  let ids: string[] | null = null
  let exact: Set<string> | null = null
  let refusal: string | null = null

  const resolve = (value: string): string => {
    if (refusal || !mayBePrefix(value)) return value
    ids ??= pdfRecordIds(document, query)
    exact ??= new Set(ids)
    if (exact.has(value)) return value
    const lower = value.toLowerCase()
    const candidates = [...new Set(ids.filter((id) => id.toLowerCase().startsWith(lower)))]
    if (candidates.length === 1) return candidates[0]
    if (candidates.length > 1) refusal = ambiguousIdPrefix(value, candidates)
    return value
  }

  const walk = (value: unknown, idField: boolean): unknown => {
    if (refusal) return value
    if (typeof value === 'string') return idField ? resolve(value) : value
    if (Array.isArray(value)) {
      let out: unknown[] | null = null
      value.forEach((item, index) => {
        const next = walk(item, idField)
        if (next !== item) (out ??= [...value])[index] = next
      })
      return out ?? value
    }
    if (value && typeof value === 'object') {
      let out: Record<string, unknown> | null = null
      for (const [key, item] of Object.entries(value)) {
        const next = walk(item, isIdKey(key))
        if (next !== item) (out ??= { ...(value as Record<string, unknown>) })[key] = next
      }
      return out ?? value
    }
    return value
  }

  const resolved = walk(input, false) as T
  return refusal ? { refusal } : { input: resolved }
}
