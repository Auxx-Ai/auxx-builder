/**
 * Recovery on start (desktop app plan, D5, "Recovery"): a working copy whose revision is not the
 * one its file holds has changes the file never received (the app ended without writing it, or a
 * write was cancelled). The next start offers **Restore unsaved changes** or **Open the file as
 * saved** for each.
 */
import { APP_NAME } from './app-edition.ts'
import type {
  DesktopDocumentKind,
  DesktopFileLink,
  DesktopWorkingIndex,
} from '../../src/platform/desktop/bridge-types.ts'

export interface RecoveryCandidate {
  documentId: string
  kind: DesktopDocumentKind
  name: string
  path: string
}

/**
 * The documents to offer recovery for: written to a file before, not in Trash, and holding
 * another revision than the file. A document never written to a file has nothing to recover
 * from (it opens from its working copy as it always does); one whose file is gone is still
 * offered (Open the file as saved then reports the missing file).
 */
export function recoveryCandidates(
  documents: DesktopWorkingIndex['documents'],
  links: Readonly<Record<string, DesktopFileLink>>,
): RecoveryCandidate[] {
  const candidates: RecoveryCandidate[] = []
  for (const [documentId, entry] of Object.entries(documents)) {
    const link = links[documentId]
    if (!link || entry.trashed || link.fileRevisionId === null) continue
    if (entry.revisionId === link.fileRevisionId) continue
    candidates.push({ documentId, kind: entry.kind, name: entry.name, path: link.path })
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name))
}

/** The text of the recovery question for one document. */
export function recoveryMessage(candidate: RecoveryCandidate): { message: string; detail: string } {
  return {
    message: `“${candidate.name}” has changes that were not written to its file.`,
    detail: `${APP_NAME} ended before it wrote ${candidate.path}. Restore the unsaved changes, or open the file as it was last saved (the unsaved changes are discarded).`,
  }
}

/**
 * The files whose document has changes not yet written to them (the edited dot; `DW-1` exposes it,
 * `DW-2` shows it): a linked document outside Trash whose working copy holds another revision than
 * the file, or whose file is due a write (`fileRevisionId` null), and the linked documents in
 * `alsoDue` (a project whose sheets changed since its file was written). Cloud and library
 * documents without a file have none.
 */
export function unwrittenFiles(
  documents: DesktopWorkingIndex['documents'],
  links: Readonly<Record<string, DesktopFileLink>>,
  alsoDue: Iterable<string> = [],
): string[] {
  const paths = new Set<string>()
  for (const [documentId, entry] of Object.entries(documents)) {
    const link = links[documentId]
    if (!link || entry.trashed) continue
    if (link.fileRevisionId === null || link.fileRevisionId !== entry.revisionId)
      paths.add(link.path)
  }
  for (const documentId of alsoDue) {
    const link = links[documentId]
    if (link && documents[documentId] && !documents[documentId].trashed) paths.add(link.path)
  }
  return [...paths].sort()
}
