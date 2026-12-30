/**
 * The takeoff checklist as document tools: `get_takeoff_checklist` and `resolve_checklist_item` on
 * the open PDF, reading and writing the checklist of its Set (or its own outside a Set, TG5).
 * Registered app-wide with the set tools (they read the Set through their deps); `documentKind:
 * 'pdf'`.
 *
 * The owner is chosen the same way for every read, write and `get_takeoff`'s count, never from what
 * the app shows (`ownerFor`, on the one owner rule `documentOwner` of every agent write and the
 * Checklist section): `setId` when named, else the project whose own view the PDF is (a project's
 * Sheets tab), else its home project, else the one project holding it; a PDF several projects hold
 * refuses, asking for `setId`, and only a PDF no project holds keeps its own checklist. Every
 * answer names `where` (set or pdf) and the `setId`.
 *
 * Resolving an assumption as Assumed evaluates its allowance on the takeoff of every PDF of the Set
 * (`../checklist/allowance.ts`) and saves the result on the item; untagged markups refuse it unless
 * `allowance.acceptUntagged` is set, so the agent tags them first. A result in doubt refuses too
 * (RY2, RY3: a group matching no condition, or 0 with conditions not found or markups untagged,
 * `allowanceDoubts`) unless `allowance.acceptZero` is set; the item's note then says why.
 */
import { z } from 'zod'
import { guideEntriesRead, recordAgentActivity } from '../../agent/core/activity'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { fullAppText } from '../../config/app-edition'
import {
  CHECKLIST_STATUSES,
  type ChecklistMarkupRef,
  type GuideDocument,
  type GuideEntry,
  type TakeoffGuideState,
} from '../../guides'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import {
  allowanceDoubts,
  allowanceResult,
  type AllowanceEvaluation,
  evaluateAllowance,
  fileAllowanceTakeoff,
  groupHint,
  sameAllowance,
} from '../checklist/allowance'
import {
  type ChecklistRow,
  lowerGuide,
  resolveChecklistItem,
  setAllowanceCondition,
  takeoffGuides,
} from '../checklist/checklist'
import {
  addGuideCategorySetsMutation,
  type ChecklistOwner,
  checklistView,
  ownerGuideState,
  ownerPdfIds,
  ownerPhase,
  pdfStateToMove,
  missingGuideCategorySets,
  writePdfChecklistMutation,
} from '../checklist/owner'
import { writeProjectChecklist } from '../checklist/project-scope'
import { lendChecklistSummary } from '../checklist/summary-source'
import { definePdfTool } from './define'
import type { PdfAgentHost } from './host'
import { documentOwner } from '../../shell/document-owner-rule'
import { ownProjectOf, type SetToolDeps } from './set-tools'

/** The set tools' deps with the library's company guides (`readGuides`). */
export interface ChecklistToolDeps extends SetToolDeps {
  guides?: () => Promise<GuideDocument[]>
}

/** What choosing the checklist owner reads (`ownerFor`; `check_takeoff` too). */
export interface ChecklistOwnerDeps {
  library: Pick<ChecklistToolDeps['library'], 'projectsContaining'>
  editor: Pick<ChecklistToolDeps['editor'], 'read'>
}

/** Who resolves through the tools (the MCP client's name is not known to the tool). */
const AGENT = { agent: 'AI agent' } as const

/** Whether `pdf` shows sheets of `set`'s register (its pages are register revisions' pages). */
const showsSheetsOf = (set: ProjectDocument, pdf: PdfDocument): boolean => {
  const pages = new Set(pdf.pages.map((page) => page.id))
  return (set.sheets ?? []).some((sheet) =>
    sheet.revisions.some((revision) => pages.has(revision.pageId)),
  )
}

const setIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'The project whose checklist to use (list_documents { kind: "project" }). Absent: the project whose Sheets tab the PDF is, else its home project, else the one project holding the PDF (several: name one); the PDF’s own only when no project holds it.',
  )

/**
 * The checklist owner of the open PDF, or the refusal (see the file comment): `documentOwner` with
 * `setId` and the project of its own view (`ownProjectOf`). Several refuse; a library that cannot
 * say refuses too, rather than falling to the PDF's own.
 */
