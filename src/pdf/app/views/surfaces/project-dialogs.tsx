/**
 * The project group of `<PdfSurfaces>`: the project's issue dialogs, Slip sheet, the Versions view
 * and a sheet's revision stack, Overlay pages, Compare and Align pages (which read the project
 * tabs' sheets too), a revision's alignment, Add to project, the level stack's dialog and Split
 * volume. Split volume is a document dialog, kept here for the DOM order.
 */
import type { ComponentProps } from 'react'
import type { PdfBox } from '../../../../integrations/pdf'
import { usePlatform } from '../../../../platform/platform-context'
import { toast } from '../../../../ui/components/sonner'
import { PdfAlignPagesDialog } from '../../../compare/align-pages-dialog'
import { PdfCompareDialog } from '../../../compare/compare-dialog'
import {
  type AlignPagesRoute,
  alignPagesDocuments,
  alignPagesRoute,
} from '../../../compare/document-source'
import { pdfCommandRefusal } from '../../../inspector'
import type { PdfDocument } from '../../../model/document'
import { PdfOverlayPagesDialog } from '../../../overlay/overlay-dialog'
import { revisionOverlayOfRows, revisionOverlayStore } from '../../../overlay/revision-overlay'
import { AddToProjectDialog } from '../../../project/mode-ui'
import { sharedSetEditor } from '../../../project/set-editor'
import { slipSheetSetMembers } from '../../../project/set-scope'
import { PdfSlipSheetDialog } from '../../../project/slip-sheet-dialog'
import { applySlipSheet, pickSlipSheetFiles } from '../../../project/slip-sheet-run'
import type { PdfSession } from '../../../session/pdf-session'
import { VolumeSplitHost } from '../../../volume-split/host'
import type { createFileHandlers, FileHandlersDeps } from '../../app-commands/file-handlers'
import { closeOnDismiss, markupAuthor } from '../../app-helpers'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { PdfVersionViewer } from '../../pdf-version-viewer'
import { ProjectRevisionAlignHost } from '../../project-revision-align'
import { RevisionStackViewer } from '../../revision-stack-viewer'
import type { VersionViewSource } from '../../sheet-history'
import { useSurfaceBoard } from './surface-board'

/** An earlier page version shown read-only (S4 Versions), as the root's `versionView` holds it. */
export interface PdfVersionView {
  documentId: string
  pageId: string
  /** Framed once it opens (an older issue's change from the Changes tile). */
  frameBox?: PdfBox
}

export interface PdfProjectDialogsProps {
  dialogRequests: DialogRequestStore
  session: PdfSession | null
  dark: boolean
  versionView: PdfVersionView | null
  setVersionView: (view: null) => void
  versionSource: VersionViewSource | null
  /** A sheet's revision stack unfolded side by side, or null. */
  stackView: { documentId: string; pageId: string } | null
  setStackView: (view: null) => void
  documentSource: FileHandlersDeps['documentSource']
  routeAlignPages: (route: AlignPagesRoute | null) => void
  liveOverlay: { pageFit: ComponentProps<typeof PdfOverlayPagesDialog>['fitOf'] }
  fileHandlers: ReturnType<typeof createFileHandlers>
  openViews: () => PdfDocument[]
  viewPageContent: ComponentProps<typeof PdfAlignPagesDialog>['contentOf']
}

