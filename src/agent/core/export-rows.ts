/**
 * `export_rows` for every document kind (agent speed): a document's data as JSONL rows in chunks,
 * for the in-app agent's virtual shell (`server/agent/shell/`), which turns them into lazy files,
 * and for an external client (Claude Code through `call_document_tool`), which pages them into its
 * own files. One tool per registry: the PDF app registers it on every route
 * (`src/pdf/agent/export-tools.ts`, the background reader of library PDFs); the design and the
 * Estimator lend their open document's rows through this module's port (`registerAgentExportRows`),
 * and a headless runner of theirs registers `openDocumentExportTools()`. The contracts (kinds, the
 * manifest, the chunk) live here, so the three apps and the shell read one shape.
 *
 * Rows are summaries, never geometry by default: a design's positions are their own dataset
 * (`geometry`), outlines and full records stay behind the read tools. Each document's `meta`
 * answer is its manifest: revision, schema version, units, the datasets with their row counts and
 * fields, and the coverage (what is included, what was left out and why); an export that cannot
 * be complete says so (`coverage.complete: false`).
 *
 * This module imports no app code, so the Worker, the app and the headless runners load it alike.
 */
import { z } from 'zod'
import { fullAppText, PDF_ONLY } from '../../config/app-edition'
import { agentRefusal, defineAgentTool } from './define'
import type { AgentPartialCoverage } from './quantities'
import type { AgentDocumentKind, AgentHostBase, AgentResult, AnyAgentTool } from './types'
import { agentCallScope } from './registry'

export const EXPORT_ROWS_TOOL = 'export_rows'

/** The document kinds with rows, and the row kinds (`kind`) each exports. `meta` is the manifest. */
export const EXPORT_ROWS_KINDS_BY_DOCUMENT = {
  pdf: ['meta', 'pages', 'markups', 'conditions', 'page_text'],
  design: ['meta', 'elements', 'geometry', 'types', 'levels', 'relationships'],
  estimate: ['meta', 'lines'],
  'cost-book': ['meta', 'items', 'rates'],
} as const

export type ExportDocumentKind = keyof typeof EXPORT_ROWS_KINDS_BY_DOCUMENT
export type ExportRowsKind = (typeof EXPORT_ROWS_KINDS_BY_DOCUMENT)[ExportDocumentKind][number]
/** A row kind other than the manifest. */
export type ExportDatasetKind = Exclude<ExportRowsKind, 'meta'>

export const EXPORT_DOCUMENT_KINDS = Object.keys(EXPORT_ROWS_KINDS_BY_DOCUMENT) as [
  ExportDocumentKind,
  ...ExportDocumentKind[],
]

/** Every row kind, once, in the order above. */
export const EXPORT_ROWS_KINDS = [
  ...new Set(Object.values(EXPORT_ROWS_KINDS_BY_DOCUMENT).flat()),
] as [ExportRowsKind, ...ExportRowsKind[]]

/** The shell's file of a dataset (`page_text` is one file per page: `pages/<n>/text.txt`). */
export const exportFileOf = (kind: ExportDatasetKind): string =>
  kind === 'page_text' ? 'pages/<n>/text.txt' : `${kind}.jsonl`

/**
 * Adjustable policy: the most characters one chunk's rows take once written as JSON (escaped, as
 * the answer travels): with the rest of the answer, under the 1 MiB a Durable Object WebSocket
 * message carries from a tab to the person's `UserRoom` (`USER_ROOM_MAX_REPORT_BYTES` there).
 */
export const EXPORT_CHUNK_CHARS = 640_000

export const exportRowsInput = z.strictObject({
  documentId: z
    .string()
    .min(1)
    .optional()
    .describe(
      `The document: a library PDF by id from any document${fullAppText(', else the open design, estimate or cost book')}. Absent: the open document.`,
    ),
  kind: z.enum(EXPORT_ROWS_KINDS),
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('page_text: one page, by its number from 1. Absent: every page, chunk by chunk.'),
  cursor: z.number().int().min(0).optional().describe('The `next` of the previous chunk.'),
})
export type ExportRowsInput = z.output<typeof exportRowsInput>

/** One dataset as the manifest lists it. */
export interface ExportDataset {
  kind: ExportDatasetKind
  /** The shell's file (`elements.jsonl`). */
  file: string
  /** Rows the dataset holds now (pages for `page_text`); null when not known before reading it. */
  rows: number | null
  /** The fields of a row (optional ones included). */
  fields: readonly string[]
}

