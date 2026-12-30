/**
 * Reading a PDF saved with Auxx data (format in `./auxx-data-format.ts`). At open, before the PDF-4
 * import:
 *
 * 1. The payload is read (a supported older PDF schema upgraded, `PDF_CHAIN`; a newer one opens
 *    through the PDF-4 import alone, D3.5) and its pages matched to the file's: by order, size and
 *    rotation; when the page list changed elsewhere, by the pages the `/AuxxId` annotations are on
 *    (a page that matches neither is not restored, D3.4).
 * 2. Each markup the payload says was written as annotations:
 *    - found with the same digest: restored, `imported` pointing at that annotation (untouched, so
 *      the next export writes it back unchanged; D4: the drawing copy leaves it out);
 *    - found with another digest (edited elsewhere): read from the file through the PDF-4 mapping,
 *      keeping its id and the Auxx-only fields (condition, group, columns, layer);
 *    - not found (deleted elsewhere): dropped.
 *    Markups never written as annotations (zones, markups of earlier page versions) come from the
 *    payload as they are.
 * 3. Annotations without an `/AuxxId` (added in another app) import as PDF-4 imports them; a
 *    measurement among them keeps its condition (`/AuxxCondition`, else the payload markup's).
 * 4. An owned form is reconciled with the file's widgets by their `/AuxxId` (form authoring,
 *    `FA-c`, `form-reconcile.ts`).
 * 5. Conditions the payload's measurements name but its document lacks are kept by id as
 *    placeholders (`missing-conditions.ts`), and the open says how many: the document would
 *    otherwise be refused and nothing of the takeoff restored.
 *
 * Opening never fails because of the Auxx data: whatever cannot be restored falls back to what the
 * PDF-4 import reads (`fallback`).
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfRawAnnotation, PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import { type PdfFormFields, readPdfFormFields } from '../../integrations/pdf/form-fields'
import { MM_PER_POINT } from '../../units/paper'
import { removeGuideLinesOnPages } from '../commands/guide-lines'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { newPdfId, PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from '../model/document'
import { createPdfPages, type PdfPageSource } from '../model/factory'
import { EMPTY_IMPORTED_EXTRA } from '../model/imported'
import { firstLeaderLine } from '../markups/geometry/leaders'
import type { PdfMarkup, PdfMarkupBox, PdfTextFrameGeometry } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import { readPdfDocument, upgradePdfDocument } from '../model/serialization'
import { extractImportAssets } from './assets'
import {
  annotationDigest,
  AUXX_DATA_VERSION,
  type AuxxDataPage,
  type AuxxDataPayload,
} from './auxx-data-format'
import {
  addedFormFieldsMessage,
  changedFormFieldsMessage,
  deletedFormFieldsMessage,
  reconcileOwnedForm,
} from './form-reconcile'
import {
  applyPdfImport,
  finishPdfImport,
  type PdfImportAsset,
  type PdfImportResult,
  type PdfImportSummary,
  planPdfImport,
} from './import'
import type { LinkDocumentQuery } from './links'
import {
  addMissingConditionPlaceholders,
  missingConditionsMessage,
  type MissingConditionsCount,
} from './missing-conditions'

/** D3.5: a payload of a newer app opens through the PDF-4 import alone. */
export const AUXX_DATA_NEWER_MESSAGE =
  'Saved by a newer Auxx PDF. Its markups opened; takeoff, zones and settings need the update.'
/** The payload could not be read or restored. */
export const AUXX_DATA_UNREADABLE_MESSAGE =
  'The Auxx data of this PDF could not be read. Its markups opened from the annotations; takeoff, zones and settings were not restored.'

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** "3 markups were changed in another app and were read from the file." */
export const changedMarkupsMessage = (count: number): string =>
  `${plural(count, 'markup')} ${count === 1 ? 'was' : 'were'} changed in another app and ${count === 1 ? 'was' : 'were'} read from the file.`
/** "2 markups were deleted in another app." */
export const deletedMarkupsMessage = (count: number): string =>
  `${plural(count, 'markup')} ${count === 1 ? 'was' : 'were'} deleted in another app.`
