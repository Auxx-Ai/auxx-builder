/**
 * The working copies of the desktop app (desktop app plan, D5, "Working copy"; D9): the library
 * the renderer autosaves to, kept in `userData/working/`:
 *
 * - `index.json`: the library index the renderer writes (`DesktopWorkingIndex`: the collection
 *   without the designs' documents, and per document its kind, name, revision and Trash state);
 * - `<document id>/design.json`: a design's document as the library stores it;
 * - `<document id>/design.changes.jsonl`: the design's change journal (`design-journal.ts`): the
 *   saves since `design.json` was last written, one line each. It is replayed onto `design.json`
 *   and compacted into it (`design.json` written atomically, then the journal emptied) at start,
 *   when it passes `journalLimit`, when the window that wrote it closes (`compact`), and after a
 *   whole write of the design (which empties it);
 * - `<document id>/project.json`: a project's document as the library stores it (out of the index
 *   since `PS-0b`; an index written before keeps projects inline, and the renderer moves them out
 *   on its first start, `working-copy-storage.ts`);
 * - `<document id>/pdf-body.json`: a PDF document's stored body record (the PDF body store's);
 * - `<document id>/file.json`: the file (`.auxx` or `.pdf`) the document is written to (`DesktopFileLink`):
 *   its path, the stamp it had when last written or read, the revision it holds (D9) and when.
 *
 * Asset files (underlay images, source PDFs) stay in the renderer's asset store (IndexedDB, also
 * under `userData`), shared by every document and keyed by content. Every write is atomic; a
 * journal line is appended and flushed (`fsync`) before its write answers.
 * Main never interprets a document apart from replaying a journal onto it (`applyChanges`, the
 * renderer's own `applyDesignRecordChanges`); otherwise only the index's `documents` table.
 */
import { mkdir, open, readdir, readFile, rm, truncate } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type {
  DesktopFileLink,
  DesktopWorkingCopies,
  DesktopWorkingIndex,
} from '../../src/platform/desktop/bridge-types.ts'
import { fileStamp, writeFileAtomic } from './atomic-write.ts'
import {
  type ApplyDesignChanges,
  journalLine,
  readJournal,
  replayJournal,
} from './design-journal.ts'

const INDEX = 'index.json'
const DESIGN = 'design.json'
const JOURNAL = 'design.changes.jsonl'
/** The journal size past which it is compacted into `design.json` (PRS8). */
export const JOURNAL_LIMIT = 16 * 1024 * 1024
const PROJECT = 'project.json'
const PDF_BODY = 'pdf-body.json'
const LINK = 'file.json'

/** Document ids are generated ids; anything that could leave the folder is refused. */
const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,128}$/
export function assertDocumentId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !DOCUMENT_ID.test(id))
    throw new Error(`Not a document id: ${String(id)}`)
}

/**
 * The key of a PDF body record: a document's id, or the id with a side record of it (the edit
 * history's `history` and `history:<n>`, `history:agent`; `src/persistence/pdf-body-store.ts`). A
 * side record is a file beside the body.
 */
const PDF_SIDE = /^history(?::(\d{1,9}|agent))?$/
const PDF_SIDE_FILE = /^pdf-history(?:-(\d{1,9}|agent))?\.json$/
function pdfRecordFile(key: string): { id: string; file: string } {
  const at = key.indexOf('\0')
  if (at < 0) return { id: key, file: PDF_BODY }
  const side = PDF_SIDE.exec(key.slice(at + 1))
  if (!side) throw new Error('Not a PDF body record.')
  return {
    id: key.slice(0, at),
    file: side[1] ? `pdf-history-${side[1]}.json` : 'pdf-history.json',
  }
}

const readText = (path: string): Promise<string | null> =>
  readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
const readBytes = (path: string): Promise<Uint8Array | null> =>
  readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })

export interface WorkingCopyStoreOptions {
  /**
   * Applies a journal entry to a design (`applyDesignRecordChanges`). Without it no journal is
   * kept: every append answers false (the renderer writes the design whole).
   */
  applyChanges?: ApplyDesignChanges
  /** Bytes past which a design's journal is compacted (`JOURNAL_LIMIT`). */
  journalLimit?: number
  /** How a file is written whole (`writeFileAtomic`; tests make it fail). */
  writeAtomic?: (path: string, bytes: Uint8Array) => Promise<void>
}

/** The `documents` table of a stored index, or an empty one when it cannot be read. */
export function indexDocuments(json: string | null): DesktopWorkingIndex['documents'] {
  if (!json) return {}
  try {
    const value = JSON.parse(json) as Partial<DesktopWorkingIndex>
    return value && typeof value.documents === 'object' && value.documents !== null
      ? value.documents
      : {}
  } catch {
    return {}
  }
}

const isLink = (value: unknown): value is Omit<DesktopFileLink, 'kind'> & { kind?: unknown } =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as DesktopFileLink).path === 'string' &&
  ((value as DesktopFileLink).fileRevisionId === null ||
    typeof (value as DesktopFileLink).fileRevisionId === 'string')

