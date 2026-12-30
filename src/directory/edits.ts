/**
 * Edits of the Company directory: pure, each one new revision (`reviseDirectoryDocument`),
 * returning the same directory when nothing changes (as `src/persistence/project-records.ts`). A
 * record added without an id gets a new one; the edits do not validate (the library refuses an
 * invalid directory on save). Names match case-insensitively with spaces collapsed (`sameName`),
 * the dedupe of "New company…" and of the migrations of project and vendor contacts.
 */
import {
  type CompanyDirectoryDocument,
  type DirectoryCompany,
  type DirectoryPerson,
  reviseDirectoryDocument,
} from './document'

/** A person to add: its id optional (a new one when absent). */
export type NewDirectoryPerson = Omit<DirectoryPerson, 'id'> & { id?: string }
/** A company to add: its id optional, its people optional (none when absent). */
export type NewDirectoryCompany = Omit<DirectoryCompany, 'id' | 'people'> & {
  id?: string
  people?: NewDirectoryPerson[]
}
/** A change of a company: the fields given replace its own; a field given as `undefined` goes. */
export type DirectoryCompanyPatch = {
  [K in Exclude<keyof DirectoryCompany, 'id' | 'people'>]?: DirectoryCompany[K] | undefined
}
/** A change of a person: the fields given replace its own; a field given as `undefined` goes. */
export type DirectoryPersonPatch = {
  [K in Exclude<keyof DirectoryPerson, 'id'>]?: DirectoryPerson[K] | undefined
}

/** A name as names are compared: trimmed, spaces collapsed, lower case. */
export const nameKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase()
/** Whether two names are the same company's or person's (case-insensitive). */
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b)

/** The company `id` of the directory. */
export const companyById = (
  directory: Pick<CompanyDirectoryDocument, 'companies'>,
  id: string,
): DirectoryCompany | undefined => directory.companies.find((company) => company.id === id)

/** The person `id` of `company`. */
export const personById = (
  company: Pick<DirectoryCompany, 'people'>,
  id: string,
): DirectoryPerson | undefined => company.people.find((person) => person.id === id)

/** The first company named `name` (case-insensitive), for dedupe. */
export const findCompanyByName = (
  directory: Pick<CompanyDirectoryDocument, 'companies'>,
  name: string,
): DirectoryCompany | undefined =>
  directory.companies.find((company) => sameName(company.name, name))

/** The first person of `company` named `name` (case-insensitive), for dedupe. */
export const findPersonByName = (
  company: Pick<DirectoryCompany, 'people'>,
  name: string,
): DirectoryPerson | undefined => company.people.find((person) => sameName(person.name, name))

/** `record` with blank texts and empty tag lists dropped and names trimmed. */
function clean<T extends object>(record: T): T {
  const next = { ...record } as Record<string, unknown>
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) delete next[key]
    else if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) next[key] = trimmed
      else if (key !== 'name') delete next[key]
    } else if (key === 'tags' && Array.isArray(value)) {
      const tags = [...new Set(value.map((tag: string) => tag.trim()).filter(Boolean))]
      if (tags.length) next[key] = tags
      else delete next[key]
    }
  }
  return next as T
}

const newPerson = (person: NewDirectoryPerson): DirectoryPerson =>
  clean({ ...person, id: person.id ?? crypto.randomUUID() })

const newCompany = (company: NewDirectoryCompany): DirectoryCompany => {
  const { people, ...fields } = company
  return {
    ...clean({ ...fields, id: company.id ?? crypto.randomUUID() }),
    people: (people ?? []).map(newPerson),
  }
}

/** `record` with `patch` applied (the id kept); `undefined` and blank fields go. */
function patched<T extends { id: string }>(record: T, patch: object): T {
  const next = { ...record } as Record<string, unknown>
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'id' || field === 'people') continue
    if (value === undefined) delete next[field]
    else next[field] = value
  }
  return clean(next as T)
}

// --- Companies -----------------------------------------------------------------------------------

/** The directory with `company` added after the others, and the company as added. */
export function addCompany(
  directory: CompanyDirectoryDocument,
  company: NewDirectoryCompany,
): { directory: CompanyDirectoryDocument; company: DirectoryCompany } {
  const added = newCompany(company)
  return {
    directory: reviseDirectoryDocument(directory, (draft) => {
      draft.companies.push(structuredClone(added))
    }),
    company: added,
  }
}

/**
 * The company named `company.name` (case-insensitive), or one added with `company`'s fields: the
 * directory (the same when found) and the company. A found company keeps its own fields.
 */