/** D3.4: pages that no longer match. */
export const unmatchedPagesMessage = (count: number): string =>
  `The pages of this PDF changed in another app: ${plural(count, 'page')} could not be matched, and ${count === 1 ? 'its' : 'their'} markups and settings were not restored.`
/** Earlier page versions whose pages the file no longer holds. */
export const droppedVersionsMessage = (count: number): string =>
  `${plural(count, 'earlier page version')} could not be restored.`

/**
 * A payload document whose measurements name conditions it does not hold, upgraded to the current
 * schema with a placeholder for each (`addMissingConditionPlaceholders`); null when it has no such
 * condition or cannot be upgraded here (the refusal stands).
 */
function withMissingConditions(
  body: Record<string, unknown>,
  nameOf: (markupId: string) => string | null | undefined,
): { body: Record<string, unknown>; count: MissingConditionsCount } | null {
  const upgraded = upgradePdfDocument(body)
  if (upgraded.status === 'refused') return null
  const document =
    upgraded.document === body ? structuredClone(upgraded.document) : upgraded.document
  const records = document.records
  if (!isObject(records)) return null
  const count = addMissingConditionPlaceholders(records, nameOf)
  return count.conditions ? { body: document, count } : null
}

/** What `parseAuxxPayload` reads. */
export type AuxxPayloadRead =
  | { status: 'ok'; payload: AuxxDataPayload }
  | { status: 'newer' }
  | { status: 'invalid' }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPage = (value: unknown): value is AuxxDataPage =>
  isObject(value) &&
  typeof value.pageId === 'string' &&
  Number.isFinite(value.widthPt) &&
  Number.isFinite(value.heightPt) &&
  Number.isFinite(value.rotation)

/** The payload of `/AuxxData` from its text: version checked, shape checked. */
export function parseAuxxPayload(text: string | null): AuxxPayloadRead {
  if (text === null) return { status: 'invalid' }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { status: 'invalid' }
  }
  if (!isObject(value)) return { status: 'invalid' }
  const version = value.auxxDataVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return { status: 'invalid' }
  // auxxDataVersion 1 is the first: an older version has no upgrade yet.
  if (version > AUXX_DATA_VERSION) return { status: 'newer' }
  const schema = isObject(value.document) ? value.document.pdfSchemaVersion : undefined
  if (typeof schema === 'number' && schema > PDF_SCHEMA_VERSION) return { status: 'newer' }
  if (
    !isObject(value.document) ||
    !isObject(value.annotations) ||
    !Array.isArray(value.pages) ||
    !value.pages.every(isPage) ||
    (value.pageVersions !== undefined &&
      !(Array.isArray(value.pageVersions) && value.pageVersions.every(isPage)))
  )
    return { status: 'invalid' }
  return { status: 'ok', payload: value as unknown as AuxxDataPayload }
}

/** Sizes compare to half a millimetre (the page boxes are written in points). */
const SIZE_TOLERANCE_MM = 0.5

const sameSize = (page: AuxxDataPage, file: PdfPageSource): boolean =>
  Math.abs(page.widthPt * MM_PER_POINT - file.widthMm) <= SIZE_TOLERANCE_MM &&
  Math.abs(page.heightPt * MM_PER_POINT - file.heightMm) <= SIZE_TOLERANCE_MM

const rotationOf = (degrees: number) => (((Math.round(degrees) % 360) + 360) % 360) as number

/**
 * The file page index of each payload page (D3.1, D3.4): by order when every page has the same
 * size and rotation, else by the pages the payload page's `/AuxxId` annotations are on (the most
 * of them, size kept); a page with neither is left out.
 */
