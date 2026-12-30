/**
 * Live overlays: another plan view drawn on a page's plan view through the grid fits
 * (`viewTransformBetween`: a saved sheet-to-sheet link first, else one view's fit followed by the
 * inverse of the other's), clipped to the view's box, under or over the page's content, in a tint
 * per source at an opacity, steady, flickering or swiped. Pure: which views show which sources,
 * through which transform, with which fit in words. The drawing is `live-overlay-layer.tsx` (page
 * tiles, LG15), the state `live-overlay-store.ts` (per app session, never saved: not markups, never
 * printed).
 *
 * - **Presets:** Discipline (the chosen discipline's plan of the level, `settings.discipline`; by
 *   default structural, and on a structural plan architectural; once "Discipline under"), Level
 *   below (the discipline's next different plan below, a ghost), Level above (OV2; once Next below
 *   and Next above), None.
 * - **Next available (LG19):** below and above pass over levels with no plan of the discipline and
 *   the levels a typical floor shown covers, to the nearest level with another plan; the levels
 *   passed over for want of a plan are told (`skipped`). A typical floor is at the level the
 *   navigation remembers (`inputs.focus`), else its lowest (below) or highest (above) level.
 * - **Which view of a level** (LG5): of the plans at the level in the discipline, an aligned one
 *   first, then one covering the target view's centre (through the fits), then the target's aspect
 *   (general where the target has none), then the finest scale.
 * - **Chosen sources** (`overlay_view { sources }`): the views named, on the one view named.
 * - **The fit is shown** on every overlay (`overlayFitText`): its residual, "poor" over 25 mm, so
 *   a poor fit looks poor.
 *
 * `pageFitBetween` gives Overlay Pages (LG9) the two pages' fit as its default alignment.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { OverlayColorPairPreference } from '../../shell/preferences/registry'
import type { PdfBox } from '../../integrations/pdf'
import { SET_DISCIPLINE_LABELS, isSetDiscipline } from '../../persistence/set-disciplines'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { normalizeDegrees } from '../../units/angle'
import type { LevelList, LevelView, ListedLevel } from '../drawing-index/level-list'
import { applySheetTransform } from '../project/sheet-links'
import {
  type FitTransform,
  type ViewFit,
  type ViewFitIndex,
  type ViewRef,
  type ViewTransform,
  viewToView,
  viewTransformBetween,
} from '../drawing-index/view-fits'
import type { PdfAlignedPageRef, PdfSimilarityTransform } from '../model/page-alignment'

export type LiveOverlayPreset = 'discipline' | 'level-below' | 'level-above' | 'none'
export type LiveOverlayPlacement = 'under' | 'over'
export type LiveOverlayCompare = 'steady' | 'flicker' | 'swipe'
/** Swipe's direction: `x` left to right (a vertical edge), `y` top to bottom (a horizontal one). */
export type LiveOverlaySwipeAxis = 'x' | 'y'

export const LIVE_OVERLAY_PRESETS: readonly LiveOverlayPreset[] = [
  'discipline',
  'level-below',
  'level-above',
  'none',
]

/** Adjustable values of the live overlays. */
export const LIVE_OVERLAY = Object.freeze({
  /** The Opacity choices of the Overlay menu. */
  opacities: Object.freeze([0.25, 0.5, 0.75, 1] as const),
  defaultOpacity: 0.5,
  /** Flicker: the overlay shown and hidden for this long each, ms. */
  flickerMs: 500,
  /** Tints per preset (`#rrggbb`): Overlay Pages' blue, green and red. */
  colors: Object.freeze({
    discipline: PDF_COMPARE.overlayColors[2],
    'level-below': PDF_COMPARE.overlayColors[1],
    'level-above': PDF_COMPARE.overlayColors[0],
  }),
  /** A chosen source's tint, by its place among the sources. */
  sourceColors: Object.freeze([
    PDF_COMPARE.overlayColors[2],
    PDF_COMPARE.overlayColors[1],
    PDF_COMPARE.overlayColors[0],
    '#FF8000',
  ] as const),
  /** Sources on one view at most (the plan: "another view (or two)"; the agent may name four). */
  maxSources: 4,
  /**
   * Other view…'s live preview: a row pointed at draws after this long, ms, so arrowing through a
   * list does not start a render per row.
   */
  previewDelayMs: 120,
})

/**
 * Where each preset draws by default: the other discipline and the level below under, above over;
 * a revision (Revision ▸, `./revision-overlay.ts`, OV3) under.
 */
export const PRESET_PLACEMENT: Readonly<
  Record<Exclude<LiveOverlayPreset, 'none'> | 'revision', LiveOverlayPlacement>
> = Object.freeze({
  discipline: 'under',
  'level-below': 'under',
  'level-above': 'over',
  revision: 'under',
})

// ── Colors ────────────────────────────────────

