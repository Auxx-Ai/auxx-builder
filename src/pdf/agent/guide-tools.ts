/**
 * The takeoff guide tools ("How the agent receives it" 1 and 2):
 *
 * - `get_takeoff_guide`: the merged guides' index (id, kind, title, summary, source) for the
 *   takeoff's phase and an element, per discipline, each naming its guide (id, name, version); says
 *   when the phase is unknown, and plainly when the project lists no guide for a discipline (no
 *   starter fallback);
 * - `get_guide_entries`: full entries by id;
 * - `propose_guide_change`: saves a suggestion on the workspace guide (never edits an entry);
 * - `list_project_guides`, `add_project_guide`, `remove_project_guide`: the project's list of
 *   workspace guides, edited by its Admins and Editors, one undo step each;
 * - `set_phase`: the drawing phase of a Set, of one member (its override), or of a PDF in no Set.
 *
 * Library tools: `documentKind: 'any'` and no document needed, registered app-wide with the PDF
 * read tools (`./read-entry.ts`), so they work with a design, a PDF or nothing open. The takeoff
 * they read (phase, project layers) is the one of `documentId`/`setId`, else of the open document
 * (`../../guides/source.ts`). Every read is logged for the Agent activity tile.
 */
import { z } from 'zod'
import { recordAgentActivity } from '../../agent/core/activity'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { GUIDE_AGENT_LIMITS, GUIDE_INSTRUCTION } from '../../config/agent-policy'
import { APP_NAME, LIBRARY_GUIDE, PDF_ONLY, fullAppText } from '../../config/app-edition'
import { projectGuideEditRefusal } from '../../agent/core/project-access'
import { createGuideDocument, type GuideDocument } from '../../guides/document'
import { nextEntryId } from '../../guides/layer-edit'
import { activeEntries, type MergedGuide, mergeGuide } from '../../guides/merge'
import {
  GUIDE_DISCIPLINE,
  GUIDE_DISCIPLINE_LABELS,
  GUIDE_ENTRY_KINDS,
  type GuideEntry,
  type GuideSuggestion,
  guideDisciplineLabel,
  guideEntryIdSchema,
  guideEntryPatchSchema,
  guideEntrySchema,
  guideSuggestionSchema,
  zodErrors,
} from '../../guides/model'
import {
  DRAWING_PHASE_LABELS,
  DRAWING_PHASES,
  type DrawingPhase,
  drawingPhaseSchema,
} from '../../guides/phase'
import {
  addProjectGuide,
  projectGuidesResolved,
  projectGuidesUsed,
  removeProjectGuide,
  resolveProjectGuides,
} from '../../guides/project-guides'
import type { TakeoffGuideState } from '../../guides/project-state'
import { guideEntriesById, guideIndex } from '../../guides/select'
import {
  type GuideSource,
  type GuideTakeoff,
  guideSource,
  readTakeoffGuides,
} from '../../guides/source'
import { starterGuide, STARTER_GUIDES, startersFor } from '../../guides/starters'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import { guideTakeoffFor } from './guide-takeoff'
import type { PdfAgentHost } from './host'
import { openProjectOf } from './open-pdfs'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import { changeOut, openDocumentId, type SetToolDeps, setTool } from './set-tools'
import { newId } from './ids'

const PHASE_LIST = DRAWING_PHASES.map((phase) => `${phase} (${DRAWING_PHASE_LABELS[phase]})`).join(
  ', ',
)

const documentField = z
  .string()
  .min(1)
  .optional()
  .describe(
    `The document whose takeoff is meant (a PDF${fullAppText(', a design')} or a project member, list_documents). Absent: the open document.`,
  )
const setField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'A project (list_documents { kind: "project" }): its phase and guide adjustments. Absent: the project of the document.',
  )

const takeoffOut = (takeoff: GuideTakeoff | null) =>
  takeoff
    ? {
        owner: takeoff.owner,
        ...(takeoff.documentId && { documentId: takeoff.documentId }),
        phase: takeoff.phase ?? null,
        phaseFrom: takeoff.phaseFrom,
      }
    : null

/** The discipline id `text` names (an id or a label, any case), or null. */
function disciplineOf(text: string, guides: readonly MergedGuide[]): string | null {
  const wanted = text.trim().toLowerCase()
  for (const guide of guides)
    if (
      guide.discipline === wanted ||
      guideDisciplineLabel(guide.discipline).toLowerCase() === wanted
    )
      return guide.discipline
  return null
}

