/**
 * The project's Home records as agent tools: `get_project_records` reads the status, scope items,
 * notes, contacts, files and the job; `set_project_status`, `edit_project_scope`,
 * `edit_project_notes`, `edit_project_contacts`, `edit_project_files` and `set_project_job` edit
 * them, each one undo step on the project (`undo { scope: "project" }`), with `dryRun`. The edits
 * are `src/persistence/project-records.ts`, the ones Home makes. An estimate's own changes to the
 * project's scope items (turned off, reworded) are the estimate's: `set_scope_overrides`
 * (`src/estimator/agent/scope-tools.ts`).
 *
 * Library tools as the set tools (`./set-tools.ts`): `documentKind: 'any'`, no document needed,
 * registered app-wide with the PDF read tools (`./read-entry.ts`), so they work with a design, a
 * PDF, an estimate or nothing open; which project as `setIdFor`. Headless, the PDF binding
 * registers them over the runner's library (`headlessProjectRecordDeps`): they read the project
 * from its stored body, and save only where the library lends `saveProject`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import type { HeadlessLibrary } from '../../agent/core/headless'
import type { AgentHostBase, AgentResult, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { APP_NAME, PDF_ONLY, fullAppText } from '../../config/app-edition'
import type { LibraryEntry } from '../../persistence/library-entry'
import { readProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import {
  addFile,
  addPick,
  addNote,
  addScopeItem,
  jobNumberDiffers,
  removeFile,
  removePick,
  removeNote,
  removeScopeItem,
  reorderScopeItems,
  setProjectJob,
  setProjectStatus,
  updateFile,
  updatePick,
  updateNote,
  updateScopeItem,
} from '../../persistence/project-records'
import { SetEditor, type SetEditOutcome } from '../../persistence/set-editor'
import { migrateProjectContacts } from '../../persistence/project-contacts'
import { companyById, type DirectoryLibrary, personById } from '../../directory'
import { headlessDirectory } from './directory-tools'
import {
  CONTACT_ROLES,
  deriveStatus,
  type JobRecord,
  PROJECT_STATUSES,
  type ProjectNotePin,
  SCOPE_KINDS,
} from '../../project-records/records'
import {
  changeOut,
  openDocumentId,
  setIdField,
  setIdFor,
  type SetToolDeps,
  setTool,
} from './set-tools'

/**
 * What the tools read and write the project through: the library's projects and the editor; the
 * Company directory for the picks' companies and people (absent: not checked, and the directory
 * tools of `./directory-tools.ts` refuse).
 */
export interface ProjectRecordToolDeps {
  library: Pick<SetToolDeps['library'], 'projectsContaining'>
  editor: Pick<SetEditor, 'read' | 'edit'>
  directory?: DirectoryLibrary
}

const idOf = (deps: ProjectRecordToolDeps, host: AgentHostBase | null, setId?: string) =>
  setIdFor(deps as SetToolDeps, host, setId)

const many = <T extends z.ZodType>(item: T) =>
  z.array(item).min(1).max(AGENT_LIMITS.maxRecordsPerEdit)
const ids = () => z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxRecordsPerEdit)
/** An optional text field: a string sets it, null clears it. */
const clearable = () => z.string().trim().min(1).nullable().optional()

/** `patch` with null values as `undefined` (the record edits remove a field given as undefined). */
function patchOf<T extends Record<string, unknown>>(patch: T): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch))
    if (value !== undefined) out[key] = value === null ? undefined : value
  return out
}

/** The project edit `edit` as one step `label` on the project the call names. */
async function editProject(
  deps: ProjectRecordToolDeps,
  host: AgentHostBase | null,
  setId: string | undefined,
  label: string,
  dryRun: boolean | undefined,
  edit: (project: ProjectDocument) => ProjectDocument | string | Promise<ProjectDocument | string>,
): Promise<
  { refusal: AgentResult<never> } | { id: string; outcome: Extract<SetEditOutcome, { ok: true }> }