/** What an export holds of its document, and what it leaves out. */
export interface ExportCoverage {
  /** True when nothing the datasets stand for is missing (left-out kinds aside, by design). */
  complete: boolean
  /** What the datasets hold, in words. */
  included: string[]
  /** What they do not hold and why (and where to read it instead). */
  leftOut: { what: string; why: string }[]
}

/**
 * `export_rows { kind: 'meta' }`: a document's manifest. `revision` moves with anything its rows
 * are made of (a saved revision or an edit not saved yet), so the shell rebuilds its files then.
 * The shell adds `owner` (where the document lives) when it writes `meta.json`.
 */
export interface ExportRowsManifest {
  documentId: string
  kind: ExportDocumentKind
  name: string
  revision: string
  /** The document format's schema version the rows were read from. */
  schemaVersion: number
  /** How values are written: name → unit (`length: 'mm'`, `money: 'USD'`). */
  units: Record<string, string>
  datasets: ExportDataset[]
  coverage: ExportCoverage
  /** PDF (TB-3's fields, kept): pages and markups. */
  pageCount?: number
  markupCount?: number
  /** A project's rows while some sheets are not loaded (`query.coverage`). */
  partial?: AgentPartialCoverage
}

/** A chunk of rows: JSONL in `rows`, `next` when more follow. */
export interface ExportRowsChunk {
  documentId: string
  kind: ExportDatasetKind
  revision: string
  /** Rows of the whole export (pages for `page_text`). */
  total: number
  /** The first row's index. */
  from: number
  count: number
  rows: string
  next?: number
  /** The markup rows of a project while some sheets are not loaded (`query.coverage`). */
  partial?: AgentPartialCoverage
}

/** A line's length once written inside a JSON string (quotes and escapes). */
export const escapedLength = (line: string): number => JSON.stringify(line).length - 2

/** Lines from `from` while the chunk stays within `EXPORT_CHUNK_CHARS` (always one at least). */
export function exportChunkOf<T>(
  items: readonly T[],
  from: number,
  line: (item: T, index: number) => string,
): { rows: string; count: number; next: number | undefined } {
  let rows = ''
  let size = 0
  let index = from
  while (index < items.length) {
    const next = `${line(items[index]!, index)}\n`
    const nextSize = escapedLength(next)
    if (rows && size + nextSize > EXPORT_CHUNK_CHARS) break
    rows += next
    size += nextSize
    index++
  }
  return { rows, count: index - from, next: index < items.length ? index : undefined }
}

/** A chunk of `lines` (each one JSON row, no newline) from `cursor`, as `export_rows` answers. */
export function exportLinesChunk(
  head: { documentId: string; kind: ExportDatasetKind; revision: string },
  lines: readonly string[],
  cursor: number | undefined,
): ExportRowsChunk {
  const from = cursor ?? 0
  const chunk = exportChunkOf(lines, from, (line) => line)
  return {
    ...head,
    total: lines.length,
    from,
    count: chunk.count,
    rows: chunk.rows,
    ...(chunk.next !== undefined ? { next: chunk.next } : {}),
  }
}

/** An FNV-1a fingerprint of `values` (strings as they are, the rest as JSON), base 36. */
export function exportFingerprint(values: Iterable<unknown>): string {
  let hash = 0x811c9dc5
  for (const value of values) {
    const text = typeof value === 'string' ? value : JSON.stringify(value ?? null)
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
    hash ^= 0x1f
  }
  return (hash >>> 0).toString(36)
}

/** A refusal of a row kind `kind` the document does not export, naming those it does. */
export function exportKindRefusal(documentKind: ExportDocumentKind, kind: string): AgentResult {
  const noun = documentKind === 'cost-book' ? 'cost book' : documentKind
  return agentRefusal(
    `${/^[aeiou]/.test(noun) ? 'An' : 'A'} ${noun} exports ${EXPORT_ROWS_KINDS_BY_DOCUMENT[documentKind].join(', ')}; not "${kind}".`,
  )
}

// The port: the open document's rows, by kind ----------------------------------------------------

/** How a design or the Estimator lends the rows of its open document. */
export interface AgentExportRowsProvider {
  documentKind: Exclude<ExportDocumentKind, 'pdf'>
  /** Whether `documentId` names the open document (its library id, or cloud id when known). */
  names(host: AgentHostBase, documentId: string): boolean
  /** The rows of the open document (`input.kind` among its kinds; `meta` the manifest). */
  run(host: AgentHostBase, input: ExportRowsInput): AgentResult | Promise<AgentResult>
}

