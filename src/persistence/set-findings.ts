/**
 * Confirmed facts of a Set: the findings and sheet links a Set saves (set schema 2), their
 * validation, and the pure edits and attachment checks the tools and the Drawing index panel use.
 * Kept in `src/persistence` beside `set-document.ts` so both apps read them. Pure: no storage, no
 * errors thrown.
 *
 * A finding is what someone concluded, saved: a classification, a correction, an element, an
 * exclusion or a note. Each has provenance (`source`, `confidence`, `evidence` in PDF points, page
 * origin lower left as the tools give them). One the agent wrote reads "Agent" until the user
 * confirms it (`confirmed`, Q4). Findings point at derived entries of the drawing index by their
 * stable ids (`entryId`, `src/pdf/drawing-index/passes.ts`); whether those are still there is not
 * saved but computed against the index (`findingAttachments`): a finding whose entry is gone after
 * a re-run is **detached**, kept and shown for review, and re-attached by position where exactly
 * one entry of the same kind is near (`reattachedFinding`, which writes the entry's new box in); a
 * finding whose document left the set or whose page is gone is **orphaned**, and Locate file… moves
 * a member's findings to the document found (`retargetFindings`).
 *
 * Sheet links (`DI-4` fills them) tie a view on a PDF page to a design level; only their saved
 * shape is here.
 *
 * From `LG-1` (project schema 15) a view's aspect and coverage are classifications too, and a
 * classification may be kept against the drawing register's sheet and the view's number (`sheet`,
 * `FindingSheetKey`) as well as the entry it was recorded on, so a sheet's new revision inherits
 * its tags (`classificationApplies`).
 *
 * From `LG-3` ("The project grid and a fit per view", the same project schema 15) one more kind:
 * a view's saved **fit** to the project grid (`FitFinding`: a two-point pick, or a derived fit
 * confirmed), kept against the register sheet as classifications are. The grid the saved fits are
 * measured in is the project's `grid` (`project-levels.ts`), not a finding.
 */
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import type { PageRef } from './page-ref'
import { pageRefOf } from './page-ref-resolve'
import { PROJECT_LEVEL_LIMITS } from './project-levels'
import { type ProjectSheet, registerIndex } from './project-register'

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────

export const FINDING_KINDS = [
  'classification',
  'correction',
  'element',
  'exclusion',
  'note',
  'fit',
] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/** Who wrote a finding (or found its evidence): the drawing's vectors, OCR, the agent, the user, the model. */
export const FINDING_SOURCES = ['vector', 'ocr', 'agent', 'user', 'model'] as const
export type FindingSource = (typeof FINDING_SOURCES)[number]

/** Element kinds (Q9): a fixed list for the checks and the model link, plus `other` with a name. */
export const ELEMENT_KINDS = [
  'door',
  'window',
  'column',
  'beam',
  'footing',
  'wall-type',
  'room',
  'fixture',
  'equipment',
  'other',
] as const
export type ElementKind = (typeof ELEMENT_KINDS)[number]

/**
 * What a classification names: a table's kind or key column, a view's level, a sheet's discipline;
 * from `LG-1` a view's aspect (an id of the aspect list: `general`, `rebar-bottom`, …) and its
 * coverage (`VIEW_COVERAGES`).
 */
export const CLASSIFICATION_FIELDS = [
  'kind',
  'keyColumn',
  'level',
  'discipline',
  'aspect',
  'coverage',
] as const
export type ClassificationField = (typeof CLASSIFICATION_FIELDS)[number]

/** A view's coverage (LG5): the whole level, or a part of it (an area, a half, an enlarged plan). */
export const VIEW_COVERAGES = ['overall', 'partial'] as const
export type ViewCoverage = (typeof VIEW_COVERAGES)[number]

/** A box on a page in PDF points (page origin lower left, unrotated page). */
export interface FindingBox {
  x: number
  y: number
  width: number
  height: number
}
/** A point on a page in PDF points. */
export interface FindingPoint {
  x: number
  y: number
}

/** Where a finding was read: a page of a member PDF and boxes on it. */
export interface FindingEvidence {
  documentId: string
  pageId: string
  boxes?: FindingBox[]
}

/**
 * A derived entry of the drawing index (`view:3:…`, `table:3:…`, `tag:3:…`, `callout:3:…`,
 * `sheet:3`) on a page of a member PDF; `box` is where it was when the finding was recorded, which
 * re-attaches it after a re-run moved its id.
 */
export interface FindingEntryRef {
  documentId: string
  pageId: string
  entryId: string
  box?: FindingBox
}

/** Where a note or an exclusion applies; every field absent: the whole set. */
export interface FindingScope {
  documentId?: string
  pageId?: string
  /** A view's entry id on the page (`view:…`). */
  viewId?: string
  region?: FindingBox
}

/** One place an element is drawn: a page, a point, and the tag, shape and markup there. */
export interface ElementOccurrence {
  documentId: string
  pageId: string
  at: FindingPoint
  /** The tag entry (`tag:…`) on the page. */
  tagId?: string
  /** The shape entry on the page. */
  shapeId?: string
  /** The takeoff markup counting it. */
  markupId?: string
}

interface FindingBase {
  id: string
  source: FindingSource
  /** 0 to 1. */
  confidence: number
  evidence?: FindingEvidence[]
  /** The user checked it (Q4); absent: as recorded ("Agent" when the agent wrote it). */
  confirmed?: true
}
/**
 * The drawing register's sheet a classification is kept against (keyed by the register's sheet, not
 * the page): the sheet (`ProjectSheet.id`) and, for a view, its detail number as folded by
 * `foldViewNumber` ("3"); `view` absent: the sheet itself, or an unnumbered view, matched by the
 * box of the finding's entry. A new revision of the sheet in another PDF reads the classification
 * as its own (`classificationApplies`).
 */
