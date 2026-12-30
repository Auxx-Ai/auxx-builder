/**
 * Entries the library cannot open: why a stored document cannot be read, what the Library's "Can't
 * open" group shows of it, and the set-aside bookkeeping every write of the library store
 * (`library-store.ts`) keeps them by.
 */
import { isNonBlankText, isPlainObject as plainObject } from '../model/validation'
import { BOARD_SCHEMA_VERSION } from '../board/document'
import { DIRECTORY_SCHEMA_VERSION } from '../directory/document'
import { GUIDE_SCHEMA_VERSION } from '../guides/document'
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type UnreadableEntry,
  type UnreadableReason,
} from './library-entry'
import type { LibraryCollection, StoredDesignCodec, StoredEntry } from './library-store'
import { PDF_SUPPORTED_CURRENT_SCHEMA } from './pdf-schema-bounds'
import { PROJECT_SCHEMA_VERSION } from './project-document'
import { TEMPLATE_SCHEMA_VERSION } from './template-document'

/** The version field of each kind the library reads whole, and the version this build writes. */
const DOCUMENT_VERSIONS: Partial<Record<DocumentKind, { key: string; current: number }>> = {
  project: { key: 'projectSchemaVersion', current: PROJECT_SCHEMA_VERSION },
  template: { key: 'templateSchemaVersion', current: TEMPLATE_SCHEMA_VERSION },
  guide: { key: 'guideSchemaVersion', current: GUIDE_SCHEMA_VERSION },
  board: { key: 'boardSchemaVersion', current: BOARD_SCHEMA_VERSION },
  directory: { key: 'directorySchemaVersion', current: DIRECTORY_SCHEMA_VERSION },
  pdf: { key: 'pdfSchemaVersion', current: PDF_SUPPORTED_CURRENT_SCHEMA },
}

/**
 * Why a stored document of `kind` that its reader refused as `unsupported` cannot be opened: saved
 * by a newer version when its version is above this build's, else by an older one (SU12).
 */
export function unsupportedReason(
  kind: DocumentKind,
  document: unknown,
  codec: Pick<StoredDesignCodec, 'unsupportedReason'> | null,
): UnreadableReason {
  if (kind === 'design') return codec?.unsupportedReason?.(document) ?? 'older'
  const version = DOCUMENT_VERSIONS[kind]
  const stored = plainObject(document) && version ? document[version.key] : undefined
  return typeof stored === 'number' && version && stored > version.current ? 'newer' : 'older'
}

export const isDocumentKind = (kind: unknown): kind is DocumentKind =>
  DOCUMENT_KINDS.includes(kind as DocumentKind)

/** What the "Can't open" group shows of the stored entry `id`, read without trusting its shape. */
export function unreadableEntryOf(
  id: string,
  stored: unknown,
  reason: UnreadableReason,
): UnreadableEntry {
  const entry = plainObject(stored) ? stored : {}
  const document = plainObject(entry.document) ? entry.document : {}
  return {
    id,
    name: isNonBlankText(document.name) ? document.name : id,
    kind: entry.kind === 'set' ? 'project' : isDocumentKind(entry.kind) ? entry.kind : 'unknown',
    reason,
    savedAt: typeof document.modifiedAt === 'string' ? document.modifiedAt : null,
  }
}

/**
 * A stored entry a read set aside: the entry exactly as stored, and what the Library's "Can't open"
 * group shows of it.
 */
export interface SetAsideEntry {
  stored: unknown
  unreadable: UnreadableEntry
}

/**
 * `collection` with the entries set aside by its read (`ParsedCollection.setAside`) back in, as
 * stored; one whose folder the write deleted goes to the top of the library. What every write
 * stores, and what a move of the library stores (`moveLocalLibrary`).
 */
export function withSetAside(
  collection: LibraryCollection,
  setAside: ReadonlyMap<string, SetAsideEntry>,
): LibraryCollection {
  if (!setAside.size) return collection
  const folders = new Set(collection.folders?.map((folder) => folder.id))
  const documents = { ...collection.documents }
  for (const [id, { stored }] of setAside) {
    if (Object.hasOwn(documents, id)) continue
    if (!plainObject(stored)) {
      documents[id] = stored as StoredEntry
      continue
    }
    const { folderId, ...rest } = stored
    documents[id] = (
      folderId !== undefined && folders.has(folderId as string) ? stored : rest
    ) as StoredEntry
  }
  return { ...collection, documents }
}

/**
 * Whether a set-aside entry's stored value can be read for the files it names (the asset release
 * scan, `storedAssetIds`): a known kind with the shape that reader takes. One that cannot names
 * nothing.
 */
export function heldBySetAside(stored: unknown): stored is StoredEntry {
  if (!plainObject(stored) || !plainObject(stored.document)) return false
  const document = stored.document
  switch (stored.kind) {
    case 'design':
      return plainObject(document.records)
    case 'pdf':
      return plainObject(document.source)
    case 'template':
    case 'guide':
    case 'cost-book':
    case 'estimate':
      return document.assetIds === undefined || Array.isArray(document.assetIds)
    default:
      return false
  }
}
