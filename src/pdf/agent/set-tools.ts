/**
 * The Set's tools: `get_project` (members, findings counts, sheet links, index status, the
 * project's info since `PRM-8`), `set_project_info` (client, address, bid date, number, location,
 * project type, team and measures), `add_to_project` (PDFs, designs and estimates),
 * `record_findings`, `edit_findings`, `delete_findings`, `get_project_findings`, and `undo { scope:
 * "project" }` (a set's edits are one undo step each on the set, not on the open document).
 * `documentKind: 'any'` and registered app-wide with the PDF read tools (`./read-entry.ts`), so
 * they work with a design open as with a PDF.
 *
 * Which set: one rule for every agent write (`setIdFor` on `documentOwner`, C6; no UI state):
 * `setId`, else the project whose Sheets tab the document is, else the open document's home
 * project, else the one project holding it; several refuse. Every write echoes `{ where, setId }`. Findings name pages as the readers do (`documentId` and a page id,
 * number or sheet number; the PDF on screen when the id is absent); boxes and points are PDF
 * points, origin at the lower left, as every PDF tool gives them.
 */
import { openDocumentId, ownProjectOf } from './own-project'
import { z } from 'zod'
import {
  agentOk,
  agentRefusal,
  defineAgentTool,
  dryRunField,
  zodIssuesText,
} from '../../agent/core/define'
import { agentProjectLocation } from '../../agent/core/project-location'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { fullAppText } from '../../config/app-edition'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { LibraryEntry } from '../../persistence/library-entry'
import { referenceNotice, referencedOnSave } from '../../persistence/library-store'
import {
  createProjectDocument,
  reviseProjectDocument,
  type ProjectDocument,
  type ProjectInfo,
  type ProjectMember,
  projectMemberKind,
  visibleMembers,
} from '../../persistence/project-document'
import { teamFromNames, teamNames } from '../../project-records/team'
import {
  addFindings,
  CLASSIFICATION_FIELDS,
  deleteFindings,
  editFindings,
  ELEMENT_KINDS,
  type FindingAttachment,
  type FindingBox,
  type FindingIndex,
  type FindingInput,
  entryKindOf,
  FINDING_KINDS,
  findingAttachment,
  reattachedFinding,
  findingDocumentIds,
  findingRefs,
  isAgentFinding,
  type SetFinding,
} from '../../persistence/set-findings'
import type { LibraryStore } from '../../platform/platform'
import { documentOwner, projectWrite } from '../../shell/document-owner-rule'
import { drawingIndexStore } from '../drawing-index/cache'
import { storeFindingIndex } from '../drawing-index/finding-index'
import { INDEX_PASSES, PASS_VERSIONS } from '../drawing-index/passes'
import { drawingIndexService } from '../drawing-index/service-lending'
import {
  isSetDiscipline,
  parseDiscipline,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../../persistence/set-disciplines'
import { addSetMembers, setMemberFor, setMembersDiscipline } from '../project/model'
import type { SetEditor, SetEditOutcome } from '../project/set-editor'
import { ptPoint } from './define'
import { registerSummary } from './register-tools'
import { drawingsFor } from './element-tools'
import { titleBlockPhaseOf } from './issue-phase'
import { referenceChecks } from '../drawing-index/reference-checks'
import type { PdfDocumentReader } from './document-reader-core'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { withPageFieldAliases } from './page-resolver'
import { targetDocumentIdOf } from './target-index'

export interface SetToolDeps {
  library: Pick<
    LibraryStore,
    'readProject' | 'saveProject' | 'projectsContaining' | 'listLibrary'
  > &
    // PG8: a new project starts from the default guides; absent (tests): saved without a list.
    Partial<Pick<LibraryStore, 'createProject'>>
  reader: PdfDocumentReader
  editor: SetEditor
  /** The derived store (default the configured one, `drawingIndexStore`). */
  store?: () => DrawingIndexStore | null
}

// ── Which set ────────────────────────────────────────────────────────────────────────────────

// The open document and its own project live in `./own-project.ts` (no tool imports), so the
// edit envelope (`./edit-envelope.ts`, `./write-owner.ts`) can read them without this module.
export { openDocumentId, ownProjectOf }

export const setIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'A project of the library (list_documents { kind: "project" }). Absent: the project whose Sheets tab is open, else the open document’s home project, else the one project holding it (several: name one).',
  )

const NO_SET =
  'No project is named or open. Name it with setId (list_documents { kind: "project" } lists the projects), or open a document of a project.'

const listNames = (entries: readonly LibraryEntry[]) =>
  entries.map((entry) => `“${entry.name}” (${entry.id})`).join(', ')

/**
 * The id of the set a call works on, or the refusal: the one owner rule of every agent write
 * (`documentOwner`, C6; no UI state): `setId`, else the project whose own view the open document
 * or a named one is (a Sheets tab), else the open document's home project, else the one project
 * holding it; several refuse, naming them. With no document open, the one project holding every
 * document the call names.
 */
export async function setIdFor(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  setId: string | undefined,
  /** The documents the call names (a finding's pages): their one common set, when no other. */
  named: readonly string[] = [],
): Promise<string | { refusal: string; inNoSet?: string }> {
  if (setId) return setId
  const open = openDocumentId(host)
  // A project's sheets tab (on screen, or named): its project is the set (SR18).
  const tab = [open, ...named].map((id) => ownProjectOf(host, id)).find(Boolean)
  if (tab) return tab
  if (!open && named.length) {
    const sets = await Promise.all(
      named.map((id) => deps.library.projectsContaining(id).catch(() => [] as LibraryEntry[])),
    )
    const common = sets[0].filter((entry) =>
      sets.every((list) => list.some((other) => other.id === entry.id)),
    )
    if (common.length === 1) return common[0].id
    if (common.length > 1)
      return {
        refusal: `The documents named are in ${common.length} sets: ${listNames(common)}. Name one with setId.`,
      }
  }
  if (!open) return { refusal: NO_SET }
  const owner = await documentOwner(deps.library, open, { what: 'The open document' })
  if ('refusal' in owner) return { refusal: owner.refusal }
  if (owner.setId === null) return { refusal: NO_SET, inNoSet: open }
  return owner.setId
}

