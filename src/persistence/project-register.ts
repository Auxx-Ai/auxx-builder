/**
 * The drawing register and the issues of a project (project schema 11). Saved on the project
 * document (`project-document.ts`); pure validation and small readers. The register's filling,
 * issue planning and impact rows are in `src/pdf/project/` (`register.ts`, `issue-impact.ts`).
 *
 *   sheets?: [{ id, number, title?, discipline?, kind?, edited?, revisions: [{ documentId, pageId,
 *     revision?, issueId, date?, sha256?, source?, alignment?: { fromRevision, transform: { scale,
 *     rotationDeg, translateMm }, method, residualMm, confidence, confirmedBy?, points? } }] }]
 *   issues?: [{ id, name, date, phase?, documentIds, compare?: [{ sheetId, older, newer,
 *     regions: [{ change, olderMm, newerMm }], reissued? }], resolutions?: [{ rowId, action, by, at, agent? }],
 *     closed? }]
 *
 * - A **sheet** is the identity; a PDF page is one of its carriers. `revisions` are oldest first:
 *   the last one is the sheet's **current revision**. A page is a revision of at most one sheet.
 *   `edited`: the number or title was corrected by hand, so the drawing index no longer writes
 *   them. `aliases` (revision links): the numbers the sheet was read under before a rename or a
 *   link, so the next bulletin's sheet of an old number still finds it
 *   (`RegisterIndex.byNumberOrAlias`, a current number always first).
 * - An **issue** is a dated issue of drawings (SD, Bid set, Addendum 2): the PDFs brought in
 *   together. A revision names the issue it came with (`issueId`). Every revision has one (issue
 *   order, IO4, project schema 28). The order of `issues` is the project's history (IO16): a
 *   revision's rank is its issue's index (`src/pdf/project/issue-place.ts`); dates order nothing.
 * - `compare`: the Compare results of the issue's new revisions against the revisions they
 *   replaced, in page mm, saved so What changed survives a reload. `resolutions`: what was done
 *   with each row of What changed (the row ids are derived, `issue-impact.ts`), and by whom;
 *   `closed` once every row is resolved.
 * - `sha256` (Risks): the revision's own sheet file, an asset id of the asset store (lowercase
 *   SHA-256 hex), once intake splits the received PDFs into project-owned sheet files. The release
 *   scan keeps every file a revision names (`registerAssetIds`, read by `asset-release.ts`), so a
 *   stored sheet file is never released.
 * - Intake (project schema 22): a revision whose sheet file intake wrote names it by ids derived
 *   from its SHA-256 (`sheet-file-ref.ts`: `documentId` `sf-<sha256>`, `pageId` `sf-<sha256>-p0`),
 *   never a library document, with `sha256` the same file; `source` is the received volume it was
 *   split from (a library PDF kept as the project's `source` member, SH4, SH5) and the volume's
 *   pages in the file, in order. `kind: 'spec'`: a spec section (one file per section, SH5: number
 *   "092900", the file's pages the section's); absent: a drawing sheet.
 * - Reissued (project schema 25): a Compare result whose regions all lay inside the new revision's
 *   title block (dropped before saving) is `reissued: true` with no regions: the sheet came with
 *   the issue without a change. Present only when true. A result cut to no regions by the issue's
 *   region limit is not reissued: the flag, not the empty list, says so.
 * - Alignment (project schema 24): how a revision lies over an earlier revision of the same sheet
 *   (`fromRevision`, its `pageId`; never on a sheet's first revision), a similarity from that
 *   page's mm to this one's, how it was found and how far it is trusted. Markups are mapped through
 *   the chain at read time, so a corrected alignment needs no migration.
 *
 * Lookups go through `registerIndex` (maps built once per `sheets` array, so a lookup per page of a
 * 10k-sheet register is not a scan of it). A register array is not changed in place once it was
 * read through these helpers: edits make a new array (`reviseProjectDocument` clones), or go through
 * a `RegisterIndex`'s `addSheet`, `addRevision`, `insertRevision` and `removeRevision`, which keep
 * its maps current.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import { type DrawingPhase, isDrawingPhase } from '../guides/phase'
import { isSetDiscipline, type SetDiscipline } from './set-disciplines'
import { sheetFileOfDocument, sheetFileOfPage } from './sheet-file-ref'

export interface ProjectSheetRevision {
  documentId: string
  pageId: string
  /** The revision as the title block or the person names it ("3", "B"); absent: not known. */
  revision?: string
  /** The issue the revision came with (an issue of the project; required since project schema 28). */
  issueId: string
  /** ISO 8601 date of the revision (its issue's date when brought in). */
  date?: string
  /**
   * The revision's own sheet file: its asset id (lowercase SHA-256 hex). The release scan keeps it
   * (`registerAssetIds`).
   */
  sha256?: string
  /**
   * The received volume the revision's sheet file was split from at intake (project schema 22): the
   * library PDF kept as the project's `source` member, and its pages (from 0) in the file's order.
   * Absent: the revision is a page of a member PDF, or its volume is not known.
   */
  source?: ProjectSheetSource
  /**
   * How this revision lies over the one before it (project schema 24): the transform from the
   * earlier revision's page mm to this revision's, found automatically when the revision came in or
   * confirmed by hand. Markups drawn on an earlier revision are shown on the current one through
   * the chain of these (composed), read at draw time. Absent: not aligned (yet).
   */
  alignment?: RevisionAlignment
}

