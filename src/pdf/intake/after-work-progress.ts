/**
 * What an intake's after-work has done and what it waits for: the scales set and waiting
 * (`scalesAfterIntake`'s `onProgress`), the sheets linked and waiting (`linksAfterIntake`'s), and
 * the revised sheets' Compare (the alignment queue's states). The runner fills it; the summary's
 * `after` lends it to the panel (`src/ui/project-intake/intake-progress.ts`). React-free.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectIntakeAfterWork } from '../../platform/project-intake'
import type { IntakeOutcome } from './intake'

export interface AfterWorkProgress {
  /** Replaces the parts given; listeners hear of it. */
  set(part: ProjectIntakeAfterWork): void
  snapshot(): ProjectIntakeAfterWork
  watch(listener: () => void): () => void
}

/** A new, empty progress. */
export function afterWorkProgress(): AfterWorkProgress {
  let state: ProjectIntakeAfterWork = {}
  const listeners = new Set<() => void>()
  return {
    set(part) {
      state = { ...state, ...part }
      for (const listener of [...listeners]) listener()
    },
    snapshot: () => state,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/**
 * The issue the revised drawings of `outcome` are compared with, by name, when it is the same one
 * for all (the revision before each one's new revision); null when they differ or it has no name.
 */
export function earlierIssueOf(
  project: Pick<ProjectDocument, 'sheets' | 'issues'>,
  outcome: Pick<IntakeOutcome, 'files'>,
): string | null {
  const names = new Set<string>()
  for (const file of outcome.files) {
    const result = file.kind === 'drawing' ? file.result : null
    if (result?.action !== 'revised') continue
    const sheet = project.sheets?.find((each) => each.id === result.sheetId)
    const at = sheet?.revisions.findIndex((revision) => revision.pageId === result.pageId) ?? -1
    const before = at > 0 ? sheet?.revisions[at - 1] : undefined
    const name = project.issues?.find((issue) => issue.id === before?.issueId)?.name.trim()
    names.add(name ?? '')
    if (names.size > 1) return null
  }
  const [name] = names
  return name || null
}