/** A color pair of Two colors (OC5): the preference `pdfMarkup.overlayColors`. */
export type OverlayColorPair = OverlayColorPairPreference

/**
 * The Overlay menu's Colors ▸ (OC1): a pair (Two colors: both sheets tinted and multiplied, a line
 * on both black), Black + color (the sheet shown as drawn, the other tinted) or Own colors (the
 * other sheet as drawn, its paper left out; the Tint check of before turned off).
 */
export type LiveOverlayColors = OverlayColorPair | 'black-color' | 'own'

/** How the colors draw: the look of a Colors ▸ choice. */
export type OverlayLook = 'two-colors' | 'black-color' | 'own'

/** Each pair's two colors (`#rrggbb`): they share no channel, so a line on both multiplies to black. */
export const OVERLAY_COLOR_PAIR_COLORS: Readonly<
  Record<OverlayColorPair, { label: string; thisSheet: string; other: string }>
> = Object.freeze({
  'red-green': { label: 'Red / green', thisSheet: '#00A000', other: '#FF0000' },
  'magenta-green': { label: 'Magenta / green', thisSheet: '#00A000', other: '#FF00FF' },
  'red-cyan': { label: 'Red / cyan', thisSheet: '#00A0C0', other: '#FF0000' },
})

/** Colors ▸'s rows in menu order, with what each says (the menu's right-hand words). */
export const OVERLAY_COLOR_CHOICES: readonly {
  id: LiveOverlayColors
  label: string
  description: string
}[] = [
  { id: 'red-green', label: 'Red / green', description: 'This sheet green, other red' },
  { id: 'magenta-green', label: 'Magenta / green', description: 'This sheet green, other magenta' },
  { id: 'red-cyan', label: 'Red / cyan', description: 'This sheet cyan, other red' },
  { id: 'black-color', label: 'Black + color', description: 'This sheet as drawn, other in color' },
  { id: 'own', label: 'Own colors', description: 'The other sheet as drawn, paper left out' },
]

/** Why Two colors is greyed with several sources on a view. */
export const TWO_COLORS_ONE_SOURCE = 'Two colors compares one sheet with one other'

export const isOverlayColorPair = (value: LiveOverlayColors | null): value is OverlayColorPair =>
  value === 'red-green' || value === 'magenta-green' || value === 'red-cyan'

/** Which overlay draws: a revision's (Two colors by default) or a live one (Black + color). */
export type OverlayKind = 'revision' | 'live'

/** The colors in force for one overlay (`overlayColorsOf`). */
export interface OverlayColorsInForce {
  /** Colors ▸'s row checked. */
  choice: LiveOverlayColors
  look: OverlayLook
  /** The pair Two colors uses (the chosen one, else the preference), and Black + color's other. */
  pair: OverlayColorPair
  /** The sheet shown's tint (drawn as a Lighten: its ink takes the color), or null: as drawn. */
  page: string | null
  /**
   * The tint of every source, or null: each its own (Own colors, or several sources in
   * `LIVE_OVERLAY.sourceColors`).
   */
  other: string | null
  /** The overlay multiplies onto what lies under it (Two colors), else alpha blending. */
  multiply: boolean
  /** The opacity in force: the chosen one, else 100 % in Two colors and 50 % otherwise. */
  opacity: number
  /** Why Two colors is greyed (several sources), or null. */
  twoColorsReason: string | null
}

/**
 * The colors of an overlay of `kind` with `sources` sources on a view (OC1): the chosen Colors ▸
 * row, else Two colors in `pair` for a revision and Black + color otherwise; Two colors falls back
 * to Black + color with more than one source. Black + color's other sheet is the pair's other
 * color (open question 1 as recommended), several sources keep their own tints.
 */
export function overlayColorsOf(
  settings: Pick<LiveOverlaySettings, 'colors' | 'opacity'>,
  input: { kind: OverlayKind; sources: number; pair: OverlayColorPair },
): OverlayColorsInForce {
  const several = input.sources > 1
  const wanted = settings.colors ?? (input.kind === 'revision' ? input.pair : 'black-color')
  const choice: LiveOverlayColors = several && isOverlayColorPair(wanted) ? 'black-color' : wanted
  const pair = isOverlayColorPair(choice) ? choice : input.pair
  const look: OverlayLook = isOverlayColorPair(choice) ? 'two-colors' : choice
  const colors = OVERLAY_COLOR_PAIR_COLORS[pair]
  return {
    choice,
    look,
    pair,
    page: look === 'two-colors' ? colors.thisSheet : null,
    other: look === 'own' || several ? null : colors.other,
    multiply: look === 'two-colors',
    opacity: settings.opacity ?? (look === 'two-colors' ? 1 : LIVE_OVERLAY.defaultOpacity),
    twoColorsReason: several ? TWO_COLORS_ONE_SOURCE : null,
  }
}

