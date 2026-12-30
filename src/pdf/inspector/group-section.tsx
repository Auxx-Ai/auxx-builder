/**
 * The Inspector's Group section (PDF-4 brief, P4-f): shown while the selection is exactly one
 * markup group (`selectedGroupId`), or holds two markups or more that Group can join.
 *
 * - One group: what it holds, the group it sits in and its rotation (written back to Bluebeam as
 *   `/GroupRotation`). Its name, Edit group and Ungroup are in the Inspector's header
 *   (`markup-header.tsx`).
 * - Several markups not one group: Group.
 */
import { Button } from '../../ui/components/button'
import { FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { pdfGroupIndex, selectedGroupId } from '../commands/group-rules'
import { groupMarkupsMutation } from '../commands/groups'
import type { PdfDocument } from '../model/document'
import { PdfOutputRow } from './fields'
import type { PdfRunCommand } from './run-command'

/** What the Group section shows for the selection, or null when it is not shown. */
export type PdfGroupSectionState =
  | {
      kind: 'group'
      groupId: string
      name: string
      /** "4 markups", "4 markups in 2 groups". */
      holds: string
      /** The name of the group it sits in, or null at the top. */
      parentName: string | null
      rotationDeg: number
      locked: boolean
    }
  | { kind: 'several'; locked: boolean; samePage: boolean }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

export function groupSectionState(
  document: PdfDocument,
  ids: readonly string[],
): PdfGroupSectionState | null {
  const wanted = new Set(ids)
  const markups = document.records.markups.filter((markup) => wanted.has(markup.id))
  if (markups.length < 2) {
    // One markup alone in a group is still a group (an import can make one).
    if (markups.length !== 1 || !markups[0].groupId) return null
  }
  const locked = markups.some((markup) => markup.locked)
  const records = document.records
  const groupId = selectedGroupId(records, ids)
  if (!groupId) {
    if (markups.length < 2) return null
    return {
      kind: 'several',
      locked,
      samePage: markups.every((m) => m.pageId === markups[0].pageId),
    }
  }
  const index = pdfGroupIndex(records)
  const group = index.groups.get(groupId)
  if (!group) return null
  const nested = records.groups.filter(
    (item) => item.id !== groupId && index.ancestry(item.id).includes(groupId),
  ).length
  const count = index.markupIds(groupId).length
  return {
    kind: 'group',
    groupId,
    name: group.name,
    holds: nested
      ? `${plural(count, 'markup', 'markups')} in ${plural(nested, 'group', 'groups')}`
      : plural(count, 'markup', 'markups'),
    parentName: group.parentGroupId ? (index.groups.get(group.parentGroupId)?.name ?? null) : null,
    rotationDeg: group.rotationDeg,
    locked,
  }
}

export interface PdfGroupSectionProps {
  document: PdfDocument
  markupIds: readonly string[]
  run: PdfRunCommand
}

export function PdfGroupSection({ document, markupIds, run }: PdfGroupSectionProps) {
  const state = groupSectionState(document, markupIds)
  if (!state) return null
  if (state.kind === 'several')
    return (
      <InspectorSection title="Group">
        <FieldPanelRow title="" description="Join the selection into one named markup group.">
          <Button
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            disabled={state.locked || !state.samePage}
            onClick={() => run(groupMarkupsMutation(markupIds))}
          >
            Group
          </Button>
        </FieldPanelRow>
      </InspectorSection>
    )
  return (
    <InspectorSection title="Group">
      <PdfOutputRow label="Holds" value={state.holds} />
      {state.parentName !== null && <PdfOutputRow label="In group" value={state.parentName} />}
      <PdfOutputRow
        label="Rotation"
        value={`${Math.round(state.rotationDeg * 100) / 100}°`}
        description="How far the group has turned, written back to Bluebeam."
      />
    </InspectorSection>
  )
}
