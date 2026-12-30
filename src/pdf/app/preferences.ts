/**
 * The PDF app frame's own local preferences: which side panels are open, their widths, the units
 * lengths are shown in, View › Show › Scale regions (version 2) and the Tool Chest. Stored per
 * browser; anything invalid falls back field by field; earlier versions are read with the new
 * fields at their defaults. Version 3 drops the Markups List dock (Markups List as a tile, L1): a
 * version 2 entry with the dock open opens the list in the bottom strip once
 * (`markupsListDockWasOpen`). Version 4 adds the sidebar sections' open state and weights (sidebar
 * split sections plan, S4: per browser, not per document); version 5 (October 13) replaces the
 * weights with each section's own height, kept while collapsed: a version 4 entry keeps its open
 * states and drops its weights; earlier versions read with every section open at its default.
 * Version 6 (item views plan) adds the view chosen per section (`itemViews`: Compact list, List or
 * Icons and a size, keyed by section id); earlier versions read with every section at its default
 * view (Show thumbnails and Thumbnail size were never saved). View › Highlight form fields is read
 * in any version when present, on by default, as the Tool Chest's state is. Version 7 (PDF
 * Navigator plan) adds the navigator (`navigator`: the overlay on the page tile on or off, its
 * corner or place in the tile, its size, Show markups and Hide when the page fits; one for every
 * tile, N11) and the Navigator sidebar section, last and closed by default (N12); earlier versions
 * read with the navigator at its defaults. Version 8 (sidebar customize plan) adds the sections the
 * user hid (`sidebarHidden`) and their order (`sidebarOrder`); earlier versions read with every
 * section shown in the default order.
 *
 * The units are a preference since the preferences delivery: read and written through the
 * registry's `units.pdfLengths`; the frame's own `units` field is read once by the move and no
 * longer written (`restorePdfFramePreferences` still reads it from a stored value). The other
 * fields stay device values (UP17).
 */
import { clamp, clamp01 } from '../../units/numbers'
import type { NavigatorCorner, NavigatorSize } from '../view/navigator'
import {
  isItemViewMode,
  isItemViewSize,
  type ItemViewChoice,
} from '../../ui/components/item-view-model'
import { preferenceStoreFor } from '../../shell/preference-store-for'
import { readJson, writeJson } from '../../shell/preference-values'
import { parseSectionStates, type SectionState } from '../../ui/section-state'
import type { PdfDisplayUnits } from './format'

export const PDF_FRAME_PREFERENCE_KEY = 'auxx-pdf-frame'
export const PDF_FRAME_PREFERENCE_VERSION = 8

/** The sidebar's sections (sidebar split sections plan, "Which sections take part"). */
export const PDF_SIDEBAR_SECTION_IDS = Object.freeze([
  'set',
  'setNotes',
  // The set's edge rules (region symbols): hidden by default.
  'setEdges',
  'setSearch',
  'text',
  // Visual Search: beside Search.
  'visualSearch',
  'compare',
  'pages',
  'bookmarks',
  'pdfLayers',
  'markupLayers',
  'formFields',
  'takeoff',
  'categories',
  'zones',
  'checklist',
  'toolChest',
  // A board tab's own sections: kept apart from the PDF's, so opening one on a board opens nothing
  // on a PDF. Before Recent, as a board tab draws them, so one order serves both tabs (sidebar
  // customize plan, C8).
  'boardReferences',
  'boardSources',
  'boardContents',
  'boardRelated',
  'recent',
  // The PDF Navigator (version 7, N12): last, closed by default.
  'navigator',
  'boardNavigator',
] as const)
export type PdfSidebarSectionId = (typeof PDF_SIDEBAR_SECTION_IDS)[number]

/**
 * The sections that start open while nothing is saved for them (all others start collapsed): the
 * Project, Pages and Takeoff, and the search hits, shown only while searching.
 */
export const PDF_SIDEBAR_SECTIONS_OPEN_BY_DEFAULT: ReadonlySet<PdfSidebarSectionId> = new Set([
  'set',
  'pages',
  'takeoff',
  'text',
  'setSearch',
])

/**
 * The sections that can never be hidden (sidebar customize plan, C7): the search hits, shown only
 * while searching.
 */