/** The most sources on one view of a live overlay: chosen sources' count, else one. */
export const liveOverlaySourceCount = (state: LiveOverlayState): number =>
  state.custom ? Math.min(state.custom.sources.length, LIVE_OVERLAY.maxSources) : 1

/**
 * `views` with each source in the colors in force (`colors.other`, when one tint covers them all);
 * the same array when nothing changes.
 */
export function colorOverlayViews(
  views: readonly LiveOverlayView[],
  colors: Pick<OverlayColorsInForce, 'other'>,
): readonly LiveOverlayView[] {
  const other = colors.other
  if (!other || views.every((view) => view.sources.every((source) => source.color === other)))
    return views
  return views.map((view) => ({
    ...view,
    sources: view.sources.map((source) => ({ ...source, color: other })),
  }))
}

/** `colorOverlayViews` over a pane's views by page id. */
export function colorOverlayPages(
  pages: ReadonlyMap<string, readonly LiveOverlayView[]>,
  colors: Pick<OverlayColorsInForce, 'other'>,
): ReadonlyMap<string, readonly LiveOverlayView[]> {
  let changed = false
  const out = new Map<string, readonly LiveOverlayView[]>()
  for (const [pageId, views] of pages) {
    const colored = colorOverlayViews(views, colors)
    if (colored !== views) changed = true
    out.set(pageId, colored)
  }
  return changed ? out : pages
}

/** How the overlays look, whichever preset. */
export interface LiveOverlaySettings {
  preset: LiveOverlayPreset
  /** Null: the preset's own (`PRESET_PLACEMENT`). */
  placement: LiveOverlayPlacement | null
  /** Null: the look's own (`overlayColorsOf`: 100 % in Two colors, else 50 %). */
  opacity: number | null
  /**
   * Colors ▸ (OC1): null until chosen, the overlay kind's default (Two colors for a revision,
   * Black + color else); a choice holds for the session.
   */
  colors: LiveOverlayColors | null
  compare: LiveOverlayCompare
  /** Swipe: the share of the view box the overlay covers, from its left or its top (`swipeAxis`). */
  swipe: number
  swipeAxis: LiveOverlaySwipeAxis
  /**
   * Discipline ▸: the discipline drawn (LG19); null or the target's own: the default, structural
   * (architectural on a structural plan).
   */
  discipline?: string | null
}

/** Sources chosen for one view (`overlay_view { sources }`), over the preset. */
export interface LiveOverlayCustom {
  target: ViewRef
  sources: ViewRef[]
}

export interface LiveOverlayState {
  settings: LiveOverlaySettings
  custom: LiveOverlayCustom | null
}

export const DEFAULT_LIVE_OVERLAY: LiveOverlayState = Object.freeze({
  settings: Object.freeze({
    preset: 'none',
    placement: null,
    opacity: null,
    colors: null,
    compare: 'steady',
    swipe: 0.5,
    swipeAxis: 'x',
    discipline: null,
  }),
  custom: null,
}) as LiveOverlayState

/** The overlays are on: a preset other than None, or chosen sources. */
export const liveOverlayOn = (state: LiveOverlayState): boolean =>
  state.custom !== null || state.settings.preset !== 'none'

/** The placement in force: the chosen one, else the preset's (chosen sources: under). */
export function placementOf(state: LiveOverlayState): LiveOverlayPlacement {
  if (state.settings.placement) return state.settings.placement
  const preset = state.settings.preset
  return state.custom || preset === 'none' ? 'under' : PRESET_PLACEMENT[preset]
}

/**
 * The preset's name on the Overlay button ("Structural", "Level below"; OV1, OV2): `discipline`
 * the discipline in force, else "Discipline". Placement alone says under or over.
 */
export function presetLabel(preset: LiveOverlayPreset, discipline?: string | null): string {
  switch (preset) {
    case 'discipline':
      return discipline ? disciplineName(discipline) : 'Discipline'
    case 'level-below':
      return 'Level below'
    case 'level-above':
      return 'Level above'
    case 'none':
      return 'None'
  }
}

/** A discipline's name ("Structural"); the value itself when not on the list. */
const disciplineName = (discipline: string) =>
  isSetDiscipline(discipline) ? SET_DISCIPLINE_LABELS[discipline] : discipline

/** Discipline ▸'s discipline on a plan of `target` (see `LiveOverlaySettings.discipline`). */
export function underDiscipline(
  settings: Pick<LiveOverlaySettings, 'discipline'>,
  target: string | null,
): string {
  const chosen = settings.discipline
  if (chosen && chosen !== target) return chosen
  return target === 'structural' ? 'architectural' : 'structural'
}

