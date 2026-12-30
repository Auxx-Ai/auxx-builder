/**
 * The Company directory editor: one dialog in the settings dialog's layout (`DialogSidebarPane`),
 * the companies on the left (search, New company), the selected company on the right as the
 * settings pages draw theirs: its fields in a `FieldPanel` (`settingsDialogFieldPanel`) and its
 * people in a `DataTable` under a flat People section, a row selected by a click, with Add, Edit
 * and Remove in the section's header; a person is made and changed in the Person dialog
 * (`PersonDialog`, also on a double-click). Remove company is the footer's destructive leading
 * action, asked first (`useConfirm`) unless the company holds nothing but its name. It edits a
 * draft (`company-directory-draft.ts`) that OK saves as one new revision of the library's directory
 * (OK and Cancel as the settings dialog's); Cancel, Escape and × drop it. Viewers of a cloud
 * organization read it only (`directoryEditRefusal`); outside the cloud everyone edits.
 *
 * `openCompanyDirectory(companyId?)` opens it from anywhere (the Project › Contacts page's "Edit
 * directory…"); `CompanyDirectoryDialogHost`, drawn once by the shell (`shell-frame.tsx`), shows it
 * over the platform's library.
 */
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  type CompanyDirectoryDocument,
  type DirectoryLibrary,
  type DirectoryPerson,
} from '../../directory'
import { usePlatformLibrary } from '../../platform/platform-context'
import { useOrganizationRoles } from '../cloud-document'
import { Button } from '../components/button'
import { IconButton } from '../components/icon-button'
import { EmptySection, Section, SECTION_FLAT } from '../components/section'
import { TooltipProvider } from '../components/tooltip'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableFillerCell,
  DataTableRow,
  DataTableRowLabel,
  type DataTableColumn,
} from '../data-table'
import {
  DialogSidebar,
  DialogSidebarPane,
  DialogSidebarSearch,
  DialogSidebarSelect,
} from '../dialog-sidebar'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from '../document-dialog-parts'
import { FieldInputAdapter } from '../field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../field-panel'
import { settingsDialogFieldPanel } from '../field-panel-presets'
import { useConfirm } from '../hooks/use-confirm'
import { PageNote } from '../project-settings-page'
import {
  appliedDirectory,
  COMPANY_FIELDS,
  companyIsEmpty,
  type DraftCompany,
  directoryEditRefusal,
  draftChanged,
  draftInvalid,
  draftOf,
  matchingCompanies,
  PERSON_FIELDS,
  removeCompanyText,
} from './company-directory-draft'

// --- Opening -------------------------------------------------------------------------------------

type DirectoryRequest =
  | { open: false }
  | { open: true; companyId: string | null; orgId: string | null; serial: number }

let request: DirectoryRequest = { open: false }
let serial = 0
const listeners = new Set<() => void>()
const setRequest = (next: DirectoryRequest) => {
  request = next
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => request

/** Opens the Company directory editor, on company `companyId` when given (else the first). */
export function openCompanyDirectory(companyId?: string | null, orgId?: string | null): void {
  setRequest({ open: true, companyId: companyId ?? null, orgId: orgId ?? null, serial: ++serial })
}

/** Closes the Company directory editor (its draft dropped). */
export function closeCompanyDirectory(): void {
  if (request.open) setRequest({ open: false })
}

/**
 * The editor over the platform's library, while `openCompanyDirectory` asks for it. Drawn once
 * (the shell's frame); nothing outside a `PlatformProvider`.
 */
export function CompanyDirectoryDialogHost() {
  const library = usePlatformLibrary()
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot)
  const refusal = directoryEditRefusal(useOrganizationRoles())
  if (!library || !shown.open) return null
  return (
    <CompanyDirectoryDialog
      key={shown.serial}
      library={library}
      companyId={shown.companyId}
      orgId={shown.orgId}
      readOnly={refusal}
      onClose={closeCompanyDirectory}
    />
  )
}

