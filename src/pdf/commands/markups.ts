/**
 * Markup commands (PDF-2 brief, P2-b): every edit of a document's markups is one atomic
 * `PdfHistory` command, previewed on a copy, validated whole and committed as one undo step, or
 * refused whole with its reason and no undo entry.
 *
 * Rules shared by every command here:
 * - a locked markup refuses every change but unlocking (decision 5, as the item lock);
 * - a markup belongs to one page but may reach past its edge (decision 6): no edit is refused or
 *   clamped for leaving the page;
 * - every changed markup gets a new `modifiedAt`; saved points are rounded to the 0.01 mm grid.
 *
 * Each command exists as a `HistoryMutation` (`…Mutation`), for previews and for composing several
 * edits into one step, and as a function that runs it on a history.
 */
import {
  applyPoint,
  isFiniteTransform,
  isMirror,
  isRigid,
  rotationOf,
  scaleOf,
  type Transform2D,
} from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { newPdfId, type PdfDocument, type PdfPage } from '../model/document'
import { isSupersededPage, SUPERSEDED_PAGE_MESSAGE } from '../model/page-versions'
import {
  hasRichTextContent,
  normalizeRichText,
  plainText,
  richTextFromPlain,
} from '../../model/rich-text'
import {
  defaultMarkupStyle,
  isPdfEndSizeMm,
  lineEndSizesOf,
  PDF_END_SIZE_LIMITS_MM,
  PDF_TEXT_MARKUP_KINDS,
  type PdfEndSize,
  type PdfFontFamily,
  type PdfLineEnd,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupFont,
  type PdfMarkupGeometry,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfRichText,
  type PdfTextFit,
  type PdfTextMarkupVariant,
  type PdfTextVerticalAlign,
  type Point2,
  roundMarkupPoints,
  savedLineEndSizes,
  takesFillPattern,
} from '../model/markup'
import { applyFillPatternPatch, type PdfFillPatternPatch } from '../model/fill-pattern-edit'
import type { PdfMarkupGroup } from '../model/group'
import { withoutImported } from '../model/imported'
import { keepSeamEdges, type SeamCopy, withoutSeamItem } from '../model/seam-item'
import { noteFontOf, popupMovedWith } from '../model/note'
import type {
  PdfLinkAction,
  PdfLinkAppearance,
  PdfLinkHotspot,
  PdfLinkHover,
  PdfLinkLook,
} from '../model/link'
import {
  boxSideFacing,
  boxSideNormal,
  leaderPoints,
  mappedLeaders,
  withFrameBox,
} from '../markups/geometry/leaders'
import { boxFittedToContent, boxFittedToText } from '../markups/geometry/text'
import { applyMarkupFont, contentAfterFontChange } from '../markups/apply-font'
import { mappedInkGeometry } from '../markups/geometry/ink'
import { countRotationsTransformed } from '../model/count-geometry'
import { markupWithNormalizedSegments } from '../model/linear-segments'
import { measurementExtentPoints } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { stampVaryingDefaults } from './varying-links'
import { swappedSegmentJustifications, swapMeasurementJustification } from '../measure/band-sides'
import { swappedBandJustification } from '../measure/chain'
import { mappedArrows } from '../measure/varying-arrow'
import { foldsAfterOutlineEdit } from '../measure/varying-folds'
import { normalizeLabelRotation, transformedLabelOffset } from '../markups/label-place'
import { renameCopiedZones } from '../takeoff/zones'
import {
  copiedGroups,
  reflectWholeGroups,
  turnedDegrees,
  turnWholeGroups,
  withSeamPieces,
} from './group-rules'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'

export { contentAfterFontChange } from '../markups/apply-font'

/** What a command stamps on the markups it writes; defaults are the clock and random ids. */
export interface MarkupCommandOptions {
  /** ISO 8601 time written as `modifiedAt` (and `createdAt` of new markups or comments). */
  now?: string
  /** Ids of new markups, comments, statuses and layers. */
  newId?: () => string
}

export const markupCommandTime = (options?: MarkupCommandOptions): string =>
  options?.now ?? new Date().toISOString()
export const markupCommandId = (options?: MarkupCommandOptions): string =>
  (options?.newId ?? newPdfId)()

/** Refuses the command: the history reports the message as the rejection. */
export function refuse(message: string): never {
  throw new Error(message)
}

/** The item of `list` with `id`; refuses with `message` when there is none. */
export function findOrRefuse<T extends { id: string }>(
  list: readonly T[],
  id: string,
  message: string,
): T {
  return list.find((item) => item.id === id) ?? refuse(message)
}

export const LOCKED_MARKUP_MESSAGE = 'A locked markup cannot be changed. Unlock it first.'
export { SUPERSEDED_PAGE_MESSAGE }

/** The markup with `id` in `candidate`; refuses an unknown id. */
export function markupById(candidate: PdfDocument, id: string): PdfMarkup {
  return findOrRefuse(candidate.records.markups, id, 'The markup no longer exists.')
}

/** The markups with `ids`, in the document's order; refuses an empty list or an unknown id. */
export function markupsById(candidate: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  if (!ids.length) refuse('No markup is selected.')
  const wanted = new Set(ids)
  const found = candidate.records.markups.filter((markup) => wanted.has(markup.id))
  if (found.length !== wanted.size) refuse('A selected markup no longer exists.')
  return found
}

export function refuseLocked(markups: readonly PdfMarkup[]): void {
  if (markups.some((markup) => markup.locked)) refuse(LOCKED_MARKUP_MESSAGE)
}

function pageById(candidate: PdfDocument, pageId: string): PdfPage {
  const page = candidate.pages.find((item) => item.id === pageId)
  if (!page && isSupersededPage(candidate, pageId)) refuse(SUPERSEDED_PAGE_MESSAGE)
  return page ?? refuse('The markup’s page is not in the document.')
}

// ── Extent ───────────────────────────────────────────────────────────────────────────────────

