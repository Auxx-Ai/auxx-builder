/**
 * Auxx PDF documents as live documents that merge by replay: the PDF's `LiveSpec`, and how a
 * person's own change is fitted to a newer document before the PDF history reconciles
 * (`reconcilePdfDocument`) and validates it (`validatePdfDocument`). Project sheets stay on the
 * field merge (`project-live.ts`).
 *
 * **What merges record by record** (`PDF_LIVE_FIELDS`, `PDF_LIVE_RECORDS`, decided per field so a
 * new field of the document cannot be added without a decision): pages, page versions, markups
 * (their comments by id; their field values, `fields`, and custom column values by key), markup
 * statuses and layers, groups, calibrations, measurement and markup types, conditions (takeoff
 * folders), takeoff fields, Summary views, headers and footers, page alignments, saved scales,
 * Visual Searches, guide lines and color palettes. Zones are markups (schema 16), zone sets are
 * fields (schema 75), links are markups; Sets live in the project, not here. Rich text is one
 * value of its markup's geometry; so is every other field of a record (later wins).
 *
 * **Known limits** (the audit of `LIVE-3`; a schema step would lift each, none is made here):
 * - **Draw order is the position in `records.markups`**, and the page order the position in
 *   `pages`; layers and statuses are listed by position too. These lists are `positional`
 *   (`src/live/ops.ts`): Arrange (Bring to front…), moving pages and reordering are sent as `move`
 *   operations, the record's place only, so a move and a change of the same markup both stand. A
 *   move whose anchor was deleted meanwhile puts the record at the end (the front, in draw order).
 *   The other id lists are ordered by position too, but reordered by no command.
 * - One value each, the later edit wins: the outline (a tree held by position and `depth`), the
 *   owned form (its fields and tab order), form values, the guide state, the Markups List and
 *   Summary setups, a markup's measurement `overrides` and zone values (required maps whose last
 *   key cannot be removed by operation).
 * - `fieldsUpgradeNote` is the tab's own note, never synced.
 *
 * **Replay** (`PDF_REPLAY_KIND`): an edit is refused (`conflict`) when somebody else changed what it
 * was worked out from (`conflictsWith`, the engine's general rule); its operations are applied
 * through `applyOpsInto`, operations on records that are gone are noted (`gone`), and the edit is
 * refused when nothing of it is left. A page or layer it deletes goes through the app's own delete
 * (`deletePagesMutation`, `deleteLayersMutation`), so markups added on it meanwhile go with the page
 * or move to the default layer (`dependents`). Anything else is for validation to judge.
 */
import { recordAt } from '../../live/apply'
import type { LiveCollectionSpec, LiveOp, LiveSpec, RecordPath } from '../../live/ops'
import { applyOpsInto } from '../../live/replay/apply-into'
import { changedBy, conflictsWith, editReads } from '../../live/replay/reads'
import {
  ReplayRefused,
  type ReplayContext,
  type ReplayKind,
  type ReplayNote,
} from '../../live/replay/types'
import type { HistoryMutation } from '../../shell/history/document-history'
import { deleteLayersMutation } from '../commands/layers'
import { deletePagesMutation } from '../commands/pages'
import type { PdfDocument, PdfDocumentRecords } from '../model/document'

/** How one field of the document merges. */
export type PdfLiveField =
  /** A list of records with ids, merged record by record (`spec`: the record's own maps and lists). */
  | { merge: 'records'; spec?: LiveCollectionSpec }
  /** One value: the later edit wins. */
  | { merge: 'value'; why?: string }
  /** Never synced. */
  | { merge: 'ignore'; why: string }

const RECORDS: PdfLiveField = { merge: 'records' }
/** Records whose place in the list matters (draw order, page order): reorders sent as moves. */
const PLACED: PdfLiveField = { merge: 'records', spec: { positional: true } }
const VALUE: PdfLiveField = { merge: 'value' }

