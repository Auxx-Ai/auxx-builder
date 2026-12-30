/**
 * Copy and Cut with Base Point and the plan view a copy records, out of `pdf-app.tsx`. The root
 * builds them once per render with that render's values; the tool's answer runs the latest render's
 * finish (`finishLatest`, the root's ref).
 */
import { toast } from '../../../ui/components/sonner'
import { type PdfClipboardBasePoint, markupsCentre } from '../../clipboard/clipboard'
import { clipboardSourceView } from '../../clipboard/paste-views'
import { writeMarkupCopy } from '../../clipboard/system-clipboard'
import type { LevelNavigation } from '../../drawing-index/level-navigation'
import {
  clipboardBasePointRefusal,
  copySelectedMarkups,
  cutSelectedMarkups,
  type MarkupEditInput,
  pdfClipboardBasePointTool,
} from '../../edit'
import { scaleAt } from '../../measure/scale'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { pageDocumentOf } from '../../store/store-index'
import type { SheetStore } from '../../store/types'
import type { PdfHostedTool } from '../../tools/common'
import type { PdfToolId } from '../actions'

export type ClipboardBasePointKind = 'copy' | 'cut'

export type FinishClipboardBasePoint = (
  kind: ClipboardBasePointKind,
  ids: readonly string[],
  basePoint: PdfClipboardBasePoint | null,
) => void

export interface ClipboardBasePointDeps {
  activeStore: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null
  activeDocument: PdfDocument | null
  /** Read when a copy records its view (the root's `levels.nav`). */
  levelNav: () => LevelNavigation | null
  editInput: () => MarkupEditInput | null
  selectedMarkupList: () => PdfMarkup[]
  startTool: (
    id: PdfToolId,
    run: { tool: PdfHostedTool<unknown>; keepsSelection?: boolean },
  ) => void
  setClipboardVersion: (update: (version: number) => number) => void
  /** The latest render's `finishClipboardBasePoint` (the root's ref), read when the tool answers. */
  finishLatest: () => FinishClipboardBasePoint
}

export function createClipboardBasePointCommands(deps: ClipboardBasePointDeps) {
  const {
    activeStore,
    activeDocument,
    levelNav,
    editInput,
    selectedMarkupList,
    startTool,
    setClipboardVersion,
    finishLatest,
  } = deps
  /** The plan view a copy's base point is in, recorded on the clipboard. */
  const clipboardViewOf = (basePoint: PdfClipboardBasePoint) => {
    const documentId = pageDocumentOf(activeStore, basePoint.pageId)
    return documentId && activeDocument
      ? clipboardSourceView(
          levelNav(),
          documentId,
          basePoint.pageId,
          basePoint.point,
          scaleAt(activeDocument, basePoint.pageId, basePoint.point),
        )
      : null
  }
  /** The picked base point (null: the run ended without one) of the markups `ids`. */
  const finishClipboardBasePoint: FinishClipboardBasePoint = (kind, ids, basePoint) => {
    const input = editInput()
    if (!input) return
    // The selection is the one the tool started on (it was kept while the tool ran).
    input.selection.select([...ids])
    // Escape keeps the earlier clipboard.
    if (!basePoint) return
    const refusal =
      kind === 'cut'
        ? cutSelectedMarkups(input, basePoint, clipboardViewOf)
        : copySelectedMarkups(input, basePoint, clipboardViewOf)
    if (refusal) toast.error(refusal)
    if (!refusal) writeMarkupCopy(ids.length)
    setClipboardVersion((version) => version + 1)
  }
  const startClipboardBasePoint = (kind: ClipboardBasePointKind) => {
    const input = editInput()
    if (!input) return
    const refusal = clipboardBasePointRefusal(input, kind)
    if (refusal) return void toast.error(refusal)
    const markups = selectedMarkupList()
    const ids = markups.map((markup) => markup.id)
    const tool = pdfClipboardBasePointTool(
      {
        kind,
        pageIds: [...new Set(markups.map((markup) => markup.pageId))],
        fallback: { pageId: markups[0].pageId, point: markupsCentre(markups) },
      },
      // After the step: the copy or cut runs as its own command, outside the tool's reduce.
      (basePoint) => window.setTimeout(() => finishLatest()(kind, ids, basePoint), 0),
    )
    startTool(tool.id, {
      tool: tool as unknown as PdfHostedTool<unknown>,
      keepsSelection: true,
    })
  }
  return { clipboardViewOf, finishClipboardBasePoint, startClipboardBasePoint }
}