// --- The dialog ----------------------------------------------------------------------------------

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready' }

const companyName = (company: DraftCompany) => company.name.trim() || 'Untitled company'

/**
 * The editor of `library`'s directory: read when it opens (none yet: an empty one, made on OK),
 * saved on OK. `readOnly`: why nothing can be changed (a viewer), or null.
 */
export function CompanyDirectoryDialog({
  library,
  companyId = null,
  orgId = null,
  readOnly = null,
  onClose,
  onSaved,
}: {
  library: DirectoryLibrary
  /** The company selected first; null: the first. */
  companyId?: string | null
  /** The workspace whose directory opens (a project's, PW21); null: the default one. */
  orgId?: string | null
  readOnly?: string | null
  onClose: () => void
  /** After OK saved the directory. */
  onSaved?: (directory: CompanyDirectoryDocument) => void
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [original, setOriginal] = useState<CompanyDirectoryDocument | null>(null)
  const [draft, setDraft] = useState<DraftCompany[]>([])
  const [selected, setSelected] = useState<string | null>(companyId)
  const [query, setQuery] = useState('')
  // The company New company made: its page opens with the name field focused and selected.
  const [added, setAdded] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, ConfirmDialog] = useConfirm()

  useEffect(() => {
    let current = true
    library.readDirectories(orgId).then(
      ([first]) => {
        if (!current) return
        const directory = first ?? null
        setOriginal(directory)
        const companies = draftOf(directory)
        setDraft(companies)
        setSelected((id) =>
          id && companies.some((company) => company.id === id) ? id : (companies[0]?.id ?? null),
        )
        setLoaded({ state: 'ready' })
      },
      (thrown: unknown) =>
        current &&
        setLoaded({
          state: 'error',
          message: thrown instanceof Error ? thrown.message : String(thrown),
        }),
    )
    return () => {
      current = false
    }
  }, [library, orgId])

  // A changed draft takes the last refusal away.
  useEffect(() => setError(null), [draft])

  const editable = loaded.state === 'ready' && !readOnly
  const dirty = useMemo(() => draftChanged(original, draft), [original, draft])
  const invalid = editable ? draftInvalid(draft) : null
  const shownCompanies = matchingCompanies(draft, query)
  const company = draft.find((each) => each.id === selected) ?? null

  const changeCompany = (id: string, change: (company: DraftCompany) => DraftCompany) =>
    setDraft((companies) => companies.map((each) => (each.id === id ? change(each) : each)))

  const addCompany = () => {
    const id = crypto.randomUUID()
    setDraft((companies) => [...companies, { id, name: 'New company', tagText: '', people: [] }])
    setQuery('')
    setSelected(id)
    setAdded(id)
  }
  const removeCompany = async (removed: DraftCompany) => {
    if (!companyIsEmpty(removed)) {
      const sure = await confirm({
        title: `Remove ${companyName(removed)}?`,
        description: removeCompanyText(removed),
        confirmText: 'Remove company',
        destructive: true,
      })
      if (sure !== true) return
    }
    const index = draft.findIndex((each) => each.id === removed.id)
    const rest = draft.filter((each) => each.id !== removed.id)
    setDraft(rest)
    setSelected(rest[Math.min(index, rest.length - 1)]?.id ?? null)
  }

  const ok = async () => {
    if (!dirty) return onClose()
    const applied = appliedDirectory(original, draft)
    if ('refusal' in applied) return setError(applied.refusal)
    setBusy(true)
    try {
      const saved = await library.saveDirectory(applied.directory, original?.revisionId ?? null)
      onSaved?.(saved)
      onClose()
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : String(thrown))
    } finally {
      setBusy(false)
    }
  }

  const items = shownCompanies.map((each) => ({
    value: each.id,
    label: companyName(each),
    icon: <Building2 />,
    count: each.people.length || undefined,
    data: { 'data-directory-company': each.id } as const,
  }))
  const value = company?.id ?? ''
  const removeAction =
    company && editable ? (
      <Button
        variant="destructive"
        size="sm"
        data-testid="directory-remove-company"
        onClick={() => void removeCompany(company)}
      >
        Remove company
      </Button>
    ) : undefined

  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title="Company directory"
      description="The workspace's companies and their people, which projects and vendors pick from."
      size="3xl"
      dismissable={!busy}
    >
      <TooltipProvider>
        <div className="flex min-h-0 flex-col" data-testid="company-directory-dialog">
          <DialogSidebarPane
            resizeId="company-directory"
            className="h-[min(70vh,34rem)]"
            sidebar={
              <>
                <DialogSidebarSearch
                  label="Search companies"
                  placeholder="Search companies…"
                  value={query}
                  testId="directory-search"
                  onChange={setQuery}
                />
                <DialogSidebar
                  aria-label="Companies"
                  items={items}
                  value={value}
                  onValueChange={(id) => {
                    setSelected(id)
                    setAdded(null)
                  }}
                  addAction={
                    editable
                      ? {
                          label: 'New company',
                          onClick: addCompany,
                          data: { 'data-testid': 'directory-new-company' },
                        }
                      : undefined
                  }
                  footer={
                    !items.length && query.trim() ? (
                      <p className="px-3 pb-2 text-xs text-muted-foreground">No match.</p>
                    ) : undefined
                  }
                />
              </>
            }
            narrowSidebar={
              <DialogSidebarSelect
                aria-label="Companies"
                items={items}
                value={value}
                onValueChange={(id) => {
                  setSelected(id)
                  setAdded(null)
                }}
              />
            }
            header={
              <span className="truncate font-medium">
                {company ? companyName(company) : 'Company directory'}
              </span>
            }
            contentClassName="flex flex-col gap-3 px-3 py-2"
          >
            {readOnly && <PageNote>{readOnly}</PageNote>}
            {loaded.state === 'loading' && <PageNote>Reading the directory…</PageNote>}
            {loaded.state === 'error' && (
              <p role="alert" className="error m-0 text-xs">
                {loaded.message}
              </p>
            )}
            {loaded.state === 'ready' && !company && (
              <PageNote>
                {draft.length
                  ? 'No company matches the search.'
                  : editable
                    ? 'No companies yet. Add one with New company.'
                    : 'No companies yet.'}
              </PageNote>
            )}
            {company && (
              <CompanyPage
                key={company.id}
                company={company}
                focusName={company.id === added}
                disabled={!editable}
                onChange={(change) => changeCompany(company.id, change)}
              />
            )}
          </DialogSidebarPane>
          {editable ? (
            <DocumentDialogActions
              error={error ?? invalid}
              leadingAction={removeAction}
              onCancel={onClose}
              submitLabel="OK"
              submitDisabled={!!invalid}
              busy={busy}
              onSubmit={() => void ok()}
            />
          ) : (
            <DocumentDialogActions onCancel={onClose} />
          )}
          <ConfirmDialog />
        </div>
      </TooltipProvider>
    </DocumentDialog>
  )
}

