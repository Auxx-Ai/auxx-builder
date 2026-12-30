/**
 * Snapshot, Page labels from region and Signatures (pdf-app-split.md wave 2): Snapshot's copy
 * (`app-commands/snapshot-commands.ts`, built at call time), the label region's preview, and the
 * Signature tool's runs and its dropdown's requests.
 *
 * The commands are the feature's, stable for the runtime's life and reading `deps()` when called,
 * so the tools made once (`snapshotTool`, `labelRegionTool`, a Signature run's requests) call them
 * directly. That replaces the root's `copySnapshotRef`, `openPageLabelsRef` and
 * `signatureRequestRef`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { toast } from '../../../../../ui/components/sonner'
import { scanPdfText } from '../../../../jobs'
import type { PageLabelScan, PdfPageRegion } from '../../../../labels'
import type { PdfSignatureMarkRole } from '../../../../model/stamp'
import { PDF_MISSING_FILE_MESSAGE } from '../../../../session/pdf-session'
import { findSignature, pdfSignaturePreferences, pdfSignatureStore } from '../../../../signatures'
import { capabilityRefusal, PAGE_LIST_CAPABILITIES } from '../../../../store/types'
import {
  type PdfSignatureRequest,
  pdfSignatureTool,
  type SignatureToolRun,
  signatureToolRun,
  withSignatureRequests,
} from '../../../../tools/signature'
import type { PdfSnapshotRegion } from '../../../../tools/snapshot'
import { refuseOr } from '../../../app-helpers'
import {
  createSnapshotCommands,
  type SnapshotCommandsDeps,
} from '../../../app-commands/snapshot-commands'
import type { DialogRequests, DialogRequestSetter } from '../../../dialog-requests'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'

/** What Snapshot, page labels and signatures read from the root's render. */
export interface SnapshotSignaturesDeps
  extends Omit<SnapshotCommandsDeps, 'sheetStores' | 'formLinkContext'> {
  sheetStores: Pick<SheetStores, 'storeFor'>
  /** The latest form link context (the root's `latestFormLinkContext` ref). */
  latestFormLinkContext: { readonly current: ReturnType<SnapshotCommandsDeps['formLinkContext']> }
  setLabelsRequest: DialogRequestSetter<DialogRequests['labelsRequest']>
  setSignaturesDialog: DialogRequestSetter<DialogRequests['signaturesDialog']>
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => void
}

export interface SnapshotSignaturesApi extends FeatureInstance {
  copySnapshot: (region: PdfSnapshotRegion) => Promise<void>
  openPageLabels: (region: PdfPageRegion) => void
  startSignatureRun: (run: SignatureToolRun) => void
  armSignature: (signatureId: string, mark: PdfSignatureMarkRole) => Promise<void>
  answerSignatureRequest: (request: PdfSignatureRequest) => void
  startSignature: () => void
}

export const snapshotSignaturesFeature = definePdfAppFeature<
  SnapshotSignaturesDeps,
  SnapshotSignaturesApi
>('selection-editing.snapshot-signatures', ({ deps }) => {
  /**
   * Snapshot: the region is cut from its page with the shown markups flattened into it and copied
   * to the markup clipboard as a stamp, not placed (October 20 and 23).
   */
  const copySnapshot = (region: PdfSnapshotRegion) => {
    const {
      session,
      sheetStores,
      activeId,
      activeDocument,
      hiddenLayerIds,
      hiddenDrawing,
      latestFormLinkContext,
      setClipboardVersion,
    } = deps()
    return createSnapshotCommands({
      session,
      sheetStores,
      activeId,
      activeDocument,
      hiddenLayerIds,
      hiddenDrawing,
      formLinkContext: () => latestFormLinkContext.current,
      setClipboardVersion,
    }).copySnapshot(region)
  }

  /**
   * Page labels from region: the region drawn opens the preview, which reads the text of every page
   * of the source file in the `pdf.text-scan` worker job.
   */
  const openPageLabels = (region: PdfPageRegion) => {
    const { session, activeId: id, sheetStores, setLabelsRequest } = deps()
    if (!session || !id) return
    // Labels are written into the page list: a store that cannot change it (a project's sheets,
    // whose labels are register numbers) refuses up front (no mode branch).
    const refusal = capabilityRefusal(
      sheetStores.storeFor(id)?.capabilities,
      PAGE_LIST_CAPABILITIES,
      'Changing page labels',
    )
    if (refuseOr(refusal)) return
    const scan: PageLabelScan = async ({ signal, onProgress }) => {
      const bytes = await session.fileBytes(id)
      const document = session.get(id)?.document
      if (!bytes || !document) throw new Error(PDF_MISSING_FILE_MESSAGE)
      const indices = [...new Set(document.pages.map((page) => page.sourceIndex))]
      const { pages } = await scanPdfText(bytes, indices, {
        signal,
        onProgress,
      })
      return new Map(pages.map((page) => [page.pageIndex, page]))
    }
    setLabelsRequest({ documentId: id, region, scan })
  }

  const startSignatureRun = (run: SignatureToolRun) =>
    deps().startHostedTool(
      withSignatureRequests(pdfSignatureTool(run), (request) => answerSignatureRequest(request)),
    )

  /** Arms the Signature tool with a saved signature's mark (a picture goes to the asset store first). */
  const armSignature = async (signatureId: string, mark: PdfSignatureMarkRole) => {
    const { session } = deps()
    const signature = findSignature(pdfSignatureStore().get(), signatureId)
    if (!signature || !session) return
    const made = await signatureToolRun(
      signature,
      mark === 'initials' && !signature.initials ? 'signature' : mark,
      session,
    )
    if (made.status === 'refused') return void toast.error(made.message)
    startSignatureRun(made.run)
  }

  /** The choices of the tool's Signature dropdown (G3). */
  const answerSignatureRequest = (request: PdfSignatureRequest) => {
    if (request.kind === 'use') return void armSignature(request.signatureId, request.mark)
    deps().setSignaturesDialog({
      request:
        request.kind === 'new'
          ? { kind: 'new' }
          : request.signatureId
            ? { kind: 'edit', signatureId: request.signatureId }
            : { kind: 'list' },
      armOnDone: true,
    })
  }

  /** `SI` (G2): the last used signature, else the first saved one, else the dialog on a new one. */
  const startSignature = () => {
    const book = pdfSignatureStore().get()
    const last = pdfSignaturePreferences().get().lastUsed
    const used = last ? findSignature(book, last.signatureId) : null
    if (used && last) return void armSignature(used.id, last.mark)
    const [first] = book.signatures
    if (first) return void armSignature(first.id, 'signature')
    deps().setSignaturesDialog({ request: { kind: 'new' }, armOnDone: true })
  }

  return {
    copySnapshot,
    openPageLabels,
    startSignatureRun,
    armSignature,
    answerSignatureRequest,
    startSignature,
  }
})