export const PDF_SIDEBAR_SECTIONS_ALWAYS_SHOWN: ReadonlySet<PdfSidebarSectionId> = new Set([
  'text',
  'setSearch',
])

/** Whether section `id` can be hidden (C7). */
export const pdfSidebarSectionHideable = (id: PdfSidebarSectionId): boolean =>
  !PDF_SIDEBAR_SECTIONS_ALWAYS_SHOWN.has(id)

/**
 * Every section in the order shown (C8): the saved order, with each section missing from it (new
 * in a later version, or none saved) after the one before it in `PDF_SIDEBAR_SECTION_IDS` (first
 * when none is before it). The same array as `saved` when that is complete.
 */
export function pdfSidebarOrder(
  saved: readonly PdfSidebarSectionId[],
): readonly PdfSidebarSectionId[] {
  if (saved.length === PDF_SIDEBAR_SECTION_IDS.length) return saved
  const order = [...saved]
  PDF_SIDEBAR_SECTION_IDS.forEach((id, index) => {
    if (order.includes(id)) return
    const before = index > 0 ? order.indexOf(PDF_SIDEBAR_SECTION_IDS[index - 1]) : -1
    order.splice(before + 1, 0, id)
  })
  return order
}

/** Whether section `id` is open while nothing (valid) is saved for it. */
export const pdfSidebarSectionDefaultOpen = (id: PdfSidebarSectionId): boolean =>
  PDF_SIDEBAR_SECTIONS_OPEN_BY_DEFAULT.has(id)

/**
 * A sidebar section's saved state: open, and the body height the user gave it with its divider
 * (CSS px; missing: its content up to the section's default rows).
 */
export type PdfSidebarSectionState = SectionState

/**
 * A section's state, its default where nothing (valid) is saved: collapsed but for the Project,
 * Pages and Takeoff (`pdfSidebarSectionDefaultOpen`), at its default height.
 */
export function pdfSidebarSectionState(
  sections: PdfFramePreferences['sidebarSections'],
  id: PdfSidebarSectionId,
): PdfSidebarSectionState {
  return sections[id] ?? { open: pdfSidebarSectionDefaultOpen(id) }
}

/**
 * The view of the sections that have one when nothing is saved (V4): List with pictures for Pages
 * (as before) and the Tool Chest, at medium size.
 */
export const PDF_ITEM_VIEW_DEFAULTS: Readonly<
  Partial<Record<PdfSidebarSectionId, ItemViewChoice>>
> = Object.freeze({
  pages: Object.freeze({ mode: 'list', size: 'medium' }),
  toolChest: Object.freeze({ mode: 'list', size: 'medium' }),
})

const FALLBACK_ITEM_VIEW: ItemViewChoice = Object.freeze({ mode: 'list', size: 'medium' })

/** A section's view: the saved one, else the section's default. */
export function pdfItemViewChoice(
  views: PdfFramePreferences['itemViews'],
  id: PdfSidebarSectionId,
): ItemViewChoice {
  return views[id] ?? PDF_ITEM_VIEW_DEFAULTS[id] ?? FALLBACK_ITEM_VIEW
}

/** A corner of the page tile the navigator overlay sits in (top/bottom, left/right). */
export type PdfNavigatorCorner = NavigatorCorner
export const PDF_NAVIGATOR_CORNERS: readonly PdfNavigatorCorner[] = Object.freeze([
  'tl',
  'tr',
  'bl',
  'br',
])

/** The navigator overlay's size (the constants in `src/config` give each its pixels). */
export type PdfNavigatorSize = NavigatorSize
export const PDF_NAVIGATOR_SIZES: readonly PdfNavigatorSize[] = Object.freeze([
  'small',
  'medium',
  'large',
])

/**
 * The PDF Navigator's preference (version 7; PDF Navigator plan, N1, N4, N9 to N11): one for every
 * page tile, per browser. The sidebar section's open state and height are the sidebar sections'.
 */
export interface PdfNavigatorPreferences {
  /** The floating overlay on each page tile (View › Navigator on page, `NV`); default on. */
  overlay: boolean
  /** The corner it is snapped to; null: at `position`. */
  corner: PdfNavigatorCorner | null
  /**
   * Where it was dropped when not snapped to a corner: its top-left as a fraction of the tile
   * (0 to 1 each way), so it keeps its place when the tile resizes. Read only while `corner` is
   * null; null with no corner reads as the default corner.
   */
  position: { x: number; y: number } | null
  size: PdfNavigatorSize
  /** Show markups: the page's markups drawn in the picture (N2); default on. */
  markups: boolean
  /** Hide when the page fits (N10): the overlay only while the view shows part of the page. */
  autoHide: boolean
}