export async function ownerFor(
  deps: ChecklistOwnerDeps,
  host: PdfAgentHost,
  setId: string | undefined,
): Promise<ChecklistOwner | string> {
  const pdf = host.document()
  // C6: the one owner rule of every agent write and the Checklist section.
  const owner = await documentOwner(deps.library, pdf.documentId, {
    setId,
    own: ownProjectOf(host, pdf.documentId),
    what: 'The open PDF',
  })
  if ('refusal' in owner) return owner.refusal
  if (owner.setId === null) return { pdf, set: null }
  const id = owner.setId
  try {
    const set = await deps.editor.read(id)
    // A member PDF, or a view of the project's register sheets (its Sheets tab, whose project is
    // its store's, `ownProjectOf`).
    if (
      !set.members.some((member) => member.documentId === pdf.documentId) &&
      !showsSheetsOf(set, pdf)
    )
      return `The open PDF is not a member of the project “${set.name}”.`
    return { pdf, set }
  } catch (error) {
    return error instanceof Error ? error.message : `The project “${id}” cannot be read.`
  }
}

/** The PDFs an allowance reads: the open one, and the Set's other PDF members as stored. */
async function takeoffDocuments(
  deps: ChecklistToolDeps,
  host: PdfAgentHost,
  owner: ChecklistOwner,
): Promise<{ documents: PdfDocument[]; unread: string[] }> {
  const documents: PdfDocument[] = [host.document()]
  const unread: string[] = []
  for (const id of ownerPdfIds(owner)) {
    if (id === owner.pdf.documentId) continue
    const target = await deps.reader.target(host, id).catch(() => null)
    if (target && !('refusal' in target)) documents.push(target.document)
    else unread.push(id)
  }
  return { documents, unread }
}

/** The untagged markups an evaluation lists at most (`untaggedTotal` past it). */
const MAX_UNTAGGED = 200

/** An evaluation as the tools report it. */
const evaluationOut = (evaluation: AllowanceEvaluation) => ({
  ...(evaluation.quantity !== undefined ? { quantity: evaluation.quantity } : {}),
  ...(evaluation.unit ? { unit: evaluation.unit } : {}),
  ...(evaluation.error ? { error: evaluation.error } : {}),
  formula: evaluation.formula,
  inputs: evaluation.inputs,
  ...(evaluation.missingInputs.length ? { missingInputs: evaluation.missingInputs } : {}),
  reads: evaluation.reads,
  ...(evaluation.emptyGroups.length ? { emptyGroups: evaluation.emptyGroups } : {}),
  ...(evaluation.unknownConditions.length
    ? { unknownConditions: evaluation.unknownConditions }
    : {}),
  ...(evaluation.untagged.length ? cappedList('untagged', evaluation.untagged, MAX_UNTAGGED) : {}),
  ...(evaluation.warnings.length ? { warnings: evaluation.warnings } : {}),
})

/** A row as `get_takeoff_checklist` lists it. */
function rowOut(row: ChecklistRow, live?: AllowanceEvaluation) {
  const { item, entry } = row
  return {
    id: item.id,
    entryId: item.entryId,
    discipline: item.discipline,
    kind: entry?.kind ?? 'checklist-item',
    title: row.title,
    ...(entry ? { summary: entry.summary } : { gone: true }),
    status: item.status,
    ...(item.note ? { note: item.note } : {}),
    ...(item.markups?.length ? { markups: item.markups } : {}),
    ...(entry?.allowance
      ? {
          allowance: {
            formula: entry.allowance.formula,
            ...(entry.allowance.unit ? { unit: entry.allowance.unit } : {}),
            ...(entry.allowance.condition ? { condition: entry.allowance.condition } : {}),
            inputs: (entry.inputs ?? []).map((input) => ({
              name: input.name,
              ...(input.unit ? { unit: input.unit } : {}),
              ...(input.value !== undefined ? { guide: input.value } : {}),
              ...(item.inputs?.[input.name] !== undefined
                ? { project: item.inputs[input.name] }
                : {}),
            })),
            ...(item.allowance
              ? {
                  saved: {
                    quantity: item.allowance.quantity,
                    unit: item.allowance.unit,
                    evaluatedAt: item.allowance.evaluatedAt,
                  },
                }
              : {}),
            ...(live && item.status === 'assumed'
              ? {
                  now: evaluationOut(live),
                  stale: !sameAllowance(item.allowance, live),
                }
              : {}),
          },
        }
      : {}),
    ...(row.qualification ? { qualification: row.qualification } : {}),
    ...(row.needsOwner ? { needsOwner: true } : {}),
    ...(item.resolvedAt ? { resolvedAt: item.resolvedAt } : {}),
  }
}

