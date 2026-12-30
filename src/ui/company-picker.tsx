/**
 * The Company picker: a combobox of the Company directory's companies, with "New company…" adding
 * the typed name to the directory and picking it in one step (H26: Member role and above; the
 * directory is a document of its own, so it is saved at once, whatever draft the picker sits in),
 * and a second combobox of the chosen company's people (several may be on one job, H25). Disabled
 * for a Viewer (`src/cloud/organization-rules.ts`: viewers open, members edit). Project › Contacts
 * uses it, and the estimate's Bid to may (agent tools and the directory editor do not).
 * Design-free.
 *
 * `useCompanyDirectory` reads the library's one directory (created on first use), again when the
 * library changes (the directory editor's OK included: the library's own-write notice), and adds
 * companies to it. "Edit directory…" is the editor's `openCompanyDirectory`.
 */
import { ChevronDown, Plus, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  type CompanyDirectoryDocument,
  companyById,
  type DirectoryCompany,
  type DirectoryLibrary,
  type DirectoryPerson,
  addPerson,
  editCompanyDirectory,
  ensureCompany,
  findPersonByName,
} from '../directory'
import { useOrganizationRoles } from './cloud-document'
import { directoryEditRefusal } from './company-directory/company-directory-draft'
import { Button } from './components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  COMMAND_FOOTER_CLASS,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { toast } from './components/sonner'
import { cn } from './lib/utils'
import {
  RECORD_PICKER_LOOK_CLASS,
  RecordPicker,
  type RecordPickerFooter,
  type RecordPickerLook,
  type RecordPickerOption,
} from './record-picker'

// --- Reading and adding to the directory ---------------------------------------------------------

/** Why the directory cannot be changed here (a Viewer, H26), or null when it can. */
export const useDirectoryEditRefusal = (): string | null =>
  directoryEditRefusal(useOrganizationRoles())

export interface CompanyDirectoryState {
  /** The library's directory; null while it is read or when it cannot be. */
  directory: CompanyDirectoryDocument | null
  /**
   * The company named `name` (case-insensitive), added to the directory and saved when there is
   * none; null when it could not be saved (said in a toast).
   */
  createCompany(name: string): Promise<DirectoryCompany | null>
  /**
   * The person named `name` (case-insensitive) of company `companyId`, added to it and saved when
   * it has none; null when it could not be saved (said in a toast).
   */
  createPerson(companyId: string, name: string): Promise<DirectoryPerson | null>
}

/** A company's people picked by default: its only person, when it has exactly one. */
export const onlyPersonIds = (company: DirectoryCompany | undefined): string[] | undefined =>
  company?.people.length === 1 ? [company.people[0].id] : undefined

/** The library's Company directory, read again whenever the library changes. */
export function useCompanyDirectory(
  library:
    | (DirectoryLibrary & {
        subscribe?(listener: () => void): () => void
        subscribeOwnWrites?(listener: () => void): () => void
      })
    | null,
  /** The workspace of the project asking: its directory, not the default one (PW21). */
  orgId?: string | null,
): CompanyDirectoryState {
  const [directory, setDirectory] = useState<CompanyDirectoryDocument | null>(null)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    if (!library) return
    const bump = () => setGeneration((value) => value + 1)
    const offOther = library.subscribe?.(bump)
    const offOwn = library.subscribeOwnWrites?.(bump)
    return () => {
      offOther?.()
      offOwn?.()
    }
  }, [library])
  useEffect(() => {
    if (!library) return
    let current = true
    library.readDirectories(orgId).then(
      ([first]) => current && setDirectory(first ?? null),
      () => current && setDirectory(null),
    )
    return () => {
      current = false
    }
  }, [library, orgId, generation])
  const createCompany = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!library || !trimmed) return null
      try {
        const done = await editCompanyDirectory(
          library,
          (current) => {
            const ensured = ensureCompany(current, { name: trimmed })
            return { directory: ensured.directory, result: ensured.company }
          },
          orgId,
        )
        setDirectory(done.directory)
        return done.result ?? null
      } catch (error) {
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : 'The company could not be added to the directory.',
        )
        return null
      }
    },
    [library, orgId],
  )
  const createPerson = useCallback(
    async (companyId: string, name: string) => {
      const trimmed = name.trim()
      if (!library || !trimmed) return null
      try {
        const done = await editCompanyDirectory(
          library,
          (current) => {
            const company = companyById(current, companyId)
            const found = company && findPersonByName(company, trimmed)
            if (!company || found) return { directory: current, result: found }
            const added = addPerson(current, companyId, { name: trimmed })
            return { directory: added.directory, result: added.person ?? undefined }
          },
          orgId,
        )
        setDirectory(done.directory)
        return done.result ?? null
      } catch (error) {
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : 'The person could not be added to the directory.',
        )
        return null
      }
    },
    [library, orgId],
  )
  return { directory, createCompany, createPerson }
}

