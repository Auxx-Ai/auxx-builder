/**
 * Shared pieces of the PDF agent tools of agent-control-v2.md P3 to P5: pages named by id or
 * number, colors, base64 files, and edit tools whose plan needs asynchronous work first (the asset
 * store, the library), which therefore do not run inside `apply_batch`.
 */
import { type output, z, type ZodType } from 'zod'
import { agentRefusal, withDryRun, withoutDryRun } from '../../agent/core/define'
import type { AgentResult } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupBox } from '../model/markup'
import {
  commitLoading,
  definePdfTool,
  type PdfEditPlan,
  type PdfToolCapability,
  ptToMm,
  resultWithEndedTool,
} from './define'
import type { PdfAgentHost } from './host'
import { pageIdsInput, pageInput, resolveDocumentPage, resolveDocumentPages } from './page-resolver'
import type { PdfAgentServices } from './services'

/** A page: its id, its number from 1 or its sheet number (`./page-resolver.ts`, C1). */
export const pageRef = pageInput

export const pageRefs = pageIdsInput

const MAX_EDIT_IDS = AGENT_LIMITS.maxRecordsPerEdit

/** The markup ids of a bulk edit: at most `maxRecordsPerEdit`, more refused in plain words. */
export const editIdsInput = z
  .array(z.string())
  .min(1)
  .max(MAX_EDIT_IDS, `At most ${MAX_EDIT_IDS} ids per call; split into batches.`)
  .describe(`At most ${MAX_EDIT_IDS}`)

export const colorInput = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Write a color as #rrggbb.')
  .transform((value) => value.toLowerCase())

/**
 * The id of the page `ref` names (id, number, sheet number by label, id prefix), or the refusal:
 * the shared resolver (`resolveDocumentPage`).
 */
export const resolvePage = (
  document: PdfDocument,
  ref: string | number,
): string | { refusal: string } => resolveDocumentPage(document, ref)

/** The ids of the pages `refs` name (once each, as named), or the refusal naming the unknown. */
export const resolvePages = (
  document: PdfDocument,
  refs: readonly (string | number)[],
): string[] | { refusal: string } => resolveDocumentPages(document, refs)

/** Base64 bytes, or null when the text is not base64. */
export { base64Bytes } from '../../images/agent-ingest'

export const NO_SERVICES_REASON = 'This needs the PDF app; it is not available here.'

/** The services, or the refusal. */
export const servicesOf = (host: PdfAgentHost): PdfAgentServices | { refusal: string } =>
  host.services() ?? { refusal: NO_SERVICES_REASON }

/**
 * An edit tool whose plan is built after asynchronous work (`prepare`), then committed as one undo
 * step through the host (or previewed with `dryRun`). A tool running in the app is ended first or
 * refuses it, before anything is stored. Not batchable: `apply_batch` plans synchronously.
 */
export function definePdfAsyncEditTool<S extends ZodType>(tool: {
  name: string
  title: string
  description: string
  input: S
  /** What it needs of the store: refused up front without it. */
  capability?: PdfToolCapability
  prepare(
    host: PdfAgentHost,
    input: output<S>,
    options: { dryRun: boolean },
  ): Promise<PdfEditPlan | string | AgentResult>
}) {
  return definePdfTool({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    effect: 'edit',
    ...(tool.capability ? { capability: tool.capability } : {}),
    input: withDryRun(tool.input),
    async run(host, input) {
      const dryRun = (input as { dryRun?: boolean }).dryRun === true
      // A tool left running in the app is ended first, as Escape would.
      const cleared = host.endActiveTool(dryRun)
      if (!cleared.ok) return agentRefusal(cleared.reason)
      const plan = await tool.prepare(host, withoutDryRun(input) as output<S>, { dryRun })
      if (typeof plan === 'object' && 'ok' in plan)
        return resultWithEndedTool(plan, cleared.endedTool, dryRun)
      // A project's sheet not loaded yet is loaded and the plan committed again, as the synchronous
      // edit tools do: an image placed on a sheet no tab has read.
      const result = await commitLoading(host, () => plan, { dryRun })
      return resultWithEndedTool(result, cleared.endedTool, dryRun)
    },
  })
}

/** A box in PDF points: lower-left corner, size and a turn about its center. */
export const ptBox = z.strictObject({
  x: z.number().finite().describe('Lower-left corner, PDF points'),
  y: z.number().finite().describe('Lower-left corner, PDF points'),
  width: z.number().positive().describe('PDF points'),
  height: z.number().positive().describe('PDF points'),
  rotation: z.number().finite().default(0).describe('Degrees counterclockwise about the center'),
})

/** `box` as a markup box in page millimetres. */
export const markupBoxOf = (box: z.output<typeof ptBox>): PdfMarkupBox => ({
  center: { x: ptToMm(box.x + box.width / 2), y: ptToMm(box.y + box.height / 2) },
  widthMm: ptToMm(box.width),
  heightMm: ptToMm(box.height),
  rotationDeg: ((box.rotation % 360) + 360) % 360,
})
