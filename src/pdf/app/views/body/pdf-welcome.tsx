/**
 * The PDF app's welcome screen: New PDF, Open, the library and the sample, the recent PDFs, and the
 * New PDF template's None this time.
 */
import { FilePlus2, FileText, FileUp, FolderOpen } from 'lucide-react'
import type { ComponentProps } from 'react'
import { GettingStartedColumn } from '../../../../shell/ui/getting-started'
import { WelcomeAction, WelcomeCard, WelcomeRecent } from '../../../../shell/ui/welcome-card'
import { Checkbox } from '../../../../ui/components/checkbox'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'

export interface PdfWelcomeProps {
  /** Only whether one is open: the actions that need a session are disabled without one. */
  session: unknown
  gettingStarted: boolean
  recentDocuments: ComponentProps<typeof WelcomeRecent>['documents']
  /** The library is offered only where the app can open a design. */
  onOpenDesign: unknown
  setLibraryOpen: (open: boolean) => void
  newPdfTemplateName: string | null
  noTemplateOnce: boolean
  setNoTemplateOnce: (value: boolean) => void
}

export function PdfWelcome({
  session,
  gettingStarted,
  recentDocuments,
  onOpenDesign,
  setLibraryOpen,
  newPdfTemplateName,
  noTemplateOnce,
  setNoTemplateOnce,
}: PdfWelcomeProps) {
  const { openPdfSample, runFileCommand } = pdfResultsOf(usePdfAppRuntime()).read('tabLifecycle')
  return (
    <WelcomeCard
      app="pdf"
      gettingStarted={gettingStarted ? <GettingStartedColumn /> : undefined}
      aside={
        <WelcomeRecent
          documents={recentDocuments}
          onShowAll={onOpenDesign ? () => setLibraryOpen(true) : undefined}
        />
      }
    >
      <WelcomeAction
        variant="default"
        icon={<FilePlus2 />}
        title="New PDF"
        description="Start from blank pages of a standard size"
        disabled={!session}
        onClick={() => runFileCommand('pdf.file.new')}
      />
      <WelcomeAction
        icon={<FileUp />}
        title="Open or import file"
        description={
          <>
            A PDF, an image, an .auxx or a takeoff project
            <span className="welcome-drop-text">; or drop one here</span>
          </>
        }
        disabled={!session}
        onClick={() => runFileCommand('pdf.file.open')}
      />
      {!!onOpenDesign && (
        <WelcomeAction
          icon={<FolderOpen />}
          title="Open from library"
          description="Pick up a saved PDF from your library"
          onClick={() => setLibraryOpen(true)}
        />
      )}
      {gettingStarted && (
        <WelcomeAction
          icon={<FileText />}
          title="Open sample"
          description="A short plan set of a garage to try the tutorials on"
          disabled={!session}
          onClick={openPdfSample}
        />
      )}
      {newPdfTemplateName && (
        <label className="flex items-center gap-2 text-xs" data-new-pdf-template>
          <Checkbox
            checked={noTemplateOnce}
            aria-label="None this time"
            onCheckedChange={(value) => setNoTemplateOnce(value === true)}
          />
          <span>
            New PDFs start from the template <strong>{newPdfTemplateName}</strong>. None this time
          </span>
        </label>
      )}
    </WelcomeCard>
  )
}