/** How a revision's alignment was found. */
export const REVISION_ALIGNMENT_METHODS = ['identity', 'grid', 'title-block', 'points'] as const
export type RevisionAlignmentMethod = (typeof REVISION_ALIGNMENT_METHODS)[number]

/**
 * How far a revision's alignment is trusted: `confirmed` by a person (Align pages), `auto-good` and
 * `auto-poor` found automatically and verified with Compare (markups follow), `failed` (nothing
 * verified: markups stay on the earlier revision, flagged, until confirmed).
 */
export const REVISION_ALIGNMENT_CONFIDENCES = [
  'confirmed',
  'auto-good',
  'auto-poor',
  'failed',
] as const
export type RevisionAlignmentConfidence = (typeof REVISION_ALIGNMENT_CONFIDENCES)[number]

/**
 * A similarity from one page's mm to another's (the shape of the PDF model's
 * `PdfSimilarityTransform`): scaled about the origin, turned counter-clockwise, then moved.
 */
export interface RevisionAlignmentTransform {
  /** Positive. */
  scale: number
  /** Counter-clockwise, degrees, in [0, 360). */
  rotationDeg: number
  translateMm: { x: number; y: number }
}

/** One matched point pair: the same feature on the earlier revision and on this one, page mm. */
export interface RevisionAlignmentPoint {
  older: { x: number; y: number }
  newer: { x: number; y: number }
}

/** `ProjectSheetRevision.alignment` (project schema 24). */
export interface RevisionAlignment {
  /** The `pageId` of the earlier revision of the same sheet it maps from (the one before it). */
  fromRevision: string
  /** From `fromRevision`'s page mm to this revision's page mm. */
  transform: RevisionAlignmentTransform
  method: RevisionAlignmentMethod
  /** Root mean square distance of the mapped points from their matches, page mm (≥ 0). */
  residualMm: number
  confidence: RevisionAlignmentConfidence
  /** Who confirmed it (the person's author name), with `confidence: 'confirmed'`. */
  confirmedBy?: string
  /** The point pairs it was fitted to (picked by hand, or matched), at most `alignmentPoints`. */
  points?: RevisionAlignmentPoint[]
}

/** `ProjectSheetRevision.source`: the received volume and its pages in the sheet file. */
export interface ProjectSheetSource {
  documentId: string
  sourceIndexes: number[]
}

/** What a register sheet is (project schema 22): absent a drawing sheet. */
export const PROJECT_SHEET_KINDS = ['spec'] as const
export type ProjectSheetKind = (typeof PROJECT_SHEET_KINDS)[number]

export interface ProjectSheet {
  id: string
  /** The sheet number; matched trimmed and case-insensitive. */
  number: string
  title?: string
  discipline?: SetDiscipline
  /**
   * `spec`: a section of a spec book (project schema 22, SH5), its number the section's ("092900")
   * and its revisions' sheet files every page of the section; absent: a drawing sheet.
   */
  kind?: ProjectSheetKind
  /** Oldest first; the last is the current revision. Never empty. */
  revisions: ProjectSheetRevision[]
  /** The number or title was corrected by hand: the index does not write them again. */
  edited?: true
  /**
   * The numbers the sheet went by before a rename or a link (RL9): intake's pairing finds it by
   * them. Never its own number; at most `PROJECT_REGISTER_LIMITS.aliases`; never an empty list.
   */
  aliases?: string[]
}

/** A box in page mm, as Compare reports it (`CompareBoxMm`). */
export interface IssueCompareBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export const ISSUE_COMPARE_CHANGES = ['added', 'removed', 'changed'] as const
export type IssueCompareChange = (typeof ISSUE_COMPARE_CHANGES)[number]

export interface IssueCompareRegion {
  change: IssueCompareChange
  olderMm: IssueCompareBox
  newerMm: IssueCompareBox
}

/** One new revision compared with the revision it replaces. */
export interface IssueCompareResult {
  sheetId: string
  older: { documentId: string; pageId: string }
  newer: { documentId: string; pageId: string }
  regions: IssueCompareRegion[]
  /** Reissued without change: nothing changed outside the title block; `regions` empty. */
  reissued?: true
}

/** What was done with a row of What changed in <issue> (P9). */
export const IMPACT_ACTIONS = [
  /** Takeoff: the markup copied onto the new revision. */
  'carried',
  /** Takeoff: to be drawn again on the new revision (the sheet opened with it selected). */
  'redraw',
  /** Any row: left as it is, reviewed. */
  'kept',
  /** Estimate: accepted in Source changes; Drawings and Model: reviewed. */
  'accepted',
  /** Boards: the clip updated to the new revision. */
  'updated',
  /** Boards: compared, then kept. */
  'compared',
  /** Drawings, Model: looked at. */
  'reviewed',
] as const
export type ImpactAction = (typeof IMPACT_ACTIONS)[number]

export interface IssueImpactResolution {
  /** The derived row id (`issue-impact.ts`: `takeoff:<documentId>:<markupId>`, …). */
  rowId: string
  action: ImpactAction
  /** Who: the person's author name, or the agent's label. */
  by: string
  /** ISO 8601. */
  at: string
  /** Done by an agent (`resolve_impact`). */
  agent?: true
}

/** A line of a bulletin's narrative naming register sheets. */
export interface IssueNarrativeLine {
  /** The register sheets it names (their ids), in the order named; at least one. */
  sheetIds: string[]
  /** The line as read on the narrative page. */
  text: string
}

