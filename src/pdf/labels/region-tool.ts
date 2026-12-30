/**
 * The rectangle pick of Document › Page labels from region: the Snapshot tool's region drawing
 * (drag, or click two corners, clipped to the page) under its own id and status row, which has no
 * shape field, so the region stays a rectangle. Its last step carries the region and ends; the app
 * opens the preview dialog with it.
 */
import type { PdfHostedTool } from '../tools/common'
import {
  PDF_SNAPSHOT_TOOL,
  snapshotBusy,
  type SnapshotToolState,
  withSnapshotRequests,
} from '../tools/snapshot'
import type { PdfPageRegion } from './labels-from-region'

export const PDF_LABEL_REGION_TOOL_ID = 'pdf-label-region'

const LABEL_REGION_TOOL = {
  ...PDF_SNAPSHOT_TOOL,
  id: PDF_LABEL_REGION_TOOL_ID,
  label: 'Page labels from region',
  statusRow: (state: SnapshotToolState) => ({
    label: 'Page labels from region',
    className: 'pdf-tool-status pdf-label-region-tool-status',
    slot: 'after' as const,
    title: 'Page labels from region',
    prompt: snapshotBusy(state)
      ? 'Click or release at the opposite corner.'
      : 'Drag a rectangle around the page label (the sheet number), or click its first corner.',
    error: state.inner.error || null,
    cancel: { label: 'Cancel page labels', command: { run: 'host-cancel' as const } },
  }),
}

/** The tool as the host runs it: the drawn region goes to `onRegion`. */
export function pdfLabelRegionTool(
  onRegion: (region: PdfPageRegion) => void,
): PdfHostedTool<SnapshotToolState> {
  return withSnapshotRequests(LABEL_REGION_TOOL, onRegion)
}
