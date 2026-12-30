/**
 * The desktop library's storage (desktop app plan, D5, "Working copy"): the library collection,
 * held in memory as a value and mirrored to the working copies in the app's data folder
 * (`userData/working/`, written by the main process). The repositories read and write it through
 * `library()`, a `LibraryStorage` (asynchronous since `DT-1`, which keeps this storage as the
 * desktop library) that works with the collection object: a write never turns the whole collection
 * into JSON. Every write sends the index and the designs and projects whose revision changed since
 * the last write, in order; nothing else is sent. Autosave reaches the working copy within about
 * the same 500 ms as in the browser, with no browser storage limit. (`setItem` and `getItem` of
 * `STORAGE_KEY` take and give the collection as JSON, for tests and the rescue download.)
 *
 * On disk the index (`DesktopWorkingIndex`) is the collection with each design's and project's
 * `document` replaced by null, plus a small table per document; each design's and project's
 * document is its own file (`<id>/design.json`, `<id>/project.json`). `joinWorkingCopies` puts
 * them back together when the app starts.
 *
 * The design journal (PRS8): a design saved over the document this storage last sent of it (`base`:
 * the committed, frozen document, or the opened copy the editor adopted, `adoptOpened`, PRS4) is
 * sent as one journal entry, `designRecordChanges(base, next)` as JSON, which main appends to
 * `<id>/design.changes.jsonl` with its revision, length and hash, flushed, and compacts into
 * `design.json` (at start, past a size limit, when the window that wrote it closes:
 * `desktop/main/working-copies.ts`). So the renderer serializes only the records that changed. A
 * design is written whole, as before, when there is no such base (the first save after a start,
 * a design another window wrote, a document that is not frozen), when the changes are many
 * (`designRecordChanges` is null), when main does not hold the base revision (a write of it failed
 * or is not answered yet), or when main answers that it cannot append (its journal at the limit
 * and compaction failing). Each entry names the revision it follows; replay skips one that does
 * not follow, so an entry is never applied twice or onto another revision.
 *
 * Projects out of the index (project sheets): a project register can reach megabytes, and the index
 * is rewritten on every library write. An index written before keeps its projects inline;
 * `openWorkingCopies` reads them from there and the storage moves them out at once, files first and
 * the index after. A document's entry keeps its document in the index until its own file has been
 * written (`onDisk`), so an interrupted or failed move only runs again at the next write or start;
 * a project is never named by the index without its body somewhere.
 *
 * Several windows: each window's renderer holds the library in memory, so the main process forwards
 * one window's working-copy writes to the others (`follow`), which take them as their stored value
 * (built when next read, `applyChange`): a whole document as it is, a journal entry applied with
 * `applyDesignRecordChanges` to the document it follows. A design whose document there is not at
 * the revision the index names (an entry missed or not applicable) is read again from main, journal
 * replayed (`readWorkingDesign`). The repositories read and write through `library()`: a read first
 * waits for the changes main sent before it (`workingGeneration`), a write until it reached main
 * (`settled`), both under the library's writer lock (`navigator.locks`, shared by the windows of
 * the `app://` origin), so one window's write is never made over a collection older than another's.
 */
import {
  applyDesignRecordChanges,
  designRecordChanges,
} from '../../persistence/design-rows/record-changes'
import type { DesignRecordChanges } from '../../persistence/design-rows/types'
import {
  isMovedLibraryMarker,
  type LibraryStorage,
  PersistenceError,
  STORAGE_KEY,
  type StorageLike,
} from '../../persistence/library-store'
import type {
  AuxxDesktopDocuments,
  DesktopDocumentKind,
  DesktopWorkingChange,
  DesktopWorkingCopies,
  DesktopWorkingFileKind,
  DesktopWorkingIndex,
} from './bridge-types'