export interface MarkupExtent {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const boxCorners = (box: PdfMarkupBox): Point2[] => {
  const radians = (box.rotationDeg * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const hw = box.widthMm / 2
  const hh = box.heightMm / 2
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({ x: box.center.x + x * cos - y * sin, y: box.center.y + x * sin + y * cos }))
}

/** The two corners of an ellipse's exact bounding box. */
const ellipseExtentPoints = (box: PdfMarkupBox): Point2[] => {
  const radians = (box.rotationDeg * Math.PI) / 180
  const a = box.widthMm / 2
  const b = box.heightMm / 2
  const hx = Math.hypot(a * Math.cos(radians), b * Math.sin(radians))
  const hy = Math.hypot(a * Math.sin(radians), b * Math.cos(radians))
  return [
    { x: box.center.x - hx, y: box.center.y - hy },
    { x: box.center.x + hx, y: box.center.y + hy },
  ]
}

/**
 * The points that span a markup: every saved point, a box's turned corners (an ellipse's
 * exact extent), a note's anchor. Line widths, scallops and the note icon are not counted.
 */
export function markupExtentPoints(markup: PdfMarkup): Point2[] {
  switch (markup.kind) {
    case 'pen':
    case 'highlighter':
      return markup.geometry.strokes.flat()
    case 'text-markup':
      return markup.geometry.quads.flat()
    case 'line':
    case 'arrow':
      return [markup.geometry.start, markup.geometry.end]
    case 'polyline':
      return flattenVertices(markup.geometry.points, false)
    case 'polygon':
      return flattenVertices(markup.geometry.points, true)
    case 'cloud':
      return markup.geometry.points
    case 'ellipse':
      return ellipseExtentPoints(markup.geometry.box)
    case 'rectangle':
    case 'stamp':
    case 'image':
      return boxCorners(markup.geometry.box)
    case 'text-box':
    case 'callout':
      return [...boxCorners(markup.geometry.box), ...leaderPoints(markup.geometry)]
    case 'note':
      return [markup.geometry.anchor]
    case 'link':
      if (markup.geometry.shape === 'polygon') return markup.geometry.points
      return markup.geometry.shape === 'ellipse'
        ? ellipseExtentPoints(markup.geometry.box)
        : boxCorners(markup.geometry.box)
    case 'zone':
      return markup.geometry.loops.flatMap((loop) => flattenVertices(loop, true))
    default:
      return measurementExtentPoints(markup)
  }
}

export function markupExtent(markup: PdfMarkup): MarkupExtent {
  const points = markupExtentPoints(markup)
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  }
}

/** Rounds the markup's points, refuses it without its page, and writes it in place of `index`. */
/**
 * For a writer that changed `markup`'s own `fields` in place, around `writeMarkup`: a segment value
 * may now equal the Linear's own, or the segments fold.
 */
export function renormalizeLinearSegments(candidate: PdfDocument, markup: PdfMarkup): void {
  const next = markupWithNormalizedSegments(markup)
  if (next === markup) return
  candidate.records.markups[candidate.records.markups.indexOf(markup)] = next
}

function writeMarkup(
  candidate: PdfDocument,
  markup: PdfMarkup,
  index: number,
  modifiedAt: string,
): void {
  // A Linear saves its segments normalized, whichever edit wrote it.
  const rounded = markupWithNormalizedSegments(roundMarkupPoints(markup))
  pageById(candidate, rounded.pageId)
  rounded.modifiedAt = modifiedAt
  candidate.records.markups[index] = rounded
}

/** Writes `markup` over the record of its id, or as a new one, rounded as every markup is. */
export function putMarkup(candidate: PdfDocument, markup: PdfMarkup, modifiedAt: string): void {
  const index = candidate.records.markups.findIndex((item) => item.id === markup.id)
  writeMarkup(candidate, markup, index < 0 ? candidate.records.markups.length : index, modifiedAt)
}

function replaceMarkup(candidate: PdfDocument, markup: PdfMarkup, modifiedAt: string): void {
  const index = candidate.records.markups.findIndex((item) => item.id === markup.id)
  if (index < 0) refuse('The markup no longer exists.')
  writeMarkup(candidate, markup, index, modifiedAt)
}

// ── Add and delete ───────────────────────────────────────────────────────────────────────────

/**
 * Adds whole markups as given (ids, author, times and style chosen by the caller: tools, Copy and
 * paste). Refuses a repeated id, an unknown page, status or layer, or a markup off its page.
 * `createdAt` and `modifiedAt` are kept when set, otherwise stamped now.
 */
export function addMarkupsMutation(
  markups: readonly PdfMarkup[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!markups.length) refuse('There is no markup to add.')
    const now = markupCommandTime(options)
    const ids = new Set(candidate.records.markups.map((markup) => markup.id))
    for (const markup of markups) {
      if (ids.has(markup.id)) refuse(`The markup id "${markup.id}" is already in use.`)
      ids.add(markup.id)
      refuseUnknownStatusOrLayer(candidate, markup.statusId, markup.layerId)
      const copy = structuredClone(markup)
      copy.createdAt ||= now
      stampVaryingDefaults(candidate, copy)
      candidate.records.markups.push(copy)
      writeMarkup(candidate, copy, candidate.records.markups.length - 1, copy.modifiedAt || now)
    }
  }
}

export function addPdfMarkups(
  history: PdfHistory,
  markups: readonly PdfMarkup[],
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, addMarkupsMutation(markups, options))
}

/**
 * Deletes the markups with `ids` in one step, each with the other pieces of its linked item
 * (`withSeamPieces`; `alone`: a command that replaces this one markup); refuses when any is locked
 * or gone.
 */
export function deleteMarkupsMutation(
  ids: readonly string[],
  options?: { alone?: boolean },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const every = options?.alone ? ids : withSeamPieces(candidate.records.markups, ids)
    refuseLocked(markupsById(candidate, every))
    const removed = new Set(every)
    candidate.records.markups = candidate.records.markups.filter((m) => !removed.has(m.id))
  }
}

export function deletePdfMarkups(history: PdfHistory, ids: readonly string[]): PdfCommandResult {
  return runPdfCommand(history, deleteMarkupsMutation(ids))
}