export async function readSetFor(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  setId: string | undefined,
): Promise<ProjectDocument | { refusal: string }> {
  const id = await setIdFor(deps, host, setId)
  if (typeof id !== 'string') return { refusal: id.refusal }
  try {
    return await deps.editor.read(id)
  } catch (error) {
    return {
      refusal: error instanceof Error ? error.message : `The project “${id}” cannot be read.`,
    }
  }
}

// ── The index ────────────────────────────────────────────────────────────────────────────────

export function findingIndexOf(deps: SetToolDeps): FindingIndex | null {
  const store = (deps.store ?? drawingIndexStore)()
  if (!store) return null
  return storeFindingIndex(store, async (id) => {
    const target = await deps.reader.target(null, id)
    return 'refusal' in target ? null : target.document
  })
}

const NO_INDEX: FindingIndex = { entries: async () => null }

/**
 * The set's members, so a finding on one removed reads orphaned; with the documents of its
 * register's revisions (a project's sheet files, `sf-…`, are no members but its own, SR18).
 */
const membersOf = (set: ProjectDocument) => ({
  members: [
    ...set.members.map((member) => member.documentId),
    ...(set.sheets ?? []).flatMap((sheet) =>
      sheet.revisions.map((revision) => revision.documentId),
    ),
  ],
})

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────

const documentField = z
  .string()
  .min(1)
  .optional()
  .describe('A PDF of the project (list_documents). Absent: the PDF on screen.')
const boxInput = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0),
})
const entryInput = z
  .strictObject({
    documentId: documentField,
    page: drawingPageInput,
    entryId: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'A drawing index entry id (list_sheets withViews, list_views, read_table: view:…, table:…, tag:…)',
      ),
    box: boxInput.optional().describe('Where it is (PDF points); default the index’s box'),
  })
  .describe('A derived entry of the drawing index on a page')
const evidenceInput = z.strictObject({
  documentId: documentField,
  page: drawingPageInput,
  boxes: z.array(boxInput).max(50).optional(),
})
const scopeInput = z
  .strictObject({
    documentId: z.string().min(1).optional(),
    page: drawingPageInput.optional(),
    viewId: z.string().min(1).max(200).optional().describe('A view entry id on the page'),
    region: boxInput.optional(),
  })
  .describe('Where it applies: a document, a page, a view or a region; {} the whole project')
const occurrenceInput = z.strictObject({
  documentId: documentField,
  page: drawingPageInput,
  at: ptPoint,
  tagId: z.string().min(1).max(200).optional(),
  shapeId: z.string().min(1).max(200).optional(),
  markupId: z.string().min(1).optional(),
})
const base = {
  id: z.string().min(1).max(100).optional().describe('Default a new id'),
  source: z
    .enum(['vector', 'ocr', 'agent', 'model'])
    .default('agent')
    .describe('Where the fact comes from (default agent)'),
  confidence: z.number().min(0).max(1).default(1),
  evidence: z.array(evidenceInput).min(1).max(50).optional(),
}
const KIND_SCHEMAS = {
  classification: z.strictObject({
    kind: z.literal('classification'),
    ...base,
    entry: entryInput,
    field: z.enum(CLASSIFICATION_FIELDS),
    value: z.string().min(1).max(200),
  }),
  correction: z.strictObject({
    kind: z.literal('correction'),
    ...base,
    entry: entryInput,
    field: z.string().min(1).max(200),
    value: z.union([z.string().max(4000), z.number().finite(), z.null()]),
    attachTo: entryInput.optional(),
  }),
  element: z.strictObject({
    kind: z.literal('element'),
    ...base,
    elementKind: z.enum(ELEMENT_KINDS),
    otherKind: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('The kind’s name with elementKind other'),
    mark: z.string().max(200),
    row: z.strictObject({ table: entryInput, index: z.number().int().min(0) }).optional(),
    properties: z
      .record(z.string(), z.union([z.string().max(4000), z.number().finite()]))
      .optional(),
    occurrences: z.array(occurrenceInput).max(2000).default([]),
  }),
  exclusion: z.strictObject({
    kind: z.literal('exclusion'),
    ...base,
    reason: z.string().min(1).max(4000),
    scope: scopeInput.default({}),
  }),
  note: z.strictObject({
    kind: z.literal('note'),
    ...base,
    text: z.string().min(1).max(4000),
    scope: scopeInput.default({}),
  }),
} as const
const findingInput = z.discriminatedUnion('kind', [
  KIND_SCHEMAS.classification,
  KIND_SCHEMAS.correction,
  KIND_SCHEMAS.element,
  KIND_SCHEMAS.exclusion,
  KIND_SCHEMAS.note,
])
type FindingToolInput = z.output<typeof findingInput>

// ── From the inputs to saved findings ────────────────────────────────────────────────────────

/** Resolves pages and fills entry boxes; one per call (documents read once). */
class Places {
  private readonly targets = new Map<
    string,
    Promise<
      | {
          documentId: string
          /** The document page `pageId` is drawn from (a sheet file, not the view). */
          documentOf: (pageId: string) => string
          pages: (ref: string | number) => Promise<string | { refusal: string }>
        }
      | { refusal: string }
    >
  >()
  constructor(
    private readonly deps: SetToolDeps,
    private readonly host: AgentHostBase | null,
    private readonly index: FindingIndex,
  ) {}

  private target(documentId: string | undefined) {
    const key = documentId ?? ''
    let found = this.targets.get(key)
    if (!found) {
      found = this.deps.reader.target(this.host, documentId).then((target) => {
        if ('refusal' in target) return target
        const source = drawingSource(target)
        return {
          documentId: target.documentId,
          documentOf: (pageId: string) => targetDocumentIdOf(target, pageId),
          pages: async (ref: string | number) => {
            const page = await pageOf(source, ref)
            return typeof page === 'string' ? { refusal: page } : page.id
          },
        }
      })
      this.targets.set(key, found)
    }
    return found
  }

  /** The document and page id, or the refusal. */
  async page(
    documentId: string | undefined,
    page: string | number,
  ): Promise<{ documentId: string; pageId: string } | { refusal: string }> {
    const target = await this.target(documentId)
    if ('refusal' in target) return target
    const pageId = await target.pages(page)
    // A finding names the page's real document (a project's sheet file), never the view (R5).
    return typeof pageId === 'string' ? { documentId: target.documentOf(pageId), pageId } : pageId
  }