/** What the storage sends to the main process; the bridge's working-copy methods. */
export interface WorkingCopyWriter {
  writeWorkingIndex(json: string): Promise<void>
  writeWorkingDesign(documentId: string, json: string, kind?: DesktopWorkingFileKind): Promise<void>
  removeWorkingCopy(documentId: string): Promise<void>
  /** PRS8: a design's journal entry; absent, every save is whole. */
  appendWorkingChanges?: AuxxDesktopDocuments['appendWorkingChanges']
  /** PRS8: a design as main holds it, journal replayed (another window's design, re-read). */
  readWorkingDesign?: AuxxDesktopDocuments['readWorkingDesign']
}

/** One document of the collection as the index lists it, whatever the collection's shape. */
interface CollectionLike {
  documents?: Record<string, { kind?: unknown; document?: unknown; trashed?: unknown }>
}

/**
 * The kinds whose entries stay in the index: a PDF document's, a cost book's and an estimate's
 * header (the body is in the body store), a template, a guide, a board and the Company directory
 * (small, whole). A design's and a project's document are files of their own.
 */
const INLINE_KINDS: ReadonlySet<DesktopDocumentKind> = new Set([
  'pdf',
  'template',
  'cost-book',
  'estimate',
  'guide',
  'board',
  'directory',
])

/** The kind of a stored entry as the index lists it: anything not inline or a project is a design. */
const kindOf = (kind: unknown): DesktopDocumentKind =>
  kind === 'project' || INLINE_KINDS.has(kind as DesktopDocumentKind)
    ? (kind as DesktopDocumentKind)
    : 'design'

/** The revision `sent` holds for a file whose write failed: never a document's. */
const UNWRITTEN = '\u0000unwritten'

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const revisionOf = (document: unknown): string | undefined => {
  const revisionId = objectOf(document)?.revisionId
  return typeof revisionId === 'string' ? revisionId : undefined
}

/** The same design at the same schema and revision (equal in value, as stored ones are). */
const sameRevision = (a: unknown, b: unknown): boolean => {
  const first = objectOf(a)
  const second = objectOf(b)
  return (
    !!first &&
    !!second &&
    first.designId === second.designId &&
    first.schemaVersion === second.schemaVersion &&
    typeof first.revisionId === 'string' &&
    first.revisionId === second.revisionId
  )
}

/** The stored collection: its value, or the text of one that does not parse; null when none. */
type Stored = { value: unknown } | { broken: string } | null

const storedOf = (json: string): Stored => {
  try {
    return { value: JSON.parse(json) as unknown }
  } catch {
    return { broken: json }
  }
}

const parsedOr = (json: string | undefined): unknown => {
  if (json === undefined) return undefined
  try {
    return JSON.parse(json) as unknown
  } catch {
    return undefined
  }
}

/** A design's or project's document, kept in its own working file. */
export interface WorkingFile {
  kind: DesktopWorkingFileKind
  revisionId: string
  json: string
  /** The collection's entry as it was, document included (kept inline until the file is written). */
  entry: unknown
}

/** A design's or project's document in the collection value, written to its own file. */
interface DocumentFile {
  kind: DesktopWorkingFileKind
  revisionId: string
  document: unknown
  entry: unknown
}

interface Split {
  index: DesktopWorkingIndex
  files: Map<string, DocumentFile>
}

/**
 * The index and the design and project documents of a stored collection. A collection that does
 * not parse is kept whole in the index (the library reports it as it would in the browser).
 */