export interface FindingSheetKey {
  sheetId: string
  view?: string
}

/**
 * The reference to a finding's entry page: with the `sheetId` of the register sheet it names, its
 * own `sheet` key first (classifications, fits; when the register still holds it), else the sheet
 * the page is a revision of (`pageRefOf`); without one, the page of the file. Derived at read time
 * (`resolvePageRef`, `followPage` follow it to the current revision): nothing saved changes.
 */
export function findingPageRef(
  entry: Pick<FindingEntryRef, 'documentId' | 'pageId'>,
  sheets: readonly ProjectSheet[] | undefined,
  sheet?: FindingSheetKey,
): PageRef {
  if (sheet && registerIndex(sheets).byId(sheet.sheetId))
    return { sheetId: sheet.sheetId, documentId: entry.documentId, pageId: entry.pageId }
  return pageRefOf(entry.documentId, entry.pageId, sheets)
}

export interface ClassificationFinding extends FindingBase {
  kind: 'classification'
  /** The table, view or sheet classified, on the page it was read on. */
  entry: FindingEntryRef
  field: ClassificationField
  value: string
  /**
   * A view's level list by hand (`level` only; project schema 53, PLV8): every level it is at, by
   * id (a proposal keeps its id when saved), whatever its title's range says; `value` is its lowest
   * when written. Read through the list, so a merged level reads as its survivor and a rejected one
   * drops out until restored. Absent: the view's title says.
   */
  levels?: string[]
  /** The register sheet (and view) it is kept against; absent: the entry alone. */
  sheet?: FindingSheetKey
}
export interface CorrectionFinding extends FindingBase {
  kind: 'correction'
  entry: FindingEntryRef
  /** What is corrected (`text`, `size`, `attachedTo`, a property name). */
  field: string
  /** The right value; null: the entry is not what it seems (left out of checks). */
  value: string | number | null
  /** A tag attached to another object: the entry it belongs to. */
  attachTo?: FindingEntryRef
}
export interface ElementFinding extends FindingBase {
  kind: 'element'
  elementKind: ElementKind
  /** The name of an `other` kind ("Bollard"); only with `other`. */
  otherKind?: string
  mark: string
  /** The schedule row it comes from: the table entry and the row's index from 0. */
  row?: { table: FindingEntryRef; index: number }
  properties?: Record<string, string | number>
  occurrences: ElementOccurrence[]
}
export interface ExclusionFinding extends FindingBase {
  kind: 'exclusion'
  reason: string
  scope: FindingScope
}
export interface NoteFinding extends FindingBase {
  kind: 'note'
  text: string
  scope: FindingScope
}

/**
 * How a view's saved fit was made: on the grid crossings it names (`grid`), on one crossing and the
 * view's scale with no turn (`crossing`), or on points picked by hand (`points`).
 */
export const FIT_METHODS = ['grid', 'crossing', 'points'] as const
export type FitMethod = (typeof FIT_METHODS)[number]

/** A pair a saved fit was made on: a page point (PDF points), the project grid point (real mm). */
export interface FitPair {
  point: FindingPoint
  grid: FindingPoint
  /** The crossing's grid names, when the point is one. */
  at?: [string, string]
}

/**
 * A view's saved fit to the project grid: the view (`entry`, a `view:…` entry) and the register
 * sheet it is kept against (`sheet`, as a classification's), the similarity from the page's PDF
 * points to the project grid's real mm (`transform`, the affine of `SetDesignSheetLink`), how it
 * was made and its residual. Read over the fit the index derives on that page; on another revision
 * of the sheet it stands until the revision's own fit does.
 */
export interface FitFinding extends FindingBase {
  kind: 'fit'
  entry: FindingEntryRef
  sheet?: FindingSheetKey
  method: FitMethod
  transform: [number, number, number, number, number, number]
  /** Root mean square of the pairs' misses, real mm; absent: nothing to check (two points). */
  residualMm?: number
  pairs?: FitPair[]
}

export type SetFinding =
  | ClassificationFinding
  | CorrectionFinding
  | ElementFinding
  | ExclusionFinding
  | NoteFinding
  | FitFinding

/**
 * A sheet link: this view on this page shows this level of this design, through `transform` (sheet
 * points to design mm, the affine `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f).
 * `kind` is absent on a link to a design.
 */
export interface SetDesignSheetLink {
  id: string
  kind?: undefined
  pdf: { documentId: string; pageId: string; viewId?: string }
  design: { documentId: string; levelId: string }
  /** The PDF file's hash (`PdfSource.assetId`) the link was made on. */
  assetId: string
  transform: [number, number, number, number, number, number]
  /** The grid fit's residual in mm. */
  residualMm?: number
  confirmed?: true
}

/**
 * A sheet-to-sheet link (set schema 6): a view on a PDF page (`pdf`, the finer sheet: a half of a
 * floor at 1/8") drawn again on another (`to`, the overall plan at 1/16"), through `transform` from
 * `pdf`'s sheet points to `to`'s sheet points (PDF points of the unrotated pages, the affine of
 * `SetDesignSheetLink`), fitted on the grid crossings both sheets name.
 */
export interface SetSheetToSheetLink {
  id: string
  kind: 'sheet'
  pdf: { documentId: string; pageId: string; viewId?: string }
  to: { documentId: string; pageId: string; viewId?: string }
  /** The files' hashes the link was made on (`pdf`'s and `to`'s). */
  assetId: string
  toAssetId: string
  transform: [number, number, number, number, number, number]
  /** The grid fit's residual in sheet points of `to`. */
  residualPt?: number
  /** The level both views name, as read. */
  level?: string
  confirmed?: true
}

/** A link of the set's `sheetLinks`: to a design level or to another sheet. */
export type SetSheetLink = SetDesignSheetLink | SetSheetToSheetLink