> {
  const id = await idOf(deps, host, setId)
  if (typeof id !== 'string') return { refusal: agentRefusal(id.refusal) }
  const outcome = await deps.editor.edit(id, label, edit, { dryRun })
  if (!outcome.ok) return { refusal: agentRefusal(outcome.reason) }
  return { id, outcome }
}

const jobOut = (job: JobRecord | undefined) =>
  job
    ? {
        ...(job.number ? { number: job.number } : {}),
        ...(job.name ? { name: job.name } : {}),
        ...(job.asOf ? { asOf: job.asOf } : {}),
        ...(job.complete ? { complete: true } : {}),
        ...(job.note ? { note: job.note } : {}),
        ...(job.estimateId ? { estimateId: job.estimateId } : {}),
        actualRows: job.rows.length,
        imports: job.imports.length,
      }
    : null

const RECORD_PARTS = ['status', 'scope', 'notes', 'contacts', 'files', 'job'] as const

// ── get_project_records ──────────────────────────────────────────────────────────────────────────

const getProjectRecords = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'get_project_records',
    title: 'Get project records',
    description:
      'A project’s Home records (H22): its status (bidding, awarded, inProgress, closed; set by hand or derived: awarded once it has a job, closed when the job is complete), its scope items (inclusions, exclusions, qualifications, clarifications' +
      fullAppText(' every bid shows') +
      ', in order; an item with source.checklistItemId comes from the takeoff checklist and follows it), its notes (newest first, with what each is pinned to: a sheet, a region, a condition' +
      fullAppText(' or an estimate line') +
      '), its contacts (company, person, role: client, gc, architect, engineer, owner, subcontractor, other), its files and its job (accounting number, as of, complete, the count of actual rows). "parts" limits the answer.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      parts: z.array(z.enum(RECORD_PARTS)).min(1).max(RECORD_PARTS.length).optional(),
    }),
    async run(host, input) {
      const id = await idOf(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      let project: ProjectDocument
      try {
        project = await deps.editor.read(id)
      } catch (error) {
        return agentRefusal(
          error instanceof Error ? error.message : `The project “${id}” cannot be read.`,
        )
      }
      const want = new Set(input.parts ?? RECORD_PARTS)
      return agentOk({
        setId: project.documentId,
        name: project.name,
        ...(want.has('status') && {
          status: deriveStatus(project),
          statusSetByHand: !!project.status,
        }),
        ...(want.has('scope') && {
          scope: [...(project.scope ?? [])].sort((a, b) => a.order - b.order),
        }),
        ...(want.has('notes') && {
          notes: [...(project.notes ?? [])].sort((a, b) =>
            a.at < b.at ? 1 : a.at > b.at ? -1 : 0,
          ),
        }),
        ...(want.has('contacts') && {
          contacts: project.contacts ?? [],
          ...(project.legacyContacts?.length && { legacyContacts: project.legacyContacts }),
        }),
        ...(want.has('files') && { files: project.files ?? [] }),
        ...(want.has('job') && {
          job: jobOut(project.job),
          ...(jobNumberDiffers(project) && {
            jobNumberDiffers: `The job keeps its own number “${project.job?.number}”; the project’s is “${project.info?.number ?? ''}”.`,
          }),
        }),
      })
    },
  })

// ── set_project_status ───────────────────────────────────────────────────────────────────────────

const setStatus = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'set_project_status',
    title: 'Set project status',
    description:
      'Sets a project’s status by hand (H8): bidding, awarded, inProgress or closed; null derives it again (bidding until a bid is won, then awarded; closed when the job is complete). One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      status: z.enum(PROJECT_STATUSES).nullable(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const done = await editProject(
        deps,
        host,
        input.setId,
        'Set project status',
        input.dryRun,
        (project) => setProjectStatus(project, input.status ?? undefined),
      )
      if ('refusal' in done) return done.refusal
      const project = done.outcome.set
      return agentOk({
        setId: done.id,
        status: deriveStatus(project),
        statusSetByHand: !!project.status,
        ...changeOut(done.outcome),
      })
    },
  })

// ── edit_project_scope ───────────────────────────────────────────────────────────────────────────

