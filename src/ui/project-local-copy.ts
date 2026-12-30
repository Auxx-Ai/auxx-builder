/**
 * Make local copy of a project: a new project on this device, named "<name> (local copy)", with a
 * copy of each document the cloud project is the home of (`CloudDocuments.makeLocalCopy` per
 * document, each linked to nothing). In the copy those members point at their copies; the project's
 * references stay as they are (their homes are other projects). The cloud project is left for its
 * team.
 *
 * The copied ids are replaced wherever the project names them (members, `splitFrom`,
 * `supersededBy`, findings, sheet links: every string equal to a copied id), since they are UUIDs.
 * A home that cannot be copied (not in the workspace, a refusal) is kept in the copy as a
 * reference to the original, so the document keeps its one home; the result lists it.
 *
 * **Sheets.** The copy takes the sheets' records with their summaries, read through the synced
 * storage so what this device lacks comes down, and the sheet files and the files records name. A
 * failed read is never an empty sheet: the cloud's heads are read first, as the copy must not be
 * behind the register it takes, then every sheet's records before anything else is copied, and
 * either failing refuses the whole copy, with nothing left behind. The files are different, as a
 * sheet with no file shows that it has none: one that cannot be had is left out and listed
 * (`filesLeftOut`).
 */
import {
  type ProjectDocument,
  type ProjectMember,
  reviseProjectDocument,
} from '../persistence/project-document'
import { registerAssetIds } from '../persistence/project-register'
import {
  type ProjectSheetStorage,
  type SheetRecordsContent,
  type SheetRecordsWrite,
  SHEETS_NOT_CURRENT_TEXT,
  SheetRecordsUnavailable,
  sheetRecordsAssetIds,
  sheetsUnreadText,
} from '../persistence/project-sheet-storage'
import type { LocalDocumentRef } from '../platform/platform'

/** The cloud methods used here (`CloudDocuments`', structurally). */
export interface ProjectLocalCopyCloud {
  status(id: string): { orgId: string; documentId: string } | null
  makeLocalCopy(orgId: string, documentId: string): Promise<LocalDocumentRef>
}

/** The library methods used here (`LibraryStore`'s, structurally). */
export interface ProjectLocalCopyLibrary {
  readProject(id: string): Promise<ProjectDocument>
  saveProject(document: unknown, baseRevisionId: string | null): Promise<ProjectDocument>
  /** To take a copy that failed away again; absent, it stays. */
  trash?(id: string, baseRevisionId: string): Promise<void>
  permanentlyDelete?(id: string, confirmed: boolean): Promise<void>
}

/** A group of sheets read and written at once. */
const SHEETS_PER_GROUP = 50
/** Sheet files copied at once. */
const FILES_AT_ONCE = 3

export interface ProjectLocalCopyResult {
  /** The new local project's library id. */
  projectId: string
  name: string
  /** Home documents copied. */
  copied: number
  /** Home documents that could not be copied (kept as references to the originals). */
  failed: readonly { documentId: string; name: string; reason: string }[]
  /** Sheets whose records were copied. */
  sheets: number
  /** Files (sheet files, files records name) that could not be read and are not in the copy. */
  filesLeftOut: readonly string[]
}

/** What a finished copy has to say about what it lacks, or null. */
export function localCopyNotes(
  copy: Pick<ProjectLocalCopyResult, 'failed' | 'filesLeftOut'>,
): string | null {
  const notes: string[] = []
  const left = copy.failed.length
  if (left)
    notes.push(
      `${left} ${left === 1 ? 'document' : 'documents'} could not be copied and ${left === 1 ? 'is' : 'are'} kept as ${left === 1 ? 'a reference' : 'references'}: ${copy.failed.map((f) => f.name).join(', ')}.`,
    )
  const files = copy.filesLeftOut.length
  if (files)
    notes.push(
      `${files} ${files === 1 ? 'file' : 'files'} of its sheets could not be read and ${files === 1 ? 'is' : 'are'} not in the copy.`,
    )
  return notes.length ? notes.join(' ') : null
}