export function PdfProjectDialogs(props: PdfProjectDialogsProps) {
  const {
    dialogRequests,
    session,
    dark,
    versionView,
    setVersionView,
    versionSource,
    stackView,
    setStackView,
    documentSource,
    routeAlignPages,
    liveOverlay,
    fileHandlers,
    openViews,
    viewPageContent,
  } = props
  const platform = usePlatform()
  const { files, library } = platform
  const { board, activeId, activeDocument, sheetStores, readers } = useSurfaceBoard()
  const { appSet, projectIssues, levelStack } = board.read('projectSet')
  const { compareRequest, setCompareRequest, projectCompareLayerOf } = board.read('projectCompare')
  const { revisionOverlay, revisionInVersions, versionToolbar } = board.read('projectRevisions')
  const { formFieldCache } = board.read('documentLifecycle')
  const [slipSheetOpen, setSlipSheetOpen] = useDialogRequest(dialogRequests, 'slipSheetOpen')
  const [overlayRows, setOverlayRows] = useDialogRequest(dialogRequests, 'overlayRows')
  const [alignRequest, setAlignRequest] = useDialogRequest(dialogRequests, 'alignRequest')
  const [revisionAlign, setRevisionAlign] = useDialogRequest(dialogRequests, 'revisionAlign')
  const [addToProjectOpen, setAddToProjectOpen] = useDialogRequest(
    dialogRequests,
    'addToProjectOpen',
  )
  return (
    <>
      {projectIssues.dialogs}
      {session && slipSheetOpen && (appSet.scope || (activeId && activeDocument)) && (
        // The active set's open members (S5), else the active PDF's sheets.
        <PdfSlipSheetDialog
          open
          onOpenChange={setSlipSheetOpen}
          scope={appSet.scope ? (appSet.state.set?.name ?? 'the project') : 'this PDF'}
          members={
            appSet.scope
              ? slipSheetSetMembers(appSet.scope)
              : [
                  {
                    documentId: activeId!,
                    name: activeDocument!.name,
                    pages: activeDocument!.pages,
                  },
                ]
          }
          pickFiles={() => pickSlipSheetFiles(session, files)}
          onApply={(input) => applySlipSheet(session, input)}
        />
      )}
      {session && versionView && versionSource && (
        <PdfVersionViewer
          key={versionView.pageId}
          {...versionSource}
          pageId={versionView.pageId}
          dark={dark}
          onClose={() => setVersionView(null)}
          // C8: the clouds the Changes tile's dropdown chooses, on this revision.
          compareLayer={projectCompareLayerOf(versionView.documentId)}
          {...(versionView.frameBox && { frameBox: versionView.frameBox })}
          toolbar={versionToolbar}
          liveOverlay={revisionInVersions ? revisionOverlay.pane : null}
          revisionModel={revisionInVersions ? revisionOverlay.model : null}
        />
      )}
      {stackView &&
        (() => {
          const tab = sheetStores.projectTab(stackView.documentId)
          const store = tab?.store()
          return tab && store ? (
            <RevisionStackViewer
              store={store}
              documentId={stackView.documentId}
              pageId={stackView.pageId}
              projectId={tab.projectId}
              storage={platform.projectSheets}
              dark={dark}
              onClose={() => setStackView(null)}
              compareLayer={projectCompareLayerOf(stackView.documentId)}
            />
          ) : null
        })()}
      {session && overlayRows && (
        <PdfOverlayPagesDialog
          open
          onOpenChange={closeOnDismiss(setOverlayRows)}
          initialRows={overlayRows}
          documents={documentSource().pickableDocuments('pages')}
          onAlign={(pair) => routeAlignPages(alignPagesRoute(documentSource(), pair))}
          fitOf={liveOverlay.pageFit}
          // On a project: Export overlay as PDF… saves a file out; Show on sheet is the tab's
          // overlay view mode.
          project={{
            viewOnly: (id) => documentSource().viewOnly(id),
            onExport: fileHandlers.exportOverlay,
            onShow: (rows) => {
              const state = revisionOverlayOfRows(documentSource(), rows)
              if (typeof state === 'string') return state
              revisionOverlayStore().set(state)
              return null
            },
          }}
          onCreate={fileHandlers.createOverlay}
        />
      )}
      {session && compareRequest && (
        <PdfCompareDialog
          open
          onOpenChange={closeOnDismiss(setCompareRequest)}
          initialRequest={compareRequest}
          documents={documentSource().pickableDocuments()}
          onAlign={(pair) => routeAlignPages(alignPagesRoute(documentSource(), pair))}
          onCompare={fileHandlers.compare}
        />
      )}
      {session && alignRequest && (
        <PdfAlignPagesDialog
          open
          onOpenChange={closeOnDismiss(setAlignRequest)}
          request={alignRequest}
          documents={alignPagesDocuments(openViews())}
          contentOf={viewPageContent}
          run={(id, mutate) => pdfCommandRefusal(sheetStores.run(id, mutate))}
        />
      )}
      <ProjectRevisionAlignHost
        target={revisionAlign}
        project={
          revisionAlign
            ? (sheetStores.projectTabs.sessionOf(revisionAlign.projectId)?.project() ?? null)
            : null
        }
        storage={platform.projectSheets}
        author={markupAuthor}
        editProject={(projectId, label, change) =>
          sharedSetEditor(library).edit(projectId, label, change)
        }
        onClose={() => setRevisionAlign(null)}
        onConfirmed={(number) =>
          toast.success(`${number} is aligned: its markups follow the sheet.`)
        }
        onError={(message) => toast.error(message)}
      />
      {addToProjectOpen && (
        <AddToProjectDialog
          open
          onOpenChange={setAddToProjectOpen}
          document={(activeId && session?.get(activeId)?.document) || null}
          // An open project tab reads the new sheets at once (the root's `openProjectTab`).
          onAdded={(projectId) => sheetStores.projectTabs.sessionOf(projectId)?.store()?.refresh()}
        />
      )}
      {levelStack.dialog}
      {session && (
        <VolumeSplitHost
          documentOf={(id) => session.get(id)?.document ?? null}
          readerOf={(id) => readers[id] ?? null}
          assetBytes={(assetId) => session.assetBytes(assetId)}
          {...(formFieldCache && {
            isEncrypted: (document: PdfDocument) =>
              formFieldCache.load(document.source.assetId).then((index) => index.form.encrypted),
          })}
        />
      )}
    </>
  )
}
