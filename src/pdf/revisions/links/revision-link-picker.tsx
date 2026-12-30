/**
 * Link to another sheet (amending RL22 of docs/plans/editor/pdf-revision-links.md): which sheet a
 * revision belongs to, picked in the sheet picker over the Revision links dialog, at the row's
 * button. The likely sheets come first, then its discipline with the sheets next to its number,
 * since the right one is usually close by. The preview shows the sheet pointed at above the
 * revision; a click or Enter uses it, on touch a tap only shows it and **Use** uses it. The sheet
 * the revision is on now is greyed. Render it inside the dialog's `DialogContent`, outside the
 * element handling the dialog's keys.
 */
import { useCallback, useMemo } from 'react'
import type { ProjectIssue } from '../../../persistence/project-register'
import type { SetDiscipline } from '../../../persistence/set-disciplines'
import {
  type SheetPickerAnchor,
  type SheetPickerNoteOf,
  SheetPickerPopover,
  type SheetPickerRow,
} from '../../sheet-picker'
import { revisionLinkPickerOptions } from './revision-link-picker-model'
import { LargePage, usePicture } from './revision-link-pictures'
import {
  type RevisionLinkCandidate,
  revisionLinkCandidateWords,
  type RevisionLinkSide,
} from './rows'

function Preview({
  candidate,
  newer,
  olderName,
  newerName,
}: {
  candidate: RevisionLinkCandidate | null
  newer: RevisionLinkSide
  olderName: string
  newerName: string
}) {
  const older = usePicture(candidate?.side ?? null)
  const picture = usePicture(newer)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5" data-revision-link-preview>
      <LargePage
        side={candidate?.side ?? null}
        picture={older?.picture}
        label={candidate?.inOlder === false ? 'Later issue' : olderName}
      />
      <LargePage side={newer} picture={picture?.picture} label={newerName} />
    </div>
  )
}

export function RevisionLinkPicker({
  anchor,
  newer,
  candidates,
  discipline,
  olderName,
  newerName,
  issues,
  onPick,
  onClose,
}: {
  anchor: SheetPickerAnchor
  /** The revision being linked. */
  newer: RevisionLinkSide
  /** Every sheet it could be a revision of (`revisionLinkCandidates`). */
  candidates: readonly RevisionLinkCandidate[]
  /** The revision's own discipline; absent: not known. */
  discipline: SetDiscipline | undefined
  olderName: string
  newerName: string
  /** The project's issues, newest first. */
  issues: readonly Pick<ProjectIssue, 'id' | 'name'>[]
  onPick(sheetId: string): void
  onClose(): void
}) {
  const options = useMemo(
    () =>
      revisionLinkPickerOptions(candidates, {
        number: newer.number,
        discipline,
        newerName,
        issueNameOf: (id) => issues.find((issue) => issue.id === id)?.name ?? null,
      }),
    [candidates, newer.number, discipline, newerName, issues],
  )
  const issueOrder = useMemo(() => issues.map((issue) => issue.name), [issues])
  const candidateOf = useMemo(
    () => new Map(candidates.map((candidate) => [candidate.sheetId, candidate])),
    [candidates],
  )
  const noteOf = useCallback<SheetPickerNoteOf>(
    (entry) => {
      const candidate = candidateOf.get(entry.id)
      if (!candidate) return null
      const words = revisionLinkCandidateWords(candidate, newerName)
      return candidate.current ? { refused: words } : { text: words }
    },
    [candidateOf, newerName],
  )
  const renderPreview = useCallback(
    (row: SheetPickerRow | null) => (
      <Preview
        candidate={row ? (candidateOf.get(row.entry.id) ?? null) : null}
        newer={newer}
        olderName={olderName}
        newerName={newerName}
      />
    ),
    [candidateOf, newer, olderName, newerName],
  )
  return (
    <SheetPickerPopover
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      anchor={anchor}
      align="end"
      noun="sheet"
      many={false}
      placeholder="Search number or title"
      groupBy="discipline"
      issueOrder={issueOrder}
      noteOf={noteOf}
      previewDefault
      renderPreview={renderPreview}
      onApply={([row]) => {
        if (row) onPick(row.entry.id)
      }}
      {...options}
    />
  )
}
