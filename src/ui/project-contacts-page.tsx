/**
 * Project › Contacts: the project's picks of the Company directory in a `DataTable` (its role on
 * this project, the company, the people of it on this job), a row selected by a click, with Add,
 * Edit, Move up, Move down and Remove in the section's header and a grip on each row to drag it to
 * another place (RO10); a pick is made and changed in the Contact dialog (`ContactDialog`, also on
 * a double-click), its fields in a `FieldPanel`. On `PRM-11`'s draft pattern: every change goes
 * through the page's `edit` and OK applies them as one step of the project's history. A new pick's
 * id is made here, once: the draft replays its changes on every render, so an id made inside a
 * change would differ each time and a later change of the pick would find nothing. "New company…"
 * in the picker saves the company to the directory at once (a document of its own), and "Edit
 * directory…" opens the directory as a document (H26). Design-free.
 */
import { ArrowDown, ArrowUp, BookUser, Contact, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import {
  type CompanyDirectoryDocument,
  companyById,
  type DirectoryCompany,
  type DirectoryPerson,
} from '../directory'
import { usePlatform } from '../platform/platform-context'
import {
  addPick,
  clientPick,
  removePick,
  reorderPicks,
  updatePick,
} from '../persistence/project-records'
import {
  CONTACT_ROLES,
  type ContactRole,
  type ProjectContactPick,
} from '../project-records/records'
import {
  CompanyPicker,
  PeoplePicker,
  useCompanyDirectory,
  useDirectoryEditRefusal,
} from './company-picker'
import { useCloudDocumentsHost } from '../platform/platform-context'
import { openCompanyDirectory } from './company-directory/company-directory-dialog'
import { Button } from './components/button'
import { DragCard } from './components/drag-ghost'
import { IconButton } from './components/icon-button'
import { ReorderList } from './components/reorder-list'
import { EmptySection, Section, SECTION_FLAT } from './components/section'
import { TreeRowGrip } from './components/tree-row'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableFillerCell,
  DataTableRow,
  DataTableRowLabel,
  type DataTableColumn,
} from './data-table'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from './document-dialog-parts'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanel, FieldPanelRow } from './field-panel'
import { settingsDialogFieldPanel } from './field-panel-presets'
import { reorderIds, stepToIndex } from './hooks/reorder'
import { cn } from './lib/utils'
import { CONTACT_ROLE_LABELS } from './project-home/contacts-card'
import { PageNote, type ProjectSettingsPageProps, withProjectInfo } from './project-settings-page'

const COLUMNS: readonly DataTableColumn[] = [
  { key: 'role', heading: 'Role', width: 120 },
  { key: 'company', heading: 'Company', width: 220 },
  { key: 'people', heading: 'People', width: 240 },
]

/** A pick as the Contact dialog edits it: its role, company and people. */
type ContactDraft = Pick<ProjectContactPick, 'role' | 'companyId' | 'personIds'>

/** The company's name, or why there is none. */
const companyLabel = (
  directory: CompanyDirectoryDocument | null,
  company: DirectoryCompany | undefined,
) => company?.name ?? (directory ? 'Company not in the directory' : '…')

/** The picked people's names, in the directory's order. */
const peopleLabel = (company: DirectoryCompany | undefined, ids: readonly string[] = []) =>
  company
    ? company.people
        .filter((person) => ids.includes(person.id))
        .map((person) => person.name)
        .join(', ')
    : ''