const drawingInput = z.strictObject({
  setId: z.string().min(1).optional().describe('Absent: this project.'),
  documentId: z.string().min(1),
  pageId: z.string().min(1).optional(),
})

const editScope = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'edit_project_scope',
    title: 'Edit project scope',
    description:
      'Adds, changes, removes and orders a project’s scope items (H15): the inclusions, exclusions, qualifications and clarifications' +
      fullAppText(
        ' every bid of the project shows (an estimate can turn one off or reword it with set_scope_overrides, and has its own notes with set_scope_notes)',
      ) +
      '. An item with an id is changed, otherwise added after the others. Items from the takeoff checklist (source.checklistItemId) follow their checklist item: rewording one keeps it when the item is set back. "order" lists item ids in the order wanted. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      items: many(
        z.strictObject({
          id: z.string().min(1).optional(),
          kind: z.enum(SCOPE_KINDS).optional().describe('Needed for a new item.'),
          text: z.string().trim().min(1).optional().describe('Needed for a new item.'),
          drawing: drawingInput
            .nullable()
            .optional()
            .describe('The drawing it is tied to; null unties.'),
        }),
      ).optional(),
      remove: ids().optional(),
      order: ids().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (!input.items && !input.remove && !input.order)
        return agentRefusal('Give items, remove or order.')
      const done = await editProject(
        deps,
        host,
        input.setId,
        'Edit project scope',
        input.dryRun,
        (project) => {
          let next = project
          for (const entry of input.items ?? []) {
            const drawing =
              entry.drawing === null
                ? null
                : entry.drawing && {
                    ...entry.drawing,
                    setId: entry.drawing.setId ?? project.documentId,
                  }
            if (entry.id && next.scope?.some((item) => item.id === entry.id))
              next = updateScopeItem(
                next,
                entry.id,
                patchOf({ kind: entry.kind, text: entry.text, drawing }) as never,
              )
            else if (entry.id) return `The project has no scope item ${entry.id}.`
            else if (!entry.kind || !entry.text) return 'A new scope item needs kind and text.'
            else
              next = addScopeItem(next, {
                kind: entry.kind,
                text: entry.text,
                ...(drawing && { drawing }),
              })
          }
          for (const id of input.remove ?? []) {
            if (!next.scope?.some((item) => item.id === id))
              return `The project has no scope item ${id}.`
            next = removeScopeItem(next, id)
          }
          if (input.order) next = reorderScopeItems(next, input.order)
          return next
        },
      )
      if ('refusal' in done) return done.refusal
      return agentOk({
        setId: done.id,
        scope: [...(done.outcome.set.scope ?? [])].sort((a, b) => a.order - b.order),
        ...changeOut(done.outcome),
      })
    },
  })

// ── edit_project_notes ───────────────────────────────────────────────────────────────────────────

const pinInput = z
  .union([
    z.strictObject({
      documentId: z.string().min(1).describe('A PDF of the project.'),
      pageId: z.string().min(1).optional(),
      region: z.string().min(1).optional().describe('The id of a region on the page.'),
    }),
    z.strictObject({ conditionId: z.string().min(1) }),
    z.strictObject({ estimateId: z.string().min(1), lineId: z.string().min(1).optional() }),
  ])
  .describe(
    `What the note is pinned to: a sheet (and a region of it)${PDF_ONLY ? ' or a condition' : ', a condition or an estimate line'}.`,
  )