/**
 * How many entries of `guide` the project changes: adds, edits a field of, or switches off (with
 * its changes naming an entry gone), as the project's list counts them (`projectGuidesUsed`).
 */
const projectChangeCount = (guide: MergedGuide): number =>
  guide.entries.filter(
    (merged) =>
      merged.origin === 'project' ||
      merged.off === 'project' ||
      Object.values(merged.fieldSources).includes('project'),
  ).length + guide.orphans.filter((orphan) => orphan.layer === 'project').length

/**
 * The discipline `text` names when no guide read has it: a known discipline (id or label, any
 * case), else the text as an id when it is one; with its label for the answer.
 */
function namedDiscipline(text: string): { discipline: string | null; label: string } {
  const wanted = text.trim().toLowerCase()
  for (const [id, label] of Object.entries(GUIDE_DISCIPLINE_LABELS))
    if (id === wanted || label.toLowerCase() === wanted) return { discipline: id, label }
  const id = wanted.replaceAll(/\s+/g, '-')
  return GUIDE_DISCIPLINE.test(id)
    ? { discipline: id, label: guideDisciplineLabel(id) }
    : { discipline: null, label: text.trim() }
}

/** The guide a merged guide reads (PG16): the workspace guide's id, name and version, or the starter's. */
const guideRef = (guide: MergedGuide) =>
  guide.company
    ? { guideId: guide.company.documentId, name: guide.name, version: guide.company.version }
    : {
        guideId: guide.starter?.id ?? null,
        name: guide.name,
        version: guide.starter?.version ?? null,
        starter: true as const,
      }

/** Whether `takeoff` reads a project's list of guides (PG9, PG12): then no starter is read. */
const readsProjectList = (takeoff: GuideTakeoff | null): boolean =>
  takeoff?.owner.kind === 'project' && projectGuidesResolved(takeoff.state)

/** The listed guides of `state` the library no longer has (`guides` read without them). */
const missingListed = (state: TakeoffGuideState | undefined, guides: readonly MergedGuide[]) =>
  (state?.used ?? []).filter(
    (use) => !guides.some((guide) => guide.company?.documentId === use.guideId),
  )

const PROJECT_LIST_NEXT = `list_project_guides lists the project’s guides; add_project_guide adds a ${LIBRARY_GUIDE} when the person asks. Tell the person instead of taking the discipline off without a guide.`

const PHASE_UNKNOWN_NOTE =
  'The drawing phase is unknown, so every entry is listed (entries for other phases too). get_project’s titleBlockPhase gives the phase the title blocks’ issue lines name (suggestedPhase): when every sheet’s title block agrees (agree: true), call set_phase with it yourself and tell the person; otherwise ask the person, then set_phase.'

// ── get_takeoff_guide ────────────────────────────────────────────────────────────────────────