function splitStored(stored: Stored): Split {
  const files = new Map<string, DocumentFile>()
  const documents: DesktopWorkingIndex['documents'] = {}
  if (stored !== null && 'broken' in stored)
    return {
      index: { format: 1, collection: stored.broken, documents },
      files,
    }
  const collection = stored?.value ?? null
  const entries = objectOf((collection as CollectionLike | null)?.documents)
  if (!entries) return { index: { format: 1, collection, documents }, files }
  const stripped: Record<string, unknown> = {}
  for (const [id, value] of Object.entries(entries)) {
    const entry = objectOf(value)
    const document = objectOf(entry?.document)
    const kind = kindOf(entry?.kind)
    const revisionId = revisionOf(document) ?? ''
    documents[id] = {
      kind,
      name: typeof document?.name === 'string' ? document.name : id,
      revisionId,
      trashed: entry?.trashed === true,
      ...(objectOf(entry?.cloud) ? { cloud: true as const } : {}),
    }
    if ((kind === 'design' || kind === 'project') && entry && document) {
      files.set(id, { kind, revisionId, document, entry: value })
      stripped[id] = { ...entry, document: null }
    } else stripped[id] = value
  }
  return {
    index: {
      format: 1,
      collection: { ...(collection as object), documents: stripped },
      documents,
    },
    files,
  }
}

/**
 * The index and the design and project documents of a stored collection's JSON. A collection that
 * does not parse is kept whole in the index (the library reports it as it would in the browser).
 */
export function splitCollection(json: string): {
  index: DesktopWorkingIndex
  files: Map<string, WorkingFile>
} {
  const { index, files } = splitStored(storedOf(json))
  return {
    index,
    files: new Map(
      [...files].map(([id, { document, ...file }]) => [
        id,
        { ...file, json: JSON.stringify(document) },
      ]),
    ),
  }
}

/**
 * The stored collection from an index and a source of the design and project documents (each
 * document's value, undefined when it has none), and the ids whose document came from that source
 * (their own file): see `joinWorkingCopies`.
 */
function joinIndex(
  indexJson: string | null,
  documentOf: (id: string) => unknown,
  parsed?: unknown,
): { stored: Stored; onDisk: Set<string> } {
  const onDisk = new Set<string>()
  if (indexJson === null) return { stored: null, onDisk }
  let index: Partial<DesktopWorkingIndex>
  try {
    index = (parsed ?? JSON.parse(indexJson)) as Partial<DesktopWorkingIndex>
  } catch {
    return { stored: { broken: indexJson }, onDisk }
  }
  if (typeof index?.collection === 'string') return { stored: storedOf(index.collection), onDisk }
  const collection = objectOf(index?.collection)
  const entries = objectOf((collection as CollectionLike | null)?.documents)
  if (!collection || !entries) return { stored: { value: index?.collection ?? null }, onDisk }
  const documents: Record<string, unknown> = {}
  for (const [id, value] of Object.entries(entries)) {
    const entry = objectOf(value)
    // A PDF's, cost book's or estimate's entry (its header), a template (small, whole), and a
    // design or project still inline stay in the index.
    if (!entry || INLINE_KINDS.has(entry.kind as DesktopDocumentKind) || objectOf(entry.document)) {
      documents[id] = value
      continue
    }
    // A design or project whose file is missing or unreadable is left out (it cannot be read).
    const document = documentOf(id)
    if (document === undefined) continue
    documents[id] = { ...entry, document }
    onDisk.add(id)
  }
  return { stored: { value: { ...collection, documents } }, onDisk }
}

/**
 * The collection JSON from a stored index and the design and project documents. An entry the
 * index keeps whole (an inline kind, or a design or project whose own file was not written yet,
 * such as a project in an index from before `PS-0b`) is taken as it is; a design or project whose
 * document file is missing is left out (its entry cannot be read). Null when nothing is stored.
 */
export function joinWorkingCopies(
  indexJson: string | null,
  files: Readonly<Record<string, string>>,
): string | null {
  const { stored } = joinIndex(indexJson, (id) => parsedOr(files[id]))
  if (stored === null) return null
  return 'broken' in stored ? stored.broken : JSON.stringify(stored.value)
}

/**
 * The storage over the working copies loaded at start: the joined collection, with the designs
 * and projects still inline in the index (an index from before `PS-0b`) moved to their own files
 * at once.
 */
export function openWorkingCopies(
  writer: WorkingCopyWriter,
  working: DesktopWorkingCopies,
): WorkingCopyStorage {
  const { stored, onDisk } = joinIndex(working.index, (id) => parsedOr(working.designs[id]))
  return new WorkingCopyStorage(writer, stored, onDisk)
}