export function ProjectContactsPage({
  project,
  edit,
}: Pick<ProjectSettingsPageProps, 'project' | 'edit'>) {
  const { library } = usePlatform()
  const orgId = useCloudDocumentsHost()?.status(project.documentId)?.orgId
  const { directory, createCompany, createPerson } = useCompanyDirectory(library, orgId)
  const refusal = useDirectoryEditRefusal()
  const picks = project.contacts ?? []
  const legacy = project.legacyContacts ?? []
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // The pick the Contact dialog edits: a new one (`id` null) or one of the project's.
  const [editing, setEditing] = useState<{ id: string | null; draft: ContactDraft } | null>(null)
  const index = picks.findIndex((pick) => pick.id === selectedId)
  const selected = index >= 0 ? picks[index] : null
  const noPick = selected ? undefined : 'Select a contact first.'
  // The role a new pick starts with: Client first, then GC, then Other.
  const newRole: ContactRole = !picks.some((pick) => pick.role === 'client')
    ? 'client'
    : !picks.some((pick) => pick.role === 'gc')
      ? 'gc'
      : 'other'
  const pickIds = picks.map((pick) => pick.id)
  /** Picks `movingIds` to `toIndex` of the new order (RO3): a drag, a key or the header's buttons. */
  const move = (movingIds: readonly string[], toIndex: number | null) => {
    if (toIndex === null) return
    const ids = reorderIds(pickIds, movingIds, toIndex)
    edit('Reorder contacts', (current) => reorderPicks(current, ids))
  }
  const moveSelected = (step: 'up' | 'down') =>
    selected && move([selected.id], stepToIndex(pickIds, [selected.id], step))
  const editPick = (pick: ProjectContactPick) =>
    setEditing({
      id: pick.id,
      draft: { role: pick.role, companyId: pick.companyId, personIds: pick.personIds },
    })
  const save = (id: string | null, draft: ContactDraft) => {
    const personIds = draft.personIds?.length ? draft.personIds : undefined
    // The project's client (its first Client pick) names `info.client`, as Project › General sets it.
    const client = clientPick(project)
    const name = directory && companyById(directory, draft.companyId)?.name
    if (draft.role === 'client' && name && (!client || client.id === id))
      edit('Set client', (current) => withProjectInfo(current, { client: name }))
    if (id) {
      edit('Change contact', (current) => updatePick(current, id, { ...draft, personIds }))
    } else {
      const made = crypto.randomUUID()
      edit('Add contact', (current) => addPick(current, { ...draft, personIds, id: made }))
      setSelectedId(made)
    }
    setEditing(null)
  }
  return (
    <>
      <PageNote>
        The companies on this job, from {PDF_ONLY ? 'the' : 'the workspace’s'} company directory,
        with their role here. A company’s people, email and phone are kept in the directory.
      </PageNote>
      <Section
        title="Contacts"
        secondary={picks.length ? String(picks.length) : undefined}
        collapsible={false}
        plainTitle
        className={SECTION_FLAT}
        actions={
          <div className="flex items-center">
            <IconButton
              size="icon-xs"
              label="Add contact"
              data-testid="project-add-contact"
              onClick={() => setEditing({ id: null, draft: { role: newRole, companyId: '' } })}
            >
              <Plus />
            </IconButton>
            <IconButton
              size="icon-xs"
              label="Edit contact"
              disabledReason={noPick}
              onClick={() => selected && editPick(selected)}
            >
              <Pencil />
            </IconButton>
            <IconButton
              size="icon-xs"
              label="Move up"
              disabledReason={noPick ?? (index === 0 ? 'The contact is first.' : undefined)}
              onClick={() => moveSelected('up')}
            >
              <ArrowUp />
            </IconButton>
            <IconButton
              size="icon-xs"
              label="Move down"
              disabledReason={
                noPick ?? (index === picks.length - 1 ? 'The contact is last.' : undefined)
              }
              onClick={() => moveSelected('down')}
            >
              <ArrowDown />
            </IconButton>
            <IconButton
              size="icon-xs"
              label="Remove contact"
              disabledReason={noPick}
              onClick={() => {
                if (!selected) return
                setSelectedId(null)
                edit('Remove contact', (current) => removePick(current, selected.id))
              }}
            >
              <Trash2 />
            </IconButton>
          </div>
        }
      >
        {picks.length === 0 ? (
          <EmptySection orientation="horizontal" title="No contacts yet. Add one with +." />
        ) : (
          <ReorderList
            ids={pickIds}
            onMove={move}
            onStart={(_movingIds, grabId) => setSelectedId(grabId)}
            renderGhost={(id) => {
              const pick = picks.find((each) => each.id === id)
              const company = directory && pick ? companyById(directory, pick.companyId) : undefined
              return (
                <DragCard key={id} icon={<Contact />} name={companyLabel(directory, company)} />
              )
            }}
          >
            <DataTable
              label="Contacts"
              data-testid="project-contacts"
              columns={COLUMNS}
              storageKey="auxx:project:contacts-table:column-widths"
              scrollClassName="max-h-[min(50vh,24rem)]"
            >
              <tbody>
                {picks.map((pick) => {
                  const company = directory ? companyById(directory, pick.companyId) : undefined
                  const chosen = pick.id === selectedId
                  const name = companyLabel(directory, company)
                  return (
                    <DataTableRow
                      key={pick.id}
                      selected={chosen}
                      data-project-contact={pick.id}
                      data-list-drag-row={pick.id}
                      className="group/tree-row"
                      onClick={() => setSelectedId(pick.id)}
                      onDoubleClick={() => editPick(pick)}
                    >
                      <DataTableRowLabel>
                        <div className="flex min-w-0 items-center">
                          <TreeRowGrip label={`Reorder ${name}`} />
                          <button
                            type="button"
                            className={cn(DATA_TABLE_CELL_CLASS, 'min-w-0 flex-1 ps-0.5')}
                            aria-pressed={chosen}
                            aria-label={`Select ${name}`}
                          >
                            <span className="truncate">{CONTACT_ROLE_LABELS[pick.role]}</span>
                          </button>
                        </div>
                      </DataTableRowLabel>
                      <DataTableCell>
                        <div className={DATA_TABLE_TEXT_CLASS}>
                          <span className="truncate">{name}</span>
                        </div>
                      </DataTableCell>
                      <DataTableCell>
                        <div className={DATA_TABLE_TEXT_CLASS} data-project-contact-people="">
                          <span className="truncate">{peopleLabel(company, pick.personIds)}</span>
                        </div>
                      </DataTableCell>
                      <DataTableFillerCell />
                    </DataTableRow>
                  )
                })}
              </tbody>
            </DataTable>
          </ReorderList>
        )}
      </Section>
      {legacy.length > 0 && (
        <PageNote data-testid="project-legacy-contacts">
          {legacy.length} contact{legacy.length === 1 ? '' : 's'} saved before the directory
          {legacy.length === 1 ? ' moves' : ' move'} into it when the project’s Home opens.
        </PageNote>
      )}
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        data-testid="project-edit-directory"
        onClick={() => openCompanyDirectory(null, orgId)}
      >
        <BookUser size={14} /> Edit directory…
      </Button>
      {editing && (
        <ContactDialog
          isNew={!editing.id}
          contact={editing.draft}
          directory={directory}
          refusal={refusal}
          onCreateCompany={createCompany}
          onCreatePerson={createPerson}
          onClose={() => setEditing(null)}
          onSave={(draft) => save(editing.id, draft)}
        />
      )}
    </>
  )
}