/**
 * A bulletin's narrative (project schema 27): found at intake in the received volume's pages that
 * are not sheets or are titled as one (`src/pdf/intake/narrative.ts`).
 */
export interface ProjectIssueNarrative {
  /** The narrative page: its register revision (a sheet file's page), for Open narrative. */
  page?: { documentId: string; pageId: string }
  /** Its lines naming register sheets, in narrative order; empty only with a page. */
  lines: IssueNarrativeLine[]
}

export interface ProjectIssue {
  id: string
  name: string
  /** ISO 8601 date (`2026-11-04`). */
  date: string
  phase?: DrawingPhase
  /** The PDFs that came in with the issue, in order. */
  documentIds: string[]
  compare?: IssueCompareResult[]
  resolutions?: IssueImpactResolution[]
  /** Every row of What changed was resolved. */
  closed?: true
  /** The bulletin's narrative, when the received volume had one. */
  narrative?: ProjectIssueNarrative
}

/** Limits (a project stays a document, not a database). */
export const PROJECT_REGISTER_LIMITS = {
  sheets: 20_000,
  revisions: 500,
  issues: 1_000,
  regions: 5_000,
  resolutions: 100_000,
  text: 500,
  /** Pages of a received volume in one sheet file (a spec section's). */
  sourcePages: 10_000,
  /** Point pairs a revision's alignment keeps. */
  alignmentPoints: 64,
  /** Lines an issue's narrative keeps. */
  narrativeLines: 2_000,
  /** Sheets one narrative line names. */
  narrativeLineSheets: 100,
  /** Old numbers a sheet keeps (RL9). */
  aliases: 32,
} as const

/**
 * A named list of whole sheets, picked by hand (project schema 50): shared on the project, a sheet
 * in any number of them. `sheetIds` are register sheet ids (SH1: they hold across revisions). An id
 * the register no longer holds stays in the list and is ignored when read, so undoing an issue's
 * delete brings the membership back. Sheets read in register order whatever the list's order (SC4).
 */
export interface ProjectSheetCollection {
  id: string
  name: string
  sheetIds: string[]
}

export const PROJECT_SHEET_COLLECTION_LIMITS = {
  collections: 1_000,
  name: 200,
  /** Sheets one collection names, ids the register no longer holds included. */
  sheetIds: PROJECT_REGISTER_LIMITS.sheets,
} as const

/** What two collection names compare by (SC18: trimmed, case-insensitive). */
export const sheetCollectionNameKey = (name: string): string => name.trim().toLowerCase()

const SHEET_COLLECTION_KEYS = keysOf<ProjectSheetCollection>()(['id', 'name', 'sheetIds'])

/**
 * The errors of a project's collections: at least one or absent, ids and names (SC18) each once, a
 * name within its limit, and sheet ids as text, each once in its list. A sheet id the register lacks
 * is not an error (see `ProjectSheetCollection`).
 */
export function projectSheetCollectionsErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return ['A project’s sheet collections must be a list of at least one, or absent.']
  if (value.length > PROJECT_SHEET_COLLECTION_LIMITS.collections)
    return [
      `A project holds at most ${PROJECT_SHEET_COLLECTION_LIMITS.collections} sheet collections.`,
    ]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const [index, collection] of value.entries()) {
    const where = `Sheet collection ${index + 1}`
    if (!isPlainObject(collection)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(collection, SHEET_COLLECTION_KEYS).length)
      errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(collection.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(collection.id)) errors.push(`${where} repeats the id “${collection.id}”.`)
    else ids.add(collection.id)
    if (
      !isNonBlankText(collection.name) ||
      collection.name.length > PROJECT_SHEET_COLLECTION_LIMITS.name
    )
      errors.push(
        `${where} needs a name of at most ${PROJECT_SHEET_COLLECTION_LIMITS.name} characters.`,
      )
    else if (names.has(sheetCollectionNameKey(collection.name)))
      errors.push(`${where} repeats the name “${collection.name}”.`)
    else names.add(sheetCollectionNameKey(collection.name))
    const sheetIds = collection.sheetIds
    if (
      !Array.isArray(sheetIds) ||
      sheetIds.length > PROJECT_SHEET_COLLECTION_LIMITS.sheetIds ||
      !sheetIds.every((id) => isNonBlankText(id)) ||
      new Set(sheetIds).size !== sheetIds.length
    )
      errors.push(`${where} needs a list of sheet ids, each once.`)
  }
  return errors
}

const SHEET_KEYS = keysOf<ProjectSheet>()([
  'id',
  'number',
  'title',
  'discipline',
  'kind',
  'revisions',
  'edited',
  'aliases',
])
const REVISION_KEYS = keysOf<ProjectSheetRevision>()([
  'documentId',
  'pageId',
  'revision',
  'issueId',
  'date',
  'sha256',
  'source',
  'alignment',
])
const ALIGNMENT_KEYS = keysOf<RevisionAlignment>()([
  'fromRevision',
  'transform',
  'method',
  'residualMm',
  'confidence',
  'confirmedBy',
  'points',
])
const ISSUE_KEYS = keysOf<ProjectIssue>()([
  'id',
  'name',
  'date',
  'phase',
  'documentIds',
  'compare',
  'resolutions',
  'closed',
  'narrative',
])
const COMPARE_KEYS = keysOf<IssueCompareResult>()([
  'sheetId',
  'older',
  'newer',
  'regions',
  'reissued',
])
const NARRATIVE_KEYS = keysOf<ProjectIssueNarrative>()(['page', 'lines'])
const NARRATIVE_LINE_KEYS = keysOf<IssueNarrativeLine>()(['sheetIds', 'text'])
const REGION_KEYS = keysOf<IssueCompareRegion>()(['change', 'olderMm', 'newerMm'])
const RESOLUTION_KEYS = keysOf<IssueImpactResolution>()(['rowId', 'action', 'by', 'at', 'agent'])