// --- The picker ----------------------------------------------------------------------------------

/** A company of the directory and, optionally, which of its people. */
export interface CompanyPick {
  companyId: string
  /** Present only with at least one. */
  personIds?: string[]
}

export interface CompanyPickerProps {
  directory: CompanyDirectoryDocument | null
  /** The pick; null: none yet. */
  value: CompanyPick | null
  onChange(value: CompanyPick): void
  /** "New company…": adds the typed name to the directory (`useCompanyDirectory`); absent: none. */
  onCreateCompany?(name: string): Promise<DirectoryCompany | null>
  /** "New person…" in the people combobox (`useCompanyDirectory`); absent: none. */
  onCreatePerson?(companyId: string, name: string): Promise<DirectoryPerson | null>
  /** Offer the chosen company's people too (default true). */
  people?: boolean
  /** Why the picker is disabled (a Viewer: `useDirectoryEditRefusal`); null or absent: enabled. */
  disabledReason?: string | null
  /** The company combobox's name ("Company"). */
  'aria-label'?: string
  /** `field` in a `FieldPanelRow`, `cell` (default) in a `DataTable` cell. */
  look?: Extract<RecordPickerLook, 'field' | 'cell'>
  /** The company combobox's text with none chosen. */
  placeholder?: string
  className?: string
}

/**
 * The company combobox and, beside it, the people of the chosen company. A company chosen with one
 * person comes with that person picked (`onlyPersonIds`).
 */
export function CompanyPicker({
  directory,
  value,
  onChange,
  onCreateCompany,
  onCreatePerson,
  people = true,
  disabledReason,
  'aria-label': label = 'Company',
  look = 'cell',
  placeholder = 'Choose a company…',
  className,
}: CompanyPickerProps) {
  const disabled = !!disabledReason
  const companies = directory?.companies ?? []
  const options = useMemo<RecordPickerOption[]>(() => {
    const list: RecordPickerOption[] = companies.map((company) => ({
      value: company.id,
      title: company.name,
      secondary: company.tags?.join(', '),
      keywords: company.people.map((person) => person.name),
    }))
    // A pick of a company the directory no longer has still shows (H23: readers show it missing).
    if (value && !companies.some((company) => company.id === value.companyId))
      list.unshift({
        value: value.companyId,
        title: directory ? 'Company not in the directory' : 'Company',
      })
    return list
  }, [companies, directory, value])
  const footer = onCreateCompany
    ? (query: string): RecordPickerFooter => {
        const name = query.trim()
        return {
          label: name ? `New company “${name}”` : 'New company… (type its name)',
          icon: <Plus className="size-3.5" />,
          disabled: !name || disabled,
          onSelect: (text) => {
            void onCreateCompany(text).then((company) => {
              if (company) onChange({ companyId: company.id })
            })
          },
        }
      }
    : undefined
  const company = value && directory ? companyById(directory, value.companyId) : undefined
  return (
    <div
      className={cn('flex min-w-0 items-center gap-1', className)}
      title={disabledReason ?? undefined}
      data-company-picker=""
    >
      <RecordPicker
        aria-label={label}
        look={look}
        className="min-w-0 flex-1"
        groups={[{ id: 'companies', options }]}
        value={value?.companyId ?? ''}
        onValueChange={(companyId) => {
          const personIds = onlyPersonIds(directory ? companyById(directory, companyId) : undefined)
          onChange({ companyId, ...(personIds && { personIds }) })
        }}
        placeholder={placeholder}
        searchPlaceholder="Search companies…"
        emptyText="No company by that name."
        footer={footer}
        disabled={disabled}
      />
      {people && (
        <PeoplePicker
          look={look}
          company={company}
          value={value?.personIds ?? []}
          disabled={disabled || !company}
          onCreatePerson={onCreatePerson}
          onChange={(personIds) =>
            value &&
            onChange({ companyId: value.companyId, ...(personIds.length && { personIds }) })
          }
        />
      )}
    </div>
  )
}

