/**
 * The received volume stored first and imported into the library later.
 *
 * - **Accepted:** once a drop's dialog is answered, the storage is checked for room for the whole
 *   batch (`intakeRoomNeeded`), asked to persist, and every PDF is stored as its source
 *   (`ProjectSheetStorage.putIntakeSource`, by SHA-256) before any intake starts
 *   (`acceptIntakeSources`).
 * - **Reserved:** intake's step 1 no longer copies the volume into the library. It reserves the
 *   library document id the volume will have (`reserveSourceDocument`): the library's PDF of
 *   these bytes when it has one, else an id derived from the SHA-256 (`sourceDocumentId`). The
 *   register names the volume by that id, as a `source` member, its revisions' `source` and its
 *   issue's PDFs, so the project's saved shape is unchanged: no project schema step. Until the
 *   import runs, the id names no library document, which the register already allows (a member
 *   whose document is gone reads as missing).
 * - **Imported after the register:** the runner owes the library import of a reserved id
 *   (`src/pdf/session/source-imports.ts`), made from the stored source under that id
 *   (`importPdfIntoLibrary`'s `documentId`). Opening the source before then waits for it or starts
 *   it (`PdfSession.open`).
 *
 * - **Placed with the project:** a workspace project holds only documents of its workspace
 *   (`setMembershipRefusal`), so a PDF of these bytes on this device (or in another workspace) is
 *   not reused for one: the volume reserves its own id, and the runner moves the import to the
 *   project's workspace. A source the register cannot take is refused at step 1
 *   (`sourceMemberRefusal`), before the split and the index.
 *
 * The derived id is a UUID (version 8, RFC 9562) of the SHA-256's first 128 bits, so the same bytes
 * always reserve the same id: dropping a volume twice, or a resume, names one document. When a
 * document in Trash (or of another kind) has it, the next id of the bytes' own sequence is taken
 * (`sourceDocumentId` of the SHA-256 of `<sha256>:<n>`), never a random one, so a resume or a
 * discard reserves again the id the register already names.
 */
