/**
 * The library store (PDF-1 brief, decisions 2 and 7): one collection under `STORAGE_KEY` holding
 * documents of every kind (designs, PDF documents and, since PDF-5b, sets; since `TPL-1`, PDF
 * templates; since `ES-S0`, the Estimator's cost books and estimates), the kind-neutral methods
 * (list, Trash, rename, last open document), the PDF app's (`savePdf`, `readPdf`, `openPdf`,
 * `saveProject`, `readProject`, `saveTemplate`, `readTemplates`) and the Estimator's
 * (`saveEstimatorDocument`, `readEstimatorDocument`). Design-free: a design entry is validated and
 * upgraded only through the `StoredDesignCodec` the design repository (`repository.ts`) passes;
 * without one (the PDF app), design entries are kept exactly as stored. So the PDF chunk never
 * loads the building model (PDF-1 brief, P1-j), and the design app's behaviour is the one it had in
 * `repository.ts`.
 */
import type { AnyDesign } from '../model/design-slot'
import { span } from '../telemetry'
import {
  isNonBlankText,
  isPlainObject as plainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import {
  type AppKind,
  type CloudLink,
  type DocumentKind,
  isCloudLink,
  isPdfEntryHeader,
  type LibraryEntry,
  type LibraryFolder,
  type ListProjectsOptions,
  PDF_ENTRY_HEADER_KEYS,
  pdfEntryHeaderErrors,
  pdfEntryHeaderOf,
  type StoredPdfDocument,
  type UnreadableEntry,
  type UnreadableReason,
} from './library-entry'
import {
  ESTIMATOR_ENTRY_HEADER_KEYS,
  type EstimatorEntryKind,
  estimatorEntryHeaderErrors,
  estimatorEntryHeaderOf,
  isEstimatorEntryHeader,
  isEstimatorEntryKind,
  type StoredEstimatorDocument,
} from './estimator-entry'
import {
  type AgentChanges,
  type AgentChangesUpdate,
  appendAgentChanges,
  endAgentBurst,
  readAgentChangesValue,
} from './agent-changes'
import { memoryPdfBodyStore, type PdfBodyStore } from './pdf-body-store'
import { pdfSchemaUnsupportedReason } from './pdf-schema-bounds'
import {
  createProjectDocument,
  readProjectDocument,
  type ProjectDocument,
  type ProjectMember,
} from './project-document'
import { type GuideDocument, readGuideDocument, reviseGuideDocument } from '../guides/document'
import { newProjectGuideState, type PlacedGuide } from '../guides/workspace-guides'
import { type BoardDocument, readBoardDocument, reviseBoardDocument } from '../board/document'
import {
  type CompanyDirectoryDocument,
  readDirectoryDocument,
  reviseDirectoryDocument,
} from '../directory/document'
import {
  readTemplateHeader,
  reviseTemplateDocument,
  type StoredTemplateDocument,
} from './template-document'
import { countLibrary } from './library-stats'
import {
  heldBySetAside,
  isDocumentKind,
  type SetAsideEntry,
  unreadableEntryOf,
  unsupportedReason,
  withSetAside,
} from './library-unreadable'
import {
  checkedAfterWrite,
  deferDesignBodies,
  revisionOf,
  storedDesignBodies,
} from './library-design-bodies'
import {
  aNoun,
  anyEntry,
  boardEntry,
  bodiedEntry,
  capitalized,
  clearDefaultTemplate,
  copied,
  directoryEntry,
  estimatorEntry,
  folderOf,
  guideEntry,
  homeProjectOf,
  kindLabel,
  libraryRow,
  newMembersRefusal,
  pdfEntry,
  placeOf,
  projectEntry,
  secondHomes,
  templateEntry,
} from './library-collection-helpers'
import {
  applyLastOpenOp,
  effectiveLastOpen,
  type LastOpenFields,
  type LastOpenOp,
  type LastOpenStore,
  lastOpenMarkFor,
} from './last-open'
import { keptDesignCheck, uncheckedStoredDesign } from './library-design-check'
import { sameStored, type StoredKey, storedKey } from './library-stored-key'
import { type ProjectReferenceNote, referenceNotes } from './project-reference-notes'

export {
  type ProjectReferenceNote,
  referencedOnSave,
  referenceNotice,
} from './project-reference-notes'
export { revisionOf, uncheckedDocument } from './library-design-bodies'
export { designEntry, folderOf, placeOf, secondHomes } from './library-collection-helpers'

export const STORAGE_KEY = 'auxx-lift-builder:designs:v4'
/** The JSON backup of a design (refused at import since `.auxx`) and an `.auxx` manifest. */
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024
/**
 * Limits of an `.auxx` file (`auxx.ts`), checked from the zip directory before anything inflates.
 * `maxDocumentBytes`: the document inside (`design.json`, `pdf.json`); 5 MiB (`MAX_BACKUP_BYTES`)
 * until `DT-1`, raised to 64 MiB when the `web` library left `localStorage`, so a design the web or
 * desktop app saves can always be exported and imported again.
 */
export const AUXX = Object.freeze({
  maxAssetBytes: 16 * 1024 * 1024,
  maxDocumentBytes: 64 * 1024 * 1024,
  maxFileBytes: 128 * 1024 * 1024,
} as const)

export type PersistenceErrorCode =
  | 'invalid'
  | 'unsupported'
  | 'unavailable'
  | 'conflict'
  | 'missing'
  | 'confirmation'
  | 'cancelled'
  | 'quota'
export class PersistenceError extends Error {
  constructor(
    public readonly code: PersistenceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'PersistenceError'
  }
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}
export interface WriterLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>
}
/** Calls the listener after another tab or window changed the library; returns the unsubscribe. */
export type LibraryChanges = (listener: () => void) => () => void
const noChanges: LibraryChanges = () => () => {}

/**
 * This page's own committed writes, from every repository over one storage (the design and the
 * kind-neutral repository share it): `post` after each write, `changes` to listen. The cloud sync
 * step pushes a working copy after each local save through it; another tab's writes are
 * `LibraryChanges`.
 */
export interface LibraryWriteHub {
  post(): void
  changes: LibraryChanges
}

