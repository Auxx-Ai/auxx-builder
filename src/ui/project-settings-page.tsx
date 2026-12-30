/**
 * Project settings, as pages of the one settings dialog's Project section (project routes and
 * motion: General, Team, Measures, Cost books; People and roles is the cloud's page), and all in
 * one (`ProjectSettingsPage`) for the Projects dialog where no shell listens. Project info (client,
 * address, bid date, number, location and project type), the team (rows of people with job roles,
 * `ProjectTeamPage`), the job's measures (project routes and motion: an estimate homed in the
 * project mirrors the info and measures), the project's cost books and markup template, which an
 * estimate homed in the project uses when it names no book, and a summary of the takeoff setup its
 * member PDFs share (edited in the PDF app's Conditions panel). In the settings dialog the pages
 * edit the section's draft, which OK applies as one step of the project's history
 * (`useProjectSettingsSection`); in the Projects dialog's `ProjectSettingsPage` every change is one
 * step at once (`editSet`). Units and boards (`ProjectUnitsPage`): the project's display units and
 * the settings its new boards start with. Sheets (`ProjectSheetsPage`): whether callouts are linked
 * by themselves after intake and after a bulletin (`autoLinks`, project schema 26), and whether
 * scans and SHX drawings are automatically OCR'd on intake (`autoOcr`, step `project-auto-ocr`).
 * Design-free: the Estimator chunk loads it with the dialog.
 */
import { AlertTriangle, ArrowRightLeft, Cloud, CloudUpload, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type BoardDash,
  type BoardLineEnd,
  type BoardLineStyle,
  DEFAULT_BOARD_SETTINGS,
} from '../board/model'
import { PDF_ONLY } from '../config/app-edition'
import type { LibraryEntry } from '../persistence/library-entry'
import {
  type ProjectDocument,
  type ProjectInfo,
  type ProjectMeasure,
  type ProjectBoardDefaults,
  type ProjectUnits,
  projectUnits,
  reviseProjectDocument,
} from '../persistence/project-document'
import { MM_PER_POINT } from '../units/paper'
import { ColorPopover } from './color-popover/color-popover'
import { renameSet } from '../persistence/set-edits'
import { clientPick, setClientPick } from '../persistence/project-records'
import {
  useCloudDocumentsHost,
  useDocumentFiles,
  usePlatformLibrary,
  useProjectFolderHost,
} from '../platform/platform-context'
import { companyById } from '../directory'
import { requestFirstRun } from '../shell/first-run'
import { useCloudSignedOut } from './cloud-document'
import { CompanyPicker, useCompanyDirectory, useDirectoryEditRefusal } from './company-picker'
import { Button } from './components/button'
import { Switch } from './components/switch'
import { EmptySection, Section, SECTION_FLAT } from './components/section'
import { TreeRow } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'
import {
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
  type DataTableColumn,
} from './data-table'
import { NumberCell, TextCell } from './data-table-cells'
import { AddPersonCell, JobRoleCell, PeopleTable } from './people-table'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanel, FieldPanelRow } from './field-panel'
import { settingsDialogFieldPanel } from './field-panel-presets'
import { ClearDownloadedSheetsRow } from './clear-downloaded-sheets-row'
import { useProjectLocationActions } from './project-location-actions'
import { ProjectFoldersPage } from './project-folders/project-folders-page'
import { ProjectTakeoffTemplates } from './project-takeoff-templates'
import { ProjectLocationChipView, useProjectLocation } from './project-location-chip'
import { RowMenu } from './row-menu'
import {
  newTeamMember,
  type ProjectTeamMember,
  type TeamCandidateSource,
  teamCandidates,
  teamMemberFromCandidate,
} from '../project-records/team'

export interface ProjectSettingsPageProps {
  project: ProjectDocument
  /** The library's entries (its cost books are offered). */
  entries: readonly LibraryEntry[]
  /** Opens a cost book in the Estimator (SF13); absent: no Open on its row. */
  onOpenCostBook?: (id: string) => void
  /** A cost book's markup templates (id and name); absent: the template is not offered. */
  markupTemplatesOf?: (bookId: string) => Promise<readonly { id: string; name: string }[]>
  /** One change: a step of the project's history, or of the settings dialog's draft. */
  edit: (label: string, change: (project: ProjectDocument) => ProjectDocument) => void
  /**
   * A field holds a value it refuses (a measure's name taken): `reason`, or null once it does not
   * (the dialog's OK waits for it). `key` names the field.
   */
  onInvalid?: (key: string, reason: string | null) => void
}

const INFO_FIELDS: readonly {
  key: Exclude<keyof ProjectInfo, 'measures'>
  label: string
}[] = [
  { key: 'client', label: 'Client' },
  { key: 'address', label: 'Address' },
  { key: 'location', label: 'Location' },
  { key: 'bidDate', label: 'Bid date' },
  { key: 'projectType', label: 'Project type' },
  { key: 'number', label: 'Number' },
]

