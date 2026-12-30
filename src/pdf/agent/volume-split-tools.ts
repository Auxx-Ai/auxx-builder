/**
 * Split by discipline for an agent, as Auto-setup's `get_auto_setup` and `apply_auto_setup` (AS13)
 * are for the popover: `get_volume_split { documentId }` returns the files the review shows (groups
 * in volume order, pages, sheets, notes) and why a split is refused; `apply_volume_split {
 * documentId, groups?, dryRun }` splits through `runVolumeSplit`, as the dialog's Split, with
 * `groups` renaming, re-disciplining or merging rows by key; `undo: true` undoes the split
 * (`undoVolumeSplitRun`).
 *
 * The split writes new library documents and edits the project, not the open document, so these
 * are project tools (`documentKind: 'any'`) registered app-wide with the set tools
 * (`./read-entry.ts`) over the library, the asset store and the shared set editor; they are not
 * headless (a headless PDF registers the read tools alone).
 */
import { z } from 'zod'
import { agentOk, agentRefusal, documentIdInput, dryRunField } from '../../agent/core/define'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { ProjectDocument } from '../../persistence/project-document'
import { isSetDiscipline, parseDiscipline } from '../../persistence/set-disciplines'
import type { LibraryStore } from '../../platform/platform'
import { volumeSplitRefusal } from '../volume-split/apply'
import { volumeHomeProject } from '../volume-split/offer'
import {
  editVolumeSplitRow,
  mergeVolumeSplitRowInto,
  type VolumeSplitRow,
  volumeSplitPageText,
  volumeSplitPages,
  volumeSplitRows,
  volumeSplitRowsRefusal,
  volumeSplitSpecs,
} from '../volume-split/review-model'
import {
  runVolumeSplit,
  undoVolumeSplitRun,
  VOLUME_SPLIT_WORK_REASON,
  type VolumeSplitDeps,
  volumeNameOf,
  volumeSplitSizeRefusal,
} from '../volume-split/run'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import { volumeSplitOf } from '../volume-split/detect'
import { sheetStoreUnavailableMessage } from '../store/types'
import type { PdfAgentHost } from './host'
import { openDocumentId, setTool } from './set-tools'

export interface VolumeSplitToolDeps {
  library: Pick<
    LibraryStore,
    'readPdf' | 'projectsContaining' | 'readProject' | 'trash' | 'documentRevisions'
  >
  /** The shared set editor: the project step, undone with the project's other steps. */
  editor: VolumeSplitDeps['editor']
  /** The stored drawing index of a PDF (`readDocumentIndex` over the derived store). */
  readIndex(document: PdfDocument): Promise<DocumentIndex>
  /** The volume's file bytes, by asset id. */
  assetBytes(assetId: string): Promise<Uint8Array | null>
  /** Copies a written file into the library (`importPdfIntoLibrary`). */
  importPdf: VolumeSplitDeps['importPdf']
  /** The desktop app: no size limit (VS13). */
  desktop: boolean
  /** The index's run of the document is going. */
  indexing?(documentId: string): boolean
}

const NO_DOCUMENT = 'Name the PDF with documentId (list_library_pdfs), or open one.'
const NO_PROJECT = 'This PDF is not in a project of its own, so it cannot be split.'
const NOT_A_VOLUME =
  'This PDF is not a volume of several disciplines (two or more sheet-number designators with two or more sheets each), or its drawing index has not read its sheet numbers yet (analyze_document).'

const documentIdField = documentIdInput(
  'The volume PDF (list_library_pdfs). Absent: the PDF on screen.',
)

const setIdInput = z
  .string()
  .min(1)
  .optional()
  .describe('The project holding the volume. Absent: the PDF’s own (home) project.')

/** The PDF a call works on: `documentId`, else the open PDF. */
const documentIdOf = (host: AgentHostBase | null, documentId: string | undefined) =>
  documentId ?? (host?.kind === 'pdf' ? openDocumentId(host) : null)

/**
 * Up front: the open tab named, whose store has no file of its own (a project's sheets), is no
 * volume; the refusal in the store's wording, else null.
 */
function openTabRefusal(host: AgentHostBase | null, documentId: string): string | null {
  if (host?.kind !== 'pdf' || openDocumentId(host) !== documentId) return null
  const store = (host as PdfAgentHost).store?.()
  return store && !store.tab.ownFile
    ? sheetStoreUnavailableMessage('Splitting a volume', store.capabilities.mode)
    : null
}

/** The volume, its split, its pages and project as the review reads them; or the refusal. */
interface VolumeRead {
  document: PdfDocument
  split: ReturnType<typeof volumeSplitOf>
  pages: ReturnType<typeof volumeSplitPages>
  project: ProjectDocument | null
  /** Why it cannot be split, or null. */
  refusal: string | null
}