const SHA256_HEX = /^[0-9a-f]{64}$/
const isShortText = (value: unknown): value is string =>
  isNonBlankText(value) && value.length <= PROJECT_REGISTER_LIMITS.text
const optionalText = (value: unknown) => value === undefined || isShortText(value)
const isPageRef = (value: unknown): value is { documentId: string; pageId: string } =>
  isPlainObject(value) &&
  Object.keys(value).length === 2 &&
  isSafeId(value.documentId) &&
  isSafeId(value.pageId)
const isSheetSource = (value: unknown): value is ProjectSheetSource =>
  isPlainObject(value) &&
  !unsupportedKeys(value, ['documentId', 'sourceIndexes']).length &&
  isSafeId(value.documentId) &&
  Array.isArray(value.sourceIndexes) &&
  value.sourceIndexes.length > 0 &&
  value.sourceIndexes.length <= PROJECT_REGISTER_LIMITS.sourcePages &&
  value.sourceIndexes.every((index) => Number.isInteger(index) && index >= 0) &&
  new Set(value.sourceIndexes).size === value.sourceIndexes.length
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const isPointMm = (value: unknown): value is { x: number; y: number } =>
  isPlainObject(value) &&
  !unsupportedKeys(value, ['x', 'y']).length &&
  isFiniteNumber(value.x) &&
  isFiniteNumber(value.y)
const isAlignmentTransform = (value: unknown): value is RevisionAlignmentTransform =>
  isPlainObject(value) &&
  !unsupportedKeys(value, ['scale', 'rotationDeg', 'translateMm']).length &&
  isFiniteNumber(value.scale) &&
  value.scale > 0 &&
  isFiniteNumber(value.rotationDeg) &&
  value.rotationDeg >= 0 &&
  value.rotationDeg < 360 &&
  isPointMm(value.translateMm)
const isAlignmentPoints = (value: unknown): value is RevisionAlignmentPoint[] =>
  Array.isArray(value) &&
  value.length >= 2 &&
  value.length <= PROJECT_REGISTER_LIMITS.alignmentPoints &&
  value.every(
    (pair) =>
      isPlainObject(pair) &&
      !unsupportedKeys(pair, ['older', 'newer']).length &&
      isPointMm(pair.older) &&
      isPointMm(pair.newer),
  )

/**
 * The error of a revision's `alignment`, or null: `earlier` holds the page ids of the sheet's
 * revisions before it (empty on its first revision).
 */
function alignmentError(value: unknown, earlier: readonly unknown[], place: string): string | null {
  if (!isPlainObject(value) || unsupportedKeys(value, ALIGNMENT_KEYS).length)
    return `${place} needs an alignment of known fields, or none.`
  if (!earlier.length) return `${place} is the sheet’s first revision and aligns onto none.`
  if (typeof value.fromRevision !== 'string' || !earlier.includes(value.fromRevision))
    return `${place} needs an alignment from an earlier revision of the same sheet.`
  if (!isAlignmentTransform(value.transform))
    return `${place} needs an alignment transform: a positive scale, a turn in [0, 360) and a move.`
  if (
    !(REVISION_ALIGNMENT_METHODS as readonly unknown[]).includes(value.method) ||
    !(REVISION_ALIGNMENT_CONFIDENCES as readonly unknown[]).includes(value.confidence)
  )
    return `${place} needs an alignment method and confidence the app knows.`
  if (!isFiniteNumber(value.residualMm) || value.residualMm < 0)
    return `${place} needs an alignment residual of 0 mm or more.`
  if (
    value.confirmedBy !== undefined &&
    (!isShortText(value.confirmedBy) || value.confidence !== 'confirmed')
  )
    return `${place} needs who confirmed its alignment only when it is confirmed.`
  if (value.points !== undefined && !isAlignmentPoints(value.points))
    return `${place} needs 2 to ${PROJECT_REGISTER_LIMITS.alignmentPoints} alignment point pairs, or none.`
  if (value.method === 'points' && value.points === undefined)
    return `${place} needs the point pairs its alignment was fitted to.`
  return null
}

const isBox = (value: unknown): value is IssueCompareBox =>
  isPlainObject(value) &&
  Object.keys(value).length === 4 &&
  ['minX', 'minY', 'maxX', 'maxY'].every(
    (key) => typeof value[key] === 'number' && Number.isFinite(value[key]),
  )

