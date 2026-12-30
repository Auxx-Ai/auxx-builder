/**
 * Paste aligned to levels and real-size paste (owner decisions PL1 to PL10 of October 23): the
 * clipboard placed from its **source view** onto **target views** of other levels or disciplines
 * through the project grid, as one `PdfPastePlacement` per target view. Pure: the inputs from the
 * drawing index (`LevelNavigation`, `readLevelNavigation` in `../drawing-index/level-navigation`,
 * as the app's `usePdfLevels` reads it) come in as parameters; the paste command runs every
 * placement in one undo step (`pasteMarkupsSpecial`, `../edit/commands`, with
 * `placementScaleMutation` before each).
 *
 * - **The source view** (`pasteSourceView`): the clipboard's recorded view (version 6), else
 *   `viewAt` of the base point on its page (the smallest view holding it; key plans are never at a
 *   level). Refused with a reason (the menu rows' disabled text, PL1): no project, markups on
 *   several pages, no plan view at a level, the source view unaligned.
 * - **The targets** (`pasteViewTargets`): every level with its current views of the source's
 *   discipline and kind (plan or reflected ceiling plan), the source view left out; for each level
 *   the view `chooseView` takes for the copy's grid spot (the source's aspect, the finest covering
 *   view) first and preselected (PL5); Level above / below the nearest levels with such a view; the
 *   other disciplines with a view at the source level, each with its views the same way.
 * - **The placement** (`pasteToViewsPlan`): per chosen target view the transform
 *   `viewTransformBetween` gives (a saved sheet link first, else the two views' fits), so the
 *   geometry keeps its real size and lands on the same grid spot; boxes sized on paper keep their
 *   size and text its turn (`paperSize: 'kept'`, PL3 and PL6).
 * - **Per-target checks**: an unaligned target is left out with "Pick fit…" (PL7); a poor fit
 *   pastes with ⚠ in the note; markups whose centre falls outside the target view's box are
 *   pasted and counted; a copy already there (same kind and condition, every point within
 *   `COPY_TAKEOFF.duplicateMm`) is left out (PL8); text markups are left out (they belong to the
 *   page's text); the columns tying a markup to a source entry are dropped
 *   (`COPY_TAKEOFF_TIED_COLUMNS`); a target calibrated otherwise than the transform reads (over
 *   `COPY_TAKEOFF.scaleTolerance`) is a note, and a target with no calibration is given the source's
 *   through the transform's scale in the same step (`setPageScale`), as Copy takeoff does.
 * - **Helpers for `PL-3`**: `pageGridTransform` (Aligned to selected pages by the grid, PL2) and
 *   `realSizeFactor` (real size at the cursor and in place, PL4).
 */
import type { Point2 } from '../../geometry/vec2'
import type { Transform2D } from '../../editor/actions/transform'
import { markupExtent, transformedMarkup } from '../commands/markups'
import {
  chooseView,
  disciplineLabel,
  isCurrentView,
  type LevelNavigation,
  type NavLevel,
  viewAt,
  viewLabel,
} from '../drawing-index/level-navigation'
import type { LevelView, ListedLevel } from '../drawing-index/level-list'
import { GENERAL_ASPECT } from '../drawing-index/aspects'
// The light half of Copy takeoff: its tolerances and duplicate rule (PL8), not the drawing readers.
import {
  COPY_TAKEOFF,
  COPY_TAKEOFF_TIED_COLUMNS,
  isCopyAlreadyThere,
} from '../drawing-index/copy-takeoff-source'
import {
  type FitTransform,
  type ViewFit,
  type ViewTransform,
  viewToGrid,
  gridToView,
  viewTransformBetween,
} from '../drawing-index/view-fits'
import { formatScaleName } from '../measure/format'
import { scaleAt } from '../measure/scale'
import { CUSTOM_SCALE_PRESET_ID } from '../measure/scale-list'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import { isTakeoffKind } from '../model/takeoff'
import type { PdfClipboardSourceView, PdfMarkupClipboard, PdfPastePlacement } from './clipboard'

// ── Reasons and notes ────────────────────────────────────────────────────────────────────────

