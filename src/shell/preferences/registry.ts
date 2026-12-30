/**
 * The preferences registry: one list of every preference with its page, group, label, apps,
 * default, validator and the old `localStorage` key its value is moved from once. No React, so
 * headless code and tests read it.
 *
 * The shell may not import the apps (`pnpm boundaries`, `shell-only-shared`), so the old keys are
 * read here from their stored shapes and the value lists of PDF-only types are written out again
 * (each names the module it mirrors). Values whose shape belongs to an app (the snap settings'
 * text, the aspect list) are kept opaque here and validated in depth by the owning module.
 */
import {
  PICK_GROUP_IDS,
  type PickGroupId,
  type SelectionModifierScheme,
} from '../../config/editor-policy'
import {
  DOUBLE_CLICK_ROWS,
  type DoubleClickAction,
  doubleClickRow,
  type DoubleClickRowId,
  doubleClickValues,
} from '../../config/double-click-actions'
import { PDF_PICK_GROUP_IDS, type PdfPickGroupId } from '../../config/pdf-policy'
import {
  DEFAULT_VIEW_BACKGROUND,
  type ViewBackgroundPreference,
  viewBackgroundPreference,
} from '../../config/view-background'
import { PDF_ONLY } from '../../config/app-edition'
import { TOOLBAR_DISPLAYS, type ToolbarDisplay } from '../../ui/toolbar-display'
import {
  DEFAULT_KEYBOARD_BINDINGS,
  type KeyboardBindings,
  mergeKeyboardOverride,
  validateKeyboardBindings,
} from '../keyboard/bindings'
import type { PreferenceDefinition, PreferencePage, PreferencePageId } from './types'

/** The section's pages in sidebar order (UP4). */
export const PREFERENCE_PAGES: readonly PreferencePage[] = [
  {
    id: 'general',
    label: 'General',
    description: `How the ${PDF_ONLY ? 'app looks' : 'apps look'}.`,
  },
  { id: 'selection', label: 'Selection & mouse', description: 'How clicks and drags select.' },
  // Drawn by the Keyboard page, after Selection & mouse.
  { id: 'keyboard', label: 'Keyboard', description: 'Shortcuts for every command.' },
  { id: 'snapping', label: 'Snapping', description: 'What the cursor snaps to.' },
  { id: 'units', label: 'Units & formats', description: 'How lengths and dates are written.' },
  {
    id: 'pdf-markup',
    label: 'PDF markup',
    description: 'Markups, links and changes in the PDF app.',
  },
  { id: 'saving', label: 'Saving & startup', description: 'What opens when the app starts.' },
]

/** The Theme row's values (`auxx-lift-builder:theme`, `src/ui/lib/theme.ts`). */
export type ThemePreference = 'light' | 'dark'
/** The PDF appearance values (`PdfAppearancePreference`, `src/pdf/appearance/appearance.ts`). */
export type PdfAppearancePreference = 'follow-theme' | 'original' | 'dim' | 'dark'
/**
 * The PDF appearance choices in menu order: the Preferences row, the ribbon's split button and the
 * settings tile's submenu all read these words.
 */
export const PDF_APPEARANCE_CHOICES: readonly {
  value: PdfAppearancePreference
  label: string
}[] = [
  { value: 'follow-theme', label: 'Follow app theme' },
  { value: 'original', label: 'Original' },
  { value: 'dim', label: 'Dim' },
  { value: 'dark', label: 'Dark' },
]
/** The Show lengths in values (`PdfDisplayUnits`, `src/pdf/app/format.ts`). */
export type PdfLengthUnitsPreference = 'mm' | 'in'
/** The signature date formats (`PDF_SIGNATURE_DATE_FORMATS`, `src/pdf/signatures/preferences.ts`). */
export type SignatureDateFormatPreference = 'medium' | 'us' | 'eu' | 'iso'
/** Snap to annotation (`PdfSnapRelevanceMode`, `src/pdf/snap/relevance.ts`). */
export type SnapToAnnotationPreference = 'by-zoom' | 'always' | 'never'
/**
 * What a plain mouse wheel does in the builder's canvas: `mouse` zooms at the pointer, as Revit's;
 * `trackpad` leaves it (a pinch or Ctrl/⌘-wheel zooms), as before; `trackpadPan` (prototype,
 * November 19) pans with a two-finger scroll, ⌥ orbits the Isometric view, and a pinch or
 * ⌘/Ctrl-wheel zooms.
 */
export type WheelNavigationPreference = 'mouse' | 'trackpad' | 'trackpadPan'

/**
 * The pair an overlay's Two colors draws in: this sheet green (cyan in Red / cyan), the other red
 * (magenta in Magenta / green).
 */
export type OverlayColorPairPreference = 'red-green' | 'magenta-green' | 'red-cyan'
export const OVERLAY_COLOR_PAIRS: readonly OverlayColorPairPreference[] = [
  'red-green',
  'magenta-green',
  'red-cyan',
]