/** The errors of a project's `sheets` and `issues` (absent is valid; never empty lists). */
export function projectRegisterErrors(sheets: unknown, issues: unknown): string[] {
  const errors: string[] = []
  const issueIds = new Set<string>()
  /** The sheet ids each issue's narrative names, checked against the register below. */
  const narrated: { where: string; sheetIds: string[] }[] = []
  if (issues !== undefined) {
    if (!Array.isArray(issues) || !issues.length)
      errors.push('A project’s issues must be a list of at least one issue, or absent.')
    else if (issues.length > PROJECT_REGISTER_LIMITS.issues)
      errors.push(`A project holds at most ${PROJECT_REGISTER_LIMITS.issues} issues.`)
    else
      for (const [index, issue] of issues.entries()) {
        const where = `Project issue ${index + 1}`
        if (!isPlainObject(issue)) {
          errors.push(`${where} must be an object.`)
          continue
        }
        if (unsupportedKeys(issue, ISSUE_KEYS).length)
          errors.push(`${where} has unsupported fields.`)
        if (!isSafeId(issue.id)) errors.push(`${where} needs a valid id.`)
        else if (issueIds.has(issue.id)) errors.push(`${where} repeats the id “${issue.id}”.`)
        else issueIds.add(issue.id)
        if (!isShortText(issue.name)) errors.push(`${where} needs a name.`)
        if (!isShortText(issue.date)) errors.push(`${where} needs a date.`)
        if (issue.phase !== undefined && !isDrawingPhase(issue.phase))
          errors.push(`${where} names a drawing phase the app does not know.`)
        if (
          !Array.isArray(issue.documentIds) ||
          !issue.documentIds.every(isSafeId) ||
          new Set(issue.documentIds).size !== issue.documentIds.length
        )
          errors.push(`${where} needs a list of distinct document ids.`)
        if (issue.closed !== undefined && issue.closed !== true)
          errors.push(`${where} is closed (true) or not saying so.`)
        errors.push(
          ...compareErrors(issue.compare, where),
          ...resolutionErrors(issue.resolutions, where),
          ...narrativeErrors(issue.narrative, where, narrated),
        )
      }
  }
  const narratedKnown = (known: ReadonlySet<string>) => {
    for (const { where, sheetIds } of narrated)
      if (sheetIds.some((id) => !known.has(id)))
        errors.push(`${where}’s narrative names a sheet the project does not have.`)
  }
  if (sheets === undefined) {
    narratedKnown(new Set())
    return errors
  }
  if (!Array.isArray(sheets) || !sheets.length) {
    errors.push('A project’s sheets must be a list of at least one sheet, or absent.')
    return errors
  }
  if (sheets.length > PROJECT_REGISTER_LIMITS.sheets) {
    errors.push(`A project holds at most ${PROJECT_REGISTER_LIMITS.sheets} sheets.`)
    return errors
  }
  const sheetIds = new Set<string>()
  const pages = new Set<string>()
  for (const [index, sheet] of sheets.entries()) {
    const where = `Project sheet ${index + 1}`
    if (!isPlainObject(sheet)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(sheet, SHEET_KEYS).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(sheet.id)) errors.push(`${where} needs a valid id.`)
    else if (sheetIds.has(sheet.id)) errors.push(`${where} repeats the id “${sheet.id}”.`)
    else sheetIds.add(sheet.id)
    if (!isShortText(sheet.number)) errors.push(`${where} needs a sheet number.`)
    if (!optionalText(sheet.title)) errors.push(`${where} needs a title or none.`)
    if (sheet.discipline !== undefined && !isSetDiscipline(sheet.discipline))
      errors.push(`${where} names a discipline the app does not know.`)
    if (sheet.edited !== undefined && sheet.edited !== true)
      errors.push(`${where} is edited (true) or not saying so.`)
    if (
      sheet.aliases !== undefined &&
      (!Array.isArray(sheet.aliases) ||
        !sheet.aliases.length ||
        sheet.aliases.length > PROJECT_REGISTER_LIMITS.aliases ||
        !sheet.aliases.every(isShortText))
    )
      errors.push(
        `${where} keeps 1 to ${PROJECT_REGISTER_LIMITS.aliases} old numbers as text, or none.`,
      )
    if (
      sheet.kind !== undefined &&
      !(PROJECT_SHEET_KINDS as readonly unknown[]).includes(sheet.kind)
    )
      errors.push(`${where} is a spec section or a drawing sheet (no kind).`)
    if (
      !Array.isArray(sheet.revisions) ||
      !sheet.revisions.length ||
      sheet.revisions.length > PROJECT_REGISTER_LIMITS.revisions
    ) {
      errors.push(`${where} needs 1 to ${PROJECT_REGISTER_LIMITS.revisions} revisions.`)
      continue
    }
    for (const [at, revision] of sheet.revisions.entries()) {
      const place = `${where}, revision ${at + 1}`
      if (!isPlainObject(revision) || unsupportedKeys(revision, REVISION_KEYS).length) {
        errors.push(`${place} must be an object of known fields.`)
        continue
      }
      if (!isSafeId(revision.documentId) || !isSafeId(revision.pageId)) {
        errors.push(`${place} needs a document and a page.`)
        continue
      }
      const key = `${revision.documentId}|${revision.pageId}`
      if (pages.has(key)) errors.push(`${place} names a page another revision already is.`)
      pages.add(key)
      if (!optionalText(revision.revision)) errors.push(`${place} needs a revision or none.`)
      if (!optionalText(revision.date)) errors.push(`${place} needs a date or none.`)
      if (typeof revision.issueId !== 'string' || !issueIds.has(revision.issueId))
        errors.push(`${place} needs the issue it came with, an issue of the project.`)
      if (
        revision.sha256 !== undefined &&
        (typeof revision.sha256 !== 'string' || !SHA256_HEX.test(revision.sha256))
      )
        errors.push(`${place} needs a sheet file id (lowercase SHA-256 hex) or none.`)
      // A sheet file intake wrote is named by ids of its SHA-256 (`sheet-file-ref.ts`).
      const file = sheetFileOfDocument(revision.documentId)
      if (
        file !== null &&
        (revision.sha256 !== file || !sheetFileOfPage(revision.documentId, revision.pageId))
      )
        errors.push(`${place} names a sheet file by another file’s ids.`)
      if (revision.source !== undefined && !isSheetSource(revision.source))
        errors.push(`${place} needs its received volume and pages, or none.`)
      if (revision.alignment !== undefined) {
        const earlier = sheet.revisions
          .slice(0, at)
          .map((before) => (isPlainObject(before) ? before.pageId : undefined))
        const error = alignmentError(revision.alignment, earlier, place)
        if (error) errors.push(error)
      }
    }
  }
  narratedKnown(sheetIds)
  return errors
}