  async entry(input: z.output<typeof entryInput>) {
    const place = await this.page(input.documentId, input.page)
    if ('refusal' in place) return place
    let box: FindingBox | undefined = input.box
    if (!box) {
      const entries = await this.index.entries(
        place.documentId,
        place.pageId,
        entryKindOf(input.entryId),
      )
      const found =
        entries && entries !== 'page-gone'
          ? entries.find((entry) => entry.id === input.entryId)
          : undefined
      if (found?.box) box = roundBox(found.box)
    }
    return { ...place, entryId: input.entryId, ...(box && { box }) }
  }
}

const roundBox = (box: FindingBox): FindingBox => ({
  x: round2(box.x),
  y: round2(box.y),
  width: round2(box.width),
  height: round2(box.height),
})
const round2 = (value: number) => Math.round(value * 100) / 100

type Refusal = { refusal: string }
const refused = (value: unknown): value is Refusal =>
  !!value && typeof value === 'object' && 'refusal' in value

/** A finding field of the tool's input in its saved form, or the refusal. */
async function savedField(places: Places, key: string, value: unknown): Promise<unknown> {
  if (value === null || value === undefined) return value
  switch (key) {
    case 'entry':
    case 'attachTo':
      return places.entry(value as z.output<typeof entryInput>)
    case 'row': {
      const row = value as { table: z.output<typeof entryInput>; index: number }
      const table = await places.entry(row.table)
      return refused(table) ? table : { table, index: row.index }
    }
    case 'evidence': {
      const out = []
      for (const item of value as z.output<typeof evidenceInput>[]) {
        const place = await places.page(item.documentId, item.page)
        if (refused(place)) return place
        out.push({ ...place, ...(item.boxes && { boxes: item.boxes }) })
      }
      return out
    }
    case 'occurrences': {
      const out = []
      for (const item of value as z.output<typeof occurrenceInput>[]) {
        const place = await places.page(item.documentId, item.page)
        if (refused(place)) return place
        const { documentId: _d, page: _p, ...rest } = item
        out.push({ ...place, ...rest })
      }
      return out
    }
    case 'scope': {
      const scope = value as z.output<typeof scopeInput>
      if (scope.page === undefined) {
        if (scope.viewId !== undefined || scope.region !== undefined)
          return { refusal: 'A scope names a view or a region only with its page.' }
        return scope.documentId ? { documentId: scope.documentId } : {}
      }
      const place = await places.page(scope.documentId, scope.page)
      if (refused(place)) return place
      return {
        ...place,
        ...(scope.viewId && { viewId: scope.viewId }),
        ...(scope.region && { region: scope.region }),
      }
    }
    default:
      return value
  }
}

async function savedFinding(
  places: Places,
  input: FindingToolInput,
): Promise<FindingInput | Refusal> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    const saved = await savedField(places, key, value)
    if (refused(saved)) return saved
    out[key] = saved
  }
  return out as unknown as FindingInput
}

// ── Outputs ──────────────────────────────────────────────────────────────────────────────────

const attachmentOut = (attachment: FindingAttachment | undefined) =>
  !attachment
    ? {}
    : attachment.status === 'detached'
      ? {
          status: 'detached',
          missing: attachment.missing,
          ...(Object.keys(attachment.reattach).length && { reattachable: attachment.reattach }),
        }
      : attachment.status === 'orphaned'
        ? { status: 'orphaned', reason: attachment.reason, missing: attachment.missing }
        : { status: attachment.status }

const findingOut = (finding: SetFinding, attachment?: FindingAttachment) => ({
  ...finding,
  /** "Agent" until the user confirms it (Q4). */
  checked: !isAgentFinding(finding),
  ...attachmentOut(attachment),
})

/**
 * A project edit's answer, with where it landed (C6): `where: 'set'`, beside the `setId` every
 * caller echoes (`projectWrite`).
 */
export const changeOut = (outcome: Extract<SetEditOutcome, { ok: true }>) => ({
  where: projectWrite(outcome.set.documentId).where,
  ...(outcome.changed
    ? outcome.dryRun
      ? { dryRun: true, wouldSave: true }
      : { saved: true, undo: `undo with scope project undoes “${outcome.label}”` }
    : { saved: false, note: 'Nothing changed.' }),
})

const editRefusal = (outcome: SetEditOutcome) => (outcome.ok ? null : agentRefusal(outcome.reason))

const withPageAliasesOf = (input: z.ZodObject) => {
  const aliases = withPageFieldAliases(input)
  return aliases ? { aliases } : {}
}

export const setTool = <S extends z.ZodObject, O>(tool: {
  name: string
  title: string
  description: string
  effect: 'read' | 'edit'
  input: S
  /** A scope of another tool (`undo { scope: "project" }`), never listed. */
  scopeOf?: { tool: string; scope: string }
  run(host: AgentHostBase | null, input: z.output<S>): ReturnType<AnyAgentTool['run']>
}) =>
  defineAgentTool<AgentHostBase | null, S, O>({
    ...tool,
    // C1, AT2: `page` and `pages` stay old names of `pageId` and `pageIds` for one release.
    ...withPageAliasesOf(tool.input),
    documentKind: 'any',
    requiresDocument: false,
    ...(tool.effect === 'edit' && { editsOpenDocument: false as const }),
    run: tool.run as never,
  })

// ── get_project ──────────────────────────────────────────────────────────────────────────────────

async function indexStatusOf(deps: SetToolDeps, documentId: string) {
  const store = (deps.store ?? drawingIndexStore)()
  if (!store) return null
  const target = await deps.reader.target(null, documentId)
  if ('refusal' in target) return null
  const metas = await store.entries(target.document.source.assetId).catch(() => [])
  const indexed = target.document.pages.filter((page) =>
    INDEX_PASSES.every((pass) =>
      metas.some(
        (meta) =>
          meta.sourceIndex === page.sourceIndex &&
          meta.pass === pass &&
          meta.passVersion === PASS_VERSIONS[pass] &&
          meta.complete,
      ),
    ),
  ).length
  const job = drawingIndexService()?.status(documentId)
  return {
    pageCount: target.document.pages.length,
    indexedPages: indexed,
    ...(job && { job: job.state }),
  }
}

