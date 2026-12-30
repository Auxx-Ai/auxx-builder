/**
 * Writing a document's working copy to its file (desktop app plan): the renderer packs the file (an
 * `.auxx`, or for a PDF document linked to a `.pdf` the PDF itself) and hands the bytes here; this
 * module decides where they go and writes them atomically.
 *
 * - Only Save of a document with no file and Save As ask for a location (D8). The interval,
 *   closing and quitting write linked documents and skip the others, which stay in their working
 *   copy (autosaved and restored at start).
 * - A document created with a **Save in** folder (`create`, D9) is written there under a free
 *   name, without a question.
 * - Before writing an existing file its stamp is compared with the one recorded at the last write
 *   or open. Changed on disk: **Save as new copy** (default), **Overwrite** or **Cancel**.
 * - After the write the link records the path, its format, the new stamp, the revision written
 *   (D9) and the time, and the file becomes the newest recent file.
 */
import { basename, dirname, extname, join } from 'node:path'
import type {
  DesktopFileFormat,
  DesktopFileLink,
  DesktopWriteRequest,
  DesktopWriteResult,
} from '../../src/platform/desktop/bridge-types.ts'
import { changedOnDisk, fileStamp, writeFileAtomic } from './atomic-write.ts'
import { folderFilePath } from './folder-files.ts'
import type { WorkingCopyStore } from './working-copies.ts'

/** The questions a write may ask; the main process answers them with native dialogs. */
export interface FileWriterHost {
  /** A Save dialog for a file of `format` starting at `suggestedPath`; null when cancelled. */
  askLocation(suggestedPath: string, format: DesktopFileFormat): Promise<string | null>
  /** The file at `path` changed on disk since it was last written or opened here. */
  askChangedOnDisk(path: string, name: string): Promise<'copy' | 'overwrite' | 'cancel'>
  /** The folder a never-saved document is suggested in (the user's Documents). */
  documentsFolder(): string
  /** Whether a new document may be created in `folder` without a question (D9). */
  mayCreateIn?(folder: string): boolean
  /** Called after each successful write (recent files). */
  written?(path: string): void | Promise<void>
  now?(): Date
}

/** The extension of a file of `format`, with its dot. */
export const extensionOf = (format: DesktopFileFormat): string => `.${format}`

/** A document name as a file name: characters no file system takes become dashes. */
export function fileNameFor(name: string, format: DesktopFileFormat = 'auxx'): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are refused by file systems
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  return `${cleaned || 'Untitled'}${extensionOf(format)}`
}

/** `Smith garage.auxx` → `Smith garage (copy).auxx`, in the same folder. */
export function copyPathFor(path: string): string {
  const extension = extname(path)
  return join(dirname(path), `${basename(path, extension)} (copy)${extension || '.auxx'}`)
}

/** `path` with the extension of `format` (a Save dialog may return a name without it). */
export const withExtension = (path: string, format: DesktopFileFormat = 'auxx'): string =>
  extname(path).toLowerCase() === extensionOf(format) ? path : `${path}${extensionOf(format)}`
/** `path` with the `.auxx` extension. */
export const withAuxxExtension = (path: string): string => withExtension(path, 'auxx')

/** The format of a file by its extension: `.pdf` is a PDF, anything else an `.auxx`. */
export const formatOfPath = (path: string): DesktopFileFormat =>
  extname(path).toLowerCase() === '.pdf' ? 'pdf' : 'auxx'

/**
 * `fileName` in `folder` when no file has it, else `<name> 2.<ext>`, `<name> 3.<ext>`, … (D9: "A
 * file with this name is in this folder; saving as `<Name> 2.pdf`").
 */
export async function freeFileName(
  folder: string,
  fileName: string,
  exists: (path: string) => Promise<boolean> = async (path) => Boolean(await fileStamp(path)),
): Promise<string> {
  if (!(await exists(join(folder, fileName)))) return fileName
  const extension = extname(fileName)
  const base = basename(fileName, extension)
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${base} ${n}${extension}`
    if (!(await exists(join(folder, candidate)))) return candidate
  }
  throw new Error(`No free file name for ${fileName} in ${folder}.`)
}

export class FileWriter {
  private readonly store: WorkingCopyStore
  private readonly host: FileWriterHost
  constructor(store: WorkingCopyStore, host: FileWriterHost) {
    this.store = store
    this.host = host
  }

  async write(request: DesktopWriteRequest): Promise<DesktopWriteResult> {
    const format: DesktopFileFormat = request.format ?? 'auxx'
    const link = await this.store.readLink(request.documentId)
    let path: string | null = request.reason === 'save-as' ? null : (link?.path ?? null)
    if (request.reason === 'create' && !link) {
      const location = request.location
      if (!location || !this.host.mayCreateIn?.(location.folder))
        return { status: 'failed', message: 'Choose the folder for the new file first.' }
      let target: string
      try {
        // Taken meanwhile: the next free name, never someone else's file.
        target = folderFilePath(
          location.folder,
          await freeFileName(location.folder, location.fileName),
        )
      } catch (error) {
        return { status: 'failed', message: error instanceof Error ? error.message : String(error) }
      }
      path = target
    } else if (path === null) {
      // D8: only Save and Save As ask where; the others leave the document in its working copy.
      if (request.reason !== 'save' && request.reason !== 'save-as') return { status: 'skipped' }
      const suggested = link?.path
        ? join(dirname(link.path), fileNameFor(request.name, format))
        : join(this.host.documentsFolder(), fileNameFor(request.name, format))
      const chosen = await this.host.askLocation(suggested, format)
      if (!chosen) return { status: 'cancelled' }
      path = withExtension(chosen, format)
    } else if (changedOnDisk(link?.stamp ?? null, await fileStamp(path))) {
      const answer = await this.host.askChangedOnDisk(path, request.name)
      if (answer === 'cancel') return { status: 'cancelled' }
      if (answer === 'copy') {
        const chosen = await this.host.askLocation(copyPathFor(path), format)
        if (!chosen) return { status: 'cancelled' }
        path = withExtension(chosen, format)
      }
    }
    try {
      await writeFileAtomic(path, request.bytes)
    } catch (error) {
      return {
        status: 'failed',
        message: `Could not write ${path}: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    const next: DesktopFileLink = {
      path,
      kind: format,
      stamp: await fileStamp(path),
      fileRevisionId: request.revisionId,
      writtenAt: (this.host.now?.() ?? new Date()).toISOString(),
    }
    await this.store.writeLink(request.documentId, next)
    await this.host.written?.(path)
    return { status: 'written', link: next }
  }

  /**
   * Records that the working copy of `documentId` came from the file at `path`, holding
   * `revisionId` (an open; null: the file does not hold it): later writes go there and compare
   * against its stamp now. A `.pdf` is linked as a PDF (D7).
   */
  async link(
    documentId: string,
    path: string,
    revisionId: string | null,
  ): Promise<DesktopFileLink> {
    const stamp = await fileStamp(path)
    const next: DesktopFileLink = {
      path,
      kind: formatOfPath(path),
      stamp,
      fileRevisionId: revisionId,
      // The file as opened was last written when it was last modified.
      writtenAt: stamp ? new Date(stamp.mtimeMs).toISOString() : null,
    }
    await this.store.writeLink(documentId, next)
    return next
  }
}
