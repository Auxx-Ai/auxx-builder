/**
 * The library header of the Estimator's document kinds (principle 9 and SQ3): a cost book
 * (`cost-book`) and an estimate (`estimate`) are stored as a PDF document is (`library-entry.ts`):
 * the library keeps a small header and the whole document is in the body store
 * (`pdf-body-store.ts`, keyed by document id, shared with PDF documents). The repository checks
 * only the header; the Estimator (`src/estimator/model/document.ts`) validates and upgrades the
 * whole document when it reads it and before every write. Nothing here imports `src/estimator`.
 *
 *   { documentId, name, kind, costBookSchemaVersion | estimateSchemaVersion, formulaEngineVersion,
 *     revisionId, modifiedAt?, assetIds? }
 *
 * `assetIds`: the asset store files the document names (record images, page style logos,
 * attachments), written by the Estimator with every save (`estimatorAssetIds`) so the release scan
 * (`asset-release.ts`) and the `.auxx` writer keep them without reading the body. Header only: the
 * stored body never holds it. Absent: none.
 *
 * `bid` (estimates only, `ES-1`): what the library's Bids view lists of an estimate without reading
 * its body (bid date, client or GC, estimator, outcome state and the bid total), written by the
 * Estimator with every save. Header only, as `assetIds`; absent on headers saved before `ES-1` (the
 * Bids view shows the name only). An optional key, so no records schema step. An older build does
 * not keep it: `validate` in `library-store.ts` refuses a header with a key it does not know, for
 * the whole collection, so a build before a new key cannot load that library.
 *
 * `revisionOf` (estimates only, `ES-5`): a saved revision of another estimate, as its body's
 * `revision` says (`of`, `number`, `label`, `savedAt`): read from the body whenever a header is
 * made (`estimatorEntryHeaderOf`), so a revision pulled from the cloud or read from a file is one
 * too. Header only, never in a body; an optional key as `bid`.
 *
 * `bookSummary` (cost books only): what the library's Cost books table lists of a book without
 * reading its body (trade, item and assembly counts), and `bookIds` (estimates only): the books an
 * estimate names, for that table's Used by. Both are read from the body whenever a header is made
 * (`estimatorEntryHeaderOf`), as `revisionOf`; header only, optional keys, absent on headers made
 * before `LSF-3` until the document is next saved.
 */
import { isPlainObject, isSafeId, RESERVED_IDS } from '../model/validation'

export type EstimatorEntryKind = 'cost-book' | 'estimate'
export const ESTIMATOR_ENTRY_KINDS: readonly EstimatorEntryKind[] = ['cost-book', 'estimate']
export const isEstimatorEntryKind = (kind: unknown): kind is EstimatorEntryKind =>
  kind === 'cost-book' || kind === 'estimate'

/** Each kind's schema version key. */
export const ESTIMATOR_VERSION_KEY = {
  'cost-book': 'costBookSchemaVersion',
  estimate: 'estimateSchemaVersion',
} as const satisfies Record<EstimatorEntryKind, string>
const NOUN: Record<EstimatorEntryKind, string> = {
  'cost-book': 'A cost book',
  estimate: 'An estimate',
}

/** CQ13: the Bids view's columns of an estimate (`bid` in the header). */
export interface EstimateBidSummary {
  /** ISO 8601 date (`2026-11-03`). */
  bidDate?: string
  /** The client or general contractor bid to. */
  client?: string
  project?: string
  estimator?: string
  /** CQ1's outcome state; absent: not started or pending. */
  status?: 'pending' | 'won' | 'lost' | 'noBid'
  /** The bid total of the base scenario, in `currency`. */
  total?: number
  currency?: string
}
export const BID_STATUSES = ['pending', 'won', 'lost', 'noBid'] as const

/** SF12: the Cost books table's columns of a book (`bookSummary` in the header). */
export interface CostBookSummary {
  /** The book's trade, the company's words; absent: none. */
  trade?: string
  items: number
  assemblies: number
}

/** `ES-5`: the estimate a saved revision is a frozen copy of, with its number and label. */
export interface EstimateRevisionOf {
  documentId: string
  number: number
  label?: string
  savedAt?: string
}