// ── Field updates (Inspector; Mixed semantics) ───────────────────────────────────────────────

export type PdfMarkupStylePatch = Partial<Omit<PdfMarkupStyle, 'font' | 'fillPattern'>> & {
  /** Applied to the kinds that save a font (text boxes, callouts, notes; text markups' own). */
  font?: Partial<PdfMarkupFont>
  /**
   * The Pattern row's edit, applied to each markup's own pattern so a part edit keeps the others'
   * parts; null removes it. Written on the kinds that draw one (`takesFillPattern`); a removal on
   * any kind.
   */
  fillPattern?: PdfFillPatternPatch | null
}

/** Geometry fields the Inspector edits; each is applied to the kinds that have it, skipped else. */
export interface PdfMarkupGeometryPatch {
  /** Lines and arrows; `lineEnd` also the leader tips of a text box or callout with leaders (L5). */
  lineStart?: PdfLineEnd
  lineEnd?: PdfLineEnd
  /**
   * Each end's size, paper mm (ES4): null is Auto and removes the stored size. `startSizeMm` on
   * lines and arrows; `endSizeMm` also the leader end size of a text box or callout with leaders,
   * as `lineEnd`.
   */
  startSizeMm?: PdfEndSize
  endSizeMm?: PdfEndSize
  /** Rectangles and ellipses. */
  cloudy?: boolean
  /** Clouds, rectangles and ellipses. */
  arcLengthMm?: number
  /** Text markups (highlight, underline, strikeout). */
  variant?: PdfTextMarkupVariant
  /** Text boxes and callouts (R7): Grow or Fixed, vertical alignment, padding (mm, ≥ 0). */
  fit?: PdfTextFit
  verticalAlign?: PdfTextVerticalAlign
  paddingMm?: number
  /** Links: their look at rest and under the pointer. */
  linkAppearance?: PdfLinkAppearance
  linkHover?: PdfLinkHover
}

/**
 * The fields one Inspector edit writes over many markups: only the fields present are written
 * (an absent field keeps each markup's own value, so a Mixed field stays mixed).
 */
export interface PdfMarkupPatch {
  subject?: string
  statusId?: string
  layerId?: string
  locked?: boolean
  style?: PdfMarkupStylePatch
  geometry?: PdfMarkupGeometryPatch
}

const isUnlockOnly = (patch: PdfMarkupPatch): boolean =>
  patch.locked === false &&
  Object.keys(patch).every((key) => key === 'locked' || patch[key as keyof PdfMarkupPatch] == null)

function refuseUnknownStatusOrLayer(
  candidate: PdfDocument,
  statusId: string | undefined,
  layerId: string | undefined,
): void {
  if (statusId !== undefined && !candidate.markupStatuses.some((s) => s.id === statusId))
    refuse('The markup status is not in the document.')
  if (layerId !== undefined && !candidate.layers.some((l) => l.id === layerId))
    refuse('The markup layer is not in the document.')
}

/** Writes `value` into `target[key]` when it is present. */
function assign<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) {
  if (value === undefined) return
  target[key] = value
}

/** A patched end size (`undefined` keeps `current`), refused outside the range (ES8). */
function checkedEndSize(next: PdfEndSize | undefined, current: PdfEndSize): PdfEndSize {
  if (next === undefined) return current
  if (next !== null && !isPdfEndSizeMm(next))
    refuse(
      `An end size must be from ${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max} mm.`,
    )
  return next
}

function applyGeometryPatch(markup: PdfMarkup, patch: PdfMarkupGeometryPatch): void {
  switch (markup.kind) {
    case 'line':
    case 'arrow': {
      const [start, end] = markup.geometry.lineEnds
      markup.geometry.lineEnds = [patch.lineStart ?? start, patch.lineEnd ?? end]
      if (patch.startSizeMm !== undefined || patch.endSizeMm !== undefined) {
        const [startSize, endSize] = lineEndSizesOf(markup.geometry)
        const sizes = savedLineEndSizes([
          checkedEndSize(patch.startSizeMm, startSize),
          checkedEndSize(patch.endSizeMm, endSize),
        ])
        if (sizes) markup.geometry.endSizesMm = sizes
        else delete markup.geometry.endSizesMm
      }
      break
    }
    case 'rectangle':
    case 'ellipse':
      assign(markup.geometry, 'cloudy', patch.cloudy)
      assign(markup.geometry, 'arcLengthMm', patch.arcLengthMm)
      break
    case 'cloud':
      assign(markup.geometry, 'arcLengthMm', patch.arcLengthMm)
      break
    case 'text-markup':
      assign(markup.geometry, 'variant', patch.variant)
      break
    case 'text-box':
    case 'callout':
      if (markup.geometry.leaders.length) {
        assign(markup.geometry, 'leaderEnd', patch.lineEnd)
        if (patch.endSizeMm !== undefined) {
          const size = checkedEndSize(patch.endSizeMm, null)
          if (size === null) delete markup.geometry.leaderEndSizeMm
          else markup.geometry.leaderEndSizeMm = size
        }
      }
      assign(markup.geometry, 'fit', patch.fit)
      assign(markup.geometry, 'verticalAlign', patch.verticalAlign)
      if (patch.paddingMm !== undefined) {
        if (!Number.isFinite(patch.paddingMm) || patch.paddingMm < 0)
          refuse('The padding must be zero or more.')
        markup.geometry.paddingMm = patch.paddingMm
      }
      break
    case 'link':
      assign(markup.geometry, 'appearance', patch.linkAppearance)
      assign(markup.geometry, 'hover', patch.linkHover)
      break
  }
}

