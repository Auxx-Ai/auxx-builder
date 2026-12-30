/**
 * Writing PDF agent tools: `definePdfTool` for reads, `definePdfEditTool` for edits, and the frame
 * every tool speaks in. Page coordinates are PDF points (1/72 in) with the origin at the lower-left
 * corner of the unrotated page and y up, as the PDF's own user space; the saved document holds page
 * millimetres, so every point is converted here. Real (calibrated) values are millimetres, square
 * millimetres and cubic millimetres, with the scale's own written text beside.
 */
import { pdfEditResult, pdfRefusalInToolTerms } from './edit-envelope'
import { type output, z, ZodObject, type ZodType } from 'zod'
import {
  type AgentInputAliases,
  agentRefusal,
  defineAgentTool,
  withDryRun,
  withoutDryRun,
} from '../../agent/core/define'
import { nameAgentSchema } from '../../agent/core/schema-defs'
import type { AgentResult, AgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { MM_PER_POINT } from '../../units/paper'
import type { PageRef } from '../../persistence/page-ref'
import type { PdfDocument } from '../model/document'
import { hasOwnFile } from '../store/project-view-source'
import { capabilityRefusal, type SheetQuery, type SheetStoreCapability } from '../store/types'
import {
  namesOpenDocument,
  type PdfAgentEditOptions,
  type PdfAgentHost,
  pdfToolEndedNote,
} from './host'
import { resolveTakeoffRefs } from './condition-refs'
import { resolveIdPrefixes } from './id-prefix'
import { withPageFieldAliases } from './page-resolver'

/** The frame, said once in `get_context` and in descriptions. */
export const PDF_FRAME_NOTE =
  'Page coordinates are PDF points (1/72 inch) from the lower-left corner of the unrotated page, y up. Real values from a page scale are millimeters (mm, mm², mm³); text fields hold them as the scale formats them.'

/** Points to page millimetres. */
export const ptToMm = (pt: number): number => pt * MM_PER_POINT
/** Page millimetres to points, rounded to 0.01 pt. */
export const mmToPt = (mm: number): number => round(mm / MM_PER_POINT)
export const pointToMm = (p: { x: number; y: number }): Point2 => ({
  x: ptToMm(p.x),
  y: ptToMm(p.y),
})
export const pointToPt = (p: Point2): { x: number; y: number } => ({
  x: mmToPt(p.x),
  y: mmToPt(p.y),
})

/** Rounds to `places` decimals (default 2). */
export function round(value: number, places = 2): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/** A page point in PDF points. */
export const ptPoint = nameAgentSchema(
  'point',
  z.strictObject({
    x: z.number().finite().describe('PDF points from the left edge'),
    y: z.number().finite().describe('PDF points from the bottom edge'),
  }),
)

/** The refusal of an edit naming a PDF that is not the one on screen. */
export const PDF_OPEN_TO_EDIT = 'Open the PDF to edit it.'

/** The `documentId` every PDF edit tool takes: the PDF on screen, or the edit is refused. */
const editDocumentIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'The PDF to edit, by its id or cloud id; it must be the PDF on screen (open it with open_document first).',
  )

/**
 * The `documentId` the open PDF's read tools take (one name everywhere a document is named): the
 * PDF on screen, or the read is refused.
 */
const readDocumentIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'The PDF to read, by its id or cloud id; this tool reads the PDF on screen (open another with open_document first).',
  )

/** `input` without the `documentId` field, as the tool's own schema reads it. */
export function withoutDocumentId<T>(input: T): T {
  if (!input || typeof input !== 'object' || !('documentId' in input)) return input
  const { documentId: _documentId, ...rest } = input as Record<string, unknown>
  return rest as T
}

/** Whether `input`'s `documentId` (absent: yes) names the PDF on screen (`namesOpenDocument`). */
function namesOpenPdf(host: PdfAgentHost, input: unknown): boolean {
  const documentId =
    input && typeof input === 'object' ? (input as { documentId?: unknown }).documentId : undefined
  return (
    documentId === undefined ||
    (typeof documentId === 'string' && namesOpenDocument(host, documentId))
  )
}

/**
 * The refusal of an edit whose `documentId` names another PDF than the one on screen (its library
 * id or, for a cloud document, its cloud id, as the read tools take them), else null.
 */
export function editTargetRefusal(host: PdfAgentHost, input: unknown): string | null {
  if (namesOpenPdf(host, input)) return null
  return `${PDF_OPEN_TO_EDIT} The PDF on screen is "${host.document().documentId}". ${PDF_OPEN_HOW}`
}