interface HeaderBase {
  documentId: string
  name: string
  revisionId: string
  /** CQ7: the formula engine the document's formulas were written for. */
  formulaEngineVersion: number
  modifiedAt?: string
  assetIds?: string[]
}
export type CostBookEntryHeader = HeaderBase & {
  kind: 'cost-book'
  costBookSchemaVersion: number
  bookSummary?: CostBookSummary
}
export type EstimateEntryHeader = HeaderBase & {
  kind: 'estimate'
  estimateSchemaVersion: number
  bid?: EstimateBidSummary
  revisionOf?: EstimateRevisionOf
  bookIds?: string[]
}
export type EstimatorEntryHeader = CostBookEntryHeader | EstimateEntryHeader
/** A stored Estimator document as the repository sees it: the header plus fields it keeps unread. */
export type StoredEstimatorDocument = EstimatorEntryHeader & Record<string, unknown>

/** The keys an Estimator entry of the collection holds: its header and nothing else. */
export const ESTIMATOR_ENTRY_HEADER_KEYS = {
  'cost-book': [
    'documentId',
    'name',
    'kind',
    'costBookSchemaVersion',
    'formulaEngineVersion',
    'revisionId',
    'modifiedAt',
    'assetIds',
    'bookSummary',
  ],
  estimate: [
    'documentId',
    'name',
    'kind',
    'estimateSchemaVersion',
    'formulaEngineVersion',
    'revisionId',
    'modifiedAt',
    'assetIds',
    'bid',
    'revisionOf',
    'bookIds',
  ],
} as const satisfies Record<EstimatorEntryKind, readonly string[]>

const SHA256_HEX = /^[0-9a-f]{64}$/
const positiveInteger = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 1

/**
 * The header errors of a stored Estimator document; empty when the header is valid. Only the
 * header is checked: unknown fields are kept as they are for the Estimator.
 */
export function estimatorEntryHeaderErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['An Estimator document must be an object.']
  const kind = value.kind
  if (!isEstimatorEntryKind(kind))
    return ['An Estimator document must have kind "cost-book" or "estimate".']
  const noun = NOUN[kind]
  const errors: string[] = []
  if (!isSafeId(value.documentId) || RESERVED_IDS.includes(value.documentId))
    errors.push(`${noun} needs a valid document id.`)
  if (typeof value.name !== 'string') errors.push(`${noun} needs a name.`)
  if (!positiveInteger(value[ESTIMATOR_VERSION_KEY[kind]]))
    errors.push(`${noun} needs a schema version.`)
  if (!positiveInteger(value.formulaEngineVersion))
    errors.push(`${noun} needs a formula engine version.`)
  if (!isSafeId(value.revisionId)) errors.push(`${noun} needs a revision id.`)
  if (value.modifiedAt !== undefined && typeof value.modifiedAt !== 'string')
    errors.push(`${noun}’s modified time must be text.`)
  if (
    value.assetIds !== undefined &&
    (!Array.isArray(value.assetIds) ||
      !value.assetIds.every((id) => typeof id === 'string' && SHA256_HEX.test(id)))
  )
    errors.push(`${noun}’s asset ids must be SHA-256 hex.`)
  if (value.bid !== undefined && (kind !== 'estimate' || !isBidSummary(value.bid)))
    errors.push(`${noun}’s bid summary is not valid.`)
  if (value.revisionOf !== undefined && (kind !== 'estimate' || !isRevisionOf(value.revisionOf)))
    errors.push(`${noun}’s revision link is not valid.`)
  if (
    value.bookSummary !== undefined &&
    (kind !== 'cost-book' || !isBookSummary(value.bookSummary))
  )
    errors.push(`${noun}’s book summary is not valid.`)
  if (value.bookIds !== undefined && (kind !== 'estimate' || !isBookIds(value.bookIds)))
    errors.push(`${noun}’s cost book list is not valid.`)
  return errors
}

const BID_TEXT_KEYS = ['bidDate', 'client', 'project', 'estimator', 'currency'] as const
/** Whether `value` is an `EstimateBidSummary` with only its keys. */
export function isBidSummary(value: unknown): value is EstimateBidSummary {
  if (!isPlainObject(value)) return false
  for (const [key, field] of Object.entries(value)) {
    if ((BID_TEXT_KEYS as readonly string[]).includes(key)) {
      if (typeof field !== 'string') return false
    } else if (key === 'status') {
      if (!(BID_STATUSES as readonly unknown[]).includes(field)) return false
    } else if (key === 'total') {
      if (typeof field !== 'number' || !Number.isFinite(field)) return false
    } else return false
  }
  return true
}

/** The bid summary a stored estimate's header holds, or undefined. */
export const estimatorEntryBid = (
  document: StoredEstimatorDocument,
): EstimateBidSummary | undefined =>
  document.kind === 'estimate' && isBidSummary(document.bid)
    ? structuredClone(document.bid)
    : undefined