export const DEFAULT_PDF_NAVIGATOR_PREFERENCES: Readonly<PdfNavigatorPreferences> = Object.freeze({
  overlay: true,
  corner: 'br',
  position: null,
  size: 'medium',
  markups: true,
  autoHide: true,
})

/**
 * The Page rail's preference: one for every page tile, per browser.
 */
export interface PdfPageRailPreferences {
  /** View › Page rail (`RA`); default on. */
  shown: boolean
  /** The corner it is snapped to; null: at `position`. */
  corner: PdfNavigatorCorner | null
  /**
   * Where it was dropped when not snapped to a corner: its top-left as a fraction of the room the
   * tile leaves around it (0 to 1 each way), as the Navigator's. Read only while `corner` is null;
   * null with no corner reads as the default corner.
   */
  position: { x: number; y: number } | null
}

export const DEFAULT_PDF_PAGE_RAIL_PREFERENCES: Readonly<PdfPageRailPreferences> = Object.freeze({
  shown: true,
  corner: 'tr',
  position: null,
})

/** Where the sheet bar sits in a tile. */
export type PdfSheetBarPosition = 'top' | 'bottom'

/** The most lines a sheet bar's saved height holds (a tile's own limit may be lower). */
export const PDF_SHEET_BAR_MAX_LINES = 12

/**
 * The sheet bar's preference: one for every pages tile, per browser.
 */
export interface PdfSheetBarPreferences {
  /** View › Sheet bar; default off. */
  shown: boolean
  position: PdfSheetBarPosition
  /** Its height in whole lines, 1 to `PDF_SHEET_BAR_MAX_LINES`. */
  lines: number
  /** The bar's own view, apart from the Pages section's. */
  view: Readonly<ItemViewChoice>
}

export const DEFAULT_PDF_SHEET_BAR_PREFERENCES: Readonly<PdfSheetBarPreferences> = Object.freeze({
  shown: false,
  position: 'top',
  lines: 1,
  view: Object.freeze({ mode: 'icons', size: 'small' }),
})

export interface PdfFramePreferences {
  leftOpen: boolean
  rightOpen: boolean
  /** Sidebar width, px (the Objects panel's range: 240–720). */
  leftWidth: number
  /** Inspector width, px (280–720). */
  rightWidth: number
  units: PdfDisplayUnits
  /** View › Show › Scale regions: every region outlined, not only while a measure tool runs. */
  showScaleRegions: boolean
  /** Tools › Tool Chest: the panel in the sidebar; read when present, default closed. */
  toolChestOpen: boolean
  /**
   * View › Highlight form fields: fillable fields tinted in documents with a form; read when
   * present, default on.
   */
  highlightFormFields: boolean
  /** The sidebar sections' open state and heights (version 5); missing: the defaults. */
  sidebarSections: Readonly<Partial<Record<PdfSidebarSectionId, PdfSidebarSectionState>>>
  /** The view chosen per section (version 6); missing: the section's default (`pdfItemViewChoice`). */
  itemViews: Readonly<Partial<Record<PdfSidebarSectionId, ItemViewChoice>>>
  /** The PDF Navigator (version 7); missing: `DEFAULT_PDF_NAVIGATOR_PREFERENCES`. */
  navigator: Readonly<PdfNavigatorPreferences>
  /** The sections the user hid (version 8, C1); never the search hits (C7). */
  sidebarHidden: readonly PdfSidebarSectionId[]
  /** The sections' order (version 8, C5), possibly partial (`pdfSidebarOrder`); empty: the default. */
  sidebarOrder: readonly PdfSidebarSectionId[]
  /**
   * The Page rail: shown and where it sits on each page tile; read when present, default on at the
   * top right. Its store writes it (`page-rail-preference.ts`).
   */
  pageRail: Readonly<PdfPageRailPreferences>
  /**
   * The sheet bar: read when present, default off. Its store writes it (`sheet-bar-preference.ts`).
   */
  sheetBar: Readonly<PdfSheetBarPreferences>
}

