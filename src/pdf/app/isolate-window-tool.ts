/**
 * The rectangle pick of View › Hide/Isolate › Isolate window: the Snapshot tool's region drawing
 * (drag, or click two corners, clipped to the page) under its own id and status row, without the
 * shape field, as Page labels from region does (`../labels/region-tool.ts`). Its last step carries
 * the rectangle and ends; the app makes the tab's place isolate of it. Escape ends the pick with
 * nothing isolated.
 */
import type { PdfHostedTool } from '../tools/common'
import {
  PDF_SNAPSHOT_TOOL,
  type PdfSnapshotRegion,
  snapshotBusy,
  type SnapshotToolState,
  withSnapshotRequests,
} from '../tools/snapshot'

export const PDF_ISOLATE_WINDOW_TOOL_ID = 'pdf-isolate-window'

const ISOLATE_WINDOW_TOOL = {
  ...PDF_SNAPSHOT_TOOL,
  id: PDF_ISOLATE_WINDOW_TOOL_ID,
  label: 'Isolate window',
  statusRow: (state: SnapshotToolState) => ({
    label: 'Isolate window',
    className: 'pdf-tool-status pdf-isolate-window-tool-status',
    slot: 'after' as const,
    title: 'Isolate window',
    prompt: snapshotBusy(state)
      ? 'Click or release at the opposite corner.'
      : 'Drag a box around what to keep; everything outside dims. Escape cancels.',
    error: state.inner.error || null,
    cancel: { label: 'Cancel Isolate window', command: { run: 'host-cancel' as const } },
  }),
}

/**
 * The tool as the host runs it: the drawn rectangle goes to `onWindow`. Escape before the first
 * corner ends the pick (the drawing tools stay armed; a pick does not); after it, Escape drops the
 * corner as in Snapshot.
 */
export function pdfIsolateWindowTool(
  onWindow: (region: PdfSnapshotRegion) => void,
): PdfHostedTool<SnapshotToolState> {
  const tool = withSnapshotRequests(ISOLATE_WINDOW_TOOL, onWindow)
  return {
    ...tool,
    reduce: (state, event, context) =>
      event.type === 'escape' && !snapshotBusy(state)
        ? { state, done: true }
        : tool.reduce(state, event, context),
  }
}