export const isEstimatorEntryHeader = (value: unknown): value is StoredEstimatorDocument =>
  estimatorEntryHeaderErrors(value).length === 0

const REVISION_OF_KEYS = ['documentId', 'number', 'label', 'savedAt']
/** Whether `value` is an `EstimateRevisionOf` with only its keys. */
export function isRevisionOf(value: unknown): value is EstimateRevisionOf {
  if (!isPlainObject(value)) return false
  if (!Object.keys(value).every((key) => REVISION_OF_KEYS.includes(key))) return false
  return (
    isSafeId(value.documentId) &&
    positiveInteger(value.number) &&
    (value.label === undefined || typeof value.label === 'string') &&
    (value.savedAt === undefined || typeof value.savedAt === 'string')
  )
}

/**
 * The revision link of a stored estimate's body (`revision.of` and `number`, with the label and the
 * time it was saved), or undefined: not a saved revision, or a body this build cannot read so.
 */
export function estimatorEntryRevisionOf(
  document: StoredEstimatorDocument,
): EstimateRevisionOf | undefined {
  if (document.kind !== 'estimate') return undefined
  const revision = document.revision
  if (!isPlainObject(revision)) return undefined
  const link: Record<string, unknown> = { documentId: revision.of, number: revision.number }
  if (typeof revision.label === 'string' && revision.label) link.label = revision.label
  if (typeof revision.savedAt === 'string') link.savedAt = revision.savedAt
  return isRevisionOf(link) ? link : undefined
}

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0
/** Whether `value` is a `CostBookSummary` with only its keys. */
export function isBookSummary(value: unknown): value is CostBookSummary {
  if (!isPlainObject(value)) return false
  if (!Object.keys(value).every((key) => ['trade', 'items', 'assemblies'].includes(key)))
    return false
  return (
    isCount(value.items) &&
    isCount(value.assemblies) &&
    (value.trade === undefined || typeof value.trade === 'string')
  )
}

const isBookIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string')

/** A stored cost book's summary, read from its body; undefined for anything but a whole book. */
export function estimatorEntryBookSummary(
  document: StoredEstimatorDocument,
): CostBookSummary | undefined {
  if (document.kind !== 'cost-book') return undefined
  const records = (document as { records?: unknown }).records
  if (!isPlainObject(records)) return undefined
  const { items, assemblies } = records
  if (!Array.isArray(items) || !Array.isArray(assemblies)) return undefined
  const trade = (document as { trade?: unknown }).trade
  return {
    ...(typeof trade === 'string' && trade.trim() ? { trade: trade.trim() } : {}),
    items: items.length,
    assemblies: assemblies.length,
  }
}

/** The books a stored estimate's body names, once each; undefined when it holds no list. */
export function estimatorEntryBookIds(document: StoredEstimatorDocument): string[] | undefined {
  if (document.kind !== 'estimate') return undefined
  const books = (document as { books?: unknown }).books
  if (!Array.isArray(books)) return undefined
  const ids = books.flatMap((book): string[] =>
    isPlainObject(book) && typeof book.bookId === 'string' ? [book.bookId] : [],
  )
  return [...new Set(ids)]
}

/**
 * The header of a stored Estimator document as the collection keeps it: the header keys only, the
 * revision link read from the body's `revision` (a header passed in keeps its own), the book summary
 * and an estimate's books read from the body (a header with no body keeps its own).
 */
export function estimatorEntryHeaderOf(document: StoredEstimatorDocument): StoredEstimatorDocument {
  const header: Record<string, unknown> = {}
  for (const key of ESTIMATOR_ENTRY_HEADER_KEYS[document.kind])
    if (Object.hasOwn(document, key)) header[key] = structuredClone(document[key])
  if (header.revisionOf === undefined) {
    const link = estimatorEntryRevisionOf(document)
    if (link) header.revisionOf = link
  }
  const summary = estimatorEntryBookSummary(document)
  if (summary) header.bookSummary = summary
  const bookIds = estimatorEntryBookIds(document)
  if (bookIds?.length) header.bookIds = bookIds
  else if (bookIds) delete header.bookIds
  return header as StoredEstimatorDocument
}

/** The asset store files a stored Estimator document's header names. */
export const estimatorEntryAssetIds = (document: StoredEstimatorDocument): string[] =>
  Array.isArray(document.assetIds) ? [...new Set(document.assetIds)] : []