/** Whether `link` ties a sheet to a design level (no `kind`). */
export const isDesignSheetLink = (link: SetSheetLink): link is SetDesignSheetLink =>
  link.kind === undefined
/** Whether `link` ties a sheet to another sheet. */
export const isSheetToSheetLink = (link: SetSheetLink): link is SetSheetToSheetLink =>
  link.kind === 'sheet'
/** The links to design levels of `links`. */
export const designSheetLinks = (
  links: readonly SetSheetLink[] | undefined,
): SetDesignSheetLink[] => (links ?? []).filter(isDesignSheetLink)
/** The sheet-to-sheet links of `links`. */
export const sheetToSheetLinks = (
  links: readonly SetSheetLink[] | undefined,
): SetSheetToSheetLink[] => (links ?? []).filter(isSheetToSheetLink)

/** Limits (a set stays a document, not a database). */
export const SET_FINDING_LIMITS = {
  findings: 20_000,
  occurrences: 2_000,
  boxes: 50,
  text: 4_000,
  properties: 100,
  sheetLinks: 2_000,
  /** A saved fit's pairs. */
  fitPairs: 50,
} as const

// ── Validation ───────────────────────────────────────────────────────────────────────────────

const BOX_KEYS = keysOf<FindingBox>()(['x', 'y', 'width', 'height'])
const POINT_KEYS = keysOf<FindingPoint>()(['x', 'y'])
const EVIDENCE_KEYS = keysOf<FindingEvidence>()(['documentId', 'pageId', 'boxes'])
const REF_KEYS = keysOf<FindingEntryRef>()(['documentId', 'pageId', 'entryId', 'box'])
const SCOPE_KEYS = keysOf<FindingScope>()(['documentId', 'pageId', 'viewId', 'region'])
const SHEET_KEY_KEYS = keysOf<FindingSheetKey>()(['sheetId', 'view'])
const OCCURRENCE_KEYS = keysOf<ElementOccurrence>()([
  'documentId',
  'pageId',
  'at',
  'tagId',
  'shapeId',
  'markupId',
])
const BASE_KEYS = ['id', 'kind', 'source', 'confidence', 'evidence', 'confirmed'] as const
const KIND_KEYS: Record<FindingKind, readonly string[]> = {
  classification: [...BASE_KEYS, 'entry', 'field', 'value', 'levels', 'sheet'],
  correction: [...BASE_KEYS, 'entry', 'field', 'value', 'attachTo'],
  element: [...BASE_KEYS, 'elementKind', 'otherKind', 'mark', 'row', 'properties', 'occurrences'],
  exclusion: [...BASE_KEYS, 'reason', 'scope'],
  note: [...BASE_KEYS, 'text', 'scope'],
  fit: [...BASE_KEYS, 'entry', 'sheet', 'method', 'transform', 'residualMm', 'pairs'],
}
const LINK_KEYS = keysOf<SetDesignSheetLink>()([
  'id',
  'kind',
  'pdf',
  'design',
  'assetId',
  'transform',
  'residualMm',
  'confirmed',
])
const SHEET_LINK_KEYS = keysOf<SetSheetToSheetLink>()([
  'id',
  'kind',
  'pdf',
  'to',
  'assetId',
  'toAssetId',
  'transform',
  'residualPt',
  'level',
  'confirmed',
])

const shortText = (value: unknown, max: number = SET_FINDING_LIMITS.text): value is string =>
  isNonBlankText(value) && value.length <= max

function boxErrors(value: unknown, where: string): string[] {
  if (
    !isPlainObject(value) ||
    unsupportedKeys(value, BOX_KEYS).length ||
    !BOX_KEYS.every((key) => isFiniteNumber(value[key])) ||
    (value.width as number) < 0 ||
    (value.height as number) < 0
  )
    return [`${where} needs a box { x, y, width, height } in points.`]
  return []
}
const isPoint = (value: unknown) =>
  isPlainObject(value) &&
  !unsupportedKeys(value, POINT_KEYS).length &&
  isFiniteNumber(value.x) &&
  isFiniteNumber(value.y)

function refErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} must name an entry.`]
  const errors: string[] = []
  if (unsupportedKeys(value, REF_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!isSafeId(value.documentId) || !isSafeId(value.pageId) || !shortText(value.entryId, 200))
    errors.push(`${where} needs a document id, a page id and an entry id.`)
  if (value.box !== undefined) errors.push(...boxErrors(value.box, where))
  return errors
}

function sheetKeyErrors(value: unknown, where: string): string[] {
  if (
    value !== undefined &&
    (!isPlainObject(value) ||
      unsupportedKeys(value, SHEET_KEY_KEYS).length ||
      !isSafeId(value.sheetId) ||
      (value.view !== undefined && !shortText(value.view, 50)))
  )
    return [`${where}'s sheet needs a register sheet id and a view number or none.`]
  return []
}

const isTransform = (value: unknown) =>
  Array.isArray(value) && value.length === 6 && value.every(isFiniteNumber)
const isGridNames = (value: unknown) =>
  Array.isArray(value) && value.length === 2 && value.every((name) => shortText(name, 20))

function fitErrors(value: Record<string, unknown>, where: string): string[] {
  const errors = refErrors(value.entry, `${where}'s entry`)
  errors.push(...sheetKeyErrors(value.sheet, where))
  if (!isOneOf(FIT_METHODS, value.method))
    errors.push(`${where} needs a method (${FIT_METHODS.join(', ')}).`)
  if (!isTransform(value.transform)) errors.push(`${where} needs a transform of six numbers.`)
  if (
    value.residualMm !== undefined &&
    !(isFiniteNumber(value.residualMm) && value.residualMm >= 0)
  )
    errors.push(`${where}'s residual must be a length of at least 0.`)
  if (value.pairs !== undefined) {
    if (
      !Array.isArray(value.pairs) ||
      value.pairs.length === 0 ||
      value.pairs.length > SET_FINDING_LIMITS.fitPairs ||
      !value.pairs.every(
        (pair) =>
          isPlainObject(pair) &&
          !unsupportedKeys(pair, ['point', 'grid', 'at']).length &&
          isPoint(pair.point) &&
          isPoint(pair.grid) &&
          (pair.at === undefined || isGridNames(pair.at)),
      )
    )
      errors.push(
        `${where}'s pairs must be a list of at most ${SET_FINDING_LIMITS.fitPairs} { point, grid, at? }.`,
      )
  }
  return errors
}

function scopeErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} needs a scope.`]
  const errors: string[] = []
  if (unsupportedKeys(value, SCOPE_KEYS).length)
    errors.push(`${where}'s scope has unsupported fields.`)
  if (value.documentId !== undefined && !isSafeId(value.documentId))
    errors.push(`${where}'s scope needs a valid document id.`)
  if (value.pageId !== undefined && (!isSafeId(value.pageId) || value.documentId === undefined))
    errors.push(`${where}'s scope names a page only with its document.`)
  if (value.viewId !== undefined && (!shortText(value.viewId, 200) || value.pageId === undefined))
    errors.push(`${where}'s scope names a view only with its page.`)
  if (value.region !== undefined) {
    if (value.pageId === undefined)
      errors.push(`${where}'s scope names a region only with its page.`)
    errors.push(...boxErrors(value.region, `${where}'s region`))
  }
  return errors
}

/** The errors of one finding; empty when it is valid. */
export function findingErrors(value: unknown, where = 'A finding'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (!isOneOf(FINDING_KINDS, value.kind))
    return [`${where} needs a kind (${FINDING_KINDS.join(', ')}).`]
  const kind = value.kind as FindingKind
  const extra = unsupportedKeys(value, KIND_KEYS[kind])
  if (extra.length) errors.push(`${where} has unsupported fields: ${extra.join(', ')}.`)
  if (!isSafeId(value.id)) errors.push(`${where} needs a valid id.`)
  if (!isOneOf(FINDING_SOURCES, value.source))
    errors.push(`${where} needs a source (${FINDING_SOURCES.join(', ')}).`)
  if (!isFiniteNumber(value.confidence) || value.confidence < 0 || value.confidence > 1)
    errors.push(`${where} needs a confidence from 0 to 1.`)
  if (value.confirmed !== undefined && value.confirmed !== true)
    errors.push(`${where}'s confirmed must be true or absent.`)
  if (value.evidence !== undefined) {
    if (!Array.isArray(value.evidence) || value.evidence.length === 0)
      errors.push(`${where}'s evidence must be a list of at least one page, or absent.`)
    else
      for (const item of value.evidence) {
        if (
          !isPlainObject(item) ||
          unsupportedKeys(item, EVIDENCE_KEYS).length ||
          !isSafeId(item.documentId) ||
          !isSafeId(item.pageId)
        ) {
          errors.push(`${where}'s evidence needs a document id and a page id.`)
          continue
        }
        if (item.boxes !== undefined) {
          if (!Array.isArray(item.boxes) || item.boxes.length > SET_FINDING_LIMITS.boxes)
            errors.push(
              `${where}'s evidence boxes must be a list of at most ${SET_FINDING_LIMITS.boxes}.`,
            )
          else for (const box of item.boxes) errors.push(...boxErrors(box, `${where}'s evidence`))
        }
      }
  }
  switch (kind) {
    case 'classification':
      errors.push(...refErrors(value.entry, `${where}'s entry`))
      if (!isOneOf(CLASSIFICATION_FIELDS, value.field))
        errors.push(`${where} needs a field (${CLASSIFICATION_FIELDS.join(', ')}).`)
      if (!shortText(value.value, 200)) errors.push(`${where} needs a value.`)
      else if (value.field === 'coverage' && !isOneOf(VIEW_COVERAGES, value.value))
        errors.push(`${where} needs a coverage (${VIEW_COVERAGES.join(', ')}).`)
      if (
        value.levels !== undefined &&
        (value.field !== 'level' ||
          !Array.isArray(value.levels) ||
          !value.levels.length ||
          value.levels.length > PROJECT_LEVEL_LIMITS.levels ||
          !value.levels.every((each) => shortText(each, 200)) ||
          new Set(value.levels).size !== value.levels.length)
      )
        errors.push(`${where}’s levels must be a view’s levels, each once, or absent.`)
      errors.push(...sheetKeyErrors(value.sheet, where))
      break
    case 'correction':
      errors.push(...refErrors(value.entry, `${where}'s entry`))
      if (!shortText(value.field, 200)) errors.push(`${where} needs a field.`)
      if (
        value.value !== null &&
        !(typeof value.value === 'string' && value.value.length <= SET_FINDING_LIMITS.text) &&
        !isFiniteNumber(value.value)
      )
        errors.push(`${where} needs a value (text, a number or null).`)
      if (value.attachTo !== undefined)
        errors.push(...refErrors(value.attachTo, `${where}'s attachTo`))
      break
    case 'element': {
      if (!isOneOf(ELEMENT_KINDS, value.elementKind))
        errors.push(`${where} needs an element kind (${ELEMENT_KINDS.join(', ')}).`)
      if (
        value.elementKind === 'other'
          ? !shortText(value.otherKind, 200)
          : value.otherKind !== undefined
      )
        errors.push(`${where} names otherKind exactly when its kind is other.`)
      if (typeof value.mark !== 'string' || value.mark.length > 200)
        errors.push(`${where} needs a mark.`)
      if (value.row !== undefined) {
        const row = value.row
        if (
          !isPlainObject(row) ||
          unsupportedKeys(row, ['table', 'index']).length ||
          !Number.isInteger(row.index) ||
          (row.index as number) < 0
        )
          errors.push(`${where}'s row needs a table and an index from 0.`)
        else errors.push(...refErrors(row.table, `${where}'s row table`))
      }
      if (value.properties !== undefined) {
        const properties = value.properties
        if (
          !isPlainObject(properties) ||
          Object.keys(properties).length > SET_FINDING_LIMITS.properties ||
          Object.entries(properties).some(
            ([key, item]) =>
              !isSafeId(key) ||
              !(
                (typeof item === 'string' && item.length <= SET_FINDING_LIMITS.text) ||
                isFiniteNumber(item)
              ),
          )
        )
          errors.push(`${where}'s properties must map names to text or numbers.`)
      }
      if (
        !Array.isArray(value.occurrences) ||
        value.occurrences.length > SET_FINDING_LIMITS.occurrences
      )
        errors.push(
          `${where} needs a list of occurrences (at most ${SET_FINDING_LIMITS.occurrences}).`,
        )
      else
        for (const occurrence of value.occurrences)
          if (
            !isPlainObject(occurrence) ||
            unsupportedKeys(occurrence, OCCURRENCE_KEYS).length ||
            !isSafeId(occurrence.documentId) ||
            !isSafeId(occurrence.pageId) ||
            !isPoint(occurrence.at) ||
            (occurrence.tagId !== undefined && !shortText(occurrence.tagId, 200)) ||
            (occurrence.shapeId !== undefined && !shortText(occurrence.shapeId, 200)) ||
            (occurrence.markupId !== undefined && !isSafeId(occurrence.markupId))
          ) {
            errors.push(`${where} has an occurrence without a document, page and point.`)
            break
          }
      break
    }
    case 'exclusion':
      if (!shortText(value.reason)) errors.push(`${where} needs a reason.`)
      errors.push(...scopeErrors(value.scope, where))
      break
    case 'note':
      if (!shortText(value.text)) errors.push(`${where} needs text.`)
      errors.push(...scopeErrors(value.scope, where))
      break
    case 'fit':
      errors.push(...fitErrors(value, where))
      break
  }
  return errors
}

