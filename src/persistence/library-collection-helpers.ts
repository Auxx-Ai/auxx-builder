/**
 * Pure entry lookup, row projection and copy helpers over `LibraryCollection` and `StoredEntry`.
 * Split from `library-store.ts`.
 */
import { isPlainObject as plainObject } from '../model/validation'
import {
  type CloudLink,
  designEntryRoleField,
  type DocumentKind,
  type LibraryEntry,
} from './library-entry'
import {
  type EstimatorEntryKind,
  estimatorEntryBid,
  isBookSummary,
  isEstimatorEntryKind,
  isRevisionOf,
  type StoredEstimatorDocument,
} from './estimator-entry'
import { homeMemberIds, type ProjectDocument } from './project-document'
import { setMembershipRefusal } from './set-membership'
import { uncheckedDocument } from './library-design-bodies'
import type { LibraryCollection, ParsedCollection, StoredEntry } from './library-store'

export const entryName = (id: string, entry: StoredEntry): string => {
  const document = uncheckedDocument(entry)
  return plainObject(document) && typeof document.name === 'string' ? document.name : id
}

export const kindLabel = (kind: DocumentKind) =>
  kind === 'pdf'
    ? 'PDF'
    : kind === 'cost-book'
      ? 'cost book'
      : kind === 'project' ||
          kind === 'template' ||
          kind === 'estimate' ||
          kind === 'guide' ||
          kind === 'board' ||
          kind === 'directory'
        ? kind
        : 'design'