async function readVolume(
  deps: VolumeSplitToolDeps,
  documentId: string,
  setId?: string,
): Promise<VolumeRead | { failed: string }> {
  const project: ProjectDocument | null = setId
    ? await deps.editor.read(setId).catch(() => null)
    : await volumeHomeProject(deps.library, documentId, (id) => deps.editor.read(id))
  let document: PdfDocument
  try {
    const read = readPdfDocument(await deps.library.readPdf(documentId))
    if (read.status !== 'ok') return { failed: 'This PDF could not be read.' }
    document = read.document
  } catch {
    return { failed: `“${documentId}” is not a PDF of the library (list_library_pdfs).` }
  }
  const index = await deps.readIndex(document)
  const split = volumeSplitOf(document, index, {
    project,
    indexing: deps.indexing?.(documentId) ?? false,
  })
  const pages = volumeSplitPages(document, index)
  const refusal =
    (!project ? NO_PROJECT : null) ??
    (project ? volumeSplitRefusal(project, documentId) : null) ??
    (split?.blocked ? VOLUME_SPLIT_WORK_REASON : null) ??
    volumeSplitSizeRefusal(document, deps.desktop)
  return { document, split, pages, project, refusal }
}

const rowOut = (row: VolumeSplitRow, pages: ReturnType<typeof volumeSplitPages>) => {
  const sheets = row.pageIds.flatMap((id) => pages.get(id)?.sheet ?? [])
  return {
    key: row.id,
    name: row.name,
    discipline: row.discipline,
    pages: volumeSplitPageText(row.pageIds, pages),
    pageCount: row.pageIds.length,
    firstSheet: sheets[0] ?? null,
    lastSheet: sheets.at(-1) ?? null,
    ...(row.notes.length ? { notes: row.notes } : {}),
  }
}

const groupsInput = z
  .array(
    z.strictObject({
      key: z.string().min(1).describe('A group key from get_volume_split'),
      name: z.string().min(1).max(200).optional().describe('The file’s new name (no ".pdf")'),
      discipline: z.string().min(1).optional().describe('The file’s discipline'),
      mergeInto: z
        .string()
        .min(1)
        .optional()
        .describe('Another group’s key: this group’s pages join that file'),
    }),
  )
  .max(AGENT_LIMITS.maxReadIds)
  .optional()
  .describe('Changes to the groups as get_volume_split lists them; absent: as detected')

/** The review's rows with the agent's changes, or the refusal. */
function editedRows(
  rows: VolumeSplitRow[],
  changes: z.output<typeof groupsInput>,
  pages: ReturnType<typeof volumeSplitPages>,
): VolumeSplitRow[] | string {
  let out = rows
  const known = (key: string) => out.some((row) => row.id === key)
  for (const change of changes ?? []) {
    if (!known(change.key)) return `There is no group "${change.key}" (get_volume_split).`
    if (change.discipline !== undefined) {
      const discipline = parseDiscipline(change.discipline)
      if (!discipline || !isSetDiscipline(discipline))
        return `“${change.discipline}” is not a discipline.`
      out = editVolumeSplitRow(out, change.key, { discipline })
    }
    if (change.name !== undefined) out = editVolumeSplitRow(out, change.key, { name: change.name })
  }
  // Merges last, so a rename of the group merged into stands.
  for (const change of changes ?? []) {
    if (!change.mergeInto) continue
    if (!known(change.mergeInto)) return `There is no group "${change.mergeInto}" to merge into.`
    if (!known(change.key)) return `The group "${change.key}" is merged already.`
    out = mergeVolumeSplitRowInto(out, change.key, change.mergeInto, pages)
  }
  return out
}