const getTakeoffGuide = setTool({
  name: 'get_takeoff_guide',
  title: 'Get takeoff guide',
  description: `How this company takes off a discipline: the index of the takeoff guide the project lists for it (the ${LIBRARY_GUIDE} and the project's changes, merged; each guide named by id, name and version) with each entry's id, kind (procedure, measurement-rule, assumption, checklist-item, term, example), title, one-line summary and source. Read the bodies you need with get_guide_entries. ${GUIDE_INSTRUCTION} discipline (concrete, rebar, …) narrows to one guide; when the project lists none for it, noGuide says so (no starter is read): tell the person. phase (${PHASE_LIST}) overrides the takeoff's phase; element ("slab edge", "depression") lists the entries for that element plus general ones. The phase comes from the project or PDF (get_project, get_context); when it is unknown every entry is listed and phaseUnknown says so.`,
  effect: 'read',
  input: z.strictObject({
    discipline: z.string().min(1).max(60).optional().describe('A discipline id or name (Concrete)'),
    phase: drawingPhaseSchema.optional().describe('The drawing phase to list entries for'),
    element: z.string().min(1).max(120).optional().describe('An element keyword (slab edge)'),
    documentId: documentField,
    setId: setField,
  }),
  async run(host, input) {
    const source = guideSource()
    const takeoff = await guideTakeoffFor(source, host, input)
    const all = await readTakeoffGuides(source, takeoff)
    const listed = readsProjectList(takeoff)
    const missing = listed ? missingListed(takeoff?.state, all) : []
    const where = listed ? 'in this project' : 'in the library'
    const available = all.map(
      (guide) => `${guide.discipline} (${guideDisciplineLabel(guide.discipline)})`,
    )
    const noGuide = (discipline: string | null, label: string) => {
      const lost = missing.find((use) => use.discipline === discipline)
      return agentOk({
        takeoff: takeoffOut(takeoff),
        projectList: listed,
        guides: [],
        noGuide: { discipline, label },
        note: lost
          ? `No ${label} guide in this project: it lists the ${LIBRARY_GUIDE} ${lost.guideId}, which the library no longer has.`
          : `No ${label} guide ${where}.${available.length ? ` Guides ${where}: ${available.join(', ')}.` : ''}`,
        next: listed
          ? PROJECT_LIST_NEXT
          : 'Tell the person; a workspace admin makes a guide for it (New guide…).',
      })
    }
    let guides = all
    if (input.discipline) {
      const discipline = disciplineOf(input.discipline, all)
      if (!discipline) {
        const named = namedDiscipline(input.discipline)
        return noGuide(named.discipline, named.label)
      }
      guides = all.filter((guide) => guide.discipline === discipline)
    } else if (!all.length)
      return agentOk({
        takeoff: takeoffOut(takeoff),
        projectList: listed,
        guides: [],
        noGuide: { discipline: null, label: null },
        note: listed
          ? `This project lists no takeoff guide${missing.length ? ` the library still has (${missing.map((use) => use.guideId).join(', ')} are gone)` : ''}.`
          : 'There is no takeoff guide in the library or the app yet.',
        next: listed
          ? PROJECT_LIST_NEXT
          : 'Tell the person; a workspace admin makes a guide (New guide…).',
      })
    const phase: DrawingPhase | undefined = input.phase ?? takeoff?.phase
    const indexes = guides.map((guide) => ({
      label: guideDisciplineLabel(guide.discipline),
      // PG15: the guide the Agent panel's Using guides strip names and opens.
      ...(guide.company && { guideId: guide.company.documentId }),
      projectChanges: projectChangeCount(guide),
      guide: guideRef(guide),
      ...guideIndex(guide, { phase, ...(input.element && { element: input.element }) }),
    }))
    const entryCount = indexes.reduce((sum, index) => sum + index.entries.length, 0)
    recordAgentActivity(
      {
        kind: 'guide-index',
        disciplines: guides.map((guide) => guide.discipline),
        phase: phase ?? null,
        entryCount,
      },
      { documentId: takeoff?.owner.id },
    )
    return agentOk({
      takeoff: takeoffOut(takeoff),
      projectList: listed,
      phase: phase ?? null,
      phaseUnknown: !phase,
      ...(!phase && { note: PHASE_UNKNOWN_NOTE }),
      ...(missing.length &&
        !input.discipline && {
          missingGuides: missing.map((use) => ({
            guideId: use.guideId,
            discipline: use.discipline,
            note: `The project lists this ${guideDisciplineLabel(use.discipline)} guide; the library no longer has it.`,
          })),
        }),
      guides: indexes,
      next: 'get_guide_entries { ids } reads the entries you need (procedures first, then the measurement rules of what you take off).',
    })
  },
})

// ── get_guide_entries ────────────────────────────────────────────────────────────────────────

const getGuideEntries = setTool({
  name: 'get_guide_entries',
  title: 'Get guide entries',
  description: `Full takeoff guide entries by id (from get_takeoff_guide or a tool result's guide block): title, summary, body (Markdown), when it applies (phases, elements, conditions, categories), links, and for assumptions the allowance formula, its inputs and the qualification text. At most ${GUIDE_AGENT_LIMITS.maxEntryIds} ids per call. Entries the takeoff's guide adjustments switched off are reported missing.`,
  effect: 'read',
  input: z.strictObject({
    ids: z.array(guideEntryIdSchema).min(1).max(GUIDE_AGENT_LIMITS.maxEntryIds),
    documentId: documentField,
    setId: setField,
  }),
  async run(host, input) {
    const source = guideSource()
    const takeoff = await guideTakeoffFor(source, host, input)
    const guides = await readTakeoffGuides(source, takeoff)
    const { entries, missing } = guideEntriesById(guides, input.ids)
    const phase = takeoff?.phase
    recordAgentActivity(
      {
        kind: 'guide-entries',
        entries: entries.map((entry) => ({
          id: entry.id,
          title: entry.title,
          discipline: entry.discipline,
        })),
        ...(missing.length && { missing }),
      },
      { documentId: takeoff?.owner.id },
    )
    return agentOk({
      entries: entries.map((entry) => {
        const phases = entry.appliesWhen?.phases
        return phase && phases?.length && !phases.includes(phase)
          ? { ...entry, notAtPhase: `Applies at ${phases.join(', ')}, not at ${phase}.` }
          : entry
      }),
      ...(missing.length && {
        missing,
        note: readsProjectList(takeoff)
          ? 'No guide this project lists has these ids (or the project switched them off); only the project’s guides are read (list_project_guides). get_takeoff_guide lists the ids.'
          : 'No guide has these ids (or the project switched them off). get_takeoff_guide lists the ids.',
      }),
    })
  },
})