export function ensureCompany(
  directory: CompanyDirectoryDocument,
  company: NewDirectoryCompany,
): { directory: CompanyDirectoryDocument; company: DirectoryCompany; added: boolean } {
  const found = findCompanyByName(directory, company.name)
  if (found) return { directory, company: found, added: false }
  return { ...addCompany(directory, company), added: true }
}

/** The directory with company `id` changed by `patch` (not its people). */
export function updateCompany(
  directory: CompanyDirectoryDocument,
  id: string,
  patch: DirectoryCompanyPatch,
): CompanyDirectoryDocument {
  const index = directory.companies.findIndex((company) => company.id === id)
  if (index < 0) return directory
  const next = patched(directory.companies[index], patch)
  if (JSON.stringify(next) === JSON.stringify(directory.companies[index])) return directory
  return reviseDirectoryDocument(directory, (draft) => {
    draft.companies[index] = next
  })
}

/** The directory without company `id` (picks and vendor links to it are left dangling). */
export function removeCompany(
  directory: CompanyDirectoryDocument,
  id: string,
): CompanyDirectoryDocument {
  if (!companyById(directory, id)) return directory
  return reviseDirectoryDocument(directory, (draft) => {
    draft.companies = draft.companies.filter((company) => company.id !== id)
  })
}

// --- People --------------------------------------------------------------------------------------

/**
 * The directory with `person` added to company `companyId` after its others, and the person as
 * added; the same directory and `null` when the directory has no such company.
 */
export function addPerson(
  directory: CompanyDirectoryDocument,
  companyId: string,
  person: NewDirectoryPerson,
): { directory: CompanyDirectoryDocument; person: DirectoryPerson | null } {
  const index = directory.companies.findIndex((company) => company.id === companyId)
  if (index < 0) return { directory, person: null }
  const added = newPerson(person)
  return {
    directory: reviseDirectoryDocument(directory, (draft) => {
      draft.companies[index].people.push(structuredClone(added))
    }),
    person: added,
  }
}

/** The directory with person `personId` of company `companyId` changed by `patch`. */
export function updatePerson(
  directory: CompanyDirectoryDocument,
  companyId: string,
  personId: string,
  patch: DirectoryPersonPatch,
): CompanyDirectoryDocument {
  const companyIndex = directory.companies.findIndex((company) => company.id === companyId)
  if (companyIndex < 0) return directory
  const people = directory.companies[companyIndex].people
  const index = people.findIndex((person) => person.id === personId)
  if (index < 0) return directory
  const next = patched(people[index], patch)
  if (JSON.stringify(next) === JSON.stringify(people[index])) return directory
  return reviseDirectoryDocument(directory, (draft) => {
    draft.companies[companyIndex].people[index] = next
  })
}

/** The directory without person `personId` of company `companyId`. */
export function removePerson(
  directory: CompanyDirectoryDocument,
  companyId: string,
  personId: string,
): CompanyDirectoryDocument {
  const company = companyById(directory, companyId)
  if (!company || !personById(company, personId)) return directory
  return reviseDirectoryDocument(directory, (draft) => {
    const target = draft.companies.find((each) => each.id === companyId)!
    target.people = target.people.filter((person) => person.id !== personId)
  })
}

// --- Legacy contacts (the migrations) ------------------------------------------------------------

/** A contact as projects (schema 14) and cost book vendors (schema 10) kept their own. */
export interface LegacyContact {
  company: string
  person?: string
  email?: string
  phone?: string
}

/** Where a legacy contact went: its company and, when it named one, its person. */
export interface LegacyContactLink {
  companyId: string
  personId?: string
}

/** `record` with `contact`'s email and phone where its own are empty. */
const filledIn = <T extends { email?: string; phone?: string }>(
  record: T,
  contact: LegacyContact,
) =>
  clean({
    ...record,
    ...(!record.email && contact.email?.trim() && { email: contact.email }),
    ...(!record.phone && contact.phone?.trim() && { phone: contact.phone }),
  })

/**
 * The directory with `contacts` merged in, in one revision (the same directory when every one is
 * there already), and one link per contact in their order (null for one without a company name).
 * A company is found by name or added; a person likewise within it. A contact's email and phone
 * fill its person's empty ones, or its company's when it names no person; never replace them.
 * Idempotent: merging the same contacts again changes nothing.
 */