const OPEN_HINT =
  'Resolve every open item with resolve_checklist_item before reporting quantities: found (with markupIds), assumed (assumptions only; evaluates the allowance), excluded, or rfi (with the question as note).'

const getTakeoffChecklist = (deps: ChecklistToolDeps) =>
  definePdfTool({
    name: 'get_takeoff_checklist',
    title: 'Get the takeoff checklist',
    description:
      'The checklist of the open PDF’s takeoff, built from the company’s takeoff guides (checklist items and assumptions that apply at the drawing phase): one per project, on the project the PDF is in (setId; absent: its Sheets tab’s project, else the one project holding it, several refuse; the PDF’s own only when no project holds it), named by where (set or pdf) and setId. Each item: id, title, summary, status (open, found, assumed, excluded, rfi), note, linked markups; assumptions with their allowance formula, inputs (guide and project values), the saved result and, while Assumed, the result on the takeoff now (`stale` when it changed: resolve it again), and the qualification text that reaches the proposal. "status": only items with these statuses.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      status: z.array(z.enum(CHECKLIST_STATUSES)).min(1).optional(),
    }),
    async run(host, input) {
      const owner = await ownerFor(deps, host, input.setId)
      if (typeof owner === 'string') return agentRefusal(owner)
      const view = checklistView(owner, (await deps.guides?.()) ?? [])
      const assumed = view.rows.some((row) => row.item.status === 'assumed' && row.entry?.allowance)
      const { documents, unread } = assumed
        ? await takeoffDocuments(deps, host, owner)
        : { documents: [], unread: [] }
      const rows = view.rows.filter(
        (row) => !input.status || input.status.includes(row.item.status),
      )
      return agentOk({
        where: view.where,
        ...(owner.set ? { setId: owner.set.documentId, setName: owner.set.name } : {}),
        phase: view.phase ?? null,
        ...(view.phase ? {} : { phaseUnknown: true }),
        guides: view.guides.map((guide) => ({
          discipline: guide.discipline,
          name: guide.name,
          ...(guide.starter ? { starterVersion: guide.starter.version } : {}),
          ...(guide.company ? { companyVersion: guide.company.version } : {}),
        })),
        counts: { ...view.summary.byStatus, total: view.summary.total },
        items: rows.map((row) =>
          rowOut(
            row,
            row.item.status === 'assumed' && row.entry?.allowance
              ? evaluateAllowance(row.entry, row.item, documents.map(fileAllowanceTakeoff))
              : undefined,
          ),
        ),
        ...(unread.length ? { unreadDocuments: unread } : {}),
        ...(view.summary.open ? { hint: OPEN_HINT } : {}),
      })
    },
  })

const markupRefInput = z.union([
  z.string().min(1).describe('A markup of the open PDF.'),
  z.strictObject({
    documentId: z.string().min(1),
    markupId: z.string().min(1),
  }),
])

/** Most items one `resolve_checklist_item` call resolves (`items[]`). */
export const MAX_CHECKLIST_ITEMS_PER_CALL = 50

const itemIdField = z
  .string()
  .min(1)
  .describe('The item id, `<discipline>:<entryId>` (concrete:CON-6).')
const noteField = z.string().nullable().optional().describe('null clears it; absent keeps it.')
const markupIdsField = z
  .array(markupRefInput)
  .optional()
  .describe('The markups that show it ([] clears); absent keeps them.')
const allowanceField = z
  .strictObject({
    inputs: z.record(z.string(), z.number().finite().nullable()).optional(),
    condition: z.string().min(1).nullable().optional(),
    acceptUntagged: z.boolean().optional(),
    acceptZero: z
      .boolean()
      .optional()
      .describe(
        'Save the result although a group matched no condition, or it is 0 with conditions not found or markups untagged (the project really has none); the note then says why.',
      ),
  })
  .optional()