// ── propose_guide_change ─────────────────────────────────────────────────────────────────────

const proposedEntry = guideEntryPatchSchema
  .safeExtend({ kind: z.enum(GUIDE_ENTRY_KINDS) })
  .describe(
    'The new entry: kind, title, summary (one line), body (Markdown) and optionally appliesWhen, links; for an assumption also allowance, inputs, qualification, categorySets.',
  )

/** The company guide `guideId` names (its id, its starter's id or its discipline), or a new one. */
async function targetGuide(
  source: GuideSource,
  guideId: string,
): Promise<{ guide: GuideDocument; created: boolean } | { refusal: string }> {
  const company = await source.companyGuides()
  const byId = company.find((guide) => guide.documentId === guideId)
  if (byId) return { guide: byId, created: false }
  const wanted = guideId.trim().toLowerCase()
  const starter =
    starterGuide(guideId) ??
    STARTER_GUIDES.find(
      (candidate) =>
        candidate.discipline === wanted ||
        guideDisciplineLabel(candidate.discipline).toLowerCase() === wanted,
    )
  const discipline =
    starter?.discipline ??
    company.find(
      (guide) =>
        guide.discipline === wanted ||
        guideDisciplineLabel(guide.discipline).toLowerCase() === wanted,
    )?.discipline
  if (!discipline)
    return {
      refusal: `There is no guide “${guideId}”. Name a guide by its id, its starter (auxx-concrete) or its discipline (get_takeoff_guide lists them).`,
    }
  const own = company.find(
    (guide) => guide.discipline === discipline && (!starter || guide.starter?.id === starter.id),
  )
  if (own) return { guide: own, created: false }
  const follows = starter ?? startersFor(discipline)[0]
  return {
    guide: createGuideDocument({
      name: `${guideDisciplineLabel(discipline)} guide`,
      discipline,
      ...(follows && { starter: { id: follows.id, version: follows.version } }),
    }),
    created: true,
  }
}

/** The guide as one new revision with `suggestion` added; its `version` (its entries') kept. */
function withSuggestion(guide: GuideDocument, suggestion: GuideSuggestion): GuideDocument {
  const next = structuredClone(guide)
  next.suggestions = [...(next.suggestions ?? []), suggestion]
  next.parentRevisionId = guide.revisionId
  next.revisionId = newId()
  next.modifiedAt = new Date().toISOString()
  return next
}

