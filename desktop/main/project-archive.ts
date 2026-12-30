/**
 * A project's full archive in the main process: `.auxx` format 11, the project file with every
 * sheet file of its register. The sheet files are in the project's folder
 * (`working/<projectId>/sheets/<sha256>.pdf`, `project-sheets.ts`), so the archive is written and
 * read here with Node file streams through the pure zip of `src/persistence/auxx-archive-zip.ts`
 * (no relative imports, so Node runs it here): about 4 GB at 10k sheets never crosses IPC and is
 * never held whole, one sheet file at a time.
 *
 * The renderer validates: it sends the project and its records serialized (`projectArchiveParts`)
 * and gets back, on import, the project, records and Home files to validate and store; main checks
 * only shapes, ids, the zip and each sheet file's SHA-256.
 */
import { createReadStream } from 'node:fs'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { Inflate } from 'fflate'
import {
  readProjectArchiveParts,
  writeProjectArchiveParts,
  type ZipWriterOptions,
} from '../../src/persistence/auxx-archive-zip.ts'
import type {
  DesktopArchiveAsset,
  DesktopArchiveExport,
  DesktopArchiveExported,
  DesktopArchiveImported,
  DesktopAuxxHead,
} from '../../src/platform/desktop/bridge-types.ts'
import { temporaryPathFor } from './atomic-write.ts'
import type { ProjectSheetFolders } from './project-sheets.ts'

const SHA256 = /^[0-9a-f]{64}$/

/** The export request the renderer sent, checked for shape (the IPC boundary); throws otherwise. */
export function archiveExportRequest(value: unknown): DesktopArchiveExport {
  const request = value as DesktopArchiveExport
  const asset = (item: unknown): item is DesktopArchiveAsset =>
    typeof item === 'object' &&
    item !== null &&
    typeof (item as DesktopArchiveAsset).id === 'string' &&
    SHA256.test((item as DesktopArchiveAsset).id) &&
    typeof (item as DesktopArchiveAsset).mime === 'string' &&
    (item as DesktopArchiveAsset).bytes instanceof Uint8Array
  if (
    typeof request !== 'object' ||
    request === null ||
    typeof request.path !== 'string' ||
    !/\.auxx$/i.test(request.path) ||
    typeof request.projectJson !== 'string' ||
    !(request.recordsJsonl === null || typeof request.recordsJsonl === 'string') ||
    !Array.isArray(request.sha256s) ||
    !request.sha256s.every((sha) => typeof sha === 'string' && SHA256.test(sha)) ||
    !Array.isArray(request.assets) ||
    !request.assets.every(asset)
  )
    throw new Error('Not a project archive to write.')
  return {
    path: request.path,
    projectJson: request.projectJson,
    recordsJsonl: request.recordsJsonl,
    sha256s: [...request.sha256s],
    assets: request.assets.map((item) => ({
      id: item.id,
      mime: item.mime,
      bytes: new Uint8Array(item.bytes),
    })),
  }
}

/**
 * Writes project `projectId`'s full archive to `request.path` atomically (a temporary file beside
 * it, flushed, renamed over it): the manifest with each sheet file's size from `stat`, the
 * project, records and Home files, then each sheet file read from the folder one at a time. A
 * sheet file the folder lacks is in `missing`. The caller checked that the path is one the user
 * chose (`writable` in `documents.ts`).
 */
