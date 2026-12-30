/**
 * Home's Takeoff guides card and the project's view of a guide: who may change the project's
 * guides, which guides the workspace offers, what Add guide… would replace, and the project's guide
 * state written back. Pure.
 */
import { LIBRARY_GUIDE_LABEL } from '../../config/app-edition'
import {
  type GuideDocument,
  guideDisciplineLabel,
  type ProjectGuideRow,
  type TakeoffGuideState,
} from '../../guides'
import type { CloudDocumentStatus } from '../../platform/platform'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { CLOUD_WORKSPACE_READ_ONLY_MESSAGE } from '../cloud-document'

/** A Reviewer's reason (PG6): the project's guides are read, not changed. */
export const PROJECT_GUIDES_REVIEWER =
  'You are a reviewer of this project: project Admins and Editors change its guides.'
/** A Viewer's reason (PG6). */
export const PROJECT_GUIDES_VIEWER =
  'You are a viewer of this project: project Admins and Editors change its guides.'

/**
 * Why the person cannot change the project's guides, or null (PG6: project Admins and Editors
 * do; Reviewers and Viewers read). `status` is the project's cloud status; null for a project on
 * this device, which its person edits. Workspace guides themselves stay admins' (TG2).
 */
export function projectGuidesRefusal(status: CloudDocumentStatus | null): string | null {
  if (!status) return null
  if (status.workspaceReadOnly) return status.message ?? CLOUD_WORKSPACE_READ_ONLY_MESSAGE
  if (status.reviewer) return PROJECT_GUIDES_REVIEWER
  if (status.state === 'read-only' || status.role === 'viewer')
    return status.message ?? PROJECT_GUIDES_VIEWER
  return null
}

/**
 * The guides of the project's workspace (PG1): those whose workspace (`orgOf`: a cloud document's
 * organization, null on this device) is the project's (`projectOrg`), in library order.
 */
export function workspaceGuides(
  guides: readonly GuideDocument[],
  projectOrg: string | null,
  orgOf: (documentId: string) => string | null,
): GuideDocument[] {
  return guides.filter((guide) => orgOf(guide.documentId) === projectOrg)
}

/** What Add guide… of `guide` does to the project's list (PG9: one guide per discipline). */
export type AddGuideOffer =
  | { kind: 'listed' }
  | { kind: 'add' }
  | { kind: 'replace'; row: ProjectGuideRow; text: string }

export function addGuideOffer(
  rows: readonly ProjectGuideRow[],
  guide: Pick<GuideDocument, 'documentId' | 'discipline'>,
): AddGuideOffer {
  if (rows.some((row) => row.guideId === guide.documentId)) return { kind: 'listed' }
  const row = rows.find((item) => item.discipline === guide.discipline)
  if (!row) return { kind: 'add' }
  const name = row.guide?.name ?? `the missing ${guideDisciplineLabel(row.discipline)} guide`
  return {
    kind: 'replace',
    row,
    text: row.changes
      ? `Replaces ${name}; its ${changesText(row.changes)} ${row.changes === 1 ? 'is' : 'are'} dropped.`
      : `Replaces ${name}: a project uses one guide per discipline.`,
  }
}

/** "1 project change", "3 project changes". */
export const changesText = (count: number): string =>
  `${count} project change${count === 1 ? '' : 's'}`

/** The mark of a row whose workspace guide changed since the project's changes (PG13). */
export function workspaceUpdatedText(row: ProjectGuideRow): string | null {
  if (!row.workspaceUpdated) return null
  return row.staleEntries
    ? `${LIBRARY_GUIDE_LABEL} updated: ${row.staleEntries} ${row.staleEntries === 1 ? 'entry' : 'entries'}`
    : `${LIBRARY_GUIDE_LABEL} updated`
}

/** `project` with its takeoff guide state `state` (none left: removed), as one new revision. */
export function withProjectGuideState(
  project: ProjectDocument,
  state: TakeoffGuideState | undefined,
): ProjectDocument {
  return reviseProjectDocument(project, (draft) => {
    if (state) draft.guides = state
    else delete draft.guides
  })
}