/** Each preference's value type, by id. */
export interface PreferenceValues {
  'general.theme': ThemePreference
  'general.toolbarButtons': ToolbarDisplay
  /** Each ribbon button shows its chord as a badge. */
  'general.ribbonShortcutBadges': boolean
  /** How PDF pages look: personal, across panes and documents. */
  'general.pdfAppearance': PdfAppearancePreference
  /** What views and PDF pages stand on, per app theme (`src/config/view-background.ts`). */
  'general.viewBackground': ViewBackgroundPreference
  /** Explain cards beside menus and lists; off: plain tooltips. */
  'general.explainOnHover': boolean
  /** Colleagues' pointers in a live design. */
  'general.showPointers': boolean
  'selection.modifiers': SelectionModifierScheme
  'selection.selectLocked': boolean
  'selection.selectByFace': boolean
  'selection.selectThrough': boolean
  'selection.semiTransparent': boolean
  /** The pick groups clicks, hover and the marquee skip. */
  'selection.excludedGroups': readonly PickGroupId[]
  /** Press-and-drag on an unselected item moves it (SO10); off: it starts a marquee. */
  'selection.dragOnSelection': boolean
  /** A click on a group member selects the member, not the instance (SO11, SO18). */
  'selection.selectGroupMembers': boolean
  /**
   * The PDF app's pick groups clicks, hover and the marquee skip: the groups turned off, so a group
   * added later is pickable.
   */
  'selection.pdfExcludedGroups': readonly PdfPickGroupId[]
  /** Locked markups are picked like the others (PSO15); off: Tab and the Markups List only. */
  'selection.pdfSelectLocked': boolean
  /** Press-and-drag on an unselected markup moves it (PSO15); off: it starts a marquee. */
  'selection.pdfDragOnSelection': boolean
  /** A click on a markup of a markup group selects the markup, not the group's unit (PSO15). */
  'selection.pdfSelectGroupMembers': boolean
  /** Select features mode draws the features a click can take, faintly. */
  'selection.featureCandidates': boolean
  /** Select features mode names the feature at the cursor in a chip (FP19); off: refusals only. */
  'selection.featureChip': boolean
  /**
   * What a double-click on an item of each row does: `'ask'` opens the chooser, else the action.
   */
  'doubleClick.sketch': DoubleClickAction
  'doubleClick.wall': DoubleClickAction
  'doubleClick.object': DoubleClickAction
  'doubleClick.group': DoubleClickAction
  'doubleClick.detailComponent': DoubleClickAction
  'doubleClick.sheetView': DoubleClickAction
  /** The wheel in plans, sections, sheets and the Isometric views. */
  'navigation.wheel': WheelNavigationPreference
  /** The wheel in a family editor's views, apart so it can differ. */
  'navigation.familyWheel': WheelNavigationPreference
  /** The builder's `SnapSettings` as `writeSnapSettings` writes them; null: the defaults. */
  'snapping.builderModes': string | null
  /** The PDF app's `SnapSettings` text (`auxx-pdf-snap`); null: the defaults. */
  'snapping.pdfModes': string | null
  'snapping.joinDashed': boolean
  'snapping.snapHatching': boolean
  'snapping.snapToAnnotation': SnapToAnnotationPreference
  /** The PDF snap menu's Guide lines switch. */
  'snapping.snapGuideLines': boolean
  'units.pdfLengths': PdfLengthUnitsPreference
  /** Null: the format the browser's language starts with (`defaultDateFormat`). */
  'units.signatureDateFormat': SignatureDateFormatPreference | null
  /** Empty: none given yet (asked at the first markup). */
  'pdfMarkup.authorName': string
  /** The aspect list (`readAspectList` validates it); null: the built-in list. */
  'pdfMarkup.drawingTags': readonly unknown[] | null
  'pdfMarkup.linkPreviews': boolean
  'pdfMarkup.crosshairs': boolean
  'pdfMarkup.showChanges': boolean
  /** The overlays' color pair. */
  'pdfMarkup.overlayColors': OverlayColorPairPreference
  /** The overlay's legend on the page tile. */
  'pdfMarkup.overlayLegend': boolean
  'startup.openLast': boolean
  /**
   * Synced, not shown: where the last new project was saved, `'device'` or a workspace id, the
   * default of New project's Saved in; null: none made yet.
   */
  'saving.newProjectPlace': string | null
  /**
   * Synced, not shown: the workspace the person last switched to, `'personal'` or a team
   * workspace's organization id, the first workspace of a new window
   * (`src/shell/workspace-switcher.ts`); null: none chosen yet (Personal).
   */
  'startup.lastWorkspace': string | null
  /**
   * Synced, not shown: the Conditions panel's hidden quantity columns (Quantity 2, 3), edited in
   * the panel (`src/pdf/takeoff/preferences.ts`).
   */
  'pdfMarkup.takeoffHiddenQuantities': readonly TakeoffQuantityColumn[]
  /**
   * Synced, not shown: whether the Conditions panel follows the selection, edited by the panel's
   * toggle (`src/pdf/takeoff/preferences.ts`).
   */
  'pdfMarkup.takeoffFollowSelection': boolean
  /**
   * Match properties' options (`MP`; synced, not shown, edited in its bar): the saved switches,
   * completed with their defaults by `restoreMatchOptions` (`src/pdf/settings/match-properties.ts`);
   * null: every option at its default.
   */
  'pdfMarkup.matchProperties': MatchPropertiesPreference | null
  /**
   * Copying field answers (synced, not shown, edited where the list is ticked): the fields whose
   * tick differs from where they start, by field (`src/pdf/settings/copy-field-ticks.ts`); null:
   * every field where it starts.
   */
  'pdfMarkup.copyFieldTicks': Readonly<Record<string, boolean>> | null
  /**
   * The user's keys: the preset and the rows changed against it; this device's override holds only
   * its rows, merged row by row (KB12). Edited on the Keyboard page through
   * `src/shell/keyboard/editing.ts`, not by a generic row.
   */
  'keyboard.bindings': KeyboardBindings
}

