/**
 * Where a reference to a project-owned sheet file is read from. A board clip, a link, a finding or
 * an agent tool names a sheet's revision by `{ documentId: 'sf-<sha256>', pageId:
 * 'sf-<sha256>-p<n>' }` (`src/persistence/sheet-file-ref.ts`); the file lives in the platform's
 * `ProjectSheetStorage` under the project whose register names it. This source finds that project
 * (by reading the library's projects once and remembering which register names which file), the
 * register, and the file's bytes, so the background reader (`createPdfDocumentReaderCore`'s
 * `sheetFiles`) can open a sheet file as it opens a library PDF.
 *
 * It also answers "which register does this document belong to" for member PDFs (through the
 * shell's choice of project, `projectOf`), so callouts, `resolve_reference` and the board read one
 * register in both modes (`registerOfDocument`).
 *
 * A project's register is kept per project revision (`documentRevisions`, read without the
 * bodies), so the agent's targets on a Sheets tab do not read the whole project on every call.
 */
import type { LibraryStore } from '../../platform/platform'
import type { ProjectSheet, ProjectSheetCollection } from '../../persistence/project-register'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { ProjectDocument } from '../../persistence/project-document'
import { sheetFileOfDocument } from '../../persistence/sheet-file-ref'
import { projectOf } from '../../shell/document-set-rule'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import type { SheetFileRecords } from './sheet-file-records'

/** A project's register as read now. */
export interface SheetRegister {
  projectId: string
  sheets: readonly ProjectSheet[]
  /** Its sheet collections (Go to sheet away from a sheets tab). */
  sheetCollections?: readonly ProjectSheetCollection[]
}

/** What the background reader and the register readers need of sheet files. */
export interface PdfSheetFileSource {
  /** The bytes of sheet file `sha256`, or null when no project's storage holds it. */
  bytes(sha256: string): Promise<Uint8Array | null>
  /** The register naming sheet file `sha256` (its project), or null. */
  registerOfFile(sha256: string): Promise<SheetRegister | null>
  /**
   * The register `documentId` belongs to: a sheet file's project, else the project the shell
   * chooses for a member PDF (`projectOf`), else, when `documentId` is a project's own id, that
   * project's. Null outside a project, or for a project without a register.
   */
  registerOfDocument(documentId: string): Promise<SheetRegister | null>
  /**
   * The records of sheet file `sha256` from its project (`sheet-file-records.ts`): the markups,
   * groups and scales on its pages, with the project's statuses and layers; null when no register
   * names it or the records cannot be read here. Absent: read with empty records.
   */
  recordsOfFile?(sha256: string): Promise<SheetFileRecords | null>
}

export interface SheetFileSourceDeps {
  library: Pick<LibraryStore, 'listLibrary' | 'readProject'> &
    Partial<Pick<LibraryStore, 'projectsContaining' | 'documentRevisions'>>
  /**
   * The platform's sheet storage; null where there is none (sheet files then read as missing).
   * With `getRecords` (the whole storage), sheet files read with their records (`recordsOfFile`).
   */
  storage: (Pick<ProjectSheetStorage, 'getSheetFile'> & Partial<ProjectSheetStorage>) | null
}

const sheetsOf = (project: unknown): readonly ProjectSheet[] =>
  ((project as { sheets?: ProjectSheet[] } | null)?.sheets ?? []) as readonly ProjectSheet[]

/** A sheet file source over the library's projects and the platform's sheet storage. */
export function createSheetFileSource(deps: SheetFileSourceDeps): PdfSheetFileSource {
  const { library, storage } = deps
  /** The project last seen naming each sheet file. */
  const owners = new Map<string, string>()

  /** Each project's register as read at a revision (the library's `documentRevisions`). */
  const kept = new Map<string, { revision: string; register: SheetRegister }>()
  const revisionOf = async (projectId: string): Promise<string | null> => {
    if (!library.documentRevisions) return null
    const revisions = await library.documentRevisions().catch(() => null)
    return revisions?.[projectId] ?? null
  }

  const readRegister = async (projectId: string): Promise<SheetRegister | null> => {
    const revision = await revisionOf(projectId)
    const held = kept.get(projectId)
    if (revision !== null && held?.revision === revision) return held.register
    const project = await library.readProject(projectId).catch(() => null)
    if (!project) {
      kept.delete(projectId)
      return null
    }
    const sheets = sheetsOf(project)
    for (const sheet of sheets)
      for (const revision of sheet.revisions)
        if (revision.sha256) owners.set(revision.sha256, projectId)
    const { sheetCollections } = project as { sheetCollections?: ProjectSheetCollection[] }
    const register = { projectId, sheets, ...(sheetCollections ? { sheetCollections } : {}) }
    if (revision !== null) kept.set(projectId, { revision, register })
    return register
  }

  const names = (register: SheetRegister, sha256: string) =>
    register.sheets.some((sheet) => sheet.revisions.some((revision) => revision.sha256 === sha256))

  const registerOfFile = async (sha256: string): Promise<SheetRegister | null> => {
    const known = owners.get(sha256)
    if (known) {
      const register = await readRegister(known)
      if (register && names(register, sha256)) return register
      owners.delete(sha256)
    }
    const entries = await library.listLibrary().catch(() => [])
    for (const entry of entries) {
      if (entry.kind !== 'project' || entry.trashed) continue
      const register = await readRegister(entry.id)
      if (register && names(register, sha256)) return register
    }
    return null
  }

  return {
    async bytes(sha256) {
      if (!storage) return null
      const register = await registerOfFile(sha256)
      if (!register) return null
      const blob = await storage.getSheetFile(register.projectId, sha256).catch(() => null)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    },
    registerOfFile,
    async recordsOfFile(sha256) {
      const register = await registerOfFile(sha256)
      if (!register) return null
      const project = await library.readProject(register.projectId).catch(() => null)
      if (!project) return null
      const { sheetFileRecords } = await import('./sheet-file-records')
      const full = storage?.getRecords ? (storage as ProjectSheetStorage) : null
      return sheetFileRecords(project as ProjectDocument, sha256, full).catch(() => null)
    },
    async registerOfDocument(documentId) {
      const sha256 = sheetFileOfDocument(documentId)
      if (sha256) return registerOfFile(sha256)
      // A project's sheets tab (`sheets.<pid>`): that project's register.
      const tabProject = projectOfSheetsTab(documentId)
      if (tabProject) {
        const register = await readRegister(tabProject)
        return register?.sheets.length ? register : null
      }
      const containing = library.projectsContaining
        ? (await library.projectsContaining(documentId).catch(() => [])).filter(
            (entry) => !entry.trashed,
          )
        : []
      const chosen = projectOf(documentId, containing)
      if (chosen) {
        const register = await readRegister(chosen.id)
        return register?.sheets.length ? register : null
      }
      const entries = await library.listLibrary().catch(() => [])
      const own = entries.find((entry) => entry.id === documentId && entry.kind === 'project')
      if (!own) return null
      const register = await readRegister(own.id)
      return register?.sheets.length ? register : null
    },
  }
}
