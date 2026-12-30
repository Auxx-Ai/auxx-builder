/**
 * The dialogs that act on the current page, each under `PageCurrent` so it reads the live page
 * without the app re-rendering on page changes, and subscribes only while it is open: Hidden rule,
 * Copy scale, Detect rooms, Copy takeoff, (Count from legend's own dialog, given), Header and
 * footer, Detect scales.
 */
import type { ComponentProps, ReactNode } from 'react'
import {
  CopyTakeoffDialog,
  type CopyTakeoffDialogRequest,
} from '../../drawing-index/copy-takeoff-dialog'
import { copyTakeoffLevelTargets } from '../../drawing-index/copy-takeoff-levels'
import { DetectRoomsDialog } from '../../drawing-index/detect-rooms-dialog'
import {
  PdfCopyScaleDialog,
  type PdfCopyScaleRequest,
  PdfDetectScalesDialog,
  type PdfDetectScalesRequest,
} from '../../measure/ui'
import type { PdfDocument } from '../../model/document'
import { pageDocumentOf } from '../../store/store-index'
import type { SheetStore } from '../../store/types'
import type { PdfPageStore } from '../../workspace/page-store'
import type { PdfDisplayUnits } from '../format'
import { PdfHeaderFooterDialog } from '../header-footer-dialog'
import { PdfHiddenRuleDialog, type PdfHiddenRuleRequest } from '../hidden-rule-dialog'
import { PageCurrent } from '../page-current'

export interface PdfPageDialogsProps {
  pageStore: PdfPageStore
  presentationId: string | null
  /** The active PDF: the dialogs render only with one. */
  document: PdfDocument
  /** Read inside each dialog's render (`selectedPagesNow`). */
  selectedPagesNow: () => string[]
  run: ComponentProps<typeof PdfCopyScaleDialog>['run']
  units: PdfDisplayUnits
  hiddenRuleRequest: PdfHiddenRuleRequest | null
  setHiddenRuleRequest: (request: null) => void
  /** `hiddenDrawing.applyTo`. */
  applyHiddenRule: ComponentProps<typeof PdfHiddenRuleDialog>['onApply']
  copyScaleRequest: PdfCopyScaleRequest | null
  setCopyScaleRequest: (request: null) => void
  detectRoomsOpen: boolean
  setDetectRoomsOpen: (open: boolean) => void
  runRoomDetection: ComponentProps<typeof DetectRoomsDialog>['onRun']
  copyTakeoffRequest: CopyTakeoffDialogRequest | null
  setCopyTakeoffRequest: (request: null) => void
  selectedMarkups: readonly { id: string }[]
  runCopyTakeoff: ComponentProps<typeof CopyTakeoffDialog>['onCopy']
  /** `levels.nav`. */
  levelsNav: Parameters<typeof copyTakeoffLevelTargets>[1] | null
  store: SheetStore | null
  /** Count from legend's dialog (`countFromLegend.dialog`), between Copy takeoff and Header. */
  countFromLegendDialog: ReactNode
  headerFootersOpen: boolean
  setHeaderFootersOpen: (open: boolean) => void
  headerFooterAuthor: string
  reader: ComponentProps<typeof PdfHeaderFooterDialog>['reader']
  detectRequest: PdfDetectScalesRequest | null
  setDetectRequest: (request: null) => void
  readViewports: ComponentProps<typeof PdfDetectScalesDialog>['readViewports']
}

export function PdfPageDialogs(props: PdfPageDialogsProps) {
  const { pageStore, presentationId, document, selectedPagesNow, run, units } = props
  return (
    <>
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={!!props.hiddenRuleRequest}
      >
        {(livePageId) => (
          <PdfHiddenRuleDialog
            request={props.hiddenRuleRequest}
            onClose={() => props.setHiddenRuleRequest(null)}
            document={document}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            onApply={props.applyHiddenRule}
          />
        )}
      </PageCurrent>
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={!!props.copyScaleRequest}
      >
        {(livePageId) => (
          <PdfCopyScaleDialog
            open={!!props.copyScaleRequest}
            onOpenChange={(open) => {
              if (!open) props.setCopyScaleRequest(null)
            }}
            document={document}
            request={props.copyScaleRequest}
            run={run}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
          />
        )}
      </PageCurrent>
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={props.detectRoomsOpen}
      >
        {(livePageId) => (
          <DetectRoomsDialog
            open={props.detectRoomsOpen}
            onOpenChange={props.setDetectRoomsOpen}
            document={document}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            onRun={props.runRoomDetection}
          />
        )}
      </PageCurrent>
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={!!props.copyTakeoffRequest}
      >
        {(livePageId) => (
          <CopyTakeoffDialog
            open={!!props.copyTakeoffRequest}
            onOpenChange={(open) => {
              if (!open) props.setCopyTakeoffRequest(null)
            }}
            document={document}
            request={props.copyTakeoffRequest}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            selectedMarkupIds={props.selectedMarkups.map((markup) => markup.id)}
            onCopy={props.runCopyTakeoff}
            levelTargets={(request) =>
              props.levelsNav
                ? copyTakeoffLevelTargets(document, props.levelsNav, request, {
                    pageDocument: (pageId) => pageDocumentOf(props.store, pageId),
                  })
                : null
            }
          />
        )}
      </PageCurrent>
      {props.countFromLegendDialog}
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={props.headerFootersOpen}
      >
        {(livePageId) => (
          <PdfHeaderFooterDialog
            open={props.headerFootersOpen}
            onOpenChange={props.setHeaderFootersOpen}
            document={document}
            run={run}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            author={props.headerFooterAuthor}
            units={units}
            reader={props.reader}
          />
        )}
      </PageCurrent>
      <PageCurrent
        store={pageStore}
        presentationId={presentationId}
        enabled={!!props.detectRequest}
      >
        {(livePageId) => (
          <PdfDetectScalesDialog
            open={!!props.detectRequest}
            onOpenChange={(open) => {
              if (!open) props.setDetectRequest(null)
            }}
            document={document}
            store={props.store}
            request={props.detectRequest}
            run={run}
            readViewports={props.readViewports}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            defaultFamily={units === 'in' ? 'imperial' : 'metric'}
          />
        )}
      </PageCurrent>
    </>
  )
}
