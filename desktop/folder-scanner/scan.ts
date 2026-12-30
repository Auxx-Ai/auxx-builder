/**
 * Listing one bound folder: names and stats only, never a file's contents, so online-only files are
 * not downloaded. Run by the scanner utility process (`scanner.ts`, I2) and, in tests, directly
 * with `node --test`.
 *
 * - Recursive with `fs.promises.opendir` and `lstat`: symbolic links are never followed, hidden and
 *   temporary folders are not looked into, only PDFs with offerable names are listed
 *   (`isOfferablePath`).
 * - PF10: the root that cannot be listed is `unreachable` (with the error's code); a failure below
 *   it that is not "gone" or "denied" (a network error, a timeout) makes the scan `partial`, which
 *   the main process throws away. A subfolder or file removed while the scan runs is skipped.
 * - PF5: `probe` paths are opened for reading and closed at once (never read), to tell a file
 *   another program still writes (`locked`).
 * - Online-only files (PF5): macOS keeps `SF_DATALESS` in `st_flags`, which Node does not expose. A
 *   dataless file has no blocks on disk, so files with a size and no blocks are confirmed with one
 *   batched `stat -f %Xf` (compressed files have no blocks either). Windows marks placeholders with
 *   `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`, `RECALL_ON_OPEN` or `OFFLINE`, which Node does not
 *   expose either: one PowerShell listing per scan of a synced folder reads them
 *   (`windowsOnlineOnlyCommand`; not run on real Windows, I1). Online-only files are never probed.
 */
import { execFile } from 'node:child_process'
import type { Dirent, Stats } from 'node:fs'
import { lstat, open, opendir, stat } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import {
  isListableFolderName,
  isOfferablePath,
  type ListedFile,
  type ScanResult,
} from '../main/project-folders-policy.ts'
import type { ScanRequest } from './protocol.ts'

/** Folders listed at once. */
const FOLDER_CONCURRENCY = 4
/** `lstat` calls at once within one folder. */
const STAT_BATCH = 32
/** Paths per `stat -f` call. */
const FLAGS_BATCH = 100
/** macOS `SF_DATALESS` (`sys/stat.h`): the file's data lives with its provider. */
export const SF_DATALESS = 0x40000000
/** Windows `FILE_ATTRIBUTE_OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS`. */
export const WINDOWS_ONLINE_ONLY_ATTRIBUTES = 0x1000 | 0x40000 | 0x400000

/** Errors that mean "this entry is gone or not ours to read": skipped, the scan goes on. */
const SKIPPED_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'])

const codeOf = (error: unknown): string =>
  (error as NodeJS.ErrnoException | null)?.code ?? 'EUNKNOWN'

export interface ScanHooks {
  /** Called as the scan goes on, with the number of entries seen so far. */
  onProgress?(entries: number): void
  /** `process.platform` (tests). */
  platform?: NodeJS.Platform
  /** Runs a command for the online-only flags; resolves its output (tests replace it). */
  run?(file: string, args: readonly string[]): Promise<string>
  now?(): number
}

class PartialScan extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

interface Found {
  relativePath: string
  absolute: string
  stats: Stats
}

