/**
 * The Project section of the one settings dialog (project routes and motion): its pages over a
 * draft. Apart from `project-shell.tsx`, so a page shows without the settings pages' code; only the
 * open dialog (`src/shell/ui/open-settings-dialog.tsx`) loads it.
 */
import {
  BookOpen,
  Building2,
  Contact,
  Files,
  FolderSync,
  Layers,
  Ruler,
  UsersRound,
} from 'lucide-react'
import { type ComponentType, type ReactNode, useMemo, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import type { LibraryEntry } from '../persistence/library-entry'
import type { ProjectDocument } from '../persistence/project-document'
import { sharedSetEditor } from '../persistence/set-editor'
import {
  useCloudDocumentsHost,
  usePlatform,
  useProjectFolderHost,
} from '../platform/platform-context'
import type { CloudTeamAccount, ProjectTeamMember } from '../project-records/team'
import type {
  ProjectSettingsPageId,
  SettingsCommit,
  SettingsPageEntry,
} from '../shell/settings-pages'
import { toast } from './components/sonner'
import { type ProjectTrashGroup, projectTrashGroups, trashProject } from './delete-project'
import { ProjectContactsPage } from './project-contacts-page'
import { ProjectFoldersPage } from './project-folders/project-folders-page'
import { ProjectLevelsPage } from './project-levels-page'
import {
  ProjectCostBooksPage,
  ProjectGeneralPage,
  ProjectMeasuresPage,
  type ProjectSettingsPageProps,
  ProjectSheetsPage,
  ProjectTeamPage,
  ProjectUnitsPage,
  withoutTeamMember,
} from './project-settings-page'
import { keepTeamInStep, useProjectData } from './project-shell'

/** A page of the project's section with its element (drawn by the shell's settings dialog). */
export interface ProjectSettingsPageView extends SettingsPageEntry {
  id: ProjectSettingsPageId
  element: ReactNode
}

/** The Project section of the settings dialog, over its draft (`useProjectSettingsSection`). */
export interface ProjectSettingsSection {
  name: string
  pages: readonly ProjectSettingsPageView[]
  /** The draft in the dialog's OK and Cancel. */
  commit: SettingsCommit
  /** The documents homed in the project, by kind, Delete project… offers (`projectTrashGroups`). */
  trashGroups: readonly ProjectTrashGroup[]
  /**
   * Moves the project to Trash (the dialog's Delete project…) with documents `ids` of
   * `trashGroups`; the others stay in the library. A refusal's reason, else null.
   */
  trash: (ids: readonly string[]) => Promise<string | null>
}

/** A change of the project's draft: one of the pages' edits, replayed at OK. */
interface ProjectDraftChange {
  label: string
  change: (project: ProjectDocument) => ProjectDocument
}

/**
 * The Project section of the one settings dialog (project routes and motion) for project `setId`
 * (null: none): General, Team, People and roles (a cloud project's, the cloud's page through
 * `CloudDocuments`), Measures and Cost books, split from `PJ-4`'s Project settings page with its
 * fields, and Levels and grids (`./project-levels-page.tsx`). Null while unread.
 *
 * **A draft**: the pages' edits are kept, in order, and shown over the project as read (so a change
 * made elsewhere meanwhile still shows under them); OK replays them on the project as it is then,
 * as one step of its history through the tab's shared project editor (`commit`). The draft lives as
 * long as the calling component (the open dialog). A page that is invalid (a measure's name taken)
 * says so through `onInvalid`, and OK waits. Roles (People and roles) are written to the cloud at
 * once, as the page says. `leave`: out of the dialog for somewhere else, asking about pending edits
 * first (Levels and grids' Go to, LR9).
 */
export function useProjectSettingsSection(
  setId: string | null,
  /** Open on a row of Project › Cost books (SF13); absent: no such button. */
  onOpenCostBook?: (id: string) => void,
  /** A page's Go to (LR9): out of the dialog, asking first over pending edits. */
  leave?: (go: () => void) => void,
): ProjectSettingsSection | null {
  const platform = usePlatform()
  const cloudDocuments = useCloudDocumentsHost()
  // Folders where folders can be bound (desktop with the bridge's group), and elsewhere while the
  // project has folder hints to show read-only (PF13).
  const folderHost = useProjectFolderHost()
  const library = platform.library
  const { set, entries } = useProjectData(setId ? library : null, setId)
  const [draft, setDraft] = useState<{
    id: string | null
    changes: ProjectDraftChange[]
  }>({
    id: setId,
    changes: [],
  })
  const [refusals, setRefusals] = useState<Readonly<Record<string, string>>>({})
  // Another project (the dialog asked for another one) starts a new draft.
  const changes = draft.id === setId ? draft.changes : NO_CHANGES
  const project = useMemo(
    () => (set ? changes.reduce((current, step) => step.change(current), set) : null),
    [set, changes],
  )
  const invalid = Object.values(refusals)[0] ?? null
  const apply = async (): Promise<string | null> => {
    if (!setId || !changes.length) return null
    const label = changes.length === 1 ? changes[0].label : 'Project settings'
    const outcome = await sharedSetEditor(library).edit(setId, label, (current) =>
      changes.reduce((next, step) => step.change(next), current),
    )
    if (!outcome.ok) return outcome.reason
    setDraft({ id: setId, changes: [] })
    return null
  }
  if (!setId || !set || !project) return null
  const props: ProjectSettingsPageProps = {
    project,
    entries: entries as LibraryEntry[],
    ...(onOpenCostBook && { onOpenCostBook }),
    markupTemplatesOf: async (bookId: string) => {
      const book = await library.readEstimatorDocument('cost-book', bookId)
      const records = book.records as { markupTemplates?: unknown } | undefined
      const list = Array.isArray(records?.markupTemplates)
        ? (records.markupTemplates as { id: string; name: string }[])
        : []
      return list.map(({ id, name }) => ({ id, name }))
    },
    edit: (label, change) =>
      setDraft((before) => ({
        id: setId,
        changes: [...(before.id === setId ? before.changes : []), { label, change }],
      })),
    onInvalid: (key, reason) =>
      setRefusals((before) => {
        if ((before[key] ?? null) === reason) return before
        const { [key]: _, ...rest } = before
        return reason ? { ...rest, [key]: reason } : rest
      }),
  }
  const ProjectPeoplePage = cloudDocuments?.ProjectPeoplePage as
    | ComponentType<{
        libraryId: string
        unlinked?: readonly ProjectTeamMember[]
        onRemoveUnlinked?: (id: string) => void
        onTeam?: (members: CloudTeamAccount[]) => void
      }>
    | undefined
  const cloud = !!ProjectPeoplePage && !!cloudDocuments?.status(setId)
  // PA1: one Team page; for a cloud project its rows are the cloud team's, saved at once.
  const cloudTeam =
    cloud && ProjectPeoplePage ? (
      <ProjectPeoplePage
        libraryId={setId}
        unlinked={(set.team ?? []).filter((member) => !member.userId)}
        onRemoveUnlinked={(id) => {
          const row = set.team?.find((member) => member.id === id)
          void sharedSetEditor(library)
            .edit(setId, `Remove ${row?.name ?? 'person'} from team`, (current) =>
              withoutTeamMember(current, id),
            )
            .then((outcome) => !outcome.ok && toast.error(outcome.reason))
        }}
        onTeam={(members) => void keepTeamInStep(library, setId, members)}
      />
    ) : undefined
  const pages: ProjectSettingsPageView[] = [
    {
      id: 'general',
      label: 'General',
      icon: <Building2 />,
      element: <ProjectGeneralPage {...props} />,
    },
    {
      id: 'team',
      label: 'Team',
      icon: <UsersRound />,
      element: <ProjectTeamPage {...props} cloud={cloud} cloudTeam={cloudTeam} />,
    },
    {
      id: 'measures',
      label: 'Measures',
      icon: <Ruler />,
      element: <ProjectMeasuresPage {...props} />,
    },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: <Contact />,
      element: <ProjectContactsPage {...props} />,
    },
    ...(PDF_ONLY
      ? []
      : [
          {
            id: 'cost-books' as const,
            label: 'Cost books',
            icon: <BookOpen />,
            element: <ProjectCostBooksPage {...props} />,
          },
        ]),
    {
      id: 'levels',
      label: 'Levels and grids',
      icon: <Layers />,
      element: <ProjectLevelsPage {...props} {...(leave && { leave })} />,
    },
    {
      id: 'units',
      label: 'Units and boards',
      icon: <Ruler />,
      element: <ProjectUnitsPage {...props} />,
    },
    {
      id: 'sheets',
      label: 'Sheets',
      icon: <Files />,
      element: <ProjectSheetsPage {...props} />,
    },
    ...(folderHost || project.folderHints?.length
      ? [
          {
            id: 'folders' as const,
            label: 'Folders',
            icon: <FolderSync />,
            element: <ProjectFoldersPage project={project} />,
          },
        ]
      : []),
  ]
  return {
    name: project.name,
    pages,
    commit: { dirty: changes.length > 0, invalid, apply },
    trashGroups: projectTrashGroups(set, entries),
    trash: (ids) => trashProject(library, set, ids),
  }
}

const NO_CHANGES: ProjectDraftChange[] = []