/** Why the level and discipline rows are off. */
export const PASTE_VIEWS_REASONS = Object.freeze({
  noProject: 'Paste to levels in a project.',
  severalPages: 'Copy markups from one page to paste them on other levels.',
  noSourceView: 'The copy is not on a plan view with a level.',
  sourceUnaligned: (sheet: string) => `${sheet} is unaligned: Pick fit… in the Drawing index.`,
  noTargets: 'Choose the levels or views to paste on.',
  noLevelAbove: (level: string, discipline: string) =>
    `No level above ${level} has a ${discipline.toLowerCase()} view.`,
  noLevelBelow: (level: string, discipline: string) =>
    `No level below ${level} has a ${discipline.toLowerCase()} view.`,
  noDiscipline: (level: string) => `No other discipline has a view at ${level}.`,
  nothingNew: 'The copies are already there.',
})

/** Why one target view was left out (a refusal of the plan). */
export const PASTE_VIEW_REFUSALS = Object.freeze({
  unaligned: (sheet: string) => `${sheet} is unaligned: Pick fit… in the Drawing index.`,
  notInTab: (sheet: string) =>
    `${sheet} is not in this tab; open the project's sheets to paste on it.`,
  unknownView: 'That view is not in the drawing index.',
})

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** The note on a poor fit (PL7): "⚠ S-109's fit is poor (80 mm)." */
export const poorFitNote = (sheet: string, residualMm: number | null): string =>
  `⚠ ${sheet}'s fit is poor${residualMm !== null ? ` (${Math.round(residualMm)} mm)` : ''}.`

/** The note on markups pasted outside the target view's box. */
export const outsideViewNote = (count: number, sheet: string): string =>
  `${plural(count, 'markup', 'markups')} on ${sheet} ${count === 1 ? 'falls' : 'fall'} outside its view.`

/** The note on copies already on a target (PL8). */
export const alreadyThereNote = (count: number): string =>
  `${plural(count, 'copy was', 'copies were')} already there and left out.`

/** The note on text markups left out. */
export const textMarkupsNote = (count: number): string =>
  `${plural(count, 'text markup was', 'text markups were')} left out: ${count === 1 ? 'it belongs' : 'they belong'} to the page's text.`

/** The note on a target calibrated otherwise than its grid reads (over 2 %). */
export const calibrationMismatchNote = (
  sheet: string,
  calibrated: string,
  grid: string,
  factor: number,
): string =>
  `${sheet} is calibrated ${calibrated} but its grid reads ${grid}: its measurements read ${times(factor)}.`

/** The note on a target given the copy's scale. */
export const calibratedNote = (sheet: string, scale: string): string =>
  `${sheet} had no scale; it was given ${scale} from the copy.`

/** The note on takeoff pasted on several views of one level. */
export const severalViewsNote = (level: string, count: number): string =>
  `${level} got the takeoff on ${count} views; it counts twice where they overlap.`

const times = (factor: number): string =>
  Math.abs(factor - 2) < 0.05
    ? 'twice as long'
    : Math.abs(factor - 0.5) < 0.025
      ? 'half as long'
      : `${Number(factor.toFixed(2))} times as long`

// ── Small helpers ────────────────────────────────────────────────────────────────────────────

/** A fit's affine (`[a, b, c, d, e, f]`) as the markup transform. */
export const fitToTransform2D = (t: FitTransform): Transform2D => ({
  a: t[0],
  b: t[1],
  c: t[2],
  d: t[3],
  tx: t[4],
  ty: t[5],
})

const apply = (t: Transform2D, p: Point2): Point2 => ({
  x: t.a * p.x + t.c * p.y + t.tx,
  y: t.b * p.x + t.d * p.y + t.ty,
})