/** One item's resolution, as `items[]` gives it and the single form spells it out. */
const itemResolution = z.strictObject({
  itemId: itemIdField,
  status: z.enum(CHECKLIST_STATUSES),
  note: noteField,
  markupIds: markupIdsField,
  allowance: allowanceField,
})
type ItemResolution = z.infer<typeof itemResolution>

/** One item resolved on the state so far: the entry, its evaluation and the documents unread. */
interface PlannedItem {
  input: ItemResolution
  entry: GuideEntry | undefined
  evaluation: AllowanceEvaluation | undefined
}

/** What every item of one call shares: the owner, the company guides, the takeoff read once. */
interface ResolveContext {
  host: PdfAgentHost
  owner: ChecklistOwner
  company: GuideDocument[]
  phase: ReturnType<typeof ownerPhase>
  takeoff: () => Promise<{ documents: PdfDocument[]; unread: string[] }>
}

/**
 * `state` with `input` resolved (the allowance's condition first, then the item, its allowance
 * evaluated on the takeoff with the inputs as they will be), or the refusal.
 */
async function planItem(
  context: ResolveContext,
  state: TakeoffGuideState | undefined,
  input: ItemResolution,
): Promise<{ state: TakeoffGuideState; planned: PlannedItem } | Refused> {
  const { host, company, phase } = context
  let saved = state
  const [discipline, entryId] = splitItemId(input.itemId)
  if (input.allowance?.condition !== undefined) {
    const lower = lowerGuide(discipline, company, saved)
    if (!lower) return { refusal: `There is no guide of “${discipline}”.` }
    const next = setAllowanceCondition(saved, lower, entryId, input.allowance.condition)
    if (typeof next === 'string') return { refusal: next }
    saved = next
  }
  const guides = takeoffGuides({ company, state: saved })
  // Markups: ids of the open PDF must exist there.
  const pdf = host.document()
  let markups: ChecklistMarkupRef[] | undefined
  if (input.markupIds) {
    markups = input.markupIds.map((ref) =>
      typeof ref === 'string' ? { documentId: pdf.documentId, markupId: ref } : ref,
    )
    const known = new Set(
      host
        .query()
        .recordRefs({ ids: markups.map((ref) => ref.markupId) })
        .map((row) => row.id),
    )
    const missing = markups.filter(
      (ref) => ref.documentId === pdf.documentId && !known.has(ref.markupId),
    )
    if (missing.length)
      return {
        refusal: `No markup ${missing.map((ref) => ref.markupId).join(', ')} on the open PDF.`,
        ids: missing.map((ref) => ref.markupId),
      }
  }
  // The view first, to find the entry and evaluate with the inputs as they will be.
  const probe = resolveChecklistItem(saved, guides, phase, {
    itemId: input.itemId,
    status: input.status,
    ...(input.allowance?.inputs ? { inputs: input.allowance.inputs } : {}),
    resolvedBy: AGENT,
  })
  if (typeof probe === 'string') return { refusal: probe }
  const probeItem = probe.checklist!.items.find((item) => item.id === input.itemId)!
  const entry = guides
    .find((guide) => guide.discipline === probeItem.discipline)
    ?.entries.find((merged) => merged.entry.id === probeItem.entryId)?.entry
  let evaluation: AllowanceEvaluation | undefined
  if (input.status === 'assumed' && entry?.allowance) {
    const read = await context.takeoff()
    evaluation = evaluateAllowance(entry, probeItem, read.documents.map(fileAllowanceTakeoff))
    if (evaluation.error)
      return {
        refusal: `The allowance cannot be evaluated: ${evaluation.error}`,
      }
    if (evaluation.untagged.length && !input.allowance?.acceptUntagged)
      return {
        refusal: `${evaluation.untagged.length} markup(s) have no value in a field the allowance filters by (${evaluation.untagged
          .slice(0, 20)
          .map((ref) => ref.markupId)
          .join(', ')}). ${TAG_HINT} Or resolve with allowance.acceptUntagged.`,
        ids: evaluation.untagged.map((ref) => ref.markupId),
      }
  }
  const doubts = evaluation ? allowanceDoubts(evaluation) : []
  if (evaluation && doubts.length && !input.allowance?.acceptZero)
    return {
      refusal: `The allowance reads ${quantityText(evaluation)} and is not saved as Assumed: ${doubts.join('; ')}. ${doubtHint(evaluation)} When the project really has none, resolve with allowance.acceptZero: true (the item's note then says why).`,
      ...(evaluation.untagged.length
        ? { ids: evaluation.untagged.map((ref) => ref.markupId) }
        : {}),
    }
  const result = evaluation ? allowanceResult(evaluation) : null
  // acceptZero: the note says why the allowance is what it is (replacing an earlier reason).
  const note = doubts.length
    ? withZeroReason(
        input.note !== undefined ? input.note : probeItem.note,
        `Allowance accepted as ${quantityText(evaluation!)}: ${doubts.join('; ')}.`,
      )
    : input.note
  const next = resolveChecklistItem(saved, guides, phase, {
    itemId: input.itemId,
    status: input.status,
    ...(note !== undefined ? { note } : {}),
    ...(markups ? { markups } : {}),
    ...(input.allowance?.inputs ? { inputs: input.allowance.inputs } : {}),
    ...(result ? { allowance: result } : {}),
    resolvedBy: AGENT,
  })
  if (typeof next === 'string') return { refusal: next }
  return { state: next, planned: { input, entry, evaluation } }
}