export function matchAuxxPages(
  payloadPages: readonly AuxxDataPage[],
  filePages: readonly PdfPageSource[],
  markupPage: ReadonlyMap<string, string>,
  raw: Pick<PdfRawAnnotationFile, 'pages'>,
): Map<string, number> {
  const map = new Map<string, number>()
  const byOrder =
    payloadPages.length === filePages.length &&
    payloadPages.every(
      (page, i) =>
        sameSize(page, filePages[i]) &&
        rotationOf(page.rotation) === rotationOf(filePages[i].rotation),
    )
  if (byOrder) {
    payloadPages.forEach((page, i) => {
      map.set(page.pageId, filePages[i].sourceIndex)
    })
    return map
  }
  const votes = new Map<string, Map<number, number>>()
  for (const rawPage of raw.pages)
    for (const annotation of rawPage.annotations) {
      const pageId = annotation.auxxId ? markupPage.get(annotation.auxxId) : undefined
      if (!pageId) continue
      const tally = votes.get(pageId) ?? new Map<number, number>()
      tally.set(rawPage.pageIndex, (tally.get(rawPage.pageIndex) ?? 0) + 1)
      votes.set(pageId, tally)
    }
  const taken = new Set<number>()
  const fileByIndex = new Map(filePages.map((page) => [page.sourceIndex, page]))
  for (const page of payloadPages) {
    const tally = [...(votes.get(page.pageId) ?? new Map<number, number>())].sort(
      (a, b) => b[1] - a[1] || a[0] - b[0],
    )
    for (const [index] of tally) {
      const file = fileByIndex.get(index)
      if (!file || taken.has(index) || !sameSize(page, file)) continue
      map.set(page.pageId, index)
      taken.add(index)
      break
    }
  }
  return map
}

/** One markup's annotations in the file: its `/AuxxId`'s, on one page, in file order. */
interface FoundAnnotations {
  pageIndex: number
  annotations: PdfRawAnnotation[]
}

/** The file's annotations by markup id (`/AuxxId`, else a payload `/NM` the file still has). */
function annotationsByMarkup(
  raw: Pick<PdfRawAnnotationFile, 'pages'>,
  payload: AuxxDataPayload,
): Map<string, FoundAnnotations> {
  const idOfNm = new Map<string, string>()
  for (const [id, entry] of Object.entries(payload.annotations)) idOfNm.set(entry.nm, id)
  const found = new Map<string, FoundAnnotations>()
  for (const rawPage of raw.pages)
    for (const annotation of rawPage.annotations) {
      if (annotation.subtype === 'Popup' || annotation.auxxDerived) continue
      const id =
        annotation.auxxId ??
        (annotation.nm !== null && annotation.replyType === null
          ? idOfNm.get(annotation.nm)
          : undefined)
      if (!id || !(id in payload.annotations)) continue
      const known = found.get(id)
      if (!known) found.set(id, { pageIndex: rawPage.pageIndex, annotations: [annotation] })
      // A markup is written on one page; a second page's copy is another app's duplicate.
      else if (known.pageIndex === rawPage.pageIndex) known.annotations.push(annotation)
    }
  return found
}

type PdfTextFrameMarkup = Extract<PdfMarkup, { kind: 'text-box' | 'callout' }>

const isTextFrame = (markup: PdfMarkup): markup is PdfTextFrameMarkup =>
  markup.kind === 'text-box' || markup.kind === 'callout'

/** How near the file's box and first leader must be to the saved ones to count as unchanged, mm. */
const LEADER_MATCH_MM = 0.05

const near = (a: Point2, b: Point2): boolean =>
  Math.abs(a.x - b.x) <= LEADER_MATCH_MM && Math.abs(a.y - b.y) <= LEADER_MATCH_MM

const sameBox = (a: PdfMarkupBox, b: PdfMarkupBox): boolean =>
  near(a.center, b.center) &&
  Math.abs(a.widthMm - b.widthMm) <= LEADER_MATCH_MM &&
  Math.abs(a.heightMm - b.heightMm) <= LEADER_MATCH_MM &&
  Math.abs(a.rotationDeg - b.rotationDeg) <= 1e-6

