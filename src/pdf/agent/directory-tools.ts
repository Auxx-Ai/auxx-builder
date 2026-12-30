/**
 * The Company directory as agent tools: `list_companies` lists and searches the organization's
 * companies with their people, `get_company` reads one, `edit_company` adds or changes a company
 * and adds or changes its people (the edits of `src/directory/edits.ts`, the ones the directory
 * page makes). A directory edit is saved at once, not a project step: `undo { scope: "project" }`
 * does not undo it. `list_project_contacts` lists a project's picks with their companies and people
 * resolved; `edit_project_contacts` (`./project-record-tools.ts`) adds, changes and removes them,
 * `set_bid_to` (the Estimator) names the GC pick a bid goes to.
 *
 * Library tools as the project record tools: `documentKind: 'any'`, registered app-wide with the
 * PDF read tools (`./read-entry.ts`) over the library's directory. Headless, the PDF binding
 * registers them over the runner's library (`headlessDirectory`): the directory is read from its
 * stored body and never saved (the runner lends no directory save).
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { listPage, pagingInput } from '../../agent/core/paging'
import type { HeadlessLibrary } from '../../agent/core/headless'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { APP_NAME, fullAppText } from '../../config/app-edition'
import {
  addCompany,
  addPerson,
  type CompanyDirectoryDocument,
  companyById,
  createDirectoryDocument,
  type DirectoryCompany,
  type DirectoryLibrary,
  editCompanyDirectory,
  findCompanyByName,
  findPersonByName,
  nameKey,
  personById,
  readDirectoryDocument,
  updateCompany,
  updatePerson,
} from '../../directory'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectRecordToolDeps } from './project-record-tools'
import { setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'

/** The library's directory, or null when it has none yet (a read creates nothing). */
export async function readDirectory(
  library: DirectoryLibrary,
): Promise<CompanyDirectoryDocument | null> {
  const [first] = await library.readDirectories()
  return first ?? null
}

const NO_DIRECTORY = 'The Company directory cannot be reached here.'
/** Why a headless run does not save the directory. */
export const HEADLESS_DIRECTORY_SAVE = `This run reads the Company directory but cannot save it: open ${APP_NAME} to change it.`

/** An optional text field: a string sets it, null clears it. */
const clearable = () => z.string().trim().min(1).nullable().optional()

/** `patch` with null values as `undefined` (the directory edits remove a field given as undefined). */
function patchOf<T extends Record<string, unknown>>(patch: T): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch))
    if (value !== undefined) out[key] = value === null ? undefined : value
  return out
}

/** A company as the tools give it; `brief` leaves out its notes and address. */
const companyOut = (company: DirectoryCompany, brief = false) => {
  const { people, notes, address, ...rest } = company
  return {
    ...rest,
    ...(!brief && address && { address }),
    ...(!brief && notes && { notes }),
    people: people.map(({ notes: personNotes, ...person }) => ({
      ...person,
      ...(!brief && personNotes && { notes: personNotes }),
    })),
  }
}

/** Whether `company` matches `query` by its name, a tag or a person's name (case-insensitive). */
const matches = (company: DirectoryCompany, query: string) => {
  const wanted = nameKey(query)
  return [company.name, ...(company.tags ?? []), ...company.people.map((person) => person.name)]
    .map(nameKey)
    .some((text) => text.includes(wanted))
}

// ── list_companies ───────────────────────────────────────────────────────────────────────────────

const listCompanies = (directory: DirectoryLibrary | undefined) =>
  setTool({
    name: 'list_companies',
    title: 'List companies',
    description:
      'The workspace’s Company directory (H23): its companies (name, tags such as GC, Sub, Supplier, Architect, phone, email, website) with their people (name, title, email, phone), in directory order. "query" searches company names, tags and people’s names; "tag" keeps companies with that tag. Projects pick companies from it (list_project_contacts, edit_project_contacts).',
    effect: 'read',
    input: z.strictObject({
      query: z.string().trim().min(1).optional(),
      tag: z.string().trim().min(1).optional(),
      ...pagingInput(100, 500),
    }),
    async run(_host, input) {
      if (!directory) return agentRefusal(NO_DIRECTORY)
      const read = await readDirectory(directory)
      const all = (read?.companies ?? []).filter(
        (company) =>
          (!input.query || matches(company, input.query)) &&
          (!input.tag || company.tags?.some((tag) => nameKey(tag) === nameKey(input.tag!))),
      )
      const paged = listPage(all, input, 'list_companies')
      if (typeof paged === 'string') return agentRefusal(paged)
      return agentOk({
        directoryId: read?.documentId ?? null,
        companies: paged.rows.map((company) => companyOut(company, true)),
        ...paged.page,
        // `more`, the count left, kept one release beside `truncated` and `nextCursor` (AT2).
        ...(paged.page.truncated && { more: all.length - paged.rows.length }),
      })
    },
  })

