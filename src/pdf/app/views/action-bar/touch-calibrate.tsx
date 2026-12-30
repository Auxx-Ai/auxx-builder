import type { ReactNode } from 'react'
import { ActionBarButton } from '../../../../shell/ui/editor-action-status'
import { useTouchPointer } from '../../../../ui/lib/pointer-kind'
import { pageScaleOf } from '../../../measure/regions'
import { isMeasurementMarkup, measurementScale } from '../../../measure/scale'
import type { PdfDocument } from '../../../model/document'
import { isMeasurementKind } from '../../../model/measurement'

/** The kinds that say something without a scale. */
const UNSCALED = new Set(['measure-angle', 'measure-count'])

/**
 * The page to calibrate: of the first selected measurement with no scale, else, while a measure
 * tool runs, the page in front; null where nothing waits for a scale.
 */
export function pageToCalibrate(
  document: PdfDocument,
  at: { selectedIds: readonly string[]; toolKind: string | undefined; pageId: string | undefined },
): string | null {
  const { selectedIds, toolKind, pageId } = at
  if (toolKind)
    return pageId &&
      isMeasurementKind(toolKind) &&
      !UNSCALED.has(toolKind) &&
      !pageScaleOf(document, pageId)
      ? pageId
      : null
  const ids = new Set(selectedIds)
  const waiting = document.records.markups.find(
    (markup) =>
      ids.has(markup.id) &&
      isMeasurementMarkup(markup) &&
      !UNSCALED.has(markup.kind) &&
      !measurementScale(document, markup),
  )
  return waiting?.pageId ?? null
}

/**
 * Calibrate in the action bar on touch, while a measurement reads Not calibrated: the Inspector's
 * way there is a sheet away. Null where it does not apply, so the bar draws no empty group.
 */
export function useTouchCalibrate(
  document: PdfDocument | null | undefined,
  at: Parameters<typeof pageToCalibrate>[1] & { editable: boolean },
  open: (pageId: string) => void,
): ReactNode {
  const touch = useTouchPointer()
  const pageId = touch && document && at.editable ? pageToCalibrate(document, at) : null
  if (!pageId) return null
  return (
    <ActionBarButton label="Calibrate" data-touch-action="calibrate" onClick={() => open(pageId)} />
  )
}