/** The fit of an overlay in words: "fit 12 mm", "fit 80 mm · poor", "fit not checked", "linked". */
export function overlayFitText(
  transform: Pick<ViewTransform, 'residualMm' | 'quality' | 'source'>,
) {
  const residual =
    transform.residualMm === null ? 'not checked' : `${Math.round(transform.residualMm)} mm`
  const head = transform.source === 'link' ? 'linked' : 'fit'
  return `${head} ${residual}${transform.quality === 'poor' ? ' · poor' : ''}`
}

/** One source drawn on a view. */
export interface LiveOverlaySource extends ViewRef {
  pageId: string
  sheetNumber: string | null
  title: string | null
  discipline: string | null
  levelName: string | null
  /** `#rrggbb`. */
  color: string
  /** Page mm of the source to page mm of the target view. */
  transform: FitTransform
  /** Paper of the target per paper of the source. */
  scale: number
  residualMm: number | null
  quality: ViewFit['quality']
  via: ViewTransform['source']
  /** The fit in words (`overlayFitText`). */
  fit: string
}

/** A plan view of the shown PDF with what is drawn on it. */
export interface LiveOverlayView extends ViewRef {
  pageId: string
  sheetNumber: string | null
  title: string | null
  /** The view's box, page mm: the overlay's clip. */
  boxMm: PdfBox
  discipline: string | null
  levelName: string | null
  sources: LiveOverlaySource[]
  /** Why no source is drawn (no level below, unaligned), or null. */
  note: string | null
  /** The levels passed over for want of a plan ("No structural plan at LEVEL 19; showing LEVEL 18."). */
  skipped: string | null
}

/** What the overlays are read from: the level list, the fits and links. */
export interface LiveOverlayInputs {
  list: LevelList
  fits: ViewFitIndex
  links: readonly SetSheetToSheetLink[]
  /** The view the navigation shows and the level it is at (a typical floor's, LG19), or null. */
  focus?: { viewKey: string; levelId: string } | null
}

const disciplineLabel = (discipline: string | null) =>
  discipline && isSetDiscipline(discipline)
    ? SET_DISCIPLINE_LABELS[discipline].toLowerCase()
    : 'plan'

const viewName = (view: Pick<LevelView, 'sheetNumber' | 'view'>) =>
  [view.sheetNumber, view.view.title].filter(Boolean).join(' ') || view.view.id

const levelOfView = (list: LevelList, view: LevelView | undefined): ListedLevel | null =>
  (view?.levelId && list.levels.find((level) => level.id === view.levelId)) || null

const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
const inBox = (box: PdfBox, p: { x: number; y: number }) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/**
 * The view of `candidates` drawn on `target` (see the file comment): aligned first, then covering
 * the target's centre, then the target's aspect, then the finest scale; null when none.
 */
export function pickOverlaySource(
  candidates: readonly LevelView[],
  target: LevelView,
  fits: ViewFitIndex,
): LevelView | null {
  const targetFit = fits.fit(target.documentId, target.view.entryId)
  const wantedAspect = target.aspect ?? 'general'
  const scored = candidates
    .filter((view) => view.key !== target.key && view.view.planType !== 'key')
    .map((view) => {
      const fit = fits.fit(view.documentId, view.view.entryId)
      const aligned = !!fit?.transform
      const between = targetFit && fit ? viewToView(targetFit, fit) : null
      const covers = between
        ? inBox(view.view.boxMm, applySheetTransform(between.transform, centre(target.view.boxMm)))
        : false
      const aspect = (view.aspect ?? 'general') === wantedAspect
      const ratio = fit?.expectedScale ?? fit?.scale ?? Number.POSITIVE_INFINITY
      return { view, rank: [aligned ? 0 : 1, covers ? 0 : 1, aspect ? 0 : 1, ratio] }
    })
  scored.sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++)
      if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i]
    return a.view.key < b.view.key ? -1 : a.view.key > b.view.key ? 1 : 0
  })
  return scored[0]?.view ?? null
}

/** The source of `view` drawn on `target` through `transform`. */
function sourceOf(
  list: LevelList,
  view: LevelView | null,
  ref: ViewRef,
  fit: ViewFit | undefined,
  transform: ViewTransform,
  color: string,
): LiveOverlaySource {
  return {
    documentId: ref.documentId,
    viewId: ref.viewId,
    pageId: fit?.pageId ?? view?.pageId ?? '',
    sheetNumber: fit?.sheetNumber ?? view?.sheetNumber ?? null,
    title: fit?.title ?? view?.view.title ?? null,
    discipline: view?.discipline ?? null,
    levelName: levelOfView(list, view ?? undefined)?.name ?? null,
    color,
    transform: transform.transform,
    scale: transform.scale,
    residualMm: transform.residualMm,
    quality: transform.quality,
    via: transform.source,
    fit: overlayFitText(transform),
  }
}