// ── get_company ──────────────────────────────────────────────────────────────────────────────────

const getCompany = (directory: DirectoryLibrary | undefined) =>
  setTool({
    name: 'get_company',
    title: 'Get company',
    description:
      'One company of the Company directory by companyId (or its name): all its fields and its people with theirs.',
    effect: 'read',
    input: z.strictObject({
      companyId: z.string().min(1).optional(),
      name: z.string().trim().min(1).optional(),
    }),
    async run(_host, input) {
      if (!directory) return agentRefusal(NO_DIRECTORY)
      if (!input.companyId === !input.name) return agentRefusal('Give companyId or name.')
      const read = await readDirectory(directory)
      const company =
        read &&
        (input.companyId
          ? companyById(read, input.companyId)
          : findCompanyByName(read, input.name!))
      if (!company)
        return agentRefusal(
          `The Company directory has no company ${input.companyId ?? `“${input.name}”`} (list_companies).`,
        )
      return agentOk({ company: companyOut(company) })
    },
  })

// ── edit_company ─────────────────────────────────────────────────────────────────────────────────

const editCompany = (directory: DirectoryLibrary | undefined) =>
  setTool({
    name: 'edit_company',
    title: 'Edit company',
    description:
      'Adds a company to the Company directory (no id; name needed, refused when a company of that name exists) or changes one (id; fields given replace its own, null clears one, tags replace the list), and adds or changes its people (a person with an id is changed, otherwise added; name needed, refused when the company has a person of that name). Saved to the directory at once (not a project step: undo with scope project does not undo it). dryRun previews.',
    effect: 'edit',
    input: z.strictObject({
      id: z.string().min(1).optional().describe('Absent: a new company.'),
      name: z.string().trim().min(1).optional(),
      tags: z.array(z.string().trim().min(1)).max(20).nullable().optional(),
      address: clearable(),
      phone: clearable(),
      email: clearable(),
      website: clearable(),
      notes: clearable(),
      people: z
        .array(
          z.strictObject({
            id: z.string().min(1).optional(),
            name: z.string().trim().min(1).optional().describe('Needed for a new person.'),
            title: clearable(),
            email: clearable(),
            phone: clearable(),
            notes: clearable(),
          }),
        )
        .min(1)
        .max(AGENT_LIMITS.maxRecordsPerEdit)
        .optional(),
      dryRun: dryRunField,
    }),
    async run(_host, input) {
      if (!directory) return agentRefusal(NO_DIRECTORY)
      const { id, people, dryRun, ...fields } = input
      let refusal: string | null = null
      let companyId = id ?? null
      const change = (current: CompanyDirectoryDocument): CompanyDirectoryDocument => {
        let next = current
        if (id) {
          if (!companyById(next, id)) {
            refusal = `The Company directory has no company ${id}.`
            return current
          }
          if (fields.name) {
            const other = findCompanyByName(next, fields.name)
            if (other && other.id !== id) {
              refusal = `The Company directory has “${other.name}” already (${other.id}).`
              return current
            }
          }
          next = updateCompany(next, id, patchOf(fields) as never)
        } else {
          if (!fields.name) {
            refusal = 'A new company needs a name.'
            return current
          }
          const found = findCompanyByName(next, fields.name)
          if (found) {
            refusal = `The Company directory has “${found.name}” already (${found.id}); change it with its id.`
            return current
          }
          const added = addCompany(next, {
            ...(patchOf(fields) as { name: string }),
          })
          next = added.directory
          companyId = added.company.id
        }
        for (const { id: personId, ...person } of people ?? []) {
          const company = companyById(next, companyId!)!
          if (person.name) {
            const other = findPersonByName(company, person.name)
            if (other && other.id !== personId) {
              refusal = `“${company.name}” has ${other.name} already (${other.id}).`
              return current
            }
          }
          if (personId) {
            if (!personById(company, personId)) {
              refusal = `“${company.name}” has no person ${personId}.`
              return current
            }
            next = updatePerson(next, company.id, personId, patchOf(person) as never)
          } else if (!person.name) {
            refusal = 'A new person needs a name.'
            return current
          } else next = addPerson(next, company.id, patchOf(person) as { name: string }).directory
        }
        return next
      }
      try {
        let after: CompanyDirectoryDocument
        let changed: boolean
        if (dryRun) {
          const current = await readDirectory(directory)
          const base = current ?? createDirectoryDocument()
          after = change(base)
          changed = after !== base
        } else {
          let before: CompanyDirectoryDocument | null = null
          const done = await editCompanyDirectory(directory, (current) => {
            before = current
            return { directory: change(current) }
          })
          after = done.directory
          changed = after !== before
        }
        if (refusal) return agentRefusal(refusal)
        const company = companyById(after, companyId!)
        return agentOk({
          company: company ? companyOut(company) : null,
          ...(changed
            ? dryRun
              ? { dryRun: true, wouldSave: true }
              : { saved: true }
            : { saved: false, note: 'Nothing changed.' }),
        })
      } catch (error) {
        return agentRefusal(
          error instanceof Error ? error.message : 'The Company directory could not be saved.',
        )
      }
    },
  })