/** How the agent gives markups a field value (RY2: the tools that do it). */
const TAG_HINT =
  'Tag them: set_takeoff_field { markupIds, values: { <field>: <value> } } gives markups their value by hand, { markupId, edges } tags the edges of Areas, Perimeters and Linears for a field that applies to edges (Edge type), and { markupIds: [<zone>] } sets a zone’s value for what lies in it; edit_zones draws or moves zones; manage_takeoff_fields adds a field or its choices.'

/** What to do about each kind of doubt (`allowanceDoubts`). */
function doubtHint(evaluation: AllowanceEvaluation): string {
  const hints: string[] = []
  if (evaluation.emptyGroups.length) hints.push(groupHint(evaluation.emptyGroups[0]))
  if (evaluation.quantity === 0 && evaluation.unknownConditions.length)
    hints.push(
      'A condition named in the formula is missing: take it off under that name, or set allowance.condition and the project inputs as the project needs.',
    )
  if (evaluation.quantity === 0 && evaluation.untagged.length) hints.push(TAG_HINT)
  return hints.join(' ')
}

/** An evaluation's quantity with its unit ("0 ea"). */
const quantityText = (evaluation: AllowanceEvaluation): string =>
  [evaluation.quantity ?? 0, evaluation.unit].filter((part) => part !== undefined).join(' ')

const ZERO_REASON = 'Allowance accepted as '

/** `note` with `reason` after it, an earlier reason of `acceptZero` replaced. */
function withZeroReason(note: string | null | undefined, reason: string): string {
  const at = note?.indexOf(ZERO_REASON) ?? -1
  const kept = (at >= 0 ? note!.substring(0, at) : (note ?? '')).trim()
  return kept ? `${kept} ${reason}` : reason
}

/** A refusal of `planItem`, with the markup ids it names. */
interface Refused {
  refusal: string
  ids?: string[]
}

