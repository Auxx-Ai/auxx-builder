/**
 * View › Overlay: the overlay presets as a radio submenu (Discipline, Level below, Level above,
 * None; OV1, OV2), Over the drawing, Flicker and Swipe, each writing the app's overlay store
 * (`../overlay/live-overlay-store.ts`) as the scene toolbar's Overlay menu does
 * (`overlay-menu.tsx`). Spread into `PDF_ACTION_DEFINITIONS` (`actions.ts`);
 * `PdfActionState.liveOverlay` (declared here) is the store's state.
 */
import { preference, setPreference } from '../../shell/preferences'
import {
  type LiveOverlayColors,
  type LiveOverlayPreset,
  type LiveOverlayState,
  OVERLAY_COLOR_CHOICES,
  type OverlayColorsInForce,
  isOverlayColorPair,
  placementOf,
  presetLabel,
} from '../overlay/live-overlay'
import { liveOverlayStore } from '../overlay/live-overlay-store'
import type { PdfActionDefinition, PdfActionState } from './actions'

declare module './actions' {
  interface PdfActionState {
    /** The live overlays (`overlay-actions.ts`); absent: no PDF app wiring. */
    liveOverlay?: LiveOverlayState
    /** A revision overlay is on (OV3): the look's actions apply to it too. */
    revisionOverlayOn?: boolean
    /** The colors in force of the overlay on, or absent. */
    overlayColors?: OverlayColorsInForce
    /** Show legend (`pdfMarkup.overlayLegend`). */
    overlayLegend?: boolean
  }
}

/** The labels' prefix, taken off in the submenu ("Overlay: Level below"). */
export const PDF_OVERLAY_PREFIX = 'Overlay: '

const PRESET_ACTIONS: readonly { id: string; preset: LiveOverlayPreset }[] = [
  { id: 'overlay-structural-under', preset: 'discipline' },
  { id: 'overlay-level-below', preset: 'level-below' },
  { id: 'overlay-level-above', preset: 'level-above' },
  { id: 'overlay-none', preset: 'none' },
]

const NO_DOCUMENT = 'Open a PDF first'
const OVERLAY_OFF = 'Choose an overlay first'

const presetOf = (state: PdfActionState) =>
  state.liveOverlay?.custom ? null : (state.liveOverlay?.settings.preset ?? 'none')
const on = (state: PdfActionState) =>
  !!state.revisionOverlayOn ||
  (!!state.liveOverlay && (!!state.liveOverlay.custom || presetOf(state) !== 'none'))
const documentReason = (state: PdfActionState) => (state.hasDocument ? null : NO_DOCUMENT)
const lookReason = (state: PdfActionState) =>
  documentReason(state) ?? (on(state) ? null : OVERLAY_OFF)

/** Colors ▸'s row as a View › Overlay action. */
function colorsActionId(colors: LiveOverlayColors): string {
  return `overlay-colors-${colors}`
}

/** The View › Overlay ids, in menu order. */
export const PDF_OVERLAY_MENU_IDS: readonly string[] = [
  ...PRESET_ACTIONS.map(({ id }) => id),
  'overlay-over',
  'overlay-flicker',
  'overlay-swipe',
  ...OVERLAY_COLOR_CHOICES.map(({ id }) => colorsActionId(id)),
  'overlay-show-legend',
]

export const PDF_OVERLAY_ACTIONS: readonly PdfActionDefinition[] = [
  ...PRESET_ACTIONS.map(
    ({ id, preset }): PdfActionDefinition => ({
      id,
      agentSafe: true,
      menu: 'View',
      label: `${PDF_OVERLAY_PREFIX}${presetLabel(preset)}`,
      surfaces: ['menu'],
      checked: (s) => presetOf(s) === preset,
      disabled: (s) => !s.hasDocument,
      disabledReason: documentReason,
      run: () => liveOverlayStore().set({ preset, placement: null }),
    }),
  ),
  {
    id: 'overlay-over',
    agentSafe: true,
    menu: 'View',
    label: `${PDF_OVERLAY_PREFIX}Over the drawing`,
    separator: true,
    surfaces: ['menu'],
    checked: (s) => !!s.liveOverlay && placementOf(s.liveOverlay) === 'over',
    disabled: (s) => lookReason(s) !== null,
    disabledReason: lookReason,
    run: () => {
      const store = liveOverlayStore()
      store.set({ placement: placementOf(store.get()) === 'over' ? 'under' : 'over' })
    },
  },
  ...(['flicker', 'swipe'] as const).map(
    (compare): PdfActionDefinition => ({
      id: `overlay-${compare}`,
      agentSafe: true,
      menu: 'View',
      label: `${PDF_OVERLAY_PREFIX}${compare === 'flicker' ? 'Flicker' : 'Swipe'}`,
      surfaces: ['menu'],
      checked: (s) => s.liveOverlay?.settings.compare === compare,
      disabled: (s) => lookReason(s) !== null,
      disabledReason: lookReason,
      run: () => {
        const store = liveOverlayStore()
        store.set({ compare: store.get().settings.compare === compare ? 'steady' : compare })
      },
    }),
  ),
  // Colors ▸: a pair is the preferred pair too.
  ...OVERLAY_COLOR_CHOICES.map(
    ({ id, label }, index): PdfActionDefinition => ({
      id: colorsActionId(id),
      agentSafe: true,
      menu: 'View',
      label: `${PDF_OVERLAY_PREFIX}${label}`,
      ...(index === 0 && { separator: true }),
      surfaces: ['menu'],
      checked: (s) => on(s) && s.overlayColors?.choice === id,
      disabled: (s) =>
        lookReason(s) !== null || (isOverlayColorPair(id) && !!s.overlayColors?.twoColorsReason),
      disabledReason: (s) =>
        lookReason(s) ??
        (isOverlayColorPair(id) ? (s.overlayColors?.twoColorsReason ?? null) : null),
      run: () => {
        if (isOverlayColorPair(id)) setPreference('pdfMarkup.overlayColors', id, 'pdf')
        liveOverlayStore().set({ colors: id })
      },
    }),
  ),
  // Show legend: a personal preference, on by default.
  {
    id: 'overlay-show-legend',
    agentSafe: true,
    menu: 'View',
    label: `${PDF_OVERLAY_PREFIX}Show legend`,
    separator: true,
    surfaces: ['menu'],
    checked: (s) => s.overlayLegend ?? preference('pdfMarkup.overlayLegend', 'pdf'),
    run: () =>
      setPreference(
        'pdfMarkup.overlayLegend',
        !preference('pdfMarkup.overlayLegend', 'pdf'),
        'pdf',
      ),
  },
]