/** Whether two stroke lists have the same points, within `LEADER_MATCH_MM` (as exported). */
const sameStrokes = (a: readonly Point2[][], b: readonly Point2[][]): boolean =>
  a.length === b.length &&
  a.every((stroke, i) => stroke.length === b[i].length && stroke.every((p, j) => near(p, b[i][j])))

/**
 * The leaders of a text box or callout edited in another app. The file holds one leader (`/CL`);
 * the others are drawing only. When the file's box and its leader are still the saved box and the
 * saved first leader (its tip and the line through its knee, compared as the export wrote them),
 * the other app changed something else (text, color, a comment): every saved leader is kept.
 * Otherwise the file's leader alone: what the other app moved or deleted wins, and the leaders it
 * could not edit go.
 */
function mergedLeaders(
  saved: PdfTextFrameGeometry,
  read: PdfTextFrameGeometry,
): PdfTextFrameGeometry['leaders'] {
  const savedLine = firstLeaderLine(saved)
  const readLine = firstLeaderLine(read)
  if (!savedLine || !readLine || !sameBox(saved.box, read.box)) return read.leaders
  const [readTip, readKnee] = readLine.points.slice().reverse()
  const [savedTip, savedKnee] = savedLine.points.slice().reverse()
  // A `/CL` of two points (the knee on the box) imports with its knee on the midpoint of the side
  // nearest the tip, which need not be the saved side: then only the tips are compared.
  const sameLeader =
    readLine.points.length === savedLine.points.length &&
    near(readTip, savedTip) &&
    (readLine.points.length < 3 || near(readKnee, savedKnee))
  return sameLeader ? structuredClone(saved.leaders) : read.leaders
}

/**
 * A markup edited in another app, read from the file (`read`), keeping what only Auxx knows of it
 * (`saved`): its id, group, custom values, layer and lock; a measurement also its condition (type),
 * overrides and label. The file gives the geometry, the comments and status, the dates and, for a
 * markup that is no measurement, the subject and style (a saved fill pattern kept). A markup the file turned into another kind
 * is the file's, with the saved id, group and values. A text box or callout keeps its saved kind
 * and, while the file kept its box and first leader, its other leaders (`mergedLeaders`).
 */
export function mergeEditedMarkup(saved: PdfMarkup, read: PdfMarkup): PdfMarkup {
  const auxxOnly = {
    id: saved.id,
    layerId: saved.layerId,
    locked: saved.locked,
    ...(saved.groupId ? { groupId: saved.groupId } : {}),
    ...(saved.customValues ? { customValues: saved.customValues } : {}),
  }
  const fromFile = {
    geometry: read.geometry,
    comments: read.comments,
    statusId: read.statusId,
    createdAt: read.createdAt,
    modifiedAt: read.modifiedAt,
    author: read.author,
    ...(read.imported ? { imported: read.imported } : {}),
  }
  // A text box with leaders is written as a callout: the kind is ours, and the leaders past `/CL`
  // come back when the file kept the box and that leader.
  if (isTextFrame(saved) && isTextFrame(read))
    return {
      ...saved,
      ...fromFile,
      geometry: { ...read.geometry, leaders: mergedLeaders(saved.geometry, read.geometry) },
      subject: read.subject,
      style: read.style,
      ...auxxOnly,
    } as PdfMarkup
  if (saved.kind !== read.kind) {
    const { groupId: _g, customValues: _c, ...rest } = read
    return { ...rest, ...auxxOnly } as PdfMarkup
  }
  if (isMeasurementKind(saved.kind)) return { ...saved, ...fromFile, ...auxxOnly } as PdfMarkup
  // Pen strokes the other app left where they were (a color, a comment changed) keep their points
  // as drawn and Smoothing; moved or redrawn ones are the file's, as drawn at 0.
  if (
    (saved.kind === 'pen' || saved.kind === 'highlighter') &&
    saved.kind === read.kind &&
    saved.geometry.drawn &&
    sameStrokes(saved.geometry.strokes, read.geometry.strokes)
  )
    return {
      ...saved,
      ...fromFile,
      geometry: { ...read.geometry, drawn: structuredClone(saved.geometry.drawn) },
      subject: read.subject,
      style: read.style,
      ...auxxOnly,
    } as PdfMarkup
  // No annotation key holds a fill pattern (the hatch is only drawn in the appearance), so the
  // saved one stays unless the file's style brings its own.
  const fillPattern = read.style.fillPattern ?? saved.style.fillPattern
  return {
    ...saved,
    ...fromFile,
    subject: read.subject,
    style: fillPattern ? { ...read.style, fillPattern } : read.style,
    ...auxxOnly,
  } as PdfMarkup
}