import { PDF_INTAKE } from '../../config/pdf-policy'
import type { IntakeRoom, ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { LibraryStore } from '../../platform/platform'
import { setMembershipRefusal } from '../../persistence/set-membership'
import type { ProjectIntakeAccepted, ProjectIntakeSourcePdf } from '../../platform/project-intake'

const SHA256 = /^[0-9a-f]{64}$/

/** The library document id a volume of SHA-256 `sha256` reserves when the library has none. */
export function sourceDocumentId(sha256: string): string {
  if (!SHA256.test(sha256)) throw new Error(`Not a SHA-256: ${sha256}`)
  const hex = sha256.slice(0, 32).split('')
  hex[12] = '8'
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  const at = (from: number, to: number) => hex.slice(from, to).join('')
  return `${at(0, 8)}-${at(8, 12)}-${at(12, 16)}-${at(16, 20)}-${at(20, 32)}`
}

/** The SHA-256 of `text` as lowercase hex. */
async function sha256OfText(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Where a project is, as the volume's reservation needs it. */
export interface SourceProjectPlace {
  /** The project's workspace; null: a project on this device. */
  orgId: string | null
  /** The documents the project names already (a resume's volume among them). */
  members: ReadonlySet<string>
}

const ON_DEVICE: SourceProjectPlace = { orgId: null, members: new Set() }

type Documents = Awaited<ReturnType<LibraryStore['readLibrary']>>['documents']

const documentsOf = async (library: Pick<LibraryStore, 'readLibrary'>): Promise<Documents> => {
  try {
    return (await library.readLibrary()).documents
  } catch {
    return {}
  }
}

const placeIn = (documents: Documents, projectId: string): SourceProjectPlace => {
  const project = documents[projectId]
  if (project?.kind !== 'project') return ON_DEVICE
  return {
    orgId: project.cloud?.orgId ?? null,
    members: new Set(project.document.members.map((member) => member.documentId)),
  }
}

/** Project `projectId`'s place (a project the library does not have: on this device). */
export async function projectPlace(
  library: Pick<LibraryStore, 'readLibrary'>,
  projectId: string,
): Promise<SourceProjectPlace> {
  return placeIn(await documentsOf(library), projectId)
}

/**
 * Why project `projectId` cannot take library document `documentId` as its volume's source (a
 * workspace project and a PDF on this device or of another workspace), or null when it can: a
 * document the project names already, one the library does not have yet, or a project on this
 * device. Asked at intake's step 1, before the split and the index.
 */
export async function sourceMemberRefusal(
  library: Pick<LibraryStore, 'readLibrary'>,
  projectId: string,
  documentId: string,
): Promise<string | null> {
  const documents = await documentsOf(library)
  const place = placeIn(documents, projectId)
  if (place.orgId === null || place.members.has(documentId)) return null
  const entry = documents[documentId]
  if (!entry || entry.trashed) return null
  const name = typeof entry.document.name === 'string' ? entry.document.name : documentId
  return setMembershipRefusal(place.orgId, [
    { documentId, name, orgId: entry.cloud?.orgId ?? null },
  ])
}

/**
 * The library document id the volume `sha256` takes (see the file comment), and whether the
 * library holds it already. A PDF of these bytes outside Trash is reused, as the library import
 * does, when project `place` can hold it: in the project's workspace, or named by the project
 * already; for a project on this device, any. A derived id that another document has is not, and
 * the next id of the bytes' sequence is taken: the same one on every call while the library is
 * unchanged.
 */
export async function reserveSourceDocument(
  library: Pick<LibraryStore, 'readLibrary'>,
  sha256: string,
  place: SourceProjectPlace = ON_DEVICE,
): Promise<{ documentId: string; inLibrary: boolean }> {
  const derived = sourceDocumentId(sha256)
  const documents = await documentsOf(library)
  const reusable = (id: string) => {
    const entry = documents[id]
    return (
      entry?.kind === 'pdf' &&
      !entry.trashed &&
      entry.document.source.assetId === sha256 &&
      (place.orgId === null || place.members.has(id) || entry.cloud?.orgId === place.orgId)
    )
  }
  if (reusable(derived)) return { documentId: derived, inLibrary: true }
  for (const id of Object.keys(documents))
    if (reusable(id)) return { documentId: id, inLibrary: true }
  let documentId = derived
  for (let n = 1; documents[documentId]; n++)
    documentId = sourceDocumentId(await sha256OfText(`${sha256}:${n}`))
  return { documentId, inLibrary: false }
}

/** The bytes a drop of PDFs totalling `bytes` asks the storage for (`PDF_INTAKE.room`). */
export function intakeRoomNeeded(bytes: number): number {
  const { splitGrowth, margin, minMarginBytes } = PDF_INTAKE.room
  return Math.ceil(bytes * (2 + splitGrowth) + Math.max(bytes * margin, minMarginBytes))
}

/**
 * Takes a drop in (see the file comment): the room check over the whole batch, `persist()`, then
 * each PDF stored, one at a time so only one is read at once. Resolves to each PDF's source, or
 * the reason the drop is refused.
 */
export async function acceptIntakeSources(
  storage: Pick<ProjectSheetStorage, 'putIntakeSource' | 'intakeRoom' | 'persist'>,
  projectId: string,
  pdfs: readonly ProjectIntakeSourcePdf[],
): Promise<ProjectIntakeAccepted> {
  if (!storage.putIntakeSource || !storage.intakeRoom)
    return { ok: false, reason: 'PDFs cannot be stored for intake here.' }
  const sizes: number[] = []
  for (const pdf of pdfs) sizes.push(pdf.size ?? (await pdf.file()).size)
  const room: IntakeRoom = await storage.intakeRoom(
    intakeRoomNeeded(sizes.reduce((sum, size) => sum + size, 0)),
  )
  if (!room.ok) return room
  // So the browser does not evict the sources while the intake runs; a refusal changes nothing.
  await storage.persist?.().catch(() => false)
  const sources: { sha256: string; byteLength: number }[] = []
  for (const pdf of pdfs) {
    try {
      const file = await pdf.file()
      sources.push({
        sha256: await storage.putIntakeSource(projectId, file),
        byteLength: file.size,
      })
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof Error && error.message
            ? error.message
            : `${pdf.fileName} could not be stored.`,
      }
    }
  }
  return { ok: true, sources }
}
