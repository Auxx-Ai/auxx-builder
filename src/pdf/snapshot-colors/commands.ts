/**
 * Colors… on snapshots: which selected markups it edits, what the dialog opens with, and the one
 * undoable command that writes the same `colors` on every selected snapshot. The asset is never
 * changed; the screen and the export draw it through the mode (`src/pdf/color-processing/`).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  DEFAULT_PICTURE_COLORS,
  normalizePictureColors,
  PDF_PICTURE_COLOR_MODES,
  type PdfPictureColorMode,
  type PdfPictureColors,
  pictureColorsSignature,
} from '../color-processing/colors'
import { setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { stampTakesColors } from '../model/stamp'

export const SNAPSHOT_COLORS_REASONS = Object.freeze({
  none: 'Select a snapshot',
  locked: 'The selected snapshots are locked',
})

/** The modes as the dialog and the Types dialog name them, Bluebeam's names. */
export const SNAPSHOT_COLOR_MODE_LABELS: Readonly<Record<PdfPictureColorMode, string>> =
  Object.freeze({
    none: 'None',
    grayscale: 'Grayscale',
    'black-and-white': 'Black & White',
    colorize: 'Colorize',
    modify: 'Modify colors',
  })

/** The Mode select's options. */
export const SNAPSHOT_COLOR_MODE_OPTIONS = PDF_PICTURE_COLOR_MODES.map((value) => ({
  value,
  label: SNAPSHOT_COLOR_MODE_LABELS[value],
}))

/** A stamp that takes a color mode (a snapshot). */
export type PdfColorableStamp = Extract<PdfMarkup, { kind: 'stamp' }>

/** The markups among `markups` Colors… edits: the snapshots. */
export const colorableSnapshots = (markups: readonly PdfMarkup[]): PdfColorableStamp[] =>
  markups.filter(
    (markup): markup is PdfColorableStamp =>
      markup.kind === 'stamp' && stampTakesColors(markup.geometry.source),
  )

/** Why Colors… is not offered for the selected markups, or null. */
export function snapshotColorsReason(markups: readonly PdfMarkup[]): string | null {
  const snapshots = colorableSnapshots(markups)
  if (!snapshots.length) return SNAPSHOT_COLORS_REASONS.none
  return snapshots.every((markup) => markup.locked) ? SNAPSHOT_COLORS_REASONS.locked : null
}

/**
 * What the dialog opens with: the snapshots' colors when they share them, else the first one's; a
 * snapshot without (saved before schema 52, imported) reads as drawn: no mode, white kept.
 */
export function snapshotColorsOf(snapshots: readonly PdfColorableStamp[]): PdfPictureColors {
  const first = snapshots[0]?.geometry.colors
  return normalizePictureColors(first ?? { mode: 'none', whiteTransparent: false })
}

/** Whether the snapshots differ in their colors (the dialog says so). */
export const snapshotColorsMixed = (snapshots: readonly PdfColorableStamp[]): boolean =>
  new Set(
    snapshots.map((markup) =>
      pictureColorsSignature(markup.geometry.colors ?? { mode: 'none', whiteTransparent: false }),
    ),
  ).size > 1

/** What Reset goes back to: no mode, white transparent (Q8). */
export const resetSnapshotColors = (): PdfPictureColors => structuredClone(DEFAULT_PICTURE_COLORS)

/**
 * One undoable command: `colors` (normalized) on every unlocked snapshot of `markups`. A locked
 * one is left out; none left refuses.
 */
export function setSnapshotColorsMutation(
  markups: readonly PdfMarkup[],
  colors: PdfPictureColors,
): HistoryMutation<PdfDocument> {
  const normalized = normalizePictureColors(colors)
  const targets = colorableSnapshots(markups).filter((markup) => !markup.locked)
  return setMarkupGeometriesMutation(
    targets.map((markup) => ({
      id: markup.id,
      geometry: { ...structuredClone(markup.geometry), colors: structuredClone(normalized) },
    })),
  )
}
