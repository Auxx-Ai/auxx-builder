/**
 * The live preview of the Colors… dialog: while it is open, the snapshots it edits are drawn on the
 * page with the dialog's colors instead of their saved ones, nothing written until OK. One preview
 * at a time (the dialog is modal).
 */
import { useSyncExternalStore } from 'react'
import type { PdfPictureColors } from '../color-processing/colors'

let shown: { ids: ReadonlySet<string>; colors: PdfPictureColors } | null = null
const listeners = new Set<() => void>()

/** Draws the markups `ids` with `colors`; null ends the preview. */
export function setSnapshotColorsPreview(
  preview: { ids: readonly string[]; colors: PdfPictureColors } | null,
): void {
  shown = preview ? { ids: new Set(preview.ids), colors: preview.colors } : null
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The colors the preview draws `markupId` with; undefined when it is not previewed. */
export const snapshotColorsPreviewOf = (markupId: string): PdfPictureColors | undefined =>
  shown?.ids.has(markupId) ? shown.colors : undefined

/** `snapshotColorsPreviewOf`, redrawn as the preview changes. */
export function useSnapshotColorsPreview(markupId: string): PdfPictureColors | undefined {
  return useSyncExternalStore(subscribe, () => snapshotColorsPreviewOf(markupId))
}
