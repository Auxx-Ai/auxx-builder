/**
 * What an Edit sketch session's Simplify ▾ shows and runs, from its bar field: the ribbon's button
 * and, while the ribbon's buttons do not show, the bar's.
 */
import type { StatusFieldEmit } from '../../shell/ui/tool-status-bar'
import type { SketchSimplifyCommand } from '../../ui/sketch-simplify-button'
import { pdfSimplifyPreviewStore } from '../edit/simplify-preview'
import { openPdfSimplifyTool } from '../edit/simplify-tool'
import type { PdfAppStatusField } from '../tools/common'

type SimplifyField = Extract<PdfAppStatusField, { kind: 'simplify' }>

/** Hovering draws the session's nodes that go and stay on the page (`pdfSimplifyPreviewStore`). */
export function pdfSessionSimplify(
  field: SimplifyField,
  emit: StatusFieldEmit<PdfAppStatusField>,
): SketchSimplifyCommand {
  const cleanUp = field.cleanUp
  return {
    count: field.count,
    texts: field.hint,
    preview: (on) =>
      pdfSimplifyPreviewStore.set(
        on && field.preview
          ? { markups: [{ markupId: '', session: true, ...field.preview }] }
          : null,
      ),
    run: () => emit(field, 'run'),
    // The special tools: Remove spikes at once, the others open the short bar.
    openTool: (tool) =>
      tool === 'spikes'
        ? emit(field, 'spikes')
        : openPdfSimplifyTool('session', tool, { paper: field.paper }),
    // Close gaps & clean up, in a region session.
    ...(cleanUp
      ? {
          cleanUp: {
            count: cleanUp.count,
            run: () => emit(field, cleanUp.value),
            preview: (on: boolean) =>
              emit({ ...field, field: cleanUp.hoverField }, on ? 'all' : ''),
          },
        }
      : {}),
  }
}