const proposeGuideChange = setTool({
  name: 'propose_guide_change',
  title: 'Propose guide change',
  description: `Suggests a change to the ${PDF_ONLY ? 'library' : 'workspace'}'s takeoff guide when the user corrects how you took something off: change "add" (a new entry), "edit" (fields of entryId) or "off" (switch entryId off), with the reason and optionally an example (a page and markups). The suggestion is saved on the ${LIBRARY_GUIDE} for ${PDF_ONLY ? 'the user' : 'a workspace admin'} to accept, edit or dismiss in the guide editor; the guide itself does not change and nothing applies until an admin accepts. It never changes a project: which guides a project uses is changed with add_project_guide and remove_project_guide, and a project’s own changes to a guide are made in the project. guideId: the guide's id, its starter's id (auxx-concrete) or its discipline (concrete); a discipline without a ${LIBRARY_GUIDE} gets one that follows the starter. dryRun checks it without saving.`,
  effect: 'edit',
  input: z.strictObject({
    guideId: z.string().min(1).max(200),
    change: z.enum(['add', 'edit', 'off']),
    entryId: guideEntryIdSchema.optional().describe('The entry to edit or switch off'),
    entry: proposedEntry.optional(),
    fields: guideEntryPatchSchema
      .optional()
      .describe(
        'The fields to change (title, summary, body, appliesWhen, …), with their new values',
      ),
    reason: z.string().trim().min(1).max(4000).describe('Why: what the user said or showed'),
    example: z
      .strictObject({
        documentId: z.string().min(1),
        pageId: z.string().min(1).optional(),
        markupIds: z.array(z.string().min(1)).max(200).optional(),
      })
      .optional(),
    dryRun: dryRunField,
  }),
  async run(_host, input) {
    const source = guideSource()
    if (!source) return agentRefusal('Guides cannot be changed here: the library is not available.')
    if (input.change === 'add' && (!input.entry || input.entryId || input.fields))
      return agentRefusal('change "add" takes entry (and no entryId or fields).')
    if (input.change === 'edit' && (!input.entryId || !input.fields || input.entry))
      return agentRefusal('change "edit" takes entryId and fields.')
    if (input.change === 'off' && (!input.entryId || input.entry || input.fields))
      return agentRefusal('change "off" takes entryId only.')
    const target = await targetGuide(source, input.guideId).catch((error: unknown) => ({
      refusal: error instanceof Error ? error.message : String(error),
    }))
    if ('refusal' in target) return agentRefusal(target.refusal)
    const { guide, created } = target
    const starter = guide.starter ? starterGuide(guide.starter.id) : undefined
    const merged = mergeGuide({ ...(starter && { starter }), company: guide })
    const entries = activeEntries(merged)
    const existing = input.entryId
      ? entries.find((item) => item.entry.id === input.entryId)
      : undefined
    if (input.entryId && !existing)
      return agentRefusal(
        `The guide “${guide.name}” has no entry ${input.entryId} (or it is switched off). get_takeoff_guide lists the ids.`,
      )
    let entry: GuideEntry | undefined
    if (input.entry) {
      const ids = [
        ...merged.entries.map((item) => item.entry.id),
        ...(guide.suggestions ?? []).flatMap((s) => (s.entry ? [s.entry.id] : [])),
      ]
      const candidate = {
        ...input.entry,
        id: nextEntryId('SUG', ids),
        summary: input.entry.summary ?? '',
        body: input.entry.body ?? '',
      }
      const read = guideEntrySchema.safeParse(candidate)
      if (!read.success) return agentRefusal(zodErrors(read.error, 'The entry').join(' '))
      entry = read.data
    }
    const suggestion: GuideSuggestion = {
      id: newId(),
      change: input.change,
      ...(input.entryId && { entryId: input.entryId }),
      ...(entry && { entry }),
      ...(input.fields && { fields: input.fields }),
      reason: input.reason,
      ...(input.example && { example: input.example }),
      by: 'Agent',
      at: new Date().toISOString(),
    }
    const checked = guideSuggestionSchema.safeParse(suggestion)
    if (!checked.success) return agentRefusal(zodErrors(checked.error, 'The suggestion').join(' '))
    const title = entry?.title ?? existing?.entry.title ?? input.entryId ?? ''
    const out = {
      guideId: guide.documentId,
      guide: guide.name,
      ...(created && { createdGuide: true }),
      suggestion: {
        id: suggestion.id,
        change: suggestion.change,
        ...(suggestion.entryId && { entryId: suggestion.entryId }),
        title,
      },
    }
    if (input.dryRun) return agentOk({ ...out, dryRun: true, wouldSave: true })
    try {
      await source.saveGuide(withSuggestion(guide, suggestion), created ? null : guide.revisionId)
    } catch (error) {
      return agentRefusal(error instanceof Error ? error.message : String(error))
    }
    recordAgentActivity({
      kind: 'guide-suggestion',
      guideId: guide.documentId,
      change: suggestion.change,
      ...(suggestion.entryId && { entryId: suggestion.entryId }),
      title,
    })
    return agentOk({
      ...out,
      saved: true,
      note: 'Saved for a workspace admin to review; the guide is unchanged until it is accepted.',
    })
  },
})

// ── list_project_guides, add_project_guide, remove_project_guide ─────────────────

/** The project a project guide call is for: of `setId`, else of `documentId` or the open document. */
async function guidesProject(
  source: GuideSource | null,
  host: AgentHostBase | null,
  input: { setId?: string; documentId?: string },
): Promise<{ source: GuideSource; takeoff: GuideTakeoff } | { refusal: string }> {
  if (!source)
    return {
      refusal: `A project’s guides are read in ${APP_NAME}: the library is not available.`,
    }
  const takeoff = await guideTakeoffFor(source, host, input)
  if (takeoff?.owner.kind === 'project') return { source, takeoff }
  if (input.setId) return { refusal: `There is no project “${input.setId}” in the library.` }
  return {
    refusal: takeoff
      ? `“${takeoff.owner.name}” is in no project: a PDF outside a project reads the ${LIBRARY_GUIDE}s that apply, and has no list of guides. Name a project with setId (list_documents { kind: "project" }).`
      : 'No project: name one with setId (list_documents { kind: "project" }), or a document of it with documentId.',
  }
}