/**
 * The Contact dialog: a pick's role on the project, its company and the company's people on this
 * job, in a `FieldPanel`, with Cancel and OK; OK writes it through the page's draft `edit`.
 */
function ContactDialog({
  isNew,
  contact,
  directory,
  refusal,
  onCreateCompany,
  onCreatePerson,
  onClose,
  onSave,
}: {
  isNew: boolean
  contact: ContactDraft
  directory: CompanyDirectoryDocument | null
  /** Why the directory cannot be changed (a Viewer): no New company. */
  refusal: string | null
  onCreateCompany: (name: string) => Promise<DirectoryCompany | null>
  onCreatePerson: (companyId: string, name: string) => Promise<DirectoryPerson | null>
  onClose: () => void
  onSave: (contact: ContactDraft) => void
}) {
  const [draft, setDraft] = useState<ContactDraft>(contact)
  const company = directory && draft.companyId ? companyById(directory, draft.companyId) : undefined
  const missing = draft.companyId ? null : 'Choose a company.'
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={isNew ? 'New contact' : 'Edit contact'}
      description="The contact's role on this project, its company and the people of it on this job."
      size="md"
    >
      <div data-testid="project-contact-dialog" className="contents">
        <DocumentDialogBody>
          <FieldPanel {...settingsDialogFieldPanel}>
            <FieldPanelRow title="Role">
              <FieldInputAdapter
                kind="select"
                aria-label="Contact role"
                value={draft.role}
                onValueChange={(role) =>
                  setDraft((each) => ({ ...each, role: role as ContactRole }))
                }
              >
                {CONTACT_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {CONTACT_ROLE_LABELS[role]}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
            <FieldPanelRow title="Company" isRequired>
              <CompanyPicker
                look="field"
                aria-label="Contact company"
                className="w-full"
                directory={directory}
                people={false}
                value={draft.companyId ? { companyId: draft.companyId } : null}
                onCreateCompany={refusal ? undefined : onCreateCompany}
                onChange={({ companyId, personIds }) =>
                  setDraft((each) =>
                    companyId === each.companyId ? each : { ...each, companyId, personIds },
                  )
                }
              />
            </FieldPanelRow>
            <FieldPanelRow title="People">
              <PeoplePicker
                look="field"
                company={company}
                value={draft.personIds ?? []}
                disabled={!company}
                onCreatePerson={refusal ? undefined : onCreatePerson}
                onChange={(personIds) =>
                  setDraft((each) => ({
                    ...each,
                    personIds: personIds.length ? personIds : undefined,
                  }))
                }
              />
            </FieldPanelRow>
          </FieldPanel>
        </DocumentDialogBody>
        <DocumentDialogActions
          error={null}
          onCancel={onClose}
          submitLabel="OK"
          submitDisabled={!!missing}
          onSubmit={() => !missing && onSave(draft)}
        />
      </div>
    </DocumentDialog>
  )
}