const editNotes = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'edit_project_notes',
    title: 'Edit project notes',
    description:
      'Adds, changes and removes a project’s notes (H7): free-form, dated notes about the job shown on its Home, optionally pinned to a sheet (documentId, pageId, region), a takeoff condition (conditionId)' +
      fullAppText(' or an estimate line (estimateId, lineId)') +
      '. Not the takeoff guides’ adjustments (those are the guide tools’). A note with an id is changed (pin null unpins), otherwise added now. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      notes: many(
        z.strictObject({
          id: z.string().min(1).optional(),
          text: z.string().trim().min(1).optional().describe('Needed for a new note.'),
          author: clearable(),
          pin: pinInput.nullable().optional(),
        }),
      ).optional(),
      remove: ids().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (!input.notes && !input.remove) return agentRefusal('Give notes or remove.')
      const done = await editProject(
        deps,
        host,
        input.setId,
        'Edit project notes',
        input.dryRun,
        (project) => {
          let next = project
          const pinOf = (pin: z.output<typeof pinInput>): ProjectNotePin =>
            'documentId' in pin ? { setId: project.documentId, ...pin } : pin
          for (const entry of input.notes ?? []) {
            const pin = entry.pin === null ? null : entry.pin && pinOf(entry.pin)
            if (entry.id && next.notes?.some((note) => note.id === entry.id))
              next = updateNote(
                next,
                entry.id,
                patchOf({ text: entry.text, author: entry.author, pin }) as never,
              )
            else if (entry.id) return `The project has no note ${entry.id}.`
            else if (!entry.text) return 'A new note needs its text.'
            else
              next = addNote(next, {
                text: entry.text,
                ...(entry.author && { author: entry.author }),
                ...(pin && { pin }),
              })
          }
          for (const id of input.remove ?? []) {
            if (!next.notes?.some((note) => note.id === id)) return `The project has no note ${id}.`
            next = removeNote(next, id)
          }
          return next
        },
      )
      if ('refusal' in done) return done.refusal
      return agentOk({
        setId: done.id,
        notes: done.outcome.set.notes ?? [],
        ...changeOut(done.outcome),
      })
    },
  })

// ── edit_project_contacts ────────────────────────────────────────────────────────────────────────

const editContacts = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'edit_project_contacts',
    title: 'Edit project contacts',
    description:
      `Adds, changes and removes a project’s contacts (H25): picks of ${PDF_ONLY ? 'the' : 'the workspace’s'} Company directory (list_companies; add a company with edit_company), each a company (companyId), optionally which of its people are on this job (personIds), and its role on this project (client, gc, architect, engineer, owner, subcontractor, other).` +
      fullAppText(' A bid estimate names the GC pick it goes to by pick id.') +
      ' A pick with an id is changed (personIds null clears them), otherwise added. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      contacts: many(
        z.strictObject({
          id: z.string().min(1).optional(),
          companyId: z
            .string()
            .min(1)
            .optional()
            .describe('A Company directory company id; needed for a new pick.'),
          personIds: z.array(z.string().min(1)).min(1).nullable().optional(),
          role: z.enum(CONTACT_ROLES).optional().describe('Needed for a new pick.'),
        }),
      ).optional(),
      remove: ids().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (!input.contacts && !input.remove) return agentRefusal('Give contacts or remove.')
      const done = await editProject(
        deps,
        host,
        input.setId,
        'Edit project contacts',
        input.dryRun,
        async (project) => {
          // An older project's contacts move into the directory first, as Home does.
          let next = project
          const directory = deps.directory
            ? await readDirectoryFor(deps.directory, input.dryRun ? null : project)
            : null
          if (directory?.project) next = directory.project
          for (const { id, ...fields } of input.contacts ?? []) {
            if (directory?.read && fields.companyId) {
              const company = companyById(directory.read, fields.companyId)
              if (!company)
                return `The Company directory has no company ${fields.companyId} (list_companies; add one with edit_company).`
              const missing = (fields.personIds ?? []).filter((each) => !personById(company, each))
              if (missing.length) return `“${company.name}” has no person ${missing.join(', ')}.`
            }
            if (id && next.contacts?.some((pick) => pick.id === id))
              next = updatePick(next, id, patchOf(fields) as never)
            else if (id) return `The project has no contact ${id}.`
            else if (!fields.companyId || !fields.role)
              return 'A new contact needs companyId and role.'
            else
              next = addPick(next, {
                companyId: fields.companyId,
                role: fields.role,
                ...(fields.personIds && { personIds: fields.personIds }),
              })
          }
          for (const id of input.remove ?? []) {
            if (!next.contacts?.some((pick) => pick.id === id))
              return `The project has no contact ${id}.`
            next = removePick(next, id)
          }
          return next
        },
      )
      if ('refusal' in done) return done.refusal
      return agentOk({
        setId: done.id,
        contacts: done.outcome.set.contacts ?? [],
        ...changeOut(done.outcome),
      })
    },
  })