const resolveChecklist = (deps: ChecklistToolDeps) =>
  definePdfTool({
    name: 'resolve_checklist_item',
    title: 'Resolve a checklist item',
    description: `Sets a takeoff checklist item’s status (get_takeoff_checklist lists them): found (shown on the drawings and taken off; link the markups with "markupIds"), assumed (an assumption carried as an allowance: its formula is evaluated on the takeoff, by condition and field values, and saved${fullAppText('; the qualification reaches the bound estimate as a scope note offered as a qualification')}), excluded (not in this scope${fullAppText('; offered to the estimate as an exclusion')}), rfi (needs an answer: the question as "note", optionally the cloud markup) or open. "allowance.inputs": the project’s values of the allowance inputs (null: the guide’s). "allowance.condition": the condition the allowance is written to as takeoff (saved in the project layer; null: the guide’s). A formula reads conditions by name or by group (group("Slabs on grade"): the conditions filed in that folder or a family of that schedule kind; each read lists the conditions it matched, so a dryRun shows them). Markups a filtered field has no value for refuse Assumed unless "allowance.acceptUntagged": tag them with set_takeoff_field (by hand per markup, on edges for Edge type, or on a zone; manage_takeoff_fields adds fields and choices). A group matching no condition, or a result of 0 with a condition not found or markups untagged, refuses Assumed unless "allowance.acceptZero" (the project really has none; the item's note then says why). Several at once: "items" (at most ${MAX_CHECKLIST_ITEMS_PER_CALL}), each { itemId, status, note?, markupIds?, allowance? }, resolved in order as one undo step; one refused item refuses the call (its index named), and the answer lists "items". One undo step of the project (or of the PDF outside a project). The project is chosen as get_takeoff_checklist chooses it; the answer names where (set or pdf) and setId.`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      itemId: itemIdField.optional(),
      status: z.enum(CHECKLIST_STATUSES).optional(),
      note: noteField,
      markupIds: markupIdsField,
      allowance: allowanceField,
      items: z
        .array(itemResolution)
        .min(1)
        .max(MAX_CHECKLIST_ITEMS_PER_CALL)
        .optional()
        .describe('Several items in one call (instead of itemId and status).'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const { setId, items, dryRun, ...single } = input
      const many = items !== undefined
      if (many && Object.values(single).some((value) => value !== undefined))
        return agentRefusal(
          'Give either items, or one item’s itemId and status (with note, markupIds, allowance): not both.',
        )
      if (!many && (single.itemId === undefined || single.status === undefined))
        return agentRefusal('Give itemId and status, or items.')
      const list: ItemResolution[] = many ? items : [single as ItemResolution]
      const ids = list.map((item) => item.itemId)
      const repeated = ids.find((id, index) => ids.indexOf(id) !== index)
      if (repeated) return agentRefusal(`The item “${repeated}” is listed twice.`)
      const owner = await ownerFor(deps, host, setId)
      if (typeof owner === 'string') return agentRefusal(owner)
      const company = (await deps.guides?.()) ?? []
      const cache: {
        read?: Promise<{ documents: PdfDocument[]; unread: string[] }>
      } = {}
      const context: ResolveContext = {
        host,
        owner,
        company,
        phase: ownerPhase(owner),
        takeoff: () => (cache.read ??= takeoffDocuments(deps, host, owner)),
      }
      let state: TakeoffGuideState | undefined = ownerGuideState(owner)
      const planned: PlannedItem[] = []
      for (const [index, item] of list.entries()) {
        const step = await planItem(context, state, item)
        if ('refusal' in step)
          return agentRefusal(
            many ? `items[${index}] (${item.itemId}): ${step.refusal}` : step.refusal,
            step.ids,
          )
        state = step.state
        planned.push(step.planned)
      }
      const next = state!
      const unread = cache.read ? (await cache.read).unread : []
      const label = many
        ? `Checklist: ${planned.length} item${planned.length === 1 ? '' : 's'}`
        : `Checklist: ${planned[0].entry?.title ?? planned[0].input.itemId} ${planned[0].input.status}`
      const write = await writeState(deps, host, owner, label, next, dryRun)
      if (typeof write === 'string') return agentRefusal(write)
      // TG-2/3: the agent activity log (the Agent activity tile, the item's Inspector).
      if (write.changed && !dryRun)
        for (const { input: item, entry } of planned)
          recordAgentActivity(
            {
              kind: 'checklist-resolved',
              itemId: item.itemId,
              ...(entry?.title ? { title: entry.title } : {}),
              status: item.status,
              ...(item.note ? { note: item.note } : {}),
              entriesRead: guideEntriesRead(),
            },
            { documentId: owner.set?.documentId ?? owner.pdf.documentId },
          )
      const after: ChecklistOwner = {
        pdf: {
          ...owner.pdf,
          records: {
            ...owner.pdf.records,
            guides: owner.set ? undefined : next,
          },
        },
        set: owner.set ? { ...owner.set, guides: next } : null,
      }
      const view = checklistView(after, company)
      const answers = planned.map(({ input: item, evaluation }) => {
        const row = view.rows.find((candidate) => candidate.item.id === item.itemId)
        const saved = next.checklist!.items.find((candidate) => candidate.id === item.itemId)!
        return {
          item: row ? rowOut(row, evaluation) : { id: saved.id, status: saved.status },
          ...(evaluation ? { allowance: evaluationOut(evaluation) } : {}),
          ...(item.status === 'assumed' && row?.qualification
            ? { scopeNote: { kind: 'qualification', text: row.qualification } }
            : {}),
          ...(item.status === 'excluded'
            ? {
                scopeNote: {
                  kind: 'exclusion',
                  text: exclusionText(row, saved.note),
                },
              }
            : {}),
        }
      })
      return agentOk(
        {
          changed: write.changed,
          ...(dryRun ? { dryRun: true } : {}),
          where: owner.set ? 'set' : 'pdf',
          ...(owner.set ? { setId: owner.set.documentId, setName: owner.set.name } : {}),
          ...(many
            ? {
                items: answers.map(({ item, ...rest }) => ({
                  ...item,
                  ...rest,
                })),
              }
            : answers[0]),
          ...(unread.length ? { unreadDocuments: unread } : {}),
          open: view.summary.open,
          ...(write.moved ? { movedFromPdf: true } : {}),
        },
        dryRun || !write.changed ? undefined : label,
      )
    },
  })