/** The errors of a set's `findings`; absent is valid, empty is not (absent when none). */
export function findingsErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0)
    return ['A project’s findings must be a list of at least one finding, or absent.']
  if (value.length > SET_FINDING_LIMITS.findings)
    return [`A project holds at most ${SET_FINDING_LIMITS.findings} findings.`]
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, finding] of value.entries()) {
    const where = `Project finding ${index + 1}`
    errors.push(...findingErrors(finding, where))
    const id = isPlainObject(finding) ? finding.id : undefined
    if (typeof id === 'string') {
      if (ids.has(id)) errors.push(`${where} repeats the id “${id}”.`)
      ids.add(id)
    }
    if (errors.length > 20) break
  }
  return errors
}

/** The errors of a set's `sheetLinks`; absent is valid, empty is not. */
export function sheetLinksErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0 || value.length > SET_FINDING_LIMITS.sheetLinks)
    return ['A project’s sheet links must be a list of at least one link, or absent.']
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, link] of value.entries()) {
    const where = `Project sheet link ${index + 1}`
    if (!isPlainObject(link)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    const toSheet = link.kind === 'sheet'
    if (link.kind !== undefined && !toSheet)
      errors.push(`${where} must be a link to a design level or to a sheet.`)
    if (unsupportedKeys(link, toSheet ? SHEET_LINK_KEYS : LINK_KEYS).length)
      errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(link.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(link.id)) errors.push(`${where} repeats the id “${link.id}”.`)
    else ids.add(link.id)
    const isPage = (place: unknown) =>
      isPlainObject(place) &&
      !unsupportedKeys(place, ['documentId', 'pageId', 'viewId']).length &&
      isSafeId(place.documentId) &&
      isSafeId(place.pageId) &&
      (place.viewId === undefined || shortText(place.viewId, 200))
    if (!isPage(link.pdf)) errors.push(`${where} needs a PDF document and page.`)
    if (toSheet) {
      if (!isPage(link.to)) errors.push(`${where} needs the PDF document and page it is drawn on.`)
      else if (
        isPage(link.pdf) &&
        (link.pdf as { pageId: string }).pageId === (link.to as { pageId: string }).pageId &&
        (link.pdf as { documentId: string }).documentId ===
          (link.to as { documentId: string }).documentId
      )
        errors.push(`${where} cannot link a page to itself.`)
      if (!isNonBlankText(link.toAssetId)) errors.push(`${where} needs the other PDF file’s hash.`)
      if (
        link.residualPt !== undefined &&
        !(isFiniteNumber(link.residualPt) && link.residualPt >= 0)
      )
        errors.push(`${where}'s residual must be a length of at least 0.`)
      if (link.level !== undefined && !shortText(link.level, 200))
        errors.push(`${where}'s level must be short text.`)
    } else {
      const design = link.design
      if (
        !isPlainObject(design) ||
        unsupportedKeys(design, ['documentId', 'levelId']).length ||
        !isSafeId(design.documentId) ||
        !isSafeId(design.levelId)
      )
        errors.push(`${where} needs a design and a level.`)
      if (
        link.residualMm !== undefined &&
        !(isFiniteNumber(link.residualMm) && link.residualMm >= 0)
      )
        errors.push(`${where}'s residual must be a length of at least 0.`)
    }
    if (!isNonBlankText(link.assetId)) errors.push(`${where} needs the PDF file’s hash.`)
    if (
      !Array.isArray(link.transform) ||
      link.transform.length !== 6 ||
      !link.transform.every(isFiniteNumber)
    )
      errors.push(`${where} needs a transform of six numbers.`)
    if (link.confirmed !== undefined && link.confirmed !== true)
      errors.push(`${where}'s confirmed must be true or absent.`)
  }
  return errors
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────

/** "Agent" until the user confirms (Q4): written by the agent and not checked. */
export const isAgentFinding = (finding: SetFinding): boolean =>
  finding.source === 'agent' && !finding.confirmed

/** The documents a finding names (evidence, entries, occurrences, scope). */
export function findingDocumentIds(finding: SetFinding): string[] {
  const ids = new Set<string>()
  for (const item of finding.evidence ?? []) ids.add(item.documentId)
  for (const ref of findingRefs(finding)) ids.add(ref.ref.documentId)
  if (finding.kind === 'element')
    for (const occurrence of finding.occurrences) ids.add(occurrence.documentId)
  if ((finding.kind === 'note' || finding.kind === 'exclusion') && finding.scope.documentId)
    ids.add(finding.scope.documentId)
  return [...ids]
}

/**
 * Where a finding points at a derived entry: the reference with the path it sits at (`entry`,
 * `attachTo`, `row.table`, `occurrences.2.tagId`, `scope.viewId`) and, for occurrences and scopes,
 * the box or point that re-attaches it.
 */
export interface FindingRefAt {
  path: string
  ref: FindingEntryRef
}
export function findingRefs(finding: SetFinding): FindingRefAt[] {
  const refs: FindingRefAt[] = []
  switch (finding.kind) {
    case 'classification':
    case 'fit':
      refs.push({ path: 'entry', ref: finding.entry })
      break
    case 'correction':
      refs.push({ path: 'entry', ref: finding.entry })
      if (finding.attachTo) refs.push({ path: 'attachTo', ref: finding.attachTo })
      break
    case 'element':
      if (finding.row) refs.push({ path: 'row.table', ref: finding.row.table })
      for (const [index, occurrence] of finding.occurrences.entries()) {
        const at = occurrence.at
        const box = { x: at.x, y: at.y, width: 0, height: 0 }
        const place = { documentId: occurrence.documentId, pageId: occurrence.pageId, box }
        if (occurrence.tagId)
          refs.push({
            path: `occurrences.${index}.tagId`,
            ref: { ...place, entryId: occurrence.tagId },
          })
        if (occurrence.shapeId)
          refs.push({
            path: `occurrences.${index}.shapeId`,
            ref: { ...place, entryId: occurrence.shapeId },
          })
      }
      break
    case 'exclusion':
    case 'note': {
      const { documentId, pageId, viewId, region } = finding.scope
      if (documentId && pageId && viewId)
        refs.push({
          path: 'scope.viewId',
          ref: { documentId, pageId, entryId: viewId, ...(region && { box: region }) },
        })
      break
    }
  }
  return refs
}

// ── Attachment to the index ──────────────────────────────────────────────────────────────────

/** An entry of the index on a page, as attachment reads it: its id and box in points. */
export interface IndexedEntryBox {
  id: string
  box: FindingBox | null
}

/**
 * The drawing index as attachment reads it: a page's current entries of the kind an entry id starts
 * with (`table`, `view`, `tag`, `callout`, `sheet`), or null when the page has no current entry of
 * that kind (not indexed yet, or stale, or the document cannot be read now): then nothing can be
 * said. `'page-gone'`: the document was read and has no page of that id.
 */
export interface FindingIndex {
  entries(
    documentId: string,
    pageId: string,
    kind: string,
  ): Promise<readonly IndexedEntryBox[] | null | 'page-gone'>
}

/** The kind of a derived entry: its id's prefix (`table:3:…` → `table`). */
export const entryKindOf = (entryId: string): string => entryId.split(':', 1)[0]

/** A view's detail number as a register key compares it ("3", "A3"): trimmed, upper case. */
export const foldViewNumber = (number: string): string =>
  number.trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * Within this distance (points, between box centres) an unnumbered view of a sheet's revision is
 * the view a classification of another revision was recorded on: about 25 mm, as a view moves a
 * little between issues.
 */
export const SHEET_VIEW_MATCH_PT = 72

/**
 * An entry a classification may apply to (`classificationApplies`): its document and entry id, and
 * where the page is a revision of a register sheet, that sheet's key (`FindingSheetKey`: the view's
 * folded number, absent for the sheet or an unnumbered view) with the entry's box in points.
 */
export interface ClassifiedEntry {
  documentId: string
  entryId: string
  sheet?: FindingSheetKey | null
  box?: FindingBox | null
}

const boxCentre = (box: FindingBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

/**
 * Whether `finding` classifies `entry`: recorded on that entry (document and entry id), or kept
 * against the same register sheet (`finding.sheet`) on an entry of the same kind (a view, a sheet)
 * and the same view: the same folded number, or both unnumbered with boxes within
 * `SHEET_VIEW_MATCH_PT` (a sheet's own entry needs no box). So a sheet's new revision in another
 * PDF reads the tags of the one before, and the entry key stays the fallback of findings recorded
 * before `LG-1` or on a page of no register sheet. A saved fit applies the same way.
 */
export function classificationApplies(
  finding: Pick<ClassificationFinding | FitFinding, 'entry' | 'sheet'>,
  entry: ClassifiedEntry,
): boolean {
  if (finding.entry.documentId === entry.documentId && finding.entry.entryId === entry.entryId)
    return true
  const key = entry.sheet
  if (!key || !finding.sheet || finding.sheet.sheetId !== key.sheetId) return false
  const kind = entryKindOf(entry.entryId)
  if (entryKindOf(finding.entry.entryId) !== kind) return false
  if (key.view !== undefined || finding.sheet.view !== undefined)
    return key.view === finding.sheet.view
  if (kind !== 'view') return true
  if (!entry.box || !finding.entry.box) return false
  const a = boxCentre(entry.box)
  const b = boxCentre(finding.entry.box)
  return Math.hypot(a.x - b.x, a.y - b.y) <= SHEET_VIEW_MATCH_PT
}

/** Within this distance (points, between box centres) an entry re-attaches a detached finding. */
export const REATTACH_DISTANCE_PT = 12

export type FindingAttachment =
  /** Every entry it names is in the index. */
  | { status: 'attached' }
  /**
   * Some entry is gone; `reattach` gives the new id per path where exactly one is near, `boxes`
   * that entry's box (where it has one), which a re-attach writes in (`withReattached`).
   */
  | {
      status: 'detached'
      missing: string[]
      reattach: Record<string, string>
      boxes: Record<string, FindingBox>
    }
  /**
   * Some place it names is gone: its document is no longer a member of the set (`member`), or its
   * page is no longer in the document (`page`); the paths of those references. Locate file… names
   * the new document (`retargetFindings`); else the finding is edited or deleted.
   */
  | { status: 'orphaned'; reason: 'member' | 'page'; missing: string[] }
  /** Some page it names is not indexed (or stale): nothing to say yet. */
  | { status: 'unknown' }
  /** It names no derived entry (a note on a document, an element drawn only by markups). */
  | { status: 'none' }

const centre = (box: FindingBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

/**
 * What attachment knows of the set: its members' document ids (absent: not checked), so a finding
 * on a removed member reads `orphaned`.
 */
export interface FindingAttachmentContext {
  members?: Iterable<string>
}

/** The finding's attachment to the index now (computed, never saved). */
export async function findingAttachment(
  finding: SetFinding,
  index: FindingIndex,
  context: FindingAttachmentContext = {},
): Promise<FindingAttachment> {
  return attachmentOf(finding, index, context.members ? new Set(context.members) : null)
}

async function attachmentOf(
  finding: SetFinding,
  index: FindingIndex,
  members: ReadonlySet<string> | null,
): Promise<FindingAttachment> {
  const refs = findingRefs(finding)
  if (!refs.length) return { status: 'none' }
  const missing: string[] = []
  const reattach: Record<string, string> = {}
  const boxes: Record<string, FindingBox> = {}
  const orphaned: { member: string[]; page: string[] } = { member: [], page: [] }
  let unknown = false
  for (const { path, ref } of refs) {
    if (members && !members.has(ref.documentId)) {
      orphaned.member.push(path)
      continue
    }
    const entries = await index.entries(ref.documentId, ref.pageId, entryKindOf(ref.entryId))
    if (entries === 'page-gone') {
      orphaned.page.push(path)
      continue
    }
    if (!entries) {
      unknown = true
      continue
    }
    if (entries.some((entry) => entry.id === ref.entryId)) continue
    missing.push(path)
    if (!ref.box) continue
    const at = centre(ref.box)
    const near = entries.filter((entry) => {
      if (!entry.box) return false
      const c = centre(entry.box)
      return Math.hypot(c.x - at.x, c.y - at.y) <= REATTACH_DISTANCE_PT
    })
    if (near.length !== 1) continue
    reattach[path] = near[0].id
    if (near[0].box) boxes[path] = { ...near[0].box }
  }
  if (orphaned.member.length)
    return { status: 'orphaned', reason: 'member', missing: orphaned.member }
  if (orphaned.page.length) return { status: 'orphaned', reason: 'page', missing: orphaned.page }
  if (missing.length) return { status: 'detached', missing, reattach, boxes }
  return unknown ? { status: 'unknown' } : { status: 'attached' }
}

/** Every finding's attachment, by id. */
export async function findingAttachments(
  findings: readonly SetFinding[],
  index: FindingIndex,
  context: FindingAttachmentContext = {},
): Promise<Map<string, FindingAttachment>> {
  const members = context.members ? new Set(context.members) : null
  const result = new Map<string, FindingAttachment>()
  for (const finding of findings)
    result.set(finding.id, await attachmentOf(finding, index, members))
  return result
}

/**
 * `finding` re-attached to the entries near its old places (a detached finding with somewhere to
 * go), or null; read inside the edit that saves it, so it is decided on the finding saved.
 */
export async function reattachedFinding(
  finding: SetFinding,
  index: FindingIndex,
  context: FindingAttachmentContext = {},
): Promise<SetFinding | null> {
  const attachment = await findingAttachment(finding, index, context)
  if (attachment.status !== 'detached' || !Object.keys(attachment.reattach).length) return null
  return withReattached(finding, attachment.reattach, attachment.boxes)
}

/**
 * `finding` with the entry ids of `reattach` (path → new id) written in, and the places of `boxes`
 * (path → the new entry's box): an entry reference's `box`, an occurrence's point (the box's
 * centre). A scope's region is the person's, and stays. A copy.
 */
export function withReattached(
  finding: SetFinding,
  reattach: Record<string, string>,
  boxes: Record<string, FindingBox> = {},
): SetFinding {
  const next = structuredClone(finding)
  for (const [path, entryId] of Object.entries(reattach)) {
    const box = boxes[path] ? { ...boxes[path] } : undefined
    const ref =
      path === 'entry' && 'entry' in next
        ? next.entry
        : path === 'attachTo' && next.kind === 'correction'
          ? next.attachTo
          : path === 'row.table' && next.kind === 'element'
            ? next.row?.table
            : undefined
    if (ref) {
      ref.entryId = entryId
      if (box) ref.box = box
    } else if (path === 'scope.viewId' && (next.kind === 'note' || next.kind === 'exclusion'))
      next.scope.viewId = entryId
    else if (next.kind === 'element') {
      const match = /^occurrences\.(\d+)\.(tagId|shapeId)$/.exec(path)
      const occurrence = match ? next.occurrences[Number(match[1])] : undefined
      if (occurrence && match) {
        occurrence[match[2] as 'tagId' | 'shapeId'] = entryId
        // The point is the tag's; a shape's only where the occurrence has no tag.
        if (box && (match[2] === 'tagId' || !occurrence.tagId)) occurrence.at = centre(box)
      }
    }
  }
  return next
}

// ── Edits (pure) ─────────────────────────────────────────────────────────────────────────────

/** A finding as recorded: everything but the id, which `addFindings` gives when absent. */
export type FindingInput = SetFinding extends infer F
  ? F extends SetFinding
    ? Omit<F, 'id'> & { id?: string }
    : never
  : never

/** `findings` with `added` appended (new ids where absent); the refusals of invalid ones. */
export function addFindings(
  findings: readonly SetFinding[],
  added: readonly FindingInput[],
  newId: () => string = () => crypto.randomUUID(),
): { findings: SetFinding[]; added: SetFinding[]; errors: string[] } {
  const ids = new Set(findings.map((finding) => finding.id))
  const next = [...findings]
  const created: SetFinding[] = []
  const errors: string[] = []
  for (const [index, input] of added.entries()) {
    const finding = { ...structuredClone(input), id: input.id ?? newId() } as SetFinding
    const where = `Finding ${index + 1}`
    const problems = findingErrors(finding, where)
    if (ids.has(finding.id)) problems.push(`${where} repeats the id “${finding.id}”.`)
    if (problems.length) {
      errors.push(...problems)
      continue
    }
    ids.add(finding.id)
    next.push(finding)
    created.push(finding)
  }
  if (next.length > SET_FINDING_LIMITS.findings)
    errors.push(`A project holds at most ${SET_FINDING_LIMITS.findings} findings.`)
  return { findings: next, added: created, errors }
}

/**
 * `findings` with each of `changes` merged into the finding of its id (a field set to null is
 * removed, except a correction's `value`; `id` and `kind` cannot change); the refusals.
 */
export function editFindings(
  findings: readonly SetFinding[],
  changes: readonly ({ id: string } & Record<string, unknown>)[],
): { findings: SetFinding[]; edited: SetFinding[]; errors: string[] } {
  const next = [...findings]
  const edited: SetFinding[] = []
  const errors: string[] = []
  for (const change of changes) {
    const at = next.findIndex((finding) => finding.id === change.id)
    if (at < 0) {
      errors.push(`No finding has the id “${change.id}”.`)
      continue
    }
    const before = next[at]
    if (change.kind !== undefined && change.kind !== before.kind) {
      errors.push(`Finding “${change.id}” cannot change its kind; delete it and record another.`)
      continue
    }
    const draft = structuredClone(before) as unknown as Record<string, unknown>
    for (const [key, value] of Object.entries(change)) {
      if (key === 'id' || key === 'kind') continue
      if (value === null && !(before.kind === 'correction' && key === 'value')) delete draft[key]
      else draft[key] = structuredClone(value)
    }
    const problems = findingErrors(draft, `Finding “${change.id}”`)
    if (problems.length) {
      errors.push(...problems)
      continue
    }
    next[at] = draft as unknown as SetFinding
    edited.push(next[at])
  }
  return { findings: next, edited, errors }
}

/** `findings` without those of `ids`; the ids not found. */
export function deleteFindings(
  findings: readonly SetFinding[],
  ids: Iterable<string>,
): { findings: SetFinding[]; missing: string[] } {
  const remove = new Set(ids)
  const present = new Set(findings.map((finding) => finding.id))
  return {
    findings: findings.filter((finding) => !remove.has(finding.id)),
    missing: [...remove].filter((id) => !present.has(id)),
  }
}

/** `findings` with those of `ids` confirmed by the user (Q4: a whole list at once). */
export function confirmFindings(
  findings: readonly SetFinding[],
  ids: Iterable<string>,
): SetFinding[] {
  const confirm = new Set(ids)
  return findings.map((finding) =>
    confirm.has(finding.id) && !finding.confirmed ? { ...finding, confirmed: true } : finding,
  )
}

/** The page of the file (from 0) an entry id names (`table:3:…` → 3), or null. */
export const entrySourceIndexOf = (entryId: string): number | null => {
  const part = entryId.split(':', 2)[1]
  return part !== undefined && /^\d+$/.test(part) ? Number(part) : null
}

/**
 * The places of `findings` and `sheetLinks` on document `from` moved to document `to` (Locate
 * file…): every document id, and the page ids `pages` maps (old page id → new); a page it does not
 * map keeps its id, so the finding reads orphaned until edited. The same arrays when nothing names
 * `from`.
 */
export function retargetFindings(
  findings: readonly SetFinding[],
  sheetLinks: readonly SetSheetLink[],
  from: string,
  to: string,
  pages: ReadonlyMap<string, string> = new Map(),
): { findings: readonly SetFinding[]; sheetLinks: readonly SetSheetLink[] } {
  const move = (place: { documentId?: string; pageId?: string }) => {
    if (place.documentId !== from) return
    place.documentId = to
    const pageId = place.pageId === undefined ? undefined : pages.get(place.pageId)
    if (pageId) place.pageId = pageId
  }
  const nextFindings = findings.map((finding) => {
    if (!findingDocumentIds(finding).includes(from)) return finding
    const next = structuredClone(finding)
    for (const item of next.evidence ?? []) move(item)
    if ('entry' in next) move(next.entry)
    if (next.kind === 'correction' && next.attachTo) move(next.attachTo)
    if (next.kind === 'element') {
      if (next.row) move(next.row.table)
      for (const occurrence of next.occurrences) move(occurrence)
    }
    if (next.kind === 'note' || next.kind === 'exclusion') move(next.scope)
    return next
  })
  const nextLinks = sheetLinks.map((link) => {
    if (link.pdf.documentId !== from && (link.kind !== 'sheet' || link.to.documentId !== from))
      return link
    const next = structuredClone(link)
    move(next.pdf)
    if (next.kind === 'sheet') move(next.to)
    return next
  })
  const changed = (a: readonly unknown[], b: readonly unknown[]) =>
    a.some((item, i) => item !== b[i])
  return {
    findings: changed(findings, nextFindings) ? nextFindings : findings,
    sheetLinks: changed(sheetLinks, nextLinks) ? nextLinks : sheetLinks,
  }
}