export const PDF_PANEL_WIDTHS = Object.freeze({
  left: { min: 240, max: 720, default: 260 },
  right: { min: 280, max: 720, default: 320 },
})

export const DEFAULT_PDF_FRAME_PREFERENCES: Readonly<PdfFramePreferences> = Object.freeze({
  leftOpen: true,
  rightOpen: true,
  leftWidth: PDF_PANEL_WIDTHS.left.default,
  rightWidth: PDF_PANEL_WIDTHS.right.default,
  units: 'mm',
  showScaleRegions: false,
  toolChestOpen: false,
  highlightFormFields: true,
  sidebarSections: Object.freeze({}),
  itemViews: Object.freeze({}),
  navigator: DEFAULT_PDF_NAVIGATOR_PREFERENCES,
  // Edge rules and Guide adjustments are hidden until the user shows them (sidebar customize).
  sidebarHidden: Object.freeze<PdfSidebarSectionId[]>(['setEdges', 'setNotes']),
  sidebarOrder: Object.freeze([]),
  pageRail: DEFAULT_PDF_PAGE_RAIL_PREFERENCES,
  sheetBar: DEFAULT_PDF_SHEET_BAR_PREFERENCES,
})

const width = (value: unknown, range: { min: number; max: number; default: number }) =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), range.min, range.max)
    : range.default

export function restorePdfFramePreferences(value: unknown): PdfFramePreferences {
  const defaults = DEFAULT_PDF_FRAME_PREFERENCES
  const version = (value as { version?: unknown } | null)?.version
  // Version 1 had no scale regions: its fields are read and the new ones take defaults.
  if (
    !value ||
    typeof value !== 'object' ||
    (version !== 1 &&
      version !== 2 &&
      version !== 3 &&
      version !== 4 &&
      version !== 5 &&
      version !== 6 &&
      version !== 7 &&
      version !== 8)
  )
    return { ...defaults }
  const raw = value as Record<string, unknown>
  const v2 = version !== 1
  return {
    leftOpen: typeof raw.leftOpen === 'boolean' ? raw.leftOpen : defaults.leftOpen,
    rightOpen: typeof raw.rightOpen === 'boolean' ? raw.rightOpen : defaults.rightOpen,
    leftWidth: width(raw.leftWidth, PDF_PANEL_WIDTHS.left),
    rightWidth: width(raw.rightWidth, PDF_PANEL_WIDTHS.right),
    units: raw.units === 'in' || raw.units === 'mm' ? raw.units : defaults.units,
    showScaleRegions:
      v2 && typeof raw.showScaleRegions === 'boolean'
        ? raw.showScaleRegions
        : defaults.showScaleRegions,
    toolChestOpen:
      typeof raw.toolChestOpen === 'boolean' ? raw.toolChestOpen : defaults.toolChestOpen,
    highlightFormFields:
      typeof raw.highlightFormFields === 'boolean'
        ? raw.highlightFormFields
        : defaults.highlightFormFields,
    sidebarSections:
      version === 4 || version === 5 || version === 6 || version === 7 || version === 8
        ? restoreSidebarSections(raw.sidebarSections, version !== 4)
        : {},
    itemViews:
      version === 6 || version === 7 || version === 8 ? restoreItemViews(raw.itemViews) : {},
    navigator:
      version === 7 || version === 8 ? restoreNavigator(raw.navigator) : defaults.navigator,
    sidebarHidden:
      version === 8
        ? restoreSectionIds(raw.sidebarHidden).filter(pdfSidebarSectionHideable)
        : defaults.sidebarHidden,
    sidebarOrder: version === 8 ? restoreSectionIds(raw.sidebarOrder) : defaults.sidebarOrder,
    pageRail: restorePageRail(raw.pageRail),
    sheetBar: restoreSheetBar(raw.sheetBar),
  }
}

const isFraction = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * The saved navigator, field by field: a bad field takes its default. A position is kept only with
 * both coordinates finite, clamped to 0 to 1; no corner and no position read as the default corner.
 */