/**
 * The errors of an issue's `narrative`; the sheet ids its lines name are pushed to `narrated`,
 * checked against the register once it is read.
 */
function narrativeErrors(
  value: unknown,
  where: string,
  narrated: { where: string; sheetIds: string[] }[],
): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value) || unsupportedKeys(value, NARRATIVE_KEYS).length)
    return [`${where}’s narrative must be an object of known fields, or absent.`]
  const errors: string[] = []
  if (value.page !== undefined && !isPageRef(value.page))
    errors.push(`${where}’s narrative needs its page (a document and a page), or none.`)
  const lines = value.lines
  if (!Array.isArray(lines) || lines.length > PROJECT_REGISTER_LIMITS.narrativeLines) {
    errors.push(
      `${where}’s narrative needs a list of at most ${PROJECT_REGISTER_LIMITS.narrativeLines} lines.`,
    )
    return errors
  }
  if (!lines.length && value.page === undefined)
    errors.push(`${where}’s narrative needs a page or at least one line.`)
  for (const [index, line] of lines.entries()) {
    const place = `${where}’s narrative line ${index + 1}`
    if (
      !isPlainObject(line) ||
      unsupportedKeys(line, NARRATIVE_LINE_KEYS).length ||
      !isShortText(line.text) ||
      !Array.isArray(line.sheetIds) ||
      !line.sheetIds.length ||
      line.sheetIds.length > PROJECT_REGISTER_LIMITS.narrativeLineSheets ||
      !line.sheetIds.every(isSafeId) ||
      new Set(line.sheetIds).size !== line.sheetIds.length
    ) {
      errors.push(
        `${place} needs its text and 1 to ${PROJECT_REGISTER_LIMITS.narrativeLineSheets} distinct sheets.`,
      )
      continue
    }
    narrated.push({ where, sheetIds: line.sheetIds as string[] })
  }
  return errors
}

function compareErrors(value: unknown, where: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return [`${where}’s Compare results must be a list of at least one, or absent.`]
  const errors: string[] = []
  let regions = 0
  for (const [index, result] of value.entries()) {
    const place = `${where}, Compare result ${index + 1}`
    if (
      !isPlainObject(result) ||
      unsupportedKeys(result, COMPARE_KEYS).length ||
      !isSafeId(result.sheetId) ||
      !isPageRef(result.older) ||
      !isPageRef(result.newer) ||
      !Array.isArray(result.regions)
    ) {
      errors.push(`${place} needs a sheet, both pages and a list of regions.`)
      continue
    }
    if (result.reissued !== undefined && (result.reissued !== true || result.regions.length))
      errors.push(`${place} is reissued without change only with no regions.`)
    regions += result.regions.length
    if (
      !result.regions.every(
        (region) =>
          isPlainObject(region) &&
          !unsupportedKeys(region, REGION_KEYS).length &&
          (ISSUE_COMPARE_CHANGES as readonly unknown[]).includes(region.change) &&
          isBox(region.olderMm) &&
          isBox(region.newerMm),
      )
    )
      errors.push(`${place} has a region that is not a change with both boxes.`)
  }
  if (regions > PROJECT_REGISTER_LIMITS.regions)
    errors.push(`${where} keeps at most ${PROJECT_REGISTER_LIMITS.regions} Compare regions.`)
  return errors
}

function resolutionErrors(value: unknown, where: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return [`${where}’s resolutions must be a list of at least one, or absent.`]
  if (value.length > PROJECT_REGISTER_LIMITS.resolutions)
    return [`${where} keeps at most ${PROJECT_REGISTER_LIMITS.resolutions} resolutions.`]
  const rows = new Set<string>()
  for (const resolution of value) {
    if (
      !isPlainObject(resolution) ||
      unsupportedKeys(resolution, RESOLUTION_KEYS).length ||
      !isShortText(resolution.rowId) ||
      !(IMPACT_ACTIONS as readonly unknown[]).includes(resolution.action) ||
      !isShortText(resolution.by) ||
      !isShortText(resolution.at) ||
      (resolution.agent !== undefined && resolution.agent !== true)
    )
      return [`${where} has a resolution that is not a row, an action, who and when.`]
    if (rows.has(resolution.rowId as string))
      return [`${where} resolves the row “${resolution.rowId}” twice.`]
    rows.add(resolution.rowId as string)
  }
  return []
}

const numberKey = (number: string) => number.trim().toLowerCase()
const pageKey = (documentId: string, pageId: string) => `${documentId}\u0000${pageId}`

