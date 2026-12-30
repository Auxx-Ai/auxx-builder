/**
 * Saved Visual Searches (PDF schema 42): `records.visualSearches` on the PDF document, present only
 * with at least one search. A search keeps its template normalized (segments, tag pattern,
 * picture), so it does not depend on the page it was boxed on staying in the set; its options and
 * scope; the conditions it counted as; the user's decisions on hits; and what it last counted per
 * page, so a re-run on a revision reports what changed (`revisions.ts`).
 *
 * Count markups written by Count as carry the search's id (`PdfMeasurementFields.searchId`). Ids are
 * not checked against the list: a set search's counts lie in other PDFs too, and a deleted search
 * leaves plain counts behind.
 */
import type { VisualCountAsMarks } from './marks'
import { SET_DISCIPLINES } from '../../persistence/set-disciplines'
import type { PdfBox } from '../../integrations/pdf'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { ViewKind } from '../drawing-index/passes'
import type { VisualSearchOptions, VisualSearchScope, VisualTemplate } from './model'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'

/** The template as saved: raster pixels as base64, with the picture shown in the list. */
export interface PdfVisualSearchTemplate extends Omit<VisualTemplate, 'raster'> {
  raster?: { width: number; height: number; pxPerMm: number; pixels: string }
  /** The template cut from the rendered page, a PNG data URL; absent: none was cut. */
  picture?: string
}

/**
 * How Count as named its conditions: one condition per mark (`conditionId` the one for hits with no
 * mark, `markConditions` the rest) or one condition with marks on its points.
 */
/** Count as's marks choice (`VisualCountAsMarks`, `./marks.ts`). */
export type PdfVisualSearchMarks = VisualCountAsMarks
export const PDF_VISUAL_SEARCH_MARKS = ['per-mark', 'with-marks'] as const

/**
 * A decision the user took on one symbol, by page and position (page mm): a hit rejected (in the
 * review, or its counted point deleted by hand) or a point added by hand where no hit was. A re-run
 * keeps them: a rejected hit stays out, an added point is never reported missing. A decision on a
 * page applies to the pages that supersede it (`currentPageIdOf`).
 */
export interface PdfVisualSearchDecision {
  kind: 'rejected' | 'added'
  documentId: string
  pageId: string
  x: number
  y: number
}
export const PDF_VISUAL_SEARCH_DECISION_KINDS = ['rejected', 'added'] as const

/**
 * What the search counted on one page when it last ran there (Count as, or Apply of its changes):
 * the points as `[x, y]` pairs in page mm, empty when nothing was counted. A page of the scope with
 * no entry has not been searched (added to the set, or a revision superseding one).
 */
export interface PdfVisualSearchPage {
  documentId: string
  pageId: string
  points: number[]
}

export interface PdfVisualSearch {
  id: string
  /** "Duplex receptacle". */
  name: string
  template: PdfVisualSearchTemplate
  options: VisualSearchOptions
  marks: PdfVisualSearchMarks
  /** The count condition (a measure-count type id) hits are counted as; null: none yet. */
  conditionId: string | null
  /** With `marks: 'per-mark'`: the condition of each mark ("D1" → Door D1). */
  markConditions?: { mark: string; conditionId: string }[]
  decisions: PdfVisualSearchDecision[]
  searched: PdfVisualSearchPage[]
  /** `VISUAL_MATCHER_VERSION` of the last run; an older one re-runs every page. */
  matcherVersion: number
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601: the last Count as or Apply. */
  searchedAt: string
}

// ── Template conversion ──────────────────────────────────────────────────────────────────────

function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

