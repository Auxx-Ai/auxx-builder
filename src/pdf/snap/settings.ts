/**
 * The PDF app's snap settings (PDF-3 brief, decision 11): the builder's `SnapSettings` with its
 * defaults, saved per browser under `auxx-pdf-snap` (version 1, the builder's own serialization),
 * apart from the design app's `auxx-builder-snap-v1`. Plus the snap toolbar's PDF options (no wall
 * or section entries) and the held modifiers (Alt suspends, Shift inverts orthogonal), a narrow
 * copy of the design app's `gestureSnapSettings` (`src/app/snap-preference.ts`), which the PDF app
 * may not import.
 *
 * Since the preferences delivery the snap settings and the linework options are thin reads of the
 * registry (`snapping.pdfModes`, the settings' text kept opaque there and read in depth here;
 * `snapping.joinDashed`, `snapping.snapHatching`, `snapping.snapToAnnotation`); the old keys are
 * read once by the move and no longer written.
 */
import {
  angleIncrementDeg,
  DEFAULT_SNAP_SETTINGS,
  readSnapSettings,
  resolveSnapSettings,
  type SnapAngleSettings,
  type SnapKind,
  type SnapSettings,
  writeSnapSettings,
} from '../../editor/snap/settings'
import { preferenceStoreFor } from '../../shell/preference-store-for'
import type { SnapToolbarChoice, SnapToolbarProps, SnapToolbarSwitch } from '../../ui/snap-toolbar'
import { DEFAULT_PDF_SNAP_RELEVANCE_MODE, type PdfSnapRelevanceMode } from './relevance'

export const PDF_SNAP_PREFERENCE_KEY = 'auxx-pdf-snap'
/** The stored value's version (the builder's `SNAP_SETTINGS_VERSION`). */
export const PDF_SNAP_PREFERENCE_VERSION = 1

/** The settings in the registry's text: the builder's defaults for none (null) or unreadable. */
export function pdfSnapPreferenceFromText(text: string | null): SnapSettings {
  return text === null ? DEFAULT_SNAP_SETTINGS : readSnapSettings(text)
}

/** The text the registry saves for `settings`: null for the defaults, so nothing is stored. */
export function pdfSnapPreferenceText(settings: SnapSettings): string | null {
  const text = writeSnapSettings(settings)
  return text === writeSnapSettings(DEFAULT_SNAP_SETTINGS) ? null : text
}

/** The stored settings, or the builder's defaults when none or unreadable. */
export function readPdfSnapPreference(storage: Pick<Storage, 'getItem'>): SnapSettings {
  return pdfSnapPreferenceFromText(preferenceStoreFor(storage).get('snapping.pdfModes', 'pdf'))
}

export function writePdfSnapPreference(
  storage: Pick<Storage, 'setItem'>,
  settings: SnapSettings,
): void {
  preferenceStoreFor(storage).set('snapping.pdfModes', pdfSnapPreferenceText(settings), 'pdf')
}

/**
 * How the page's linework is offered to snapping (decisions L1 and L3): dashed pieces joined into
 * one line, hatching left out. Read time always computes both; these only choose the targets
 * offered. Plus the Snap to annotation switch.
 */
export interface PdfLineworkSnapOptions {
  /** Offer collinear dashed pieces as one joined line (default on). */
  joinDashed: boolean
  /** Offer hatch segments as targets (default off). */
  snapHatching: boolean
  /**
   * Snap to annotation (R6): `by-zoom` (default) the zoom floors and the tool's role, `always`
   * annotation as ordinary lines, `never` no annotation at all but for Count (R12; `PdfSnapRelevanceMode`).
   */
  snapToAnnotation: PdfSnapRelevanceMode
}

export const DEFAULT_PDF_LINEWORK_SNAP_OPTIONS: PdfLineworkSnapOptions = Object.freeze({
  joinDashed: true,
  snapHatching: false,
  snapToAnnotation: DEFAULT_PDF_SNAP_RELEVANCE_MODE,
})

/** Saved apart from `auxx-pdf-snap`, so the builder's `SnapSettings` serialization is untouched. */
export const PDF_LINEWORK_SNAP_PREFERENCE_KEY = 'auxx-pdf-linework-snap'
/** Version 2 adds `snapToAnnotation`; version 1 values are still read. */
export const PDF_LINEWORK_SNAP_PREFERENCE_VERSION = 2

const RELEVANCE_MODES: readonly PdfSnapRelevanceMode[] = ['by-zoom', 'always', 'never']

/** The stored linework options (the registry's three values), the defaults where none is saved. */
export function readPdfLineworkSnapPreference(
  storage: Pick<Storage, 'getItem'>,
): PdfLineworkSnapOptions {
  const store = preferenceStoreFor(storage)
  const options: PdfLineworkSnapOptions = {
    joinDashed: store.get('snapping.joinDashed', 'pdf'),
    snapHatching: store.get('snapping.snapHatching', 'pdf'),
    snapToAnnotation: store.get('snapping.snapToAnnotation', 'pdf'),
  }
  return sameLineworkOptions(options, DEFAULT_PDF_LINEWORK_SNAP_OPTIONS)
    ? DEFAULT_PDF_LINEWORK_SNAP_OPTIONS
    : options
}

