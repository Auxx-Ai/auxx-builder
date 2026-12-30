/**
 * The Visual Search tool (`VS`; Measure menu): the Snapshot tool's rectangle drawing (drag, or
 * click two corners, clipped to the page) under its own id and status row, as Isolate window does
 * (`../app/isolate-window-tool.ts`). The box drawn goes to `onBox`, which reads the template and
 * shows its preview in the Visual Search section. The tool stays on after the box: the box is
 * edited by its grips while it runs (`./box-edit.ts`, mounted by the overlay), Delete or Backspace
 * removes it, and a new box replaces it. Escape before the first corner ends the tool, and the box
 * leaves the page with it.
 */
import type { PdfHostedTool, PdfToolStep } from '../tools/common'
import {
  PDF_SNAPSHOT_TOOL,
  type PdfSnapshotRegion,
  snapshotBusy,
  type SnapshotToolState,
  type SnapshotToolStep,
  withSnapshotRequests,
} from '../tools/snapshot'

export const PDF_VISUAL_SEARCH_TOOL_ID = 'pdf-visual-search'
export const PDF_VISUAL_SEARCH_CHORD = 'vs'

const VISUAL_SEARCH_TOOL = {
  ...PDF_SNAPSHOT_TOOL,
  id: PDF_VISUAL_SEARCH_TOOL_ID,
  label: 'Visual Search',
  statusRow: (state: SnapshotToolState) => ({
    label: 'Visual Search',
    className: 'pdf-tool-status pdf-visual-search-tool-status',
    slot: 'after' as const,
    title: 'Visual Search',
    prompt: snapshotBusy(state)
      ? 'Click or release at the opposite corner.'
      : 'Drag a box around one symbol; lines that cross the box are left out. Drag its grips to change it, Delete removes it. Escape ends.',
    error: state.inner.error || null,
    cancel: { label: 'Close Visual Search', command: { run: 'host-cancel' as const } },
  }),
}

/**
 * The tool as the host runs it: the drawn box goes to `onBox` and the tool stays on for the next
 * (the Snapshot rectangle ends with its region; this one does not). `onBusy` hears whether a first
 * corner is placed, so Delete reaches the tool's step back then and removes the box otherwise.
 */
export function pdfVisualSearchTool(
  onBox: (region: PdfSnapshotRegion) => void,
  onBusy?: (busy: boolean) => void,
): PdfHostedTool<SnapshotToolState> {
  const tool = withSnapshotRequests(VISUAL_SEARCH_TOOL, onBox)
  const told = (step: PdfToolStep<SnapshotToolState>) => {
    onBusy?.(snapshotBusy(step.state))
    return step
  }
  return {
    ...tool,
    begin: (context) => {
      onBusy?.(false)
      return tool.begin(context)
    },
    reduce: (state, event, context) => {
      if (event.type === 'escape' && !snapshotBusy(state)) return told({ state, done: true })
      const step = tool.reduce(state, event, context) as SnapshotToolStep
      if (!step.request) return told(step)
      const { done: _ended, ...kept } = step
      return told(kept)
    },
  }
}