/** Lists `request.root` (PF10's outcomes, see the header). */
export async function scanFolder(request: ScanRequest, hooks: ScanHooks = {}): Promise<ScanResult> {
  const platform = hooks.platform ?? process.platform
  const now = hooks.now ?? Date.now
  const run = hooks.run ?? runCommand
  let entries = 0
  const found: Found[] = []
  const queue: { absolute: string; relative: string }[] = [{ absolute: request.root, relative: '' }]

  // The root first: not listable is unreachable, never empty (PF10).
  // The root itself may be a link the person picked (`/tmp`): followed, the only one.
  try {
    if (!(await stat(request.root)).isDirectory())
      return { status: 'unreachable', code: 'ENOTDIR', at: now() }
  } catch (error) {
    return { status: 'unreachable', code: codeOf(error), at: now() }
  }

  const listFolder = async (folder: { absolute: string; relative: string }) => {
    let dir: Awaited<ReturnType<typeof opendir>>
    try {
      dir = await opendir(folder.absolute)
    } catch (error) {
      if (!folder.relative) throw error
      if (SKIPPED_CODES.has(codeOf(error))) return
      throw new PartialScan(codeOf(error))
    }
    const files: { dirent: Dirent; relative: string; absolute: string }[] = []
    const unknown: { relative: string; absolute: string }[] = []
    try {
      for await (const dirent of dir) {
        if (++entries % 500 === 0) hooks.onProgress?.(entries)
        const relative = folder.relative ? `${folder.relative}/${dirent.name}` : dirent.name
        const absolute = join(folder.absolute, dirent.name)
        if (dirent.isSymbolicLink()) continue
        if (dirent.isDirectory()) {
          if (request.includeSubfolders && isListableFolderName(dirent.name))
            queue.push({ absolute, relative })
        } else if (dirent.isFile()) {
          if (isOfferablePath(relative)) files.push({ dirent, relative, absolute })
        } else if (!dirent.isBlockDevice() && !dirent.isCharacterDevice() && !dirent.isFIFO()) {
          // Some network file systems give no type: `lstat` tells.
          unknown.push({ relative, absolute })
        }
      }
    } catch (error) {
      // A subfolder gone or denied while listed is skipped; anything else, or the root failing
      // partway, throws the scan away.
      if (folder.relative && SKIPPED_CODES.has(codeOf(error))) return
      throw new PartialScan(codeOf(error))
    }
    hooks.onProgress?.(entries)
    const candidates = [...files.map(({ relative, absolute }) => ({ relative, absolute }))]
    for (const entry of unknown) {
      const info = await statOrSkip(entry.absolute)
      if (!info) continue
      if (info.isDirectory()) {
        const name = entry.relative.split('/').pop() ?? ''
        if (request.includeSubfolders && isListableFolderName(name))
          queue.push({ absolute: entry.absolute, relative: entry.relative })
      } else if (info.isFile() && isOfferablePath(entry.relative)) {
        found.push({ relativePath: entry.relative, absolute: entry.absolute, stats: info })
      }
    }
    for (let start = 0; start < candidates.length; start += STAT_BATCH) {
      const batch = candidates.slice(start, start + STAT_BATCH)
      const stats = await Promise.all(batch.map((entry) => statOrSkip(entry.absolute)))
      batch.forEach((entry, index) => {
        const info = stats[index]
        if (info?.isFile())
          found.push({ relativePath: entry.relative, absolute: entry.absolute, stats: info })
      })
    }
  }

  try {
    // A small pool: up to FOLDER_CONCURRENCY folders listed at once, until the queue is empty.
    let active = 0
    let failure: unknown
    await new Promise<void>((resolve) => {
      const pump = () => {
        if (failure !== undefined) {
          if (active === 0) resolve()
          return
        }
        while (active < FOLDER_CONCURRENCY && queue.length) {
          const folder = queue.shift() as { absolute: string; relative: string }
          active++
          listFolder(folder)
            .catch((error: unknown) => {
              if (failure === undefined) failure = error
            })
            .finally(() => {
              active--
              pump()
            })
        }
        if (active === 0 && !queue.length) resolve()
      }
      pump()
    })
    if (failure !== undefined) throw failure
  } catch (error) {
    if (error instanceof PartialScan) return { status: 'partial', code: error.code, at: now() }
    return { status: 'unreachable', code: codeOf(error), at: now() }
  }

  const onlineOnly = await onlineOnlyPaths(found, request, platform, run).catch(
    () => new Set<string>(),
  )
  const probe = new Set(request.probe ?? [])
  const files: ListedFile[] = []
  for (const entry of found) {
    const online = onlineOnly.has(entry.relativePath)
    // A file with a size and no blocks may be dataless: never opened (opening could download it).
    const maybeDataless = platform === 'darwin' && entry.stats.blocks === 0 && entry.stats.size > 0
    const locked =
      probe.has(entry.relativePath) && !online && !maybeDataless
        ? await isLocked(entry.absolute)
        : false
    files.push({
      relativePath: entry.relativePath,
      size: entry.stats.size,
      mtimeMs: Math.trunc(entry.stats.mtimeMs),
      ...(online ? { onlineOnly: true } : {}),
      ...(locked ? { locked: true } : {}),
    })
  }
  files.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  )
  return { status: 'complete', files, at: now() }

  async function statOrSkip(path: string): Promise<Stats | null> {
    try {
      return await lstat(path)
    } catch (error) {
      if (SKIPPED_CODES.has(codeOf(error))) return null
      throw new PartialScan(codeOf(error))
    }
  }
}

