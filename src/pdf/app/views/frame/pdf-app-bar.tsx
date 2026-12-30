/**
 * The PDF app's `appBar` of `AppFrame`: the menus and command search, the open PDF's name with its
 * save state, file status and settings, and the app switcher. A plain builder, as the editor's
 * (`src/app/editor-views/editor-app-bar.tsx`): the slot takes values, so this returns them. The
 * values other features publish are read from the runtime's results board; the root calls it in its
 * JSX, after every hook, so every slot is published.
 */
import type { Dispatch, SetStateAction } from 'react'
import type { AppFrameProps } from '../../../../shell/ui/app-frame'
import type { SwitchDocumentKind } from '../../../../shell/ui/app-switcher'
import type { useDocumentFile } from '../../../../ui/document-file'
import type { useConfirm } from '../../../../ui/hooks/use-confirm'
import type { RecentDocument } from '../../../../ui/recent-documents'
import type { OpenPdfState, PdfSaveStatus, PdfSession } from '../../../session/pdf-session'
import type { PdfWorkspaceOperations } from '../../../workspace/use-pdf-workspace'
import { PDF_MENUS, pdfMenuStructure } from '../../actions'
import { PdfCommandPalette } from '../../pdf-dialogs'
import type { usePdfBarHandlers } from '../../runtime/features/actions-keys/use-bar-handlers'
import type { usePdfRibbon } from '../../runtime/features/actions-keys/use-pdf-ribbon'
import { pdfResultsOf } from '../../runtime/results'
import { pdfFileStatus } from '../pdf-file-status'

const NAME_FIELD = 'PDF name'

/** The apps the bar's switcher offers with no Estimator. */
const PDF_BRAND_APPS: readonly SwitchDocumentKind[] = ['design', 'pdf']

/** The root's values no board slot holds (its own names). */
export interface PdfAppBarInput {
  headerRef: AppFrameProps['appBar']['headerRef']
  ribbon: ReturnType<typeof usePdfRibbon>['ribbon']
  paletteOpen: boolean
  setPaletteOpen: Dispatch<SetStateAction<boolean>>
  active: OpenPdfState | undefined
  session: PdfSession | null
  status: PdfSaveStatus | null
  documentFile: ReturnType<typeof useDocumentFile>
  canMoveToOrganization: boolean
  setMoveToOrganizationOpen: Dispatch<SetStateAction<boolean>>
  confirm: ReturnType<typeof useConfirm>[0]
  operations: PdfWorkspaceOperations
  barHandlers: ReturnType<typeof usePdfBarHandlers>['barHandlers']
  onSwitchToDesign: (() => void) | undefined
  onSwitchToEstimator: (() => void) | undefined
  onOpenDesign: ((designId: string) => void) | undefined
  recentWithActive: readonly RecentDocument[]
}

/** The `appBar` value of the PDF app's frame. */
export function pdfAppBar(runtime: object, input: PdfAppBarInput): AppFrameProps['appBar'] {
  const {
    headerRef,
    ribbon,
    paletteOpen,
    setPaletteOpen,
    active,
    session,
    status,
    documentFile,
    canMoveToOrganization,
    setMoveToOrganizationOpen,
    confirm,
    operations,
    barHandlers,
    onSwitchToDesign,
    onSwitchToEstimator,
    onOpenDesign,
    recentWithActive,
  } = input
  const results = pdfResultsOf(runtime)
  const { activeId } = results.read('activeTab')
  const { viewOnly, activeStore, activeDocument, cloudDocument, showLibraryDocument } =
    results.read('activeTabStatus')
  const { downloadLocalVersion, reloadSavedVersion, cloudPaused, cloudPausedActions } =
    results.read('tabLifecycle')
  const { releaseTiles } = results.read('documentLifecycle')
  const { actions } = results.read('pdfActions')
  return {
    headerRef,
    ribbon,
    menus: {
      actions,
      menus: PDF_MENUS,
      structure: pdfMenuStructure,
      paletteOpen,
      onPaletteOpenChange: setPaletteOpen,
      palette: {
        title: 'Search commands',
        description: 'Run a command of the PDF editor.',
        commandLineHint: true,
        render: ({ invoke, place, initialText }) => (
          <PdfCommandPalette
            actions={actions}
            invoke={invoke}
            place={place}
            initialText={initialText}
          />
        ),
      },
    },
    title: {
      name: active?.document.name ?? activeDocument?.name,
      id: activeId ?? undefined,
      label: NAME_FIELD,
      placeholder: 'No PDF open',
      onRename: barHandlers.rename,
      editable: !viewOnly && !!activeStore?.tab.rename,
      hasDocument: !!activeDocument,
      saveState: status?.state,
      fileStatus: pdfFileStatus({
        active,
        session,
        activeId,
        status,
        viewOnly,
        cloudPaused,
        cloudPausedActions,
        cloudDocument,
        documentFile,
        canMoveToOrganization,
        confirm,
        reloadSavedVersion,
        downloadLocalVersion,
        showLibraryDocument,
        releaseTiles,
        operations,
        setMoveToOrganizationOpen,
      }),
      onSettings: barHandlers.openSettings,
    },
    brand: {
      current: 'pdf',
      onSwitch: onSwitchToDesign ? barHandlers.switchApp : undefined,
      apps: onSwitchToEstimator ? undefined : PDF_BRAND_APPS,
      onLibrary: onOpenDesign ? barHandlers.openLibrary : undefined,
      recent: recentWithActive,
    },
  }
}