/**
 * A stored link as the app reads it now: a link saved before the file kind came in takes it from
 * its path's extension (`.pdf` a PDF, else an `.auxx`); null when the value is no link.
 */
export function normalizeLink(value: unknown): DesktopFileLink | null {
  if (!isLink(value)) return null
  const kind =
    value.kind === 'pdf' || value.kind === 'auxx'
      ? value.kind
      : extname(value.path).toLowerCase() === '.pdf'
        ? 'pdf'
        : 'auxx'
  return { ...value, kind }
}

export class WorkingCopyStore {
  /** Writes run one after another, in the order the renderer sent them. */
  private queue: Promise<unknown> = Promise.resolve()
  readonly root: string
  private readonly applyChanges: ApplyDesignChanges | null
  private readonly journalLimit: number
  private readonly writeAtomic: (path: string, bytes: Uint8Array) => Promise<void>
  /** Each design journal's intact length, once known in this run. */
  private readonly journalBytes = new Map<string, number>()
  /** The revision each design's last appended entry made (unknown after a whole write). */
  private readonly heads = new Map<string, string>()
  constructor(root: string, options: WorkingCopyStoreOptions = {}) {
    this.root = root
    this.applyChanges = options.applyChanges ?? null
    this.journalLimit = options.journalLimit ?? JOURNAL_LIMIT
    this.writeAtomic = options.writeAtomic ?? writeFileAtomic
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => {})
    return next
  }
  private folder(id: string): string {
    assertDocumentId(id)
    return join(this.root, id)
  }
  private async write(path: string, text: string): Promise<void> {
    await mkdir(join(path, '..'), { recursive: true })
    await this.writeAtomic(path, new TextEncoder().encode(text))
  }

  /**
   * The index and every design's and project's document, for the renderer's library at start.
   * Each design's journal is compacted first (or, when that fails, replayed in memory and kept).
   */
  load(): Promise<DesktopWorkingCopies> {
    return this.serial(async () => {
      const index = await readText(join(this.root, INDEX))
      const designs: Record<string, string> = {}
      for (const [id, entry] of Object.entries(indexDocuments(index))) {
        const file = entry.kind === 'design' ? DESIGN : entry.kind === 'project' ? PROJECT : null
        if (!file || !DOCUMENT_ID.test(id)) continue
        const json =
          file === DESIGN
            ? await this.compactNow(id).catch(() => this.replayed(id))
            : await readText(join(this.root, id, file))
        if (json !== null) designs[id] = json
      }
      return { index, designs }
    })
  }

  // ── The design journal (PRS8) ─────────────────────────────────────────────────────────────

  /** `design.json` with its journal replayed (nothing written); null when there is none. */
  private async replayed(id: string): Promise<string | null> {
    const folder = this.folder(id)
    const design = await readText(join(folder, DESIGN))
    if (design === null || !this.applyChanges) return design
    const bytes = await readBytes(join(folder, JOURNAL))
    if (!bytes?.length) return design
    try {
      return replayJournal(design, readJournal(bytes).entries, this.applyChanges)?.json ?? design
    } catch {
      return design
    }
  }

  /**
   * Compacts design `id`'s journal: `design.json` replaced atomically by the replayed design, then
   * the journal removed. A crash in between leaves a journal whose entries no longer apply
   * (`replayJournal`). Returns the design's JSON; rejects (the journal kept) when it fails.
   */
  private async compactNow(id: string): Promise<string | null> {
    const folder = this.folder(id)
    const journal = join(folder, JOURNAL)
    const bytes = await readBytes(journal)
    const design = await readText(join(folder, DESIGN))
    if (bytes?.length && design !== null) {
      if (!this.applyChanges) throw new Error('A design journal cannot be replayed here.')
      const replay = replayJournal(design, readJournal(bytes).entries, this.applyChanges)
      if (replay) {
        await this.write(join(folder, DESIGN), replay.json)
        await rm(journal, { force: true })
        this.journalBytes.set(id, 0)
        return replay.json
      }
    }
    // Nothing to apply (empty, stale or torn throughout, or no design to apply it to).
    if (bytes) await rm(journal, { force: true })
    this.journalBytes.set(id, 0)
    return design
  }

  /** Compacts design `id`'s journal (closing the design); false when it failed (journal kept). */
  compact(id: string): Promise<boolean> {
    return this.serial(() =>
      this.compactNow(id).then(
        () => true,
        () => false,
      ),
    )
  }

  /**
   * Appends one save of design `id` (`json`, its `DesignRecordChanges`, from revision `base` to
   * `revision`) to its journal, flushed to disk. False when the save must be written whole
   * instead: no journal is kept here, the design has no `design.json`, the entry does not follow
   * the last one appended, or the journal is at its limit and cannot be compacted.
   */
  appendChanges(id: string, base: string, revision: string, json: string): Promise<boolean> {
    return this.serial(async () => {
      const folder = this.folder(id)
      if (!this.applyChanges || !(await fileStamp(join(folder, DESIGN)))) return false
      const head = this.heads.get(id)
      if (head !== undefined && head !== base) return false
      const journal = join(folder, JOURNAL)
      let size = this.journalBytes.get(id)
      if (size === undefined) {
        // First append of this run: a torn tail left by a crash is cut off first.
        const bytes = await readBytes(journal)
        size = bytes ? readJournal(bytes).validBytes : 0
        if (bytes && size < bytes.length) await truncate(journal, size)
      }
      if (size >= this.journalLimit) {
        const compacted = await this.compactNow(id).then(
          () => true,
          () => false,
        )
        if (!compacted) return false
        size = 0
      }
      const line = journalLine({ base, revision, json })
      const handle = await open(journal, 'a')
      try {
        await handle.write(line)
        await handle.sync()
      } catch (error) {
        await handle.close().catch(() => {})
        // Never leave half a line before the next one.
        await truncate(journal, size).catch(() => {})
        this.journalBytes.delete(id)
        throw error
      }
      await handle.close()
      this.journalBytes.set(id, size + line.byteLength)
      this.heads.set(id, revision)
      if (size + line.byteLength >= this.journalLimit) await this.compactNow(id).catch(() => {})
      return true
    })
  }

  /** Design `id`'s document as stored now: `design.json` with its journal replayed. */
  readDesign(id: string): Promise<string | null> {
    return this.serial(() => this.replayed(id))
  }
  /** The stored index's `documents` table. */
  async documents(): Promise<DesktopWorkingIndex['documents']> {
    return indexDocuments(await this.serial(() => readText(join(this.root, INDEX))))
  }

  writeIndex(json: string): Promise<void> {
    return this.serial(() => this.write(join(this.root, INDEX), json))
  }
  /** Writes a design whole; its journal goes after (its entries no longer apply to it). */
  writeDesign(id: string, json: string): Promise<void> {
    return this.serial(async () => {
      const folder = this.folder(id)
      await this.write(join(folder, DESIGN), json)
      this.heads.delete(id)
      await rm(join(folder, JOURNAL), { force: true })
      this.journalBytes.set(id, 0)
    })
  }
  writeProject(id: string, json: string): Promise<void> {
    return this.serial(() => this.write(join(this.folder(id), PROJECT), json))
  }
  /** `key`: a document's id, or a side record of it (`pdfRecordFile`). */
  readPdfBody(key: string): Promise<string | null> {
    return this.serial(() => {
      const { id, file } = pdfRecordFile(key)
      return readText(join(this.folder(id), file))
    })
  }
  writePdfBody(key: string, json: string): Promise<void> {
    return this.serial(() => {
      const { id, file } = pdfRecordFile(key)
      return this.write(join(this.folder(id), file), json)
    })
  }
  /** Removes one side record, or with a document's id its whole working copy. */
  removePdfBody(key: string): Promise<void> {
    const { id, file } = pdfRecordFile(key)
    if (file === PDF_BODY) return this.remove(id, 'all')
    return this.serial(() => rm(join(this.folder(id), file), { force: true }))
  }
  /** The keys of the stored PDF bodies and their side records. */
  pdfBodyIds(): Promise<string[]> {
    return this.serial(async () => {
      const ids: string[] = []
      for (const id of await this.folderIds())
        for (const name of await readdir(join(this.root, id)).catch(() => [])) {
          const side = PDF_SIDE_FILE.exec(name)
          if (name === PDF_BODY) ids.push(id)
          else if (side) ids.push(`${id}\0history${side[1] ? `:${side[1]}` : ''}`)
        }
      return ids
    })
  }
  /** Removes a document's working copy (a design deleted from the library, a PDF body deleted). */
  remove(id: string, part: 'design' | 'pdf-body' | 'all' = 'all'): Promise<void> {
    return this.serial(async () => {
      const folder = this.folder(id)
      if (part !== 'pdf-body') {
        this.heads.delete(id)
        this.journalBytes.delete(id)
      }
      if (part === 'all') await rm(folder, { recursive: true, force: true })
      else if (part === 'design') {
        await rm(join(folder, DESIGN), { force: true })
        await rm(join(folder, JOURNAL), { force: true })
      } else await rm(join(folder, PDF_BODY), { force: true })
    })
  }

  readLink(id: string): Promise<DesktopFileLink | null> {
    return this.serial(async () => {
      const json = await readText(join(this.folder(id), LINK))
      if (!json) return null
      try {
        return normalizeLink(JSON.parse(json))
      } catch {
        return null
      }
    })
  }
  writeLink(id: string, link: DesktopFileLink): Promise<void> {
    return this.serial(() => this.write(join(this.folder(id), LINK), JSON.stringify(link)))
  }
  /** Every document's file link, by document id. */
  async links(): Promise<Record<string, DesktopFileLink>> {
    const links: Record<string, DesktopFileLink> = {}
    for (const id of await this.serial(() => this.folderIds())) {
      const link = await this.readLink(id)
      if (link) links[id] = link
    }
    return links
  }

  private async folderIds(): Promise<string[]> {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => [])
    return entries
      .filter((entry) => entry.isDirectory() && DOCUMENT_ID.test(entry.name))
      .map((entry) => entry.name)
  }
}