/** The exclusion text of an Excluded item: its title, and the note when there is one. */
export const exclusionText = (row: ChecklistRow | undefined, note: string | undefined): string =>
  [row?.title, note].filter(Boolean).join(': ')

const splitItemId = (id: string): [string, string] => {
  const at = id.indexOf(':')
  return at < 0 ? ['', id] : [id.slice(0, at), id.slice(at + 1)]
}

/** Writes `next` to the owner (Set or PDF); TG5 clears the PDF's own state after a Set write. */
async function writeState(
  deps: ChecklistToolDeps,
  host: PdfAgentHost,
  owner: ChecklistOwner,
  label: string,
  next: TakeoffGuideState,
  dryRun: boolean | undefined,
): Promise<{ changed: boolean; moved: boolean } | string> {
  // The guides' category sets join the takeoff's zone sets when the checklist is written (TG8).
  const company = (await deps.guides?.().catch(() => [])) ?? []
  const categorySets = missingGuideCategorySets(
    owner.pdf,
    takeoffGuides({ company, state: next }),
    ownerPhase(owner),
  )
  if (!owner.set) {
    const outcome = host.edit(
      label,
      writePdfChecklistMutation(next, categorySets),
      dryRun ? { dryRun: true } : {},
    )
    if (!outcome.ok) return outcome.reason
    return { changed: outcome.changed, moved: false }
  }
  const outcome = await deps.editor.edit(
    owner.set.documentId,
    label,
    (set: ProjectDocument) =>
      reviseProjectDocument(set, (draft) => {
        // H15: Assumed and Excluded items are the project's scope items, kept in step.
        writeProjectChecklist(draft, next, company, ownerGuideState(owner))
      }),
    dryRun ? { dryRun: true } : {},
  )
  if (!outcome.ok) return outcome.reason
  let moved = false
  // A project's own view (its Sheets tab, a headless project): its guides are the project's
  // setup, just written; only the category sets join the takeoff (OP4).
  if (showsSheetsOf(owner.set, owner.pdf)) {
    if (!dryRun && categorySets.length)
      host.edit('Add the guide’s category sets', addGuideCategorySetsMutation(categorySets))
    return { changed: outcome.changed, moved }
  }
  if (!dryRun && pdfStateToMove(owner)) {
    const cleared = host.edit(
      'Move the checklist to the project',
      writePdfChecklistMutation(undefined, categorySets),
    )
    moved = cleared.ok && cleared.changed
  } else if (!dryRun && categorySets.length)
    host.edit('Add the guide’s category sets', writePdfChecklistMutation(undefined, categorySets))
  return { changed: outcome.changed, moved }
}

/**
 * The checklist tools over the set tools' deps; also lends `get_takeoff` the open count, of the
 * owner the tools read and write (`ownerFor`), its refusal as the count's error.
 */
export function createChecklistTools(deps: ChecklistToolDeps): AnyAgentTool[] {
  lendChecklistSummary(async (host) => {
    if (host.kind !== 'pdf') return null
    const owner = await ownerFor(deps, host as PdfAgentHost, undefined)
    if (typeof owner === 'string') return { error: owner }
    return {
      summary: checklistView(owner, (await deps.guides?.()) ?? []).summary,
      where: owner.set ? 'set' : 'pdf',
      ...(owner.set ? { setId: owner.set.documentId } : {}),
    }
  })
  return [getTakeoffChecklist(deps), resolveChecklist(deps)] as AnyAgentTool[]
}