const getSet = (deps: SetToolDeps) =>
  setTool({
    name: 'get_project',
    title: 'Get project',
    description: `A project: its drawing phase (null: unknown), its members in order, PDFs${fullAppText(', designs, estimates')} and detail boards (kind, library name, discipline and a mixed PDF's disciplines, a member's own phase where it differs, whether the library has it, folder), its folders, the count of findings by kind (and how many still read "Agent", unchecked by the user), its sheet links, sheets (the drawing register's size, always given: count, hiddenByUser, byDiscipline, issues with id, name, date and how many sheets came with each, listWith: list_register; members are library documents, the register's sheet files are no members and are listed apart with list_register, so a project of only a register reads members: [] with sheets.count above 0), and for each PDF member the drawing index status (pages indexed of all, the analysis job); titleBlockPhase: the phase the indexed title blocks' issue lines name (suggestedPhase, agree: every sheet names it, the phases read with their sheet counts, issueMismatch: sheets whose register issue names another phase); indexIssues.unresolvedReferences: references to sheets the project does not have (get_index_issues lists them). discipline (${DISCIPLINE_LIST}) lists only that discipline's members ("the structural sheets"). Without setId: the project the open document was opened from or is in (never an archived project). archived: true when the user archived the project. location (where the app is signed in to a workspace): place "device" (on this device) or "workspace" with workspaceId and workspaceName (Personal or the team workspace's name), onDeviceOnly, how many of a workspace project's documents are only on this device or not found, otherWorkspace, how many are in another workspace, and sheets (state uploading, waiting, could-not or uploaded, done and total files, recordsToGo, couldNotGoUp, notOnThisDevice, text) once this device has looked at them; move_project moves it.`,
    effect: 'read',
    input: z.strictObject({ setId: setIdField, discipline: disciplineFilter }),
    async run(host, input) {
      const set = await readSetFor(deps, host, input.setId)
      if (refused(set)) return agentRefusal(set.refusal)
      const discipline = input.discipline ? parseDiscipline(input.discipline) : null
      if (input.discipline && !discipline) return agentRefusal(unknownDiscipline(input.discipline))
      const entries = new Map(
        (await deps.library.listLibrary().catch(() => [] as LibraryEntry[])).map((entry) => [
          entry.id,
          entry,
        ]),
      )
      const members = []
      // Split sources (VS6) are kept hidden; a mixed PDF is listed under each of its disciplines.
      for (const member of visibleMembers(set)) {
        if (
          discipline &&
          member.discipline !== discipline &&
          !member.disciplines?.includes(discipline)
        )
          continue
        const kind = projectMemberKind(member)
        const entry = entries.get(member.documentId)
        const found = !!entry && entry.kind === kind && !entry.trashed
        members.push({
          documentId: member.documentId,
          kind,
          name: entry?.name ?? member.fileName,
          discipline: member.discipline ?? null,
          // VS11: every discipline of a mixed PDF.
          ...(member.disciplines && { disciplines: member.disciplines }),
          // A member's own drawing phase, where it differs from the set's.
          ...(member.phase && { phase: member.phase }),
          found,
          ...(member.folderId && { folderId: member.folderId }),
          ...(kind === 'pdf' && found && { index: await indexStatusOf(deps, member.documentId) }),
        })
      }
      const findings = set.findings ?? []
      const byKind = Object.fromEntries(
        FINDING_KINDS.map((kind) => [
          kind,
          findings.filter((finding) => finding.kind === kind).length,
        ]),
      )
      // L14: where the project lives, where the app lends it (a cloud).
      const location = await agentProjectLocation(host)
        ?.location(set.documentId)
        .catch(() => null)
      return agentOk({
        setId: set.documentId,
        name: set.name,
        revisionId: set.revisionId,
        ...(location && { location }),
        // An archived set is still read by id; list_documents leaves it out by default.
        ...(entries.get(set.documentId)?.archived && { archived: true }),
        // The drawing phase (null: unknown; set_phase sets it).
        phase: set.phase ?? null,
        ...(discipline && { discipline }),
        members,
        ...(set.folders && { folders: set.folders }),
        // The project's info (client, address, bid date, number, location, project type, team,
        // measures); its estimates mirror it. PA-1: the team's names in `info.team` as before, its
        // rows (ids, job roles, accounts) in `team`.
        info: agentProjectInfo(set),
        team: set.team ?? [],
        findings: {
          total: findings.length,
          byKind,
          unchecked: findings.filter(isAgentFinding).length,
        },
        sheetLinks: set.sheetLinks ?? [],
        // TF8: the register's size, whatever the members are.
        sheets: registerSummary(set),
        ...(await drawingSummary(deps, host, set)),
      })
    },
  })

/**
 * What `get_project` adds from the drawing index (RY14, RY20), stored readings only: the phase the
 * title blocks' issue lines name (`titleBlockPhase`, with how many sheets' register issue names
 * another) and the references to sheets the project does not have (`indexIssues`). Nothing when
 * the drawings cannot be read or nothing is indexed.
 */
async function drawingSummary(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  set: ProjectDocument,
): Promise<Record<string, unknown>> {
  const drawings = await drawingsFor(deps, host, { setId: set.documentId }).catch(() => null)
  if (!drawings || 'refusal' in drawings) return {}
  // The register's issue of each sheet's current page.
  const issueNames = new Map((set.issues ?? []).map((issue) => [issue.id, issue.name]))
  const registerIssue = new Map<string, string>()
  for (const sheet of set.sheets ?? []) {
    const current = sheet.revisions[sheet.revisions.length - 1]
    const name = current && issueNames.get(current.issueId)
    if (name) registerIssue.set(`${current.documentId}|${current.pageId}`, name)
  }
  const sheets = drawings.indexes.flatMap((index) =>
    (index.sheets ?? []).map((sheet) => ({
      issue: sheet.issue ?? null,
      registerIssue: registerIssue.get(`${index.documentId}|${sheet.pageId}`) ?? null,
    })),
  )
  const phase = titleBlockPhaseOf(sheets)
  const unresolved = referenceChecks(drawings.indexes, {
    findings: drawings.findings,
    register: set.sheets,
  }).length
  return {
    ...(phase?.read && {
      titleBlockPhase: {
        ...phase,
        note: phase.agree
          ? `Every sheet's title block names ${phase.suggestedPhase}${set.phase && set.phase !== phase.suggestedPhase ? ` (the project says ${set.phase})` : ''}.`
          : `The title blocks name ${phase.phases.map((each) => `${each.phase} on ${each.sheets}`).join(', ')} of ${phase.sheets} sheets: ask before set_phase.`,
      },
    }),
    ...(drawings.indexes.length && {
      indexIssues: { unresolvedReferences: unresolved, listWith: 'get_index_issues' },
    }),
  }
}