export function writePdfLineworkSnapPreference(
  storage: Pick<Storage, 'setItem'>,
  options: PdfLineworkSnapOptions,
): void {
  const store = preferenceStoreFor(storage)
  store.set('snapping.joinDashed', options.joinDashed, 'pdf')
  store.set('snapping.snapHatching', options.snapHatching, 'pdf')
  store.set('snapping.snapToAnnotation', options.snapToAnnotation, 'pdf')
}

/** Whether two sets of linework options are the same. */
export const sameLineworkOptions = (a: PdfLineworkSnapOptions, b: PdfLineworkSnapOptions) =>
  a.joinDashed === b.joinDashed &&
  a.snapHatching === b.snapHatching &&
  a.snapToAnnotation === b.snapToAnnotation

/** The snap menu's switches for the linework options (under the snap kinds). */
export function pdfLineworkSnapSwitches(
  options: PdfLineworkSnapOptions,
  onChange: (options: PdfLineworkSnapOptions) => void,
): SnapToolbarSwitch[] {
  return [
    {
      id: 'join-dashed',
      label: 'Join dashed lines',
      checked: options.joinDashed,
      onCheckedChange: (checked) => onChange({ ...options, joinDashed: checked }),
    },
    {
      id: 'snap-hatching',
      label: 'Snap to hatching',
      checked: options.snapHatching,
      onCheckedChange: (checked) => onChange({ ...options, snapHatching: checked }),
    },
  ]
}

/** The snap menu's Guide lines switch, after the linework's. */
export function pdfGuideLineSnapSwitch(
  on: boolean,
  onChange: (on: boolean) => void,
): SnapToolbarSwitch {
  return {
    id: 'snap-guide-lines',
    label: 'Guide lines',
    checked: on,
    onCheckedChange: onChange,
  }
}

/** The snap menu's Snap to annotation choice (R6), under the linework switches. */
export function pdfLineworkSnapChoices(
  options: PdfLineworkSnapOptions,
  onChange: (options: PdfLineworkSnapOptions) => void,
): SnapToolbarChoice[] {
  return [
    {
      id: 'snap-to-annotation',
      label: 'Snap to annotation',
      value: options.snapToAnnotation,
      options: [
        { value: 'by-zoom', label: 'By zoom' },
        { value: 'always', label: 'Always' },
        { value: 'never', label: 'Never' },
      ],
      onValueChange: (value) =>
        onChange({
          ...options,
          snapToAnnotation: RELEVANCE_MODES.includes(value as PdfSnapRelevanceMode)
            ? (value as PdfSnapRelevanceMode)
            : DEFAULT_PDF_SNAP_RELEVANCE_MODE,
        }),
    },
  ]
}

/** The snap kinds the PDF tools produce, in the toolbar's menu order. */
export const PDF_SNAP_KIND_OPTIONS: readonly { kind: SnapKind; label: string }[] = Object.freeze([
  { kind: 'endpoint', label: 'Endpoints' },
  { kind: 'midpoint', label: 'Midpoints' },
  { kind: 'intersection', label: 'Intersections' },
  { kind: 'nearest', label: 'Nearest on line' },
  { kind: 'center', label: 'Centers' },
  { kind: 'quadrant', label: 'Quadrants' },
  { kind: 'tangent', label: 'Tangent' },
  { kind: 'perpendicular', label: 'Perpendicular' },
  { kind: 'parallel', label: 'Parallel' },
  { kind: 'alignment', label: 'Alignment tracking' },
  { kind: 'extension', label: 'Extension' },
  { kind: 'equal-length', label: 'Equal length' },
])

/** The snap toolbar's options for the PDF app (spread into `<SnapToolbar>` with its state). */
export const PDF_SNAP_TOOLBAR_OPTIONS: Pick<
  SnapToolbarProps,
  'kindOptions' | 'angleLabel' | 'angleNote' | 'wallFaces'
> = Object.freeze({
  kindOptions: PDF_SNAP_KIND_OPTIONS,
  angleLabel: 'Angle: markups and measurements',
  angleNote: null,
  wallFaces: false,
})

/** The angle "Orthogonal" as a user choice: hard, so lines stay exactly on the axes. */
const ORTHOGONAL: SnapAngleSettings = Object.freeze({
  mode: 'orthogonal',
  incrementDeg: 90,
  base: 'absolute',
  strength: 'hard',
})

/**
 * The settings for one gesture with the held modifiers: Shift inverts orthogonal (the tool's own
 * angle when it already is), Alt (Option) suspends snapping. The stored settings are unchanged.
 */
export function pdfGestureSnapSettings(
  settings: SnapSettings,
  modifiers: { shift?: boolean; alt?: boolean } = {},
): SnapSettings {
  let result = settings
  if (modifiers.shift) {
    const angle = resolveSnapSettings('sketch', settings).angle
    const orthogonal =
      angle.mode !== 'off' && angleIncrementDeg(angle) === 90 && angle.base === 'absolute'
    result = orthogonal ? { ...result, angle: null } : { ...result, angle: { ...ORTHOGONAL } }
  }
  if (modifiers.alt) result = { ...result, master: false }
  return result
}