/** Other windows' working-copy writes, from the bridge. */
export interface WorkingCopyFeed {
  onWorkingCopiesChanged(listener: (change: DesktopWorkingChange) => void): () => void
  workingGeneration(): Promise<number>
}

/** The index's `documents` table; empty when it is not one. */
function indexTable(index: unknown): DesktopWorkingIndex['documents'] {
  const documents = objectOf(index)?.documents
  return objectOf(documents) ? (documents as DesktopWorkingIndex['documents']) : {}
}

/**
 * A collection value with its own envelope, entries and folders around the same documents (as
 * `localLibraryStorage` reads): the repository changes its entries, never the documents.
 */
function withOwnEntries(value: unknown): unknown {
  const collection = objectOf(value)
  if (!collection) return value
  const own: Record<string, unknown> = { ...collection }
  for (const key of ['documents', 'designs'] as const) {
    const entries = objectOf(collection[key])
    if (entries)
      own[key] = Object.fromEntries(
        Object.entries(entries).map(([id, entry]) => {
          const each = objectOf(entry)
          return [id, each ? { ...each } : entry]
        }),
      )
  }
  if (Array.isArray(collection.folders))
    own.folders = collection.folders.map((folder: unknown) => {
      const each = objectOf(folder)
      return each ? { ...each } : folder
    })
  return own
}

/** A save of a design as a journal entry: the revision it follows and its changes' JSON. */
interface JournalWrite {
  base: string
  json: string
}

/**
 * The library storage over the working copies: reads from memory, writes to memory and then to
 * the main process (`library()`; and `StorageLike` for the collection as JSON). `STORAGE_KEY` is
 * the only key the library uses; other keys stay in memory.
 */
export class WorkingCopyStorage implements StorageLike {
  private stored: Stored
  /** `stored` as JSON, when known (given to `setItem`, or built by `getItem`). */
  private text: string | null = null
  /** Another window's index (and its value), not yet joined into `stored` (`materialize`). */
  private pendingIndex: { json: string; index: unknown } | null = null
  /**
   * Documents another window wrote since `stored`: a whole document's JSON, or a value with that
   * window's journal entries applied. Joined with `pendingIndex`.
   */
  private readonly pendingDocuments = new Map<string, unknown>()
  private readonly externalListeners = new Set<() => void>()
  private sync: (() => Promise<unknown>) | null = null
  private libraryStorage: LibraryStorage | null = null
  private readonly other = new Map<string, string>()
  /** The revision of each design and project last sent; one not here was never sent. */
  private readonly sent = new Map<string, string>()
  /**
   * The designs and projects whose own file holds their latest sent revision; the index keeps
   * the others' documents inline.
   */
  private readonly onDisk = new Set<string>()
  /** The revision main holds of each design and project, as its writes answered. */
  private readonly confirmed = new Map<string, string>()
  /**
   * Each design's and project's document as last sent or read (or the opened copy adopted in its
   * place, `adoptOpened`): what the next journal entry is computed from (PRS8).
   */
  private readonly base = new Map<string, unknown>()
  private queue: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private failure: ((error: unknown) => void) | null = null
  /** The index's table of the current value. */
  private table: DesktopWorkingIndex['documents'] = {}

  /**
   * `initial`: the collection as JSON, or as a value (`openWorkingCopies`). `onDisk`: the designs
   * and projects of `initial` that were read from their own files; the others are written to
   * their files at once, then the index. Without it every one is taken as on disk (nothing is
   * written until the next write).
   */
  constructor(
    private readonly writer: WorkingCopyWriter,
    initial: string | Stored,
    onDisk?: ReadonlySet<string>,
  ) {
    if (typeof initial === 'string') {
      this.stored = storedOf(initial)
      this.text = initial
    } else this.stored = initial
    if (this.stored === null) return
    const split = splitStored(this.stored)
    this.table = split.index.documents
    let moves = false
    for (const [id, file] of split.files) {
      this.base.set(id, file.document)
      if (!onDisk || onDisk.has(id)) {
        this.sent.set(id, file.revisionId)
        this.onDisk.add(id)
        this.confirmed.set(id, file.revisionId)
      } else moves = true
    }
    if (moves) this.send(split)
  }

