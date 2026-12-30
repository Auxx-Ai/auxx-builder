/**
 * The condition dialog's Guide entries section: the takeoff guide entries the condition links
 * (`guideEntryIds`, carried by templates) as rows with Unlink, and a searchable picker grouped by
 * kind to link one more. It edits the dialog's draft; OK writes it with the rest of the condition
 * (one undo step).
 */
import { Unlink } from 'lucide-react'
import {
  GUIDE_ENTRY_KIND_LABELS,
  GUIDE_ENTRY_KINDS,
  guideDisciplineLabel,
  type MergedGuide,
} from '../../guides'
import { Section } from '../../ui/components/section'
import { TreeRow, TreeRowButton } from '../../ui/components/tree-row'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { GuideKindIcon } from '../../ui/guide-kind-icon'
import { RecordPicker, type RecordPickerGroup } from '../../ui/record-picker'
import { entriesAcross } from '../../guides'
import { useMergedGuides, usePdfGuides } from '../guides/guides-context'

/** The picker's groups: the guides' entries by kind, linked and switched-off ones left out. */
export function guideEntryPickerGroups(
  guides: readonly MergedGuide[],
  linked: readonly string[],
): RecordPickerGroup[] {
  const taken = new Set(linked)
  return GUIDE_ENTRY_KINDS.flatMap((kind) => {
    const options = guides.flatMap((guide) =>
      guide.entries
        .filter(
          (merged) => merged.entry.kind === kind && !merged.off && !taken.has(merged.entry.id),
        )
        .map((merged) => ({
          value: merged.entry.id,
          title: merged.entry.title,
          secondary: `${merged.entry.id} · ${guideDisciplineLabel(guide.discipline)}`,
          ...(merged.entry.summary ? { description: merged.entry.summary } : {}),
          keywords: [merged.entry.id],
        })),
    )
    return options.length
      ? [{ id: kind, heading: GUIDE_ENTRY_KIND_LABELS[kind].many, options }]
      : []
  })
}

export function GuideEntriesSection({
  guides,
  entryIds,
  onChange,
}: {
  guides: readonly MergedGuide[]
  /** The condition's links; absent: none. */
  entryIds: readonly string[] | undefined
  /** The new links; undefined: none (the saved field is never an empty list). */
  onChange(entryIds: string[] | undefined): void
}) {
  const linked = entryIds ?? []
  const found = new Map(
    entriesAcross(guides, linked).map((row) => [row.merged.entry.id, row] as const),
  )
  const groups = guideEntryPickerGroups(guides, linked)
  const set = (next: string[]) => onChange(next.length ? next : undefined)
  return (
    <Section title="Guide entries" collapsible={false}>
      <div data-condition-guide-entries="">
        {linked.length > 0 && (
          <div role="list" aria-label="Linked guide entries" className="pb-1">
            {linked.map((id) => {
              const row = found.get(id)
              const title = row?.merged.entry.title ?? `Missing entry ${id}`
              return (
                <div role="listitem" key={id}>
                  <TreeRow
                    compact
                    icon={row ? <GuideKindIcon kind={row.merged.entry.kind} /> : undefined}
                    label={title}
                    secondary={id}
                    description={
                      row
                        ? row.merged.off
                          ? 'Switched off in the guide: not served to the agent.'
                          : row.merged.entry.summary || undefined
                        : 'No guide in the library has this entry.'
                    }
                    actions={
                      <TreeRowButton
                        aria-label={`Unlink ${title}`}
                        tooltipText={`Unlink ${title}`}
                        onClick={() => set(linked.filter((other) => other !== id))}
                      >
                        <Unlink />
                      </TreeRowButton>
                    }
                  />
                </div>
              )
            })}
          </div>
        )}
        <FieldPanel {...typeDialogFieldPanel}>
          <FieldPanelRow
            title="Link entry"
            description="A takeoff guide entry the agent is shown when it measures on this condition."
          >
            <RecordPicker
              look="field"
              aria-label="Link a guide entry"
              placeholder={groups.length ? 'Choose an entry…' : 'No more entries'}
              searchPlaceholder="Search entries…"
              emptyText="No entry matches"
              groups={groups}
              value=""
              disabled={!groups.length}
              onValueChange={(id) => {
                if (id && !linked.includes(id)) set([...linked, id])
              }}
            />
          </FieldPanelRow>
        </FieldPanel>
      </div>
    </Section>
  )
}

/**
 * The section with the app's guides (the active takeoff's, project layers merged), or the library's
 * own outside the PDF app's provider.
 */
export function ConditionGuideEntries(props: {
  entryIds: readonly string[] | undefined
  onChange(entryIds: string[] | undefined): void
}) {
  const port = usePdfGuides()
  const own = useMergedGuides(undefined)
  return <GuideEntriesSection guides={port?.guides ?? own} {...props} />
}