/** The names offered by Add measure, in order (the estimate's Measures section offers the same). */
const MEASURE_NAMES = ['Gross SF', 'SFED', 'SOG and mat SF', 'Concrete CY']

/** The project with its measures `list` (none: absent). */
export function withProjectMeasures(project: ProjectDocument, list: readonly ProjectMeasure[]) {
  return withProjectInfo(project, { measures: list.map((measure) => ({ ...measure })) })
}

/** The project with `info` changed by `patch` (blank fields dropped by the revision). */
export function withProjectInfo(project: ProjectDocument, patch: Partial<ProjectInfo>) {
  return reviseProjectDocument(project, (draft) => {
    draft.info = { ...draft.info, ...patch }
  })
}

/** The project with its cost books `ids` (in order); a markup template of a dropped book goes. */
export function withProjectCostBooks(project: ProjectDocument, ids: readonly string[]) {
  return reviseProjectDocument(project, (draft) => {
    draft.costBookIds = [...ids]
    if (draft.markupTemplate && !ids.includes(draft.markupTemplate.bookId))
      delete draft.markupTemplate
  })
}

/** The project with its markup template (null: none). */
export function withProjectMarkupTemplate(
  project: ProjectDocument,
  template: { bookId: string; templateId: string } | null,
) {
  return reviseProjectDocument(project, (draft) => {
    if (template) draft.markupTemplate = template
    else delete draft.markupTemplate
  })
}

/** The project with its display `units` (BA11). */
export function withProjectUnits(project: ProjectDocument, units: ProjectUnits) {
  return reviseProjectDocument(project, (draft) => {
    draft.units = units
  })
}

/** The project's board defaults as shown: its own, else the boards' defaults (BA11). */
export const projectBoardDefaults = (project: ProjectDocument): ProjectBoardDefaults =>
  project.boardDefaults ?? {
    revisions: DEFAULT_BOARD_SETTINGS.revisions,
    connectorStyle: DEFAULT_BOARD_SETTINGS.connectorStyle,
  }

/** The project with its board defaults changed by `patch` (BA11; copied into new boards). */
export function withProjectBoardDefaults(
  project: ProjectDocument,
  patch: Partial<ProjectBoardDefaults>,
) {
  return reviseProjectDocument(project, (draft) => {
    draft.boardDefaults = structuredClone({ ...projectBoardDefaults(draft), ...patch })
  })
}

/** A page's note above its fields (as Units, currency and rounding shows its table's). */
/** The project with callouts linked by themselves after intake (absent: on). */
export function withProjectAutoLinks(project: ProjectDocument, on: boolean) {
  return reviseProjectDocument(project, (draft) => {
    if (on) delete draft.autoLinks
    else draft.autoLinks = false
  })
}

/** The project with scans and SHX drawings automatically OCR'd on intake (absent: on). */
export function withProjectAutoOcr(project: ProjectDocument, on: boolean) {
  return reviseProjectDocument(project, (draft) => {
    if (on) delete draft.autoOcr
    else draft.autoOcr = false
  })
}

export function PageNote({ children, ...props }: React.ComponentProps<'p'>) {
  return (
    <p className="text-xs text-muted-foreground" {...props}>
      {children}
    </p>
  )
}