/** Match properties' options as saved: a switch per group and Match type. */
export interface MatchPropertiesPreference {
  groups: Readonly<Record<string, boolean>>
  matchType?: boolean
}

/** A quantity column the Conditions panel can hide (Quantity 1 always shows). */
export type TakeoffQuantityColumn = 2 | 3

export type PreferenceId = keyof PreferenceValues

// ---- Validators ----------------------------------------------------------------------------

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): T | undefined =>
    typeof value === 'string' && (values as readonly string[]).includes(value)
      ? (value as T)
      : undefined

const isBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined

/** A list of pick groups: unknown ids dropped, each once, in menu order. */
const pickGroups = (value: unknown): readonly PickGroupId[] | undefined =>
  Array.isArray(value) ? PICK_GROUP_IDS.filter((id) => value.includes(id)) : undefined

/** A list of PDF pick groups (PSO14): unknown ids dropped, each once, in menu order. */
const pdfPickGroups = (value: unknown): readonly PdfPickGroupId[] | undefined =>
  Array.isArray(value) ? PDF_PICK_GROUP_IDS.filter((id) => value.includes(id)) : undefined

const nullable =
  <T>(validate: (value: unknown) => T | undefined) =>
  (value: unknown): T | null | undefined =>
    value === null ? null : validate(value)

const isString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/** JSON of a stored value, or undefined when it is none or unreadable. */
function parsed(raw: string | null): unknown {
  if (raw === null) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** Field `field` of the stored JSON object in `raw`. */
const field = (raw: string | null, name: string): unknown => {
  const value = parsed(raw)
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[name]
    : undefined
}

/** The longest author name kept (`MAX_AUTHOR_LENGTH`, `src/pdf/settings/author.ts`). */
const MAX_AUTHOR_LENGTH = 100

/** A typed author name as saved (trimmed, inner white space as one space), as `normalizeAuthorName`. */
export function normalizeAuthorPreference(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, MAX_AUTHOR_LENGTH).trim()
}

const authorName = (value: unknown): string | undefined =>
  typeof value === 'string' && normalizeAuthorPreference(value) === value ? value : undefined

const TOOLBAR_DISPLAY_VALUES: readonly ToolbarDisplay[] = TOOLBAR_DISPLAYS.map(
  (option) => option.value,
)
const SNAP_TO_ANNOTATION: readonly SnapToAnnotationPreference[] = ['by-zoom', 'always', 'never']
const WHEEL_NAVIGATION: readonly WheelNavigationPreference[] = ['mouse', 'trackpad', 'trackpadPan']
const SIGNATURE_DATE_FORMATS: readonly SignatureDateFormatPreference[] = [
  'medium',
  'us',
  'eu',
  'iso',
]

/** The PDF linework options' field, from version 1 or 2 of `auxx-pdf-linework-snap`. */
const lineworkField = (raw: string | null, name: string): unknown => {
  const version = field(raw, 'version')
  return version === 1 || version === 2 ? field(raw, name) : undefined
}

// ---- The starting set ----------------------------------------------------------------------

type Definitions = { [K in PreferenceId]: PreferenceDefinition<PreferenceValues[K]> & { id: K } }

/** Hidden quantity columns (Synced, not shown): 2 and/or 3, each once, in order. */
const hiddenQuantities = (value: unknown): readonly TakeoffQuantityColumn[] | undefined =>
  Array.isArray(value) && value.every((n) => n === 2 || n === 3)
    ? ([2, 3] as const).filter((n) => value.includes(n))
    : undefined