/**
 * The level `target` is at for the overlays: the navigation's remembered level where it names this
 * view (LG19); else a typical floor's lowest level (`below` false: its highest, for Level above).
 */
function targetLevel(
  inputs: LiveOverlayInputs,
  target: LevelView,
  preset: LiveOverlayPreset,
): ListedLevel | null {
  const { list, focus } = inputs
  const ids = target.levelIds.length ? target.levelIds : target.levelId ? [target.levelId] : []
  const id =
    focus && focus.viewKey === target.key && ids.includes(focus.levelId)
      ? focus.levelId
      : preset === 'level-above'
        ? ids[ids.length - 1]
        : ids[0]
  return (id && list.levels.find((level) => level.id === id)) || null
}

/** What a preset draws on `target` at `level`: its candidates, why none, the levels passed over. */
export interface PresetCandidates {
  views: LevelView[]
  /** The level the candidates are at, or null. */
  level: ListedLevel | null
  none: string
  skipped: string | null
}

/** The candidates of a preset for `target` at `level`, or why there are none (see the file comment). */
export function presetCandidates(
  list: LevelList,
  preset: Exclude<LiveOverlayPreset, 'none'>,
  target: LevelView,
  level: ListedLevel,
  settings: Pick<LiveOverlaySettings, 'discipline'> = {},
): PresetCandidates {
  const plans = (each: ListedLevel, discipline: string | null) =>
    each.views.filter((view) => view.discipline === discipline && view.key !== target.key)
  if (preset === 'discipline') {
    const other = underDiscipline(settings, target.discipline)
    return {
      views: plans(level, other),
      level,
      none: `No ${disciplineLabel(other)} plan at ${level.name}.`,
      skipped: null,
    }
  }
  const step = preset === 'level-below' ? -1 : 1
  const where = preset === 'level-below' ? 'below' : 'above'
  const passed: string[] = []
  for (let order = level.order + step; order >= 0 && order < list.levels.length; order += step) {
    const next = list.levels[order]
    const views = plans(next, target.discipline)
    if (views.length)
      return {
        views,
        level: next,
        none: '',
        skipped: passed.length
          ? `No ${disciplineLabel(target.discipline)} plan at ${passed.join(', ')}; showing ${next.name}.`
          : null,
      }
    // The levels a typical floor shown covers are no gap.
    if (!target.levelIds.includes(next.id)) passed.push(next.name)
  }
  return {
    views: [],
    level: null,
    none: passed.length
      ? `No ${disciplineLabel(target.discipline)} plan ${where} ${level.name}.`
      : `No level ${where} ${level.name}.`,
    skipped: null,
  }
}

/**
 * The plan views shown: of one PDF (its id), or of a tab's pages, each page on its real document
 * (on a project's sheets tab, `pageDocumentOf(store, pageId) === documentId`).
 */
export type LiveOverlayShown = string | ((documentId: string, pageId: string) => boolean)

/**
 * Every plan view `shown` (a PDF's, a tab's pages') with what the overlays draw on it (see the
 * file comment): the preset's source of each view at a level, or, with chosen sources, those on
 * the one view. Empty while the overlays are off.
 */
export function liveOverlayViews(
  inputs: LiveOverlayInputs,
  state: LiveOverlayState,
  shown: LiveOverlayShown,
): LiveOverlayView[] {
  if (!liveOverlayOn(state)) return []
  const { list, fits, links } = inputs
  const preset = state.settings.preset
  const isShown = typeof shown === 'string' ? (documentId: string) => documentId === shown : shown
  const out: LiveOverlayView[] = []
  for (const fit of fits.fits) {
    if (!isShown(fit.documentId, fit.pageId)) continue
    const custom = state.custom
    if (
      custom &&
      (custom.target.documentId !== fit.documentId || custom.target.viewId !== fit.viewId)
    )
      continue
    const view = list.view(fit.documentId, fit.viewId)
    const level = view ? targetLevel(inputs, view, preset) : null
    const base = {
      documentId: fit.documentId,
      viewId: fit.viewId,
      pageId: fit.pageId,
      sheetNumber: fit.sheetNumber,
      title: fit.title,
      boxMm: fit.boxMm,
      discipline: view?.discipline ?? null,
      levelName: level?.name ?? null,
    }
    const sources: LiveOverlaySource[] = []
    let note: string | null = null
    let skipped: string | null = null
    if (custom) {
      custom.sources.slice(0, LIVE_OVERLAY.maxSources).forEach((ref, index) => {
        const transform = viewTransformBetween(fits, links, ref, fit)
        const sourceFit = fits.fit(ref.documentId, ref.viewId)
        if (!transform) {
          note = `${sourceFit?.sheetNumber ?? ref.viewId} is unaligned: Pick fit… in the Drawing index.`
          return
        }
        const color = LIVE_OVERLAY.sourceColors[index % LIVE_OVERLAY.sourceColors.length]
        sources.push(
          sourceOf(
            list,
            list.view(ref.documentId, ref.viewId) ?? null,
            ref,
            sourceFit,
            transform,
            color,
          ),
        )
      })
    } else if (preset !== 'none') {
      if (!view || !level) note = `${base.sheetNumber ?? 'This view'} has no level.`
      else if (!fit.transform)
        note = `${viewName(view)} is unaligned: Pick fit… in the Drawing index.`
      else {
        const candidates = presetCandidates(list, preset, view, level, state.settings)
        const { views, none } = candidates
        skipped = candidates.skipped
        const chosen = pickOverlaySource(views, view, fits)
        const ref = chosen && { documentId: chosen.documentId, viewId: chosen.view.entryId }
        const transform = ref && viewTransformBetween(fits, links, ref, fit)
        if (!chosen || !ref) note = none
        else if (!transform)
          note = `${viewName(chosen)} is unaligned: Pick fit… in the Drawing index.`
        else
          sources.push(
            sourceOf(
              list,
              chosen,
              ref,
              fits.fit(ref.documentId, ref.viewId),
              transform,
              LIVE_OVERLAY.colors[preset],
            ),
          )
      }
    }
    out.push({ ...base, sources, note, skipped })
  }
  return out
}