/** A text row of the page's field panel that commits on blur and Enter. */
function CommitRow(props: {
  id: string
  label: string
  value: string
  placeholder?: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(props.value)
  useEffect(() => setDraft(props.value), [props.value])
  const commit = () => {
    if (draft.trim() !== props.value) props.onCommit(draft.trim())
  }
  return (
    <FieldPanelRow title={props.label}>
      <FieldInputAdapter
        id={props.id}
        data-testid={props.id}
        aria-label={props.label}
        value={draft}
        placeholder={props.placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </FieldPanelRow>
  )
}

/**
 * The project's client as a contact (H25): a company of the directory and its people on this job,
 * kept as the project's first Client pick (Project › Contacts lists it) with `info.client` its
 * company's name, so the project's estimates read it as before. A client typed before (no pick)
 * shows as the picker's placeholder. A pick's id is made once, here, as Contacts makes one.
 */
function ClientRow({
  project,
  edit,
  library,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'> & {
  library: NonNullable<ReturnType<typeof usePlatformLibrary>>
}) {
  const orgId = useCloudDocumentsHost()?.status(project.documentId)?.orgId
  const { directory, createCompany, createPerson } = useCompanyDirectory(library, orgId)
  const refusal = useDirectoryEditRefusal()
  const pick = clientPick(project)
  const newId = useMemo(() => crypto.randomUUID(), [])
  // A company made by New company is picked before the directory read here has it.
  const made = useRef(new Map<string, string>())
  const create = async (name: string) => {
    const company = await createCompany(name)
    if (company) made.current.set(company.id, company.name)
    return company
  }
  return (
    <FieldPanelRow title="Client">
      <CompanyPicker
        look="field"
        aria-label="Client"
        className="w-full"
        directory={directory}
        value={pick ? { companyId: pick.companyId, personIds: pick.personIds } : null}
        placeholder={project.info?.client || 'Choose a company…'}
        onCreateCompany={refusal ? undefined : create}
        onCreatePerson={refusal ? undefined : createPerson}
        onChange={({ companyId, personIds }) => {
          const name =
            (directory && companyById(directory, companyId)?.name) ??
            made.current.get(companyId) ??
            ''
          edit('Set client', (current) =>
            setClientPick(current, { id: newId, companyId, personIds }, name),
          )
        }}
      />
    </FieldPanelRow>
  )
}

/**
 * The Saved in row: where the project lives as the full chip, and the move it allows as a button,
 * as the documents' Location row (`DocumentLocationRow`). Named Saved in because the info's
 * Location is the site. Nothing without a cloud.
 */
function SavedInRow({ project }: Pick<ProjectSettingsPageProps, 'project'>) {
  const location = useProjectLocation(project.documentId, { members: project.members })
  const actions = useProjectLocationActions(project.documentId)
  if (!location) return null
  const device = location.place === 'device'
  const button =
    location.mixed && actions.onFix
      ? { icon: <AlertTriangle />, label: 'Fix…', run: actions.onFix }
      : device && location.moveTargets.length && actions.onMove
        ? { icon: <CloudUpload />, label: 'Move to workspace…', run: actions.onMove }
        : !device && location.moveTargets.length && actions.onMoveToAnotherWorkspace
          ? {
              icon: <ArrowRightLeft />,
              label: 'Move to another workspace…',
              run: actions.onMoveToAnotherWorkspace,
            }
          : null
  return (
    <>
      <FieldPanelRow title="Saved in">
        <div className="flex w-full min-w-0 items-center gap-2" data-testid="project-saved-in">
          <ProjectLocationChipView
            location={location}
            actions={actions}
            className="min-w-0 flex-1 justify-start px-2"
          />
          {button && (
            <Button variant="ghost" size="xs" className="shrink-0" onClick={button.run}>
              {button.icon} {button.label}
            </Button>
          )}
        </div>
      </FieldPanelRow>
      {!device && <ClearDownloadedSheetsRow projectId={project.documentId} />}
    </>
  )
}

/** The project's name and info (Project › General). */
export function ProjectGeneralPage({
  project,
  edit,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'>) {
  // Outside a platform (the embed's Projects dialog) there is no directory: the client is typed.
  const library = usePlatformLibrary()
  const set = (field: (typeof INFO_FIELDS)[number], value: string) =>
    edit(`Set ${field.label.toLowerCase()}`, (current) =>
      withProjectInfo(current, { [field.key]: value }),
    )
  return (
    <FieldPanel {...settingsDialogFieldPanel} data-testid="project-settings-general">
      <SavedInRow project={project} />
      <CommitRow
        id="project-info-name"
        label="Name"
        value={project.name}
        onCommit={(value) => {
          // A project keeps a name: a blank one is not taken.
          if (value) edit('Rename project', (current) => renameSet(current, value))
        }}
      />
      {INFO_FIELDS.map((field) =>
        field.key === 'client' && library ? (
          <ClientRow key={field.key} project={project} edit={edit} library={library} />
        ) : field.key === 'bidDate' ? (
          <FieldPanelRow key={field.key} title={field.label}>
            <FieldInputAdapter
              kind="date"
              id={`project-info-${field.key}`}
              aria-label={field.label}
              value={project.info?.bidDate ?? ''}
              onValueChange={(value) => {
                if (value !== (project.info?.bidDate ?? '')) set(field, value)
              }}
            />
          </FieldPanelRow>
        ) : (
          <CommitRow
            key={field.key}
            id={`project-info-${field.key}`}
            label={field.label}
            value={project.info?.[field.key] ?? ''}
            onCommit={(value) => set(field, value)}
          />
        ),
      )}
    </FieldPanel>
  )
}

/** The project with `member` added at the end of its team. */
export function withTeamMember(project: ProjectDocument, member: ProjectTeamMember) {
  return reviseProjectDocument(project, (draft) => {
    draft.team = [...(draft.team ?? []), structuredClone(member)]
  })
}

/** The project with team row `id` changed by `patch` (a blank job role removes it). */
export function withTeamMemberChange(
  project: ProjectDocument,
  id: string,
  patch: Partial<Pick<ProjectTeamMember, 'name' | 'jobRole'>>,
) {
  return reviseProjectDocument(project, (draft) => {
    draft.team = (draft.team ?? []).map((member) => {
      if (member.id !== id) return member
      const next = { ...member, ...patch }
      if (!next.jobRole?.trim()) delete next.jobRole
      // A row keeps a name: a blank one is not taken.
      if (!next.name.trim()) next.name = member.name
      return next
    })
  })
}

/** The project without team row `id`. */
export function withoutTeamMember(project: ProjectDocument, id: string) {
  return reviseProjectDocument(project, (draft) => {
    draft.team = (draft.team ?? []).filter((member) => member.id !== id)
  })
}

/** One person of a local team: the name (renamed in place), job role, ⋯ › Remove from team. */
function TeamMemberRow({
  member,
  edit,
}: {
  member: ProjectTeamMember
  edit: ProjectSettingsPageProps['edit']
}) {
  return (
    <DataTableRow data-team-member={member.id} className="group/tree-row">
      <DataTableRowLabel>
        <span className="flex min-w-0 items-center">
          <TextCell
            label={`${member.name} name`}
            value={member.name}
            onCommit={(text) => {
              const name = text.trim()
              if (name && name !== member.name)
                edit(`Rename ${member.name}`, (current) =>
                  withTeamMemberChange(current, member.id, { name }),
                )
              return null
            }}
          />
          {member.email && (
            <span className="min-w-0 shrink truncate px-1.5 text-xs text-muted-foreground">
              {member.email}
            </span>
          )}
        </span>
      </DataTableRowLabel>
      <DataTableCell>
        <JobRoleCell
          label={`Job role of ${member.name}`}
          value={member.jobRole ?? ''}
          onValueChange={(jobRole) =>
            edit(`Set job role of ${member.name}`, (current) =>
              withTeamMemberChange(current, member.id, { jobRole }),
            )
          }
        />
      </DataTableCell>
      <DataTableLastCell>
        <RowMenu
          label={`Team member actions ${member.name}`}
          entries={[
            {
              label: 'Remove from team',
              icon: <Trash2 />,
              destructive: true,
              onSelect: () =>
                edit(`Remove ${member.name} from team`, (current) =>
                  withoutTeamMember(current, member.id),
                ),
            },
          ]}
        />
      </DataTableLastCell>
    </DataTableRow>
  )
}

/**
 * The people a local project's add row offers: the members of the person's workspaces when signed
 * in (through `CloudDocuments.workspacePeople`, so a row picked keeps the account and links once
 * the project moves there), then the people of the project's Contacts (Project › Contacts, the
 * company directory's people of each pick; all of a company's people when the pick names none),
 * without anyone already on the team (`teamCandidates`).
 */
export function useTeamCandidateSources(project: ProjectDocument): TeamCandidateSource[] {
  const cloudDocuments = useCloudDocumentsHost()
  const library = usePlatformLibrary()
  const { directory } = useCompanyDirectory(
    library ?? null,
    cloudDocuments?.status(project.documentId)?.orgId,
  )
  const [workspaces, setWorkspaces] = useState<TeamCandidateSource[]>([])
  useEffect(() => {
    if (!cloudDocuments?.workspacePeople || cloudDocuments.signedOut()) return
    let current = true
    cloudDocuments.workspacePeople().then(
      (lists) =>
        current &&
        setWorkspaces(
          lists.map((list) => ({ group: `${list.workspace} workspace`, people: list.members })),
        ),
      () => {
        /* no workspace members offered */
      },
    )
    return () => {
      current = false
    }
  }, [cloudDocuments])
  const contacts = useMemo<TeamCandidateSource | null>(() => {
    if (!directory) return null
    const people: TeamCandidateSource['people'][number][] = []
    for (const pick of project.contacts ?? []) {
      const company = companyById(directory, pick.companyId)
      if (!company) continue
      const chosen = pick.personIds?.length
        ? pick.personIds.flatMap((id) => company.people.filter((person) => person.id === id))
        : company.people
      for (const person of chosen)
        people.push({
          name: person.name,
          ...(person.email && { email: person.email }),
          detail: company.name,
        })
    }
    return people.length ? { group: 'Project contacts', people } : null
  }, [directory, project.contacts])
  return useMemo(() => (contacts ? [...workspaces, contacts] : workspaces), [workspaces, contacts])
}

/**
 * The add row, the table's last: its Name / email cell is the shared `AddPersonCell` (as the
 * cloud Team's): the people of `useTeamCandidateSources` not on the team, or Add “…” for a name
 * typed. Picking one adds a row at once; the cell stays for the next.
 */
function AddTeamMemberRow({ project, edit }: Pick<ProjectSettingsPageProps, 'project' | 'edit'>) {
  const sources = useTeamCandidateSources(project)
  const candidates = useMemo(
    () => teamCandidates(project.team ?? [], sources),
    [project.team, sources],
  )
  return (
    <DataTableRow data-testid="project-team-add">
      <DataTableRowLabel>
        <AddPersonCell
          label="Add a person"
          candidates={candidates}
          searchPlaceholder="Search, or type a name to add…"
          emptyText={
            candidates.length
              ? 'No one matches. Type a name to add someone new.'
              : 'Type a name to add someone.'
          }
          onAddTyped={(typed) =>
            edit(`Add ${typed} to team`, (current) => withTeamMember(current, newTeamMember(typed)))
          }
          onPick={(candidate) =>
            edit(`Add ${candidate.name} to team`, (current) =>
              withTeamMember(current, teamMemberFromCandidate(candidate)),
            )
          }
        />
      </DataTableRowLabel>
      <DataTableCell />
      <DataTableLastCell />
    </DataTableRow>
  )
}

/**
 * How a project of this device is shared, under its Team while the cloud is on and nobody is signed
 * in: these rows name people but give nobody access. The button opens the setup wizard's Your
 * account.
 */
function ShareTeamNote() {
  const place = useDocumentFiles() ? 'this computer' : 'this browser'
  if (!useCloudSignedOut()) return null
  return (
    <section
      aria-label="Share this project with your team"
      className="flex items-start gap-2.5 rounded-lg border p-3"
      data-testid="project-team-share"
    >
      <Cloud className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <span className="text-sm font-medium">Share this project with your team</span>
        <PageNote>
          It is only on {place} now. Sign in, then move it to your team’s workspace, and everyone
          you invite can open it.
        </PageNote>
        <Button
          size="sm"
          variant="default"
          className="mt-1"
          onClick={() => requestFirstRun({ page: 'account' })}
        >
          Sign in to share
        </Button>
      </div>
    </section>
  )
}

/**
 * The project's team (Project › Team): a `PeopleTable` as Levels and grids draws its levels, a row
 * per person with the name (renamed in place), the job role (Project manager, Estimator, Reviewer,
 * Detailer or typed) and ⋯ › Remove from team, and the add row last; every change one step through
 * `edit`. A homed estimate picks its estimator and reviewer from these rows.
 *
 * **Cloud:** `cloudTeam` (the cloud's Team: accounts, project roles, Add a member, Invite) replaces
 * the local rows when given; the page keeps its note above it. Without it a cloud project shows the
 * local rows, which travel with the project body.
 */
export function ProjectTeamPage({
  project,
  edit,
  cloud = false,
  cloudTeam,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'> & {
  /** A cloud project: its team is the cloud's; these rows are kept with the project too. */
  cloud?: boolean
  /** The cloud's team rows and actions, shown instead of the local rows. */
  cloudTeam?: React.ReactNode
}) {
  const team = project.team ?? []
  if (cloudTeam)
    return (
      <div className="flex flex-col gap-2" data-testid="project-settings-team">
        <PageNote>
          The people on the job. An estimate of the project picks its estimator and reviewer from
          them.
        </PageNote>
        {cloudTeam}
      </div>
    )
  return (
    <div className="flex flex-col gap-2" data-testid="project-settings-team">
      <PageNote>
        {cloud
          ? 'The project’s team is in the cloud. The people here are kept with the project.'
          : `The people on the job.${PDF_ONLY ? '' : ' An estimate of the project picks its estimator and reviewer from them.'}`}
      </PageNote>
      <PeopleTable
        label="Team"
        jobRole
        storageKey="auxx:project:team-table:column-widths"
        data-testid="project-team-rows"
      >
        <tbody>
          {team.map((member) => (
            <TeamMemberRow key={member.id} member={member} edit={edit} />
          ))}
          <AddTeamMemberRow project={project} edit={edit} />
        </tbody>
      </PeopleTable>
      {!cloud && <ShareTeamNote />}
    </div>
  )
}

/** The job's measures (Project › Measures). */
export function ProjectMeasuresPage({
  project,
  edit,
  onInvalid,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit' | 'onInvalid'>) {
  return (
    <MeasuresEditor
      measures={project.info?.measures ?? []}
      onChange={(label, list) => edit(label, (current) => withProjectMeasures(current, list))}
      onInvalid={onInvalid}
    />
  )
}

/** The project's cost books and markup template (Project › Cost books). */
export function ProjectCostBooksPage({
  project,
  entries,
  markupTemplatesOf,
  onOpenCostBook,
  edit,
}: ProjectSettingsPageProps) {
  const books = entries.filter((entry) => entry.kind === 'cost-book' && !entry.trashed)
  const chosen = project.costBookIds ?? []
  const [templates, setTemplates] = useState<
    readonly { bookId: string; bookName: string; id: string; name: string }[]
  >([])
  const key = chosen.join('\n')
  useEffect(() => {
    if (!markupTemplatesOf) return
    let current = true
    void Promise.all(
      chosen.map(async (bookId) => {
        const bookName = books.find((book) => book.id === bookId)?.name ?? bookId
        try {
          return (await markupTemplatesOf(bookId)).map((template) => ({
            bookId,
            bookName,
            ...template,
          }))
        } catch {
          return []
        }
      }),
    ).then((lists) => current && setTemplates(lists.flat()))
    return () => {
      current = false
    }
  }, [key, markupTemplatesOf])
  const templateValue = project.markupTemplate
    ? `${project.markupTemplate.bookId}\n${project.markupTemplate.templateId}`
    : ''
  return (
    <>
      <PageNote>
        An estimate of this project that names no cost book prices from these; the PDF app’s pricing
        lists them first and Suggest pricing reads only them.
      </PageNote>
      <Section
        title="Cost books"
        secondary={books.length ? `${chosen.length} of ${books.length}` : undefined}
        collapsible={false}
        plainTitle
        className={SECTION_FLAT}
      >
        <div data-testid="project-settings-cost-books">
          {books.length === 0 ? (
            <EmptySection orientation="horizontal" title="The library has no cost book." />
          ) : (
            <TreeRowList
              items={books}
              getKey={(book) => book.id}
              renderRow={(book) => (
                <TreeRow
                  compact
                  title={book.name}
                  selectable
                  selecting
                  toggleSelectionOnRowClick
                  selectionLabel={`Use ${book.name}`}
                  selected={chosen.includes(book.id)}
                  data-project-cost-book={book.id}
                  actions={
                    onOpenCostBook && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Open ${book.name}`}
                        onClick={() => onOpenCostBook(book.id)}
                      >
                        Open
                      </Button>
                    )
                  }
                  onSelectChange={(on) =>
                    edit(on ? `Use ${book.name}` : `Stop using ${book.name}`, (current) => {
                      const ids = current.costBookIds ?? []
                      return withProjectCostBooks(
                        current,
                        on ? [...ids, book.id] : ids.filter((id) => id !== book.id),
                      )
                    })
                  }
                />
              )}
            />
          )}
        </div>
      </Section>
      {/* Always here, one row tall, so ticking the first book moves nothing below it. */}
      {markupTemplatesOf && (
        <FieldPanel {...settingsDialogFieldPanel}>
          <FieldPanelRow title="Markup template">
            <FieldInputAdapter
              kind="select"
              id="project-markup-template"
              aria-label="Markup template"
              disabled={!chosen.length}
              value={templateValue}
              onValueChange={(value) => {
                const [bookId, templateId] = value.split('\n')
                edit('Set markup template', (current) =>
                  withProjectMarkupTemplate(current, bookId ? { bookId, templateId } : null),
                )
              }}
            >
              <option value="">None</option>
              {templates.map((template) => (
                <option
                  key={`${template.bookId}\n${template.id}`}
                  value={`${template.bookId}\n${template.id}`}
                >
                  {template.name} · {template.bookName}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
        </FieldPanel>
      )}
      <ProjectTakeoffTemplates project={project} entries={entries} />
    </>
  )
}

/**
 * Every page in one, under section headings: the Projects dialog's own settings page, where no
 * shell's settings dialog listens (the embed, `requestProjectDialog`).
 */
export function ProjectSettingsPage(props: ProjectSettingsPageProps) {
  // Folders where folders can be bound (desktop with the bridge's group), and elsewhere while the
  // project has folder hints to show read-only (PF13).
  const folders = !!useProjectFolderHost() || !!props.project.folderHints?.length
  const section = (title: string, page: React.ReactNode) => (
    <Section title={title} collapsible={false} plainTitle className={SECTION_FLAT}>
      <div className="flex flex-col gap-3">{page}</div>
    </Section>
  )
  return (
    <div className="flex flex-col gap-4" data-testid="project-settings">
      {section(
        'Project info',
        <>
          <ProjectGeneralPage {...props} />
          <ProjectTeamPage {...props} />
        </>,
      )}
      {section('Measures', <ProjectMeasuresPage {...props} />)}
      {!PDF_ONLY && section('Cost books', <ProjectCostBooksPage {...props} />)}
      {section('Units and boards', <ProjectUnitsPage {...props} />)}
      {section('Sheets', <ProjectSheetsPage {...props} />)}
      {folders && section('Folders', <ProjectFoldersPage project={props.project} />)}
    </div>
  )
}

/**
 * Sheets: whether the callouts of sheets taken in (and of a bulletin's revised sheets) become links
 * by themselves, as Auto-setup's links step makes them.
 */
export function ProjectSheetsPage({
  project,
  edit,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'>) {
  const autoLinksOn = project.autoLinks !== false
  const autoOcrOn = project.autoOcr !== false
  return (
    <>
      <PageNote>
        After PDFs are added as sheets, and after a bulletin’s revised sheets are aligned, their
        callouts become links. Callouts naming several sheets are left for Auto-setup; links drawn
        by hand or locked are never changed.
      </PageNote>
      <FieldPanel {...settingsDialogFieldPanel} data-testid="project-settings-sheets">
        <FieldPanelRow title="Link callouts automatically after intake">
          <div className="flex min-h-8 items-center">
            <Switch
              size="sm"
              id="project-auto-links"
              aria-label="Link callouts automatically after intake"
              checked={autoLinksOn}
              onCheckedChange={(checked) => {
                if (checked !== autoLinksOn)
                  edit(
                    checked ? 'Link callouts automatically' : 'Stop linking callouts',
                    (current) => withProjectAutoLinks(current, checked),
                  )
              }}
            />
          </div>
        </FieldPanelRow>
        <FieldPanelRow title="Auto-OCR scans & SHX drawings on intake">
          <div className="flex min-h-8 items-center">
            <Switch
              size="sm"
              id="project-auto-ocr"
              aria-label="Auto-OCR scans & SHX drawings on intake"
              checked={autoOcrOn}
              onCheckedChange={(checked) => {
                if (checked !== autoOcrOn)
                  edit(
                    checked ? 'Enable auto-OCR on intake' : 'Disable auto-OCR on intake',
                    (current) => withProjectAutoOcr(current, checked),
                  )
              }}
            />
          </div>
        </FieldPanelRow>
      </FieldPanel>
    </>
  )
}

const DASHES: readonly { value: BoardDash; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'dash-dot', label: 'Dash dot' },
]
const LINE_ENDS: readonly { value: BoardLineEnd; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'open-arrow', label: 'Open arrow' },
  { value: 'dot', label: 'Dot' },
  { value: 'bar', label: 'Bar' },
]

/**
 * Units and boards: the project's display units, which its boards and the PDF app show lengths in,
 * and the settings a new board of the project starts with (revisions and the connector style),
 * copied into the board when it is made. Line widths are in points, as the PDF's.
 */
export function ProjectUnitsPage({
  project,
  edit,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'>) {
  const defaults = projectBoardDefaults(project)
  const style = defaults.connectorStyle
  const setStyle = (patch: Partial<BoardLineStyle>, label: string) =>
    edit(label, (current) =>
      withProjectBoardDefaults(current, {
        connectorStyle: { ...projectBoardDefaults(current).connectorStyle, ...patch },
      }),
    )
  const widthPt = Math.round((style.widthMm / MM_PER_POINT) * 100) / 100
  return (
    <>
      <PageNote>
        Lengths on the project’s boards and in its PDFs show in these units. New boards start with
        the board settings below; a board keeps its own once made.
      </PageNote>
      <FieldPanel {...settingsDialogFieldPanel} data-testid="project-settings-units">
        <FieldPanelRow title="Units">
          <FieldInputAdapter
            kind="select"
            variant="radio"
            id="project-units"
            aria-label="Units"
            value={projectUnits(project)}
            onValueChange={(value) => {
              if (value !== projectUnits(project))
                edit('Set units', (current) => withProjectUnits(current, value as ProjectUnits))
            }}
          >
            <option value="mm">Millimeters</option>
            <option value="in">Inches</option>
          </FieldInputAdapter>
        </FieldPanelRow>
        <FieldPanelRow
          title="Revisions"
          description="Whether a new board's clips follow newer page versions by themselves."
        >
          <FieldInputAdapter
            kind="select"
            id="project-board-revisions"
            aria-label="Board revisions"
            value={defaults.revisions}
            onValueChange={(value) => {
              if (value !== defaults.revisions)
                edit('Set board revisions', (current) =>
                  withProjectBoardDefaults(current, { revisions: value as 'ask' | 'follow' }),
                )
            }}
          >
            <option value="ask">Ask (show Newer version)</option>
            <option value="follow">Follow newer versions</option>
          </FieldInputAdapter>
        </FieldPanelRow>
        <FieldPanelRow title="Connector color">
          <ColorPopover
            label="Connector color"
            value={style.color}
            triggerClassName="w-full justify-start gap-2 px-2"
            onPick={(color) => {
              if (color && /^#[0-9a-fA-F]{6}$/.test(color))
                setStyle({ color }, 'Set connector color')
            }}
          >
            <span
              className="size-4 shrink-0 rounded-full border border-primary-300"
              style={{ background: style.color }}
            />
            <span className="truncate text-xs">{style.color}</span>
          </ColorPopover>
        </FieldPanelRow>
        <FieldPanelRow title="Connector width">
          <FieldInputAdapter
            kind="number"
            id="project-board-connector-width"
            aria-label="Connector width"
            value={widthPt}
            min={0}
            max={Math.floor(50 / MM_PER_POINT)}
            step={0.25}
            unit="pt"
            onValueChange={(value) => {
              if (value === undefined || !Number.isFinite(value) || value === widthPt) return
              setStyle({ widthMm: value * MM_PER_POINT }, 'Set connector width')
            }}
          />
        </FieldPanelRow>
        <FieldPanelRow title="Connector pattern">
          <FieldInputAdapter
            kind="select"
            id="project-board-connector-dash"
            aria-label="Connector pattern"
            value={style.dash}
            onValueChange={(value) => {
              if (value !== style.dash)
                setStyle({ dash: value as BoardDash }, 'Set connector pattern')
            }}
          >
            {DASHES.map((dash) => (
              <option key={dash.value} value={dash.value}>
                {dash.label}
              </option>
            ))}
          </FieldInputAdapter>
        </FieldPanelRow>
        {(
          [
            ['startEnd', 'Connector start'],
            ['endEnd', 'Connector end'],
          ] as const
        ).map(([key, label]) => (
          <FieldPanelRow key={key} title={label}>
            <FieldInputAdapter
              kind="select"
              id={`project-board-connector-${key}`}
              aria-label={label}
              value={style[key] ?? 'none'}
              onValueChange={(value) => {
                if (value !== (style[key] ?? 'none'))
                  setStyle({ [key]: value as BoardLineEnd }, `Set ${label.toLowerCase()}`)
              }}
            >
              {LINE_ENDS.map((end) => (
                <option key={end.value} value={end.value}>
                  {end.label}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
        ))}
      </FieldPanel>
    </>
  )
}

const MEASURE_COLUMNS: readonly DataTableColumn[] = [
  { key: 'name', heading: 'Name', width: 200 },
  { key: 'value', heading: 'Value', width: 120 },
  { key: 'unit', heading: 'Unit', width: 80 },
]

/**
 * The project's measures (project routes and motion): gross SF, SFED, SF of SOG and mat, CY…, what
 * an estimate's history, benchmarks and rate tables divide by. Each change is one step of the
 * project's history; a name is kept once.
 */
function MeasuresEditor({
  measures,
  onChange,
  onInvalid,
}: {
  measures: readonly ProjectMeasure[]
  onChange: (label: string, list: ProjectMeasure[]) => void
  onInvalid?: (key: string, reason: string | null) => void
}) {
  const taken = new Set(measures.map((measure) => measure.name.toLowerCase()))
  const replace = (index: number, patch: Partial<ProjectMeasure>) =>
    measures.map((measure, at) => (at === index ? { ...measure, ...patch } : measure))
  return (
    <>
      <PageNote>
        The job’s measures.
        {!PDF_ONLY && ' The project’s estimates read them for history, benchmarks and rate tables.'}
      </PageNote>
      <DataTable
        label="Measures"
        data-testid="project-measures"
        columns={MEASURE_COLUMNS}
        last={{ heading: <span className="sr-only">Remove</span>, minWidth: 44 }}
        storageKey="auxx:project:measures-table:column-widths"
        scrollClassName="max-h-[min(50vh,24rem)]"
      >
        <tbody>
          {measures.map((measure, index) => (
            <DataTableRow key={`${index}:${measure.name}`} data-project-measure={measure.name}>
              <DataTableRowLabel>
                <TextCell
                  label={`Measure ${index + 1} name`}
                  value={measure.name}
                  onRefusalChange={
                    onInvalid && ((reason) => onInvalid(`measure-name:${index}`, reason))
                  }
                  onCommit={(text) => {
                    const name = text.trim()
                    if (!name || name === measure.name) return null
                    if (
                      measures.some(
                        (other, at) =>
                          at !== index && other.name.toLowerCase() === name.toLowerCase(),
                      )
                    )
                      return `The project has a measure named ${name}.`
                    onChange('Rename measure', replace(index, { name }))
                    return null
                  }}
                />
              </DataTableRowLabel>
              <DataTableCell>
                <NumberCell
                  label={`${measure.name} value`}
                  value={measure.value}
                  onValueChange={(value) => {
                    if (value === undefined || !Number.isFinite(value) || value === measure.value)
                      return
                    onChange(`Set ${measure.name}`, replace(index, { value }))
                  }}
                />
              </DataTableCell>
              <DataTableCell>
                <TextCell
                  label={`${measure.name} unit`}
                  value={measure.unit}
                  onCommit={(text) => {
                    const unit = text.trim()
                    if (unit && unit !== measure.unit)
                      onChange(`Set ${measure.name} unit`, replace(index, { unit }))
                    return null
                  }}
                />
              </DataTableCell>
              <DataTableLastCell>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Remove ${measure.name}`}
                  onClick={() =>
                    onChange(
                      'Remove measure',
                      measures.filter((_, at) => at !== index),
                    )
                  }
                >
                  <Trash2 size={14} />
                </Button>
              </DataTableLastCell>
            </DataTableRow>
          ))}
        </tbody>
      </DataTable>
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        data-testid="project-add-measure"
        onClick={() => {
          const name =
            MEASURE_NAMES.find((entry) => !taken.has(entry.toLowerCase())) ??
            `Measure ${measures.length + 1}`
          onChange('Add measure', [
            ...measures,
            { name, value: 0, unit: /CY$/.test(name) ? 'cy' : 'sf' },
          ])
        }}
      >
        <Plus size={14} /> Add measure
      </Button>
    </>
  )
}