/** Match properties' options: the boolean switches kept, anything else dropped. */
const matchProperties = (value: unknown): MatchPropertiesPreference | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { groups, matchType } = value as Record<string, unknown>
  const kept: Record<string, boolean> = {}
  if (groups && typeof groups === 'object' && !Array.isArray(groups))
    for (const [group, on] of Object.entries(groups)) if (typeof on === 'boolean') kept[group] = on
  return { groups: kept, ...(typeof matchType === 'boolean' ? { matchType } : {}) }
}

/** Remembered ticks of copied fields: booleans by field key, anything else dropped. */
const copyFieldTicks = (value: unknown): Readonly<Record<string, boolean>> | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    ),
  )
}

/** A Double-click row's preference (DCA10): its row's label, values and default. */
function doubleClickDefinition<R extends DoubleClickRowId>(
  id: R,
): PreferenceDefinition<DoubleClickAction> & { id: `doubleClick.${R}` } {
  const row = doubleClickRow(id)
  return {
    id: `doubleClick.${id}`,
    page: 'selection',
    group: DOUBLE_CLICK_GROUP,
    label: row.label,
    description: row.description,
    apps: ['builder'],
    default: row.default,
    validate: oneOf(doubleClickValues(row)),
  }
}

/** The card of the Double-click rows on Selection & mouse. */
export const DOUBLE_CLICK_GROUP = 'Double-click'

/** The Double-click rows' preference ids, in Settings order. */
export const DOUBLE_CLICK_PREFERENCE_IDS = DOUBLE_CLICK_ROWS.map(
  (row) => `doubleClick.${row.id}` as const,
)