/** The name of a project's local copy (L13). */
export const localCopyName = (name: string) => `${name} (local copy)`

/** Whether `member` is at home in its project (hidden sources and issues too). */
const isHome = (member: Pick<ProjectMember, 'role'>) => member.role !== 'reference'

const reasonOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'It could not be copied.'

/** The project's own keys, never remapped (`members` is remapped on its own). */
const OWN_KEYS = new Set(['documentId', 'revisionId', 'name', 'kind', 'members'])

/** Every string in `value` that is a key of `ids` replaced by its value (a deep copy). */
function remapIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (ids.get(value) ?? value) as T
  if (Array.isArray(value)) return value.map((item) => remapIds(item, ids)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = remapIds(item, ids)
    return out as T
  }
  return value
}

async function inGroups<T>(
  items: readonly T[],
  size: number,
  work: (group: readonly T[]) => Promise<void>,
): Promise<void> {
  for (let at = 0; at < items.length; at += size) await work(items.slice(at, at + size))
}

/** Reads every one of `sheetIds`, which brings down what is not here; rejects as soon as one fails. */
async function readEverySheet(
  sheets: Pick<ProjectSheetStorage, 'getRecords' | 'refreshHeads'>,
  projectId: string,
  sheetIds: readonly string[],
): Promise<void> {
  if (sheetIds.length && (await sheets.refreshHeads?.(projectId)) === false)
    throw new Error(SHEETS_NOT_CURRENT_TEXT)
  const unread: string[] = []
  await inGroups(sheetIds, SHEETS_PER_GROUP, async (group) => {
    try {
      await sheets.getRecords(projectId, group)
    } catch (error) {
      if (!(error instanceof SheetRecordsUnavailable)) throw error
      unread.push(...error.missing)
    }
  })
  if (unread.length) throw new Error(sheetsUnreadText(unread.length))
}

/** The records and files of the sheets of `sourceId` into `targetId`; the files left out. */
async function copySheets(
  sheets: ProjectSheetStorage,
  sourceId: string,
  targetId: string,
  project: Pick<ProjectDocument, 'sheets'>,
  ids: ReadonlyMap<string, string>,
  progress: () => void,
): Promise<{ sheets: number; filesLeftOut: string[] }> {
  const sheetIds = (project.sheets ?? []).map((sheet) => sheet.id)
  const summaries = new Map(
    (await (sheets.local ?? sheets).summaries(sourceId)).map((each) => [each.sheetId, each]),
  )
  const named = new Set<string>()
  let copied = 0
  await inGroups(sheetIds, SHEETS_PER_GROUP, async (group) => {
    const found = await sheets.getRecords(sourceId, group)
    sheetRecordsAssetIds(found.values(), named)
    const writes = [...found.values()].map((sheet): SheetRecordsWrite => {
      const { sheetRecordsVersion, sheetId, revision, modifiedAt, ...content } = sheet
      const summary = summaries.get(sheetId)
      return {
        sheetId,
        baseRevision: null,
        records: remapIds(content as SheetRecordsContent, ids),
        // A summary of another revision is not of these records.
        ...(summary?.recordsRevision === revision && {
          summary: {
            setupRevision: summary.setupRevision,
            data: remapIds(summary.data, ids),
          },
        }),
      }
    })
    if (writes.length) await sheets.saveRecords(targetId, { writes })
    copied += writes.length
    for (const _ of group) progress()
  })
  const files = registerAssetIds(project.sheets)
  const lacking = await sheets.missingSheetFiles(targetId, files)
  const left: string[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(FILES_AT_ONCE, lacking.length) }, async () => {
      while (next < lacking.length) {
        const sha256 = lacking[next++]!
        const file = await sheets.getSheetFile(sourceId, sha256).catch(() => null)
        if (file) await sheets.putSheetFile(targetId, sha256, file)
        else left.push(sha256)
        progress()
      }
    }),
  )
  for (let done = lacking.length; done < files.length; done++) progress()
  // The asset store is shared by the projects here, so these only have to be in it.
  left.push(...((await sheets.fetchNamedSheetFiles?.(sourceId, [...named])) ?? []))
  return { sheets: copied, filesLeftOut: left }
}

