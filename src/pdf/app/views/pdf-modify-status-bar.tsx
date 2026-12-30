/**
 * The action bar while a modify tool runs: its title and prompt, its fields, Cancel, and Finish
 * (the Knife's Apply).
 */
import { EditorActionStatus } from '../../../shell/ui/editor-action-status'
import {
  cancelPdfMarkupModify,
  markupFilletSize,
  markupMoveDistanceScale,
  markupOffsetDistance,
  type PdfModifyHost,
  type PdfModifyState,
  type PdfModifyStore,
  pdfMarkupModifyKey,
  type pdfModifyStatus,
  setPdfMarkupModifySplitMode,
  setPdfMarkupModifyTyped,
} from '../../edit'
import type { PdfDocument } from '../../model/document'
import type { PdfDisplayUnits } from '../format'
import { PdfModifyFields, type PdfModifyModeHandlers } from '../pdf-modify-fields'

export interface PdfModifyStatusBarProps {
  modifyStatus: NonNullable<ReturnType<typeof pdfModifyStatus>>
  modifyState: PdfModifyState
  modifyStore: PdfModifyStore | null
  modifyModeHandlers: PdfModifyModeHandlers | null
  modifyHost: () => PdfModifyHost | null
  activeDocument: PdfDocument | null
  /** The followed presentation's page (`activePresentation?.pageId`), the fields' fallback place. */
  pageId: string | null | undefined
  units: PdfDisplayUnits
}

export function PdfModifyStatusBar({
  modifyStatus,
  modifyState,
  modifyStore,
  modifyModeHandlers,
  modifyHost,
  activeDocument,
  pageId,
  units,
}: PdfModifyStatusBarProps) {
  const enter = () => {
    const modify = modifyHost()
    if (modify) pdfMarkupModifyKey(modify, 'enter')
  }
  const fallback = pageId ? { pageId, point: { x: 0, y: 0 } } : null
  return (
    <EditorActionStatus
      aria-label="Active modify tool"
      className="pdf-modify-status"
      title={modifyStatus.title}
      description={modifyStatus.prompt}
      error={modifyStatus.message || undefined}
      options={
        modifyState.session && modifyStore && modifyModeHandlers ? (
          <PdfModifyFields
            session={modifyState.session}
            units={units}
            moveDistanceScale={
              activeDocument
                ? markupMoveDistanceScale(modifyState.session, activeDocument, units)
                : null
            }
            onTyped={(value) => setPdfMarkupModifyTyped(modifyStore, value)}
            {...modifyModeHandlers}
            onSplitMode={(mode) => {
              const modify = modifyHost()
              if (modify) setPdfMarkupModifySplitMode(modify, mode)
            }}
            {...(modifyState.session.tool === 'offset' && activeDocument
              ? {
                  offsetDistance: markupOffsetDistance(
                    modifyState.session,
                    { document: activeDocument, ids: [] },
                    fallback,
                  ),
                }
              : {})}
            {...(modifyState.session.tool === 'fillet' && activeDocument
              ? {
                  filletSize: markupFilletSize(
                    modifyState.session,
                    { document: activeDocument, ids: [] },
                    fallback,
                  ),
                }
              : {})}
            onEnter={enter}
          />
        ) : undefined
      }
      cancel={{
        label: `Cancel ${modifyStatus.title.toLowerCase()}`,
        onClick: () => modifyStore && cancelPdfMarkupModify(modifyStore),
      }}
      accept={{
        // The Knife applies its cut; the other tools finish.
        ...(modifyState.session?.tool === 'knife'
          ? { label: 'Apply the cut', text: 'Apply' }
          : { label: `Finish ${modifyStatus.title.toLowerCase()}`, text: 'Finish' }),
        onClick: enter,
      }}
    />
  )
}