function applyStylePatch(markup: PdfMarkup, patch: PdfMarkupStylePatch): void {
  const { font, fillPattern, noteIcon, popupColor, ...rest } = patch
  for (const [key, value] of Object.entries(rest) as [keyof typeof rest, unknown][]) {
    // A zone's look is its own: the Opacity fields leave it; its tint has its own write
    // (`setZoneTintMutation`).
    if (markup.kind === 'zone' && (key === 'opacity' || key === 'fillOpacity')) continue
    if (value !== undefined) (markup.style as unknown as Record<string, unknown>)[key] = value
  }
  // A note's icon on notes, its popup color on notes and text markups.
  if (noteIcon !== undefined && markup.kind === 'note') markup.style.noteIcon = noteIcon
  if (popupColor !== undefined && (markup.kind === 'note' || markup.kind === 'text-markup'))
    markup.style.popupColor = popupColor
  if (fillPattern !== undefined && (fillPattern === null || takesFillPattern(markup.kind))) {
    const next = applyFillPatternPatch(markup.style.fillPattern, fillPattern)
    if (next) markup.style.fillPattern = next
    else delete markup.style.fillPattern
  }
  if (font && markup.style.font) {
    const next = { ...markup.style.font }
    for (const [key, value] of Object.entries(font) as [keyof PdfMarkupFont, unknown][])
      if (value !== undefined) (next as unknown as Record<string, unknown>)[key] = value
    // As a type's font, but each value set here also clears it on every run (TF3).
    applyMarkupFont(markup, next, font)
    if (markup.kind === 'note')
      markup.geometry.content = contentAfterFontChange(markup.geometry.content, next, font)
    // A text markup's note's text takes its font as a note's does.
    else if (markup.kind === 'text-markup' && markup.geometry.note)
      markup.geometry.note.content = contentAfterFontChange(
        markup.geometry.note.content,
        next,
        font,
      )
  }
}

/**
 * One Inspector edit over many markups (Mixed semantics: only present fields are written, geometry
 * fields only on the kinds that have them). Locked markups refuse it unless the edit only unlocks.
 * Markups the edit leaves as they were keep their `modifiedAt`.
 */
export function updateMarkupsMutation(
  ids: readonly string[],
  patch: PdfMarkupPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids)
    if (!isUnlockOnly(patch)) refuseLocked(markups)
    refuseUnknownStatusOrLayer(candidate, patch.statusId, patch.layerId)
    if (patch.subject !== undefined && !patch.subject.trim())
      refuse('A markup’s subject cannot be blank.')
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = JSON.stringify(markup)
      const next = structuredClone(markup)
      if (patch.subject !== undefined) next.subject = patch.subject.trim()
      assign(next, 'statusId', patch.statusId)
      assign(next, 'layerId', patch.layerId)
      assign(next, 'locked', patch.locked)
      if (patch.style) applyStylePatch(next, patch.style)
      if (patch.geometry) applyGeometryPatch(next, patch.geometry)
      if (JSON.stringify(next) !== before) replaceMarkup(candidate, next, now)
    }
  }
}

export function updatePdfMarkups(
  history: PdfHistory,
  ids: readonly string[],
  patch: PdfMarkupPatch,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, updateMarkupsMutation(ids, patch, options))
}

/** Lock or unlock (`LK`/`UL` counterparts and the Inspector's Locked field). */
export function setPdfMarkupsLocked(
  history: PdfHistory,
  ids: readonly string[],
  locked: boolean,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return updatePdfMarkups(history, ids, { locked }, options)
}

// ── Text ─────────────────────────────────────────────────────────────────────────────────────

const needsText = (kind: PdfMarkupKind): boolean =>
  (PDF_TEXT_MARKUP_KINDS as readonly string[]).includes(kind)

/** Sets the text of a text box, callout (as plain rich content), note or text markup. */
export function setMarkupTextMutation(
  id: string,
  text: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markup = markupById(candidate, id)
    refuseLocked([markup])
    const frame = markup.kind === 'text-box' || markup.kind === 'callout'
    if (!frame && markup.kind !== 'note' && markup.kind !== 'text-markup')
      refuse('This markup has no text.')
    if (needsText(markup.kind) && !text.trim()) refuse('The markup’s text cannot be empty.')
    const next = structuredClone(markup)
    if (next.kind === 'text-box' || next.kind === 'callout') {
      // Plain text replaces the content, one paragraph per line, unless it is unchanged (RT-e
      // writes rich content directly).
      if (plainText(next.geometry.content) !== text) {
        const font = next.style.font ?? (defaultMarkupStyle(next.kind).font as PdfMarkupFont)
        next.geometry.content = normalizeRichText(richTextFromPlain<PdfFontFamily>(text), font)
        next.geometry = withFrameBox(next.geometry, boxFittedToContent(next.geometry, font))
      }
    } else if (next.kind === 'note') {
      // As a box: plain text replaces the content unless it is unchanged (N4).
      if (plainText(next.geometry.content) !== text)
        next.geometry.content = normalizeRichText(
          richTextFromPlain<PdfFontFamily>(text),
          noteFontOf(next.style),
        )
    } else if (next.kind === 'text-markup') next.geometry.text = text
    if (JSON.stringify(next) !== JSON.stringify(markup))
      replaceMarkup(candidate, next, markupCommandTime(options))
  }
}

export function setPdfMarkupText(
  history: PdfHistory,
  id: string,
  text: string,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, setMarkupTextMutation(id, text, options))
}

/**
 * Replaces a text box's, callout's or note's rich text (the rich editor's commit), normalized
 * against its whole-markup font. Content with no visible character deletes the markup in the same
 * step (as Bluebeam): one undo brings it back with its text. Refuses a locked markup or another
 * kind.
 */
export function setMarkupContentMutation(
  id: string,
  content: PdfRichText,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    refuseLocked([markup])
    if (markup.kind !== 'text-box' && markup.kind !== 'callout' && markup.kind !== 'note')
      refuse('This markup has no formatted text.')
    if (!hasRichTextContent(content)) {
      deleteMarkupsMutation([id])(candidate, base)
      return
    }
    const next = structuredClone(markup)
    if (next.kind === 'note') {
      next.geometry.content = normalizeRichText(content, noteFontOf(next.style))
      if (JSON.stringify(next) !== JSON.stringify(markup))
        replaceMarkup(candidate, next, markupCommandTime(options))
      return
    }
    const font = next.style.font ?? (defaultMarkupStyle(next.kind).font as PdfMarkupFont)
    next.geometry.content = normalizeRichText(content, font)
    // A Grow box grows to its text (never below its own height); a Fixed box keeps its size.
    next.geometry = withFrameBox(next.geometry, boxFittedToContent(next.geometry, font))
    if (JSON.stringify(next) !== JSON.stringify(markup))
      replaceMarkup(candidate, next, markupCommandTime(options))
  }
}