/** What `restoreFromAuxxData` counted. */
export interface AuxxRestoreSummary {
  /** Markups restored from the payload as written (untouched). */
  restored: number
  /** Markups read from the file because another app changed them. */
  changed: number
  /** Markups another app deleted. */
  deleted: number
  /** Pages of the payload not matched to the file (their records are not restored). */
  unmatchedPages: number
  /** Earlier page versions not restored. */
  droppedVersions: number
  /**
   * Conditions the measurements name that the file does not hold (kept by id as placeholders), and
   * the measurements naming them; absent when none.
   */
  missingConditions?: MissingConditionsCount
  /** The PDF-4 import of the annotations that are not ours (and of the changed ones). */
  import: PdfImportSummary
}

export interface AuxxRestoreInput {
  raw: PdfRawAnnotationFile
  /** The opened file's bytes (its stamps and images are read for the PDF-4 import). */
  bytes: Uint8Array
  /** The opened file as the document's source (its asset id is the file's SHA-256). */
  source: { assetId: string; fileName: string; byteLength: number }
  /** The file's pages as the reader gives them. */
  filePages: readonly PdfPageSource[]
  now?: Date
  newId?: () => string
  /** Whether a document id is in use already (the library, an open tab): then a new id (D3.6). */
  idTaken?: (documentId: string) => boolean
  /** The library document a `/GoToR` of an annotation names. */
  resolveDocument?: (query: LinkDocumentQuery) => string | null
  /** The file's form fields for an owned form's reconcile; default read from `bytes`. */
  readFormFields?: () => Promise<PdfFormFields>
}

export type AuxxRestoreOutcome =
  /** No `/AuxxData`: the usual open. */
  | { status: 'none' }
  /** The Auxx data cannot be used: the usual open, and the notice to show. */
  | { status: 'fallback'; notices: string[] }
  | {
      status: 'restored'
      /**
       * The document, imported (`importedAt` set). With earlier page versions, `source.pageCount`
       * counts their pages after the file's: the caller appends `pageVersions.bytes` to the file
       * (`appendSourcePages`) and makes the result the source.
       */
      document: PdfDocument
      /** Files for the asset store: the payload's markup files and the PDF-4 import's. */
      assets: { assetId?: string; bytes: Uint8Array; mime: string }[]
      pageVersions: { bytes: Uint8Array; count: number } | null
      summary: AuxxRestoreSummary
      notices: string[]
    }

const fallback = (message: string): AuxxRestoreOutcome => ({
  status: 'fallback',
  notices: [message],
})

/**
 * D3: the document of a file saved with Auxx data, reconciled with the file's annotations, then
 * the PDF-4 import of the rest. See the file's notes.
 */