// ── set_project_info ─────────────────────────────────────────────────────────────────────────────

/**
 * A project's info as the agent reads it: the project's `info` with the team's names as `team`
 * (project schema 29 keeps the team as rows beside `info`).
 */
export function agentProjectInfo(
  project: Pick<ProjectDocument, 'info' | 'team'>,
): ProjectInfo & { team?: string[] } {
  return { ...(project.info ?? {}), ...(project.team?.length && { team: teamNames(project.team) }) }
}

const PROJECT_INFO_TEXT = [
  'client',
  'address',
  'bidDate',
  'number',
  'location',
  'projectType',
] as const
const infoText = () => z.string().trim().min(1).optional()

const setProjectInfo = (deps: SetToolDeps) =>
  setTool({
    name: 'set_project_info',
    title: 'Set project info',
    description:
      'Sets a project’s info (project routes and motion, R10 to R12): client, address, bid date (YYYY-MM-DD), number, location, project type' +
      fullAppText(' (the tag rate tables are suggested by)') +
      ', its team (names, the whole list' +
      fullAppText('; a cloud project’s team is its members, set in People and roles') +
      ') and its measures (gross SF, SFED, SF of SOG and mat, CY…: the whole list, each name once' +
      fullAppText(', what its estimates’ history, benchmarks and rate tables read') +
      ').' +
      fullAppText(
        ' Every estimate homed in the project shows these (its own set_estimate_info refuses them).',
      ) +
      ' Fields not given stay; "clear" removes the named fields. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      client: infoText(),
      address: infoText(),
      bidDate: infoText().describe('YYYY-MM-DD'),
      number: infoText(),
      location: infoText(),
      projectType: infoText(),
      team: z.array(z.string().trim().min(1)).max(200).optional().describe('Replaces the team.'),
      measures: z
        .array(
          z.strictObject({
            name: z.string().trim().min(1),
            value: z.number().finite(),
            unit: z.string().trim().min(1),
          }),
        )
        .max(200)
        .optional()
        .describe('Replaces the list.'),
      clear: z
        .array(z.enum([...PROJECT_INFO_TEXT, 'team', 'measures']))
        .max(10)
        .optional()
        .describe('Fields to remove.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const { setId, team, measures, clear, dryRun, ...text } = input
      if (
        team === undefined &&
        measures === undefined &&
        !clear?.length &&
        !Object.values(text).some((value) => value !== undefined)
      )
        return agentRefusal('Give a field to set or clear.')
      if (text.bidDate && !/^\d{4}-\d{2}-\d{2}$/.test(text.bidDate))
        return agentRefusal('The bid date is a date as YYYY-MM-DD.')
      const names = new Set(measures?.map((measure) => measure.name.toLowerCase()))
      if (measures && names.size !== measures.length) return agentRefusal('Each measure name once.')
      const id = await setIdFor(deps, host, setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const outcome = await deps.editor.edit(
        id,
        'Set project info',
        (set) => {
          const next = reviseProjectDocument(set, (draft) => {
            const info = { ...draft.info }
            for (const name of PROJECT_INFO_TEXT)
              if (text[name] !== undefined) info[name] = text[name]
            if (measures !== undefined) info.measures = measures
            for (const name of clear ?? []) if (name !== 'team') delete info[name]
            draft.info = info
            // The names become rows; a name with a row keeps it (id, job role, account).
            if (team !== undefined) draft.team = teamFromNames(team, draft.team ?? [])
            if (clear?.includes('team')) delete draft.team
          })
          // The same info and team is no step.
          const same = (project: ProjectDocument) =>
            JSON.stringify([project.info ?? {}, project.team ?? []])
          return same(next) === same(set) ? set : next
        },
        { dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: id,
        info: agentProjectInfo(outcome.set),
        team: outcome.set.team ?? [],
        ...changeOut(outcome),
      })
    },
  })

// ── Disciplines ──────────────────────────────────────────────────────────────────────────────

const DISCIPLINE_LIST = SET_DISCIPLINES.map((d) => SET_DISCIPLINE_LABELS[d]).join(', ')

const disciplineFilter = z
  .string()
  .min(1)
  .optional()
  .describe(
    `Only the members of this discipline: ${DISCIPLINE_LIST} (a name, or a sheet prefix such as S or FP)`,
  )

const unknownDiscipline = (text: string) =>
  `“${text}” is not a discipline. Disciplines: ${DISCIPLINE_LIST}.`

const setMemberDiscipline = (deps: SetToolDeps) =>
  setTool({
    name: 'set_member_discipline',
    title: 'Set project member discipline',
    description: `Sets the discipline of project members (${DISCIPLINE_LIST}), as the project panel's Discipline menu does: when the guess from the sheet numbers was wrong, or a member has none. discipline null clears it. One undo step on the project (undo with scope project).`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      documentIds: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxReadIds),
      discipline: z.string().min(1).nullable(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      let discipline: SetDiscipline | null = null
      if (input.discipline !== null) {
        discipline = parseDiscipline(input.discipline)
        if (!discipline || !isSetDiscipline(discipline))
          return agentRefusal(unknownDiscipline(input.discipline))
      }
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      let missing: string[] = []
      const outcome = await deps.editor.edit(
        id,
        'Set discipline',
        (set) => {
          const present = new Set(set.members.map((member) => member.documentId))
          missing = input.documentIds.filter((documentId) => !present.has(documentId))
          return missing.length ? set : setMembersDiscipline(set, input.documentIds, discipline)
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      if (missing.length)
        return agentRefusal(
          `Not members of the project: ${missing.join(', ')} (get_project lists them).`,
        )
      return agentOk({
        setId: id,
        documentIds: input.documentIds,
        discipline,
        ...changeOut(outcome),
      })
    },
  })

// ── add_to_project ───────────────────────────────────────────────────────────────────────────────

const addToSet = (deps: SetToolDeps) =>
  setTool({
    name: 'add_to_project',
    title: 'Add to project',
    description:
      'Adds library documents to a project, at the end: PDFs' +
      fullAppText(
        ', designs (a design in a project opens from it and knows its project), estimates (the project’s bid, ES-3: its lines read the project’s PDFs)',
      ) +
      ' and detail boards (list_boards). A document already in the project is left where it is; nothing is copied. With createSet (a name) instead of setId, makes a new project of them. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      createSet: z.string().min(1).max(200).optional().describe('Make a new project of this name'),
      documentIds: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxReadIds),
      discipline: z
        .string()
        .min(1)
        .optional()
        .describe(
          'The discipline of the documents added; absent: guessed from each PDF’s sheet numbers',
        ),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (input.createSet && input.setId) return agentRefusal('Name setId or createSet, not both.')
      const entries = new Map((await deps.library.listLibrary()).map((entry) => [entry.id, entry]))
      const members: ProjectMember[] = []
      for (const id of input.documentIds) {
        const entry = entries.get(id)
        if (!entry) return agentRefusal(`“${id}” is not in the library (list_documents).`)
        if (entry.trashed) return agentRefusal(`“${entry.name}” is in Trash.`)
        if (
          entry.kind !== 'pdf' &&
          entry.kind !== 'design' &&
          entry.kind !== 'estimate' &&
          entry.kind !== 'board'
        )
          return agentRefusal(
            `“${entry.name}” is a ${entry.kind}; a project holds PDFs${fullAppText(', designs, estimates')} and detail boards.`,
          )
        // A PDF's sheet numbers guess its discipline (set schema 5, A11).
        const read = entry.kind === 'pdf' ? await deps.reader.target(null, id) : null
        const document = read && !('refusal' in read) ? read.document : null
        const member = setMemberFor(
          document
            ? { documentId: id, name: entry.name, source: document.source, pages: document.pages }
            : { documentId: id, name: entry.name },
          null,
          entry.kind,
        )
        const chosen = input.discipline ? parseDiscipline(input.discipline) : null
        if (input.discipline && !chosen) return agentRefusal(unknownDiscipline(input.discipline))
        if (chosen) member.discipline = chosen
        members.push(member)
      }
      if (input.createSet) {
        const set = createProjectDocument({ name: input.createSet, members })
        if (input.dryRun)
          return agentOk({ dryRun: true, wouldCreate: set.name, members: members.length })
        const saved = deps.library.createProject
          ? await deps.library.createProject(set.name, members)
          : await deps.library.saveProject(set, null)
        const notice = referenceNotice(referencedOnSave(saved))
        return agentOk({
          ...projectWrite(saved.documentId),
          name: saved.name,
          created: true,
          members: saved.members.length,
          ...(notice ? { message: notice } : {}),
        })
      }
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const outcome = await deps.editor.edit(
        id,
        'Add to set',
        (set) => addSetMembers(set, members),
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: id,
        members: visibleMembers(outcome.set).map((member) => ({
          documentId: member.documentId,
          kind: projectMemberKind(member),
          discipline: member.discipline ?? null,
          ...(member.role === 'reference' ? { reference: true } : {}),
        })),
        ...changeOut(outcome),
      })
    },
  })