export function restoreNavigator(value: unknown): PdfNavigatorPreferences {
  const defaults = DEFAULT_PDF_NAVIGATOR_PREFERENCES
  if (!value || typeof value !== 'object') return defaults
  const raw = value as Record<string, unknown>
  const flag = (key: 'overlay' | 'markups' | 'autoHide') =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : defaults[key]
  const at = raw.position as { x?: unknown; y?: unknown } | null | undefined
  const position =
    at && typeof at === 'object' && isFraction(at.x) && isFraction(at.y)
      ? { x: clamp01(at.x), y: clamp01(at.y) }
      : null
  const corner =
    raw.corner === null
      ? null
      : PDF_NAVIGATOR_CORNERS.includes(raw.corner as PdfNavigatorCorner)
        ? (raw.corner as PdfNavigatorCorner)
        : defaults.corner
  return {
    overlay: flag('overlay'),
    corner: corner === null && !position ? defaults.corner : corner,
    position,
    size: PDF_NAVIGATOR_SIZES.includes(raw.size as PdfNavigatorSize)
      ? (raw.size as PdfNavigatorSize)
      : defaults.size,
    markups: flag('markups'),
    autoHide: flag('autoHide'),
  }
}

/** The saved Page rail, field by field, with the Navigator's rules for the corner and position. */
export function restorePageRail(value: unknown): PdfPageRailPreferences {
  const defaults = DEFAULT_PDF_PAGE_RAIL_PREFERENCES
  if (!value || typeof value !== 'object') return defaults
  const raw = value as Record<string, unknown>
  const at = raw.position as { x?: unknown; y?: unknown } | null | undefined
  const position =
    at && typeof at === 'object' && isFraction(at.x) && isFraction(at.y)
      ? { x: clamp01(at.x), y: clamp01(at.y) }
      : null
  const corner =
    raw.corner === null
      ? null
      : PDF_NAVIGATOR_CORNERS.includes(raw.corner as PdfNavigatorCorner)
        ? (raw.corner as PdfNavigatorCorner)
        : defaults.corner
  return {
    shown: typeof raw.shown === 'boolean' ? raw.shown : defaults.shown,
    corner: corner === null && !position ? defaults.corner : corner,
    position,
  }
}

/** The saved sheet bar, field by field; an unknown value falls back to its default. */
export function restoreSheetBar(value: unknown): PdfSheetBarPreferences {
  const defaults = DEFAULT_PDF_SHEET_BAR_PREFERENCES
  if (!value || typeof value !== 'object') return defaults
  const raw = value as Record<string, unknown>
  const view = raw.view as { mode?: unknown; size?: unknown } | null | undefined
  return {
    shown: typeof raw.shown === 'boolean' ? raw.shown : defaults.shown,
    position:
      raw.position === 'top' || raw.position === 'bottom' ? raw.position : defaults.position,
    lines:
      typeof raw.lines === 'number' && Number.isFinite(raw.lines)
        ? clamp(Math.round(raw.lines), 1, PDF_SHEET_BAR_MAX_LINES)
        : defaults.lines,
    view:
      view && isItemViewMode(view.mode) && isItemViewSize(view.size)
        ? { mode: view.mode, size: view.size }
        : defaults.view,
  }
}

/** Saved section ids: unknown ones and repeats (the first kept) dropped; not a list: none. */
function restoreSectionIds(value: unknown): PdfSidebarSectionId[] {
  if (!Array.isArray(value)) return []
  const ids: PdfSidebarSectionId[] = []
  for (const id of value)
    if ((PDF_SIDEBAR_SECTION_IDS as readonly unknown[]).includes(id) && !ids.includes(id))
      ids.push(id)
  return ids
}

/** The saved views, entry by entry; an entry with a bad mode or size is dropped whole. */
function restoreItemViews(value: unknown): PdfFramePreferences['itemViews'] {
  if (!value || typeof value !== 'object') return {}
  const raw = value as Record<string, unknown>
  const views: Partial<Record<PdfSidebarSectionId, ItemViewChoice>> = {}
  for (const id of PDF_SIDEBAR_SECTION_IDS) {
    const entry = raw[id] as { mode?: unknown; size?: unknown } | null | undefined
    if (!entry || typeof entry !== 'object') continue
    if (isItemViewMode(entry.mode) && isItemViewSize(entry.size))
      views[id] = { mode: entry.mode, size: entry.size }
  }
  return views
}

/**
 * The saved sections through the shared entry rules (`parseSectionStates`): unknown sections are
 * dropped, an unreadable `open` reads as open and keeps the height. `heights`: read the heights
 * (version 5); a version 4 entry's weights are dropped, its open states kept.
 */