/**
 * Why nothing is drawn on the page in view with an overlay on, or null when something is: the first
 * of its views' notes (unaligned, no level below).
 */
export function overlayUnavailable(views: readonly LiveOverlayView[]): string | null {
  if (views.some((view) => view.sources.length)) return null
  return views.find((view) => view.note)?.note ?? 'No plan view on this page'
}

/** One choice of the Overlay menu's presets for the view in focus: what it would draw. */
export interface OverlayPresetChoice {
  /** "S-119 · LEVEL 19", or null with no such view. */
  target: string | null
  /** Why nothing would show (none there, or `target` does not line up), or null. */
  reason: string | null
}

/** Discipline ▸'s choices: each discipline with a plan at the focus view's level. */
export interface OverlayDisciplineChoice {
  discipline: string
  label: string
  /** "S-104" (the sheet it would draw), or null. */
  target: string | null
  /** Why `target` would show nothing (it does not line up), or null. */
  reason: string | null
}

/** What the Overlay menu offers for `target` (the view the navigation shows), LG19. */
export interface OverlayChoices {
  below: OverlayPresetChoice
  above: OverlayPresetChoice
  /** Discipline ▸'s disciplines (not the target's own), in the set's discipline order. */
  disciplines: OverlayDisciplineChoice[]
  /** The discipline Discipline ▸ draws by default (`underDiscipline`). */
  defaultDiscipline: string
}

/** The Overlay menu's choices for `target` (see `OverlayChoices`). */
export function overlayChoices(
  inputs: LiveOverlayInputs,
  target: LevelView,
  settings: Pick<LiveOverlaySettings, 'discipline'>,
): OverlayChoices {
  // Level ▸'s rows (OV2): the sheet, then the level.
  const name = (level: ListedLevel | null, view: LevelView | null) =>
    level ? [view?.sheetNumber, level.name].filter(Boolean).join(' · ') : null
  // A choice with no fit between the two views would draw nothing: the row says so before a click.
  const toTarget = { documentId: target.documentId, viewId: target.view.entryId }
  const misaligned = (view: LevelView) =>
    viewTransformBetween(
      inputs.fits,
      inputs.links,
      { documentId: view.documentId, viewId: view.view.entryId },
      toTarget,
    )
      ? null
      : `${viewName(view)} does not line up with ${viewName(target)}: Pick fit… in the Drawing index.`
  const step = (preset: 'level-below' | 'level-above'): OverlayPresetChoice => {
    const level = targetLevel(inputs, target, preset)
    if (!level) return { target: null, reason: 'This view has no level.' }
    const found = presetCandidates(inputs.list, preset, target, level, settings)
    const view = pickOverlaySource(found.views, target, inputs.fits)
    return view
      ? { target: name(found.level, view), reason: misaligned(view) }
      : { target: null, reason: found.none }
  }
  const level = targetLevel(inputs, target, 'discipline')
  const order = Object.keys(SET_DISCIPLINE_LABELS)
  const at = new Map<string, LevelView[]>()
  for (const view of level?.views ?? [])
    if (view.discipline && view.discipline !== target.discipline && view.key !== target.key)
      at.set(view.discipline, [...(at.get(view.discipline) ?? []), view])
  const disciplines = [...at.entries()]
    .sort(
      ([a], [b]) =>
        (order.indexOf(a) + 1 || order.length + 1) - (order.indexOf(b) + 1 || order.length + 1),
    )
    .map(([discipline, views]) => {
      const view = pickOverlaySource(views, target, inputs.fits)
      return {
        discipline,
        label: disciplineName(discipline),
        target: view?.sheetNumber ?? null,
        reason: view ? misaligned(view) : null,
      }
    })
  return {
    below: step('level-below'),
    above: step('level-above'),
    disciplines,
    defaultDiscipline: underDiscipline({}, target.discipline),
  }
}