function bytesOf(base64: string): Uint8Array {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** The template as saved, with its picture (a PNG data URL) when one was cut. */
export function savedVisualTemplate(
  template: VisualTemplate,
  picture?: string | null,
): PdfVisualSearchTemplate {
  const { raster, widths, tag, ...rest } = template
  // The tag's height and angle are for the pictures of the run only, not saved.
  const savedTag = tag && { literal: tag.literal, pattern: tag.pattern, offset: { ...tag.offset } }
  return {
    ...structuredClone(rest),
    tag: savedTag,
    // A pen width the reader did not know (NaN, not JSON) is saved as -1: unknown to the matcher.
    ...(widths && { widths: widths.map((width) => (Number.isFinite(width) ? width : -1)) }),
    ...(raster && { raster: { ...raster, pixels: base64Of(raster.pixels) } }),
    ...(picture ? { picture } : {}),
  }
}

/** The saved template as the matcher takes it (pixels decoded, no picture). */
export function visualTemplateOf(saved: PdfVisualSearchTemplate): VisualTemplate {
  const { raster, picture: _picture, ...rest } = saved
  return {
    ...structuredClone(rest),
    ...(raster && { raster: { ...raster, pixels: bytesOf(raster.pixels) } }),
  }
}

// ── Validation ───────────────────────────────────────────────────────────────────────────────

const VIEW_KINDS = [
  'plan',
  'rcp',
  'elevation',
  'section',
  'detail',
  'schedule',
  'legend',
  'other',
] as const satisfies readonly ViewKind[]
// Every view kind is listed (a new kind fails here).
const _everyViewKind: Exclude<ViewKind, (typeof VIEW_KINDS)[number]> extends never ? true : never =
  true
void _everyViewKind

const SEARCH_KEYS = keysOf<PdfVisualSearch>()([
  'id',
  'name',
  'template',
  'options',
  'marks',
  'conditionId',
  'markConditions',
  'decisions',
  'searched',
  'matcherVersion',
  'createdAt',
  'searchedAt',
])
const TEMPLATE_KEYS = keysOf<PdfVisualSearchTemplate>()([
  'kind',
  'source',
  'originMm',
  'segments',
  'widths',
  'arcRadii',
  'filled',
  'radiusMm',
  'hash',
  'mirrorHash',
  'tag',
  'text',
  'raster',
  'picture',
])
const OPTION_KEYS = keysOf<VisualSearchOptions>()([
  'anySize',
  'sameRotation',
  'scope',
  'countedViewKinds',
  'tagLiteral',
  'fineAngles',
  'disciplines',
  'levels',
])
const DECISION_KEYS = keysOf<PdfVisualSearchDecision>()(['kind', 'documentId', 'pageId', 'x', 'y'])
const PAGE_KEYS = keysOf<PdfVisualSearchPage>()(['documentId', 'pageId', 'points'])

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/
const isIso = (value: unknown) => typeof value === 'string' && ISO_DATE_TIME.test(value)
const isIndex = (value: unknown) => Number.isInteger(value) && (value as number) >= 0
const isNumbers = (value: unknown, multiple: number) =>
  Array.isArray(value) && value.length % multiple === 0 && value.every(isFiniteNumber)
const isBox = (value: unknown): value is PdfBox =>
  isPlainObject(value) &&
  isFiniteNumber(value.minX) &&
  isFiniteNumber(value.minY) &&
  isFiniteNumber(value.maxX) &&
  isFiniteNumber(value.maxY) &&
  value.maxX > value.minX &&
  value.maxY > value.minY
const isPattern = (value: unknown) => {
  if (typeof value !== 'string') return false
  try {
    new RegExp(value)
    return true
  } catch {
    return false
  }
}

function templateErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} needs its template.`]
  const errors = unsupportedKeys(value, TEMPLATE_KEYS).map(
    (key) => `${where}’s template has an unsupported field "${key}".`,
  )
  const bad = (what: string) => errors.push(`${where}’s template needs ${what}.`)
  if (!isOneOf(['vector', 'text', 'raster'] as const, value.kind))
    bad('a kind of vector, text or raster')
  const source = value.source
  if (
    !isPlainObject(source) ||
    unsupportedKeys(source, ['documentId', 'pageIndex', 'boxMm']).length ||
    !(source.documentId === null || isSafeId(source.documentId)) ||
    !isIndex(source.pageIndex) ||
    !isBox(source.boxMm)
  )
    bad('where it was boxed (document, page and box)')
  if (
    !isNumbers(value.segments, 4) ||
    (value.segments as number[]).length > PDF_VISUAL_SEARCH.saved.maxTemplateSegments * 4
  )
    bad(`its segments as [ax, ay, bx, by], at most ${PDF_VISUAL_SEARCH.saved.maxTemplateSegments}`)
  if (
    value.originMm !== undefined &&
    (!isPlainObject(value.originMm) ||
      unsupportedKeys(value.originMm, ['x', 'y']).length ||
      !isFiniteNumber(value.originMm.x) ||
      !isFiniteNumber(value.originMm.y))
  )
    bad('its origin as page mm, or none')
  if (
    value.widths !== undefined &&
    (!isNumbers(value.widths, 1) ||
      !Array.isArray(value.segments) ||
      (value.widths as number[]).length * 4 !== value.segments.length)
  )
    bad('a pen width per segment, or none')
  if (!isNumbers(value.arcRadii, 1) || !(value.arcRadii as number[]).every((r) => r > 0))
    bad('positive arc radii')
  if (typeof value.filled !== 'boolean') bad('its fill flag')
  if (!isFiniteNumber(value.radiusMm) || value.radiusMm < 0) bad('its radius')
  for (const key of ['hash', 'mirrorHash'] as const)
    if (value[key] !== null && typeof value[key] !== 'string') bad(`its ${key} or null`)
  const tag = value.tag
  if (
    tag !== null &&
    (!isPlainObject(tag) ||
      unsupportedKeys(tag, ['literal', 'pattern', 'offset']).length ||
      typeof tag.literal !== 'string' ||
      !isPattern(tag.pattern) ||
      !isPlainObject(tag.offset) ||
      !isFiniteNumber(tag.offset.x) ||
      !isFiniteNumber(tag.offset.y))
  )
    bad('its tag as text, a valid pattern and an offset, or null')
  const text = value.text
  if (
    text !== undefined &&
    (!isPlainObject(text) ||
      unsupportedKeys(text, ['font', 'chars']).length ||
      typeof text.font !== 'string' ||
      !isNonBlankText(text.chars))
  )
    bad('its text symbol as a font and characters, or none')
  const raster = value.raster
  if (
    raster !== undefined &&
    (!isPlainObject(raster) ||
      unsupportedKeys(raster, ['width', 'height', 'pxPerMm', 'pixels', 'origin']).length ||
      (raster.origin !== undefined &&
        (!isPlainObject(raster.origin) ||
          !isFiniteNumber(raster.origin.x) ||
          !isFiniteNumber(raster.origin.y))) ||
      !Number.isInteger(raster.width) ||
      (raster.width as number) <= 0 ||
      !Number.isInteger(raster.height) ||
      (raster.height as number) <= 0 ||
      !isFiniteNumber(raster.pxPerMm) ||
      raster.pxPerMm <= 0 ||
      typeof raster.pixels !== 'string' ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(raster.pixels) ||
      Math.floor((raster.pixels.length * 3) / 4) - (raster.pixels.match(/=/g)?.length ?? 0) !==
        (raster.width as number) * (raster.height as number))
  )
    bad('its raster as width × height base64 pixels, or none')
  const picture = value.picture
  if (
    picture !== undefined &&
    (typeof picture !== 'string' ||
      !picture.startsWith('data:image/') ||
      picture.length > PDF_VISUAL_SEARCH.saved.pictureMaxLength)
  )
    bad('its picture as an image data URL, or none')
  return errors
}

function scopeErrors(scope: unknown): boolean {
  if (!isPlainObject(scope)) return false
  if (scope.kind === 'set' || scope.kind === 'document' || scope.kind === 'page')
    return Object.keys(scope).length === 1
  if (scope.kind !== 'pages') return false
  const pages = (scope as Partial<Extract<VisualSearchScope, { kind: 'pages' }>>).documentPages
  return (
    Object.keys(scope).length === 2 &&
    Array.isArray(pages) &&
    pages.every(
      (entry) =>
        isPlainObject(entry) &&
        unsupportedKeys(entry, ['documentId', 'pageIndexes']).length === 0 &&
        isSafeId(entry.documentId) &&
        Array.isArray(entry.pageIndexes) &&
        entry.pageIndexes.every(isIndex),
    )
  )
}

function optionErrors(value: unknown, where: string): string[] {
  if (
    !isPlainObject(value) ||
    unsupportedKeys(value, OPTION_KEYS).length ||
    typeof value.anySize !== 'boolean' ||
    typeof value.sameRotation !== 'boolean' ||
    !scopeErrors(value.scope) ||
    !Array.isArray(value.countedViewKinds) ||
    !value.countedViewKinds.every((kind) => isOneOf(VIEW_KINDS, kind)) ||
    (value.tagLiteral !== undefined && typeof value.tagLiteral !== 'string') ||
    (value.fineAngles !== undefined && typeof value.fineAngles !== 'boolean') ||
    (value.disciplines !== undefined &&
      !(
        Array.isArray(value.disciplines) &&
        value.disciplines.every((discipline) => isOneOf(SET_DISCIPLINES, discipline))
      )) ||
    (value.levels !== undefined &&
      !(Array.isArray(value.levels) && value.levels.every((level) => typeof level === 'string')))
  )
    return [`${where} needs its options (Any size, Same rotation, a scope and view kinds).`]
  return []
}

function searchErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors = unsupportedKeys(value, SEARCH_KEYS).map(
    (key) => `${where} has an unsupported field "${key}".`,
  )
  if (!isNonBlankText(value.name) || value.name.length > PDF_VISUAL_SEARCH.saved.nameMaxLength)
    errors.push(
      `${where} needs a name of at most ${PDF_VISUAL_SEARCH.saved.nameMaxLength} characters.`,
    )
  errors.push(...templateErrors(value.template, where), ...optionErrors(value.options, where))
  if (!isOneOf(PDF_VISUAL_SEARCH_MARKS, value.marks))
    errors.push(`${where} needs its marks as per-mark or with-marks.`)
  if (value.conditionId !== null && !isSafeId(value.conditionId))
    errors.push(`${where} needs a condition id or null.`)
  const marks = value.markConditions
  if (
    marks !== undefined &&
    (!Array.isArray(marks) ||
      !marks.length ||
      !marks.every(
        (entry) =>
          isPlainObject(entry) &&
          unsupportedKeys(entry, ['mark', 'conditionId']).length === 0 &&
          isNonBlankText(entry.mark) &&
          isSafeId(entry.conditionId),
      ) ||
      new Set(marks.map((entry) => (entry as { mark: string }).mark)).size !== marks.length)
  )
    errors.push(`${where} needs one condition per mark, each mark once, or none.`)
  if (
    !Array.isArray(value.decisions) ||
    !value.decisions.every(
      (decision) =>
        isPlainObject(decision) &&
        unsupportedKeys(decision, DECISION_KEYS).length === 0 &&
        isOneOf(PDF_VISUAL_SEARCH_DECISION_KINDS, decision.kind) &&
        isSafeId(decision.documentId) &&
        isSafeId(decision.pageId) &&
        isFiniteNumber(decision.x) &&
        isFiniteNumber(decision.y),
    )
  )
    errors.push(`${where} needs its decisions as rejected or added points on pages.`)
  const pages = new Set<string>()
  if (
    !Array.isArray(value.searched) ||
    !value.searched.every((page) => {
      if (
        !isPlainObject(page) ||
        unsupportedKeys(page, PAGE_KEYS).length ||
        !isSafeId(page.documentId) ||
        !isSafeId(page.pageId) ||
        !isNumbers(page.points, 2)
      )
        return false
      const key = `${page.documentId}:${page.pageId}`
      if (pages.has(key)) return false
      pages.add(key)
      return true
    })
  )
    errors.push(`${where} needs the points it counted per page, each page once.`)
  if (!Number.isInteger(value.matcherVersion) || (value.matcherVersion as number) < 1)
    errors.push(`${where} needs the matcher version it ran with.`)
  if (!isIso(value.createdAt) || !isIso(value.searchedAt))
    errors.push(`${where} needs its creation and search times.`)
  return errors
}

/** The errors of a saved `records.visualSearches` (absent is valid; present needs a search). */
export function visualSearchListErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0)
    return ['The document’s Visual Searches need a list of at least one search, or none.']
  const errors: string[] = []
  const ids = new Set<string>()
  value.forEach((search: unknown, index) => {
    const where = `Visual Search ${index + 1}`
    if (isPlainObject(search)) {
      if (!isSafeId(search.id) || ids.has(search.id)) errors.push(`${where} needs a unique id.`)
      else ids.add(search.id)
    }
    errors.push(...searchErrors(search, where))
  })
  return errors
}

/** The errors of a markup's `searchId` (count measurements only). */
export function markupSearchIdErrors(markup: Record<string, unknown>, where: string): string[] {
  if (markup.searchId === undefined) return []
  if (markup.kind !== 'measure-count') return [`${where} is not a count and saves no search.`]
  return isSafeId(markup.searchId) ? [] : [`${where} needs a valid Visual Search id or none.`]
}