/**
 * The directory the contact edit checks picks against and, unless previewing (`project` null), the
 * project with its legacy contacts moved into it (`migrateProjectContacts`, idempotent).
 */
async function readDirectoryFor(
  library: DirectoryLibrary,
  project: ProjectDocument | null,
): Promise<{
  read: Awaited<ReturnType<DirectoryLibrary['readDirectories']>>[number] | null
  project?: ProjectDocument
}> {
  // A directory save conflict leaves them for the next edit or Home.
  const moved = project
    ? await migrateProjectContacts(library, project).catch(() => project)
    : undefined
  const [read] = await library.readDirectories().catch(() => [])
  return { read: read ?? null, ...(moved && moved !== project && { project: moved }) }
}

// ── edit_project_files ───────────────────────────────────────────────────────────────────────────

const editFiles = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'edit_project_files',
    title: 'Edit project files',
    description:
      'Adds, changes and removes a project’s files (H20): each a link (url) or a library asset (assetId), exactly one of them, with its name and a note. Files are listed in the project’s Items; drawings to take off are added as PDFs with add_to_project instead. A file with an id is changed (null clears a field), otherwise added now. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      files: many(
        z.strictObject({
          id: z.string().min(1).optional(),
          name: z.string().trim().min(1).optional().describe('Needed for a new file.'),
          url: clearable(),
          assetId: clearable(),
          note: clearable(),
        }),
      ).optional(),
      remove: ids().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (!input.files && !input.remove) return agentRefusal('Give files or remove.')
      const done = await editProject(
        deps,
        host,
        input.setId,
        'Edit project files',
        input.dryRun,
        (project) => {
          let next = project
          for (const { id, ...fields } of input.files ?? []) {
            if (id && next.files?.some((file) => file.id === id))
              next = updateFile(next, id, patchOf(fields) as never)
            else if (id) return `The project has no file ${id}.`
            else if (!fields.name) return 'A new file needs a name.'
            else if (!fields.url === !fields.assetId)
              return 'A new file needs a url or an assetId, one of them.'
            else
              next = addFile(next, {
                name: fields.name,
                ...(fields.url && { url: fields.url }),
                ...(fields.assetId && { assetId: fields.assetId }),
                ...(fields.note && { note: fields.note }),
              })
          }
          for (const id of input.remove ?? []) {
            if (!next.files?.some((file) => file.id === id)) return `The project has no file ${id}.`
            next = removeFile(next, id)
          }
          if (next.files?.some((file) => !file.url === !file.assetId))
            return 'A file is a url or an assetId, exactly one of them.'
          return next
        },
      )
      if ('refusal' in done) return done.refusal
      return agentOk({
        setId: done.id,
        files: done.outcome.set.files ?? [],
        ...changeOut(done.outcome),
      })
    },
  })

// ── set_project_job ──────────────────────────────────────────────────────────────────────────────