/**
 * The project's list, resolved (PG11) when it was saved before the list: then with the workspace
 * guides the resolution would make from starters a project layer changed (`created`).
 */
function resolvedList(
  state: TakeoffGuideState | undefined,
  company: readonly GuideDocument[],
): { state: TakeoffGuideState | undefined; created: GuideDocument[]; resolved: boolean } {
  if (projectGuidesResolved(state)) return { state, created: [], resolved: true }
  const resolution = resolveProjectGuides(state, company)
  return resolution
    ? { state: resolution.state, created: resolution.created, resolved: false }
    : { state, created: [], resolved: true }
}

/** The rows `list_project_guides` and the edits answer with. */
const guideRows = (state: TakeoffGuideState | undefined, company: readonly GuideDocument[]) =>
  projectGuidesUsed(state, company).map((row) => ({
    guideId: row.guideId,
    discipline: row.discipline,
    label: guideDisciplineLabel(row.discipline),
    name: row.guide?.name ?? null,
    version: row.guide?.version ?? null,
    ...(!row.guide && { missing: 'The library no longer has this guide.' }),
    projectChanges: row.changes,
    workspaceUpdated: row.workspaceUpdated,
    ...(row.seenVersion !== undefined && { seenVersion: row.seenVersion }),
    ...(row.staleEntries && { staleEntries: row.staleEntries }),
    addedAt: row.addedAt,
  }))

const listProjectGuides = setTool({
  name: 'list_project_guides',
  title: 'List project guides',
  description: `The takeoff guides a project uses, at most one per discipline: for each its guide id, discipline, name, version, how many entries the project changed (projectChanges) and whether the ${LIBRARY_GUIDE} has a newer version than those changes saw (workspaceUpdated). Only these guides are read for the project's takeoff (get_takeoff_guide); a discipline the project lists no guide for has none, and no starter stands in. Without setId: the project of documentId or of the open document.`,
  effect: 'read',
  input: z.strictObject({ setId: setField, documentId: documentField }),
  async run(host, input) {
    const found = await guidesProject(guideSource(), host, input)
    if ('refusal' in found) return agentRefusal(found.refusal)
    const { source, takeoff } = found
    const company = await source.companyGuides().catch(() => [] as GuideDocument[])
    const list = resolvedList(takeoff.state, company)
    const guides = guideRows(list.state, [...company, ...list.created])
    return agentOk({
      projectId: takeoff.owner.id,
      project: takeoff.owner.name,
      guides,
      ...(!list.resolved && {
        note: 'The project was saved before it had a list of guides: these are the guides it reads now, written as its list when it is next opened or its guides are edited.',
      }),
      ...(!guides.length && {
        note: `This project lists no takeoff guide, so none is read for its takeoff. add_project_guide adds a ${LIBRARY_GUIDE} when the person asks.`,
      }),
    })
  },
})

