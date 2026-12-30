/** The library's PDF documents as targets of links between PDFs (`/GoToR`, L4). */
import type { LibraryStore } from '../../platform/platform'
import { markupExportFileName } from '../export/options'
import type { LinkDocumentCandidate } from '../import'
import type { PdfDocument } from '../model/document'

/**
 * The stored, not trashed PDF documents an imported `/GoToR` may name (L4: matched by file
 * name); none when the library cannot be read.
 */
export async function linkDocumentCandidates(
  repository: Pick<LibraryStore, 'readLibrary'>,
): Promise<LinkDocumentCandidate[]> {
  try {
    return Object.entries((await repository.readLibrary()).documents).flatMap(([id, entry]) =>
      entry.kind === 'pdf' && !entry.trashed
        ? [{ id, name: entry.document.name, fileName: entry.document.source.fileName }]
        : [],
    )
  } catch {
    return []
  }
}

/**
 * The exported file name of every stored PDF document by id (`markupExportFileName` with
 * annotations), an open one by its current name (`openDocument`): Export writes a link to another
 * document as `/GoToR` to that name (L4).
 */
export async function linkTargetFileNames(
  repository: Pick<LibraryStore, 'readLibrary'>,
  openDocument: (id: string) => PdfDocument | undefined,
): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (const { id, name, fileName } of await linkDocumentCandidates(repository))
    names.set(
      id,
      markupExportFileName(openDocument(id) ?? { name, source: { fileName } }, 'annotations'),
    )
  return names
}