/** How the agent puts another PDF, or a project's sheets, on screen. */
const PDF_OPEN_HOW =
  'Open it with open_document; a project’s sheets with open_document { documentId: <project id>, sheets: true }.'

/** The refusal of a read of the open PDF whose `documentId` names another PDF, else null. */
export function readTargetRefusal(host: PdfAgentHost, input: unknown, tool: string): string | null {
  if (namesOpenPdf(host, input)) return null
  return `${tool} reads the PDF on screen ("${host.document().documentId}"): open the other PDF with open_document first (a project’s sheets: open_document with sheets: true).`
}

/** The refusal of an edit while saving the open PDF is paused: nothing was changed. */
export const pdfSavePausedRefusal = (message: string): string =>
  `Saving this PDF is paused, so the edit was not made: ${message} Ask the person to choose Reload latest, Keep mine or Save mine as a copy first.`

/**
 * The refusal of an edit made in the tab but not saved: it is in the open PDF and its Undo, kept in
 * memory, but a reload would lose it. Do not repeat it.
 */
export const pdfEditNotSavedRefusal = (message: string): string =>
  `The edit was made in the open PDF but is not saved: ${message} It is kept in this tab; do not repeat it. Ask the person to choose Keep mine, Save mine as a copy or Download my version (the status menu in the ribbon).`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const revisionOf = (host: PdfAgentHost): string | null => {
  try {
    return host.document().revisionId
  } catch {
    return null
  }
}

/**
 * An edit tool's run that waits for the save (IL-94 d): it is refused up front while saving is
 * paused (another tab's save, read-only), and once it changed the PDF it returns only after the
 * change is stored, with `savedAt` and `revisionId` added to its result (the fields before stay as
 * they were), or refused naming why it is not saved. A dry run, a refusal and an edit that changed
 * nothing return as they are; so does every edit of a host that lends no saving.
 */