/** The volume split tools over `deps`. */
export function createVolumeSplitTools(deps: VolumeSplitToolDeps): AnyAgentTool[] {
  const runDeps = (): VolumeSplitDeps => ({
    editor: deps.editor,
    library: deps.library,
    fileBytes: (document) => deps.assetBytes(document.source.assetId),
    importPdf: deps.importPdf,
    desktop: deps.desktop,
  })

  const getVolumeSplit = setTool({
    name: 'get_volume_split',
    title: 'Get volume split',
    description:
      'The split by discipline of a drawing volume holding several disciplines (Vol 2: general, mechanical, electrical, …), as the Split by discipline review shows it, from its drawing index: one file per group in volume order (key, name, discipline, page numbers, first and last sheet, notes such as a stray sheet kept in a group). "state" is indexing while the drawing index still reads its pages, ready, or none when the PDF is not a volume of several disciplines. "refusal" says why it cannot be split (not in a project of its own, already split, markups or takeoff on it, too large on the web). Nothing is written; apply_volume_split splits.',
    effect: 'read',
    input: z.strictObject({ documentId: documentIdField, setId: setIdInput }),
    async run(host, input) {
      const documentId = documentIdOf(host, input.documentId)
      if (!documentId) return agentRefusal(NO_DOCUMENT)
      const tabRefusal = openTabRefusal(host, documentId)
      if (tabRefusal) return agentRefusal(tabRefusal)
      const read = await readVolume(deps, documentId, input.setId)
      if ('failed' in read) return agentRefusal(read.failed)
      const { document, split, pages, project, refusal } = read
      const rows = split?.state === 'ready' ? volumeSplitRows(split.groups) : []
      return agentOk({
        documentId,
        name: document.name,
        pageCount: document.pages.length,
        setId: project?.documentId ?? null,
        state: split?.state ?? 'none',
        ...(split ? {} : { note: NOT_A_VOLUME }),
        files: rows.length,
        groups: rows.map((row) => rowOut(row, pages)),
        refusal: split?.state === 'ready' ? refusal : null,
      })
    },
  })

  const applyVolumeSplit = setTool({
    name: 'apply_volume_split',
    title: 'Apply volume split',
    description:
      'Splits a drawing volume into one PDF per discipline, as the Split by discipline review’s Split: writes the files, adds them to the project in the volume’s place and folder, each with its discipline, and keeps the volume hidden as their source. groups (keys from get_volume_split) renames a file, changes its discipline or merges a group into another (mergeInto); absent: as detected. dryRun checks and lists the files without writing. undo: true undoes the split of the volume (its files go to Trash, the volume is a member again). Then run Auto-setup on each file.',
    effect: 'edit',
    input: z.strictObject({
      documentId: documentIdField,
      setId: setIdInput,
      groups: groupsInput,
      undo: z.boolean().optional().describe('true: undo the split of this volume'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const documentId = documentIdOf(host, input.documentId)
      if (!documentId) return agentRefusal(NO_DOCUMENT)
      const tabRefusal = openTabRefusal(host, documentId)
      if (tabRefusal) return agentRefusal(tabRefusal)
      if (input.undo) {
        const setId =
          input.setId ??
          (await deps.library.projectsContaining(documentId).catch(() => [])).find(
            (entry) => !entry.reference,
          )?.id
        if (!setId) return agentRefusal(NO_PROJECT)
        const pdf = await deps.library.readPdf(documentId).catch(() => null)
        const name = volumeNameOf({ name: pdf?.name ?? documentId })
        if (input.dryRun)
          return agentOk({ setId, dryRun: true, wouldUndo: `Undo split of ${name}` })
        const refusal = await undoVolumeSplitRun(runDeps(), setId, documentId, name)
        return refusal ? agentRefusal(refusal) : agentOk({ setId, undone: `Split of ${name}` })
      }
      const read = await readVolume(deps, documentId, input.setId)
      if ('failed' in read) return agentRefusal(read.failed)
      const { document, split, pages, project, refusal } = read
      if (!split) return agentRefusal(NOT_A_VOLUME)
      if (split.state !== 'ready')
        return agentRefusal('The drawing index is still reading the PDF’s pages. Try again.')
      if (refusal || !project) return agentRefusal(refusal ?? NO_PROJECT)
      const rows = editedRows(volumeSplitRows(split.groups), input.groups, pages)
      if (typeof rows === 'string') return agentRefusal(rows)
      const invalid = volumeSplitRowsRefusal(rows)
      if (invalid) return agentRefusal(invalid)
      const outcome = await runVolumeSplit(runDeps(), {
        setId: project.documentId,
        volume: document,
        files: volumeSplitSpecs(rows, pages),
        ...(input.dryRun ? { dryRun: true } : {}),
      })
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: project.documentId,
        label: outcome.label,
        ...(outcome.dryRun ? { dryRun: true } : {}),
        files: outcome.files.map((file, i) => ({
          ...(file.documentId ? { documentId: file.documentId } : {}),
          fileName: file.fileName,
          discipline: file.discipline,
          pages: volumeSplitPageText(rows[i]!.pageIds, pages),
        })),
        ...(outcome.dryRun
          ? {}
          : {
              undo: 'apply_volume_split { undo: true } undoes the split.',
              next: 'Run get_auto_setup on each file to set it up.',
            }),
      })
    },
  })

  return [getVolumeSplit, applyVolumeSplit] as AnyAgentTool[]
}
