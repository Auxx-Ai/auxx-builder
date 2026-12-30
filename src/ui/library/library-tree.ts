/** The folders and rows of a library list, shared by the library, the Set dialogs and the pickers. */
import type { LibraryEntry, LibraryFolder } from '../../persistence/library-entry'

/**
 * The rows of one section: each folder with the documents listed in it, then the documents at the
 * top. A search keeps the documents whose name matches and the folders that hold one; a folder
 * whose own name matches keeps all of its documents. Without `folders` (Trash) the list is flat.
 */
export function libraryTree(
  entries: readonly LibraryEntry[],
  folders: readonly LibraryFolder[],
  query: string,
): {
  groups: { folder: LibraryFolder; entries: LibraryEntry[] }[]
  top: LibraryEntry[]
} {
  const text = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(text)
  const known = new Set(folders.map((folder) => folder.id))
  const groups = folders.flatMap((folder) => {
    const inside = entries.filter((entry) => entry.folderId === folder.id)
    const shown = matches(folder.name) ? inside : inside.filter((entry) => matches(entry.name))
    return !text || matches(folder.name) || shown.length ? [{ folder, entries: shown }] : []
  })
  const top = entries.filter(
    (entry) => !(entry.folderId !== undefined && known.has(entry.folderId)) && matches(entry.name),
  )
  return { groups, top }
}