function savedEdit<I, O>(
  run: (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>>,
): (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>> {
  return (host, input) => {
    const save = host.save
    const dryRun = !!(input as { dryRun?: unknown } | undefined)?.dryRun
    if (!save || dryRun) return run(host, input)
    const paused = host.savePaused?.() ?? null
    if (paused) return agentRefusal(pdfSavePausedRefusal(paused))
    const before = revisionOf(host)
    const settle = async (result: AgentResult<O>): Promise<AgentResult<O>> => {
      if (!result.ok || revisionOf(host) === before) return result
      const saved = await save()
      if (!saved.saved) return agentRefusal(pdfEditNotSavedRefusal(saved.reason))
      if (!isRecord(result.value)) return result
      return {
        ...result,
        value: { ...result.value, savedAt: saved.savedAt, revisionId: saved.revisionId } as O,
      }
    }
    const result = run(host, input)
    return result instanceof Promise ? result.then(settle) : settle(result)
  }
}

/** The open PDF, or null when the host has none to read. */
const documentOf = (host: PdfAgentHost): PdfDocument | null => {
  try {
    return host.document()
  } catch {
    return null
  }
}

/** The open PDF's whole-set query (its store's), or null when the host has none. */
const queryOf = (host: PdfAgentHost): SheetQuery | null => {
  try {
    return host.query?.() ?? null
  } catch {
    return null
  }
}

/**
 * `input` with its unique record id prefixes made full ids (`./id-prefix.ts`) among the document's
 * records and its store's whole set (a project's sheets, loaded or not), or the refusal of an
 * ambiguous prefix.
 */
function withFullIds<I>(host: PdfAgentHost, input: I): { input: I } | { refusal: string } {
  const document = documentOf(host)
  if (!document) return { input }
  const full = resolveIdPrefixes(document, input, queryOf(host))
  return 'refusal' in full ? full : resolveTakeoffRefs(document, full.input)
}

/**
 * A read's run with its condition, folder and family references made ids (`./condition-refs.ts`):
 * by id, prefix or name as an edit takes them; an ambiguous one refused.
 */
function takeoffRefRead<I, O>(
  run: (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>>,
): (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>> {
  return (host, input) => {
    const document = documentOf(host)
    const resolved = document ? resolveTakeoffRefs(document, input) : { input }
    return 'refusal' in resolved ? agentRefusal(resolved.refusal) : run(host, resolved.input)
  }
}

/** An edit's run that takes unique id prefixes. */
function idPrefixedEdit<I, O>(
  run: (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>>,
): (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>> {
  return (host, input) => {
    const resolved = withFullIds(host, input)
    return 'refusal' in resolved ? agentRefusal(resolved.refusal) : run(host, resolved.input)
  }
}

/** What a tool needs of the open document's store (`SheetStore.capabilities`). */
export interface PdfToolCapability {
  needs: SheetStoreCapability | readonly SheetStoreCapability[]
  /** What the store's refusal names ("Changing pages", "Form fields"). */
  what: string
}

/** Why the open document's store refuses a tool needing `capability` now, or null. */
export const pdfToolCapabilityRefusal = (
  host: Pick<PdfAgentHost, 'store'>,
  capability: PdfToolCapability | undefined,
): string | null =>
  capability
    ? capabilityRefusal(host.store?.()?.capabilities, capability.needs, capability.what)
    : null

/**
 * The read of the open view's page sizes its store does not know yet, or null: none to read (a PDF
 * with a file of its own). A project's Sheets tab shows a stand-in size until a sheet file's page is
 * read, so a tool waits for the real size first: what it reads, draws and creates then shares the
 * frame of the page's file.
 */
export function viewPageSizes(host: PdfAgentHost): Promise<void> | null {
  let store: ReturnType<NonNullable<PdfAgentHost['store']>> | null = null
  try {
    store = host.store?.() ?? null
  } catch {
    return null
  }
  const document = documentOf(host)
  if (!store?.readPageSizes || !document || hasOwnFile(document)) return null
  return store.readPageSizes().catch(() => {})
}

/** `run`, after the open view's page sizes are read (`viewPageSizes`). */
const sizedRun =
  <I, O>(run: (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>>) =>
  (host: PdfAgentHost, input: I): AgentResult<O> | Promise<AgentResult<O>> => {
    const sizes = viewPageSizes(host)
    return sizes ? sizes.then(() => run(host, input)) : run(host, input)
  }

/** `run`, refused first by a store without `capability`. */
const capableRun =
  <I, O>(
    capability: PdfToolCapability | undefined,
    run: (host: PdfAgentHost, input: I) => AgentResult<O> | Promise<AgentResult<O>>,
  ) =>
  (host: PdfAgentHost, input: I): AgentResult<O> | Promise<AgentResult<O>> => {
    const refusal = pdfToolCapabilityRefusal(host, capability)
    return refusal ? agentRefusal(refusal) : run(host, input)
  }

/**
 * A tool of the open PDF (`documentKind: 'pdf'`). Every tool with an object input also takes
 * `documentId`, which must name the PDF on screen: an edit naming another PDF is refused with
 * `PDF_OPEN_TO_EDIT`, so an edit never lands on the wrong document (improvement plan IM-5), and a
 * read naming another PDF is refused too. `editTargetRefusal` is the edit test, which an edit
 * tool's `plan` (run by `apply_batch`) passes too. `aliases` are old input names the tool still
 * takes. An edit tool returns once its change is saved (`savedEdit`), and takes a unique record id
 * prefix of 8 characters or more wherever it takes a record id, unless `idPrefixes` is false
 * (`apply_batch`, whose operations' plans resolve their own); every tool, read or edit, takes a
 * condition, folder or family by id, prefix or name (`./condition-refs.ts`). A tool with
 * `capability` is refused up front, in the store's wording, by a store without it.
 */
export const definePdfTool = <S extends ZodType, O>(tool: {
  name: string
  title: string
  description: string
  effect: 'read' | 'edit'
  input: S
  aliases?: AgentInputAliases
  idPrefixes?: false
  capability?: PdfToolCapability
  run(host: PdfAgentHost, input: output<S>): AgentResult<O> | Promise<AgentResult<O>>
}): AgentTool<PdfAgentHost, output<S>, O> => {
  const { idPrefixes, capability, aliases: given, ...withRun } = tool
  // C1, AT2: `page` and `pages` stay old names of `pageId` and `pageIds` for one release.
  const aliases = withPageFieldAliases(tool.input, given)
  const definition = {
    ...withRun,
    ...(aliases ? { aliases } : {}),
    run: capableRun(capability, sizedRun(tool.run)),
  }
  const edit = tool.effect === 'edit'
  const editRun = (run: (host: PdfAgentHost, input: output<S>) => ReturnType<typeof tool.run>) =>
    savedEdit<output<S>, O>(idPrefixes === false ? run : idPrefixedEdit(run))
  if (!(tool.input instanceof ZodObject) || 'documentId' in tool.input.shape)
    return defineAgentTool<PdfAgentHost, S, O>({
      ...definition,
      documentKind: 'pdf',
      run: edit ? editRun(definition.run) : takeoffRefRead(definition.run),
    })
  const inner = (host: PdfAgentHost, input: output<S>) =>
    definition.run(host, withoutDocumentId(input))
  const run = edit ? editRun(inner) : takeoffRefRead(inner)
  return defineAgentTool<PdfAgentHost, S, O>({
    ...definition,
    documentKind: 'pdf',
    input: tool.input.safeExtend({
      documentId: edit ? editDocumentIdField : readDocumentIdField,
    }) as unknown as S,
    run(host, input) {
      const refusal = edit
        ? editTargetRefusal(host, input)
        : readTargetRefusal(host, input, tool.name)
      if (refusal) return agentRefusal(refusal)
      return run(host, input)
    },
  })
}

/**
 * What an edit tool plans before it runs: the step's name, the mutation (which refuses by throwing,
 * as every PDF command), and the result read from the document once it is committed (`dryRun`:
 * previewed, not committed, where a tool may answer more for the agent to check).
 */
export interface PdfEditPlan {
  label: string
  mutate: HistoryMutation<PdfDocument>
  result(document: PdfDocument, context?: { dryRun?: boolean }): unknown
}

/** An edit tool: its `plan` also runs inside `apply_batch`, so a batch is one undo step. */
export type PdfEditTool<I = unknown> = AgentTool<PdfAgentHost, I, unknown> & {
  plan(host: PdfAgentHost, input: I): PdfEditPlan | string
  /** The pages its plan reads, loaded before `plan`; none for most tools. */
  loads?(host: PdfAgentHost, input: I): readonly PageRef[]
}

/**
 * Commits `plan` through the host (or previews it with `options.dryRun`); the plan's result read
 * from the edit's own document in the edit envelope (C7, `./edit-envelope.ts`): `changed`,
 * `dryRun`, the ids `created`, `updated`, `deleted` per kind, `notes`, `owner`, `undoScope`, and
 * the counts per kind (`changes`).
 */
export function commitPlan(
  host: PdfAgentHost,
  plan: PdfEditPlan | string,
  options: PdfAgentEditOptions = {},
): AgentResult {
  if (typeof plan === 'string') return agentRefusal(plan)
  const outcome = host.edit(plan.label, plan.mutate, options)
  // C8: a validator's "Measurement type 12 of kind …" named as the tools name it (the condition by
  // name, `conditionMessageInToolTerms`), then what is left in tool terms (a markup, saved field
  // names; `inToolTerms`): `pdfRefusalInToolTerms`, as the envelope does.
  if (!outcome.ok) return agentRefusal(pdfRefusalInToolTerms(host, outcome.reason))
  if (!outcome.changed)
    return pdfEditResult(
      host,
      outcome,
      withEndedTool(
        asObject(plan.result(host.document(), { dryRun: options.dryRun })),
        outcome.endedTool,
        options.dryRun,
      ),
      options.dryRun,
    )
  return pdfEditResult(
    host,
    outcome,
    withEndedTool(
      withNotes(
        asObject(
          plan.result(outcome.document ?? host.document(), { dryRun: outcome.dryRun === true }),
        ),
      ),
      outcome.endedTool,
      options.dryRun,
    ),
    options.dryRun,
  )
}

/** A tool's answer with `withEndedTool` applied to its value when it succeeded. */
export function resultWithEndedTool(
  result: AgentResult,
  endedTool: string | undefined,
  dryRun?: boolean,
): AgentResult {
  if (!result.ok || !endedTool) return result
  return { ...result, value: withEndedTool(asObject(result.value), endedTool, dryRun) }
}

/**
 * `result` with `endedTool` and its note when the edit ended (or with `dryRun` would end) the tool
 * running in the app first, as Escape would.
 */
export function withEndedTool(
  result: Record<string, unknown>,
  endedTool: string | undefined,
  dryRun?: boolean,
): Record<string, unknown> {
  if (!endedTool) return result
  const notes = Array.isArray(result.notes) ? (result.notes as string[]) : []
  return {
    ...result,
    endedTool,
    notes: [...notes, pdfToolEndedNote(endedTool, dryRun)],
  }
}

/**
 * A result with `notes`, the notices the user would see (X Results): the plan's own `notes` (paste
 * skips), locked markups left out (`lockedSkipped`), and for a batch the notes of each operation,
 * in order.
 */
export function withNotes(result: Record<string, unknown>): Record<string, unknown> {
  const notes: string[] = Array.isArray(result.notes) ? [...(result.notes as string[])] : []
  const locked = result.lockedSkipped
  if (typeof locked === 'number' && locked > 0)
    notes.push(
      locked === 1 ? 'One locked markup was skipped.' : `${locked} locked markups were skipped.`,
    )
  if (Array.isArray(result.results))
    for (const item of result.results as Record<string, unknown>[])
      if (Array.isArray(item?.notes)) notes.push(...(item.notes as string[]))
  return notes.length ? { ...result, notes } : result
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value }

/**
 * A PDF edit tool: `plan` builds the mutation, the tool commits it as one undo step. Its input
 * takes `dryRun` (checked and counted, nothing committed), and `apply_batch` can run its plan once
 * the tool is in `PDF_BATCH_TOOLS`. A new edit tool written with it gets both for free.
 */
export function definePdfEditTool<S extends ZodType>(tool: {
  name: string
  title: string
  description: string
  input: S
  /** Old input names the tool still takes: old name → current name. */
  aliases?: AgentInputAliases
  /** What it needs of the store: refused up front without it, in `apply_batch` too. */
  capability?: PdfToolCapability
  /**
   * The pages of the store's sheets the edit reads before it plans (a zone named on a sheet not
   * loaded): loaded first (`SheetStore.ensureLoaded`), in `apply_batch` too. Absent: none. An edit
   * refused for writing on a sheet not loaded loads it and plans again either way.
   */
  loads?(host: PdfAgentHost, input: output<S>): readonly PageRef[]
  plan(host: PdfAgentHost, input: output<S>): PdfEditPlan | string
}): PdfEditTool<output<S>> {
  const defined = definePdfTool({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    effect: 'edit',
    ...(tool.aliases ? { aliases: tool.aliases } : {}),
    ...(tool.capability ? { capability: tool.capability } : {}),
    input: withDryRun(tool.input),
    run: (host, input) => {
      const clean = withoutDryRun(input) as output<S>
      return commitLoading(
        host,
        () => tool.plan(host, clean),
        { dryRun: (input as { dryRun?: boolean }).dryRun },
        tool.loads?.(host, clean),
      )
    },
  })
  return Object.freeze({
    ...defined,
    // `apply_batch` calls `plan` without `run`: the same document test as `run`'s.
    plan: (host: PdfAgentHost, input: output<S>) => {
      const refusal =
        editTargetRefusal(host, input) ?? pdfToolCapabilityRefusal(host, tool.capability)
      if (refusal) return refusal
      const resolved = withFullIds(host, withoutDocumentId(withoutDryRun(input)))
      return 'refusal' in resolved ? resolved.refusal : tool.plan(host, resolved.input)
    },
    // What `apply_batch` loads before it plans (none when `plan` would refuse).
    loads: (host: PdfAgentHost, input: output<S>) => {
      if (!tool.loads || editTargetRefusal(host, input)) return []
      const resolved = withFullIds(host, withoutDocumentId(withoutDryRun(input)))
      return 'refusal' in resolved ? [] : tool.loads(host, resolved.input)
    },
  }) as unknown as PdfEditTool<output<S>>
}

/**
 * Commits the plan `plan()` makes (`commitPlan`), loading the store's sheets it reads first: the
 * pages `loads` names, then, when the store refuses the edit for writing on a sheet not loaded, the
 * sheets it reaches (`SheetStore.unloadedReach`), each time planning again on the loaded records.
 * One commit, so one undo step. Synchronous while nothing is loaded.
 */
export function commitLoading(
  host: PdfAgentHost,
  plan: () => PdfEditPlan | string,
  options: PdfAgentEditOptions = {},
  loads: readonly PageRef[] = [],
): AgentResult | Promise<AgentResult> {
  const store = host.store?.()
  const attempt = (): { made: PdfEditPlan | string; result: AgentResult } => {
    const made = plan()
    return { made, result: commitPlan(host, made, options) }
  }
  /** The sheets a refused edit reaches that are not loaded; none when nothing more would load. */
  const reachOf = ({ made, result }: ReturnType<typeof attempt>): PageRef[] =>
    !result.ok && store && typeof made !== 'string' ? store.unloadedReach(made.mutate) : []
  const retry = async (first: ReturnType<typeof attempt>): Promise<AgentResult> => {
    let last = first
    for (let round = 0; round < LOADING_ROUNDS; round++) {
      const reach = reachOf(last)
      if (!reach.length) break
      await store!.ensureLoaded(reach)
      last = attempt()
    }
    return last.result
  }
  if (store && loads.length) return store.ensureLoaded(loads).then(() => retry(attempt()))
  const first = attempt()
  return reachOf(first).length ? retry(first) : first.result
}

/** How many times an edit loads the sheets it reaches and plans again before it is refused. */
const LOADING_ROUNDS = 2