/**
 * Which of a company's people are on the job: a combobox of checkboxes, open while several are
 * picked, with "New person…" adding the typed name to the company and picking it (`onCreatePerson`).
 * `look` as `RecordPicker`'s: `field` in a `FieldPanelRow`, `cell` in a `DataTable`.
 */
export function PeoplePicker({
  company,
  value,
  onChange,
  onCreatePerson,
  disabled,
  look = 'cell',
  id,
}: {
  company: DirectoryCompany | undefined
  value: readonly string[]
  onChange(personIds: string[]): void
  /** "New person…": adds the typed name to the company (`useCompanyDirectory`); absent: none. */
  onCreatePerson?(companyId: string, name: string): Promise<DirectoryPerson | null>
  disabled?: boolean
  look?: Extract<RecordPickerLook, 'field' | 'cell'>
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const chosen = company ? company.people.filter((person) => value.includes(person.id)) : []
  const text = chosen.length ? chosen.map((person) => person.name).join(', ') : 'People…'
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={company ? `People of ${company.name}` : 'People'}
          variant="transparent"
          size="sm"
          id={id}
          disabled={disabled}
          className={cn(
            'min-w-0 flex-1 justify-start gap-1.5 text-xs font-normal',
            RECORD_PICKER_LOOK_CLASS[look],
          )}
        >
          <Users className="size-3.5 shrink-0 opacity-60" />
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-left',
              !chosen.length && 'text-muted-foreground',
            )}
          >
            {text}
          </span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput
            aria-label="Search people"
            placeholder="Search people…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList label="People">
            <CommandEmpty>
              {company?.people.length ? 'Nobody by that name.' : 'The company has no people yet.'}
            </CommandEmpty>
            {company?.people.map((person) => {
              const selected = value.includes(person.id)
              return (
                <CommandDetailItem
                  key={person.id}
                  value={`${person.name}\u0000${person.id}`}
                  title={person.name}
                  secondary={person.title}
                  selected={selected}
                  selectionMode="checkbox"
                  onSelect={() =>
                    onChange(
                      selected
                        ? value.filter((id) => id !== person.id)
                        : company.people
                            .map((each) => each.id)
                            .filter((id) => id === person.id || value.includes(id)),
                    )
                  }
                />
              )
            })}
          </CommandList>
          {onCreatePerson && company && (
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              <CommandItem
                forceMount
                value={'\u0000new-person'}
                disabled={!typed}
                onSelect={() => {
                  setOpen(false)
                  setQuery('')
                  void onCreatePerson(company.id, typed).then((person) => {
                    if (person && !value.includes(person.id)) onChange([...value, person.id])
                  })
                }}
              >
                <Plus className="size-3.5" />
                {typed ? `New person “${typed}”` : 'New person… (type their name)'}
              </CommandItem>
            </CommandGroup>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