const projectGuideEdit = (deps: SetToolDeps, op: 'add' | 'remove') =>
  setTool({
    name: op === 'add' ? 'add_project_guide' : 'remove_project_guide',
    title: op === 'add' ? 'Add project guide' : 'Remove project guide',
    description:
      op === 'add'
        ? "Adds a workspace takeoff guide (guideId: a guide document's id, list_documents) to a project's list of guides, so its takeoff reads it (get_takeoff_guide). A project lists one guide per discipline: a listed guide of the same discipline is replaced, and the project's changes to it are dropped (replaced says how many). For the project's Admins and Editors only; ask the person first. One undo step on the project (undo with scope project); dryRun checks it without saving."
        : "Removes a guide from a project's list of guides, with the project's changes to it (changesDropped says how many): the project then has no guide for that discipline, and none is read for its takeoff. For the project's Admins and Editors only; ask the person first. One undo step on the project (undo with scope project); dryRun checks it without saving.",
    effect: 'edit',
    input: z.strictObject({
      guideId: z.string().min(1).max(200).describe(`The ${LIBRARY_GUIDE} (list_project_guides)`),
      setId: setField,
      documentId: documentField,
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const found = await guidesProject(guideSource(), host, input)
      if ('refusal' in found) return agentRefusal(found.refusal)
      const { source, takeoff } = found
      const projectId = takeoff.owner.id
      const refused = await projectGuideEditRefusal(projectId)
      if (refused) return agentRefusal(refused)
      let company: GuideDocument[]
      try {
        company = await source.companyGuides()
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
      let created: GuideDocument[] = []
      let detail: Record<string, unknown> = {}
      const outcome = await deps.editor.edit(
        projectId,
        op === 'add' ? 'Add project guide' : 'Remove project guide',
        async (current) => {
          const list = resolvedList(current.guides, company)
          created = list.created
          const known = [...company, ...list.created]
          const used = list.state?.used ?? []
          const changesOf = (guideId: string) => {
            const layer = list.state?.projectLayers?.find((item) => item.guideId === guideId)
            return (layer?.added.length ?? 0) + (layer?.overrides.length ?? 0)
          }
          let next: TakeoffGuideState | undefined
          if (op === 'add') {
            const guide = known.find((candidate) => candidate.documentId === input.guideId)
            if (!guide)
              return `There is no ${LIBRARY_GUIDE} “${input.guideId}” in the library (list_documents lists the guides).`
            if (used.some((use) => use.guideId === guide.documentId) && list.resolved)
              return current
            const replaced = used.find(
              (use) => use.discipline === guide.discipline && use.guideId !== guide.documentId,
            )
            detail = {
              guide: {
                guideId: guide.documentId,
                discipline: guide.discipline,
                name: guide.name,
                version: guide.version,
              },
              ...(replaced && {
                replaced: {
                  guideId: replaced.guideId,
                  name: known.find((item) => item.documentId === replaced.guideId)?.name ?? null,
                  changesDropped: changesOf(replaced.guideId),
                },
              }),
            }
            next = addProjectGuide(list.state, guide)
          } else {
            const use = used.find((item) => item.guideId === input.guideId)
            if (!use)
              return `The project “${current.name}” does not list the guide “${input.guideId}” (list_project_guides lists its guides).`
            detail = {
              guide: {
                guideId: use.guideId,
                discipline: use.discipline,
                name: known.find((item) => item.documentId === use.guideId)?.name ?? null,
              },
              changesDropped: changesOf(use.guideId),
            }
            next = removeProjectGuide(list.state, use.guideId)
          }
          // A starter a project layer changed becomes a workspace guide (PG11), saved before the
          // list names it (as `migrateProjectGuides` does).
          if (!input.dryRun)
            try {
              for (const guide of created) await source.saveGuide(guide, null)
            } catch (error) {
              return error instanceof Error ? error.message : String(error)
            }
          return reviseProjectDocument(current, (draft) => {
            if (next) draft.guides = next
            else delete draft.guides
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        projectId,
        setId: projectId,
        ...detail,
        guides: guideRows(outcome.set.guides, [...company, ...created]),
        ...changeOut(outcome),
      })
    },
  })

// ── set_phase ────────────────────────────────────────────────────────────────────────────────

/** The set `documentId` (or the open document) is in, by the Set tools' rules; or null. */
async function holdingSet(
  deps: SetToolDeps,
  setId: string | undefined,
  documentId: string | null,
): Promise<ProjectDocument | null | { refusal: string }> {
  if (setId) {
    try {
      return await deps.editor.read(setId)
    } catch (error) {
      return {
        refusal: error instanceof Error ? error.message : `The project “${setId}” cannot be read.`,
      }
    }
  }
  if (!documentId) return null
  // OP4: a project's own view (its Sheets tab id, a headless project's) is its project's, open in
  // the PDF app or not.
  const sheetsOf = projectOfSheetsTab(documentId)
  if (sheetsOf) return deps.editor.read(sheetsOf).catch(() => null)
  const takeoff = await guideSource()
    ?.takeoffOf({ documentId })
    .catch(() => null)
  if (takeoff?.owner.kind === 'project') return deps.editor.read(takeoff.owner.id).catch(() => null)
  if (guideSource()) return null
  // A project's own view (its Sheets tab) is its project's.
  const own = openProjectOf(documentId)
  if (own) return deps.editor.read(own).catch(() => null)
  const containing = await deps.library.projectsContaining(documentId).catch(() => [])
  return containing[0] ? deps.editor.read(containing[0].id).catch(() => null) : null
}

const setPhase = (deps: SetToolDeps) =>
  setTool({
    name: 'set_phase',
    title: 'Set drawing phase',
    description: `Sets the drawing phase (${PHASE_LIST}; null clears it) that decides which takeoff guide entries apply. Without documentId: the phase of the project of the open document (or setId), or of the open PDF when it is in no project. With documentId of a project member: that member's own phase where it differs from the project's (an addendum in a 100% CD set; null: follows the project again). With documentId of a PDF in no project: its phase (it must be the PDF on screen). One undo step (undo with scope project for a project, undo for a PDF).`,
    effect: 'edit',
    input: z.strictObject({
      phase: drawingPhaseSchema.nullable(),
      setId: setField,
      documentId: z
        .string()
        .min(1)
        .optional()
        .describe(
          'A project member (its own phase) or a PDF in no project. Absent: the project, else the open PDF.',
        ),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const phase = input.phase
      const named = input.documentId ?? null
      const documentId = named ?? openDocumentId(host)
      const set = await holdingSet(deps, input.setId, documentId)
      if (set && 'refusal' in set) return agentRefusal(set.refusal)
      if (set) {
        const member = named
          ? set.members.find((candidate) => candidate.documentId === named)
          : undefined
        if (named && !member)
          return agentRefusal(
            `${named} is not a member of the project “${set.name}” (get_project lists them).`,
          )
        const outcome = await deps.editor.edit(
          set.documentId,
          member ? 'Set member phase' : 'Set drawing phase',
          (current) => {
            if (!member) {
              if ((current.phase ?? null) === phase) return current
              return reviseProjectDocument(current, (draft) => {
                if (phase) draft.phase = phase
                else delete draft.phase
              })
            }
            const target = current.members.find((entry) => entry.documentId === member.documentId)
            if (!target) return `${member.documentId} is no longer a member of the project.`
            // A member's own phase is saved only where it differs from the set's.
            const own = phase && phase !== current.phase ? phase : null
            if ((target.phase ?? null) === own) return current
            return reviseProjectDocument(current, (draft) => {
              const entry = draft.members.find((item) => item.documentId === member.documentId)!
              if (own) entry.phase = own
              else delete entry.phase
            })
          },
          { dryRun: input.dryRun },
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        const saved = outcome.set
        const effective = member
          ? (saved.members.find((entry) => entry.documentId === member.documentId)?.phase ??
            saved.phase ??
            null)
          : (saved.phase ?? null)
        if (outcome.changed && !outcome.dryRun)
          recordAgentActivity(
            { kind: 'phase-set', target: member ? member.documentId : set.documentId, phase },
            { documentId: set.documentId },
          )
        return agentOk({
          setId: set.documentId,
          ...(member && {
            documentId: member.documentId,
            own: !!saved.members.find((entry) => entry.documentId === member.documentId)?.phase,
          }),
          phase: effective,
          ...changeOut(outcome),
        })
      }
      // A PDF in no set: the PDF on screen, as one undo step of it.
      if (host?.kind !== 'pdf' || (documentId && openDocumentId(host) !== documentId))
        return agentRefusal(
          documentId
            ? `${documentId} is in no project and is not the PDF on screen: open it (open_document) or name its project with setId.`
            : 'No project or PDF is open: name a project with setId, or open the PDF.',
        )
      const pdf = host as PdfAgentHost
      const viewOnly = pdf.viewOnly?.() ?? null
      if (viewOnly) return agentRefusal(viewOnly)
      if ((pdf.document().phase ?? null) === phase)
        return agentOk({ documentId: pdf.document().documentId, phase, changed: false })
      const outcome = pdf.edit(
        'Set drawing phase',
        (candidate: PdfDocument) => {
          if (phase) candidate.phase = phase
          else delete candidate.phase
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      if (outcome.changed && !outcome.dryRun) {
        const saved = await pdf.save?.()
        if (saved && !saved.saved) return agentRefusal(saved.reason)
        recordAgentActivity(
          { kind: 'phase-set', target: pdf.document().documentId, phase },
          { documentId: pdf.document().documentId },
        )
      }
      return agentOk({
        documentId: pdf.document().documentId,
        phase,
        changed: outcome.changed,
        ...(outcome.changed && outcome.dryRun && { dryRun: true }),
      })
    },
  })

/** The guide tools; `set_phase` and the project guide edits edit Sets through `deps`. */
export function createGuideTools(deps: SetToolDeps): AnyAgentTool[] {
  return [
    getTakeoffGuide,
    getGuideEntries,
    proposeGuideChange,
    listProjectGuides,
    projectGuideEdit(deps, 'add'),
    projectGuideEdit(deps, 'remove'),
    setPhase(deps),
  ] as AnyAgentTool[]
}

/** The names of the library-level guide tools the remote MCP server lists at the top level. */
export const GUIDE_LIBRARY_TOOL_NAMES = [
  'get_takeoff_guide',
  'get_guide_entries',
  'propose_guide_change',
  'list_project_guides',
  'add_project_guide',
  'remove_project_guide',
] as const