/** "S-104 LEVEL 4 FRAMING PLAN · fit 12 mm": a source's label on the page and in the menu. */
export const overlaySourceLabel = (source: LiveOverlaySource): string =>
  `${[source.sheetNumber, source.title].filter(Boolean).join(' ') || source.viewId} · ${source.fit}`

// ── Overlay Pages (LG9) ──────────────────────────────────────────────────────────────────────

/** A page-to-page alignment from the grid fits, for Overlay Pages' default. */
export interface PageFit {
  /** Page mm of the older page to page mm of the newer (`PdfPageAlignment`'s direction). */
  transform: PdfSimilarityTransform
  residualMm: number | null
  quality: ViewFit['quality']
  /** "Grid fit 12 mm", "Sheet link (linked 4 mm)" (`overlayFitText`). */
  text: string
}

/** The affine of a view transform (a similarity: no mirror) as a similarity transform. */
export function similarityOfFit(transform: FitTransform): PdfSimilarityTransform {
  const [a, b, , , e, f] = transform
  return {
    scale: Math.hypot(a, b),
    rotationDeg: normalizeDegrees((Math.atan2(b, a) * 180) / Math.PI),
    translateMm: { x: e, y: f },
  }
}

const boxArea = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

/**
 * The fit of page `older` onto page `newer` (Overlay Pages' default alignment, LG9): of the two
 * pages' aligned plan views, the largest on each page that the fits (or a saved link) join; null
 * when no pair is joined.
 */
export function pageFitBetween(
  fits: ViewFitIndex,
  links: readonly SetSheetToSheetLink[],
  older: PdfAlignedPageRef,
  newer: PdfAlignedPageRef,
): PageFit | null {
  const onPage = (ref: PdfAlignedPageRef) =>
    fits.fits
      .filter((fit) => fit.documentId === ref.documentId && fit.pageId === ref.pageId)
      .sort((a, b) => boxArea(b.boxMm) - boxArea(a.boxMm))
  for (const from of onPage(older))
    for (const to of onPage(newer)) {
      const between = viewTransformBetween(fits, links, from, to)
      if (!between) continue
      const fit = overlayFitText(between)
      return {
        transform: similarityOfFit(between.transform),
        residualMm: between.residualMm,
        quality: between.quality,
        text: between.source === 'link' ? `Sheet link (${fit})` : `Grid ${fit}`,
      }
    }
  return null
}

/** Overlay Pages' look-up of a pair's grid fit (`pageFitBetween` over the app's index). */
export type PageFitLookup = (older: PdfAlignedPageRef, newer: PdfAlignedPageRef) => PageFit | null

// ── The legend ─────────────────────────────────

/** One row of the overlay's legend: the color drawn (null: as drawn, no one color) and its words. */
export interface OverlayLegendRow {
  color: string | null
  label: string
}

/** What the overlay's legend lists (`overlayLegend`). */
export interface OverlayLegendContent {
  /** "Overlay: Level below", "Overlay: Rev 2", "Overlay: 2 views". */
  title: string
  rows: OverlayLegendRow[]
  /** "Markups are darkened by the overlay" (Two colors placed over the markups). */
  note?: string
}

/** The revisions of a revision overlay, as the legend names them (`RevisionOverlayModel`). */
export interface OverlayLegendRevisions {
  /** The revision shown: "Rev 3". */
  shown: string
  /** The revision overlaid: "Rev 2". */
  overlaid: string
  /** The overlaid revision is the newer one (OC4: Added and Removed swap). */
  overlaidNewer: boolean
}

/** The black of a line on both sheets in Two colors, and of the sheet shown in Black + color. */
const LEGEND_BLACK = '#000000'

/** The note of Two colors placed over the markups (Placement). */
export const OVERLAY_LEGEND_OVER_NOTE = 'Markups are darkened by the overlay'

/** A sheet as the legend names it: "S2.B8A · LEVEL B8". */
const legendSheetName = (sheet: Pick<LiveOverlayView, 'sheetNumber' | 'title' | 'levelName'>) =>
  [sheet.sheetNumber ?? sheet.title ?? 'Other sheet', sheet.levelName]
    .filter((part): part is string => !!part)
    .join(' · ')

/** A source's fit as the legend shows it: only when measured, a poor one marked ⚠ (OC3). */
function legendFit(source: Pick<LiveOverlaySource, 'residualMm' | 'quality'>): string | null {
  if (source.quality === 'poor') return 'poor fit ⚠'
  return source.residualMm === null ? null : `fit ${Math.round(source.residualMm)} mm`
}