const setJob = (deps: ProjectRecordToolDeps) =>
  setTool({
    name: 'set_project_job',
    title: 'Set project job',
    description:
      'Sets a project’s job (H8, H18): the job a won bid became, with its number in accounting (one job number: leave it out when it is the project’s number), its name when it differs from the project’s, the date of the cost report its actuals are as of (YYYY-MM-DD), whether it is complete (its actuals final; a complete job makes the project closed unless its status is set by hand)' +
      (PDF_ONLY
        ? ' and a note'
        : ', a note, and estimateId, the bid estimate whose won bid it is (kept when not given; a new job made with an estimate open names that estimate)') +
      '. A project without a job gets one. Fields not given stay; null clears one. remove: true removes the job with its actuals. The actuals themselves come from the job cost import. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      number: clearable(),
      name: clearable(),
      asOf: clearable().describe('YYYY-MM-DD'),
      complete: z.boolean().optional(),
      note: clearable(),
      estimateId: clearable().describe('The estimate whose won bid the job is.'),
      remove: z.literal(true).optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const { setId, remove, dryRun, complete, ...text } = input
      if (
        remove &&
        (complete !== undefined || Object.values(text).some((value) => value !== undefined))
      )
        return agentRefusal('remove takes no other field.')
      if (
        !remove &&
        complete === undefined &&
        !Object.values(text).some((value) => value !== undefined)
      )
        return agentRefusal('Give a field to set, or remove.')
      if (text.asOf && !/^\d{4}-\d{2}-\d{2}$/.test(text.asOf))
        return agentRefusal('asOf is a date as YYYY-MM-DD.')
      const done = await editProject(
        deps,
        host,
        setId,
        remove ? 'Remove project job' : 'Set project job',
        dryRun,
        (project) => {
          if (remove) return setProjectJob(project, undefined)
          const job: JobRecord = structuredClone(
            project.job ?? { rows: [], codeMap: [], categoryMap: [], imports: [] },
          )
          const record = job as unknown as Record<string, unknown>
          for (const [key, value] of Object.entries(text))
            if (value === null) delete record[key]
            else if (value !== undefined) record[key] = value
          if (complete === true) job.complete = true
          else if (complete === false) delete job.complete
          // A new job made with an estimate open is that bid's; an existing one keeps its own.
          const openEstimate = host?.kind === 'estimate' ? openDocumentId(host) : null
          if (!project.job && text.estimateId === undefined && openEstimate)
            job.estimateId = openEstimate
          return setProjectJob(project, job)
        },
      )
      if ('refusal' in done) return done.refusal
      const project = done.outcome.set
      return agentOk({
        setId: done.id,
        job: jobOut(project.job),
        status: deriveStatus(project),
        ...changeOut(done.outcome),
      })
    },
  })

/** The project record tools over `deps`. */
export function createProjectRecordTools(deps: ProjectRecordToolDeps): AnyAgentTool[] {
  return [
    getProjectRecords(deps),
    setStatus(deps),
    editScope(deps),
    editNotes(deps),
    editContacts(deps),
    editFiles(deps),
    setJob(deps),
  ] as AnyAgentTool[]
}

// ── Headless ─────────────────────────────────────────────────────────────────────────────────────

/** Why a headless run does not save a project (the runner's library lends no `saveProject`). */
export const HEADLESS_PROJECT_SAVE = `This run reads the project but cannot save it: open the project in ${APP_NAME} to change its records.`

/**
 * The tools' deps over a headless runner's library (H22): the projects holding a document from
 * `projectsContaining`, a project read from its stored body (by its library id or its own id) and
 * upgraded, saved through `saveProject` when the library lends it (else refused,
 * `HEADLESS_PROJECT_SAVE`). Each edit is one step of an editor of the run's own (no window).
 */
export function headlessProjectRecordDeps(library: HeadlessLibrary): ProjectRecordToolDeps {
  const libraryIdOf = async (id: string) => {
    const entries = await library.entries()
    if (entries.some((entry) => entry.id === id && entry.kind === 'project')) return id
    return (await library.resolve?.(id, ['project'])) ?? id
  }
  const readProject = async (id: string): Promise<ProjectDocument> => {
    const read = readProjectDocument(await library.read(await libraryIdOf(id)))
    if (read.status === 'refused') throw new Error(`The project “${id}” cannot be read.`)
    return read.document
  }
  const editor = new SetEditor(
    {
      readProject,
      async saveProject(document) {
        if (!library.saveProject) throw new Error(HEADLESS_PROJECT_SAVE)
        const read = readProjectDocument(document)
        if (read.status === 'refused') throw new Error(read.errors.join(' '))
        await library.saveProject(await libraryIdOf(read.document.documentId), read.document)
        return read.document
      },
    },
    () => null,
  )
  return {
    library: {
      async projectsContaining(documentId) {
        const sets = (await library.projectsContaining?.(documentId)) ?? []
        return sets.map(
          (set) =>
            ({
              id: set.id,
              kind: 'project',
              name: set.name,
              ...(set.reference && { reference: true }),
            }) as LibraryEntry,
        )
      },
    },
    editor,
    // The directory read from its stored body, never saved headless.
    directory: headlessDirectory(library),
  }
}
