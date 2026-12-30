/**
 * The short bar of Simplify's special tools in the PDF app, for the selection and for the Edit
 * sketch session alike: while `pdfSimplifyToolStore` holds an open tool, this bar takes the action
 * bar's place (as a modify tool's does), draws its preview on the page (`pdfSimplifyPreviewStore`)
 * and applies as one step: one undo step of the document on the selection, one session step in the
 * session (the field `sketch.simplify`). It closes itself when what it acts on is gone (the
 * selection emptied, the session ended).
 */
import { useEffect, useMemo } from 'react'
import type { HistoryMutation } from '../../shell/history/document-history'
import { toast } from '../../ui/components/sonner'
import {
  SimplifyToolBar,
  type SimplifyToolValueField,
  simplifyAngleField,
} from '../../ui/simplify-tool-bar'
import { pdfSimplifyPreviewStore } from '../edit/simplify-preview'
import { pdfSimplifyMutation } from '../edit/simplify'
import {
  type PdfSimplifyToolOpen,
  pdfSelectionLengthScale,
  pdfSimplifyFieldScale,
  pdfSimplifySelectionTool,
  pdfSimplifyToolStore,
  pdfSimplifyToolToast,
  pdfSimplifyToPaper,
  rememberPdfSimplifyTool,
} from '../edit/simplify-tool'
import type { PdfLengthScale } from '../measure/length-scale'
import { pdfSketchSimplifyTool, pdfSketchSimplifyValue } from '../measure/sketch/sketch-simplify'
import { pdfSketchLengthScale, type PdfSketchState } from '../measure/sketch/sketch-session'
import type { PdfDocument } from '../model/document'
import type { PdfDisplayUnits } from './format'

export interface PdfSimplifyToolBarHostProps {
  open: PdfSimplifyToolOpen
  /** The active document as it is now. */
  document: PdfDocument | undefined
  selectedIds: readonly string[]
  /** The running sketch session's state (Edit sketch), or null. */
  sketch: PdfSketchState | null
  paperUnits: PdfDisplayUnits
  /** Saves a mutation as one undo step; the refusal, or null. */
  run(mutation: HistoryMutation<PdfDocument>): string | null
  /** The document's Undo (the toast's). */
  undo(): void
  /** Sends the session's Simplify field this value (`pdfSketchSimplifyValue`). */
  sendSession(value: string): void
}

/** The value field through `scale` (lengths in the tool's units, `pdfSimplifyFieldScale`). */
function valueField(open: PdfSimplifyToolOpen, scale: PdfLengthScale): SimplifyToolValueField {
  if (open.tool === 'square') return simplifyAngleField(open.value)
  return {
    text: scale.format(open.value / scale.ratio),
    parse: (text) => {
      const result = scale.parse(text)
      return result.ok ? result.millimeters * scale.ratio : null
    },
  }
}

export function PdfSimplifyToolBarHost(props: PdfSimplifyToolBarHostProps) {
  const { open, document, selectedIds, sketch, paperUnits } = props
  const view = useMemo(() => {
    if (!document) return null
    if (open.target === 'selection') {
      const tool = pdfSimplifySelectionTool(document, selectedIds, open)
      if (!tool.plan.offered) return null
      const scale = pdfSimplifyFieldScale(
        open.tool,
        pdfSelectionLengthScale(document, selectedIds, paperUnits),
        paperUnits,
      )
      return {
        summary: tool.summary,
        preview: tool.preview,
        field: valueField(open, scale),
        apply: () => {
          if (!tool.plan.results.length) return
          const refusal = props.run(pdfSimplifyMutation(tool.plan))
          if (refusal) return void toast.error(refusal)
          toast(pdfSimplifyToolToast(document, tool.plan, open.tool), {
            id: 'pdf-simplify',
            action: { label: 'Undo', onClick: () => props.undo() },
          })
        },
      }
    }
    if (!sketch?.machine.session) return null
    const sessionScale = pdfSketchLengthScale(document, sketch, paperUnits)
    const run = { tool: open.tool, value: pdfSimplifyToPaper(open, sessionScale) }
    const tool = pdfSketchSimplifyTool(sketch, sessionScale, run)
    if (!tool) return null
    const scale = pdfSimplifyFieldScale(open.tool, sessionScale, paperUnits)
    return {
      summary: tool.summary,
      preview:
        tool.preview && tool.pageId
          ? {
              markups: [
                { markupId: '', session: true as const, pageId: tool.pageId, ...tool.preview },
              ],
            }
          : null,
      field: valueField(open, scale),
      apply: () => {
        if (tool.summary.count) props.sendSession(pdfSketchSimplifyValue(run))
      },
    }
    // The callbacks (`run`, `undo`, `sendSession`) are read when pressed.
  }, [open, document, selectedIds, sketch, paperUnits])
  useEffect(() => {
    pdfSimplifyPreviewStore.set(view?.preview ?? null)
  }, [view])
  useEffect(() => () => pdfSimplifyPreviewStore.set(null), [])
  useEffect(() => {
    if (!view) pdfSimplifyToolStore.set(null)
  }, [view])
  if (!view) return null
  return (
    <SimplifyToolBar
      key={`${open.target}:${open.tool}`}
      tool={open.tool}
      summary={view.summary}
      field={view.field}
      onValue={(value) => pdfSimplifyToolStore.set({ ...open, value })}
      onCancel={() => pdfSimplifyToolStore.set(null)}
      onApply={() => {
        rememberPdfSimplifyTool(open)
        pdfSimplifyToolStore.set(null)
        view.apply()
      }}
    />
  )
}