const PEOPLE_COLUMNS: readonly DataTableColumn[] = PERSON_FIELDS.map(({ key, label }) => ({
  key,
  heading: label,
  width: key === 'email' ? 200 : 150,
}))

/** The person the Person dialog edits: a new one (`null` id) or one of the company's. */
type PersonEdit = { person: DirectoryPerson; isNew: boolean }

/**
 * The selected company: its fields in the page's `FieldPanel`, then its people in a `DataTable`
 * (a click selects a row, a double-click edits it; Add, Edit and Remove in the section header).
 */
function CompanyPage({
  company,
  focusName = false,
  disabled,
  onChange,
}: {
  company: DraftCompany
  /** A company just made: its name field takes the focus, the text selected to type over. */
  focusName?: boolean
  disabled: boolean
  onChange: (change: (company: DraftCompany) => DraftCompany) => void
}) {
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null)
  const [editing, setEditing] = useState<PersonEdit | null>(null)
  const person = company.people.find((each) => each.id === selectedPerson) ?? null
  const field = (id: string) => `directory-company-${id}`
  const text = (key: 'name' | 'tagText' | 'notes' | (typeof COMPANY_FIELDS)[number]['key']) => ({
    id: field(key),
    value: company[key] ?? '',
    disabled,
    onChange: (event: { target: { value: string } }) =>
      onChange((each) => ({ ...each, [key]: event.target.value })),
  })
  const edit = (id: string) => {
    const found = company.people.find((each) => each.id === id)
    if (found && !disabled) setEditing({ person: found, isNew: false })
  }
  const savePerson = (saved: DirectoryPerson) =>
    onChange((each) => ({
      ...each,
      people: each.people.some((other) => other.id === saved.id)
        ? each.people.map((other) => (other.id === saved.id ? saved : other))
        : [...each.people, saved],
    }))
  const noPerson = disabled ? undefined : person ? undefined : 'Select a person first.'
  return (
    <>
      <Section title="Company" collapsible={false} plainTitle className={SECTION_FLAT}>
        <FieldPanel {...settingsDialogFieldPanel} data-testid="directory-company-fields">
          <FieldPanelRow
            title="Name"
            error={company.name.trim() ? null : 'A company needs a name.'}
          >
            <FieldInputAdapter
              aria-label="Company name"
              aria-invalid={!company.name.trim() || undefined}
              autoFocus={focusName}
              onFocus={focusName ? (event) => event.currentTarget.select() : undefined}
              {...text('name')}
            />
          </FieldPanelRow>
          <FieldPanelRow
            title="Tags"
            description="Separated by commas: GC, Sub, Supplier, Architect."
          >
            <FieldInputAdapter
              aria-label="Company tags"
              placeholder="GC, Sub, Supplier, Architect"
              {...text('tagText')}
            />
          </FieldPanelRow>
          {COMPANY_FIELDS.map(({ key, label }) => (
            <FieldPanelRow key={key} title={label}>
              <FieldInputAdapter aria-label={`Company ${label.toLowerCase()}`} {...text(key)} />
            </FieldPanelRow>
          ))}
          <FieldPanelRow title="Notes">
            <FieldInputAdapter aria-label="Company notes" {...text('notes')} />
          </FieldPanelRow>
        </FieldPanel>
      </Section>
      <Section
        title="People"
        secondary={company.people.length ? String(company.people.length) : undefined}
        collapsible={false}
        plainTitle
        className={SECTION_FLAT}
        actions={
          disabled ? undefined : (
            <div className="flex items-center">
              <IconButton
                size="icon-xs"
                label="Add person"
                data-testid="directory-add-person"
                onClick={() =>
                  setEditing({ person: { id: crypto.randomUUID(), name: '' }, isNew: true })
                }
              >
                <Plus />
              </IconButton>
              <IconButton
                size="icon-xs"
                label="Edit person"
                disabledReason={noPerson}
                onClick={() => person && edit(person.id)}
              >
                <Pencil />
              </IconButton>
              <IconButton
                size="icon-xs"
                label="Remove person"
                disabledReason={noPerson}
                onClick={() => {
                  if (!person) return
                  setSelectedPerson(null)
                  onChange((each) => ({
                    ...each,
                    people: each.people.filter((other) => other.id !== person.id),
                  }))
                }}
              >
                <Trash2 />
              </IconButton>
            </div>
          )
        }
      >
        {company.people.length === 0 ? (
          <EmptySection
            orientation="horizontal"
            title={disabled ? 'No people at this company.' : 'No people yet. Add one with +.'}
          />
        ) : (
          <DataTable
            label={`People of ${companyName(company)}`}
            data-testid="directory-people"
            columns={PEOPLE_COLUMNS}
            storageKey="auxx:company-directory:people-table:column-widths"
            scrollClassName="max-h-[min(40vh,18rem)]"
          >
            <tbody>
              {company.people.map((each) => {
                const chosen = each.id === selectedPerson
                return (
                  <DataTableRow
                    key={each.id}
                    selected={chosen}
                    data-directory-person={each.id}
                    onClick={() => setSelectedPerson(each.id)}
                    onDoubleClick={() => edit(each.id)}
                  >
                    <DataTableRowLabel>
                      <button
                        type="button"
                        className={DATA_TABLE_CELL_CLASS}
                        aria-pressed={chosen}
                        aria-label={`Select ${each.name.trim() || 'person'}`}
                      >
                        <span className="truncate">{each.name.trim() || '(no name)'}</span>
                      </button>
                    </DataTableRowLabel>
                    {PERSON_FIELDS.slice(1).map(({ key }) => (
                      <DataTableCell key={key}>
                        <div className={DATA_TABLE_TEXT_CLASS}>
                          <span className="truncate">{each[key]}</span>
                        </div>
                      </DataTableCell>
                    ))}
                    <DataTableFillerCell />
                  </DataTableRow>
                )
              })}
            </tbody>
          </DataTable>
        )}
      </Section>
      {editing && (
        <PersonDialog
          person={editing.person}
          isNew={editing.isNew}
          companyName={companyName(company)}
          onClose={() => setEditing(null)}
          onSave={(saved) => {
            savePerson(saved)
            setSelectedPerson(saved.id)
            setEditing(null)
          }}
        />
      )}
    </>
  )
}