/** Every top-level field of the document but `records` (below). */
export const PDF_LIVE_FIELDS: {
  readonly [K in Exclude<keyof PdfDocument, 'records'>]-?: PdfLiveField
} = {
  documentId: VALUE,
  name: VALUE,
  kind: VALUE,
  // One room runs one schema (LD7), so no batch may change it; the revision ids are each tab's.
  pdfSchemaVersion: { merge: 'ignore', why: 'one schema per room (LD7)' },
  revisionId: { merge: 'ignore', why: 'each tab’s own revision' },
  parentRevisionId: { merge: 'ignore', why: 'each tab’s own revision' },
  modifiedAt: { merge: 'ignore', why: 'set by the tab that saves' },
  fieldsUpgradeNote: { merge: 'ignore', why: 'shown once in the tab that opened the upgrade' },
  phase: VALUE,
  source: VALUE,
  importedAt: VALUE,
  linksImportedAt: VALUE,
  pages: PLACED,
  pageVersions: RECORDS,
  markupStatuses: PLACED,
  layers: PLACED,
  colorPalettes: RECORDS,
}

/** Every field of `records`. */
export const PDF_LIVE_RECORDS: { readonly [K in keyof PdfDocumentRecords]-?: PdfLiveField } = {
  markups: {
    merge: 'records',
    spec: {
      // `overrides` and `zoneFields` are required: a map emptied by operation is removed whole.
      // The draw order is the place in the list.
      positional: true,
      maps: { fields: 1, customValues: 1 },
      collections: { comments: {} },
    },
  },
  groups: RECORDS,
  calibrations: RECORDS,
  measurementTypes: RECORDS,
  markupsList: { merge: 'value', why: 'the Markups List setup, one value per document' },
  pageAlignments: RECORDS,
  takeoffFolders: RECORDS,
  takeoffSummary: { merge: 'value', why: 'the Summary setup, one value per document' },
  takeoffViews: RECORDS,
  headerFooters: RECORDS,
  fields: RECORDS,
  savedScales: RECORDS,
  formValues: { merge: 'value', why: 'a map one level down `records` (the spec’s depth limit)' },
  form: { merge: 'value', why: 'the owned form: its fields and tab order by page' },
  guides: { merge: 'value', why: 'the takeoff guide state' },
  outline: { merge: 'value', why: 'a tree held by position and depth, no key to merge by' },
  visualSearches: RECORDS,
  markupTypes: RECORDS,
  guideLines: RECORDS,
}

const RECORDS_PREFIX = 'records.'

function buildSpec(): LiveSpec {
  const collections: Record<string, LiveCollectionSpec> = {}
  const ignore: string[] = []
  for (const [field, how] of Object.entries(PDF_LIVE_FIELDS) as [string, PdfLiveField][])
    if (how.merge === 'records') collections[field] = how.spec ?? {}
    else if (how.merge === 'ignore') ignore.push(field)
  for (const [field, how] of Object.entries(PDF_LIVE_RECORDS) as [string, PdfLiveField][])
    if (how.merge === 'records') collections[`${RECORDS_PREFIX}${field}`] = how.spec ?? {}
  // The other keys of `records` are a map of depth 1 (`LiveRecordSpec.collections`): each one value.
  return Object.freeze({ ignore, collections })
}

export const PDF_LIVE_SPEC: LiveSpec = buildSpec()

/** The top-level collections of the spec (`pages`, `records.markups`, …). */
export const PDF_LIVE_COLLECTIONS: readonly string[] = Object.keys(PDF_LIVE_SPEC.collections ?? {})

/** The records of `list` (a top-level collection) in `document`, read only. */
function listOf(document: PdfDocument, collection: string): readonly { id?: unknown }[] {
  let value: unknown = document
  for (const key of collection.split('.'))
    value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  return Array.isArray(value) ? value : []
}

/** Every record id of the document's collections (top level), read now. */
function collectIds(document: PdfDocument): Set<string> {
  const found = new Set<string>()
  for (const collection of PDF_LIVE_COLLECTIONS)
    for (const record of listOf(document, collection))
      if (typeof record?.id === 'string') found.add(record.id)
  return found
}

/** The ids of a committed document (never changed in place), remembered per document. */
const idCache = new WeakMap<PdfDocument, ReadonlySet<string>>()
export function pdfRecordIds(document: PdfDocument): ReadonlySet<string> {
  let ids = idCache.get(document)
  if (!ids) idCache.set(document, (ids = collectIds(document)))
  return ids
}