export const PREFERENCE_DEFINITIONS: Definitions = {
  'general.theme': {
    id: 'general.theme',
    page: 'general',
    group: 'Appearance',
    label: 'Theme',
    apps: 'all',
    default: 'light',
    validate: oneOf<ThemePreference>(['light', 'dark']),
    legacy: {
      key: 'auxx-lift-builder:theme',
      read: (raw) => (raw === 'dark' ? 'dark' : raw === 'light' ? 'light' : undefined),
    },
  },
  'general.toolbarButtons': {
    id: 'general.toolbarButtons',
    page: 'general',
    group: 'Appearance',
    label: 'Toolbar buttons',
    description: 'How the toolbar’s buttons show.',
    apps: 'all',
    default: 'large',
    validate: oneOf(TOOLBAR_DISPLAY_VALUES),
    // The ribbon's store held it (`auxx-ribbon` `display`); before the ribbon the builder's
    // `auxx-builder-toolbar-v1`, which `auxx-ribbon` upgraded when absent.
    legacy: [
      {
        key: 'auxx-ribbon',
        read: (raw) => oneOf(TOOLBAR_DISPLAY_VALUES)(field(raw, 'display')),
      },
      {
        key: 'auxx-builder-toolbar-v1',
        read: (raw) => oneOf(TOOLBAR_DISPLAY_VALUES)(field(raw, 'display')),
      },
    ],
  },
  'general.ribbonShortcutBadges': {
    id: 'general.ribbonShortcutBadges',
    page: 'general',
    group: 'Appearance',
    label: 'Shortcut keys on ribbon buttons',
    description: 'Show each button’s keyboard shortcut on the button. Tooltips show it either way.',
    apps: 'all',
    default: true,
    validate: isBoolean,
  },
  'general.viewBackground': {
    id: 'general.viewBackground',
    page: 'general',
    group: 'Appearance',
    label: 'View background',
    description: PDF_ONLY
      ? 'Behind PDF pages, for each theme. Prints keep their own.'
      : 'Behind plans, 3D views and PDF pages, for each theme. Walk, sheets and prints keep their own.',
    apps: ['builder', 'pdf'],
    default: DEFAULT_VIEW_BACKGROUND,
    validate: viewBackgroundPreference,
  },
  'general.explainOnHover': {
    id: 'general.explainOnHover',
    page: 'general',
    group: 'Help',
    label: 'Explanations on hover',
    description: 'Show a picture and what a menu row does beside the menu. Off: plain tooltips.',
    apps: 'all',
    default: true,
    validate: isBoolean,
  },
  'general.showPointers': {
    id: 'general.showPointers',
    page: 'general',
    group: 'Working together',
    label: 'Show other people’s pointers',
    description:
      'In a view you share with colleagues, their pointers and names show while they move.',
    apps: ['builder'],
    default: true,
    validate: isBoolean,
  },
  'general.pdfAppearance': {
    id: 'general.pdfAppearance',
    page: 'general',
    group: 'Appearance',
    label: 'PDF appearance',
    description: 'How PDF pages look on screen. Printing and exports keep the original colors.',
    apps: ['pdf'],
    default: 'follow-theme',
    validate: oneOf(PDF_APPEARANCE_CHOICES.map(({ value }) => value)),
  },
  'selection.modifiers': {
    id: 'selection.modifiers',
    page: 'selection',
    group: 'Selection',
    label: 'Selection keys',
    description: PDF_ONLY
      ? 'Revit: ⌘/Ctrl adds, Shift removes. Toggle: Shift adds and ⌘/Ctrl toggles.'
      : 'Revit: ⌘/Ctrl adds, Shift removes. Toggle: Shift adds and ⌘/Ctrl toggles in PDF and the marquee; Shift-click toggles a model item.',
    apps: ['builder', 'pdf'],
    // UP1: today's `SELECTION_MODIFIERS`, a constant until now (no key to move).
    default: 'revit',
    validate: oneOf<SelectionModifierScheme>(['revit', 'toggle']),
  },
  'selection.selectLocked': {
    id: 'selection.selectLocked',
    page: 'selection',
    group: 'Selection',
    label: 'Select locked items',
    description: 'Off: locked items are reached by Tab and the object tree only.',
    apps: ['builder'],
    // Today's default (`DEFAULT_LOCK_PREFERENCE`); the plan's table says off.
    default: true,
    validate: isBoolean,
    legacy: { key: 'auxx-builder-lock-v1', read: (raw) => isBoolean(field(raw, 'selectLocked')) },
  },
  'selection.selectByFace': {
    id: 'selection.selectByFace',
    page: 'selection',
    group: 'Selection',
    label: 'Select floors by face',
    description: 'A click inside a floor selects it.',
    apps: ['builder'],
    default: false,
    validate: isBoolean,
    legacy: {
      key: 'auxx-builder-selection-v1',
      read: (raw) => isBoolean(field(raw, 'selectByFace')),
    },
  },
  'selection.selectThrough': {
    id: 'selection.selectThrough',
    page: 'selection',
    group: 'Selection',
    label: 'Select through in Isometric',
    description: 'Pick geometry hidden behind other surfaces.',
    apps: ['builder'],
    default: false,
    validate: isBoolean,
    legacy: {
      key: 'auxx-builder-selection-v1',
      read: (raw) => isBoolean(field(raw, 'selectThrough')),
    },
  },
  'selection.semiTransparent': {
    id: 'selection.semiTransparent',
    page: 'selection',
    group: 'Selection',
    label: 'Semi-transparent selection',
    description: 'Selected items are drawn see-through, so what is behind them shows.',
    apps: ['builder'],
    // selection-transparency.md, S9: on, as Revit's.
    default: true,
    validate: isBoolean,
  },
  'selection.excludedGroups': {
    id: 'selection.excludedGroups',
    page: 'selection',
    group: 'Selection',
    label: 'Pickable',
    description: 'Items of a group turned off are reached by Tab and the Objects panel only.',
    apps: ['builder'],
    // SO6: the groups turned off, so a group added later is pickable.
    default: [],
    validate: pickGroups,
  },
  'selection.dragOnSelection': {
    id: 'selection.dragOnSelection',
    page: 'selection',
    group: 'Selection',
    label: 'Drag on selection',
    description:
      'Off: a drag on an item that is not selected draws a marquee instead of moving it.',
    apps: ['builder'],
    default: true,
    validate: isBoolean,
  },
  'selection.selectGroupMembers': {
    id: 'selection.selectGroupMembers',
    page: 'selection',
    group: 'Selection',
    label: 'Select group members',
    description: 'A click on a member of a group selects the member instead of the group.',
    apps: ['builder'],
    default: false,
    validate: isBoolean,
  },
  // The PDF app's Selection options: its own setting, not the builder's (PSO1), listed on the
  // Selection page under PDF selection.
  'selection.pdfExcludedGroups': {
    id: 'selection.pdfExcludedGroups',
    page: 'selection',
    group: 'PDF selection',
    label: 'Pickable',
    description:
      'Items of a group turned off are reached by Tab, the Markups List and the Drawing index only.',
    apps: ['pdf'],
    default: [],
    validate: pdfPickGroups,
    // PSO10: Select guide lines off (`auxx-pdf-guide-lines` `selectable: false`, version 1) is
    // the Guide lines group turned off.
    legacy: {
      key: 'auxx-pdf-guide-lines',
      read: (raw) =>
        field(raw, 'version') === 1 && field(raw, 'selectable') === false
          ? ['guide-lines']
          : undefined,
    },
  },
  'selection.pdfSelectLocked': {
    id: 'selection.pdfSelectLocked',
    page: 'selection',
    group: 'PDF selection',
    label: 'Allow selecting locked markups',
    description: 'Off: locked markups are reached by Tab and the Markups List only.',
    apps: ['pdf'],
    // Today's behaviour: locked markups are selected, their changes refused.
    default: true,
    validate: isBoolean,
  },
  'selection.pdfDragOnSelection': {
    id: 'selection.pdfDragOnSelection',
    page: 'selection',
    group: 'PDF selection',
    label: 'Drag on selection',
    description:
      'Off: a drag on a markup that is not selected draws a marquee instead of moving it.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
  },
  'selection.pdfSelectGroupMembers': {
    id: 'selection.pdfSelectGroupMembers',
    page: 'selection',
    group: 'PDF selection',
    label: 'Select group members',
    description: 'A click on a markup of a group selects the markup instead of the group.',
    apps: ['pdf'],
    default: false,
    validate: isBoolean,
  },
  // Feature picking: rows of Selection options beside Select features.
  'selection.featureCandidates': {
    id: 'selection.featureCandidates',
    page: 'selection',
    group: 'Selection',
    label: 'Show pickable features',
    description:
      'While picking faces, edges and points, the ones a click can take are drawn faintly.',
    apps: ['builder'],
    default: true,
    validate: isBoolean,
  },
  'selection.featureChip': {
    id: 'selection.featureChip',
    page: 'selection',
    group: 'Selection',
    label: 'Name feature at cursor',
    description:
      'A chip at the cursor names the face, edge or point under it; off: only why a pick is refused.',
    apps: ['builder'],
    default: true,
    validate: isBoolean,
  },
  'doubleClick.sketch': doubleClickDefinition('sketch'),
  'doubleClick.wall': doubleClickDefinition('wall'),
  'doubleClick.object': doubleClickDefinition('object'),
  'doubleClick.group': doubleClickDefinition('group'),
  'doubleClick.detailComponent': doubleClickDefinition('detailComponent'),
  'doubleClick.sheetView': doubleClickDefinition('sheetView'),
  'navigation.wheel': {
    id: 'navigation.wheel',
    page: 'selection',
    group: 'Navigation',
    label: 'Mouse wheel',
    description:
      'Mouse: the wheel zooms at the pointer. Trackpad: pinch or ⌘/Ctrl-wheel zooms. Scroll pans: two fingers pan, ⌥/Alt orbits, pinch or ⌘/Ctrl zooms.',
    apps: ['builder'],
    // Today's behaviour (a plain wheel does nothing) stays the default outside family editors.
    default: 'trackpad',
    validate: oneOf(WHEEL_NAVIGATION),
  },
  'navigation.familyWheel': {
    id: 'navigation.familyWheel',
    page: 'selection',
    group: 'Navigation',
    label: 'Mouse wheel in family editors',
    description:
      'Mouse: the wheel zooms at the pointer. Trackpad: pinch or ⌘/Ctrl-wheel zooms. Scroll pans: two fingers pan, ⌥/Alt orbits, pinch or ⌘/Ctrl zooms.',
    apps: ['builder'],
    // family-mechanism.md, Selection, planes and the camera: "the wheel zooms".
    default: 'mouse',
    validate: oneOf(WHEEL_NAVIGATION),
  },
  'snapping.builderModes': {
    id: 'snapping.builderModes',
    page: 'snapping',
    group: 'Snaps',
    label: 'Snap modes',
    apps: ['builder'],
    default: null,
    validate: nullable(isString),
    legacy: { key: 'auxx-builder-snap-v1', read: (raw) => raw ?? undefined },
  },
  'snapping.pdfModes': {
    id: 'snapping.pdfModes',
    page: 'snapping',
    group: 'Snaps',
    label: 'Snap modes',
    apps: ['pdf'],
    default: null,
    validate: nullable(isString),
    legacy: { key: 'auxx-pdf-snap', read: (raw) => raw ?? undefined },
  },
  'snapping.joinDashed': {
    id: 'snapping.joinDashed',
    page: 'snapping',
    group: 'PDF linework',
    label: 'Join dashed lines',
    description: 'Dashed and dash-dot lines snap as one line.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
    legacy: {
      key: 'auxx-pdf-linework-snap',
      read: (raw) => isBoolean(lineworkField(raw, 'joinDashed')),
    },
  },
  'snapping.snapHatching': {
    id: 'snapping.snapHatching',
    page: 'snapping',
    group: 'PDF linework',
    label: 'Snap to hatching',
    apps: ['pdf'],
    default: false,
    validate: isBoolean,
    legacy: {
      key: 'auxx-pdf-linework-snap',
      read: (raw) => isBoolean(lineworkField(raw, 'snapHatching')),
    },
  },
  'snapping.snapToAnnotation': {
    id: 'snapping.snapToAnnotation',
    page: 'snapping',
    group: 'PDF linework',
    label: 'Snap to annotation',
    description: 'Frames, leaders, tags and dimensions of the drawing.',
    apps: ['pdf'],
    default: 'by-zoom',
    validate: oneOf(SNAP_TO_ANNOTATION),
    legacy: {
      key: 'auxx-pdf-linework-snap',
      // Version 1 had no such field: it reads as none (the default).
      read: (raw) => oneOf(SNAP_TO_ANNOTATION)(lineworkField(raw, 'snapToAnnotation')),
    },
  },
  'snapping.snapGuideLines': {
    id: 'snapping.snapGuideLines',
    page: 'snapping',
    group: 'PDF linework',
    label: 'Snap to guide lines',
    description: 'The guide lines pulled out of the rulers, and their crossings.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
  },
  'units.pdfLengths': {
    id: 'units.pdfLengths',
    page: 'units',
    group: 'Lengths',
    label: 'Show lengths in',
    apps: ['pdf'],
    default: 'mm',
    validate: oneOf<PdfLengthUnitsPreference>(['mm', 'in']),
    legacy: {
      key: 'auxx-pdf-frame',
      read: (raw) => oneOf<PdfLengthUnitsPreference>(['mm', 'in'])(field(raw, 'units')),
    },
  },
  'units.signatureDateFormat': {
    id: 'units.signatureDateFormat',
    page: 'units',
    group: 'Dates',
    label: 'Signature date format',
    apps: ['pdf'],
    default: null,
    validate: nullable(oneOf(SIGNATURE_DATE_FORMATS)),
    legacy: {
      key: 'auxx-pdf-signature-preferences',
      read: (raw) =>
        field(raw, 'version') === 1
          ? oneOf(SIGNATURE_DATE_FORMATS)(field(raw, 'dateFormat'))
          : undefined,
    },
  },
  'pdfMarkup.authorName': {
    id: 'pdfMarkup.authorName',
    page: 'pdf-markup',
    group: 'Markups',
    label: 'Author name',
    description: 'Written on every new markup and comment.',
    apps: ['pdf'],
    default: '',
    validate: authorName,
    legacy: {
      key: 'auxx-pdf-author',
      read: (raw) => (raw === null ? undefined : normalizeAuthorPreference(raw)),
    },
  },
  'pdfMarkup.drawingTags': {
    id: 'pdfMarkup.drawingTags',
    page: 'pdf-markup',
    group: 'Markups',
    label: 'Drawing tags',
    description: 'The words in view titles that name an aspect.',
    apps: ['pdf'],
    default: null,
    validate: (value) => (value === null ? null : Array.isArray(value) ? value : undefined),
    legacy: {
      key: 'auxx-pdf-drawing-tags',
      read: (raw) => {
        const value = parsed(raw)
        return Array.isArray(value) ? value : undefined
      },
    },
  },
  'pdfMarkup.linkPreviews': {
    id: 'pdfMarkup.linkPreviews',
    page: 'pdf-markup',
    group: 'View',
    label: 'Link previews',
    description: 'Hovering a link shows where it goes.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
    legacy: { key: 'auxx-pdf-link-previews', read: (raw) => (raw === 'off' ? false : undefined) },
  },
  'pdfMarkup.crosshairs': {
    id: 'pdfMarkup.crosshairs',
    page: 'pdf-markup',
    group: 'View',
    label: 'Crosshairs',
    description: 'Two thin lines across a page tile that meet at the mouse.',
    apps: ['pdf'],
    default: false,
    validate: isBoolean,
  },
  'pdfMarkup.showChanges': {
    id: 'pdfMarkup.showChanges',
    page: 'pdf-markup',
    group: 'View',
    label: 'Show changes',
    description: 'Outline what the latest issue changed on a project’s sheets.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
    legacy: { key: 'auxx-pdf-show-changes', read: (raw) => (raw === 'off' ? false : undefined) },
  },
  'pdfMarkup.overlayColors': {
    id: 'pdfMarkup.overlayColors',
    page: 'pdf-markup',
    group: 'View',
    label: 'Overlay colors',
    description: 'The pair an overlay compares two sheets in; a line on both reads black.',
    apps: ['pdf'],
    default: 'red-green',
    validate: oneOf(OVERLAY_COLOR_PAIRS),
  },
  'pdfMarkup.overlayLegend': {
    id: 'pdfMarkup.overlayLegend',
    page: 'pdf-markup',
    group: 'View',
    label: 'Overlay legend',
    description: 'A legend on the page saying what an overlay’s colors mean.',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
  },
  'startup.openLast': {
    id: 'startup.openLast',
    page: 'saving',
    group: 'Startup',
    label: 'Open the last document at startup',
    apps: 'all',
    default: false,
    validate: isBoolean,
    legacy: {
      key: 'auxx-first-run-v1',
      read: (raw) => (field(raw, 'openLastAtStartup') === true ? true : undefined),
    },
  },
  // Synced, not shown: written on every switch.
  'startup.lastWorkspace': {
    id: 'startup.lastWorkspace',
    page: 'saving',
    group: 'Startup',
    label: 'Last workspace',
    apps: 'all',
    default: null,
    validate: nullable(isString),
    shown: false,
  },
  // Synced, not shown: written by New project's Saved in.
  'saving.newProjectPlace': {
    id: 'saving.newProjectPlace',
    page: 'saving',
    group: 'New projects',
    label: 'Saved in',
    apps: 'all',
    default: null,
    validate: nullable(isString),
    shown: false,
  },
  // Synced, not shown: edited where it is today.
  'pdfMarkup.takeoffHiddenQuantities': {
    id: 'pdfMarkup.takeoffHiddenQuantities',
    page: 'pdf-markup',
    group: 'Takeoff',
    label: 'Hidden quantity columns',
    apps: ['pdf'],
    default: [],
    validate: hiddenQuantities,
    shown: false,
    legacy: {
      key: 'auxx-pdf-takeoff',
      read: (raw) => {
        if (field(raw, 'version') !== 1) return undefined
        const value = field(raw, 'hiddenQuantities')
        return Array.isArray(value) ? ([2, 3] as const).filter((n) => value.includes(n)) : undefined
      },
    },
  },
  // Synced, not shown: edited by the panel's toggle.
  'pdfMarkup.takeoffFollowSelection': {
    id: 'pdfMarkup.takeoffFollowSelection',
    page: 'pdf-markup',
    group: 'Takeoff',
    label: 'Follow selection',
    apps: ['pdf'],
    default: true,
    validate: isBoolean,
    shown: false,
  },
  // Synced, not shown (`UP-Z`): edited in Match properties' bar.
  'pdfMarkup.matchProperties': {
    id: 'pdfMarkup.matchProperties',
    page: 'pdf-markup',
    group: 'Match properties',
    label: 'Match properties options',
    apps: ['pdf'],
    default: null,
    validate: nullable(matchProperties),
    shown: false,
    legacy: {
      key: 'auxx-pdf-match-properties',
      read: (raw) => (field(raw, 'version') === 1 ? matchProperties(parsed(raw)) : undefined),
    },
  },
  // Synced, not shown: edited where the copied list is ticked.
  'pdfMarkup.copyFieldTicks': {
    id: 'pdfMarkup.copyFieldTicks',
    page: 'pdf-markup',
    group: 'Match properties',
    label: 'Copied field ticks',
    apps: ['pdf'],
    default: null,
    validate: nullable(copyFieldTicks),
    shown: false,
  },
  'keyboard.bindings': {
    id: 'keyboard.bindings',
    page: 'keyboard',
    group: 'Shortcuts',
    label: 'Keyboard shortcuts',
    apps: 'all',
    default: DEFAULT_KEYBOARD_BINDINGS,
    validate: validateKeyboardBindings,
    mergeOverride: mergeKeyboardOverride,
    // The Keyboard page draws its own rows, not a generic preference row.
    shown: false,
  },
}