export async function restoreFromAuxxData(input: AuxxRestoreInput): Promise<AuxxRestoreOutcome> {
  const { raw, filePages } = input
  if (!raw.auxxData) return { status: 'none' }
  const read = parseAuxxPayload(raw.auxxData.text)
  if (read.status === 'newer') return fallback(AUXX_DATA_NEWER_MESSAGE)
  if (read.status === 'invalid') return fallback(AUXX_DATA_UNREADABLE_MESSAGE)
  const { payload } = read
  const newId = input.newId ?? newPdfId
  const now = input.now ?? new Date()
  const assetBytes = new Map(raw.auxxData.assets.map((asset) => [asset.id, asset]))

  // Pages.
  const body = structuredClone(payload.document) as Record<string, unknown> & {
    pages?: { id?: unknown; sourceIndex?: unknown }[]
    pageVersions?: { id?: unknown; sourceIndex?: unknown }[]
    records?: { markups?: { id?: unknown; pageId?: unknown }[] }
  }
  const markupPage = new Map<string, string>()
  for (const markup of body.records?.markups ?? [])
    if (typeof markup.id === 'string' && typeof markup.pageId === 'string')
      markupPage.set(markup.id, markup.pageId)
  const pageMap = matchAuxxPages(payload.pages, filePages, markupPage, raw)
  if (!pageMap.size) return fallback(unmatchedPagesMessage(payload.pages.length))
  const versionPages = payload.pageVersions ?? []
  const versionsAsset = payload.pageVersionsAsset
    ? assetBytes.get(payload.pageVersionsAsset)
    : undefined
  const keepVersions = versionPages.length > 0 && !!versionsAsset
  versionPages.forEach((page, i) => {
    if (keepVersions) pageMap.set(page.pageId, filePages.length + i)
  })
  // The file's pages, then the versions' (appended by the caller); pages that match none take
  // places after them until they are removed below.
  const pageCount = filePages.length + (keepVersions ? versionPages.length : 0)
  let placeholder = pageCount
  for (const page of [...(body.pages ?? []), ...(body.pageVersions ?? [])]) {
    const index = typeof page.id === 'string' ? pageMap.get(page.id) : undefined
    page.sourceIndex = index ?? placeholder++
  }
  body.source = {
    assetId: input.source.assetId,
    fileName: input.source.fileName,
    byteLength: input.source.byteLength,
    pageCount: placeholder,
  }
  const found = annotationsByMarkup(raw, payload)
  let upgraded = readPdfDocument(body)
  // Measurements naming conditions the payload lacks: kept by id, with placeholders.
  let repairedMissing: MissingConditionsCount | null = null
  if (upgraded.status === 'refused') {
    const repaired = withMissingConditions(
      body,
      (markupId) => found.get(markupId)?.annotations[0]?.auxxConditionName,
    )
    if (repaired) {
      upgraded = readPdfDocument(repaired.body)
      repairedMissing = repaired.count
    }
  }
  if (upgraded.status === 'refused') return fallback(AUXX_DATA_UNREADABLE_MESSAGE)
  const saved = upgraded.document

  // Markups against the file's annotations.
  const fileIndexOfPage = new Map<string, number>()
  for (const page of saved.pages) {
    const index = pageMap.get(page.id)
    if (index !== undefined) fileIndexOfPage.set(page.id, index)
  }
  const restored = new Map<string, PdfMarkup>()
  const changed = new Map<string, PdfMarkup>()
  const deleted = new Set<string>()
  /** Annotation refs the reconcile took (restored markups): left out of the PDF-4 import. */
  const consumed = new Set<string>()
  for (const markup of saved.records.markups) {
    const entry = payload.annotations[markup.id]
    // A markup of a page that is not restored goes with its page (counted there).
    if (!entry || !pageMap.has(markup.pageId)) continue
    const own = found.get(markup.id)
    if (!own) {
      deleted.add(markup.id)
      continue
    }
    const first = own.annotations[0]
    const samePage = fileIndexOfPage.get(markup.pageId) === own.pageIndex
    const digest = await annotationDigest(own.annotations.map((a) => a.serialized))
    if (samePage && first.ref !== null && digest === entry.digest) {
      for (const annotation of own.annotations) if (annotation.ref) consumed.add(annotation.ref)
      restored.set(markup.id, {
        ...markup,
        imported: {
          ...(markup.imported ?? { extra: EMPTY_IMPORTED_EXTRA }),
          annotationRef: first.ref,
          nm: first.nm,
          // A markup written as several annotations (a count's points) is written again whole.
          editedSinceImport: own.annotations.length > 1,
        },
      })
    } else changed.set(markup.id, markup)
  }

  // The document as the file has it: its pages in file order, the restored markups.
  const pageOfIndex = new Map<number, PdfPage>()
  for (const page of saved.pages) {
    const index = pageMap.get(page.id)
    if (index !== undefined && index < filePages.length) pageOfIndex.set(index, page)
  }
  const unmatched = saved.pages.filter((page) => !pageMap.has(page.id))
  const droppedVersions = keepVersions ? [] : (saved.pageVersions ?? [])
  const removedPages = new Set([...unmatched, ...droppedVersions].map((page) => page.id))
  // Versions replaced by a removed page go with it (their chain ends at a current page).
  for (let grew = true; grew; ) {
    grew = false
    for (const page of saved.pageVersions ?? [])
      if (!removedPages.has(page.id) && page.supersededBy && removedPages.has(page.supersededBy)) {
        removedPages.add(page.id)
        grew = true
      }
  }
  const fresh = createPdfPages(
    filePages.filter((page) => !pageOfIndex.has(page.sourceIndex)),
    newId,
  )
  const freshByIndex = new Map(fresh.map((page) => [page.sourceIndex, page]))
  const history = new PdfHistory(saved)
  const committed = runPdfCommand(history, (candidate) => {
    candidate.source.pageCount = pageCount
    candidate.pages = filePages.map((file) => {
      const page = pageOfIndex.get(file.sourceIndex)
      if (!page) return freshByIndex.get(file.sourceIndex) as PdfPage
      const { previousVersionId, ...rest } = structuredClone(page)
      return {
        ...rest,
        sourceIndex: file.sourceIndex,
        rotation: rotationOf(file.rotation) as PdfPage['rotation'],
        ...(previousVersionId && !removedPages.has(previousVersionId) ? { previousVersionId } : {}),
      }
    })
    if (candidate.pageVersions) {
      const versions = candidate.pageVersions
        .filter((page) => !removedPages.has(page.id))
        .map((page) => {
          if (!page.previousVersionId || !removedPages.has(page.previousVersionId)) return page
          const { previousVersionId: _p, ...rest } = page
          return rest
        })
      if (versions.length) candidate.pageVersions = versions
      else delete candidate.pageVersions
    }
    candidate.records.markups = candidate.records.markups.flatMap((markup) => {
      if (removedPages.has(markup.pageId) || deleted.has(markup.id) || changed.has(markup.id))
        return []
      return [restored.get(markup.id) ?? markup]
    })
    candidate.records.calibrations = candidate.records.calibrations.filter(
      (calibration) => !removedPages.has(calibration.pageId),
    )
    removeGuideLinesOnPages(candidate, removedPages)
    candidate.records.pageAlignments = candidate.records.pageAlignments.filter(
      (item) =>
        !removedPages.has(item.newerPageId) &&
        !(item.older.documentId === candidate.documentId && removedPages.has(item.older.pageId)),
    )
  })
  // Nothing to change (the file as saved, its annotations where they were): the payload as it is.
  if (committed.status !== 'committed' && committed.status !== 'no-change')
    return fallback(AUXX_DATA_UNREADABLE_MESSAGE)
  const reconciled = history.document

  // D3.6: the payload's identity unless another document has it.
  const documentId = input.idTaken?.(reconciled.documentId) ? newId() : reconciled.documentId
  const { importedAt: _i, linksImportedAt: _l, modifiedAt: _m, ...base } = reconciled
  let document: PdfDocument = {
    ...base,
    documentId,
    revisionId: newId(),
    parentRevisionId: null,
  }

  // An owned form against the file's widgets (form authoring, `FA-c`, `form-reconcile.ts`).
  const formNotices: string[] = []
  if (document.records.form) {
    const read = input.readFormFields ?? (() => readPdfFormFields(input.bytes))
    const file = await read().catch(() => null)
    const reconciledForm = reconcileOwnedForm({ document, file, newId })
    const { formValues: _v, ...records } = document.records
    document = {
      ...document,
      records: {
        ...records,
        form: reconciledForm.form,
        ...(reconciledForm.values ? { formValues: reconciledForm.values } : {}),
      },
    }
    if (reconciledForm.changed) formNotices.push(changedFormFieldsMessage(reconciledForm.changed))
    if (reconciledForm.deleted) formNotices.push(deletedFormFieldsMessage(reconciledForm.deleted))
    if (reconciledForm.added) formNotices.push(addedFormFieldsMessage(reconciledForm.added))
  }

  // The PDF-4 import of everything else (the changed markups among it).
  const remainder: PdfRawAnnotationFile = {
    ...raw,
    pages: raw.pages.map((page) => ({
      ...page,
      annotations: page.annotations.filter(
        (annotation) =>
          !annotation.auxxDerived && !(annotation.ref !== null && consumed.has(annotation.ref)),
      ),
    })),
  }
  delete remainder.auxxData
  // A measurement of the payload read again from the file (its page not matched, an earlier file
  // without `/AuxxCondition`) keeps the payload's condition.
  const payloadTypeOf = new Map<string, string>()
  for (const markup of saved.records.markups)
    if ('typeId' in markup) payloadTypeOf.set(markup.id, markup.typeId)
  const plan = planPdfImport(document, remainder, {
    now,
    newId,
    resolveDocument: input.resolveDocument,
    conditionOf: (annotation) => {
      const id = annotation.auxxId ? payloadTypeOf.get(annotation.auxxId) : undefined
      return id ? { id } : null
    },
  })
  const assets = await extractImportAssets(input.bytes, plan.assetNeeds)
  const result = finishPdfImport(plan, assets)
  const merged: PdfImportResult = {
    ...result,
    markups: result.markups.map((markup) => {
      const own = changed.get(markup.id)
      return own ? mergeEditedMarkup(own, markup) : markup
    }),
  }
  let imported: PdfDocument
  try {
    imported = applyPdfImport(document, merged)
  } catch {
    try {
      imported = applyPdfImport(document, result)
    } catch {
      return fallback(AUXX_DATA_UNREADABLE_MESSAGE)
    }
  }

  const changedCount = [...changed.keys()].filter((id) =>
    imported.records.markups.some((markup) => markup.id === id),
  ).length
  const lost = changed.size - changedCount
  const summary: AuxxRestoreSummary = {
    restored: restored.size,
    changed: changedCount,
    deleted: deleted.size + lost,
    unmatchedPages: unmatched.length,
    droppedVersions: droppedVersions.length,
    import: result.summary,
  }
  const missing = [repairedMissing, result.summary.missingConditions].reduce(
    (sum: MissingConditionsCount | null, count) =>
      count?.conditions
        ? {
            conditions: (sum?.conditions ?? 0) + count.conditions,
            measurements: (sum?.measurements ?? 0) + count.measurements,
          }
        : sum,
    null,
  )
  if (missing) summary.missingConditions = missing
  const notices: string[] = []
  if (summary.unmatchedPages) notices.push(unmatchedPagesMessage(summary.unmatchedPages))
  if (summary.changed) notices.push(changedMarkupsMessage(summary.changed))
  if (summary.deleted) notices.push(deletedMarkupsMessage(summary.deleted))
  if (summary.droppedVersions) notices.push(droppedVersionsMessage(summary.droppedVersions))
  if (missing) notices.push(missingConditionsMessage(missing.measurements, missing.conditions))
  notices.push(...formNotices)

  const storeAssets: { assetId?: string; bytes: Uint8Array; mime: string }[] = [
    ...raw.auxxData.assets
      .filter((asset) => asset.id !== payload.pageVersionsAsset)
      .map((asset) => ({
        assetId: asset.id,
        bytes: asset.bytes,
        mime: asset.mime ?? 'application/octet-stream',
      })),
    ...result.assets.map((asset: PdfImportAsset) => ({
      assetId: asset.assetId,
      bytes: asset.bytes,
      mime: asset.mediaType,
    })),
  ]
  return {
    status: 'restored',
    document: imported,
    assets: storeAssets,
    pageVersions:
      keepVersions && versionsAsset
        ? { bytes: versionsAsset.bytes, count: versionPages.length }
        : null,
    summary,
    notices,
  }
}