/** The sheet's current revision (its last). */
export const currentRevision = (sheet: ProjectSheet): ProjectSheetRevision =>
  sheet.revisions[sheet.revisions.length - 1]

// ── Issued sets ─────────────────────────────

const issueOrders = new WeakMap<readonly Pick<ProjectIssue, 'id'>[], ReadonlyMap<string, number>>()
const NO_ISSUES: readonly Pick<ProjectIssue, 'id'>[] = []

/**
 * The project's issues in history order: each issue id → its place (0 the first). The order is
 * the project's issue list (issue order, IO1 and IO16: the person places an issue, dates order
 * nothing), so two issues of one date keep the order they hold and a sheet's revisions (sorted by
 * the same rank, `issue-place.ts`) read oldest first in it. Memoized per `issues` array.
 */
export function issueOrder(project: {
  issues?: readonly Pick<ProjectIssue, 'id'>[]
}): ReadonlyMap<string, number> {
  const issues = project.issues ?? NO_ISSUES
  const kept = issueOrders.get(issues)
  if (kept) return kept
  const order = new Map<string, number>()
  issues.forEach((issue, index) => {
    if (!order.has(issue.id)) order.set(issue.id, index)
  })
  issueOrders.set(issues, order)
  return order
}

/**
 * The index of `sheet`'s revision in force **as issued** `issueId` (IS2: the set as it stood after
 * that issue): its latest revision whose issue is `issueId` or earlier in `order`; -1 when the
 * sheet was first issued later (not in that set). A revision naming no issue of the order counts
 * as the earliest (it cannot happen since project schema 28). An issue `order` lacks: -1.
 */
export function revisionIndexAsOf(
  sheet: { revisions: readonly Pick<ProjectSheetRevision, 'issueId'>[] },
  order: ReadonlyMap<string, number>,
  issueId: string,
): number {
  const limit = order.get(issueId)
  if (limit === undefined) return -1
  for (let index = sheet.revisions.length - 1; index >= 0; index--)
    if ((order.get(sheet.revisions[index]!.issueId) ?? -1) <= limit) return index
  return -1
}

/**
 * The issue `text` names among `issues`: by id, else by name (trimmed, any case); undefined when
 * none does (an agent's `asOfIssue`, IS1).
 */
export function issueNamed<T extends Pick<ProjectIssue, 'id' | 'name'>>(
  issues: readonly T[] | undefined,
  text: string,
): T | undefined {
  const list = issues ?? []
  const wanted = text.trim().toLowerCase()
  return (
    list.find((issue) => issue.id === text) ??
    list.find((issue) => issue.name.trim().toLowerCase() === wanted)
  )
}

/** A page of the register: the sheet it is a revision of, its place (0 oldest) and whether current. */
export interface RegisterPage {
  sheet: ProjectSheet
  index: number
  current: boolean
}

/**
 * The register's lookups in constant time, built once per `sheets` array (`registerIndex`). The
 * answers are those of a scan in register order: the first sheet of a number, the first revision
 * of a page. `current` is read from the sheet when asked, so a revision added later counts.
 */
export interface RegisterIndex {
  readonly sheets: readonly ProjectSheet[]
  /** The sheet of id `sheetId`, or undefined. */
  byId(sheetId: string): ProjectSheet | undefined
  /** The first sheet whose number is `number` (trimmed, case-insensitive), or undefined. */
  byNumber(number: string): ProjectSheet | undefined
  /** `byNumber`, else the first sheet that went by `number` before (`aliases`, RL9). */
  byNumberOrAlias(number: string): ProjectSheet | undefined
  /** The sheet a page is a revision of, or null. */
  ofPage(documentId: string, pageId: string): RegisterPage | null
  /** The current revision of sheet `sheetId`, or undefined when the register has no such sheet. */
  currentOf(sheetId: string): ProjectSheetRevision | undefined
  /** Appends `sheet` to the register array and to the maps. */
  addSheet(sheet: ProjectSheet): void
  /** Appends `revision` to `sheet` (a sheet of this register) and to the page map. */
  addRevision(sheet: ProjectSheet, revision: ProjectSheetRevision): void
  /**
   * Inserts `revision` into `sheet` at `index` (0 oldest; the end when past it; issue order) and
   * re-indexes that sheet's pages.
   */
  insertRevision(sheet: ProjectSheet, revision: ProjectSheetRevision, index: number): void
  /** Removes `sheet`'s revision at `index` and re-indexes that sheet's pages; the removed one. */
  removeRevision(sheet: ProjectSheet, index: number): ProjectSheetRevision | undefined
}

const EMPTY_SHEETS: ProjectSheet[] = []