/** Every id, in the registry's (and the pages') order. */
export const PREFERENCE_IDS = Object.keys(PREFERENCE_DEFINITIONS) as PreferenceId[]

/** The definition of `id`, or undefined for an id this release does not know. */
export function preferenceDefinition(id: string): PreferenceDefinition<unknown> | undefined {
  return Object.hasOwn(PREFERENCE_DEFINITIONS, id)
    ? (PREFERENCE_DEFINITIONS[id as PreferenceId] as PreferenceDefinition<unknown>)
    : undefined
}

/** A row of both apps: one value captioned *Builder & PDF* until split (UP8). */
export function isLinkedPreference(
  definition: Pick<PreferenceDefinition<unknown>, 'apps'>,
): boolean {
  return !PDF_ONLY && definition.apps !== 'all' && definition.apps.length === 2
}

/** Whether the build has an app the preference is for (Auxx PDF alone has no builder rows). */
export function isPreferenceOffered(
  definition: Pick<PreferenceDefinition<unknown>, 'apps'>,
  pdfOnly = PDF_ONLY,
): boolean {
  return !pdfOnly || definition.apps === 'all' || definition.apps.includes('pdf')
}

/** The definitions of `page` in registry order, shown ones only. */
export function preferencesOfPage(page: PreferencePageId): PreferenceDefinition<unknown>[] {
  return PREFERENCE_IDS.map(
    (id) => PREFERENCE_DEFINITIONS[id] as PreferenceDefinition<unknown>,
  ).filter(
    (definition) =>
      definition.page === page && definition.shown !== false && isPreferenceOffered(definition),
  )
}

/**
 * Defaults that differ in the desktop app (open point "Restore by default on desktop?"; awaiting
 * the owner's confirmation): "Open the last document at startup" is on, so the windows of the last
 * session reopen (DW5) as macOS document apps do. The web keeps the registry's defaults. Set by the
 * desktop entry before any store reads (`setPreferenceDefaults`).
 */
export const DESKTOP_PREFERENCE_DEFAULTS: Readonly<Partial<PreferenceValues>> = Object.freeze({
  'startup.openLast': true,
})

/**
 * Replaces the defaults of `defaults`' ids for this page: a target's entry calls it once, before
 * the first store is made, for the defaults that differ on it. A saved value equal to the new
 * default then counts as a reset, as any default does.
 */
export function setPreferenceDefaults(defaults: Readonly<Partial<PreferenceValues>>): void {
  for (const [id, value] of Object.entries(defaults)) {
    const definition = preferenceDefinition(id)
    if (definition && definition.validate(value) !== undefined)
      (definition as { default: unknown }).default = value
  }
}
