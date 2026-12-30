/**
 * File access on desktop (desktop app plan, D6): the `FileHost` with its desktop-only methods.
 * Picking stays the page's `<input type="file">` (Electron opens the system dialog and the files
 * keep their paths); saving goes through the system's Save dialog and an atomic write instead of a
 * download.
 */
import type { FileHost, FolderFile, UserFile } from '../platform'
import type { AuxxDesktopFiles, DesktopFileFilter } from './bridge-types'
import { fileNameOf } from './document-files'

/** The Save dialog's filter for a suggested name: its extension, else any file. */
export function filtersFor(suggestedName: string): DesktopFileFilter[] {
  const match = /\.([A-Za-z0-9]+)$/.exec(suggestedName)
  if (!match) return [{ name: 'All files', extensions: ['*'] }]
  const extension = match[1].toLowerCase()
  return [{ name: extension.toUpperCase(), extensions: [extension] }]
}

/** Characters no file name may hold on macOS or Windows, and control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const UNSAFE_NAME = /[\\/:*?"<>|\u0000-\u001f]/

/**
 * Whether `name` can be written into a folder as it is: no folder in it, not `.` or `..`, nothing
 * Windows refuses. The main process checks again (`desktop/main/folder-files.ts`).
 */
export const isPlainFileName = (name: string): boolean =>
  !!name && name.length <= 255 && !UNSAFE_NAME.test(name) && !/^\.\.?$|[. ]$/.test(name)

const bytesOf = async (bytes: Blob | Uint8Array): Promise<Uint8Array> =>
  bytes instanceof Uint8Array ? bytes : new Uint8Array(await bytes.arrayBuffer())

/**
 * When a `Blob` is written in pieces instead of read whole: a converted Revit file can be gigabytes
 * kept on disk (an OPFS `File`), which must not be read into memory at once.
 */
export interface DesktopSaveChunking {
  /** A `Blob` of at least this many bytes is written in pieces. */
  piecewiseFrom: number
  /** The size of each piece. */
  pieceBytes: number
}

export const DEFAULT_SAVE_CHUNKING: DesktopSaveChunking = {
  piecewiseFrom: 64 * 1024 * 1024,
  pieceBytes: 16 * 1024 * 1024,
}

type PiecewiseFiles = AuxxDesktopFiles &
  Required<Pick<AuxxDesktopFiles, 'beginWrite' | 'writeChunk' | 'endWrite' | 'abortWrite'>>

/** Whether the bridge writes in pieces (an older preload does not). */
const writesInPieces = (files: AuxxDesktopFiles): files is PiecewiseFiles =>
  !!(files.beginWrite && files.writeChunk && files.endWrite && files.abortWrite)

/** Writes `blob` to `path` slice by slice; any failure drops the write (the target is untouched). */
async function writeInPieces(
  files: PiecewiseFiles,
  path: string,
  blob: Blob,
  pieceBytes: number,
): Promise<void> {
  const token = await files.beginWrite(path)
  try {
    for (let start = 0; start < blob.size; start += pieceBytes) {
      const piece = blob.slice(start, Math.min(start + pieceBytes, blob.size))
      await files.writeChunk(token, new Uint8Array(await piece.arrayBuffer()))
    }
    await files.endWrite(token)
  } catch (error) {
    await files.abortWrite(token).catch(() => {})
    throw error
  }
}

export function desktopFileHost(
  files: AuxxDesktopFiles,
  pick: FileHost['pickFiles'],
  /** The page's folder pick (Chromium's `webkitdirectory`); none: an empty pick. */
  pickFolder: FileHost['pickFolder'] = async () => [],
  chunking: DesktopSaveChunking = DEFAULT_SAVE_CHUNKING,
): Required<FileHost> {
  const saveAs = async (
    bytes: Blob | Uint8Array,
    suggestedName: string,
  ): Promise<UserFile | null> => {
    const path = await files.showSaveDialog({ suggestedName, filters: filtersFor(suggestedName) })
    if (!path) return null
    if (
      !(bytes instanceof Uint8Array) &&
      bytes.size >= chunking.piecewiseFrom &&
      writesInPieces(files)
    )
      await writeInPieces(files, path, bytes, chunking.pieceBytes)
    else await files.writeFile(path, await bytesOf(bytes))
    return { path, name: fileNameOf(path) }
  }
  const saveFolder = async (
    suggestedName: string,
    written: readonly FolderFile[],
    options?: { onProgress?(written: number, total: number): void },
  ): Promise<UserFile | null> => {
    // Refused before the dialog, so nothing is written for a name the folder cannot take.
    const bad = written.find((file) => !isPlainFileName(file.name))
    if (bad) throw new Error(`“${bad.name}” is not a file name that can be written.`)
    const folder = await files.showFolderDialog({ title: suggestedName })
    if (!folder) return null
    for (const [index, file] of written.entries()) {
      await files.writeFolderFile(folder, file.name, file.bytes)
      options?.onProgress?.(index + 1, written.length)
    }
    return { path: folder, name: fileNameOf(folder) }
  }
  return {
    pickFiles: pick,
    pickFolder,
    saveFolder,
    saveFile: async (bytes, suggestedName) => (await saveAs(bytes, suggestedName)) !== null,
    saveAs: (bytes, suggestedName) => saveAs(bytes, suggestedName),
    openPath: async (path) => {
      const bytes = await files.readFile(path)
      return new File([bytes as BlobPart], fileNameOf(path))
    },
    recentFiles: () => files.recentFiles(),
    revealInFolder: (path) => files.revealInFolder(path),
  }
}