export function mergeLegacyContacts(
  directory: CompanyDirectoryDocument,
  contacts: readonly LegacyContact[],
  now = new Date(),
): { directory: CompanyDirectoryDocument; links: (LegacyContactLink | null)[] } {
  const draft = structuredClone(directory)
  const links: (LegacyContactLink | null)[] = []
  for (const contact of contacts) {
    const name = contact.company.trim()
    if (!name) {
      links.push(null)
      continue
    }
    let company = findCompanyByName(draft, name)
    if (!company) {
      company = newCompany({ name })
      draft.companies.push(company)
    }
    const personName = contact.person?.trim()
    if (!personName) {
      Object.assign(company, filledIn(company, contact))
      links.push({ companyId: company.id })
      continue
    }
    let person = findPersonByName(company, personName)
    if (!person) {
      person = newPerson({ name: personName, email: contact.email, phone: contact.phone })
      company.people.push(person)
    } else Object.assign(person, filledIn(person, contact))
    links.push({ companyId: company.id, personId: person.id })
  }
  if (JSON.stringify(draft.companies) === JSON.stringify(directory.companies))
    return { directory, links }
  return {
    directory: reviseDirectoryDocument(
      directory,
      (next) => {
        next.companies = draft.companies
      },
      now,
    ),
    links,
  }
}

// --- Merging a device's directory into an organization's --------------------------------

/** Where a merged company landed: its id in the directory it joined, and its people's. */
interface MergedCompany {
  companyId: string
  people: Map<string, string>
}

/**
 * `source` merged into `draft`, in place: found by name, its empty fields filled and the people it
 * lacks (by name) added; not found, added whole. Ids are kept where free; a found company keeps its
 * own id.
 */
function mergeCompanyInto(
  draft: CompanyDirectoryDocument,
  source: DirectoryCompany,
): MergedCompany {
  const found = findCompanyByName(draft, source.name)
  const people = new Map<string, string>()
  if (!found) {
    const added = structuredClone(source)
    if (draft.companies.some((company) => company.id === added.id)) added.id = crypto.randomUUID()
    draft.companies.push(added)
    for (const person of added.people) people.set(person.id, person.id)
    return { companyId: added.id, people }
  }
  const { people: sourcePeople, ...fields } = source
  for (const [field, value] of Object.entries(fields) as [keyof typeof fields, unknown][])
    if (field !== 'id' && field !== 'name' && found[field] === undefined)
      (found as unknown as Record<string, unknown>)[field] = structuredClone(value)
  for (const person of sourcePeople) {
    const same = findPersonByName(found, person.name)
    if (same) {
      people.set(person.id, same.id)
      continue
    }
    const added = structuredClone(person)
    if (found.people.some((each) => each.id === added.id)) added.id = crypto.randomUUID()
    found.people.push(added)
    people.set(person.id, added.id)
  }
  return { companyId: found.id, people }
}

/** `into` with `companies` as `draft` holds them, in one revision; `into` when nothing changed. */
function revisedWith(
  into: CompanyDirectoryDocument,
  draft: CompanyDirectoryDocument,
  now: Date,
): CompanyDirectoryDocument {
  if (JSON.stringify(draft.companies) === JSON.stringify(into.companies)) return into
  return reviseDirectoryDocument(
    into,
    (next) => {
      next.companies = draft.companies
    },
    now,
  )
}

/**
 * `into` with the companies of `from` merged in, in one revision (the same directory when every
 * one is there already): the first sign-in brings the device's directory into the organization's
 * (H23). A company is found by name, its empty fields filled from `from`'s and the people it lacks
 * (by name) added; a company not found is added whole. Ids are kept where free, so the device's
 * project picks and vendor links still find what was added; a found company keeps its own id.
 */
export function mergeDirectories(
  into: CompanyDirectoryDocument,
  from: Pick<CompanyDirectoryDocument, 'companies'>,
  now = new Date(),
): CompanyDirectoryDocument {
  const draft = structuredClone(into)
  for (const source of from.companies) mergeCompanyInto(draft, source)
  return revisedWith(into, draft, now)
}

/**
 * `companies` of another directory merged into `into` as `mergeDirectories` does (a project's picks
 * moving with it), and where each landed by its id there.
 */
export function carryCompanies(
  into: CompanyDirectoryDocument,
  companies: readonly DirectoryCompany[],
  now = new Date(),
): { directory: CompanyDirectoryDocument; landed: ReadonlyMap<string, MergedCompany> } {
  const draft = structuredClone(into)
  const landed = new Map<string, MergedCompany>()
  for (const source of companies) landed.set(source.id, mergeCompanyInto(draft, source))
  return { directory: revisedWith(into, draft, now), landed }
}