/** A new index of `sheets`, not memoized (`registerIndex` keeps one per array). */
export function createRegisterIndex(sheets: ProjectSheet[]): RegisterIndex {
  const ids = new Map<string, ProjectSheet>()
  const numbers = new Map<string, ProjectSheet>()
  const aliases = new Map<string, ProjectSheet>()
  const pages = new Map<string, { sheet: ProjectSheet; index: number }>()
  const indexSheet = (sheet: ProjectSheet) => {
    if (!ids.has(sheet.id)) ids.set(sheet.id, sheet)
    const number = numberKey(sheet.number)
    if (!numbers.has(number)) numbers.set(number, sheet)
    for (const alias of sheet.aliases ?? []) {
      const key = numberKey(alias)
      if (!aliases.has(key)) aliases.set(key, sheet)
    }
    sheet.revisions.forEach((revision, index) => {
      const key = pageKey(revision.documentId, revision.pageId)
      if (!pages.has(key)) pages.set(key, { sheet, index })
    })
  }
  // A sheet's pages after its revisions moved: the entries it holds point at their new places (a
  // page another sheet holds first stays that sheet's, as in a scan).
  const reindexPages = (sheet: ProjectSheet) => {
    const seen = new Set<string>()
    sheet.revisions.forEach((revision, index) => {
      const key = pageKey(revision.documentId, revision.pageId)
      if (seen.has(key)) return
      seen.add(key)
      const held = pages.get(key)
      if (!held || held.sheet === sheet) pages.set(key, { sheet, index })
    })
  }
  for (const sheet of sheets) indexSheet(sheet)
  return {
    sheets,
    byId: (sheetId) => ids.get(sheetId),
    byNumber: (number) => numbers.get(numberKey(number)),
    byNumberOrAlias: (number) => numbers.get(numberKey(number)) ?? aliases.get(numberKey(number)),
    ofPage(documentId, pageId) {
      const found = pages.get(pageKey(documentId, pageId))
      return found
        ? {
            ...found,
            current: found.index === found.sheet.revisions.length - 1,
          }
        : null
    },
    currentOf(sheetId) {
      const sheet = ids.get(sheetId)
      return sheet && currentRevision(sheet)
    },
    addSheet(sheet) {
      sheets.push(sheet)
      indexSheet(sheet)
    },
    addRevision(sheet, revision) {
      sheet.revisions.push(revision)
      const key = pageKey(revision.documentId, revision.pageId)
      if (!pages.has(key)) pages.set(key, { sheet, index: sheet.revisions.length - 1 })
    },
    insertRevision(sheet, revision, index) {
      sheet.revisions.splice(Math.max(0, Math.min(index, sheet.revisions.length)), 0, revision)
      reindexPages(sheet)
    },
    removeRevision(sheet, index) {
      if (index < 0 || index >= sheet.revisions.length) return undefined
      const [removed] = sheet.revisions.splice(index, 1)
      const key = pageKey(removed!.documentId, removed!.pageId)
      if (pages.get(key)?.sheet === sheet) pages.delete(key)
      reindexPages(sheet)
      return removed
    },
  }
}

const indexes = new WeakMap<readonly ProjectSheet[], { index: RegisterIndex; length: number }>()

/**
 * The index of `sheets`, built on first use and kept while the array lives (a `WeakMap` on the
 * array). An array whose length changed since is indexed again, as a guard; edits in place are
 * otherwise not seen (see the file comment).
 */
export function registerIndex(sheets: readonly ProjectSheet[] | undefined): RegisterIndex {
  if (!sheets) return createRegisterIndex(EMPTY_SHEETS.slice())
  const kept = indexes.get(sheets)
  if (kept && kept.length === sheets.length) return kept.index
  const index = createRegisterIndex(sheets as ProjectSheet[])
  indexes.set(sheets, { index, length: sheets.length })
  return index
}

/** The sheet whose number is `number` (trimmed, case-insensitive), or undefined. */
export const sheetByNumber = (
  sheets: readonly ProjectSheet[] | undefined,
  number: string,
): ProjectSheet | undefined => (sheets ? registerIndex(sheets).byNumber(number) : undefined)

/** The sheet a page is a revision of, with the revision's place (0 oldest), or null. */
export const sheetOfPage = (
  sheets: readonly ProjectSheet[] | undefined,
  documentId: string,
  pageId: string,
): RegisterPage | null => (sheets ? registerIndex(sheets).ofPage(documentId, pageId) : null)

/** Whether a page is an earlier revision of a sheet of the register (not its current one). */
export const isSupersededInRegister = (
  sheets: readonly ProjectSheet[] | undefined,
  documentId: string,
  pageId: string,
): boolean => {
  const found = sheetOfPage(sheets, documentId, pageId)
  return !!found && !found.current
}

/**
 * The sheet files the register names (each revision's `sha256`, once each): what the release scan
 * keeps for a project (`asset-release.ts`).
 */
export const registerAssetIds = (sheets: readonly ProjectSheet[] | undefined): string[] => [
  ...new Set(
    (sheets ?? []).flatMap((sheet) =>
      sheet.revisions.flatMap((revision) => (revision.sha256 ? [revision.sha256] : [])),
    ),
  ),
]

/**
 * The first "Issue N" from `from` up that no issue of `issues` is named (trimmed, any case: a later
 * drop finds an issue by its name).
 */
export function freeIssueName(
  issues: readonly Pick<ProjectIssue, 'name'>[] | undefined,
  from: number,
): string {
  const held = new Set((issues ?? []).map((issue) => issue.name.trim().toLowerCase()))
  let n = Math.max(1, from)
  while (held.has(`issue ${n}`)) n++
  return `Issue ${n}`
}

/**
 * The name of an issue brought in without one (issue order, IO4): "Issue N", N the project's issue
 * count + 1, raised past names already held.
 */
export const defaultIssueName = (project: { issues?: readonly Pick<ProjectIssue, 'name'>[] }) =>
  freeIssueName(project.issues, (project.issues?.length ?? 0) + 1)

/** A revision's label: "Rev 3", else its place ("#2"). */
export const revisionLabel = (sheet: ProjectSheet, index: number): string => {
  const revision = sheet.revisions[index]?.revision
  return revision ? `Rev ${revision}` : `#${index + 1}`
}