export function setPdfMarkupContent(
  history: PdfHistory,
  id: string,
  content: PdfRichText,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, setMarkupContentMutation(id, content, options))
}

/**
 * Fits the boxes of text boxes and callouts to their text (Fit box to text, a double-click on a
 * box grip): each box takes the width of its longest line and the height its text then needs,
 * shrinking or growing, its top-left corner kept; Grow and Fixed boxes alike, their fitting
 * unchanged. Refuses a locked markup or
 * another kind; boxes that fit already change nothing.
 */
export function fitMarkupBoxesToTextMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = ids.map((id) => markupById(candidate, id))
    refuseLocked(markups)
    for (const markup of markups) {
      if (markup.kind !== 'text-box' && markup.kind !== 'callout')
        refuse('Select text boxes or callouts.')
      const font = markup.style.font ?? (defaultMarkupStyle(markup.kind).font as PdfMarkupFont)
      const box = boxFittedToText(markup.geometry, font)
      if (box === markup.geometry.box) continue
      const next = structuredClone(markup)
      next.geometry = withFrameBox(next.geometry, box)
      replaceMarkup(candidate, next, markupCommandTime(options))
    }
  }
}

// ── Geometry (grips) ─────────────────────────────────────────────────────────────────────────

export interface PdfMarkupGeometryEdit {
  id: string
  /**
   * The markup's whole new geometry, of its own kind. A link's may leave out its look
   * (`appearance`, `hover`; LK10): the link keeps its own (a hotspot moved by a grip, a Batch Link
   * re-run that does not restyle).
   */
  geometry: PdfMarkupGeometry | (PdfLinkHotspot & { action: PdfLinkAction } & Partial<PdfLinkLook>)
}

/** Replaces the geometry of one or more markups (grip edits: preview, then one commit). */
export function setMarkupGeometriesMutation(
  edits: readonly PdfMarkupGeometryEdit[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(
      candidate,
      edits.map((edit) => edit.id),
    )
    refuseLocked(markups)
    const now = markupCommandTime(options)
    for (const edit of edits)
      replaceMarkup(candidate, markupWithEditedGeometry(markupById(candidate, edit.id), edit), now)
  }
}

/**
 * `previous` as a geometry edit leaves it, whatever it was not told: a link's look, the edges on a
 * seam and the folds. A copy; Edit sketch's draft reads it too (risk 3).
 */
export function markupWithEditedGeometry(
  previous: PdfMarkup,
  edit: Pick<PdfMarkupGeometryEdit, 'geometry'>,
): PdfMarkup {
  const next = structuredClone(previous)
  const look =
    next.kind === 'link' ? { appearance: next.geometry.appearance, hover: next.geometry.hover } : {}
  next.geometry = { ...look, ...structuredClone(edit.geometry) } as never
  keepSeamEdges(next, previous)
  keepFolds(next, previous)
  // A hand edit of what Auto-setup made clears its mark (AS10).
  delete next.autoSetup
  return next
}

/**
 * An outline edit that kept an area's folds as they were (VF4): the folds follow their points, and one
 * whose point went or that no longer fits is dropped. Folds the caller set are its own.
 */
function keepFolds(next: PdfMarkup, previous: PdfMarkup): void {
  if (next.kind !== 'measure-area' || previous.kind !== 'measure-area' || !next.geometry.folds)
    return
  if (JSON.stringify(next.geometry.folds) !== JSON.stringify(previous.geometry.folds)) return
  const folds = foldsAfterOutlineEdit(
    previous.geometry.loops,
    next.geometry.loops,
    next.geometry.folds,
  )
  if (folds.length) next.geometry.folds = folds
  else delete next.geometry.folds
}

/**
 * Replaces whole markups by id, their kind included (Join, Explode and Convert turn a line into a
 * polyline, a rectangle into a polygon): each keeps its place in the list, its id, page and
 * creation time; a locked one, or one moved to another page, is refused.
 */
export function replaceMarkupsMutation(
  markups: readonly PdfMarkup[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const current = markupsById(
      candidate,
      markups.map((markup) => markup.id),
    )
    refuseLocked(current)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = markupById(candidate, markup.id)
      if (before.pageId !== markup.pageId) refuse('A markup cannot move to another page.')
      replaceMarkup(candidate, { ...structuredClone(markup), createdAt: before.createdAt }, now)
    }
  }
}

export function setPdfMarkupGeometries(
  history: PdfHistory,
  edits: readonly PdfMarkupGeometryEdit[],
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, setMarkupGeometriesMutation(edits, options))
}

// ── Transforms (drag, Move, Rotate, Scale, Copy) ─────────────────────────────────────────────

/** How `transformedMarkup` treats what is sized on paper. */
export interface TransformedMarkupOptions {
  /** `kept`: boxes sized on paper keep their size, text-like boxes their turn; absent: they scale. */
  paperSize?: 'kept'
}

/**
 * The markup moved by `transform` (a translation, a rotation, a uniform scale or a composition of
 * them; a mirror goes to `mirroredMarkup`). Boxes turn with the rotation (`rotationDeg`) and grow
 * with the scale; line widths, scallop lengths and font sizes are kept. Notes and text markups do
 * not rotate or scale (decision 4): a note's anchor follows the transform, a text markup moves with
 * its centre. Throws for a non-finite transform. A new object; `modifiedAt` is not touched.
 * `document` supplies the measurement types, which a mirrored Linear band reads (`mirroredMarkup`).
 *
 * `options.paperSize: 'kept'` (a paste across views or scales): what is sized on paper keeps its
 * paper size. Text boxes, callouts, stamps (and signatures) and images keep their box's size with
 * its centre mapped; a callout's leader tips and knees are mapped, so a leader still points at the
 * same real place. Text boxes, callouts and stamps also keep their own turn (the text stays
 * upright, PL6); an image turns with the geometry. Notes, symbol counts, line widths and font sizes
 * keep their paper size as without the option. Absent (the Scale tool, Move, Rotate): boxes grow
 * with the scale as above.
 */
