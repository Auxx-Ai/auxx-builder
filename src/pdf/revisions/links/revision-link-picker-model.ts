/**
 * What Link to another sheet gives the sheet picker. The entries come from the candidates and not
 * from the project's current revisions: a candidate's `side` may be an older revision, and that is
 * what is being linked to (the deliberate exception to SPK4). The neighbors of the revision's
 * number come first, so its discipline's group opens on them, then every sheet by number.
 */
import type { SetDiscipline } from '../../../persistence/set-disciplines'
import { sheetPickerDisciplineOf } from '../../sheet-picker/entries'
import type { SheetPickerEntry, SheetPickerLikely } from '../../sheet-picker/model'
import {
  groupRevisionLinkCandidates,
  type RevisionLinkCandidate,
  revisionLinkCandidateWords,
} from './rows'

export interface RevisionLinkPickerOptions {
  entries: readonly SheetPickerEntry[]
  likely: readonly SheetPickerLikely[]
  /** The discipline chip's code whose group comes first. */
  currentCode: string | null
}

export function revisionLinkPickerOptions(
  candidates: readonly RevisionLinkCandidate[],
  input: {
    /** The revision's number and discipline; no discipline: every sheet is looked through. */
    number: string
    discipline: SetDiscipline | undefined
    newerName: string
    issueNameOf(issueId: string): string | null
  },
): RevisionLinkPickerOptions {
  const { likely, near } = groupRevisionLinkCandidates(
    candidates,
    input.number,
    input.discipline ?? 'all',
  )
  const entryOf = (candidate: RevisionLinkCandidate): SheetPickerEntry => ({
    id: candidate.sheetId,
    documentId: candidate.side.documentId,
    pageId: candidate.side.pageId,
    number: candidate.number,
    title: candidate.title ?? '',
    discipline: sheetPickerDisciplineOf(candidate.discipline ?? 'none'),
    level: null,
    issue: input.issueNameOf(candidate.side.issueId),
  })
  return {
    entries: [...near, ...candidates.filter((each) => !near.includes(each))].map(entryOf),
    likely: likely.map((candidate) => ({
      id: candidate.sheetId,
      reason: revisionLinkCandidateWords(candidate, input.newerName),
    })),
    currentCode: input.discipline
      ? (sheetPickerDisciplineOf(input.discipline)?.code ?? null)
      : null,
  }
}