  /** Every document's kind, name, revision and Trash state, as stored now. */
  documents(): DesktopWorkingIndex['documents'] {
    return this.table
  }

  getItem(key: string): string | null {
    if (key !== STORAGE_KEY) return this.other.get(key) ?? null
    this.materialize()
    if (this.stored === null) return null
    if ('broken' in this.stored) return this.stored.broken
    this.text ??= JSON.stringify(this.stored.value)
    return this.text
  }

  setItem(key: string, value: string): void {
    if (key !== STORAGE_KEY) {
      this.other.set(key, value)
      return
    }
    this.store(storedOf(value), value)
  }

  /** Takes `stored` as the collection and sends what changed (see the file's comment). */
  private store(stored: Stored, text: string | null): void {
    this.pendingIndex = null
    this.pendingDocuments.clear()
    this.stored = stored
    this.text = text
    const split = splitStored(stored)
    this.table = split.index.documents
    this.send(split)
    for (const listener of this.listeners) listener()
  }

  /** Queues the changed files, the removals and then the index of `split`. */
  private send(split: Split): void {
    const { index, files } = split
    const writes: (() => Promise<void>)[] = []
    for (const [id, file] of files) {
      const previous = this.base.get(id)
      if (this.sent.get(id) === file.revisionId) {
        // The same revision: a base already kept (an adopted copy, frozen) stays.
        if (!sameRevision(previous, file.document)) this.base.set(id, file.document)
        continue
      }
      const journal =
        file.kind === 'design' ? this.journalOf(previous, file, this.sent.get(id)) : null
      this.sent.set(id, file.revisionId)
      this.base.set(id, file.document)
      writes.push(() => this.writeFile(id, file, journal))
    }
    for (const id of [...this.sent.keys()])
      if (!files.has(id)) {
        this.sent.delete(id)
        this.onDisk.delete(id)
        this.confirmed.delete(id)
        this.base.delete(id)
        // A design or project deleted from the library (a PDF's folder goes with its body).
        if (!index.documents[id]) writes.push(() => this.writer.removeWorkingCopy(id))
      }
    // Documents first, then the index that names them (built once they are written).
    writes.push(() => this.writer.writeWorkingIndex(this.indexJson(split)))
    this.queue = this.queue.then(async () => {
      for (const write of writes) await write().catch((error) => this.failure?.(error))
    })
  }

  /**
   * The journal entry of a design's save over `previous` (its document as sent, at revision
   * `sentRevision`), or null when it goes whole (see the file's comment).
   */
  private journalOf(
    previous: unknown,
    file: DocumentFile,
    sentRevision: string | undefined,
  ): JournalWrite | null {
    if (!this.writer.appendWorkingChanges || sentRevision === undefined) return null
    if (sentRevision === UNWRITTEN || revisionOf(previous) !== sentRevision) return null
    let changes: DesignRecordChanges | null
    try {
      changes = designRecordChanges(previous as never, file.document as never)
    } catch {
      return null
    }
    return changes ? { base: sentRevision, json: JSON.stringify(changes) } : null
  }