/**
 * The Person dialog: a new person of the company or one of its people, in a `FieldPanel` (Name,
 * Title, Email, Phone), with Cancel and OK; OK writes it into the directory's draft (the directory
 * dialog's own OK saves it). A person needs a name.
 */
export function PersonDialog({
  person,
  isNew,
  companyName: company,
  onClose,
  onSave,
}: {
  person: DirectoryPerson
  isNew: boolean
  companyName: string
  onClose: () => void
  onSave: (person: DirectoryPerson) => void
}) {
  const [draft, setDraft] = useState<DirectoryPerson>(() => structuredClone(person))
  const [tried, setTried] = useState(false)
  const refusal = draft.name.trim() ? null : 'A person needs a name.'
  const submit = () => {
    setTried(true)
    if (refusal) return
    const next: DirectoryPerson = { id: draft.id, name: draft.name.trim() }
    for (const { key } of PERSON_FIELDS.slice(1)) {
      const text = draft[key]?.trim()
      if (text) next[key] = text
    }
    onSave(next)
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={isNew ? 'New person' : 'Edit person'}
      description={`A person at ${company}: name, title, email and phone.`}
      crumbs={[{ label: company }, { label: isNew ? 'New person' : person.name || 'Person' }]}
      size="md"
    >
      <div data-testid="directory-person-dialog" className="contents">
        <DocumentDialogBody>
          <FieldPanel {...settingsDialogFieldPanel}>
            {PERSON_FIELDS.map(({ key, label }) => (
              <FieldPanelRow
                key={key}
                title={label}
                isRequired={key === 'name'}
                error={key === 'name' && tried ? refusal : null}
              >
                <FieldInputAdapter
                  aria-label={`Person ${label.toLowerCase()}`}
                  autoFocus={key === 'name'}
                  value={draft[key] ?? ''}
                  onChange={(event) => setDraft((each) => ({ ...each, [key]: event.target.value }))}
                />
              </FieldPanelRow>
            ))}
          </FieldPanel>
        </DocumentDialogBody>
        <DocumentDialogActions
          onCancel={onClose}
          submitLabel="OK"
          submitDisabled={!!refusal}
          onSubmit={submit}
        />
      </div>
    </DocumentDialog>
  )
}