export async function exportProjectArchive(
  folders: ProjectSheetFolders,
  projectId: string,
  value: unknown,
  appVersion: string,
  options: ZipWriterOptions = {},
): Promise<DesktopArchiveExported> {
  const request = archiveExportRequest(value)
  // Ids checked before anything is written.
  folders.sheetFilePath(projectId, '0'.repeat(64))
  const temporary = temporaryPathFor(request.path)
  try {
    const handle = await open(temporary, 'wx')
    let answer: DesktopArchiveExported
    try {
      answer = await writeProjectArchiveParts(
        {
          projectJson: request.projectJson,
          recordsJsonl: request.recordsJsonl,
          assets: request.assets,
          sha256s: request.sha256s,
          appVersion,
          sheetFile: (sha) =>
            readFile(folders.sheetFilePath(projectId, sha)).then(
              (buffer) => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
              (error: NodeJS.ErrnoException) => {
                if (error.code === 'ENOENT') return null
                throw error
              },
            ),
          sheetFileSize: async (sha) => {
            const info = await stat(folders.sheetFilePath(projectId, sha)).catch(() => null)
            return info?.isFile() ? info.size : null
          },
        },
        async (chunk) => {
          let at = 0
          while (at < chunk.length) {
            const { bytesWritten } = await handle.write(chunk, at, chunk.length - at)
            at += bytesWritten
          }
        },
        options,
      )
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, request.path)
    return answer
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** The file at `path` as chunks of up to 1 MiB. */
const fileChunks = (path: string): AsyncIterable<Uint8Array> =>
  createReadStream(path, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Uint8Array>

const assertArchivePath = (path: unknown): string => {
  if (typeof path !== 'string' || !/\.auxx$/i.test(path))
    throw new Error('Only an .auxx file can be read as a project archive.')
  return path
}

/** The `project.json` of the archive at `path`, read up to it (no file entry is read). */
export async function readArchiveProject(path: unknown): Promise<string> {
  const read = await readProjectArchiveParts(
    fileChunks(assertArchivePath(path)),
    { putSheetFile: async () => {} },
    { projectOnly: true },
  )
  return read.projectJson
}

/**
 * Reads the archive at `path` streamed: each sheet file (its SHA-256 checked against its name)
 * written into project `projectId`'s folder as it arrives (`ProjectSheetFolders.writeFile`, which
 * keeps a file already there); the project, records and Home files are returned for the renderer
 * to validate. A refusal midway leaves the sheet files already written: named by no register (or
 * by the register they belong to), they fall to the release scan.
 */
export async function importProjectArchive(
  folders: ProjectSheetFolders,
  projectId: string,
  path: unknown,
): Promise<DesktopArchiveImported> {
  folders.sheetFilePath(projectId, '0'.repeat(64))
  const read = await readProjectArchiveParts(fileChunks(assertArchivePath(path)), {
    putSheetFile: async (sha, file) =>
      folders.writeFile(projectId, sha, new Uint8Array(await file.arrayBuffer())),
  })
  return {
    projectJson: read.projectJson,
    recordsJsonl: read.recordsJsonl,
    assets: read.assets,
    sheets: read.sheets,
    missing: read.missing,
  }
}

// ── What an .auxx file is, without reading it (Open and double-click) ──────────────────

/** Bytes of the manifest's stream read to find its first keys (written first, `formatVersion`). */
const HEAD_BYTES = 64 * 1024

/**
 * The format and kind an `.auxx` file's manifest names, from the first bytes of its first zip
 * entry (`manifest.json`, written first by every writer, its first keys `format`, `formatVersion`
 * and `kind`), inflated only as far as those bytes go. Null for anything else (not a zip, another
 * first entry, keys not found in those bytes). Pure.
 */
export function auxxHeadOf(
  bytes: Uint8Array,
): Pick<DesktopAuxxHead, 'formatVersion' | 'kind'> | null {
  const u16 = (at: number) => bytes[at] | (bytes[at + 1] << 8)
  if (bytes.length < 30 || u16(0) !== 0x4b50 || u16(2) !== 0x0403) return null
  const method = u16(8)
  const nameLength = u16(26)
  const start = 30 + nameLength + u16(28)
  if (bytes.length < start) return null
  const name = new TextDecoder().decode(bytes.subarray(30, 30 + nameLength))
  if (name !== 'manifest.json') return null
  const body = bytes.subarray(start)
  let text = ''
  if (method === 0) text = new TextDecoder().decode(body)
  else if (method === 8) {
    const parts: Uint8Array[] = []
    try {
      const inflate = new Inflate((chunk) => parts.push(chunk))
      inflate.push(body, false)
    } catch {
      /* what was inflated before the cut is enough */
    }
    text = new TextDecoder().decode(
      parts.reduce((all, part) => {
        const joined = new Uint8Array(all.length + part.length)
        joined.set(all)
        joined.set(part, all.length)
        return joined
      }, new Uint8Array(0)),
    )
  } else return null
  const version = /"formatVersion"\s*:\s*(\d+)/.exec(text)
  const kind = /"kind"\s*:\s*"([a-z-]+)"/.exec(text)
  if (!/"format"\s*:\s*"auxx"/.test(text) || !version) return null
  return { formatVersion: Number(version[1]), kind: kind ? kind[1] : null }
}

/**
 * The size, format and kind of the `.auxx` file at `path`, reading only its first
 * `HEAD_BYTES` (`auxxHeadOf`): Open sends a large project archive to the streamed import
 * instead of reading it into memory. Null when the manifest does not say.
 */
export async function readAuxxHead(path: unknown): Promise<DesktopAuxxHead | null> {
  const file = await open(assertArchivePath(path), 'r')
  try {
    const { size } = await file.stat()
    const buffer = new Uint8Array(Math.min(size, HEAD_BYTES))
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const head = auxxHeadOf(buffer.subarray(0, bytesRead))
    return head ? { bytes: size, ...head } : null
  } finally {
    await file.close()
  }
}