  private async writeFile(
    id: string,
    file: DocumentFile,
    journal: JournalWrite | null,
  ): Promise<void> {
    try {
      // An entry only follows the revision main holds (an earlier write may have failed).
      const appended =
        journal !== null &&
        this.onDisk.has(id) &&
        this.confirmed.get(id) === journal.base &&
        (await this.writer.appendWorkingChanges?.(
          id,
          journal.base,
          file.revisionId,
          journal.json,
        )) === true
      if (!appended)
        await this.writer.writeWorkingDesign(id, JSON.stringify(file.document), file.kind)
      this.onDisk.add(id)
      this.confirmed.set(id, file.revisionId)
    } catch (error) {
      // Kept inline in the index, and sent again (whole) with the next write.
      this.onDisk.delete(id)
      this.confirmed.delete(id)
      // (Still listed as sent, so a delete from the library removes its folder.)
      if (this.sent.get(id) === file.revisionId) this.sent.set(id, UNWRITTEN)
      throw error
    }
  }

  /** The index JSON, with the document of each design or project not on disk kept inline. */
  private indexJson({ index, files }: Split): string {
    const inline = [...files].filter(([id]) => !this.onDisk.has(id))
    if (!inline.length) return JSON.stringify(index)
    const collection = index.collection as {
      documents: Record<string, unknown>
    }
    const documents = { ...collection.documents }
    for (const [id, file] of inline) documents[id] = file.entry
    return JSON.stringify({
      ...index,
      collection: { ...collection, documents },
    })
  }

  /**
   * Design `id` was opened as `document` (a copy equal in value to the stored one, which the
   * editor's history adopts and freezes, PRS4): the base of its next journal entry, when it is the
   * same design at the same schema and revision as the one sent.
   */
  adoptOpened(id: string, document: unknown): void {
    const previous = this.base.get(id)
    if (sameRevision(previous, document) && this.sent.get(id) === revisionOf(document))
      this.base.set(id, document)
  }

  /** Resolves when everything set so far has reached the main process. */
  settled(): Promise<void> {
    return this.queue
  }
  /** Called after each write of the library. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  /** Where a failed working-copy write is reported. */
  onFailure(report: (error: unknown) => void): void {
    this.failure = report
  }

  // ── Other windows ─────────────────────────────────────────────────────────────────

  /**
   * Follows another window's working-copy writes from `feed`; `library()`'s reads wait for them.
   * Returns the stop.
   */
  follow(feed: WorkingCopyFeed): () => void {
    this.sync = () => feed.workingGeneration()
    const stop = feed.onWorkingCopiesChanged((change) => this.applyChange(change))
    return () => {
      stop()
      this.sync = null
    }
  }

  /**
   * Another window's write: a document's JSON, or a journal entry applied to the document it
   * follows, is kept for the index that follows, which becomes the stored value (joined when next
   * read). What that window wrote is on disk: nothing of it is sent again from here.
   * `subscribeExternal` and `subscribe` listeners are told.
   */
  applyChange(change: DesktopWorkingChange): void {
    if (change.type === 'design') {
      this.pendingDocuments.set(change.documentId, change.json)
      return
    }
    if (change.type === 'changes') {
      // An entry that does not follow the document here is left out: the index then names a
      // revision this window does not hold, and the design is read again (`catchUp`).
      const document = objectOf(this.latestDocument(change.documentId))
      if (document && revisionOf(document) === change.baseRevisionId)
        try {
          this.pendingDocuments.set(
            change.documentId,
            applyDesignRecordChanges(document, JSON.parse(change.json) as DesignRecordChanges),
          )
        } catch {
          /* read again, as above */
        }
      return
    }
    let index: unknown
    try {
      index = JSON.parse(change.json)
    } catch {
      index = undefined
    }
    this.pendingIndex = { json: change.json, index }
    this.table = indexTable(index)
    for (const listener of [...this.externalListeners]) listener()
    for (const listener of this.listeners) listener()
  }

  /** Called after another window changed the library (the repositories' `LibraryChanges`). */
  subscribeExternal(listener: () => void): () => void {
    this.externalListeners.add(listener)
    return () => this.externalListeners.delete(listener)
  }