// ── record_findings ──────────────────────────────────────────────────────────────────────────

const FINDINGS_HELP = `Kinds: classification { entry, field (${CLASSIFICATION_FIELDS.join(', ')}), value } (a table's kind or key column, a view's level, a sheet's discipline); correction { entry, field, value (null: not what it seems), attachTo? }; element { elementKind (${ELEMENT_KINDS.join(', ')}; other with otherKind), mark, row? { table, index from 0 }, properties?, occurrences [{ page, at, tagId?, shapeId?, markupId? }] }; exclusion { reason, scope }; note { text, scope }. An entry is { documentId?, page, entryId } of the drawing index (view:…, table:…, tag:…, callout:…, sheet:…); its box is taken from the index so the finding re-attaches after a re-run. Every finding has source (default agent), confidence 0 to 1 (default 1) and evidence? [{ documentId?, page, boxes? }]. Points and boxes in PDF points from the lower left.`

const recordFindings = (deps: SetToolDeps) =>
  setTool({
    name: 'record_findings',
    title: 'Record findings',
    description: `Saves confirmed facts about the drawings in the project (they survive reloads and sessions, unlike the readers' output): ${FINDINGS_HELP} Findings the agent records read "Agent" until the user checks them. A PDF in no project gets no findings: with makeSet true a new project "Project set for <name>" holding it is made first (one home for the facts). One undo step on the project (undo with scope project).`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      findings: z.array(findingInput).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
      makeSet: z
        .boolean()
        .optional()
        .describe('true: when the PDF is in no project, make a one-PDF project for it first'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const index = findingIndexOf(deps) ?? NO_INDEX
      const places = new Places(deps, host, index)
      const saved: FindingInput[] = []
      for (const finding of input.findings) {
        const out = await savedFinding(places, finding)
        if (refused(out)) return agentRefusal(out.refusal)
        saved.push(out)
      }
      const pdfIds = [
        ...new Set(saved.flatMap((finding) => findingDocumentIds(finding as SetFinding))),
      ]
      let id = await setIdFor(deps, host, input.setId, pdfIds)
      if (typeof id !== 'string') {
        // Q5: a PDF in no set: offer (or with makeSet, make) a set of it.
        const alone = id.inNoSet ?? (pdfIds.length === 1 ? pdfIds[0] : undefined)
        const sets = alone ? await deps.library.projectsContaining(alone).catch(() => []) : []
        if (!alone || sets.length)
          return agentRefusal(
            sets.length > 1
              ? `The PDF is in ${sets.length} sets: ${listNames(sets)}. Name one with setId.`
              : id.refusal,
          )
        const entry = (await deps.library.listLibrary()).find((item) => item.id === alone)
        if (!entry || entry.kind !== 'pdf')
          return agentRefusal(
            `${id.refusal} Findings are kept in a project; add the document to one with add_to_project.`,
          )
        const name = `Project set for ${entry.name}`
        if (!input.makeSet)
          return agentRefusal(
            `“${entry.name}” is in no project, and findings are kept in a project (one home for confirmed facts). Call again with makeSet: true to make “${name}” holding it, or add it to a project with add_to_project.`,
          )
        if (input.dryRun) {
          const { added, errors } = addFindings([], saved)
          if (errors.length) return agentRefusal(errors.slice(0, 5).join(' '))
          return agentOk({
            dryRun: true,
            wouldCreate: name,
            findings: added.map((f) => findingOut(f)),
          })
        }
        const firstMembers = [setMemberFor({ documentId: entry.id, name: entry.name })]
        const set = deps.library.createProject
          ? await deps.library.createProject(name, firstMembers)
          : await deps.library.saveProject(
              createProjectDocument({ name, members: firstMembers }),
              null,
            )
        id = set.documentId
      }
      let added: SetFinding[] = []
      const outcome = await deps.editor.edit(
        id,
        input.findings.length === 1 ? 'Record finding' : 'Record findings',
        (set) => {
          const result = addFindings(set.findings ?? [], saved)
          if (result.errors.length) return result.errors.slice(0, 10).join(' ')
          added = result.added
          return reviseProjectDocument(set, (draft) => {
            draft.findings = result.findings
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      const attachments = await Promise.all(
        added.map((finding) => findingAttachment(finding, index, membersOf(outcome.set))),
      )
      return agentOk({
        setId: id,
        findings: added.map((finding, i) => findingOut(finding, attachments[i])),
        ...changeOut(outcome),
      })
    },
  })

// ── edit_findings ────────────────────────────────────────────────────────────────────────────

const editFindingsTool = (deps: SetToolDeps) =>
  setTool({
    name: 'edit_findings',
    title: 'Edit findings',
    description:
      'Changes findings of the project by id: each edit names the id and the fields to change, in record_findings\' form (null removes an optional field; a correction\'s value null means "not what it seems"); the kind cannot change. An edited finding reads "Agent" again until the user checks it. reattach: true (or ids) re-attaches detached findings (get_project_findings status detached) to the one index entry of the same kind near their old place, where there is one. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      edits: z
        .array(
          z.strictObject({ id: z.string().min(1), changes: z.record(z.string(), z.unknown()) }),
        )
        .max(AGENT_LIMITS.maxRecordsPerEdit)
        .default([]),
      reattach: z.union([z.literal(true), z.array(z.string().min(1)).min(1)]).optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (!input.edits.length && !input.reattach) return agentRefusal('Name edits or reattach.')
      const set = await readSetFor(deps, host, input.setId)
      if (refused(set)) return agentRefusal(set.refusal)
      const index = findingIndexOf(deps) ?? NO_INDEX
      const places = new Places(deps, host, index)
      const findings = set.findings ?? []
      // The changes in saved form, checked against each finding's kind.
      const changes: ({ id: string } & Record<string, unknown>)[] = []
      for (const edit of input.edits) {
        const finding = findings.find((item) => item.id === edit.id)
        if (!finding)
          return agentRefusal(`No finding has the id “${edit.id}” (get_project_findings).`)
        const { kind: _kind, id: _id, ...rest } = edit.changes
        if ('confirmed' in rest) return agentRefusal('Only the user confirms findings.')
        // A view's fit is written by fit_view.
        if (finding.kind === 'fit')
          return agentRefusal(`“${edit.id}” is a saved fit: change it with fit_view.`)
        const schema = (KIND_SCHEMAS[finding.kind] as unknown as z.ZodObject)
          .omit({ kind: true, id: true } as never)
          .partial()
        const nulls = Object.entries(rest).filter(([, value]) => value === null)
        const parsed = schema.safeParse(
          Object.fromEntries(
            Object.entries(rest).filter(
              ([key, value]) =>
                value !== null || (finding.kind === 'correction' && key === 'value'),
            ),
          ),
        )
        if (!parsed.success)
          return agentRefusal(`Edit of “${edit.id}”: ${zodIssuesText(parsed.error, '')}`)
        const change: { id: string } & Record<string, unknown> = { id: edit.id, confirmed: null }
        for (const [key, value] of Object.entries(parsed.data as Record<string, unknown>)) {
          if (!(key in rest)) continue // a default the input did not give
          const saved = await savedField(places, key, value)
          if (refused(saved)) return agentRefusal(saved.refusal)
          change[key] = saved
        }
        for (const [key] of nulls)
          if (!(finding.kind === 'correction' && key === 'value')) change[key] = null
        changes.push(change)
      }
      const wanted = input.reattach === true || !input.reattach ? null : new Set(input.reattach)
      // Re-attachments (their new boxes too), computed inside the edit on the findings it saves.
      const reattached = new Set<string>()
      let edited: SetFinding[] = []
      const outcome = await deps.editor.edit(
        set.documentId,
        changes.length ? 'Edit findings' : 'Re-attach findings',
        async (current) => {
          const result = editFindings(current.findings ?? [], changes)
          if (result.errors.length) return result.errors.slice(0, 10).join(' ')
          reattached.clear()
          const next: SetFinding[] = []
          for (const finding of result.findings) {
            const moved =
              input.reattach && (!wanted || wanted.has(finding.id))
                ? await reattachedFinding(finding, index, membersOf(current))
                : null
            if (moved) reattached.add(finding.id)
            next.push(moved ?? finding)
          }
          edited = next.filter(
            (finding) => changes.some((c) => c.id === finding.id) || reattached.has(finding.id),
          )
          if (JSON.stringify(next) === JSON.stringify(current.findings ?? [])) return current
          return reviseProjectDocument(current, (draft) => {
            draft.findings = next
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      const attachments = await Promise.all(
        edited.map((finding) => findingAttachment(finding, index, membersOf(outcome.set))),
      )
      return agentOk({
        setId: set.documentId,
        findings: edited.map((finding, i) => findingOut(finding, attachments[i])),
        ...(input.reattach && { reattached: [...reattached] }),
        ...changeOut(outcome),
      })
    },
  })

// ── delete_findings ──────────────────────────────────────────────────────────────────────────

const deleteFindingsTool = (deps: SetToolDeps) =>
  setTool({
    name: 'delete_findings',
    title: 'Delete findings',
    description:
      'Deletes findings of the project by id. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      ids: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const outcome = await deps.editor.edit(
        id,
        input.ids.length === 1 ? 'Delete finding' : 'Delete findings',
        (set) => {
          const result = deleteFindings(set.findings ?? [], input.ids)
          if (result.missing.length)
            return `No finding has the id ${result.missing.map((item) => `“${item}”`).join(', ')}.`
          return reviseProjectDocument(set, (draft) => {
            draft.findings = result.findings
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({ setId: id, deleted: input.ids, ...changeOut(outcome) })
    },
  })

// ── get_project_findings ─────────────────────────────────────────────────────────────────────────────

/** The pages a finding names, as `documentId/pageId`. */
function findingPages(finding: SetFinding): Set<string> {
  const pages = new Set<string>()
  for (const item of finding.evidence ?? []) pages.add(`${item.documentId}/${item.pageId}`)
  for (const { ref } of findingRefs(finding)) pages.add(`${ref.documentId}/${ref.pageId}`)
  if (finding.kind === 'element')
    for (const item of finding.occurrences) pages.add(`${item.documentId}/${item.pageId}`)
  if ((finding.kind === 'note' || finding.kind === 'exclusion') && finding.scope.pageId)
    pages.add(`${finding.scope.documentId}/${finding.scope.pageId}`)
  return pages
}

const getFindingsTool = (deps: SetToolDeps) =>
  setTool({
    name: 'get_project_findings',
    title: 'Get findings',
    description:
      'The confirmed facts of the project, filtered by kind, element kind, mark, ids, a document or a page, checked state (unchecked: still "Agent") and status. Each finding comes as saved, with checked (false while it reads "Agent") and its status against the drawing index: attached, detached (its entry is gone after a re-run; reattachable names the entry near its old place, edit_findings { reattach } takes it), orphaned (reason member: its document is no longer in the project; page: its page is no longer in the document), unknown (the page is not indexed now) or none (it names no index entry).',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      kind: z.enum(FINDING_KINDS).optional(),
      elementKind: z.enum(ELEMENT_KINDS).optional(),
      mark: z.string().optional().describe('Elements of this mark (case-insensitive)'),
      ids: z.array(z.string().min(1)).max(AGENT_LIMITS.maxReadIds).optional(),
      scope: z
        .strictObject({ documentId: z.string().min(1), page: drawingPageInput.optional() })
        .optional()
        .describe('Findings naming this document (and page)'),
      checked: z.boolean().optional().describe('false: only those still reading "Agent"'),
      status: z.enum(['attached', 'detached', 'orphaned', 'unknown', 'none']).optional(),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(AGENT_LIMITS.maxListedRecords).default(200),
    }),
    async run(host, input) {
      const set = await readSetFor(deps, host, input.setId)
      if (refused(set)) return agentRefusal(set.refusal)
      const index = findingIndexOf(deps) ?? NO_INDEX
      let page: string | null = null
      if (input.scope?.page !== undefined) {
        const place = await new Places(deps, host, index).page(
          input.scope.documentId,
          input.scope.page,
        )
        if (refused(place)) return agentRefusal(place.refusal)
        page = `${place.documentId}/${place.pageId}`
      }
      const ids = input.ids ? new Set(input.ids) : null
      const mark = input.mark?.trim().toLowerCase()
      const matching = (set.findings ?? []).filter(
        (finding) =>
          (!input.kind || finding.kind === input.kind) &&
          (!input.elementKind ||
            (finding.kind === 'element' && finding.elementKind === input.elementKind)) &&
          (mark === undefined ||
            (finding.kind === 'element' && finding.mark.toLowerCase() === mark)) &&
          (!ids || ids.has(finding.id)) &&
          (input.checked === undefined || input.checked !== isAgentFinding(finding)) &&
          (!input.scope || findingDocumentIds(finding).includes(input.scope.documentId)) &&
          (!page || findingPages(finding).has(page)),
      )
      const out = []
      let skipped = 0
      let total = 0
      const members = membersOf(set)
      for (const finding of matching) {
        const attachment = await findingAttachment(finding, index, members)
        if (input.status && attachment.status !== input.status) continue
        total++
        if (skipped < input.offset) {
          skipped++
          continue
        }
        if (out.length < input.limit) out.push(findingOut(finding, attachment))
      }
      return agentOk({
        setId: set.documentId,
        name: set.name,
        total,
        findings: out,
        ...(input.offset + out.length < total && { nextOffset: input.offset + out.length }),
      })
    },
  })

// ── undo_project_edit ────────────────────────────────────────────────────────────────────────────

const undoSetEdit = (deps: SetToolDeps) =>
  setTool({
    name: 'undo_project_edit',
    title: 'Undo project edit',
    description:
      'Undoes the last edit of the project made in this window (record_findings, edit_findings, delete_findings, add_to_project), or with redo true redoes the last undone one. A project’s edits are steps of the project, not of the open document, so undo leaves the document alone. Refused when the project changed since in another way.',
    effect: 'edit',
    // Run as undo { scope: "project" }; `undo_project_edit` is its old name (AT2).
    scopeOf: { tool: 'undo', scope: 'project' },
    input: z.strictObject({ setId: setIdField, redo: z.boolean().default(false) }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const outcome = await deps.editor.undo(id, input.redo)
      const refusal = editRefusal(outcome)
      if (refusal) return refusal
      return agentOk({
        setId: id,
        [input.redo ? 'redone' : 'undone']: (outcome as { label?: string }).label ?? null,
      })
    },
  })

/** The set tools over `deps`. */
export function createPdfSetTools(deps: SetToolDeps): AnyAgentTool[] {
  return [
    getSet(deps),
    setProjectInfo(deps),
    addToSet(deps),
    setMemberDiscipline(deps),
    recordFindings(deps),
    editFindingsTool(deps),
    deleteFindingsTool(deps),
    getFindingsTool(deps),
    undoSetEdit(deps),
  ] as AnyAgentTool[]
}