export function transformedMarkup(
  markup: PdfMarkup,
  transform: Transform2D,
  document?: Pick<PdfDocument, 'records'>,
  options: TransformedMarkupOptions = {},
): PdfMarkup {
  if (!isFiniteTransform(transform)) refuse('The transform is not finite.')
  if (isMirror(transform)) return mirroredMarkup(markup, transform, document)
  const map = (point: Point2) => applyPoint(transform, point)
  const turnDeg = (rotationOf(transform) * 180) / Math.PI
  const factor = scaleOf(transform) ?? Math.hypot(transform.a, transform.b)
  const mapBox = (box: PdfMarkupBox): PdfMarkupBox => ({
    center: map(box.center),
    widthMm: box.widthMm * factor,
    heightMm: box.heightMm * factor,
    rotationDeg: turnedDegrees(box.rotationDeg + turnDeg),
  })
  const paperKept = options.paperSize === 'kept'
  /** A box sized on paper: its size kept under `paperSize: 'kept'`, its turn too when `upright`. */
  const mapPaperBox = (box: PdfMarkupBox, upright: boolean): PdfMarkupBox =>
    paperKept
      ? {
          center: map(box.center),
          widthMm: box.widthMm,
          heightMm: box.heightMm,
          rotationDeg: upright ? box.rotationDeg : turnedDegrees(box.rotationDeg + turnDeg),
        }
      : mapBox(box)
  const next = structuredClone(markup)
  switch (next.kind) {
    case 'pen':
    case 'highlighter':
      // The strokes as drawn too, their mm per px scaled with them.
      next.geometry = mappedInkGeometry(next.geometry, map, factor)
      break
    case 'text-markup': {
      const corners = next.geometry.quads.flat()
      const centre = {
        x: corners.reduce((sum, p) => sum + p.x, 0) / corners.length,
        y: corners.reduce((sum, p) => sum + p.y, 0) / corners.length,
      }
      const moved = map(centre)
      const dx = moved.x - centre.x
      const dy = moved.y - centre.y
      next.geometry.quads = next.geometry.quads.map(
        (quad) => quad.map((p) => ({ x: p.x + dx, y: p.y + dy })) as typeof quad,
      )
      // Its note's popup moves with it (N17).
      if (next.geometry.note)
        next.geometry.note.popup = popupMovedWith(next.geometry.note.popup, centre, moved)
      break
    }
    case 'line':
    case 'arrow':
      next.geometry.start = map(next.geometry.start)
      next.geometry.end = map(next.geometry.end)
      break
    case 'polyline':
    case 'polygon':
      next.geometry.points = next.geometry.points.map((v) => mapVertex(v, map))
      break
    case 'cloud':
      next.geometry.points = next.geometry.points.map(map)
      break
    case 'rectangle':
    case 'ellipse':
      next.geometry.box = mapBox(next.geometry.box)
      break
    case 'stamp':
      next.geometry.box = mapPaperBox(next.geometry.box, true)
      break
    case 'image':
      next.geometry.box = mapPaperBox(next.geometry.box, false)
      break
    // Knees and tips go with the box: the transform moves the whole markup.
    case 'text-box':
    case 'callout':
      next.geometry.box = mapPaperBox(next.geometry.box, true)
      next.geometry.leaders = mappedLeaders(next.geometry.leaders, map)
      break
    case 'note': {
      // The popup follows the icon, unturned and at its size (N4).
      const anchor = map(next.geometry.anchor)
      next.geometry.popup = popupMovedWith(next.geometry.popup, next.geometry.anchor, anchor)
      next.geometry.anchor = anchor
      break
    }
    // A link's hotspot moves; its action (a target view) does not.
    case 'link':
      if (next.geometry.shape === 'polygon') next.geometry.points = next.geometry.points.map(map)
      else next.geometry.box = mapBox(next.geometry.box)
      break
    // Measurements (PDF-3 plan: Move, Copy, Rotate and Scale act on the page geometry). Bulges
    // survive a rotation and a uniform scale unchanged; offsets and radii grow with the scale.
    case 'measure-length':
      next.geometry.a = map(next.geometry.a)
      next.geometry.b = map(next.geometry.b)
      next.geometry.offsetMm *= factor
      if (next.geometry.witnessAMm !== undefined) next.geometry.witnessAMm *= factor
      if (next.geometry.witnessBMm !== undefined) next.geometry.witnessBMm *= factor
      break
    case 'measure-polylength':
      next.geometry.points = next.geometry.points.map((v) => mapVertex(v, map))
      break
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      next.geometry.loops = next.geometry.loops.map((loop) => loop.map((v) => mapVertex(v, map)))
      if (next.kind === 'measure-area' && next.geometry.folds)
        next.geometry.folds = next.geometry.folds.map((fold) => ({
          a: map(fold.a),
          b: map(fold.b),
        }))
      if (next.kind === 'measure-area' && next.geometry.varyingArrows)
        next.geometry.varyingArrows = mappedArrows(next.geometry.varyingArrows, map)
      break
    case 'measure-count': {
      // Sized counts (SC7): each point's rotation turns with the markup; marks are kept.
      const rotations = countRotationsTransformed(next.geometry, rotationOf(transform), false)
      next.geometry.points = next.geometry.points.map(map)
      if (rotations) next.geometry.rotations = rotations
      else delete next.geometry.rotations
      break
    }
    case 'measure-angle':
      next.geometry.vertex = map(next.geometry.vertex)
      next.geometry.a = map(next.geometry.a)
      next.geometry.b = map(next.geometry.b)
      next.geometry.radiusMm *= factor
      break
    case 'measure-radius':
    case 'measure-diameter':
      next.geometry.center = map(next.geometry.center)
      next.geometry.radiusMm *= factor
      next.geometry.angleDeg = turnedDegrees(next.geometry.angleDeg + turnDeg)
      break
    case 'measure-arc-length':
      next.geometry.center = map(next.geometry.center)
      next.geometry.radiusMm *= factor
      next.geometry.offsetMm *= factor
      next.geometry.startDeg = turnedDegrees(next.geometry.startDeg + turnDeg)
      break
  }
  return withLabelOffsetTransformed(next, transform)
}