function restoreSidebarSections(
  value: unknown,
  heights: boolean,
): PdfFramePreferences['sidebarSections'] {
  return parseSectionStates(value, PDF_SIDEBAR_SECTION_IDS, {
    heights,
    defaultOpen: pdfSidebarSectionDefaultOpen,
  })
}

export function readPdfFramePreferences(storage: Pick<Storage, 'getItem'>): PdfFramePreferences {
  const frame = readJson(storage, PDF_FRAME_PREFERENCE_KEY, restorePdfFramePreferences, () => ({
    ...DEFAULT_PDF_FRAME_PREFERENCES,
  }))
  return { ...frame, units: preferenceStoreFor(storage).get('units.pdfLengths', 'pdf') }
}

/**
 * Whether the stored entry is a version 2 one with the Markups List dock open: the app then opens
 * the list in the bottom strip once (L7). Read before the entry is first written back as version 3.
 */
export function markupsListDockWasOpen(storage: Pick<Storage, 'getItem'>): boolean {
  return readJson(
    storage,
    PDF_FRAME_PREFERENCE_KEY,
    (value) => {
      const raw = value as { version?: unknown; markupsListOpen?: unknown } | null
      return raw?.version === 2 && raw.markupsListOpen === true
    },
    () => false,
  )
}

/** Writes the frame's device fields and its units (the registry's `units.pdfLengths`). */
export function writePdfFramePreferences(
  storage: Pick<Storage, 'setItem'>,
  preferences: PdfFramePreferences,
): void {
  const { units, ...device } = preferences
  // The store first: made over this storage, it moves the old units before the frame drops them.
  preferenceStoreFor(storage).set('units.pdfLengths', units, 'pdf')
  writeJson(storage, PDF_FRAME_PREFERENCE_KEY, { version: PDF_FRAME_PREFERENCE_VERSION, ...device })
}

/** The frame preference's fields the sidebar sections' store owns (panel state plan). */
export type PdfSidebarFrameFields = Pick<
  PdfFramePreferences,
  'sidebarSections' | 'itemViews' | 'sidebarHidden' | 'sidebarOrder'
>

/** The frame preference's field the navigator's store owns (`navigator-preference.ts`). */
export type PdfNavigatorFrameFields = Pick<PdfFramePreferences, 'navigator'>

/** The frame preference's field the Page rail's store owns (`page-rail-preference.ts`). */
export type PdfPageRailFrameFields = Pick<PdfFramePreferences, 'pageRail'>

/** The frame preference's field the sheet bar's store owns (`sheet-bar-preference.ts`). */
export type PdfSheetBarFrameFields = Pick<PdfFramePreferences, 'sheetBar'>

/**
 * The frame preference's fields the app holds in its own state: all but the sidebar's, the
 * navigator's, the Page rail's and the sheet bar's.
 */
export type PdfAppFramePreferences = Omit<
  PdfFramePreferences,
  | keyof PdfSidebarFrameFields
  | keyof PdfNavigatorFrameFields
  | keyof PdfPageRailFrameFields
  | keyof PdfSheetBarFrameFields
>

/** `preferences` without the fields the sidebar sections' and the navigator's stores own. */
export function pdfAppFramePreferences(preferences: PdfFramePreferences): PdfAppFramePreferences {
  const {
    sidebarSections: _sections,
    itemViews: _views,
    sidebarHidden: _hidden,
    sidebarOrder: _order,
    navigator: _navigator,
    pageRail: _pageRail,
    sheetBar: _sheetBar,
    ...app
  } = preferences
  return app
}

/**
 * Writes `fields` into the stored frame preference, keeping the rest as stored now (read through
 * `readPdfFramePreferences`, so an older entry is upgraded field by field). The frame preference
 * has three writers, the app (`PdfAppFramePreferences`), the sidebar sections' store
 * (`PdfSidebarFrameFields`) and the navigator's (`PdfNavigatorFrameFields`): each writes only its
 * own fields over a fresh read, so none puts back an older value of another's.
 */
export function writePdfFrameFields(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  fields: Partial<PdfFramePreferences>,
): void {
  writePdfFramePreferences(storage, { ...readPdfFramePreferences(storage), ...fields })
}