const inBox = (box: ViewFit['boxMm'], p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

const boxArea = (box: ViewFit['boxMm']) => (box.maxX - box.minX) * (box.maxY - box.minY)

const sheetOf = (view: Pick<LevelView, 'sheetNumber' | 'documentName'>) =>
  view.sheetNumber ?? view.documentName

const sameKind = (a: LevelView, b: LevelView) => (a.view.kind === 'rcp') === (b.view.kind === 'rcp')

/** The source pages of the clipboard, in clipboard order of first use. */
const sourcePageIds = (clipboard: Pick<PdfMarkupClipboard, 'markups' | 'guideLines'>): string[] => [
  ...new Set([...clipboard.markups, ...(clipboard.guideLines ?? [])].map((item) => item.pageId)),
]

/** Where the inputs of a paste to views come from (plain values; see the file comment). */
export interface PasteViewsContext {
  /** The project's level navigation (`usePdfLevels().nav`); null outside a project. */
  nav: LevelNavigation | null
  /**
   * The real document of a page of the pasting tab (`pageDocumentOf`; a sheet file's on a
   * project's sheets tab); null: not its page. Absent: every page is the document's own.
   */
  pageDocument?: (pageId: string) => string | null
  /** Other open PDFs (the source's calibration when the copy came from another one). */
  documents?: (documentId: string) => PdfDocument | null
  /** The level the shown view is at (a typical floor's remembered level, LG19). */
  at?: NavLevel | null
}

const realDocumentOf = (document: PdfDocument, context: PasteViewsContext, pageId: string) =>
  context.pageDocument
    ? context.pageDocument(pageId)
    : document.pages.some((page) => page.id === pageId)
      ? document.documentId
      : null

// ── The source view ──────────────────────────────────────────────────────────────────────────

/** The view a copy is placed from. */
export interface PasteSource {
  view: LevelView
  fit: ViewFit
  /** The level it is at (a typical floor's remembered one, else its lowest). */
  level: ListedLevel
  /** The base point in the project grid's real mm. */
  gridPoint: Point2
  /** The base point, page mm of the source page. */
  basePoint: Point2
  /** Real mm per paper mm at the base point (its calibration, else the clipboard's), or null. */
  scale: number | null
  /** The calibration at the base point when the source PDF is open, or null. */
  calibration: PdfCalibration | null
}

/**
 * The plan view a copy is made on (`PdfMarkupClipboard.sourceView`, version 6): the view holding
 * `point` on `pageId` of `documentId` (its real document), with the grid point and the scale
 * there; null where no view at a level holds it.
 */
export function clipboardSourceView(
  nav: LevelNavigation | null,
  documentId: string,
  pageId: string,
  point: Point2,
  calibration?: Pick<PdfCalibration, 'ratio'> | null,
): PdfClipboardSourceView | null {
  if (!nav) return null
  const view = viewAt(nav, documentId, pageId, point)
  if (!view) return null
  const fit = nav.fits.fit(view.documentId, view.view.entryId)
  const toGrid = fit && fit.status !== 'unaligned' ? viewToGrid(fit) : null
  return {
    documentId: view.documentId,
    viewId: view.view.entryId,
    ...(toGrid ? { gridPoint: toGrid(point) } : {}),
    ...(calibration ? { scale: calibration.ratio } : {}),
  }
}

/**
 * The source view of `clipboard` pasted into `document` (see the file comment), or the reason the
 * level and discipline rows are off.
 */
export function pasteSourceView(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  context: PasteViewsContext,
): { ok: true; source: PasteSource } | { ok: false; reason: string } {
  const { nav } = context
  if (!nav) return { ok: false, reason: PASTE_VIEWS_REASONS.noProject }
  if (sourcePageIds(clipboard).length > 1)
    return { ok: false, reason: PASTE_VIEWS_REASONS.severalPages }
  const base = clipboard.basePoint
  const recorded = clipboard.sourceView
    ? nav.list.view(clipboard.sourceView.documentId, clipboard.sourceView.viewId)
    : undefined
  const sourceDocumentId =
    recorded?.documentId ??
    (clipboard.documentId === document.documentId
      ? realDocumentOf(document, context, base.pageId)
      : null) ??
    clipboard.documentId
  const view = recorded ?? viewAt(nav, sourceDocumentId, base.pageId, base.point)
  const level = view
    ? (nav.list.levels.find(
        (each) =>
          each.id ===
          (context.at &&
          context.at.viewKey === view.key &&
          view.levelIds.includes(context.at.levelId)
            ? context.at.levelId
            : view.levelId),
      ) ?? null)
    : null
  if (!view || !level) return { ok: false, reason: PASTE_VIEWS_REASONS.noSourceView }
  const fit = nav.fits.fit(view.documentId, view.view.entryId)
  const toGrid = fit && fit.status !== 'unaligned' ? viewToGrid(fit) : null
  if (!fit || !toGrid)
    return { ok: false, reason: PASTE_VIEWS_REASONS.sourceUnaligned(sheetOf(view)) }
  const sourceDocument =
    clipboard.documentId === document.documentId
      ? document
      : (context.documents?.(clipboard.documentId) ?? null)
  const calibration = sourceDocument ? scaleAt(sourceDocument, base.pageId, base.point) : null
  const scale = calibration?.ratio ?? clipboard.sourceView?.scale ?? null
  return {
    ok: true,
    source: {
      view,
      fit,
      level,
      gridPoint: toGrid(base.point),
      basePoint: { ...base.point },
      scale,
      calibration,
    },
  }
}

// ── The targets ──────────────────────────────────────────────────────────────────────────────

/** A view a row offers. */
export interface PasteTargetView {
  view: LevelView
  /** `S-105`, `S-105A · AREA A` (`viewLabel`). */
  label: string
  /** The copy's grid spot lies inside it. */
  covering: boolean
}

/** A level the copy can be pasted on, with its views (the preselected one first, PL5). */
export interface PasteLevelRow {
  level: ListedLevel
  relation: 'above' | 'this' | 'below'
  /** Its current views of the source's discipline and kind (the source view left out). */
  views: PasteTargetView[]
  /** The view `chooseView` takes for the copy's spot (`views[0]`), or null with none. */
  preselected: string | null
  /** Why it cannot be pasted on (no view of the discipline), or absent. */
  reason?: string
}

/** A discipline with a view at the source level. */
export interface PasteDisciplineRow {
  discipline: string | null
  label: string
  views: PasteTargetView[]
  preselected: string
}

export interface PasteViewTargets {
  source: PasteSource
  /** The nearest level above and below with a view of the discipline (`LG-4`'s choice), or null. */
  above: PasteLevelRow | null
  below: PasteLevelRow | null
  /** Highest first: every level (those without a view greyed out with `reason`). */
  levels: PasteLevelRow[]
  /** The other disciplines with a view at the source level. */
  disciplines: PasteDisciplineRow[]
}

/** `views` of `aspect`; else of the general aspect; else all (as navigation's `ofAspect`). */
function ofAspect(views: readonly LevelView[], aspect: string | null): LevelView[] {
  const exact = views.filter(
    (view) => (view.aspect ?? GENERAL_ASPECT) === (aspect ?? GENERAL_ASPECT),
  )
  if (exact.length) return exact
  const general = views.filter((view) => (view.aspect ?? GENERAL_ASPECT) === GENERAL_ASPECT)
  return general.length ? general : [...views]
}

/** `views` as rows, the one `chooseView` takes for `spot` first. */
function orderedViews(
  nav: LevelNavigation,
  views: readonly LevelView[],
  aspect: string | null,
  spot: Point2,
): { views: PasteTargetView[]; preselected: string | null } {
  if (!views.length) return { views: [], preselected: null }
  const chosen = chooseView(nav, ofAspect(views, aspect), spot)
  const covering = (view: LevelView) => {
    const fit = nav.fits.fit(view.documentId, view.view.entryId)
    const toView = fit && fit.status !== 'unaligned' ? gridToView(fit) : null
    const at = toView ? toView(spot) : null
    return !!at && inBox(view.view.boxMm, at)
  }
  const sorted = [...views].sort(
    (a, b) => Number(b.key === chosen?.view.key) - Number(a.key === chosen?.view.key),
  )
  return {
    views: sorted.map((view) => ({ view, label: viewLabel(view), covering: covering(view) })),
    preselected: chosen?.view.key ?? null,
  }
}

/** The levels and disciplines the copy can be pasted on from `source` (see the file comment). */
export function pasteViewTargets(nav: LevelNavigation, source: PasteSource): PasteViewTargets {
  const discipline = source.view.discipline
  const aspect = source.view.aspect ?? GENERAL_ASPECT
  const candidates = (level: ListedLevel, of: string | null | undefined) =>
    level.views.filter(
      (view) =>
        view.key !== source.view.key &&
        isCurrentView(nav, view) &&
        (of === undefined || view.discipline === of) &&
        sameKind(view, source.view),
    )
  const label = disciplineLabel(discipline)
  const levels: PasteLevelRow[] = [...nav.list.levels].reverse().map((level) => {
    const { views, preselected } = orderedViews(
      nav,
      candidates(level, discipline),
      aspect,
      source.gridPoint,
    )
    const relation =
      level.order > source.level.order
        ? 'above'
        : level.order < source.level.order
          ? 'below'
          : 'this'
    return {
      level,
      relation,
      views,
      preselected,
      ...(views.length ? {} : { reason: `No ${label.toLowerCase()} view` }),
    }
  })
  const withViews = levels.filter((row) => row.views.length)
  const above = [...withViews].reverse().find((row) => row.relation === 'above') ?? null
  const below = withViews.find((row) => row.relation === 'below') ?? null
  const byDiscipline = new Map<string | null, LevelView[]>()
  for (const view of candidates(source.level, undefined)) {
    if (view.discipline === discipline) continue
    const list = byDiscipline.get(view.discipline)
    if (list) list.push(view)
    else byDiscipline.set(view.discipline, [view])
  }
  const disciplines = [...byDiscipline.entries()].flatMap(([each, list]) => {
    const { views, preselected } = orderedViews(nav, list, aspect, source.gridPoint)
    return preselected
      ? [{ discipline: each, label: disciplineLabel(each), views, preselected }]
      : []
  })
  return { source, above, below, levels, disciplines }
}

/**
 * The preselected view of each level a choice of Aligned to selected levels takes (All levels
 * above, below, all), highest first; levels without a view are passed over.
 */
export function preselectedViews(
  targets: Pick<PasteViewTargets, 'levels'>,
  which: 'above' | 'below' | 'all',
): string[] {
  return targets.levels.flatMap((row) =>
    row.preselected && row.relation !== 'this' && (which === 'all' || row.relation === which)
      ? [row.preselected]
      : [],
  )
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────

/** What one target view got. */
export interface PasteViewReport {
  viewKey: string
  pageId: string
  /** The view's sheet. */
  sheet: string
  levelId: string | null
  levelName: string | null
  /** Paper mm of the target per paper mm of the source (2 for 1/8" onto 1/4"). */
  scale: number
  rotationDeg: number
  residualMm: number | null
  quality: ViewTransform['quality']
  /** A saved sheet link, or the two views' fits. */
  source: ViewTransform['source']
  pasted: number
  alreadyThere: number
  outsideView: number
  /** The page scale the page is given (real mm per paper mm), when it had none. */
  calibrated?: number
}

export interface PasteViewsPlan {
  /** One per target view with something to paste (`paperSize: 'kept'`). */
  placements: PdfPastePlacement[]
  notes: string[]
  /** Target views left out (unaligned, not in this tab), with the reason. */
  refusals: { pageId: string | null; label: string; reason: string }[]
  targets: PasteViewReport[]
}

/** Whether `copy` repeats a markup of `existing` (Copy takeoff's rule, `copyAlreadyThere`). */
export { isCopyAlreadyThere }

const centreOfExtent = (markup: PdfMarkup): Point2 => {
  const e = markupExtent(markup)
  return { x: (e.minX + e.maxX) / 2, y: (e.minY + e.maxY) / 2 }
}

/** A scale's name ("1/4″ = 1′-0″"), in the units of `like`'s format. */
const scaleName = (ratio: number, like: PdfCalibration | null) =>
  like ? formatScaleName({ ...like, region: null, ratio }) : `1:${Number(ratio.toPrecision(4))}`

/**
 * Where the clipboard goes on `viewKeys` (`LevelView.key`s, from `pasteViewTargets`) of `document`
 * from `source` (`pasteSourceView`): one placement per target view, the notes, the views left out
 * and a report per view; an error when nothing can be pasted.
 */
export function pasteToViewsPlan(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  source: PasteSource,
  viewKeys: readonly string[],
  context: PasteViewsContext,
): { ok: true; plan: PasteViewsPlan } | { ok: false; error: string } {
  const { nav } = context
  if (!nav) return { ok: false, error: PASTE_VIEWS_REASONS.noProject }
  const keys = [...new Set(viewKeys)].filter((key) => key !== source.view.key)
  if (!keys.length) return { ok: false, error: PASTE_VIEWS_REASONS.noTargets }
  const textMarkups = clipboard.markups.filter((markup) => markup.kind === 'text-markup')
  const pastable = clipboard.markups.filter((markup) => markup.kind !== 'text-markup')
  const tied = document.records.markupsList.customColumns
    .filter((column) => COPY_TAKEOFF_TIED_COLUMNS.includes(column.name))
    .map((column) => column.id)
  const measurements = pastable.some((markup) => isMeasurementKind(markup.kind))
  const placements: PdfPastePlacement[] = []
  const refusals: PasteViewsPlan['refusals'] = []
  const targets: PasteViewReport[] = []
  const notes: string[] = []
  let alreadyThere = 0
  const takeoffViewsByLevel = new Map<string, { name: string; count: number }>()
  for (const key of keys) {
    const at = key.indexOf('|')
    const view = nav.list.view(key.slice(0, at), key.slice(at + 1))
    if (!view) {
      refusals.push({ pageId: null, label: key, reason: PASTE_VIEW_REFUSALS.unknownView })
      continue
    }
    const sheet = sheetOf(view)
    if (
      !document.pages.some((page) => page.id === view.pageId) ||
      realDocumentOf(document, context, view.pageId) !== view.documentId
    ) {
      refusals.push({ pageId: null, label: sheet, reason: PASTE_VIEW_REFUSALS.notInTab(sheet) })
      continue
    }
    const between = viewTransformBetween(
      nav.fits,
      nav.links,
      { documentId: source.view.documentId, viewId: source.view.view.entryId },
      { documentId: view.documentId, viewId: view.view.entryId },
    )
    if (!between) {
      refusals.push({
        pageId: view.pageId,
        label: sheet,
        reason: PASTE_VIEW_REFUSALS.unaligned(sheet),
      })
      continue
    }
    const transform = fitToTransform2D(between.transform)
    const existing = document.records.markups.filter((markup) => markup.pageId === view.pageId)
    const kept: PdfMarkup[] = []
    let there = 0
    let outside = 0
    for (const markup of pastable) {
      const copy = transformedMarkup(markup, transform, document, { paperSize: 'kept' })
      if (isCopyAlreadyThere(copy, existing)) {
        there++
        continue
      }
      if (!inBox(view.view.boxMm, centreOfExtent(copy))) outside++
      kept.push(markup)
    }
    alreadyThere += there
    const level = nav.list.levels.find((each) => each.id === view.levelId) ?? null
    const report: PasteViewReport = {
      viewKey: view.key,
      pageId: view.pageId,
      sheet,
      levelId: view.levelId,
      levelName: level?.name ?? null,
      scale: between.scale,
      rotationDeg: between.rotationDeg,
      residualMm: between.residualMm,
      quality: between.quality,
      source: between.source,
      pasted: kept.length,
      alreadyThere: there,
      outsideView: outside,
    }
    targets.push(report)
    // Guide lines go with every target view (`../guide-lines/clipboard`).
    const guideLines = clipboard.guideLines ?? []
    report.pasted += guideLines.length
    if (!kept.length && !guideLines.length) continue
    if (between.quality === 'poor') notes.push(poorFitNote(sheet, between.residualMm))
    if (outside) notes.push(outsideViewNote(outside, sheet))
    const placement: PdfPastePlacement = {
      pageId: view.pageId,
      transform,
      paperSize: 'kept',
      viewKey: view.key,
      ...(kept.length !== clipboard.markups.length
        ? { markupIds: [...kept, ...guideLines].map((item) => item.id) }
        : {}),
      ...(tied.length ? { dropColumnIds: tied } : {}),
    }
    // The copy's scale on the target: the source's through the transform (as Copy takeoff).
    if (measurements && source.scale && between.scale > 0) {
      const ratio = source.scale / between.scale
      const landing = apply(transform, source.basePoint)
      const targetScale = scaleAt(document, view.pageId, landing)
      const sourceCalibration = source.calibration
      if (!targetScale) {
        const same = Math.abs(ratio - source.scale) <= source.scale * COPY_TAKEOFF.scaleTolerance
        const format = sourceCalibration?.format ?? document.records.calibrations[0]?.format
        if (format) {
          placement.setPageScale =
            same && sourceCalibration
              ? { ratio: sourceCalibration.ratio, source: sourceCalibration.source, format }
              : { ratio, source: { kind: 'preset', presetId: CUSTOM_SCALE_PRESET_ID }, format }
          report.calibrated = Number(ratio.toPrecision(6))
          notes.push(calibratedNote(sheet, scaleName(ratio, sourceCalibration)))
        }
      } else if (Math.abs(targetScale.ratio - ratio) > ratio * COPY_TAKEOFF.scaleTolerance)
        notes.push(
          calibrationMismatchNote(
            sheet,
            scaleName(targetScale.ratio, targetScale),
            scaleName(ratio, targetScale),
            targetScale.ratio / ratio,
          ),
        )
    }
    if (level && kept.some((markup) => isTakeoffKind(markup.kind))) {
      const entry = takeoffViewsByLevel.get(level.id)
      if (entry) entry.count++
      else takeoffViewsByLevel.set(level.id, { name: level.name, count: 1 })
    }
    placements.push(placement)
  }
  for (const { name, count } of takeoffViewsByLevel.values())
    if (count > 1) notes.push(severalViewsNote(name, count))
  if (alreadyThere) notes.push(alreadyThereNote(alreadyThere))
  if (textMarkups.length && placements.length) notes.push(textMarkupsNote(textMarkups.length))
  if (!placements.length)
    return {
      ok: false,
      error:
        targets.length && targets.every((target) => target.alreadyThere)
          ? PASTE_VIEWS_REASONS.nothingNew
          : (refusals[0]?.reason ?? PASTE_VIEWS_REASONS.noTargets),
    }
  return { ok: true, plan: { placements, notes, refusals, targets } }
}

/**
 * The result note: "Pasted on 8 levels." (or on the sheets, at one level), then the notes and the
 * views left out.
 */
export function pasteViewsMessage(
  plan: Pick<PasteViewsPlan, 'targets' | 'notes' | 'refusals'>,
): string {
  const pasted = plan.targets.filter((target) => target.pasted)
  const levels = new Set(pasted.map((target) => target.levelId ?? target.viewKey))
  const head =
    levels.size > 1
      ? `Pasted on ${levels.size} levels.`
      : `Pasted on ${pasted.map((target) => target.sheet).join(', ')}.`
  return [head, ...plan.notes, ...plan.refusals.map((refusal) => refusal.reason)].join(' ')
}

// ── Helpers for Aligned to selected pages and real size ─────────────────────────────

/** A page-to-page transform by the grid (`pageGridTransform`). */
export interface PageGridTransform {
  /** Source page mm to target page mm. */
  transform: Transform2D
  /** Paper mm of the target per paper mm of the source. */
  scale: number
  rotationDeg: number
  residualMm: number | null
  quality: ViewTransform['quality']
  source: ViewTransform['source']
  /** The views it joins (`ViewFit`s of the fits index). */
  fromView: ViewFit
  toView: ViewFit
}

/** Each page's aligned views: one pass per list of fits, as a paste asks per sheet of a large set. */
const alignedViewsByPage = new WeakMap<readonly ViewFit[], Map<string, ViewFit[]>>()

const pageKey = (documentId: string, pageId: string) => `${documentId}|${pageId}`

/** The aligned views of a page, the largest first. */
function alignedViewsOnPage(
  nav: Pick<LevelNavigation, 'fits'>,
  ref: { documentId: string; pageId: string },
): readonly ViewFit[] {
  let pages = alignedViewsByPage.get(nav.fits.fits)
  if (!pages) {
    pages = new Map()
    for (const fit of nav.fits.fits) {
      if (!fit.transform) continue
      const key = pageKey(fit.documentId, fit.pageId)
      const list = pages.get(key)
      if (list) list.push(fit)
      else pages.set(key, [fit])
    }
    for (const list of pages.values()) list.sort((a, b) => boxArea(b.boxMm) - boxArea(a.boxMm))
    alignedViewsByPage.set(nav.fits.fits, pages)
  }
  return pages.get(pageKey(ref.documentId, ref.pageId)) ?? []
}

/**
 * The aligned views of `from`'s page in the order a grid paste tries them as its source: those
 * holding `from.point` (the smallest first), then the page's others (the largest first). Shared
 * with Copy takeoff's `viewAlignment`.
 */
export function sourceViewsAt(
  nav: Pick<LevelNavigation, 'fits'>,
  from: { documentId: string; pageId: string; point: Point2 },
): ViewFit[] {
  const onPage = alignedViewsOnPage(nav, from)
  const holding = onPage.filter((fit) => inBox(fit.boxMm, from.point)).reverse()
  return [...holding, ...onPage.filter((fit) => !holding.includes(fit))]
}

/**
 * The transform from `from`'s page to `to`'s by the grid (PL2, Aligned to selected pages; the
 * pages' real documents): the aligned view of `from`'s page holding `from.point` (the smallest;
 * else the largest of the page), onto the aligned view of `to`'s page that the point lands in (the
 * largest of those; else the largest of the page), through `viewTransformBetween` (a saved sheet
 * link first). Null when the pages have no views the fits join (the caller falls back to the
 * page corners).
 */
export function pageGridTransform(
  nav: Pick<LevelNavigation, 'fits' | 'links'>,
  from: { documentId: string; pageId: string; point: Point2 },
  to: { documentId: string; pageId: string },
): PageGridTransform | null {
  const targets = alignedViewsOnPage(nav, to)
  for (const fromView of sourceViewsAt(nav, from)) {
    const joined = targets.flatMap((toView) => {
      const between = viewTransformBetween(nav.fits, nav.links, fromView, toView)
      return between ? [{ toView, between }] : []
    })
    if (!joined.length) continue
    const landing = (entry: (typeof joined)[number]) =>
      inBox(entry.toView.boxMm, fitApply(entry.between.transform, from.point))
    const best = joined.find(landing) ?? joined[0]
    return {
      transform: fitToTransform2D(best.between.transform),
      scale: best.between.scale,
      rotationDeg: best.between.rotationDeg,
      residualMm: best.between.residualMm,
      quality: best.between.quality,
      source: best.between.source,
      fromView,
      toView: best.toView,
    }
  }
  return null
}

const fitApply = (t: FitTransform, p: Point2): Point2 => ({
  x: t[0] * p.x + t[2] * p.y + t[4],
  y: t[1] * p.x + t[3] * p.y + t[5],
})

/**
 * The real-size factor between two places (PL4, Place at cursor and Paste in place): the source's
 * real mm per paper mm over the target's (`scaleAt`: a scale region at the point, else the page
 * scale), so a paste scaled by it about the base point measures the same (2 from a 1/8" page onto
 * a 1/4" one). Null when either is uncalibrated; 1 within `COPY_TAKEOFF.scaleTolerance`.
 */
export function realSizeFactor(
  source: { document: Pick<PdfDocument, 'records'>; pageId: string; point: Point2 },
  target: { document: Pick<PdfDocument, 'records'>; pageId: string; point: Point2 },
): { factor: number; sourceRatio: number; targetRatio: number } | null {
  const a = scaleAt(source.document, source.pageId, source.point)
  const b = scaleAt(target.document, target.pageId, target.point)
  if (!a || !b) return null
  const raw = a.ratio / b.ratio
  return {
    factor: Math.abs(raw - 1) <= COPY_TAKEOFF.scaleTolerance ? 1 : raw,
    sourceRatio: a.ratio,
    targetRatio: b.ratio,
  }
}