/** PF5: whether opening for reading fails because another program holds the file. */
async function isLocked(path: string): Promise<boolean> {
  try {
    const handle = await open(path, 'r')
    await handle.close()
    return false
  } catch (error) {
    const code = codeOf(error)
    return code === 'EBUSY' || code === 'EAGAIN' || code === 'EPERM' || code === 'EACCES'
  }
}

async function onlineOnlyPaths(
  found: readonly Found[],
  request: ScanRequest,
  platform: NodeJS.Platform,
  run: (file: string, args: readonly string[]) => Promise<string>,
): Promise<Set<string>> {
  const online = new Set<string>()
  if (platform === 'darwin') {
    const candidates = found.filter((entry) => entry.stats.blocks === 0 && entry.stats.size > 0)
    for (let start = 0; start < candidates.length; start += FLAGS_BATCH) {
      const batch = candidates.slice(start, start + FLAGS_BATCH)
      const flags = parseStatFlags(
        await run('/usr/bin/stat', ['-f', '%Xf', '--', ...batch.map((entry) => entry.absolute)]),
      )
      if (flags.length !== batch.length) continue
      batch.forEach((entry, index) => {
        if (((flags[index] ?? 0) & SF_DATALESS) !== 0) online.add(entry.relativePath)
      })
    }
  } else if (platform === 'win32' && request.onlineOnly && found.length) {
    const [file, args] = windowsOnlineOnlyCommand(request.root, request.includeSubfolders)
    for (const path of parseOnlineOnlyList(await run(file, args), request.root)) online.add(path)
  }
  return online
}

/** `stat -f %Xf` output: one hexadecimal flags word per line. */
export function parseStatFlags(stdout: string): number[] {
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => Number.parseInt(line.trim(), 16))
    .map((value) => (Number.isFinite(value) ? value : 0))
}

/** A PowerShell single-quoted string literal. */
const psLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`

/**
 * Windows: one PowerShell call listing the PDFs under `root` whose attributes say online only
 * (`WINDOWS_ONLINE_ONLY_ATTRIBUTES`), full paths in UTF-8, one per line. Enumerating reads the
 * attributes only: placeholders are not recalled.
 */
export function windowsOnlineOnlyCommand(
  root: string,
  recurse: boolean,
): [string, readonly string[]] {
  const script = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `Get-ChildItem -LiteralPath ${psLiteral(root)} -File -Force -Filter *.pdf${recurse ? ' -Recurse' : ''} -ErrorAction SilentlyContinue |`,
    ` Where-Object { ([int64]$_.Attributes -band ${WINDOWS_ONLINE_ONLY_ATTRIBUTES}) -ne 0 } |`,
    ' ForEach-Object { $_.FullName }',
  ].join('; ')
  return [
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
  ]
}

/** The PowerShell listing's full paths as paths relative to `root`, `/` separated. */
export function parseOnlineOnlyList(stdout: string, root: string): string[] {
  const strip = (path: string) => path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
  const base = strip(root)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
  const out: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const path = strip(line.trim())
    if (!path) continue
    if (!path.toLowerCase().startsWith(`${base}\\`)) continue
    const relative = win32
      .normalize(path.slice(base.length + 1))
      .split('\\')
      .join('/')
    if (relative && !relative.startsWith('..')) out.push(relative)
  }
  return out
}

function runCommand(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { timeout: 60_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    )
  })
}
