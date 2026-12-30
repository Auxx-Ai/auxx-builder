/**
 * The one Company directory of a library: read it, creating it on first use. The library is passed
 * in by the parts it needs (`LibraryStore` has them, `src/platform/platform.ts`), so this stays
 * importable by the library, the PDF app, the Estimator and the agent tools alike.
 */
import { type CompanyDirectoryDocument, createDirectoryDocument } from './document'

/** What `companyDirectory` needs of the library (`LibraryStore`'s directory methods). */
export interface DirectoryLibrary {
  /**
   * The directories outside Trash, the one to use first: workspace `orgId`'s when given and there
   * is one, else the first workspace's, then the device's.
   */
  readDirectories(orgId?: string | null): Promise<CompanyDirectoryDocument[]>
  /** Saves a directory; `baseRevisionId` null for a new one, another revision is a conflict. */
  saveDirectory(document: unknown, baseRevisionId: string | null): Promise<CompanyDirectoryDocument>
}

/**
 * The library's Company directory: the first outside Trash (library order), or a new empty one,
 * saved, when there is none. One per library: in the cloud the organization's library, on desktop
 * without an account the device's. `orgId`: the workspace of the project asking (PW21).
 */
export async function companyDirectory(
  library: DirectoryLibrary,
  orgId?: string | null,
): Promise<CompanyDirectoryDocument> {
  const [first] = await library.readDirectories(orgId)
  if (first) return first
  return library.saveDirectory(createDirectoryDocument(), null)
}

/**
 * `change` applied to the library's directory and saved when it changed it (`change` returns the
 * same directory for no change, as the edits of `edits.ts` do); the directory as stored, and what
 * `change` returned besides. Created on first use. A save conflict (another tab changed the
 * directory) throws the library's `PersistenceError`; the caller reads again and retries.
 */
export async function editCompanyDirectory<T = undefined>(
  library: DirectoryLibrary,
  change: (directory: CompanyDirectoryDocument) => {
    directory: CompanyDirectoryDocument
    result?: T
  },
  orgId?: string | null,
): Promise<{ directory: CompanyDirectoryDocument; result: T | undefined }> {
  const current = await companyDirectory(library, orgId)
  const { directory, result } = change(current)
  if (directory === current) return { directory: current, result }
  return { directory: await library.saveDirectory(directory, current.revisionId), result }
}