/** The sources of `views`, each once (by document and view), in the order drawn. */
function legendSources(views: readonly LiveOverlayView[]): LiveOverlaySource[] {
  const seen = new Set<string>()
  const out: LiveOverlaySource[] = []
  for (const view of views)
    for (const source of view.sources) {
      const key = `${source.documentId}\u0000${source.viewId}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(source)
    }
  return out
}

/**
 * The live overlay legend's title (OC3): the preset as the Overlay button names it (`presetLabel`,
 * the discipline in force on the page's view), or the count of chosen sources ("2 views").
 */
export function liveOverlayLegendTitle(
  state: LiveOverlayState,
  views: readonly LiveOverlayView[],
): string {
  if (state.custom) {
    const count = legendSources(views).length || state.custom.sources.length
    return `Overlay: ${count === 1 ? '1 view' : `${count} views`}`
  }
  const preset = state.settings.preset
  const under =
    preset === 'discipline' ? underDiscipline(state.settings, views[0]?.discipline ?? null) : null
  return `Overlay: ${presetLabel(preset, under)}`
}

/**
 * What the overlay's legend lists for the views on the page in view, pure: null with nothing
 * overlaid there.
 *
 * - **A revision in Two colors** says what changed, naming the revisions: with the newer one
 *   shown, its color (this sheet) is "Added in <shown>" and the other "Removed (only in
 *   <overlaid>)"; an older one shown with a newer one on it swaps the words, not the colors (OC4).
 *   Black is "Unchanged".
 * - **A level, a discipline or other views in Two colors** name the sheets: "Only on <this sheet>
 *   (this sheet)", "Only on <sheet · level>" per source, "On both" in black.
 * - **Black + color**: black is this sheet, whatever lies under it (no "On both"), and each source
 *   in its color with its fit when measured, a poor one marked ⚠.
 * - **Own colors**: this sheet as drawn, each source "in its own colors" (no one color: null).
 *
 * The swatches are the colors drawn (`colors`, the pair chosen). Two colors placed over the
 * markups notes that they are darkened by it.
 */
export function overlayLegend(input: {
  /** The overlaid views on the page in view (with their sources colored as drawn). */
  views: readonly LiveOverlayView[]
  colors: Pick<OverlayColorsInForce, 'look' | 'page' | 'other'>
  placement: LiveOverlayPlacement
  /** The legend's title (`liveOverlayLegendTitle`, or "Overlay: Rev 2"). */
  title: string
  /** A revision overlay's revisions, or null: a live overlay. */
  revision?: OverlayLegendRevisions | null
}): OverlayLegendContent | null {
  const { views, colors, title } = input
  const sources = legendSources(views)
  if (!sources.length) return null
  const revision = input.revision ?? null
  const thisSheet = revision
    ? revision.shown
    : (views.find((view) => view.sheetNumber)?.sheetNumber ?? 'This sheet')
  const sourceName = (source: LiveOverlaySource) =>
    revision ? revision.overlaid : legendSheetName(source)
  const rows: OverlayLegendRow[] = []
  if (colors.look === 'two-colors') {
    const page = colors.page ?? LEGEND_BLACK
    if (revision) {
      const other = colors.other ?? sources[0].color
      const [newer, older] = revision.overlaidNewer
        ? [
            { color: other, name: revision.overlaid },
            { color: page, name: revision.shown },
          ]
        : [
            { color: page, name: revision.shown },
            { color: other, name: revision.overlaid },
          ]
      rows.push(
        { color: newer.color, label: `Added in ${newer.name}` },
        { color: older.color, label: `Removed (only in ${older.name})` },
      )
      rows.push({ color: LEGEND_BLACK, label: 'Unchanged' })
    } else {
      rows.push({ color: page, label: `Only on ${thisSheet} (this sheet)` })
      for (const source of sources)
        rows.push({ color: colors.other ?? source.color, label: `Only on ${sourceName(source)}` })
      rows.push({ color: LEGEND_BLACK, label: 'On both' })
    }
  } else if (colors.look === 'black-color') {
    rows.push({ color: LEGEND_BLACK, label: `${thisSheet} (this sheet)` })
    for (const source of sources) {
      const fit = revision ? null : legendFit(source)
      rows.push({
        color: colors.other ?? source.color,
        label: [sourceName(source), fit].filter(Boolean).join(' · '),
      })
    }
  } else {
    rows.push({ color: null, label: `${thisSheet} (this sheet) as drawn` })
    for (const source of sources)
      rows.push({ color: null, label: `${sourceName(source)} in its own colors` })
  }
  return {
    title,
    rows,
    ...(colors.look === 'two-colors' && input.placement === 'over'
      ? { note: OVERLAY_LEGEND_OVER_NOTE }
      : {}),
  }
}