  /**
   * The library storage the repositories use: reads wait for the other windows' changes sent
   * before them, writes until they reached the main process (see the file's comment).
   */
  library(): LibraryStorage {
    if (this.libraryStorage) return this.libraryStorage
    const storage: LibraryStorage = {
      ready: Promise.resolve(),
      available: true,
      read: async () => {
        await this.catchUp()
        this.materialize()
        const stored = this.stored
        if (stored === null) return null
        if ('broken' in stored)
          throw new PersistenceError(
            'invalid',
            'Saved designs are corrupt. Existing storage has been preserved.',
          )
        return isMovedLibraryMarker(stored.value) ? null : withOwnEntries(stored.value)
      },
      write: async (collection) => {
        this.store({ value: withOwnEntries(collection) }, null)
        await this.settled()
      },
      raw: async () => {
        await this.catchUp()
        return this.getItem(STORAGE_KEY)
      },
      adoptOpened: (id, document) => this.adoptOpened(id, document),
    }
    this.libraryStorage = storage
    return storage
  }

  /**
   * Waits for the changes main sent before now, then reads again each design of another window's
   * index whose document here is not at the revision that index names (PRS8).
   */
  private async catchUp(): Promise<void> {
    await this.sync?.().catch(() => undefined)
    const pending = this.pendingIndex
    const read = this.writer.readWorkingDesign
    if (!pending || !read) return
    const entries = objectOf(
      (objectOf(objectOf(pending.index)?.collection) as CollectionLike)?.documents,
    )
    const table = indexTable(pending.index)
    for (const [id, value] of Object.entries(entries ?? {})) {
      const entry = objectOf(value)
      if (!entry || kindOf(entry.kind) !== 'design' || objectOf(entry.document)) continue
      const written = this.pendingDocuments.get(id)
      const known = written ?? this.currentDocument(id)
      // A whole document another window wrote is taken as it is.
      if (typeof known === 'string' || revisionOf(known) === table[id]?.revisionId) continue
      const json = await read(id).catch(() => null)
      // Unless a newer write of it came in meanwhile.
      if (
        json !== null &&
        this.pendingDocuments.get(id) === written &&
        this.pendingIndex === pending
      )
        this.pendingDocuments.set(id, json)
    }
  }

  /** Design or project `id`'s document in the stored value. */
  private currentDocument(id: string): unknown {
    const stored = this.stored
    if (stored === null || 'broken' in stored) return undefined
    const entries = objectOf((stored.value as CollectionLike | null)?.documents)
    return objectOf(entries?.[id])?.document ?? undefined
  }

  /** Design `id`'s latest document here: another window's write of it, else the stored one. */
  private latestDocument(id: string): unknown {
    const pending = this.pendingDocuments.get(id)
    if (typeof pending !== 'string') return pending ?? this.currentDocument(id)
    const document = parsedOr(pending)
    if (document !== undefined) this.pendingDocuments.set(id, document)
    return document
  }

  /** Joins another window's index with the documents it names into the stored value. */
  private materialize(): void {
    const pending = this.pendingIndex
    if (pending === null) return
    this.pendingIndex = null
    const documents = new Map(this.pendingDocuments)
    this.pendingDocuments.clear()
    const { stored, onDisk } = joinIndex(
      pending.json,
      (id) => {
        if (!documents.has(id)) return this.currentDocument(id)
        const document = documents.get(id)
        return typeof document === 'string' ? parsedOr(document) : document
      },
      pending.index,
    )
    const bases = new Map(this.base)
    this.stored = stored
    this.text = null
    this.sent.clear()
    this.onDisk.clear()
    this.confirmed.clear()
    this.base.clear()
    if (stored === null) return
    const split = splitStored(stored)
    this.table = split.index.documents
    for (const [id, file] of split.files) {
      this.sent.set(id, file.revisionId)
      if (onDisk.has(id)) {
        this.onDisk.add(id)
        this.confirmed.set(id, file.revisionId)
      }
      // A design this window kept at that revision (committed or adopted here) stays its base.
      const kept = bases.get(id)
      this.base.set(id, sameRevision(kept, file.document) ? kept : file.document)
    }
  }
}