/** A `LibraryWriteHub` for one page. */
export function libraryWriteHub(): LibraryWriteHub {
  const listeners = new Set<() => void>()
  return {
    post() {
      for (const listener of [...listeners]) listener()
    },
    changes(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/**
 * Which design bodies a `LibraryStorage.read` needs:
 * - `'all'` (default when omitted): every stored document, as before.
 * - `'none'`: headers only for row-stored designs (no row reads or assembly); all other kinds whole.
 * - `readonly string[]`: load only the listed design ids; other row-stored designs stay header-only.
 * A storage that cannot read headers lazily (e.g. `localStorage`) ignores this and returns everything.
 */
export interface LibraryStorageReadOptions {
  designs?: 'all' | 'none' | readonly string[]
}

/**
 * Where a library keeps its collection (desktop app and build targets plan): asynchronous, so the
 * same repository runs over `localStorage` (`localLibraryStorage`, one JSON value under
 * `STORAGE_KEY`, collection schema 3) and IndexedDB (`library-records.ts`, one record per document
 * and an index, collection schema 4). Every write happens under the writer lock.
 */
export interface LibraryStorage {
  /** Resolves once the storage is open; never rejects. `available` is final after it. */
  readonly ready: Promise<void>
  /** False where the browser blocks the storage: reads and writes are refused. */
  readonly available: boolean
  /**
   * The stored collection as a value (any collection schema, unvalidated), or null when nothing is
   * stored. Rejects with a `PersistenceError` when what is stored cannot be read as one.
   */
  read(options?: LibraryStorageReadOptions): Promise<unknown>
  /** Writes `collection` (schema 3 in memory); a storage of records writes only what changed. */
  write(collection: LibraryCollection): Promise<void>
  /** What is stored, as text, for a rescue download; null when nothing can be read. */
  raw(): Promise<string | null>
  /** After `ready`: a message for the user about where the library is (a failed move). */
  readonly notice?: string | null
  /**
   * Design `id` was opened as `document`, a copy equal in value to what this storage holds for it
   * (`openedCopy`), which the editor's history adopts and freezes in place: a storage that saves
   * only what changed takes it as the base of the next save. Ignored when the storage holds another
   * revision of the design. Optional.
   */
  adoptOpened?(id: string, document: unknown): void
  /**
   * True when `document` is a header-only placeholder from a lazy `read({ designs })`, rather than
   * a loaded design body. Optional.
   */
  isUnloadedDesign?(document: unknown): boolean
}

/**
 * What the `web` target leaves under `STORAGE_KEY` once its library moved to IndexedDB (collection
 * schema 4): a release before `DT-1` refuses it as an unsupported collection instead of starting an
 * empty library there, and `localLibraryStorage` reads it as empty.
 */
export const MOVED_LIBRARY_MARKER = '{"schemaVersion":4,"movedTo":"indexedDB"}'
export const isMovedLibraryMarker = (value: unknown): boolean =>
  plainObject(value) && value.schemaVersion === 4 && value.movedTo === 'indexedDB'

/** The collection as one JSON value under `STORAGE_KEY` (collection schema 3): `shopify`, tests. */
export function localLibraryStorage(storage: StorageLike | null): LibraryStorage {
  // The text read last and its value: while the text is the same, a read hands the same document
  // objects (in new entries), so the repository keeps its parse (`StoredKey`).
  let last: { json: string; value: unknown } | null = null
  return {
    ready: Promise.resolve(),
    available: storage !== null,
    async read() {
      if (!storage) throw unavailableStorage()
      let json: string | null
      try {
        json = storage.getItem(STORAGE_KEY)
      } catch {
        throw unreadableStorage()
      }
      if (json === null) return null
      if (last?.json !== json) {
        let value: unknown
        try {
          value = JSON.parse(json)
        } catch {
          throw new PersistenceError(
            'invalid',
            'Saved designs are corrupt. Existing storage has been preserved.',
          )
        }
        last = { json, value }
      }
      return isMovedLibraryMarker(last.value) ? null : withOwnEntries(last.value)
    },
    async write(collection) {
      if (!storage) throw unavailableStorage()
      storage.setItem(STORAGE_KEY, JSON.stringify(collection))
    },
    async raw() {
      try {
        return storage?.getItem(STORAGE_KEY) ?? null
      } catch {
        return null
      }
    },
  }
}
/**
 * A stored collection value with its own envelope, entries and folders around the same documents:
 * a read changes its entries (`parseCollection`), never the documents.
 */
function withOwnEntries(value: unknown): unknown {
  if (!plainObject(value)) return value
  const own: Record<string, unknown> = { ...value }
  for (const key of ['documents', 'designs'] as const) {
    const entries = value[key]
    if (plainObject(entries))
      own[key] = Object.fromEntries(
        Object.entries(entries).map(([id, entry]) => [
          id,
          plainObject(entry) ? { ...entry } : entry,
        ]),
      )
  }
  if (Array.isArray(value.folders))
    own.folders = value.folders.map((folder) => (plainObject(folder) ? { ...folder } : folder))
  return own
}
const isLibraryStorage = (value: StorageLike | LibraryStorage): value is LibraryStorage =>
  'ready' in value && typeof (value as LibraryStorage).read === 'function'
const unavailableStorage = () =>
  new PersistenceError(
    'unavailable',
    'Local storage is unavailable. Download your work to keep it.',
  )
const unreadableStorage = () =>
  new PersistenceError(
    'unavailable',
    'Local storage could not be read. Download your work to keep it.',
  )
/** A design as the design-facing methods see it (`read()`). */
export interface SavedEntry {
  document: AnyDesign
  trashed: boolean
}

/**
 * Collection schema 3 (`P2-c`): one map of documents of any kind, a PDF entry holding only its
 * document's header while the whole document is in the PDF body store (`pdf-body-store.ts`,
 * IndexedDB). Since the December 2026 baseline 3 is the only collection version read: schemas 1 and
 * 2 are refused, as a newer one is, and nothing is written. A set entry holds its whole, small
 * document. The collection version does not change for it: the IndexedDB records take schema 5
 * (`library-records.ts`), and a release before PDF-5b refuses a collection holding a set. Library
 * folders are the same kind of addition: `folders` and an entry's `folderId` are saved only once a
 * folder exists, the IndexedDB records take schema 6, and a release before them refuses a
 * collection that holds either. Templates too: an entry of kind `template` holds its whole, small
 * document (its envelope checked here, its sections by the PDF app), at most one carries
 * `defaultForNewPdfs`; the IndexedDB records take schema 7. Cost books and estimates as PDF
 * documents: an entry holds the header (`estimator-entry.ts`), the whole document is in the body
 * store; the IndexedDB records take schema 9. Takeoff guides as templates: an entry of kind `guide`
 * holds its whole document, validated here (`src/guides/document.ts`); the IndexedDB records take
 * schema 10. Detail boards as guides: an entry of kind `board` holds its whole document, validated
 * here (`src/board/document.ts`); the IndexedDB records take schema 11. The Company directory as
 * guides: an entry of kind `directory` holds its whole document, validated here
 * (`src/directory/document.ts`); the IndexedDB records take schema 13.
 */
export const LIBRARY_SCHEMA_VERSION = 3
/**
 * One stored document; a PDF document is checked by its header only (`library-entry.ts`), and in
 * the collection it is only its header (`readPdf` reads the whole document). A design read without
 * a design codec (the PDF app) is the stored value, unvalidated.
 */
export type StoredEntry = (
  | { kind: 'design'; document: AnyDesign; trashed: boolean }
  | { kind: 'pdf'; document: StoredPdfDocument; trashed: boolean }
  | { kind: 'project'; document: ProjectDocument; trashed: boolean }
  | {
      kind: 'template'
      document: StoredTemplateDocument
      trashed: boolean
      /** The template applied to PDFs created in the library; at most one, never in Trash. */
      defaultForNewPdfs?: true
    }
  | { kind: 'cost-book'; document: StoredEstimatorDocument; trashed: boolean }
  | { kind: 'estimate'; document: StoredEstimatorDocument; trashed: boolean }
  | { kind: 'guide'; document: GuideDocument; trashed: boolean }
  | { kind: 'board'; document: BoardDocument; trashed: boolean }
  | { kind: 'directory'; document: CompanyDirectoryDocument; trashed: boolean }
) & {
  /** The folder of `folders` the document is listed in, kept in Trash; absent: at the top. */
  folderId?: string
  /** An archived set, kept by every save and in Trash; only sets carry it. */
  archived?: true
  /**
   * The cloud document this entry is the working copy of (records schema 8); absent: a local
   * document. Kept by every save, never copied by a duplicate.
   */
  cloud?: CloudLink
}
/**
 * What is stored under `STORAGE_KEY`. `activeDesignId` and `activePdfId` are the last open
 * document of each kind; `activeKind` says which of the two was opened last (the start route).
 */
export interface LibraryCollection {
  schemaVersion: typeof LIBRARY_SCHEMA_VERSION
  activeDesignId: string | null
  activePdfId: string | null
  /** Never `set`: opening a set opens the PDF app with its members. */
  activeKind: AppKind | null
  documents: Record<string, StoredEntry>
  /** The library's folders in their order; present only with at least one folder. */
  folders?: LibraryFolder[]
}

const COLLECTION_KEYS = keysOf<LibraryCollection>()([
  'schemaVersion',
  'activeDesignId',
  'activePdfId',
  'activeKind',
  'documents',
  'folders',
])
const STORED_ENTRY_KEYS = [
  'kind',
  'document',
  'trashed',
  'folderId',
  'archived',
  'defaultForNewPdfs',
  'cloud',
] as const
const FOLDER_KEYS = keysOf<LibraryFolder>()(['id', 'name'])

const emptyCollection = (): LibraryCollection => ({
  schemaVersion: LIBRARY_SCHEMA_VERSION,
  activeDesignId: null,
  activePdfId: null,
  activeKind: null,
  documents: {},
})

/** Refuses a PDF document whose header is invalid; the rest of it is the PDF app's to validate. */
export function assertPdfHeader(value: unknown): asserts value is StoredPdfDocument {
  const errors = pdfEntryHeaderErrors(value)
  if (errors.length) throw new PersistenceError('invalid', errors.join(' '))
}

/**
 * How the library reads and renames stored designs. The design repository passes the full
 * validation and schema upgrade (`repository.ts`); the library store alone keeps design entries
 * as stored.
 */
export interface StoredDesignCodec {
  /**
   * The stored design `document` of entry `id`, validated and upgraded to the current schema.
   * Throws a `PersistenceError` that refuses the whole collection.
   */
  parse(id: string, document: unknown, trashed: boolean, label: string): AnyDesign
  /**
   * The revision of a stored design already in the current schema, or null: a stored design at a
   * revision validated before is that same design (the save path skips it).
   */
  revision(id: string, document: unknown): string | null
  /** A renamed copy of `document` as one new revision, validated. */
  rename(document: AnyDesign, name: string): AnyDesign
  /**
   * Whether the stored design `document` is of a schema this build cannot read (older than the
   * supported upgrades or newer than this build): a listing sets it aside from this alone, without
   * parsing its body. Absent: listings parse bodies.
   */
  unsupported?(document: unknown): boolean
  /**
   * Of a stored design whose schema this build cannot read: whether it was saved by an older or a
   * newer version. Absent: older.
   */
  unsupportedReason?(document: unknown): 'older' | 'newer'
}

/**
 * A stored document a read checked: the stored value it came from, its revision (a design in the
 * current schema; null otherwise) and what the check made of it. A later read takes `document`
 * without checking again when its stored value is that same object (a record kept by stamp,
 * `library-records.ts`), or, for a design, when it is at the same revision (a revision id is new
 * with every committed change, `StoredDesignCodec.revision`). Only designs, sets, templates,
 * guides, boards and directories are kept: the other kinds' entries hold a header, checked on every
 * parse.
 */
export interface CheckedDocument {
  kind: 'design' | 'project' | 'template' | 'guide' | 'board' | 'directory'
  stored: unknown
  revision: string | null
  document: unknown
}
type CheckedDocuments = ReadonlyMap<string, CheckedDocument>

/**
 * What `parseCollection` checks. `checked`: the documents a read checked before, taken again
 * (see `CheckedDocument`). `designBodies` false: a listing (S1), where a stored design not checked
 * before is kept as stored, unvalidated, and only set aside when its schema is unsupported
 * (`StoredDesignCodec.unsupported`); opening it parses it and reports its errors as before.
 */
export interface ParseOptions {
  checked?: CheckedDocuments
  designBodies?: boolean
}

/** A collection as read. */
export interface ParsedCollection {
  collection: LibraryCollection
  /**
   * Stored entries of any kind this build cannot open (SU12): of a schema it cannot read (older
   * than the supported upgrades or newer than this build), or damaged (an entry or document that
   * fails its checks), by id. Left out of `collection` and written back unchanged by every write,
   * so they never block the library and a build that reads them still finds them, until
   * `deleteUnreadable` removes them.
   */
  setAside: Map<string, SetAsideEntry>
  /** The documents this parse checked or took from `ParseOptions.checked`, for the next read. */
  checked: Map<string, CheckedDocument>
}

/**
 * Every stored current-format design is validated through `codec`, except one checked before
 * (`options.checked`, see `CheckedDocument`): the repository passes what it has already checked on
 * every read and write (until then on the save path only), so a read does not repeat that work for
 * every stored design. Sets, templates and guides are taken again the same way when their stored
 * value is the object checked before. The envelope, each entry's shape and every PDF document's
 * header are always checked, and a PDF entry holds its header only. Only collection schema 3 is
 * read (SU13); any other is refused, and nothing is written by a read. An entry that fails its own
 * checks, or whose document is of a version this build cannot read, is set aside
 * (`ParsedCollection.setAside`) instead of refusing the collection. Without a codec a design entry
 * is kept as stored; with `designBodies` false a design not checked before is too (a listing, S1),
 * of the current schema or an older supported one (LDU), set aside only when its schema is
 * unsupported or it is not a design object of its own id.
 */
export function parseCollection(
  parsed: unknown,
  codec: StoredDesignCodec | null,
  options: ParseOptions = {},
): ParsedCollection {
  const before = options.checked
  const designBodies = options.designBodies ?? true
  const checked = new Map<string, CheckedDocument>()
  if (parsed === null || parsed === undefined)
    return { collection: emptyCollection(), setAside: new Map(), checked }
  if (!plainObject(parsed) || parsed.schemaVersion !== LIBRARY_SCHEMA_VERSION)
    throw new PersistenceError('unsupported', 'Saved design collection version is unsupported.')
  const value = parsed
  if (unsupportedKeys(value, COLLECTION_KEYS).length || !plainObject(value.documents))
    throw new PersistenceError('invalid', 'Invalid saved design collection.')
  if (value.activeDesignId !== null && typeof value.activeDesignId !== 'string')
    throw new PersistenceError('invalid', 'Invalid active design identity.')
  if (value.activePdfId !== null && typeof value.activePdfId !== 'string')
    throw new PersistenceError('invalid', 'Invalid active PDF identity.')
  if (value.activeKind !== null && value.activeKind !== 'design' && value.activeKind !== 'pdf')
    throw new PersistenceError('invalid', 'Invalid active document kind.')
  const folderIds = new Set<string>()
  if (value.folders !== undefined) {
    if (!Array.isArray(value.folders) || value.folders.length === 0)
      throw new PersistenceError('invalid', 'Invalid saved library folders.')
    for (const folder of value.folders) {
      if (
        !plainObject(folder) ||
        unsupportedKeys(folder, FOLDER_KEYS).length ||
        !isSafeId(folder.id) ||
        folderIds.has(folder.id) ||
        !isNonBlankText(folder.name)
      )
        throw new PersistenceError('invalid', 'Invalid saved library folder.')
      folderIds.add(folder.id)
    }
  }
  let defaults = 0
  const documents = value.documents as Record<string, unknown>
  const setAside = new Map<string, SetAsideEntry>()
  /** Sets entry `id` aside, as stored, for `reason` (SU12). */
  const putAside = (id: string, stored: unknown, reason: UnreadableReason) => {
    setAside.set(id, { stored, unreadable: unreadableEntryOf(id, stored, reason) })
    delete documents[id]
  }
  /** The reason a refused read of entry `id` of `kind` gives, by its error code. */
  const refusedReason = (
    code: PersistenceErrorCode,
    kind: DocumentKind,
    document: unknown,
  ): UnreadableReason =>
    code === 'unsupported' ? unsupportedReason(kind, document, codec) : 'damaged'
  for (const [id, entry] of Object.entries(documents)) {
    // A set of before `PJ-2` is read as a project, which its reader refuses as older (SU13).
    if (plainObject(entry) && entry.kind === 'set') entry.kind = 'project'
    if (
      !plainObject(entry) ||
      unsupportedKeys(entry, STORED_ENTRY_KEYS).length ||
      !isDocumentKind(entry.kind) ||
      typeof entry.trashed !== 'boolean' ||
      (entry.folderId !== undefined && !folderIds.has(entry.folderId as string)) ||
      (entry.archived !== undefined && (entry.archived !== true || entry.kind !== 'project')) ||
      (entry.cloud !== undefined && !isCloudLink(entry.cloud)) ||
      (entry.defaultForNewPdfs !== undefined &&
        (entry.defaultForNewPdfs !== true || entry.kind !== 'template' || entry.trashed))
    ) {
      putAside(id, entry, 'damaged')
      continue
    }
    if (entry.defaultForNewPdfs && ++defaults > 1)
      throw new PersistenceError('invalid', 'Only one template can be the default for new PDFs.')
    // A set, template or guide whose stored value is the object checked before.
    const kept = before?.get(id)
    if (
      kept &&
      kept.kind === entry.kind &&
      kept.kind !== 'design' &&
      kept.stored === entry.document
    ) {
      entry.document = kept.document
      checked.set(id, kept)
      continue
    }
    const kind = entry.kind
    if (
      kind === 'template' ||
      kind === 'guide' ||
      kind === 'board' ||
      kind === 'directory' ||
      kind === 'project'
    ) {
      const read =
        kind === 'template'
          ? readTemplateHeader(entry.document)
          : kind === 'guide'
            ? readGuideDocument(entry.document)
            : kind === 'board'
              ? readBoardDocument(entry.document)
              : kind === 'directory'
                ? readDirectoryDocument(entry.document)
                : readProjectDocument(entry.document)
      if (read.status === 'refused') {
        putAside(id, entry, refusedReason(read.code, kind, entry.document))
        continue
      }
      if (read.document.documentId !== id) {
        putAside(id, entry, 'damaged')
        continue
      }
      checked.set(id, { kind, stored: entry.document, revision: null, document: read.document })
      entry.document = read.document
      continue
    }
    if (isEstimatorEntryKind(kind)) {
      const header = entry.document as StoredEstimatorDocument
      if (
        estimatorEntryHeaderErrors(entry.document).length ||
        header.kind !== kind ||
        header.documentId !== id ||
        unsupportedKeys(header, ESTIMATOR_ENTRY_HEADER_KEYS[kind]).length
      )
        putAside(id, entry, 'damaged')
      continue
    }
    if (kind === 'pdf') {
      const header = entry.document as StoredPdfDocument
      const bad =
        pdfEntryHeaderErrors(entry.document).length ||
        header.documentId !== id ||
        unsupportedKeys(header, PDF_ENTRY_HEADER_KEYS).length
          ? 'damaged'
          : pdfSchemaUnsupportedReason(header.pdfSchemaVersion)
      if (bad) putAside(id, entry, bad)
      continue
    }
    if (!codec) {
      if (!plainObject(entry.document)) putAside(id, entry, 'damaged')
      continue
    }
    const label =
      plainObject(entry.document) && typeof entry.document.name === 'string'
        ? entry.document.name
        : id
    const revision = codec.revision(id, entry.document)
    if (
      kept?.kind === 'design' &&
      (kept.stored === entry.document || (revision !== null && kept.revision === revision))
    ) {
      checked.set(id, { ...kept, stored: entry.document })
      entry.document = kept.document
      continue
    }
    if (!designBodies && codec.unsupported) {
      // A listing (S1): the body waits until the design is opened; its schema is read alone. One
      // of an older supported schema is not upgraded either (LDU): opening it upgrades it and the
      // open writes it back; a write that does not read it stores it as stored. One filed under
      // another design's id is damaged, read from that field alone.
      if (codec.unsupported(entry.document))
        putAside(id, entry, unsupportedReason('design', entry.document, codec))
      else if (!plainObject(entry.document) || entry.document.designId !== id)
        putAside(id, entry, 'damaged')
      continue
    }
    try {
      countLibrary('designBodyParses')
      const document = codec.parse(id, entry.document, entry.trashed, label)
      checked.set(id, {
        kind: 'design',
        stored: entry.document,
        revision: codec.revision(id, document),
        document,
      })
      entry.document = document
    } catch (error) {
      if (!(error instanceof PersistenceError)) throw error
      putAside(id, entry, refusedReason(error.code, 'design', entry.document))
    }
  }
  const collection = value as unknown as LibraryCollection
  if (collection.activeDesignId && setAside.has(collection.activeDesignId)) {
    collection.activeDesignId = null
    if (collection.activeKind === 'design') collection.activeKind = null
  }
  if (collection.activePdfId && setAside.has(collection.activePdfId)) {
    collection.activePdfId = null
    if (collection.activeKind === 'pdf') collection.activeKind = null
  }
  const activeIsOpen = (id: string | null, kind: DocumentKind) =>
    !id ||
    (Object.hasOwn(collection.documents, id) &&
      collection.documents[id].kind === kind &&
      !collection.documents[id].trashed)
  if (!activeIsOpen(collection.activeDesignId, 'design'))
    throw new PersistenceError('invalid', 'Active design is missing or in Trash.')
  if (!activeIsOpen(collection.activePdfId, 'pdf'))
    throw new PersistenceError('invalid', 'Active PDF is missing or in Trash.')
  return { collection, setAside, checked }
}

/** Moves what `next` adds over `before`, a project in workspace `orgId`; rejects with the refusal. */
export type ProjectJoinHook = (
  next: ProjectDocument,
  before: ProjectDocument,
  orgId: string,
) => Promise<void>

/** A document whose entry holds its header while its body is in the body store. */
type BodiedDocument = StoredPdfDocument | StoredEstimatorDocument

/**
 * What one write changes beside the collection: the bodies it puts in the body store before it
 * writes the collection (PDF documents and, since `ES-S0`, cost books and estimates); `removed`,
 * documents deleted by the write, whose bodies go after it; and `setAside`, the entries its read set
 * aside (SU12), written back unchanged unless the write deletes them (`deleteUnreadable`).
 */
interface PdfBodyWrites {
  bodies: Map<string, BodiedDocument>
  removed: Set<string>
  setAside: Map<string, SetAsideEntry>
}
/** No bodies held by the read: a body is read from the body store. */
const NO_BODIES: ReadonlyMap<string, BodiedDocument> = new Map()

export const PDF_BODY_QUOTA_MESSAGE =
  'The browser has no room to store this PDF document. Nothing was changed; download a backup to keep your work.'
export const PDF_BODY_SESSION_MESSAGE =
  'This browser cannot store PDF documents here. Nothing was changed; download a backup to keep your work.'
export const PDF_BODY_MISSING_MESSAGE =
  'This browser no longer has the content of this PDF document. Import a backup of it to restore it.'

const isQuotaError = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { name?: unknown }).name === 'QuotaExceededError'

/** A PDF document renamed as one new revision (a stored body; its header is checked). */
function renamedPdf(document: StoredPdfDocument, name: string): StoredPdfDocument {
  const next = cloneJson(document) as Record<string, unknown>
  next.name = name.trim()
  if (Object.hasOwn(next, 'parentRevisionId')) next.parentRevisionId = next.revisionId
  next.revisionId = globalThis.crypto.randomUUID()
  if (Object.hasOwn(next, 'modifiedAt')) next.modifiedAt = new Date().toISOString()
  assertPdfHeader(next)
  return next
}

const cloneJson = <T>(document: T): T => JSON.parse(JSON.stringify(document)) as T
/**
 * The changes of the last-open fields each write made, in order, by the collection it changed:
 * `mutate` moves the per-browser mark along with them (`LastOpenStore`), so a mark is never older
 * than this repository's writes.
 */
const activeOps = new WeakMap<LibraryCollection, LastOpenOp[]>()
const noteActive = (collection: LibraryCollection, op: LastOpenOp) => {
  const ops = activeOps.get(collection)
  if (ops) ops.push(op)
  else activeOps.set(collection, [op])
}
/** `id` becomes the last open document of its kind, and its kind the last open one. */
export function setActive(collection: LibraryCollection, kind: AppKind, id: string): void {
  if (kind === 'pdf') collection.activePdfId = id
  else collection.activeDesignId = id
  collection.activeKind = kind
  noteActive(collection, { op: 'open', kind, id })
}
/** The collection's last-open fields. */
const lastOpenFields = (collection: LibraryCollection): LastOpenFields => ({
  kind: collection.activeKind,
  design: collection.activeDesignId,
  pdf: collection.activePdfId,
})
/** Clears the last-open pointers that name `id` (a document moved to Trash or deleted). */
function forgetActive(collection: LibraryCollection, id: string): void {
  if (collection.activeDesignId === id) collection.activeDesignId = null
  if (collection.activePdfId === id) collection.activePdfId = null
  noteActive(collection, { op: 'forget', id, clearKind: false })
}

/** A template renamed as one new revision. */
const renamedTemplate = (document: StoredTemplateDocument, name: string) =>
  reviseTemplateDocument(document, (draft) => {
    draft.name = name.trim()
  })

/** The templates of the library outside Trash and the default for new PDFs (`readTemplates`). */
export interface LibraryTemplates {
  /** In library order (the collection's). */
  templates: StoredTemplateDocument[]
  /** The template applied to PDFs created in the library, or null. */
  defaultId: string | null
}

/** A template's envelope, read and checked, or a `PersistenceError`. */
function checkedTemplate(document: unknown): StoredTemplateDocument {
  const read = readTemplateHeader(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
  return read.document
}

/** A board, read and checked as a whole, or a `PersistenceError`. */
function checkedBoard(document: unknown): BoardDocument {
  const read = readBoardDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
  return read.document
}

/** A company directory, read and checked as a whole, or a `PersistenceError`. */
function checkedDirectory(document: unknown): CompanyDirectoryDocument {
  const read = readDirectoryDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
  return read.document
}

/** A guide, read and checked as a whole, or a `PersistenceError`. */
function checkedGuide(document: unknown): GuideDocument {
  const read = readGuideDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
  return read.document
}

/** A set renamed as one new revision. */
const renamedSet = (document: ProjectDocument, name: string): ProjectDocument => ({
  ...structuredClone(document),
  name: name.trim(),
  revisionId: globalThis.crypto.randomUUID(),
  modifiedAt: new Date().toISOString(),
})

/** A project holding a document (`projectsContaining`): `reference` when its home is another. */
export type ProjectContaining = LibraryEntry & { reference?: true }

/**
 * One atomic write of the `LibraryStorage` (a `localStorage` setItem, or one IndexedDB transaction)
 * owns documents of both kinds, list, Trash and last-open pointers together, under the writer lock
 * named `STORAGE_KEY` in every storage. The kind-neutral methods (`listLibrary`, `trash`,
 * `restore`, `permanentlyDelete`, `renameDocument`) take either kind by id; `savePdf`, `readPdf`
 * and `openPdf` are the PDF app's. The design methods are the design repository's
 * (`DesignRepository` in `repository.ts`).
 */
export class LibraryRepository {
  /**
   * What this repository checked in its last read or write (`CheckedDocument`): passed to every
   * parse, so a stored design is validated once per revision.
   */
  private checked: Map<string, CheckedDocument> = new Map()
  /**
   * The last parse and the stored collection it came from (`StoredKey`), returned again while the
   * stored collection is the same. Never handed out: every read gets its own copy of the envelope
   * and entries (`copied`). `designBodies` false: a listing's parse, which a read of design bodies
   * does not take. Cleared by this repository's writes, this page's other repositories' writes and
   * other tabs' changes; the stored collection is still read on every call, so a change nobody
   * announced is never missed.
   */
  private kept: { key: StoredKey; parsed: ParsedCollection; designBodies: boolean } | null = null
  private listening = false
  /**
   * The stored entries its last read set aside because this build cannot open them
   * (`ParsedCollection.setAside`): kept as stored until deleted.
   */
  unreadable: readonly UnreadableEntry[] = []
  /** The names of `unreadable`. */
  get setAside(): readonly string[] {
    return this.unreadable.map((entry) => entry.name)
  }
  /** Where the collection is: `localStorage` (a `StorageLike` is wrapped) or IndexedDB. */
  protected readonly storage: LibraryStorage | null
  constructor(
    storage: LibraryStorage | StorageLike | null,
    protected readonly locks: WriterLocks | null,
    /** Validates stored designs; null keeps them as stored (the PDF app). */
    protected readonly designs: StoredDesignCodec | null = null,
    /**
     * Where the whole PDF documents are (collection schema 3). The browser's repositories share
     * `browserPdfBodyStore()`; the default is an in-memory store of this repository (tests).
     */
    protected readonly bodies: PdfBodyStore = memoryPdfBodyStore(),
    /** Other tabs' writes (the `storage` event, a `BroadcastChannel`); none by default. */
    private readonly changes: LibraryChanges = noChanges,
    /** This page's own writes, shared by the repositories over one storage; none by default. */
    private readonly ownWrites: LibraryWriteHub | null = null,
    /**
     * The last open document kept per browser, shared by the repositories over one storage; none by
     * default (the collection's fields alone, written on every open).
     */
    private readonly lastOpen: LastOpenStore | null = null,
  ) {
    this.storage =
      storage === null || isLibraryStorage(storage) ? storage : localLibraryStorage(storage)
  }
  /** Resolves once the storage is open; `writable` is final after it. */
  get ready(): Promise<void> {
    return this.storage?.ready ?? Promise.resolve()
  }
  get writable(): boolean {
    return this.storage !== null && this.storage.available && this.locks !== null
  }
  /** After `ready`: the storage's message for the user, if any (`LibraryStorage.notice`). */
  get notice(): string | null {
    return this.storage?.notice ?? null
  }
  /** Calls `listener` after another tab or window changed the library; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    return this.changes(listener)
  }
  /**
   * Calls `listener` after every write this page committed (through any repository sharing the
   * write hub); returns the unsubscribe. Without a hub, never.
   */
  subscribeOwnWrites(listener: () => void): () => void {
    return this.ownWrites ? this.ownWrites.changes(listener) : () => {}
  }

  /** The whole stored collection, documents of both kinds (a PDF entry is its header). */
  async readLibrary(): Promise<LibraryCollection> {
    return this.parseLazy()
  }
  /**
   * What the library lists, both kinds, Trash included. A stored design's body is not parsed for
   * it: one that would fail validation is listed and fails when opened.
   */
  async listLibrary(): Promise<LibraryEntry[]> {
    countLibrary('listLibrary')
    return Object.entries((await this.parse(false)).documents).map(([id, entry]) =>
      libraryRow(id, entry),
    )
  }
  /**
   * The revision of every document outside Trash, from the collection's headers: no body is read or
   * parsed. A reader that keeps documents by revision asks it to read only the changed ones.
   */
  async documentRevisions(): Promise<Record<string, string>> {
    const revisions: Record<string, string> = {}
    for (const [id, entry] of Object.entries((await this.parse(false)).documents))
      if (!entry.trashed) revisions[id] = revisionOf(entry)
    return revisions
  }
  /** The document opened last, of either app's kind, or null. */
  async lastActiveDocument(): Promise<{ kind: AppKind; id: string } | null> {
    const active = this.activeOf(await this.parse(false))
    const id = active.kind ? active[active.kind] : null
    return id && active.kind ? { kind: active.kind, id } : null
  }
  /**
   * Where the app bar's app switcher goes for `kind` (PDF editor plan,
   * "App switcher"): the last open document of that kind; else the library on that kind's section when
   * it lists one; else `empty` (the design app's welcome screen, the PDF app's Open PDF).
   */
  async documentSwitchTarget(kind: AppKind): Promise<{ open: string } | 'library' | 'empty'> {
    const collection = await this.parse(false)
    const id = this.activeOf(collection)[kind]
    if (id) return { open: id }
    return Object.values(collection.documents).some(
      (entry) => entry.kind === kind && !entry.trashed,
    )
      ? 'library'
      : 'empty'
  }
  /**
   * The stored collection, this call's own copy (`copied`). `designBodies` false (a listing, or a
   * read of anything but a design, S1): stored designs not checked before keep their bodies as
   * stored, unvalidated (and row-stored designs stay header-only when `designs` is `'none'`).
   */
  protected async parse(
    designBodies = true,
    designs: 'all' | 'none' | readonly string[] = designBodies ? 'all' : 'none',
  ): Promise<LibraryCollection> {
    return (await this.parseStored(designBodies, designs)).collection
  }
  /**
   * The stored collection, this call's own copy, with each stored design checked only when its
   * body is read (`deferDesignBodies`): what a read or write of whole documents takes, so it never
   * checks every stored design to use one.
   */
  protected async parseLazy(
    designs: 'all' | 'none' | readonly string[] = 'all',
  ): Promise<LibraryCollection> {
    return this.lazy(await this.parseStored(false, designs)).collection
  }
  /** The stored body of design `id` still to check here (`uncheckedStoredDesign`), for a worker. */
  protected async uncheckedDesignBody(id: string): Promise<unknown> {
    if (!this.designs) return undefined
    const { collection } = await this.parseStored(false, [id])
    return uncheckedStoredDesign(collection, id, this.checked, this.designs)
  }
  /** The document of entry `id` as stored, unchecked, or undefined. */
  protected async storedBody(id: string): Promise<unknown> {
    const { collection } = await this.parseStored(false, [id])
    return Object.hasOwn(collection.documents, id) ? collection.documents[id].document : undefined
  }
  /** Keeps `document`, a check of `stored` made elsewhere, as this repository's own check. */
  protected keepCheckedDesign(id: string, stored: unknown, document: AnyDesign): void {
    if (this.designs) this.checked.set(id, keptDesignCheck(this.designs, id, stored, document))
  }
  private lazy(parsed: ParsedCollection): ParsedCollection {
    if (this.designs) {
      deferDesignBodies(parsed.collection, this.designs, () => this.checked)
    }
    return parsed
  }
  private async parseStored(
    designBodies = true,
    designs: 'all' | 'none' | readonly string[] = designBodies ? 'all' : 'none',
  ): Promise<ParsedCollection> {
    if (this.storage) await this.storage.ready
    if (!this.storage?.available) throw unavailableStorage()
    this.listen()
    countLibrary('reads')
    try {
      const stored = await this.storage.read({ designs })
      const key = storedKey(stored)
      const kept = this.kept
      if (
        kept &&
        key &&
        (kept.designBodies || !designBodies || !this.designs) &&
        sameStored(kept.key, key)
      )
        return copied(kept.parsed)
      countLibrary('parses')
      const parsed = span('library.parseCollection', () =>
        parseCollection(stored, this.designs, { checked: this.checked, designBodies }),
      )
      this.checked = parsed.checked
      this.unreadable = [...parsed.setAside.values()].map((entry) => entry.unreadable)
      this.kept = key ? { key, parsed, designBodies } : null
      return copied(parsed)
    } catch (error) {
      this.kept = null
      if (error instanceof PersistenceError) throw error
      throw unreadableStorage()
    }
  }
  /** Forgets the kept parse after this page's or another tab's writes; once. */
  private listen(): void {
    if (this.listening) return
    this.listening = true
    const forget = () => {
      this.kept = null
    }
    try {
      this.changes(forget)
      this.ownWrites?.changes(forget)
    } catch {
      // No change events here: nothing is lost, as every read compares what is stored.
    }
  }

  async rawBackup(): Promise<string | null> {
    if (!this.storage) return null
    await this.storage.ready
    return this.storage.raw().catch(() => null)
  }

  /**
   * One write under the writer lock: `change` edits the collection (and may read PDF bodies
   * through `writes`); then the PDF bodies the write saves go to the body store, and only then the
   * collection is written, with the entries its read set aside (`writes.setAside`). A refused body
   * write writes nothing to the collection. Bodies of deleted documents are removed after the
   * collection is written.
   */
  protected async mutate<T>(
    change: (collection: LibraryCollection, writes: PdfBodyWrites) => T | Promise<T>,
    options?: { designs?: 'all' | 'none' | readonly string[] },
  ): Promise<T> {
    if (this.storage) await this.storage.ready
    if (!this.writable || !this.storage || !this.locks)
      throw new PersistenceError(
        'unavailable',
        'Safe local saving is unavailable. Keep editing and download a backup.',
      )
    try {
      return await this.locks.request(STORAGE_KEY, async () => {
        const { collection, setAside } = this.lazy(
          await this.parseStored(false, options?.designs ?? 'none'),
        )
        const writes: PdfBodyWrites = { bodies: new Map(), removed: new Set(), setAside }
        const activeBefore = this.activeOf(collection)
        activeOps.delete(collection)
        const result = await change(collection, writes)
        storedDesignBodies(collection)
        await this.writeBodies(collection, writes)
        this.kept = null
        await this.storage!.write(withSetAside(collection, writes.setAside))
        countLibrary('writes')
        // The per-browser mark follows the last-open changes this write made.
        const ops = activeOps.get(collection)
        if (ops && this.lastOpen) {
          const active = ops.reduce(applyLastOpenOp, activeBefore)
          this.lastOpen.write(lastOpenMarkFor(active, lastOpenFields(collection)))
        }
        this.checked = checkedAfterWrite(collection, this.checked, this.designs)
        for (const id of writes.removed)
          if (!bodiedEntry(collection, id)) {
            await this.bodies.delete(id).catch(() => {})
            await this.bodies.deleteHistory(id).catch(() => 0)
            await this.bodies.deleteAgentChanges(id).catch(() => {})
          }
        // After the lock is released: a listener may write again.
        if (this.ownWrites) queueMicrotask(() => this.ownWrites?.post())
        return result
      })
    } catch (error) {
      if (error instanceof PersistenceError) throw error
      throw new PersistenceError(
        'unavailable',
        'Could not save locally. Your work is still available to download.',
      )
    }
  }

  /** Puts the bodies of `writes` that still have an entry with a body in the body store. */
  private async writeBodies(collection: LibraryCollection, writes: PdfBodyWrites): Promise<void> {
    const bodies = [...writes.bodies].filter(([id]) => bodiedEntry(collection, id))
    if (!bodies.length) return
    await this.bodies.ready
    if (this.bodies.available !== 'persistent')
      throw new PersistenceError('quota', PDF_BODY_SESSION_MESSAGE)
    for (const [id, document] of bodies) {
      try {
        await this.bodies.write(id, document.revisionId, JSON.stringify(document))
      } catch (error) {
        if (isQuotaError(error)) throw new PersistenceError('quota', PDF_BODY_QUOTA_MESSAGE)
        throw new PersistenceError(
          'unavailable',
          `Could not save the ${document.kind === 'pdf' ? 'PDF document' : kindLabel(document.kind)} locally. Your work is still available to download.`,
        )
      }
    }
  }

  /**
   * The whole stored PDF document of entry `id` at the revision its header names: one this write
   * saved (`held`) or read from the body store. A body the store no longer has is
   * `missing`; one that does not match its header is `invalid`. A new object.
   */
  private async pdfBody(
    id: string,
    header: StoredPdfDocument,
    held: ReadonlyMap<string, BodiedDocument>,
  ): Promise<StoredPdfDocument> {
    const inline = held.get(id)
    if (inline?.kind === 'pdf') return cloneJson(inline)
    let json: string | null
    try {
      json = await this.bodies.read(id, header.revisionId)
    } catch {
      throw new PersistenceError(
        'unavailable',
        'The PDF document could not be read from this browser’s storage.',
      )
    }
    if (json === null) throw new PersistenceError('missing', PDF_BODY_MISSING_MESSAGE)
    let value: unknown
    try {
      value = JSON.parse(json)
    } catch {
      value = null
    }
    if (
      !isPdfEntryHeader(value) ||
      value.documentId !== id ||
      value.revisionId !== header.revisionId
    )
      throw new PersistenceError(
        'invalid',
        'The stored PDF document does not match its library entry.',
      )
    return value
  }

  /**
   * Saves a PDF document: its header is checked and the rest is stored as it is (the PDF app has
   * validated it), the header in the collection and the whole document in the body store.
   * `baseRevisionId` is the revision this tab last read, null for a new document; another tab's
   * newer revision is a conflict, as for designs. A body the store refuses is `quota`, and then
   * nothing is written. `assetIds`: the other asset store files the document names
   * (`pdfDocumentAssetIds`), kept in the header only for the release scan.
   */
  async savePdf(
    document: unknown,
    baseRevisionId: string | null,
    makeActive = true,
    shouldWrite: () => boolean = () => true,
    assetIds?: readonly string[],
  ): Promise<void> {
    assertPdfHeader(document)
    const snapshot = cloneJson(document)
    const header = pdfEntryHeaderOf(snapshot)
    delete header.assetIds
    if (assetIds) {
      const others = [...new Set(assetIds)].filter((id) => id !== snapshot.source.assetId)
      if (others.length) header.assetIds = others
    }
    assertPdfHeader(header)
    await this.mutate((collection, writes) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'pdf')
        throw new PersistenceError('invalid', `This identity belongs to a stored ${other.kind}.`)
      const existing = pdfEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed this PDF. Reload or download your local version.',
        )
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'pdf',
        document: header,
        trashed: false,
      }
      writes.bodies.set(snapshot.documentId, snapshot)
      if (makeActive) setActive(collection, 'pdf', snapshot.documentId)
    })
  }

  /**
   * A stored PDF document outside Trash, whole (its body), header-checked, without marking it
   * open. Read without the writer lock: when another tab writes the document meanwhile, the read
   * is tried again with the newer header.
   */
  async readPdf(id: string): Promise<StoredPdfDocument> {
    countLibrary('readPdf')
    for (let attempt = 0; ; attempt++) {
      const { collection } = await this.parseStored(false, 'none')
      const entry = pdfEntry(collection, id)
      if (!entry || entry.trashed) throw new PersistenceError('missing', 'PDF is not available.')
      try {
        return await this.pdfBody(id, entry.document, NO_BODIES)
      } catch (error) {
        const moved =
          error instanceof PersistenceError &&
          error.code === 'missing' &&
          pdfEntry(await this.parse(false), id)?.document.revisionId !== entry.document.revisionId
        if (!moved || attempt >= 2) throw error
      }
    }
  }

  /** `readPdf`, and the PDF becomes the last open document (when storage is writable). */
  async openPdf(id: string): Promise<StoredPdfDocument> {
    await this.ready
    if (!this.writable) return this.readPdf(id)
    return this.mutate(async (collection, writes) => {
      const entry = pdfEntry(collection, id)
      if (!entry || entry.trashed) throw new PersistenceError('missing', 'PDF is not available.')
      const document = await this.pdfBody(id, entry.document, writes.bodies)
      setActive(collection, 'pdf', id)
      return document
    })
  }

  /**
   * The whole stored cost book or estimate of entry `id` at the revision its header names, from the
   * body store (or the bodies a write holds). A body the store no longer has is `missing`; one
   * that does not match its header is `invalid`. A new object, unvalidated beyond its header: the
   * Estimator reads it (`readEstimatorDocument` in `src/estimator`).
   */
  private async estimatorBody(
    id: string,
    header: StoredEstimatorDocument,
    held: ReadonlyMap<string, BodiedDocument>,
  ): Promise<StoredEstimatorDocument> {
    const noun = kindLabel(header.kind)
    const pending = held.get(id)
    if (pending && pending.kind === header.kind)
      return cloneJson(pending as StoredEstimatorDocument)
    let json: string | null
    try {
      json = await this.bodies.read(id, header.revisionId)
    } catch {
      throw new PersistenceError(
        'unavailable',
        `The ${noun} could not be read from this browser’s storage.`,
      )
    }
    if (json === null)
      throw new PersistenceError(
        'missing',
        `This browser no longer has the content of this ${noun}. Import a backup of it to restore it.`,
      )
    let value: unknown
    try {
      value = JSON.parse(json)
    } catch {
      value = null
    }
    if (
      !isEstimatorEntryHeader(value) ||
      value.kind !== header.kind ||
      value.documentId !== id ||
      value.revisionId !== header.revisionId
    )
      throw new PersistenceError('invalid', `The stored ${noun} does not match its library entry.`)
    return value
  }

  /**
   * Saves a cost book or an estimate as a PDF document is saved: its header is checked and the rest
   * stored as it is (the Estimator has validated it), the header in the collection and the whole
   * document in the body store. `baseRevisionId` is the revision this tab last read, null for a new
   * document; another tab's newer revision, or a document in Trash, is a conflict. `assetIds`: the
   * asset store files the document names (`estimatorAssetIds`), kept in the header only. Never the
   * last open document (`AppKind` is the design and PDF apps').
   */
  async saveEstimatorDocument(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
    assetIds?: readonly string[],
  ): Promise<void> {
    const errors = estimatorEntryHeaderErrors(document)
    if (errors.length) throw new PersistenceError('invalid', errors.join(' '))
    const snapshot = cloneJson(document as StoredEstimatorDocument)
    delete snapshot.assetIds
    // The Bids view's summary (CQ13) is header only, as `assetIds`: never in the body.
    const bid = snapshot.bid
    delete snapshot.bid
    delete snapshot.revisionOf
    delete snapshot.bookSummary
    delete snapshot.bookIds
    // SQ3 (`ES-5`): an estimate's history is kept in the history store, never in the body; the
    // saver hands a step's entries (an estimate's, a cost book's imports) in with the body so both
    // land in one write, before a cloud push of the revision reads them.
    const withHistory = snapshot as { history?: unknown }
    const history = withHistory.history
    delete withHistory.history
    if (history !== undefined && !Array.isArray(history))
      throw new PersistenceError('invalid', 'An estimate’s history must be a list.')
    const header = estimatorEntryHeaderOf(snapshot)
    if (assetIds?.length) header.assetIds = [...new Set(assetIds)]
    if (bid !== undefined) header.bid = bid
    const headerErrors = estimatorEntryHeaderErrors(header)
    if (headerErrors.length) throw new PersistenceError('invalid', headerErrors.join(' '))
    const noun = kindLabel(snapshot.kind)
    await this.mutate(async (collection, writes) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== snapshot.kind)
        throw new PersistenceError(
          'invalid',
          `This identity belongs to a stored ${kindLabel(other.kind)}.`,
        )
      const existing = estimatorEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          `Another tab changed this ${noun}. Reload or download your local version.`,
        )
      if (history?.length) await this.appendHistoryUnlocked(snapshot.documentId, history)
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: snapshot.kind,
        document: header,
        trashed: false,
      }
      writes.bodies.set(snapshot.documentId, snapshot)
    })
  }

  /**
   * The history of estimate `id` (`ES-5`), oldest first: what the history store keeps beside its
   * body. Entries are opaque here; the Estimator reads them. Empty when the estimate has none (or
   * the store cannot be read: the history is never needed to open it).
   */
  async readEstimateHistory(id: string): Promise<unknown[]> {
    await this.bodies.ready
    try {
      return await this.bodies.readHistory(id)
    } catch {
      throw new PersistenceError(
        'unavailable',
        'The estimate’s history could not be read from this browser’s storage.',
      )
    }
  }

  /**
   * Appends `entries` to the history of estimate `id` (the saver, after each save, L10); the number
   * appended (a batch appended before is skipped). Under the library's writer lock, so two tabs
   * append one after the other.
   */
  async appendEstimateHistory(id: string, entries: readonly unknown[]): Promise<number> {
    if (!entries.length) return 0
    if (!this.writable || !this.locks)
      throw new PersistenceError('unavailable', 'Safe local saving is unavailable.')
    return this.locks.request(STORAGE_KEY, () => this.appendHistoryUnlocked(id, entries))
  }

  /**
   * The entries of the history of estimate or cost book `id` the cloud does not have yet (headless
   * follow-up C): the sync step sends them with the revision it pushes, at most `max`, oldest
   * first; `upTo` is what `markHistoryPushed` records once the push succeeded.
   */
  async historyToPush(id: string, max: number): Promise<{ entries: unknown[]; upTo: number }> {
    await this.bodies.ready
    try {
      return await this.bodies.historyToPush(id, max)
    } catch {
      return { entries: [], upTo: 0 }
    }
  }

  /**
   * Records that the history of `id` up to `upTo` (ending with entry `last`) is in the cloud;
   * nothing when the history was cleared meanwhile. Under the writer lock, as appends are.
   */
  async markHistoryPushed(id: string, upTo: number, last: unknown): Promise<boolean> {
    if (!this.writable || !this.locks) return false
    return this.locks.request(STORAGE_KEY, async () => {
      await this.bodies.ready
      try {
        return await this.bodies.markHistoryPushed(id, upTo, last)
      } catch {
        return false
      }
    })
  }

  /** Deletes the history of estimate `id` (trimmed by the user only, SQ3); the entries deleted. */
  async clearEstimateHistory(id: string): Promise<number> {
    if (!this.writable || !this.locks)
      throw new PersistenceError('unavailable', 'Safe local saving is unavailable.')
    return this.locks.request(STORAGE_KEY, async () => {
      await this.bodies.ready
      try {
        return await this.bodies.deleteHistory(id)
      } catch {
        throw new PersistenceError('unavailable', 'Could not clear the estimate’s history.')
      }
    })
  }

  private async appendHistoryUnlocked(id: string, entries: readonly unknown[]): Promise<number> {
    await this.bodies.ready
    if (this.bodies.available !== 'persistent')
      throw new PersistenceError('quota', PDF_BODY_SESSION_MESSAGE)
    try {
      return await this.bodies.appendHistory(id, entries)
    } catch (error) {
      if (isQuotaError(error)) throw new PersistenceError('quota', PDF_BODY_QUOTA_MESSAGE)
      throw new PersistenceError(
        'unavailable',
        'Could not save the estimate’s history locally. Your work is still available to download.',
      )
    }
  }

  /**
   * What an agent changed in document `id` while no window had it open (`agent-changes.ts`): the
   * step log since the person last looked and the document before its first step, or null.
   */
  async readAgentChanges(id: string): Promise<AgentChanges | null> {
    await this.bodies.ready
    try {
      return readAgentChangesValue(await this.bodies.readAgentChanges(id))
    } catch {
      return null
    }
  }

  /**
   * Adds saved steps to the agent changes of document `id` (`appendAgentChanges`), or ends a burst
   * (`end`); the record as written. Under the writer lock, so two runs append one after the other.
   */
  async recordAgentChanges(
    id: string,
    change: AgentChangesUpdate | { end: { startedAt: string; endedAt: string } },
  ): Promise<AgentChanges | null> {
    if (!this.writable || !this.locks)
      throw new PersistenceError('unavailable', 'Safe local saving is unavailable.')
    return this.locks.request(STORAGE_KEY, async () => {
      await this.bodies.ready
      if (this.bodies.available !== 'persistent')
        throw new PersistenceError('quota', PDF_BODY_SESSION_MESSAGE)
      const existing = readAgentChangesValue(await this.bodies.readAgentChanges(id))
      const next =
        'end' in change
          ? existing && endAgentBurst(existing, change.end.startedAt, change.end.endedAt)
          : appendAgentChanges(existing, change)
      if (!next) return null
      try {
        await this.bodies.writeAgentChanges(id, next)
      } catch (error) {
        if (isQuotaError(error)) throw new PersistenceError('quota', PDF_BODY_QUOTA_MESSAGE)
        throw new PersistenceError('unavailable', 'Could not keep what the agent changed.')
      }
      return next
    })
  }

  /** Forgets what an agent changed in document `id` (seen, or restored). */
  async clearAgentChanges(id: string): Promise<void> {
    if (!this.writable || !this.locks)
      throw new PersistenceError('unavailable', 'Safe local saving is unavailable.')
    await this.locks.request(STORAGE_KEY, async () => {
      await this.bodies.ready
      await this.bodies.deleteAgentChanges(id).catch(() => {})
    })
  }

  /**
   * A stored cost book or estimate of `kind` outside Trash, whole (its body), header-checked. Read
   * without the writer lock: when another tab writes the document meanwhile, the read is tried
   * again with the newer header.
   */
  async readEstimatorDocument(
    kind: EstimatorEntryKind,
    id: string,
  ): Promise<StoredEstimatorDocument> {
    for (let attempt = 0; ; attempt++) {
      const { collection } = await this.parseStored(false, 'none')
      const entry = estimatorEntry(collection, id)
      if (!entry || entry.kind !== kind || entry.trashed)
        throw new PersistenceError(
          'missing',
          `${kind === 'estimate' ? 'Estimate' : 'Cost book'} is not available.`,
        )
      try {
        return await this.estimatorBody(id, entry.document, NO_BODIES)
      } catch (error) {
        const moved =
          error instanceof PersistenceError &&
          error.code === 'missing' &&
          estimatorEntry(await this.parse(false), id)?.document.revisionId !==
            entry.document.revisionId
        if (!moved || attempt >= 2) throw error
      }
    }
  }

  /**
   * Close (File › Close Design, the PDF app's Close): `id`, of either kind, is no longer the last
   * open document, so the next start does not reopen it. The document itself is unchanged.
   */
  async forgetOpen(id: string): Promise<void> {
    await this.ready
    if (!this.writable) return
    const store = this.lastOpen
    if (store) {
      // Only the per-browser mark names it (a tab switched to since the collection was written):
      // the mark forgets it, the library is not written.
      const collection = await this.parse(false)
      const stored = lastOpenFields(collection)
      if (stored.design !== id && stored.pdf !== id) {
        const active = this.activeOf(collection)
        if (active.design === id || active.pdf === id)
          store.write(
            lastOpenMarkFor(applyLastOpenOp(active, { op: 'forget', id, clearKind: true }), stored),
          )
        return
      }
    }
    await this.mutate((collection) => {
      const kind =
        collection.activeDesignId === id ? 'design' : collection.activePdfId === id ? 'pdf' : null
      if (!kind) return
      if (collection.activeDesignId === id) collection.activeDesignId = null
      if (collection.activePdfId === id) collection.activePdfId = null
      if (collection.activeKind === kind) collection.activeKind = null
      noteActive(collection, { op: 'forget', id, clearKind: true })
    })
  }

  /**
   * The user is in document `id` (the PDF app's active tab): the last open document of its kind, so
   * `/` and the app switcher go back to it. With a per-browser store (`LastOpenStore`; the browser
   * and desktop platforms) the library is read, not written; without one (tests, headless runners)
   * the collection is written, as `openPdf` did. A document missing, in Trash or of another kind is
   * refused (`missing`).
   */
  async markLastOpen(kind: AppKind, id: string): Promise<void> {
    await this.ready
    if (!this.writable) return
    const listed = (collection: LibraryCollection) => {
      const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
      if (!entry || entry.kind !== kind || entry.trashed)
        throw new PersistenceError(
          'missing',
          `${kind === 'pdf' ? 'PDF' : 'Design'} is not available.`,
        )
    }
    const store = this.lastOpen
    if (!store) {
      await this.mutate((collection) => {
        listed(collection)
        setActive(collection, kind, id)
      })
      return
    }
    const collection = await this.parse(false)
    listed(collection)
    store.write(
      lastOpenMarkFor(
        applyLastOpenOp(this.activeOf(collection), { op: 'open', kind, id }),
        lastOpenFields(collection),
      ),
    )
  }

  /**
   * The last open documents: the per-browser mark while it holds over the collection's fields
   * and names documents listed outside Trash, else the collection's fields (a library written
   * before `ASW-2`, or a write since that set them).
   */
  private activeOf(collection: LibraryCollection): LastOpenFields {
    const stored = lastOpenFields(collection)
    if (!this.lastOpen) return stored
    const active = effectiveLastOpen(stored, this.lastOpen.read())
    const listed = (id: string | null, kind: AppKind) =>
      !id ||
      (Object.hasOwn(collection.documents, id) &&
        collection.documents[id].kind === kind &&
        !collection.documents[id].trashed)
    return listed(active.design, 'design') && listed(active.pdf, 'pdf') ? active : stored
  }

  /**
   * Saves a set (PDF-5 plan): validated in full (`readProjectDocument`; a set of a newer version is
   * refused) and stored whole in the collection. `baseRevisionId` is the revision this tab last
   * read, null for a new set; another tab's newer revision, or a set in Trash, is a conflict. A set
   * is never the last open document. Members are not checked against the library: a member may be
   * missing (deleted, or on desktop not opened yet). An organization set refuses a new member the
   * library holds outside its organization (owner decision 5 of October 15, `set-membership.ts`);
   * members it already had are not checked again. Returns the set as stored.
   */
  async saveProject(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
  ): Promise<ProjectDocument> {
    const read = readProjectDocument(document)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
    const snapshot = read.document
    await this.joinProject(snapshot, baseRevisionId)
    await this.mutate((collection) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'project')
        throw new PersistenceError('invalid', `This identity belongs to a stored ${other.kind}.`)
      const existing = projectEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed this project. Reload or download your local version.',
        )
      const refusal = newMembersRefusal(collection, existing, snapshot)
      if (refusal) throw new PersistenceError('invalid', refusal)
      // One home: a document added while another project is its home joins as a reference; a
      // reference made a home member while it has one is refused.
      const conflicts = new Set(secondHomes(collection, snapshot))
      if (conflicts.size) {
        const before = new Map(existing?.document.members.map((m) => [m.documentId, m]) ?? [])
        const notes: ProjectReferenceNote[] = []
        for (const member of snapshot.members) {
          if (!conflicts.has(member.documentId)) continue
          const home = homeProjectOf(collection, member.documentId, snapshot.documentId)
          if (before.has(member.documentId))
            throw new PersistenceError(
              'invalid',
              `${member.fileName || 'This document'} belongs to ${home?.name || 'another project'}: a document has one home project.`,
            )
          member.role = 'reference'
          notes.push({
            documentId: member.documentId,
            name: member.fileName,
            home: home?.name ?? '',
          })
        }
        referenceNotes.set(snapshot, notes)
      }
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'project',
        document: snapshot,
        trashed: false,
      }
    })
    const saved = structuredClone(snapshot)
    const notes = referenceNotes.get(snapshot)
    if (notes) referenceNotes.set(saved, notes)
    return saved
  }

  /** What joins a workspace project moves first, whoever saves it (PW10); see `setProjectJoin`. */
  private projectJoin: ProjectJoinHook | null = null

  /**
   * The cloud lends what moves documents joining a workspace project to its workspace (PW10): every
   * way of adding one ends in `saveProject`. Returns the unlend.
   */
  setProjectJoin(hook: ProjectJoinHook): () => void {
    this.projectJoin = hook
    return () => {
      if (this.projectJoin === hook) this.projectJoin = null
    }
  }

  /** Moves what `next` adds to its workspace; a refusal refuses the save, as `invalid`. */
  private async joinProject(next: ProjectDocument, baseRevisionId: string | null): Promise<void> {
    if (!this.projectJoin || baseRevisionId === null) return
    const existing = projectEntry(await this.parse(false), next.documentId)
    // A stale save stops at its conflict, with nothing moved.
    if (!existing?.cloud || existing.trashed || existing.document.revisionId !== baseRevisionId)
      return
    try {
      await this.projectJoin(next, existing.document, existing.cloud.orgId)
    } catch (error) {
      if (error instanceof PersistenceError) throw error
      throw new PersistenceError(
        'invalid',
        error instanceof Error && error.message
          ? error.message
          : 'The document could not be moved to the project’s workspace.',
      )
    }
  }

  /**
   * A new set named `name` with `members` (none by default), saved; returns it. Its guide list
   * starts from the default guide of each discipline: those of workspace `options.guidesOrgId` when
   * given, else the library's with this device's first (`newProjectGuideState`).
   */
  async createProject(
    name: string,
    members: readonly ProjectMember[] = [],
    options: { guidesOrgId?: string | null } = {},
  ): Promise<ProjectDocument> {
    const guides: PlacedGuide[] = []
    for (const entry of Object.values((await this.parse(false)).documents))
      if (entry.kind === 'guide' && !entry.trashed)
        guides.push({ guide: entry.document, orgId: entry.cloud?.orgId ?? null })
    const project = createProjectDocument({ name, members })
    project.guides = newProjectGuideState(guides, options.guidesOrgId ?? null)
    return this.saveProject(project, null)
  }

  /** A stored set outside Trash, validated; a new object. */
  async readProject(id: string): Promise<ProjectDocument> {
    countLibrary('readProject')
    const entry = projectEntry(await this.parse(false), id)
    if (!entry || entry.trashed) throw new PersistenceError('missing', 'Project is not available.')
    return structuredClone(entry.document)
  }

  /**
   * The sets outside Trash, as the library lists them; `archived`: archived sets left out
   * (`exclude`, the default), listed too (`include`) or the only ones (`only`).
   */
  async listProjects(options: ListProjectsOptions = {}): Promise<LibraryEntry[]> {
    const archived = options.archived ?? 'exclude'
    return Object.entries((await this.parse(false)).documents)
      .filter(
        ([, entry]) =>
          entry.kind === 'project' &&
          !entry.trashed &&
          (archived === 'include' || !!entry.archived === (archived === 'only')),
      )
      .map(([id, entry]) => libraryRow(id, entry))
  }

  /**
   * The projects outside Trash that list `documentId` as a member: its home and the projects that
   * reference it (`reference: true`). Archived projects are left out: the choice of a document's
   * project, the drawing index, the checklist and Sources never take them.
   */
  async projectsContaining(documentId: string): Promise<ProjectContaining[]> {
    return Object.entries((await this.parse(false)).documents).flatMap(([id, entry]) => {
      if (entry.kind !== 'project' || entry.trashed || entry.archived) return []
      const member = entry.document.members.find((item) => item.documentId === documentId)
      if (!member) return []
      return [
        {
          ...libraryRow(id, entry),
          ...(member.role === 'reference' && { reference: true as const }),
        },
      ]
    })
  }

  /**
   * Archives set `id` or brings it back. The set itself does not change: no new revision, so no
   * conflict with a tab editing it; a set in Trash keeps the flag.
   */
  async archiveProject(id: string, archived: boolean): Promise<void> {
    await this.mutate((collection) => {
      const entry = projectEntry(collection, id)
      if (!entry) throw new PersistenceError('missing', 'Project is not available.')
      if (archived) entry.archived = true
      else delete entry.archived
    })
  }

  /**
   * Saves a PDF template: its envelope is checked here and the sections are stored as they are (the
   * PDF app has validated them, `src/pdf/template/model.ts`). `baseRevisionId` is the revision this
   * tab last read, null for a new template; another tab's newer revision, or a template in Trash,
   * is a conflict. A template is never the last open document. Returns the template as stored.
   */
  async saveTemplate(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
  ): Promise<StoredTemplateDocument> {
    const snapshot = checkedTemplate(document)
    await this.mutate((collection) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'template')
        throw new PersistenceError('invalid', `This identity belongs to a stored ${other.kind}.`)
      const existing = templateEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed this template. Reload or download your local version.',
        )
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'template',
        document: snapshot,
        trashed: false,
        ...(existing?.defaultForNewPdfs && { defaultForNewPdfs: true as const }),
      }
    })
    return structuredClone(snapshot)
  }

  /**
   * New templates added in one write (the move of the Tool Chest's condition templates, an
   * `.auxxtools` file of version 2): each envelope is checked first and nothing is written when
   * one is refused; an id the library already has is refused. `defaultId`, when one of them, becomes
   * the default for new PDFs. Returns them as stored.
   */
  async addTemplates(
    documents: readonly unknown[],
    defaultId: string | null = null,
  ): Promise<StoredTemplateDocument[]> {
    const snapshots = documents.map(checkedTemplate)
    if (new Set(snapshots.map((document) => document.documentId)).size !== snapshots.length)
      throw new PersistenceError('invalid', 'Two templates have the same identity.')
    if (!snapshots.length) return []
    await this.mutate((collection) => {
      for (const snapshot of snapshots)
        if (anyEntry(collection, snapshot.documentId))
          throw new PersistenceError('conflict', 'A document with this identity is stored.')
      const makeDefault = snapshots.some((document) => document.documentId === defaultId)
      if (makeDefault) clearDefaultTemplate(collection)
      for (const snapshot of snapshots)
        collection.documents[snapshot.documentId] = {
          kind: 'template',
          document: snapshot,
          trashed: false,
          ...(makeDefault &&
            snapshot.documentId === defaultId && { defaultForNewPdfs: true as const }),
        }
    })
    return structuredClone(snapshots)
  }

  /** A stored template outside Trash (its envelope checked); a new object. */
  async readTemplate(id: string): Promise<StoredTemplateDocument> {
    const entry = templateEntry(await this.parse(false), id)
    if (!entry || entry.trashed) throw new PersistenceError('missing', 'Template is not available.')
    return structuredClone(entry.document)
  }

  /**
   * Saves a company takeoff guide: validated as a whole (`readGuideDocument`) and stored whole in
   * its entry, as a template. `baseRevisionId` is the revision this tab last read, null for a new
   * guide; another tab's newer revision, or a guide in Trash, is a conflict. Never the last open
   * document. Returns the guide as stored.
   */
  async saveGuide(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
  ): Promise<GuideDocument> {
    const snapshot = checkedGuide(document)
    await this.mutate((collection) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'guide')
        throw new PersistenceError(
          'invalid',
          `This identity belongs to a stored ${kindLabel(other.kind)}.`,
        )
      const existing = guideEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed this guide. Reload or download your local version.',
        )
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'guide',
        document: snapshot,
        trashed: false,
      }
    })
    return structuredClone(snapshot)
  }

  /**
   * Saves a detail board: validated as a whole (`readBoardDocument`) and stored whole in its entry,
   * as a guide. `baseRevisionId` is the revision this tab last read, null for a new board; another
   * tab's newer revision, or a board in Trash, is a conflict. Never the last open document. Returns
   * the board as stored.
   */
  async saveBoard(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
  ): Promise<BoardDocument> {
    const snapshot = checkedBoard(document)
    await this.mutate((collection) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'board')
        throw new PersistenceError(
          'invalid',
          `This identity belongs to a stored ${kindLabel(other.kind)}.`,
        )
      const existing = boardEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed this board. Reload or download your local version.',
        )
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'board',
        document: snapshot,
        trashed: false,
      }
    })
    return structuredClone(snapshot)
  }

  /** Whether `id` is a detail board of the library (in Trash or not); the routes ask it. */
  async isBoard(id: string): Promise<boolean> {
    return boardEntry(await this.parse(false), id) !== undefined
  }

  /** A stored board outside Trash (validated); a new object. */
  async readBoard(id: string): Promise<BoardDocument> {
    const entry = boardEntry(await this.parse(false), id)
    if (!entry || entry.trashed) throw new PersistenceError('missing', 'Board is not available.')
    return structuredClone(entry.document)
  }

  /**
   * Saves a Company directory: validated as a whole (`readDirectoryDocument`) and stored whole in
   * its entry, as a guide. `baseRevisionId` is the revision this tab last read, null for a new
   * directory; another tab's newer revision, or a directory in Trash, is a conflict. Never the last
   * open document. Returns the directory as stored. One per library: `companyDirectory`
   * (`src/directory/library.ts`) reads the first.
   */
  async saveDirectory(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite: () => boolean = () => true,
  ): Promise<CompanyDirectoryDocument> {
    const snapshot = checkedDirectory(document)
    await this.mutate((collection) => {
      if (!shouldWrite()) throw new PersistenceError('cancelled', 'Pending save was canceled.')
      const other = anyEntry(collection, snapshot.documentId)
      if (other && other.kind !== 'directory')
        throw new PersistenceError(
          'invalid',
          `This identity belongs to a stored ${kindLabel(other.kind)}.`,
        )
      const existing = directoryEntry(collection, snapshot.documentId)
      if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
        throw new PersistenceError(
          'conflict',
          'Another tab changed the company directory. Reload or download your local version.',
        )
      collection.documents[snapshot.documentId] = {
        ...placeOf(existing),
        kind: 'directory',
        document: snapshot,
        trashed: false,
      }
    })
    return structuredClone(snapshot)
  }

  /** A stored company directory outside Trash (validated); a new object. */
  async readDirectory(id: string): Promise<CompanyDirectoryDocument> {
    const entry = directoryEntry(await this.parse(false), id)
    if (!entry || entry.trashed)
      throw new PersistenceError('missing', 'The company directory is not available.')
    return structuredClone(entry.document)
  }

  /**
   * The company directories outside Trash, an organization's working copy first (signed in, the
   * organization's directory is the one `companyDirectory` reads), then in library order (one per
   * library).
   */
  async readDirectories(orgId?: string | null): Promise<CompanyDirectoryDocument[]> {
    const linked: { document: CompanyDirectoryDocument; orgId: string }[] = []
    const local: CompanyDirectoryDocument[] = []
    for (const entry of Object.values((await this.parse(false)).documents))
      if (entry.kind === 'directory' && !entry.trashed) {
        const document = structuredClone(entry.document)
        if (entry.cloud) linked.push({ document, orgId: entry.cloud.orgId })
        else local.push(document)
      }
    // Asked for no workspace: the session's first, not whichever the library happens to list first.
    const order = [...(orgId ? [orgId] : []), ...this.directoryOrder]
    const rank = (id: string) => {
      const at = order.indexOf(id)
      return at < 0 ? order.length : at
    }
    linked.sort((a, b) => rank(a.orgId) - rank(b.orgId))
    return [...linked.map(({ document }) => document), ...local]
  }

  /** The session's workspaces, in order: `readDirectories`' order among several (PW21). */
  private directoryOrder: readonly string[] = []

  /** The cloud names the session's workspaces, the first the one whose directory is the default. */
  setDirectoryOrder(orgIds: readonly string[]): void {
    this.directoryOrder = [...orgIds]
  }

  /** A stored guide outside Trash (validated); a new object. */
  async readGuide(id: string): Promise<GuideDocument> {
    const entry = guideEntry(await this.parse(false), id)
    if (!entry || entry.trashed) throw new PersistenceError('missing', 'Guide is not available.')
    return structuredClone(entry.document)
  }

  /**
   * The guides outside Trash, in library order; with `discipline`, only that discipline's (the
   * takeoff reads the company guide of each discipline it covers).
   */
  async readGuides(discipline?: string): Promise<GuideDocument[]> {
    const guides: GuideDocument[] = []
    for (const entry of Object.values((await this.parse(false)).documents))
      if (
        entry.kind === 'guide' &&
        !entry.trashed &&
        (discipline === undefined || entry.document.discipline === discipline)
      )
        guides.push(structuredClone(entry.document))
    return guides
  }

  /** The templates outside Trash, in library order, and the default for new PDFs. */
  async readTemplates(): Promise<LibraryTemplates> {
    const templates: StoredTemplateDocument[] = []
    let defaultId: string | null = null
    for (const [id, entry] of Object.entries((await this.parse(false)).documents)) {
      if (entry.kind !== 'template' || entry.trashed) continue
      templates.push(structuredClone(entry.document))
      if (entry.defaultForNewPdfs) defaultId = id
    }
    return { templates, defaultId }
  }

  /**
   * A copy of template `id` under a new id and revision, named `name` (default: “<name> copy”),
   * listed in the same folder; never the default. Returns the copy.
   */
  async duplicateTemplate(id: string, name?: string): Promise<StoredTemplateDocument> {
    return this.mutate((collection) => {
      const entry = templateEntry(collection, id)
      if (!entry || entry.trashed)
        throw new PersistenceError('missing', 'Template is not available.')
      const copy = checkedTemplate({
        ...structuredClone(entry.document),
        documentId: globalThis.crypto.randomUUID(),
        name: name?.trim() || `${entry.document.name} copy`,
        revisionId: globalThis.crypto.randomUUID(),
        parentRevisionId: null,
        modifiedAt: new Date().toISOString(),
      })
      collection.documents[copy.documentId] = {
        ...folderOf(entry),
        kind: 'template',
        document: copy,
        trashed: false,
      }
      return structuredClone(copy)
    })
  }

  /**
   * Marks template `id` the default for new PDFs (the one before stops being it), or none (null).
   * The template itself does not change: no new revision.
   */
  async setDefaultTemplate(id: string | null): Promise<void> {
    await this.mutate((collection) => {
      if (id !== null) {
        const entry = templateEntry(collection, id)
        if (!entry || entry.trashed)
          throw new PersistenceError('missing', 'Template is not available.')
      }
      clearDefaultTemplate(collection)
      const entry = id === null ? undefined : templateEntry(collection, id)
      if (entry) entry.defaultForNewPdfs = true
    })
  }

  /** Moves a document of any kind to Trash; a PDF document keeps its body until deleted. */
  async trash(id: string, baseRevisionId: string): Promise<void> {
    await this.mutate((collection) => {
      const entry = anyEntry(collection, id)
      if (!entry) throw new PersistenceError('missing', 'Design is not available.')
      if (revisionOf(entry) !== baseRevisionId)
        throw new PersistenceError('conflict', `Another tab changed this ${kindLabel(entry.kind)}.`)
      entry.trashed = true
      if (entry.kind === 'template') delete entry.defaultForNewPdfs
      forgetActive(collection, id)
    })
  }

  /**
   * Renames a document of either kind and returns its new library row. A PDF document is renamed
   * in its body and its header as one new revision.
   */
  async renameDocument(id: string, name: string, baseRevisionId: string): Promise<LibraryEntry> {
    return this.mutate(
      async (collection, writes) => {
        const entry = anyEntry(collection, id)
        if (!entry) throw new PersistenceError('missing', 'Document is not available.')
        if (entry.kind === 'pdf') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed this PDF.')
          const next = renamedPdf(await this.pdfBody(id, entry.document, writes.bodies), name)
          writes.bodies.set(id, next)
          const assetIds = entry.document.assetIds
          entry.document = pdfEntryHeaderOf(next)
          if (assetIds) entry.document.assetIds = assetIds
        } else if (isEstimatorEntryKind(entry.kind)) {
          const stored = entry as Extract<StoredEntry, { kind: EstimatorEntryKind }>
          const noun = kindLabel(entry.kind)
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', `Another tab changed this ${noun}.`)
          if (!name.trim())
            throw new PersistenceError('invalid', `${capitalized(aNoun(noun))} needs a name.`)
          const next = await this.estimatorBody(id, stored.document, writes.bodies)
          next.name = name.trim()
          next.revisionId = globalThis.crypto.randomUUID()
          next.modifiedAt = new Date().toISOString()
          writes.bodies.set(id, next)
          const { assetIds, bid } = stored.document
          stored.document = estimatorEntryHeaderOf(next)
          if (assetIds) stored.document.assetIds = assetIds
          if (bid !== undefined) stored.document.bid = bid
        } else if (entry.kind === 'project') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed this project.')
          entry.document = renamedSet(entry.document, name)
        } else if (entry.kind === 'template') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed this template.')
          if (!name.trim()) throw new PersistenceError('invalid', 'A template needs a name.')
          entry.document = renamedTemplate(entry.document, name)
        } else if (entry.kind === 'board') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed this board.')
          if (!name.trim()) throw new PersistenceError('invalid', 'A board needs a name.')
          entry.document = reviseBoardDocument(entry.document, (draft) => {
            draft.name = name.trim()
          })
        } else if (entry.kind === 'directory') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed the company directory.')
          if (!name.trim())
            throw new PersistenceError('invalid', 'A company directory needs a name.')
          entry.document = reviseDirectoryDocument(entry.document, (draft) => {
            draft.name = name.trim()
          })
        } else if (entry.kind === 'guide') {
          if (revisionOf(entry) !== baseRevisionId)
            throw new PersistenceError('conflict', 'Another tab changed this guide.')
          if (!name.trim()) throw new PersistenceError('invalid', 'A guide needs a name.')
          entry.document = reviseGuideDocument(entry.document, (draft) => {
            draft.name = name.trim()
          })
        } else this.renamed(entry, name, baseRevisionId)
        return libraryRow(id, entry)
      },
      { designs: [id] },
    )
  }

  /** The library's folders, in their order. */
  async listFolders(): Promise<LibraryFolder[]> {
    return (await this.parse(false)).folders ?? []
  }

  /** A new folder at the end of the list; its name is trimmed and may repeat another's. */
  async createFolder(name: string): Promise<LibraryFolder> {
    if (!isNonBlankText(name)) throw new PersistenceError('invalid', 'A folder needs a name.')
    return this.mutate((collection) => {
      const folder = { id: globalThis.crypto.randomUUID(), name: name.trim() }
      collection.folders = [...(collection.folders ?? []), folder]
      return folder
    })
  }

  async renameFolder(id: string, name: string): Promise<void> {
    if (!isNonBlankText(name)) throw new PersistenceError('invalid', 'A folder needs a name.')
    await this.mutate((collection) => {
      const folder = collection.folders?.find((folder) => folder.id === id)
      if (!folder) throw new PersistenceError('missing', 'Folder is not available.')
      folder.name = name.trim()
    })
  }

  /** Deletes a folder; its documents, those in Trash included, go to the top of the library. */
  async deleteFolder(id: string): Promise<void> {
    await this.mutate((collection) => {
      if (!collection.folders?.some((folder) => folder.id === id))
        throw new PersistenceError('missing', 'Folder is not available.')
      const folders = collection.folders.filter((folder) => folder.id !== id)
      if (folders.length) collection.folders = folders
      else delete collection.folders
      for (const entry of Object.values(collection.documents))
        if (entry.folderId === id) delete entry.folderId
    })
  }

  /**
   * Lists the documents `ids` in the folder `folderId`, or at the top of the library (null). The
   * documents themselves do not change: no new revision, so no conflict with a tab editing one.
   */
  async moveToFolder(ids: readonly string[], folderId: string | null): Promise<void> {
    await this.mutate((collection) => {
      if (folderId !== null && !collection.folders?.some((folder) => folder.id === folderId))
        throw new PersistenceError('missing', 'Folder is not available.')
      for (const id of ids) {
        const entry = anyEntry(collection, id)
        if (!entry) throw new PersistenceError('missing', 'Document is not available.')
        if (folderId === null) delete entry.folderId
        else entry.folderId = folderId
      }
    })
  }

  /**
   * Sets the cloud link of entry `id`: `link` after a push the server confirmed or a Move to
   * organization, null to make the entry a local document again. Only when the entry's link is
   * still `previous` (null: the entry has none), and never back to an older server revision of the
   * same cloud document; returns whether it was set. The document does not change: no new revision,
   * no conflict with a tab editing it.
   */
  async linkCloud(
    id: string,
    link: CloudLink | null,
    previous: CloudLink | null,
  ): Promise<boolean> {
    if (link !== null && !isCloudLink(link))
      throw new PersistenceError('invalid', 'Invalid cloud link.')
    return this.mutate((collection) => {
      const entry = anyEntry(collection, id)
      if (!entry) throw new PersistenceError('missing', 'Document is not available.')
      const current = entry.cloud ?? null
      if ((current?.orgId ?? null) !== (previous?.orgId ?? null)) return false
      if ((current?.documentId ?? null) !== (previous?.documentId ?? null)) return false
      if (link === null) {
        delete entry.cloud
        return true
      }
      if (current && current.documentId === link.documentId && current.revision > link.revision)
        return false
      entry.cloud = structuredClone(link)
      return true
    })
  }

  /**
   * Stores a cloud document's revision as the working copy of `cloud` (opening a cloud document,
   * Reload of a cloud conflict): `document` is the revision's body as the library stores the kind
   * (a whole design, validated and upgraded through the design codec; a whole PDF document, its
   * header checked, with `blobs` its files; a set; a template; a guide, directory or board, whole). Its id is the document's own. An
   * entry of that id that is not a working copy of the same cloud document is refused. An existing
   * working copy is replaced only with `force`, or when it has no changes waiting for a push and is
   * older than `cloud.revision`; returns whether the copy was written. Never the last open document;
   * a working copy is listed at the top of the library.
   */
  async storeCloudCopy(input: {
    kind: DocumentKind
    document: unknown
    cloud: CloudLink
    blobs?: readonly string[]
    force?: boolean
  }): Promise<{ id: string; stored: boolean }> {
    const { kind, cloud, force = false } = input
    if (!isCloudLink(cloud)) throw new PersistenceError('invalid', 'Invalid cloud link.')
    const value = cloneJson(input.document) as Record<string, unknown>
    if (!plainObject(value)) throw new PersistenceError('invalid', 'Invalid cloud document.')
    const id = kind === 'design' ? value.designId : value.documentId
    if (!isSafeId(id)) throw new PersistenceError('invalid', 'The cloud document has no valid id.')
    const name = typeof value.name === 'string' ? value.name : id
    let stored: StoredEntry
    let body: BodiedDocument | null = null
    if (kind === 'design') {
      if (!this.designs)
        throw new PersistenceError('invalid', 'Designs are stored through the design library.')
      stored = {
        kind,
        document: this.designs.parse(id, value, false, name),
        trashed: false,
        cloud: structuredClone(cloud),
      }
    } else if (kind === 'pdf') {
      assertPdfHeader(value)
      // A revision of a schema this build cannot read is refused, as a read would set it aside
      // (SU12): stored, it came back on every load as a "can't be opened" notice (PW1 homes).
      const unsupported = pdfSchemaUnsupportedReason(value.pdfSchemaVersion)
      if (unsupported)
        throw new PersistenceError(
          'unsupported',
          `This PDF was saved by ${unsupported === 'older' ? 'an older' : 'a newer'} version of the app and can't be opened here.`,
        )
      body = value
      const header = pdfEntryHeaderOf(value)
      delete header.assetIds
      const others = [...new Set(input.blobs ?? [])].filter((blob) => blob !== value.source.assetId)
      if (others.length) header.assetIds = others
      assertPdfHeader(header)
      stored = { kind, document: header, trashed: false, cloud: structuredClone(cloud) }
    } else if (kind === 'project') {
      const read = readProjectDocument(value)
      if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
      stored = { kind, document: read.document, trashed: false, cloud: structuredClone(cloud) }
    } else if (isEstimatorEntryKind(kind)) {
      const errors = estimatorEntryHeaderErrors(value)
      if (errors.length || value.kind !== kind)
        throw new PersistenceError('invalid', errors.join(' ') || `Not ${aNoun(kindLabel(kind))}.`)
      const document = value as StoredEstimatorDocument
      delete document.assetIds
      const bid = document.bid
      delete document.bid
      delete document.revisionOf
      delete document.bookSummary
      delete document.bookIds
      body = document
      const header = estimatorEntryHeaderOf(document)
      if (bid !== undefined) header.bid = bid
      if (input.blobs?.length) header.assetIds = [...new Set(input.blobs)]
      stored = { kind, document: header, trashed: false, cloud: structuredClone(cloud) }
    } else if (kind === 'guide')
      stored = {
        kind,
        document: checkedGuide(value),
        trashed: false,
        cloud: structuredClone(cloud),
      }
    else if (kind === 'directory')
      stored = {
        kind,
        document: checkedDirectory(value),
        trashed: false,
        cloud: structuredClone(cloud),
      }
    // A detail board is stored whole, as a guide.
    else if (kind === 'board')
      stored = {
        kind,
        document: checkedBoard(value),
        trashed: false,
        cloud: structuredClone(cloud),
      }
    else
      stored = {
        kind,
        document: checkedTemplate(value),
        trashed: false,
        cloud: structuredClone(cloud),
      }
    return this.mutate((collection, writes) => {
      const existing = anyEntry(collection, id)
      if (existing) {
        if (
          existing.kind !== kind ||
          existing.cloud?.documentId !== cloud.documentId ||
          existing.cloud.orgId !== cloud.orgId
        )
          throw new PersistenceError(
            'conflict',
            `Your library already has a ${kindLabel(existing.kind)} with this identity that is not this cloud document.`,
          )
        const pending = revisionOf(existing) !== existing.cloud.revisionId
        if (!force && (pending || existing.cloud.revision >= cloud.revision))
          return { id, stored: false }
      }
      // A set's archived flag is the library's, not the cloud revision's: kept.
      collection.documents[id] = existing?.archived ? { ...stored, archived: true } : stored
      if (body) writes.bodies.set(id, body)
      return { id, stored: true }
    })
  }

  /** Restores a document of either kind from Trash. */
  async restore(id: string): Promise<void> {
    await this.mutate((collection) => {
      const entry = anyEntry(collection, id)
      if (!entry) throw new PersistenceError('missing', 'Design is not available.')
      entry.trashed = false
    })
  }

  /**
   * Runs `task` with every stored document of both kinds, those in Trash included, under the
   * writer lock and without writing: no tab saves or deletes a document while it runs (the asset
   * store's release scan). A PDF document is its header. A design is as stored, unchecked, an older
   * supported schema too (LDU): the scans read only the files it names, which no upgrade step
   * moves (a step that does must make `assetIdsOf` read the older place too). Refused like a write
   * when the storage or the lock is missing or the documents are unreadable.
   */
  async withStoredDocuments<T>(task: (entries: StoredEntry[]) => Promise<T>): Promise<T> {
    if (this.storage) await this.storage.ready
    if (!this.writable || !this.locks)
      throw new PersistenceError('unavailable', 'Safe local saving is unavailable.')
    return this.locks.request(STORAGE_KEY, async () => {
      const { collection, setAside } = await this.parseStored(false, 'all')
      // An entry set aside is kept, so the files it names are too (SU12) until it is deleted.
      const kept = [...setAside.values()].flatMap(({ stored }) =>
        heldBySetAside(stored) ? [stored] : [],
      )
      return task([...Object.values(collection.documents), ...kept])
    })
  }

  /**
   * Deletes stored entries this build cannot open, for good, in one write under the writer lock: an
   * entry its read set aside, or a design (one whose body fails its check is listed and fails when
   * opened). Its body (a PDF document, a cost book, an estimate) and what is kept beside it go as
   * permanent deletion takes them; the asset release scan then frees the files it named. No body is
   * parsed. Returns the ids that are gone now; one no longer stored counts as gone. Refuses,
   * deleting nothing, an id whose entry can be opened and is not a design. The caller asks for
   * confirmation first.
   */
  async deleteUnreadableMany(ids: readonly string[]): Promise<string[]> {
    return this.mutate((collection, writes) => {
      const kinds = new Map<string, string | undefined>()
      for (const id of ids) {
        const aside = writes.setAside.get(id)
        const entry = anyEntry(collection, id)
        if (aside) kinds.set(id, aside.unreadable.kind)
        else if (entry?.kind === 'design') kinds.set(id, 'design')
        else if (entry)
          throw new PersistenceError(
            'invalid',
            `This ${kindLabel(entry.kind)} can be opened; move it to Trash instead.`,
          )
        else kinds.set(id, undefined)
      }
      for (const [id, kind] of kinds) {
        if (kind === undefined) continue
        writes.setAside.delete(id)
        delete collection.documents[id]
        if (kind === 'pdf' || isEstimatorEntryKind(kind)) writes.removed.add(id)
        forgetActive(collection, id)
      }
      return [...kinds.keys()]
    })
  }

  /** `deleteUnreadableMany` of one entry. */
  async deleteUnreadable(id: string): Promise<void> {
    await this.deleteUnreadableMany([id])
  }

  /**
   * The stored JSON of entry `id` as it is, unparsed, for Download in the "Can't open" group
   * (SU12): its document, or the whole body of a PDF document, cost book or estimate when the body
   * store has the one its header names. Null when nothing of that id is stored.
   */
  async storedJson(id: string): Promise<string | null> {
    if (this.storage) await this.storage.ready
    if (!this.storage?.available) throw unavailableStorage()
    const stored = await this.storage.read({ designs: [id] })
    const documents = plainObject(stored) && plainObject(stored.documents) ? stored.documents : {}
    if (!Object.hasOwn(documents, id)) return null
    const entry = documents[id]
    const document = plainObject(entry) ? entry.document : entry
    if (
      plainObject(entry) &&
      (entry.kind === 'pdf' || isEstimatorEntryKind(entry.kind)) &&
      plainObject(document) &&
      typeof document.revisionId === 'string'
    ) {
      const body = await this.bodies.read(id, document.revisionId).catch(() => null)
      if (body !== null) return body
    }
    return JSON.stringify(document ?? null)
  }

  /**
   * Deletes a document of any kind that is in Trash; a PDF document's body goes with it. Deleting
   * a set never deletes its members; a deleted PDF stays listed by the sets that name it (found
   * again by its id or path, else Locate file…).
   */
  async permanentlyDelete(id: string, confirmed: boolean): Promise<void> {
    if (!confirmed) throw new PersistenceError('confirmation', 'Confirm permanent deletion first.')
    await this.mutate((collection, writes) => {
      const entry = anyEntry(collection, id)
      if (!entry?.trashed)
        throw new PersistenceError('missing', 'Only a design in Trash can be permanently deleted.')
      if (entry.kind === 'pdf' || isEstimatorEntryKind(entry.kind)) writes.removed.add(id)
      delete collection.documents[id]
      forgetActive(collection, id)
    })
  }

  /**
   * Deletes documents `ids` in Trash for good in one write (the library's Delete all). One no
   * longer stored, or no longer in Trash, is left as it is. Returns the ids that are gone now, so
   * a caller does not drop what it holds for one that was restored meanwhile.
   */
  async permanentlyDeleteMany(ids: readonly string[], confirmed: boolean): Promise<string[]> {
    if (!confirmed) throw new PersistenceError('confirmation', 'Confirm permanent deletion first.')
    return this.mutate((collection, writes) => {
      const gone: string[] = []
      for (const id of ids) {
        const entry = anyEntry(collection, id)
        if (entry && !entry.trashed) continue
        gone.push(id)
        if (!entry) continue
        if (entry.kind === 'pdf' || isEstimatorEntryKind(entry.kind)) writes.removed.add(id)
        delete collection.documents[id]
        forgetActive(collection, id)
      }
      return gone
    })
  }

  /**
   * Renames a design entry in place as one new revision and returns its new document, through the
   * design codec; without one (the PDF app) the stored design is renamed as a plain document.
   */
  protected renamed(entry: StoredEntry, name: string, baseRevisionId: string): AnyDesign {
    if (revisionOf(entry) !== baseRevisionId)
      throw new PersistenceError('conflict', `Another tab changed this ${kindLabel(entry.kind)}.`)
    if (entry.kind !== 'design') throw new PersistenceError('invalid', 'Not a design.')
    if (this.designs) {
      const next = this.designs.rename(entry.document, name)
      entry.document = next
      return next
    }
    const next = cloneJson(entry.document) as unknown as Record<string, unknown>
    next.name = name.trim()
    if (Object.hasOwn(next, 'parentRevisionId')) next.parentRevisionId = next.revisionId
    next.revisionId = globalThis.crypto.randomUUID()
    entry.document = next as unknown as AnyDesign
    return entry.document
  }
}

/** The browser's storage and writer locks, or null where the browser blocks them. */
export function browserStorageAndLocks(): [StorageLike | null, WriterLocks | null] {
  let storage: StorageLike | null = null
  try {
    storage = window.localStorage
  } catch {
    /* blocked third-party storage */
  }
  const locks =
    typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as WriterLocks) : null
  return [storage, locks]
}