const providers = new Map<AgentDocumentKind, AgentExportRowsProvider>()

/** Lends `provider`'s rows to `export_rows` while its kind is open; returns the unregistration. */
export function registerAgentExportRows(provider: AgentExportRowsProvider): () => void {
  providers.set(provider.documentKind, provider)
  return () => {
    if (providers.get(provider.documentKind) === provider) providers.delete(provider.documentKind)
  }
}

/** The provider of the open document's kind, or null. */
export function agentExportRows(kind: AgentDocumentKind | null | undefined) {
  return (kind && providers.get(kind)) || null
}

/**
 * The provider of the open document `host` when a call naming `documentId` is for it: absent, its
 * own id, or an id its host answers to (`host.names`: a design's library and cloud ids, so the
 * library id a relay fills in for a design open but not shown reaches it). `loose` (asked once
 * `documentId` named no library PDF) also takes a cloud id the relay routed to this tab: a cloud
 * room's call scope lists the session's cloud ids.
 */
export function openDocumentProvider(
  host: AgentHostBase | null,
  documentId: string | undefined,
  loose = false,
): AgentExportRowsProvider | null {
  const provider = host ? agentExportRows(host.kind) : null
  if (!host || !provider) return null
  if (documentId === undefined || provider.names(host, documentId) || host.names?.(documentId))
    return provider
  if (!loose) return null
  const scope = agentCallScope(host)
  return scope?.cloudDocumentIds.has(documentId) && !scope.localDocumentIds?.has(documentId)
    ? provider
    : null
}

export const EXPORT_ROWS_TITLE = 'Export rows'

/**
 * The description an MCP client reads (Claude Code through `call_document_tool`): what each kind
 * holds and how to page, so the client can write the rows to files and compute over them itself.
 */
export const EXPORT_ROWS_DESCRIPTION = [
  "A document's data as JSONL rows to compute over (jq, grep, a script), not to read into the conversation: page through every chunk, write `rows` to a file, then count, sum, group and join there.",
  'Start with kind "meta": the manifest (revision, schema version, units, each dataset with its row count and fields, and coverage: what is included, what was left out and why; coverage.complete false means the rows are not the whole document).',
  'PDF (any library PDF by documentId): pages, markups (one per markup: kind, condition typeId, page, quantities, categories by set name, bounds; no geometry), conditions (one per takeoff condition: kind, dimensions, totals, category defaults and object counts per category value), page_text (one page with `page`).',
  ...(PDF_ONLY
    ? []
    : [
        'Design (the open one): elements (id, kind, type, level, host, mark, group, selected properties, canonical quantities as the schedules compute them), geometry (positions only, on request), types, levels, relationships (hosts, attachments, joins, groups, constraints).',
        'Estimate (the open one): lines (computed: quantity, unit, unit price, total, the sources of their quantities, pricing state). Cost book (the open one): items (its items and assemblies, as its Items grid shows them), rates (each labor and equipment rate with its burdened hourly cost).',
      ]),
  'Chunks hold about 640k characters; while an answer has `next`, call again with cursor: next. Every chunk carries `revision`: if it changes between chunks, start again. Read-only.',
].join(' ')

/** `provider`'s rows of the open document `host` (a kind it does not export refused). */
export function openDocumentRows(
  provider: AgentExportRowsProvider,
  host: AgentHostBase,
  input: ExportRowsInput,
): AgentResult | Promise<AgentResult> {
  const kinds: readonly string[] = EXPORT_ROWS_KINDS_BY_DOCUMENT[provider.documentKind]
  if (!kinds.includes(input.kind)) return exportKindRefusal(provider.documentKind, input.kind)
  return provider.run(host, input)
}

/**
 * `export_rows` where no PDF reader is registered (a headless design or estimate): the open
 * document's rows, whatever `documentId` the runner was given (it opened that document).
 */
export function openDocumentExportTools(): AnyAgentTool[] {
  const tool = defineAgentTool<AgentHostBase, typeof exportRowsInput, unknown>({
    name: EXPORT_ROWS_TOOL,
    title: EXPORT_ROWS_TITLE,
    description: EXPORT_ROWS_DESCRIPTION,
    documentKind: 'any',
    effect: 'read',
    input: exportRowsInput,
    run(host, input) {
      const provider = agentExportRows(host.kind)
      if (!provider) return agentRefusal(`A ${host.kind} has no rows to export.`)
      return openDocumentRows(provider, host, input)
    },
  })
  return [tool as AnyAgentTool]
}
