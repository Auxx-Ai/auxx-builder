/**
 * The Guide section of a markup's Inspector: collapsed by default, the guide entries the selected
 * markups' condition links as rows; a click opens the Guide tile on that entry. No long text here:
 * the tile holds it. Shown only when the condition links entries the guides have.
 */
import { InspectorSection } from '../../ui/inspector-section'
import { TreeRow } from '../../ui/components/tree-row'
import { GuideKindIcon } from '../../ui/guide-kind-icon'
import type { PdfDocument } from '../model/document'
import { linkedEntries, markupGuideLink } from './guide-links'
import { usePdfGuides } from './guides-context'

export function PdfGuideSection({
  document,
  markupIds,
}: {
  document: PdfDocument
  markupIds: readonly string[]
}) {
  const port = usePdfGuides()
  const link = markupGuideLink(document, markupIds)
  if (!port || !link) return null
  const rows = linkedEntries(port.guides, link.entryIds)
  if (!rows.length) return null
  return (
    <InspectorSection
      title="Guide"
      fieldPanel={false}
      initialOpen={false}
      secondary={String(rows.length)}
      description={`The takeoff guide entries condition ${link.conditionName} links.`}
    >
      <div role="list" aria-label="Guide entries" data-pdf-guide-section="">
        {rows.map(({ guide, merged }) => (
          <div role="listitem" key={`${guide.discipline}:${merged.entry.id}`}>
            <TreeRow
              compact
              icon={<GuideKindIcon kind={merged.entry.kind} />}
              label={merged.entry.title}
              secondary={merged.entry.id}
              description={merged.entry.summary || undefined}
              ariaLabel={`Open ${merged.entry.title} in the Guide tile`}
              onRowClick={() => port.openEntry(merged.entry.id)}
            />
          </div>
        ))}
      </div>
    </InspectorSection>
  )
}
