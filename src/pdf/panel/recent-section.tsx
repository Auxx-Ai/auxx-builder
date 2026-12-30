import type { RecentDocument } from '../../ui/recent-documents'
import { RecentSection } from '../../ui/recent-section'
import { usePdfSectionVisibility, withKeepShownAction } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'

/**
 * The PDF sidebar's Recent section (`src/ui/recent-section.tsx`, shared with the builder since
 * `BS-1`), its open state kept with the PDF sidebar's sections; not rendered while the user hid it,
 * with the Keep shown mark while shown for now (sidebar customize plan).
 */
export function PdfRecentSection({
  documents,
  onShowAll,
}: {
  documents: readonly RecentDocument[]
  onShowAll?: () => void
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('recent')
  const visibility = usePdfSectionVisibility('recent')
  if (visibility === 'hidden') return null
  return (
    <RecentSection
      documents={documents}
      open={open}
      onOpenChange={setOpen}
      onShowAll={onShowAll}
      countTestId="pdf-panel-count"
      actions={withKeepShownAction('recent', visibility, undefined)}
    />
  )
}
