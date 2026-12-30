/**
 * The Company directory editor's draft: the companies as typed (texts untrimmed, the tags as one
 * comma-separated text), so a field keeps its spaces while it is typed in; OK applies the draft
 * (`appliedDirectory`) as one new revision, its texts trimmed and blank ones dropped as the
 * directory's edits drop them (`src/directory/edits.ts`). Pure.
 */
import {
  type CompanyDirectoryDocument,
  createDirectoryDocument,
  type DirectoryCompany,
  type DirectoryPerson,
  directoryDocumentErrors,
  nameKey,
  reviseDirectoryDocument,
} from '../../directory'

/** A company as the editor holds it: its tags as typed. */
export interface DraftCompany extends Omit<DirectoryCompany, 'tags'> {
  tagText: string
}

/** The text fields of a company the editor shows, in order. */
export const COMPANY_FIELDS = [
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'website', label: 'Website' },
  { key: 'address', label: 'Address' },
] as const satisfies readonly { key: keyof DirectoryCompany; label: string }[]

/** The columns of the people table, in order. */
export const PERSON_FIELDS = [
  { key: 'name', label: 'Name' },
  { key: 'title', label: 'Title' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
] as const satisfies readonly { key: keyof DirectoryPerson; label: string }[]

/** The directory's companies as a draft. */
export const draftOf = (directory: CompanyDirectoryDocument | null): DraftCompany[] =>
  (directory?.companies ?? []).map(({ tags, ...company }) => ({
    ...structuredClone(company),
    tagText: (tags ?? []).join(', '),
  }))

/** `record` with its texts trimmed and the blank ones dropped (a name stays, blank or not). */
function cleaned<T extends object>(record: T): T {
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (typeof value !== 'string') {
      if (value !== undefined) next[key] = value
      continue
    }
    const trimmed = value.trim()
    if (trimmed || key === 'name') next[key] = trimmed
  }
  return next as T
}

/** The draft's companies as the directory stores them. */
export function companiesOf(draft: readonly DraftCompany[]): DirectoryCompany[] {
  return draft.map(({ tagText, people, ...company }) => {
    const tags = [...new Set(tagText.split(',').map((tag) => tag.trim()))].filter(Boolean)
    const { id, name, ...fields } = cleaned(company)
    return {
      id,
      name,
      ...(tags.length && { tags }),
      ...fields,
      people: people.map((person) => cleaned(person)),
    }
  })
}

/** Whether the draft differs from the directory it was made from. */
export const draftChanged = (
  directory: CompanyDirectoryDocument | null,
  draft: readonly DraftCompany[],
): boolean => JSON.stringify(companiesOf(draft)) !== JSON.stringify(companiesOf(draftOf(directory)))

/** Why the draft cannot be applied, or null. */
export function draftInvalid(draft: readonly DraftCompany[]): string | null {
  for (const company of draft) {
    if (!company.name.trim()) return 'Every company needs a name.'
    if (company.people.some((person) => !person.name.trim()))
      return `Every person at ${company.name.trim()} needs a name.`
  }
  return null
}

/**
 * The directory OK saves: `directory` (a new one when there is none yet) with the draft's
 * companies, one new revision; or the reason it is refused.
 */
export function appliedDirectory(
  directory: CompanyDirectoryDocument | null,
  draft: readonly DraftCompany[],
): { directory: CompanyDirectoryDocument } | { refusal: string } {
  const invalid = draftInvalid(draft)
  if (invalid) return { refusal: invalid }
  const companies = companiesOf(draft)
  const next = directory
    ? reviseDirectoryDocument(directory, (each) => {
        each.companies = companies
      })
    : { ...createDirectoryDocument(), companies }
  const [error] = directoryDocumentErrors(next)
  return error ? { refusal: error } : { directory: next }
}

/** The companies whose name, tags or people's names contain `query` (case-insensitive). */
export function matchingCompanies(
  draft: readonly DraftCompany[],
  query: string,
): readonly DraftCompany[] {
  const key = nameKey(query)
  if (!key) return draft
  return draft.filter((company) =>
    [company.name, company.tagText, ...company.people.map((person) => person.name)].some((text) =>
      nameKey(text).includes(key),
    ),
  )
}

/** The directory's edits are for admins, owners and members; a viewer or estimator reads it (H23, PA13). */
export const DIRECTORY_VIEW_ONLY = 'Viewers and estimators cannot change the company directory.'

/**
 * Why the person cannot change the directory, or null: `roles` their roles in the organizations
 * they are signed in to (`useOrganizationRoles`); null without the cloud, where everyone edits.
 */
export const directoryEditRefusal = (roles: readonly string[] | null): string | null =>
  roles && roles.length > 0 && roles.every((role) => role === 'viewer' || role === 'estimator')
    ? DIRECTORY_VIEW_ONLY
    : null

/** A company that holds nothing but its name (no people, no other field filled): removed unasked. */
export const companyIsEmpty = (company: DraftCompany): boolean =>
  company.people.length === 0 &&
  !company.tagText.trim() &&
  ![...COMPANY_FIELDS.map(({ key }) => key), 'notes' as const].some((key) => company[key]?.trim())

/**
 * What the confirmation of removing `company` says goes with it: its people, and that the picks of
 * it elsewhere stay (projects and vendors are documents of their own, not read here).
 */
export function removeCompanyText(company: DraftCompany): string {
  const count = company.people.length
  const goes = count
    ? `The company and its ${count === 1 ? 'person leave' : `${count} people leave`}`
    : 'The company leaves'
  return `${goes} the directory when you click OK. Projects and vendors that picked it show it as missing.`
}