/**
 * A moved label keeps its place against what it labels, and a label's own turn (LB28) goes with the
 * markup: added to, or reflected over, as a box's.
 */
function withLabelOffsetTransformed(markup: PdfMarkup, transform: Transform2D): PdfMarkup {
  if (markup.labelOffset)
    markup.labelOffset = transformedLabelOffset(markup.kind, markup.labelOffset, transform)
  if (markup.labelRotationDeg !== undefined) {
    const turnDeg = (rotationOf(transform) * 180) / Math.PI
    markup.labelRotationDeg = normalizeLabelRotation(
      isMirror(transform) ? turnDeg - markup.labelRotationDeg : markup.labelRotationDeg + turnDeg,
    )
  }
  return markup
}

const mapVertex = <V extends Point2>(vertex: V, map: (point: Point2) => Point2): V => ({
  ...vertex,
  ...map({ x: vertex.x, y: vertex.y }),
})

/** Text markups are bound to the page's text: Mirror and Array refuse them. */
export const TEXT_MARKUP_MIRROR_MESSAGE = 'Text markups cannot be mirrored.'

/** A direction of a symmetric box (rectangle, ellipse) in [0°, 180°): 180° looks the same as 0°. */
const halfTurnDegrees = (degrees: number): number => {
  const turned = turnedDegrees(degrees)
  return turned >= 180 ? turnedDegrees(turned - 180) : turned
}

/**
 * The markup reflected by the mirror `transform` (Mirror, `MM`/`DM`). Point geometry is reflected;
 * a rectangle's or ellipse's box keeps its size and takes the reflected direction; line ends stay
 * with their end (`start` stays the start); a bulge changes sign, as do a length measurement's
 * `offsetMm` (the dimension line stays on the mirrored side) and its `witnessAMm` and `witnessBMm`;
 * an arc length starts from its reflected start and sweeps the other way. Text boxes, callouts,
 * stamps, images (and signatures) and notes are mirrored by position only (Q2): the frame's centre
 * is reflected and the content keeps its orientation and reads the same. Throws for a text markup
 * and for a reflection that is not rigid.
 *
 * A Linear band is the mirror image of its band: the points keep their order, so Left and Right
 * swap, on each segment with a justification of its own and on the measurement. A measurement that
 * follows its type's justification needs `document` for that (the type's value); without it only
 * its own values swap.
 */
function mirroredMarkup(
  markup: PdfMarkup,
  transform: Transform2D,
  document?: Pick<PdfDocument, 'records'>,
): PdfMarkup {
  if (!isRigid(transform)) refuse('Markups can only be mirrored without scaling.')
  const map = (point: Point2) => applyPoint(transform, point)
  // A direction φ reflects to `turn − φ`, where `turn` is twice the axis direction.
  const turnDeg = (rotationOf(transform) * 180) / Math.PI
  const reflected = (degrees: number) => turnedDegrees(turnDeg - degrees)
  const reflectVertex = <V extends Point2 & { bulge?: number }>(vertex: V): V => {
    const next = mapVertex(vertex, map)
    if (next.bulge) next.bulge = -next.bulge
    return next
  }
  const placed = (box: PdfMarkupBox): PdfMarkupBox => ({ ...box, center: map(box.center) })
  const next = structuredClone(markup)
  switch (next.kind) {
    case 'text-markup':
      return refuse(TEXT_MARKUP_MIRROR_MESSAGE)
    case 'pen':
    case 'highlighter':
      next.geometry = mappedInkGeometry(next.geometry, map)
      break
    case 'line':
    case 'arrow':
      next.geometry.start = map(next.geometry.start)
      next.geometry.end = map(next.geometry.end)
      break
    case 'polyline':
    case 'polygon':
      next.geometry.points = next.geometry.points.map(reflectVertex)
      break
    case 'cloud':
      next.geometry.points = next.geometry.points.map(map)
      break
    case 'rectangle':
    case 'ellipse':
      next.geometry.box = {
        ...placed(next.geometry.box),
        rotationDeg: halfTurnDegrees(turnDeg - next.geometry.box.rotationDeg),
      }
      break
    case 'stamp':
    case 'image':
      next.geometry.box = placed(next.geometry.box)
      break
    // The box moves by position only (its text stays readable); knees and tips are reflected, each
    // branch leaving the side that faces the way its side's reflected direction points.
    case 'text-box':
    case 'callout': {
      const before = next.geometry.box
      const box = placed(before)
      const origin = map({ x: 0, y: 0 })
      next.geometry.leaders = next.geometry.leaders.map((branch) => {
        const n = map(boxSideNormal(before, branch.side))
        return {
          side: boxSideFacing(box, { x: n.x - origin.x, y: n.y - origin.y }),
          knee: map(branch.knee),
          tips: branch.tips.map(map),
        }
      })
      next.geometry.box = box
      break
    }
    case 'note': {
      // The popup follows the icon, unturned and at its size (N4).
      const anchor = map(next.geometry.anchor)
      next.geometry.popup = popupMovedWith(next.geometry.popup, next.geometry.anchor, anchor)
      next.geometry.anchor = anchor
      break
    }
    case 'measure-length':
      next.geometry.a = map(next.geometry.a)
      next.geometry.b = map(next.geometry.b)
      next.geometry.offsetMm = next.geometry.offsetMm ? -next.geometry.offsetMm : 0
      if (next.geometry.witnessAMm !== undefined)
        next.geometry.witnessAMm = next.geometry.witnessAMm ? -next.geometry.witnessAMm : 0
      if (next.geometry.witnessBMm !== undefined)
        next.geometry.witnessBMm = next.geometry.witnessBMm ? -next.geometry.witnessBMm : 0
      break
    case 'measure-polylength':
      next.geometry.points = swappedSegmentJustifications(next.geometry.points.map(reflectVertex))
      if (document) swapMeasurementJustification(document, next)
      else if (next.overrides?.justification)
        next.overrides.justification = swappedBandJustification(next.overrides.justification)
      break
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      next.geometry.loops = next.geometry.loops.map((loop) => loop.map(reflectVertex))
      if (next.kind === 'measure-area' && next.geometry.folds)
        next.geometry.folds = next.geometry.folds.map((fold) => ({
          a: map(fold.a),
          b: map(fold.b),
        }))
      if (next.kind === 'measure-area' && next.geometry.varyingArrows)
        next.geometry.varyingArrows = mappedArrows(next.geometry.varyingArrows, map)
      break
    case 'measure-count': {
      // Sized counts (SC7): each point's rotation is reflected; marks are kept.
      const rotations = countRotationsTransformed(next.geometry, rotationOf(transform), true)
      next.geometry.points = next.geometry.points.map(map)
      if (rotations) next.geometry.rotations = rotations
      else delete next.geometry.rotations
      break
    }
    case 'measure-angle':
      // The value is the unsigned angle between the rays: it is kept.
      next.geometry.vertex = map(next.geometry.vertex)
      next.geometry.a = map(next.geometry.a)
      next.geometry.b = map(next.geometry.b)
      break
    case 'measure-radius':
    case 'measure-diameter':
      next.geometry.center = map(next.geometry.center)
      next.geometry.angleDeg = reflected(next.geometry.angleDeg)
      break
    case 'measure-arc-length':
      next.geometry.center = map(next.geometry.center)
      next.geometry.startDeg = reflected(next.geometry.startDeg)
      next.geometry.sweepDeg = -next.geometry.sweepDeg
      break
  }
  return withLabelOffsetTransformed(next, transform)
}