// ── list_project_contacts ────────────────────────────────────────────────────────────────────────

const listProjectContacts = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'list_project_contacts',
    title: 'List project contacts',
    description:
      'A project’s contacts (H25): its picks of the Company directory, each with its id' +
      fullAppText(' (an estimate’s Bid to names it, set_bid_to)') +
      ', its role on this project (client, gc, architect, engineer, owner, subcontractor, other), its company and the people picked (from the directory; missing: true when the directory no longer has them). Contacts of an older project not yet moved into the directory are listed as legacyContacts (the next edit_project_contacts moves them). Change them with edit_project_contacts.',
    effect: 'read',
    input: z.strictObject({ setId: setIdField }),
    async run(host, input) {
      const id = await setIdFor(deps as SetToolDeps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      let project: ProjectDocument
      try {
        project = await deps.editor.read(id)
      } catch (error) {
        return agentRefusal(
          error instanceof Error ? error.message : `The project “${id}” cannot be read.`,
        )
      }
      const read = deps.directory ? await readDirectory(deps.directory).catch(() => null) : null
      return agentOk({
        setId: project.documentId,
        contacts: (project.contacts ?? []).map((pick) => {
          const company = read ? companyById(read, pick.companyId) : undefined
          return {
            id: pick.id,
            role: pick.role,
            companyId: pick.companyId,
            company: company
              ? {
                  name: company.name,
                  ...(company.tags && { tags: company.tags }),
                  ...(company.phone && { phone: company.phone }),
                  ...(company.email && { email: company.email }),
                }
              : { missing: true },
            people: (pick.personIds ?? []).map((personId) => {
              const person = company && personById(company, personId)
              return person
                ? {
                    id: person.id,
                    name: person.name,
                    title: person.title,
                    email: person.email,
                    phone: person.phone,
                  }
                : { id: personId, missing: true }
            }),
          }
        }),
        ...(project.legacyContacts?.length && { legacyContacts: project.legacyContacts }),
        ...(!read && { directoryUnread: NO_DIRECTORY }),
      })
    },
  })

/** The directory tools over `directory` (absent: they refuse) and the project tools' deps. */
export function createDirectoryTools(deps: ProjectRecordToolDeps): AnyAgentTool[] {
  return [
    listCompanies(deps.directory),
    getCompany(deps.directory),
    editCompany(deps.directory),
    listProjectContacts(deps),
  ] as AnyAgentTool[]
}

// ── Headless ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The Company directory over a headless runner's library: the first directory entry's stored
 * body, upgraded; never saved (`HEADLESS_DIRECTORY_SAVE`).
 */
export function headlessDirectory(library: HeadlessLibrary): DirectoryLibrary {
  return {
    async readDirectories() {
      const entries = await library.entries()
      const out: CompanyDirectoryDocument[] = []
      for (const entry of entries) {
        if (entry.kind !== 'directory' || entry.trashed) continue
        const read = readDirectoryDocument(await library.read(entry.id))
        if (read.status === 'read') out.push(read.document)
      }
      return out
    },
    async saveDirectory() {
      throw new Error(HEADLESS_DIRECTORY_SAVE)
    },
  }
}