/** "a project", "an estimate". */
export const aNoun = (noun: string) => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`
export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The documents `project` would make home members while another project of `collection` is already
 * their home: their ids, empty when it may be saved.
 */
export function secondHomes(collection: LibraryCollection, project: ProjectDocument): string[] {
  const elsewhere = new Set<string>()
  for (const [id, entry] of Object.entries(collection.documents))
    if (entry.kind === 'project' && id !== project.documentId)
      for (const documentId of homeMemberIds(entry.document)) elsewhere.add(documentId)
  return homeMemberIds(project).filter((documentId) => elsewhere.has(documentId))
}

/** The project of `collection` other than `exceptId` that is the home of `documentId`, if any. */
export function homeProjectOf(
  collection: LibraryCollection,
  documentId: string,
  exceptId: string,
): ProjectDocument | null {
  for (const [id, entry] of Object.entries(collection.documents))
    if (
      entry.kind === 'project' &&
      id !== exceptId &&
      homeMemberIds(entry.document).includes(documentId)
    )
      return entry.document
  return null
}

/**
 * A copy of a kept parse for one caller: its own envelope, entries, folders and maps, so a write's
 * changes and a caller's never reach the kept parse. The documents are shared: nothing changes a
 * stored document in place (a save, rename or Trash puts a new document or changes the entry), and
 * the design repository's readers clone a design before editing it.
 */
export function copied(parsed: ParsedCollection): ParsedCollection {
  const { collection } = parsed
  const documents: Record<string, StoredEntry> = {}
  for (const [id, entry] of Object.entries(collection.documents)) documents[id] = { ...entry }
  return {
    collection: {
      ...collection,
      documents,
      ...(collection.folders && { folders: collection.folders.map((folder) => ({ ...folder })) }),
    },
    setAside: new Map(parsed.setAside),
    checked: parsed.checked,
  }
}

export const designEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'design' ? entry : undefined
}
export const pdfEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'pdf' ? entry : undefined
}
export const projectEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'project' ? entry : undefined
}
export const estimatorEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry && isEstimatorEntryKind(entry.kind)
    ? (entry as Extract<StoredEntry, { kind: EstimatorEntryKind }>)
    : undefined
}
/** An entry whose document's body is in the body store: a PDF document, a cost book, an estimate. */
export const bodiedEntry = (collection: LibraryCollection, id: string) =>
  pdfEntry(collection, id) ?? estimatorEntry(collection, id)
export const templateEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'template' ? entry : undefined
}
export const boardEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'board' ? entry : undefined
}
export const directoryEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'directory' ? entry : undefined
}
export const guideEntry = (collection: LibraryCollection, id: string) => {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  return entry?.kind === 'guide' ? entry : undefined
}
export const anyEntry = (collection: LibraryCollection, id: string) =>
  Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined

/** The folder of an entry a save replaces: a saved document stays where it is listed. */
export const folderOf = (entry: StoredEntry | undefined): { folderId?: string } =>
  entry?.folderId === undefined ? {} : { folderId: entry.folderId }

/**
 * What a save keeps of the entry it replaces: its folder, its cloud link (a working copy stays one;
 * records schema 8) and a set's archived flag. A copy takes only the folder (`folderOf`).
 */
export const placeOf = (
  entry: StoredEntry | undefined,
): { folderId?: string; cloud?: CloudLink; archived?: true } => ({
  ...folderOf(entry),
  ...(entry?.cloud !== undefined && { cloud: structuredClone(entry.cloud) }),
  ...(entry?.archived && { archived: true as const }),
})

/** No template stays the default for new PDFs. */
export function clearDefaultTemplate(collection: LibraryCollection): void {
  for (const entry of Object.values(collection.documents))
    if (entry.kind === 'template') delete entry.defaultForNewPdfs
}

/** The Bids view's summary of an estimate entry (CQ13), as a row field. */
const bidOf = (document: StoredEstimatorDocument) => {
  const bid = estimatorEntryBid(document)
  return bid ? { bid } : {}
}

export const libraryRow = (id: string, entry: StoredEntry): LibraryEntry => ({
  id,
  kind: entry.kind,
  name: entryName(id, entry),
  trashed: entry.trashed,
  ...(entry.kind === 'project' && entry.archived && { archived: true as const }),
  ...(entry.folderId !== undefined && { folderId: entry.folderId }),
  ...(entry.cloud !== undefined && { cloud: structuredClone(entry.cloud) }),
  modifiedAt:
    entry.kind !== 'design' && typeof entry.document.modifiedAt === 'string'
      ? entry.document.modifiedAt
      : null,
  ...(entry.kind === 'template' && entry.defaultForNewPdfs && { defaultForNewPdfs: true as const }),
  ...(entry.kind === 'estimate' && bidOf(entry.document)),
  ...(entry.kind === 'estimate' &&
    isRevisionOf(entry.document.revisionOf) && {
      revisionOf: structuredClone(entry.document.revisionOf),
    }),
  ...(entry.kind === 'cost-book' &&
    isBookSummary(entry.document.bookSummary) && {
      bookSummary: structuredClone(entry.document.bookSummary),
    }),
  ...(entry.kind === 'estimate' &&
    Array.isArray(entry.document.bookIds) && {
      bookIds: [...(entry.document.bookIds as string[])],
    }),
  // FL35, DTM10: from the design itself, so a save, rename, import or duplicate keeps it in step.
  ...designEntryRoleField(entry.kind, entry.document),
})

/**
 * Why `next` cannot be saved over `existing` (owner decision 5): an organization project takes no
 * new home member the library holds outside its organization; references are free. Null when it
 * can, and for a local project.
 */
export function newMembersRefusal(
  collection: LibraryCollection,
  existing: StoredEntry | undefined,
  next: ProjectDocument,
): string | null {
  const setOrgId = existing?.cloud?.orgId ?? null
  if (setOrgId === null) return null
  const had = new Set(
    existing?.kind === 'project'
      ? existing.document.members.map((member) => member.documentId)
      : [],
  )
  const added = next.members.flatMap((member) => {
    // A reference stays where it is (a local one is unreachable for others).
    if (had.has(member.documentId) || member.role === 'reference') return []
    const entry = anyEntry(collection, member.documentId)
    if (!entry) return []
    return [
      {
        documentId: member.documentId,
        name: entryName(member.documentId, entry),
        orgId: entry.cloud?.orgId ?? null,
      },
    ]
  })
  return setMembershipRefusal(setOrgId, added)
}