/**
 * Moves, turns or scales the markups with `ids` by one transform in page mm (all on their own
 * pages). Refuses a locked markup and any markup the transform would take off its page
 * (decision 6), with nothing changed.
 */
export function transformMarkupsMutation(
  ids: readonly string[],
  transform: Transform2D,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids)
    refuseLocked(markups)
    const now = markupCommandTime(options)
    for (const markup of markups)
      replaceMarkup(candidate, transformedMarkup(markup, transform, candidate), now)
    const moved = markups.map((markup) => markup.id)
    const turnDeg = (rotationOf(transform) * 180) / Math.PI
    if (isMirror(transform)) reflectWholeGroups(candidate, moved, turnDeg)
    else turnWholeGroups(candidate, moved, turnDeg)
  }
}

export function transformPdfMarkups(
  history: PdfHistory,
  ids: readonly string[],
  transform: Transform2D,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, transformMarkupsMutation(ids, transform, options))
}

/**
 * A copy of `markup` as a new markup: a new id and times, the same author, style, status, layer and
 * comments (each with a new id), unlocked, optionally on another page. The caller transforms it. A
 * new annotation: without `imported`, without a group (`addMarkupCopiesMutation` gives copies their
 * groups) and without the `generated` and `compare` tags of a run.
 */
export function copiedMarkup(
  markup: PdfMarkup,
  options?: MarkupCommandOptions & { pageId?: string; seam?: SeamCopy },
): PdfMarkup {
  const now = markupCommandTime(options)
  const copy = withoutSeamItem(withoutImported(structuredClone(markup)), options?.seam)
  delete copy.groupId
  // A copy is the user's own: no Batch Link or Compare run replaces or removes it.
  delete copy.generated
  delete copy.compare
  delete copy.autoSetup
  copy.id = markupCommandId(options)
  copy.pageId = options?.pageId ?? markup.pageId
  copy.createdAt = now
  copy.modifiedAt = now
  copy.locked = false
  copy.comments = copy.comments.map((comment) => ({ ...comment, id: markupCommandId(options) }))
  return copy
}

/**
 * Copy (`CO`, Meta-drag): adds transformed copies of the markups with `ids` in one step. Locked
 * markups may be copied (the copies are unlocked). Returns through `onCopied` the new ids, in the
 * order of `ids`, so the caller can select them.
 */
export function copyMarkupsMutation(
  ids: readonly string[],
  transform: Transform2D,
  options?: MarkupCommandOptions & { onCopied?: (ids: string[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = markupsById(candidate, ids)
    const copies = markups.map((markup) =>
      transformedMarkup(copiedMarkup(markup, options), transform, candidate),
    )
    addMarkupCopiesMutation(markups, copies, options)(candidate, base)
    options?.onCopied?.(copies.map((copy) => copy.id))
  }
}

/**
 * Adds `copies` of `originals` (same order; made by `copiedMarkup`) with their groups: the groups
 * the originals hold whole are copied, a copy made inside a group joins it (`copiedGroups`).
 */
export function addMarkupCopiesMutation(
  originals: readonly Pick<PdfMarkup, 'id' | 'groupId'>[],
  copies: readonly PdfMarkup[],
  options?: MarkupCommandOptions & {
    /** The originals' groups when they are not the document's (a clipboard). */
    sourceGroups?: readonly PdfMarkupGroup[]
  },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const grouped = structuredClone([...copies])
    const source = options?.sourceGroups
      ? { groups: options.sourceGroups, markups: originals }
      : candidate.records
    const groups = copiedGroups(source, candidate.records, originals, grouped, options)
    candidate.records.groups.push(...groups)
    addMarkupsMutation(grouped, options)(candidate, base)
    // A zone copied onto its own page takes the next free name.
    renameCopiedZones(
      candidate,
      grouped.filter((copy) => copy.kind === 'zone').map((copy) => copy.id),
    )
  }
}

export function copyPdfMarkups(
  history: PdfHistory,
  ids: readonly string[],
  transform: Transform2D,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; ids: string[] } {
  let copied: string[] = []
  const result = runPdfCommand(
    history,
    copyMarkupsMutation(ids, transform, { ...options, onCopied: (made) => (copied = made) }),
  )
  return { result, ids: result.status === 'committed' ? copied : [] }
}