/** The id of the record an operation names last (an insert: the record it adds). */
const idOfOp = (op: LiveOp): string =>
  op.op === 'insert' ? String(op.record.id) : op.at.at(-1)!.id

/** A remove of a whole record of a top-level collection. */
const rootRemove = (op: LiveOp): boolean => op.op === 'remove' && op.at.length === 1

/** Whether `document` still holds the record `at` leads to. */
const holds = (document: PdfDocument, at: RecordPath): boolean =>
  recordAt(PDF_LIVE_SPEC, document, at) !== undefined

/** Deletes whose records others may have added dependents to meanwhile: the app's own delete. */
const DELETES: Readonly<Record<string, (ids: readonly string[]) => HistoryMutation<PdfDocument>>> =
  {
    pages: deletePagesMutation,
    layers: deleteLayersMutation,
  }

/**
 * Removes the records the edit deleted (`removes`, each still there). Pages and layers go through
 * the app's own delete first, so markups added on them meanwhile go too or move to the default
 * layer. Returns the ids of the records that went although the edit did not name them.
 */
function removeWithDependents(
  candidate: PdfDocument,
  base: PdfDocument,
  removes: readonly LiveOp[],
): string[] {
  const before = collectIds(candidate)
  const named = new Set(removes.map(idOfOp))
  for (const [collection, remove] of Object.entries(DELETES)) {
    const ids = removes.filter((op) => op.at[0].c === collection).map(idOfOp)
    if (!ids.length) continue
    try {
      remove(ids)(candidate, base)
    } catch {
      // Refused (the last page, the default layer): the records go as the edit removed them, and
      // validation decides.
    }
  }
  applyOpsInto(PDF_LIVE_SPEC, candidate, removes)
  const after = collectIds(candidate)
  return [...before].filter((id) => !after.has(id) && !named.has(id))
}

/**
 * The general rule (`conflictsWith`): the edit is refused when the other tabs' operations since it
 * was made changed a record it attached something to, or a link of a record it named.
 */
function refuseReadConflict(
  base: PdfDocument,
  intent: readonly LiveOp[],
  context: ReplayContext<PdfDocument>,
): void {
  if (!context.remote.length) return
  const before = pdfRecordIds(context.madeOn)
  const now = pdfRecordIds(base)
  const conflicts = conflictsWith(editReads(intent, context.ops), context.remote, {
    spec: PDF_LIVE_SPEC,
    madeOn: context.madeOn,
    isId: (value) => before.has(value) || now.has(value),
  })
  if (!conflicts.length) return
  const ids = conflicts.map((conflict) => conflict.id)
  throw new ReplayRefused(
    'conflict',
    'Somebody else changed what this edit was made on at the same time.',
    ids,
    changedBy(context.batches, ids),
  )
}

function replay(
  candidate: PdfDocument,
  base: PdfDocument,
  intent: readonly LiveOp[],
  context?: ReplayContext<PdfDocument>,
): ReplayNote[] {
  if (context) refuseReadConflict(base, intent, context)
  const notes: ReplayNote[] = []
  // Whole records go last (an operation names one record, so the order between records is free):
  // the edit's own sets have then let go of them.
  const removes = intent.filter(rootRemove)
  const rest = intent.filter((op) => !rootRemove(op))
  const gone = applyOpsInto(PDF_LIVE_SPEC, candidate, rest)
  const lost = [...new Set(gone.map(idOfOp))]
  if (lost.length) notes.push({ type: 'gone', ids: lost })
  let remaining = rest.length - gone.length
  // A record somebody else removed already is as the edit wanted it: nothing to note.
  const live = removes.filter((op) => holds(candidate, op.at))
  if (live.length) {
    remaining += live.length
    const dependents = removeWithDependents(candidate, base, live)
    if (dependents.length) notes.push({ type: 'dependents', ids: dependents })
  }
  if (!remaining && lost.length)
    throw new ReplayRefused('gone', 'What this edit changed was deleted.', lost)
  return notes
}

export const PDF_REPLAY_KIND: ReplayKind<PdfDocument> = { spec: PDF_LIVE_SPEC, replay }