/**
 * Copies cloud project `projectId` (a library id of its working copy) to this device with its home
 * documents and, given `sheets`, its sheets; resolves to the new project. Rejects when the project
 * is not in a workspace, or the project itself or one of its sheets cannot be copied (nothing is
 * left behind then but documents already copied).
 */
export async function makeLocalCopyOfProject(
  cloud: ProjectLocalCopyCloud,
  library: ProjectLocalCopyLibrary,
  projectId: string,
  options: {
    onProgress?: (done: number, total: number) => void
    /** The platform's storage, which fetches what this device lacks. */
    sheets?: ProjectSheetStorage
  } = {},
): Promise<ProjectLocalCopyResult> {
  const status = cloud.status(projectId)
  if (!status) throw new Error('This project is not in a workspace.')
  const { orgId } = status
  const { sheets } = options
  const sourceId = sheets ? (await library.readProject(projectId)).documentId : ''
  // The project first, at its latest revision: its members are the ones copied below.
  const copy = await cloud.makeLocalCopy(orgId, status.documentId)
  const read = await library.readProject(copy.id)
  const discard = async () => {
    await sheets?.deleteProject(read.documentId).catch(() => {})
    try {
      const { revisionId } = await library.readProject(copy.id)
      await library.trash?.(copy.id, revisionId)
      await library.permanentlyDelete?.(copy.id, true)
    } catch {
      // It stays, named as the original, for the person to delete.
    }
  }
  const sheetIds = (read.sheets ?? []).map((sheet) => sheet.id)
  if (sheets)
    try {
      await readEverySheet(sheets, sourceId, sheetIds)
    } catch (error) {
      await discard()
      throw error
    }
  const homes = read.members.filter(isHome)
  const ids = new Map<string, string>()
  const failed: { documentId: string; name: string; reason: string }[] = []
  const files = sheets ? registerAssetIds(read.sheets).length : 0
  const total = homes.length + (sheets ? sheetIds.length : 0) + files
  let done = 0
  const step = () => options.onProgress?.(++done, total)
  options.onProgress?.(0, total)
  for (const member of homes) {
    try {
      const documentId = cloud.status(member.documentId)?.documentId ?? member.documentId
      const copied = await cloud.makeLocalCopy(orgId, documentId)
      ids.set(member.documentId, copied.id)
    } catch (error) {
      failed.push({ documentId: member.documentId, name: member.fileName, reason: reasonOf(error) })
    }
    step()
  }
  const kept = new Set(failed.map((failure) => failure.documentId))
  const next = reviseProjectDocument(read, (draft) => {
    draft.name = localCopyName(read.name)
    const members = remapIds(draft.members, ids)
    for (const [index, member] of members.entries()) {
      const original = draft.members[index]!
      if (ids.has(original.documentId)) {
        // The copy has no file next to a project file (desktop): no relative path.
        delete member.relativePath
      } else if (kept.has(original.documentId) && member.role === undefined) {
        // Not copied: still at home in the cloud project, read here as a reference.
        member.role = 'reference'
      }
    }
    const record = draft as unknown as Record<string, unknown>
    for (const key of Object.keys(record))
      if (!OWN_KEYS.has(key)) record[key] = remapIds(record[key], ids)
    draft.members = members
  })
  let sheetsCopied = { sheets: 0, filesLeftOut: [] as string[] }
  try {
    if (sheets) sheetsCopied = await copySheets(sheets, sourceId, read.documentId, read, ids, step)
    const saved = await library.saveProject(next, read.revisionId)
    return {
      projectId: saved.documentId,
      name: saved.name,
      copied: ids.size,
      failed,
      ...sheetsCopied,
    }
  } catch (error) {
    await discard()
    throw error
  }
}
