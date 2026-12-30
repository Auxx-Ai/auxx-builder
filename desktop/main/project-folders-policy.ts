/**
 * Project folders' rules (desktop D-6), free of Electron so `project-folders-policy.test.ts` runs
 * them with `node --test`, as `document-windows-policy.ts`'s. `project-folders-service.ts` applies
 * them to the scanner's listings, `project-folders.ts` wires them to Electron.
 *
 * - Names (PF1, PF5): only `.pdf` files are offered; temporary and lock names (`~$…`, `.~…`,
 *   `*.tmp`, `.partial`, `.crdownload`, `.DS_Store`, every dot file and dot folder) never are.
 * - Settling (PF5): a file is settled once it showed the same size and modification time in two
 *   scans at least `SETTLE_MS` apart and could be opened for reading. On network drives the scans
 *   are two polls (2 minutes apart, I3), which the same rule covers. Online-only files count as
 *   settled at once: the provider holds them whole. A file that is not settled is `copying`, shown
 *   as Still copying only after `STILL_COPYING_AFTER_MS`.
 * - A listing's files keep facts (stamp, since when, settled, seen, online only); their state is
 *   derived (`fileState`) from those facts, the known source keys (PF7), the ignored paths (PF6)
 *   and the moves (PF9), so changing any one of them never needs a new scan.
 * - Diffing (`applyScan`, PF8, PF9): a known source key whose file has another stamp is `changed`;
 *   one missing from two complete scans in a row is `removed`; one missing while a file without a
 *   key shows its exact size and time at a new path in the same scan is moved (the file is
 *   `recorded` with `movedFrom`, until the renderer moves the record).
 * - Unreachable versus empty (PF10): a scan that could not list the root is `unreachable`, one that
 *   failed partway is `partial`; both are thrown away (`applyScan` is never called with them).
 * - Where a folder lives (PF3, PF4): `classifyFolder` tells local, network (UNC, a mapped letter,
 *   an `smbfs` mount) and synced folders (OneDrive, Dropbox, Google Drive, iCloud Drive) apart.
 * - Paths inside a folder are always relative and `/` separated (`toRelativePath`); the read guard
 *   (`resolveInside`) refuses anything that could leave the folder (PF11, the brief's ground rules).
 * - The schedule (PF4, I3): `scanIntervalMs`, `serverOf` and `mayStartScan` (one scan per folder,
 *   two per server).
 */
import { posix, win32 } from 'node:path'
import { localPathOf, type MountEntry, mountOf, networkNameOf } from './network-paths.ts'
import type {
  FolderFile,
  FolderFileState,
  FolderSourceKey,
  ProjectFolderBinding,
  ProjectFolderCounts,
  ProjectFolderKind,
  ProjectFolderNetwork,
  ProjectFolderProvider,
} from '../../src/platform/project-folders.ts'

export type { MountEntry } from './network-paths.ts'

/** PF5: the least time between the two scans that show a file unchanged. */
export const SETTLE_MS = 10_000
/** PF5: a file not settled is shown as Still copying after this long, and not before. */
export const STILL_COPYING_AFTER_MS = 10 * 60_000
/** I3: network drives are polled this often. */
export const NETWORK_INTERVAL_MS = 2 * 60_000
/** I3: local and synced folders are scanned this often (events start a scan earlier). */
export const LOCAL_INTERVAL_MS = 10 * 60_000
/** I3: a folder that is not reachable is tried again this often. */
export const UNREACHABLE_INTERVAL_MS = 10 * 60_000
/** PF4: `fs.watch` events start a scan once they have rested this long (local and synced only). */
export const WATCH_DEBOUNCE_MS = 2_000
/** PF4: at most this many scans at a time on one server. */
export const SCANS_PER_SERVER = 2
/** PF9: a recorded file missing from this many complete scans in a row is removed. */
export const REMOVED_AFTER_MISSES = 2

export type PathPlatform = NodeJS.Platform

// ---------------------------------------------------------------------------------------------
// Names (PF1, PF5)
// ---------------------------------------------------------------------------------------------

/** Lowercase suffixes of files a copy or a sync client leaves while it works. */
const TEMPORARY_SUFFIXES = ['.tmp', '.temp', '.partial', '.crdownload', '.download', '.part']

/**
 * Whether one path part (a file or folder name) is a temporary, lock or hidden name: `~$A2.1.pdf`
 * (Office locks), `.~lock…`, `.DS_Store` and every other dot name, `A2.1.pdf.tmp`,
 * `A2.1.pdf.partial`, `A2.1.pdf.crdownload`, `~A2.1.tmp`.
 */
export function isTemporaryName(name: string): boolean {
  if (!name) return true
  if (name.startsWith('.') || name.startsWith('~$')) return true
  const lower = name.toLowerCase()
  if (lower === 'thumbs.db' || lower === 'desktop.ini') return true
  return TEMPORARY_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

/** PF1: whether a file name is a PDF (any case). */
export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name)

/**
 * Whether a relative path (`/` separated) may be offered: a PDF whose name and every folder on its
 * way are not temporary or hidden names (a `.Trash` or `.~sync` folder is never looked into).
 */
export function isOfferablePath(relativePath: string): boolean {
  const parts = relativePath.split('/')
  const name = parts[parts.length - 1] ?? ''
  return isPdfName(name) && parts.every((part) => !isTemporaryName(part))
}

/** Whether the scanner should go into a folder of this name (hidden and temporary ones: no). */
export const isListableFolderName = (name: string): boolean => !isTemporaryName(name)

// ---------------------------------------------------------------------------------------------
// Paths inside a folder (PF11 and the read guard)
// ---------------------------------------------------------------------------------------------

const pathsFor = (platform: PathPlatform) => (platform === 'win32' ? win32 : posix)

/** A path relative to `root`, `/` separated on every platform; null when it is not inside. */
export function toRelativePath(root: string, path: string, platform: PathPlatform): string | null {
  const paths = pathsFor(platform)
  const relative = paths.relative(root, path)
  if (!relative || relative.startsWith('..') || paths.isAbsolute(relative)) return null
  return platform === 'win32' ? relative.split('\\').join('/') : relative
}

/**
 * Whether `relativePath` is safe to resolve inside a bound folder: not empty, not absolute (no
 * leading `/` or `\`, no drive, no UNC), no `.` or `..` part, no empty part, no NUL; on Windows no
 * backslash either (it would be a separator there).
 */
export function isSafeRelativePath(relativePath: string, platform: PathPlatform): boolean {
  if (typeof relativePath !== 'string' || !relativePath || relativePath.length > 4096) return false
  if (relativePath.includes('\0')) return false
  if (relativePath.startsWith('/') || relativePath.startsWith('\\')) return false
  if (/^[a-z]:/i.test(relativePath)) return false
  if (platform === 'win32' && (relativePath.includes('\\') || relativePath.includes(':')))
    return false
  return relativePath.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

/**
 * The absolute path of `relativePath` inside `root`, or null when it is not safe or would leave
 * the folder. Symbolic links are refused by the caller, which checks each part with `lstat`.
 */
export function resolveInside(
  root: string,
  relativePath: string,
  platform: PathPlatform,
): string | null {
  if (!isSafeRelativePath(relativePath, platform)) return null
  const paths = pathsFor(platform)
  const resolved = paths.join(root, ...relativePath.split('/'))
  return toRelativePath(root, resolved, platform) === relativePath ? resolved : null
}

/** Whether `path` is `root` or inside it; case-folded on macOS and Windows. */
export function isInsideOrSame(root: string, path: string, platform: PathPlatform): boolean {
  const paths = pathsFor(platform)
  const fold = (value: string) => {
    const normal = paths.normalize(value).replace(/[\\/]+$/, '')
    return platform === 'darwin' || platform === 'win32'
      ? normal.normalize('NFC').toLowerCase()
      : normal
  }
  const a = fold(root)
  const b = fold(path)
  if (a === b) return true
  const separator = platform === 'win32' ? '\\' : '/'
  return b.startsWith(a.endsWith(separator) ? a : a + separator)
}

// ---------------------------------------------------------------------------------------------
// Scans and listings (PF5, PF8, PF9, PF10)
// ---------------------------------------------------------------------------------------------

/** One PDF as the scanner lists it. */
export interface ListedFile {
  readonly relativePath: string
  readonly size: number
  /** Whole milliseconds. */
  readonly mtimeMs: number
  readonly onlineOnly?: boolean
  /** Could not be opened for reading (a sharing violation: another program still writes it). */
  readonly locked?: boolean
}

/**
 * What a scan found (PF10): a complete listing; the root not listable (`unreachable`, with the
 * error's code); or a failure below the root (`partial`). Only `complete` is ever applied.
 */
export type ScanResult =
  | { readonly status: 'complete'; readonly files: readonly ListedFile[]; readonly at: number }
  | { readonly status: 'unreachable'; readonly code: string; readonly at: number }
  | { readonly status: 'partial'; readonly code: string; readonly at: number }

/** The facts a listing keeps of one file; its state is derived by `fileState`. */
export interface ListingEntry {
  readonly size: number
  readonly mtimeMs: number
  /** When the path was first listed. */
  readonly firstSeenAt: number
  /** When this size and time were first listed. */
  readonly stampSince: number
  /** Since when the file is not settled (absent once settled). */
  readonly copyingSince?: number
  readonly settled: boolean
  /** PF12 "Only files added from now": there at binding, with this stamp. */
  readonly seen?: boolean
  readonly onlineOnly?: boolean
  /** PF9: a recorded file that moved here; the renderer moves the record. */
  readonly movedFrom?: string
}

/** The last listing of one bound folder, saved per computer (`<folderId>.json`). */
export interface FolderListing {
  readonly format: 1
  readonly folderId: string
  readonly files: Readonly<Record<string, ListingEntry>>
  /** PF6: paths the person chose to ignore. */
  readonly ignored: readonly string[]
  /** PF7: the project's source records for this folder, as last set by the renderer. */
  readonly knownSources: readonly FolderSourceKey[]
  /** PF9: known source paths missing from complete scans: how many in a row, since when. */
  readonly missing: Readonly<Record<string, { readonly count: number; readonly since: number }>>
  /** End of the last complete scan. */
  readonly lastScanAt?: number
}

export const emptyListing = (folderId: string): FolderListing => ({
  format: 1,
  folderId,
  files: {},
  ignored: [],
  knownSources: [],
  missing: {},
})

/** A listing read from disk, or an empty one when it is missing or not a listing. */
export function parseListing(folderId: string, json: unknown): FolderListing {
  const value = json as Partial<FolderListing> | null
  if (!value || value.format !== 1 || typeof value.files !== 'object' || !value.files)
    return emptyListing(folderId)
  return {
    format: 1,
    folderId,
    files: value.files,
    ignored: Array.isArray(value.ignored) ? value.ignored.filter((p) => typeof p === 'string') : [],
    knownSources: Array.isArray(value.knownSources) ? value.knownSources : [],
    missing: value.missing && typeof value.missing === 'object' ? value.missing : {},
    ...(typeof value.lastScanAt === 'number' ? { lastScanAt: value.lastScanAt } : {}),
  }
}

const sameStamp = (a: { size: number; mtimeMs: number }, b: { size: number; mtimeMs: number }) =>
  a.size === b.size && Math.trunc(a.mtimeMs) === Math.trunc(b.mtimeMs)

const stampKey = (stamp: { size: number; mtimeMs: number }) =>
  `${stamp.size}:${Math.trunc(stamp.mtimeMs)}`

export interface ApplyScanOptions {
  readonly now: number
  readonly settleMs?: number
}

/**
 * A complete scan applied to the last listing (PF5, PF8, PF9): files are added, followed or
 * dropped; a stamp seen again at least `settleMs` after it first appeared (and not locked) settles
 * the file; known sources missing from the scan count a miss, unless a file without a key shows
 * their exact size and time at a new path (moved).
 */
export function applyScan(
  listing: FolderListing,
  files: readonly ListedFile[],
  options: ApplyScanOptions,
): FolderListing {
  const { now } = options
  const settleMs = options.settleMs ?? SETTLE_MS
  const next: Record<string, ListingEntry> = {}
  for (const file of files) {
    if (!isOfferablePath(file.relativePath)) continue
    const before = listing.files[file.relativePath]
    const mtimeMs = Math.trunc(file.mtimeMs)
    const onlineOnly = file.onlineOnly === true
    if (!before || !sameStamp(before, file)) {
      // New, or another stamp: settling starts again; a seen file that changed is a new arrival.
      const settled = onlineOnly
      next[file.relativePath] = {
        size: file.size,
        mtimeMs,
        firstSeenAt: before?.firstSeenAt ?? now,
        stampSince: now,
        settled,
        ...(settled ? {} : { copyingSince: before?.copyingSince ?? now }),
        ...(onlineOnly ? { onlineOnly } : {}),
      }
      continue
    }
    const settled =
      before.settled || onlineOnly || (now - before.stampSince >= settleMs && !file.locked)
    const { copyingSince, onlineOnly: _wasOnline, movedFrom, ...rest } = before
    next[file.relativePath] = {
      ...rest,
      settled,
      ...(settled ? {} : { copyingSince: copyingSince ?? before.stampSince }),
      ...(onlineOnly ? { onlineOnly } : {}),
      ...(movedFrom ? { movedFrom } : {}),
    }
  }

  // PF9: known sources, by path; missing ones are moved (a keyless file with their stamp) or count
  // a miss.
  const keyed = new Set(listing.knownSources.map((key) => key.relativePath))
  const freeByStamp = new Map<string, string[]>()
  for (const [path, entry] of Object.entries(next)) {
    if (keyed.has(path)) continue
    const key = stampKey(entry)
    freeByStamp.set(key, [...(freeByStamp.get(key) ?? []), path])
  }
  const missing: Record<string, { count: number; since: number }> = {}
  const movedTo = new Map<string, string>()
  for (const key of listing.knownSources) {
    if (next[key.relativePath]) continue
    // A file already following this record keeps doing so while it is there.
    const following = Object.entries(next).find(([, entry]) => entry.movedFrom === key.relativePath)
    const candidates = freeByStamp.get(stampKey(key))
    const taken = new Set(movedTo.values())
    const target =
      following?.[0] ?? candidates?.find((path) => !taken.has(path) && !next[path]?.movedFrom)
    if (target && !taken.has(target) && sameStamp(next[target] as ListingEntry, key)) {
      movedTo.set(key.relativePath, target)
      continue
    }
    const before = listing.missing[key.relativePath]
    missing[key.relativePath] = { count: (before?.count ?? 0) + 1, since: before?.since ?? now }
  }
  for (const [path, entry] of Object.entries(next)) {
    if (!entry.movedFrom) continue
    // The move is over: the record moved (the path is keyed) or the old file is back.
    if (movedTo.get(entry.movedFrom) !== path) {
      const { movedFrom: _over, ...rest } = entry
      next[path] = rest
    }
  }
  for (const [from, to] of movedTo) {
    const entry = next[to] as ListingEntry
    next[to] = { ...entry, movedFrom: from }
  }
  return { ...listing, files: next, missing, lastScanAt: now }
}

/** The known source keys replaced (PF7); the moves and misses of keys gone are dropped. */
export function withKnownSources(
  listing: FolderListing,
  keys: readonly FolderSourceKey[],
): FolderListing {
  const clean = keys.filter(
    (key) =>
      key &&
      typeof key.relativePath === 'string' &&
      Number.isFinite(key.size) &&
      Number.isFinite(key.mtimeMs),
  )
  const paths = new Set(clean.map((key) => key.relativePath))
  const files: Record<string, ListingEntry> = {}
  for (const [path, entry] of Object.entries(listing.files)) {
    if (entry.movedFrom && (!paths.has(entry.movedFrom) || paths.has(path))) {
      const { movedFrom: _over, ...rest } = entry
      files[path] = rest
    } else files[path] = entry
  }
  const missing = Object.fromEntries(
    Object.entries(listing.missing).filter(([path]) => paths.has(path)),
  )
  return {
    ...listing,
    files,
    missing,
    knownSources: clean.map(({ relativePath, size, mtimeMs }) => ({
      relativePath,
      size,
      mtimeMs: Math.trunc(mtimeMs),
    })),
  }
}

/** PF6: Ignore, or take back an Ignore, for these paths. */
export function withIgnored(
  listing: FolderListing,
  relativePaths: readonly string[],
  ignored: boolean,
): FolderListing {
  const set = new Set(listing.ignored)
  for (const path of relativePaths) {
    if (typeof path !== 'string') continue
    if (ignored) set.add(path)
    else set.delete(path)
  }
  return { ...listing, ignored: [...set].sort() }
}

/** PF12 "Only files added from now": every file listed now is seen, never offered. */
export function markAllSeen(listing: FolderListing): FolderListing {
  const files = Object.fromEntries(
    Object.entries(listing.files).map(([path, entry]) => [path, { ...entry, seen: true }]),
  )
  return { ...listing, files }
}

/**
 * A listed file's state: `recorded` when a known source has its path and stamp (or it is a moved
 * one); `ignored` when the person ignored it; `changed` when a known source has its path with
 * another stamp and it settled (PF8); `seen` when it was there at binding (PF12); `arrived` once
 * settled; `copying` before.
 */
export function fileState(
  listing: FolderListing,
  relativePath: string,
  entry: ListingEntry,
  keys: ReadonlyMap<string, FolderSourceKey> = keyMap(listing),
): FolderFileState {
  const key = keys.get(relativePath)
  if ((key && sameStamp(key, entry)) || entry.movedFrom) return 'recorded'
  if (listing.ignored.includes(relativePath)) return 'ignored'
  if (!entry.settled) return 'copying'
  if (key) return 'changed'
  if (entry.seen) return 'seen'
  return 'arrived'
}

const keyMap = (listing: FolderListing) =>
  new Map(listing.knownSources.map((key) => [key.relativePath, key]))

export interface FolderFilesOptions {
  readonly now: number
  /** PF5: copying files younger than this are left out. */
  readonly stillCopyingAfterMs?: number
}

/**
 * The folder's files as the renderer sees them: every listed PDF with its state, plus the known
 * sources missing from `REMOVED_AFTER_MISSES` complete scans (`removed`, PF9). Files copying for
 * less than `STILL_COPYING_AFTER_MS` are left out (PF5: not shown before).
 */
export function folderFiles(listing: FolderListing, options: FolderFilesOptions): FolderFile[] {
  const keys = keyMap(listing)
  const after = options.stillCopyingAfterMs ?? STILL_COPYING_AFTER_MS
  const out: FolderFile[] = []
  for (const [relativePath, entry] of Object.entries(listing.files)) {
    const state = fileState(listing, relativePath, entry, keys)
    if (state === 'copying' && options.now - (entry.copyingSince ?? entry.stampSince) < after)
      continue
    out.push({
      folderId: listing.folderId,
      relativePath,
      size: entry.size,
      mtimeMs: entry.mtimeMs,
      state,
      firstSeenAt: entry.firstSeenAt,
      ...(entry.onlineOnly ? { onlineOnly: true } : {}),
      ...(entry.movedFrom ? { movedFrom: entry.movedFrom } : {}),
    })
  }
  for (const [relativePath, miss] of Object.entries(listing.missing)) {
    const key = keys.get(relativePath)
    if (!key || miss.count < REMOVED_AFTER_MISSES || listing.files[relativePath]) continue
    out.push({
      folderId: listing.folderId,
      relativePath,
      size: key.size,
      mtimeMs: key.mtimeMs,
      state: 'removed',
      firstSeenAt: miss.since,
    })
  }
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

/** The counts a folder's status shows (`ProjectFolderStatus.counts`). */
export function folderCounts(files: readonly FolderFile[]): ProjectFolderCounts {
  const counts = { arrived: 0, changed: 0, copying: 0, ignored: 0, removed: 0 }
  for (const file of files) if (file.state in counts) counts[file.state as keyof typeof counts]++
  return counts
}

/** Paths whose next scan may settle them: worth opening for reading (`ListedFile.locked`). */
export function pathsToProbe(listing: FolderListing): string[] {
  return Object.entries(listing.files)
    .filter(([, entry]) => !entry.settled && !entry.onlineOnly)
    .map(([path]) => path)
}

/** Whether any file is still settling (a scan `SETTLE_MS` later settles it on local disks). */
export const hasSettling = (listing: FolderListing): boolean =>
  Object.values(listing.files).some((entry) => !entry.settled)

/** The number of PDFs a scan found (PF12's question). */
export const pdfCount = (listing: FolderListing): number => Object.keys(listing.files).length

/** PF10: the reason a folder is not reachable, in words for the person, from an error code. */
export function unreachableReason(code: string): string {
  switch (code) {
    case 'ENOENT':
      return 'The folder is not there: the drive may not be connected, or the folder was moved.'
    case 'ENOTDIR':
      return 'The path is no longer a folder.'
    case 'EACCES':
    case 'EPERM':
      return 'Permission to read the folder was denied.'
    case 'NOT_MOUNTED':
      return 'The network share is not connected.'
    case 'ETIMEDOUT':
    case 'EHOSTDOWN':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'ENOTCONN':
    case 'ECONNRESET':
    case 'ESTALE':
      return 'The server does not answer: check the network or the VPN.'
    case 'STALLED':
      return 'Listing the folder stopped answering: the network may be down.'
    default:
      return `The folder could not be listed (${code}).`
  }
}

// ---------------------------------------------------------------------------------------------
// Where a folder lives (PF3, PF4)
// ---------------------------------------------------------------------------------------------

/** What `classifyFolder` needs to know about this computer. */
export interface FolderEnvironment {
  readonly platform: PathPlatform
  /** The home folder (`~`). */
  readonly home: string
  /** Environment variables (`OneDrive`, `OneDriveCommercial`, `USERPROFILE`). */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** macOS: the mount table. */
  readonly mounts?: readonly MountEntry[]
  /** Windows: mapped drive letters (`S`) to UNC roots (`\\fs01\Jobs`). */
  readonly drives?: ReadonlyMap<string, string>
  /** Dropbox folders from its `info.json` (`parseDropboxInfo`). */
  readonly dropboxPaths?: readonly string[]
  /**
   * macOS: the names in `~/Library/CloudStorage` (`OneDrive-Contoso`, `GoogleDrive-…`), to find a
   * provider's folder for a hint (`hintLocalPaths`).
   */
  readonly cloudStorage?: readonly string[]
}

export interface FolderClass {
  readonly kind: ProjectFolderKind
  readonly provider?: ProjectFolderProvider
  readonly network?: ProjectFolderNetwork
  /** Synced: the path inside the provider's folder, `/` separated (`providerPathOf`). */
  readonly providerPath?: string
}

/** Network file systems as the macOS mount table names them. */
const NETWORK_MOUNT_TYPES = new Set(['smbfs', 'nfs', 'afpfs', 'webdav', 'cifs', 'smb3'])

/**
 * PF3, PF4: whether `path` is a network folder (and its network name), a synced cloud folder (and
 * its provider) or a local one. Windows: a UNC path (`\\fs01\Jobs`, `\\?\UNC\fs01\Jobs`) or a letter
 * the mapping table maps; OneDrive under `%OneDrive%`, `%OneDriveCommercial%`, `%OneDriveConsumer%`;
 * iCloud Drive under `%USERPROFILE%\iCloudDrive`. macOS: under a network mount (`smbfs`), under
 * `~/Library/CloudStorage/OneDrive-*`, `Dropbox*`, `GoogleDrive-*`, or `~/Library/Mobile
 * Documents/com~apple~CloudDocs`. Dropbox anywhere its `info.json` names. Google Drive for desktop
 * on Windows is a virtual drive (`G:`) and is not told apart (local).
 */
export function classifyFolder(path: string, environment: FolderEnvironment): FolderClass {
  const placed = classifyPlace(path, environment)
  if (placed.kind !== 'synced' || !placed.provider) return placed
  const providerPath = providerPathOf(path, placed.provider, environment)
  return providerPath ? { ...placed, providerPath } : placed
}

function classifyPlace(path: string, environment: FolderEnvironment): FolderClass {
  const { platform } = environment
  const env = environment.env ?? {}
  const inside = (root: string | undefined) =>
    Boolean(root) && isInsideOrSame(root as string, path, platform)
  const network = networkNameOf(path, platform, environment)
  if (network) return { kind: 'network', network }
  if (platform !== 'win32') {
    const mount = environment.mounts ? mountOf(path, environment.mounts) : undefined
    if (mount && NETWORK_MOUNT_TYPES.has(mount.type)) return { kind: 'network' }
  }
  for (const root of environment.dropboxPaths ?? [])
    if (inside(root)) return { kind: 'synced', provider: 'dropbox' }
  if (platform === 'win32') {
    for (const name of ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'])
      if (inside(env[name])) return { kind: 'synced', provider: 'onedrive' }
    const profile = env.USERPROFILE ?? environment.home
    if (inside(win32.join(profile, 'iCloudDrive'))) return { kind: 'synced', provider: 'icloud' }
    return { kind: 'local' }
  }
  if (platform === 'darwin') {
    if (inside(posix.join(environment.home, 'Library/Mobile Documents/com~apple~CloudDocs')))
      return { kind: 'synced', provider: 'icloud' }
    const storage = posix.join(environment.home, 'Library/CloudStorage')
    const relative = toRelativePath(storage, path, 'darwin')
    const top = relative?.split('/')[0]?.toLowerCase() ?? ''
    if (top.startsWith('onedrive')) return { kind: 'synced', provider: 'onedrive' }
    if (top.startsWith('dropbox')) return { kind: 'synced', provider: 'dropbox' }
    if (top.startsWith('googledrive')) return { kind: 'synced', provider: 'google-drive' }
  }
  return { kind: 'local' }
}

/** macOS: how a provider's folders in `~/Library/CloudStorage` begin (case-folded). */
const CLOUD_STORAGE_PREFIX: Partial<Record<ProjectFolderProvider, string>> = {
  onedrive: 'onedrive',
  dropbox: 'dropbox',
  'google-drive': 'googledrive',
}

/**
 * PF2: the folders of `provider` on this computer, the ones `classifyFolder` recognizes: Dropbox's
 * from its `info.json` (and `~/Library/CloudStorage/Dropbox*` on macOS); OneDrive under
 * `%OneDrive%`, `%OneDriveCommercial%`, `%OneDriveConsumer%` on Windows and
 * `~/Library/CloudStorage/OneDrive-*` on macOS; iCloud Drive; Google Drive's
 * `~/Library/CloudStorage/GoogleDrive-*` (macOS only: on Windows it is a virtual drive).
 */
export function providerRoots(
  provider: ProjectFolderProvider,
  environment: FolderEnvironment,
): string[] {
  const { platform } = environment
  const env = environment.env ?? {}
  const roots: string[] = []
  if (provider === 'dropbox') roots.push(...(environment.dropboxPaths ?? []))
  if (platform === 'win32') {
    if (provider === 'onedrive')
      for (const name of ['OneDriveCommercial', 'OneDrive', 'OneDriveConsumer'])
        if (env[name]) roots.push(env[name] as string)
    if (provider === 'icloud')
      roots.push(win32.join(env.USERPROFILE ?? environment.home, 'iCloudDrive'))
  } else if (platform === 'darwin') {
    if (provider === 'icloud')
      roots.push(posix.join(environment.home, 'Library/Mobile Documents/com~apple~CloudDocs'))
    const prefix = CLOUD_STORAGE_PREFIX[provider]
    if (prefix)
      for (const name of environment.cloudStorage ?? [])
        if (name.toLowerCase().startsWith(prefix))
          roots.push(posix.join(environment.home, 'Library/CloudStorage', name))
  }
  return [...new Set(roots)]
}

/**
 * PF2: the path of a synced folder inside its provider's folder, `/` separated; the deepest root
 * containing it wins. Undefined for the provider's folder itself or outside one.
 */
export function providerPathOf(
  path: string,
  provider: ProjectFolderProvider,
  environment: FolderEnvironment,
): string | undefined {
  const roots = providerRoots(provider, environment)
  if (environment.platform === 'darwin') {
    // The provider's folder in `~/Library/CloudStorage` the path is under, listed or not.
    const storage = posix.join(environment.home, 'Library/CloudStorage')
    const top = toRelativePath(storage, path, 'darwin')?.split('/')[0]
    const prefix = CLOUD_STORAGE_PREFIX[provider]
    if (top && prefix && top.toLowerCase().startsWith(prefix)) roots.push(posix.join(storage, top))
  }
  const inside = roots
    .map((root) => toRelativePath(root, path, environment.platform))
    .filter((relative): relative is string => !!relative)
    .sort((a, b) => a.length - b.length)[0]
  return inside || undefined
}

/**
 * PF2 (Watch here…): where a folder hint may be on this computer, best first. A network name: a
 * mapped letter whose UNC root is its prefix, else the UNC path itself (Windows), or the mounted
 * share with that URL (macOS; none while it is not mounted). A synced folder: each of the
 * provider's folders here joined with the path inside (the caller keeps the first that exists).
 * Empty for a hint with neither (a folder on another computer only).
 */
export function hintLocalPaths(
  place: {
    readonly network?: ProjectFolderNetwork
    readonly provider?: ProjectFolderProvider
    readonly providerPath?: string
  },
  environment: FolderEnvironment,
): string[] {
  const { platform } = environment
  if (place.network) {
    const path = localPathOf(place.network, platform, environment)
    return path ? [path] : []
  }
  if (!place.provider || !place.providerPath) return []
  const parts = place.providerPath.split('/')
  if (!parts.every((part) => part && part !== '.' && part !== '..')) return []
  const paths = pathsFor(platform)
  return providerRoots(place.provider, environment).map((root) => paths.join(root, ...parts))
}

/** The folders Dropbox syncs, from its `info.json` (`personal` and `business` accounts). */
export function parseDropboxInfo(json: string): string[] {
  try {
    const info = JSON.parse(json) as Record<string, { path?: unknown } | undefined>
    return Object.values(info)
      .map((account) => account?.path)
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------------------------
// The schedule (PF4, I3)
// ---------------------------------------------------------------------------------------------

/** I3: how long after a scan the next one is due. */
export function scanIntervalMs(kind: ProjectFolderKind, reachable: boolean): number {
  if (!reachable) return UNREACHABLE_INTERVAL_MS
  return kind === 'network' ? NETWORK_INTERVAL_MS : LOCAL_INTERVAL_MS
}

/** PF4: `fs.watch` events start scans on local disks and synced folders only. */
export const watchesEvents = (kind: ProjectFolderKind): boolean => kind !== 'network'

/**
 * The server a folder is on, for "two scans per server" (`\\fs01\Jobs` → `fs01`,
 * `smb://fs01/Jobs` → `fs01`); null for local and synced folders, which are not limited.
 */
export function serverOf(binding: Pick<ProjectFolderBinding, 'network' | 'kind'>): string | null {
  const network = binding.network
  if (!network) return binding.kind === 'network' ? 'network' : null
  if ('unc' in network) return /^\\\\([^\\]+)/.exec(network.unc)?.[1]?.toLowerCase() ?? null
  return /^smb:\/\/([^/]+)/i.exec(network.smbUrl)?.[1]?.toLowerCase() ?? null
}

/** PF4: at most one scan per folder, `SCANS_PER_SERVER` per server. */
export function mayStartScan(
  folderId: string,
  server: string | null,
  running: readonly { readonly folderId: string; readonly server: string | null }[],
): boolean {
  if (running.some((scan) => scan.folderId === folderId)) return false
  if (server === null) return true
  return running.filter((scan) => scan.server === server).length < SCANS_PER_SERVER
}

/**
 * The folders to scan: those of projects open in a window, and those bound with `background`
 * (PF4, "Watch while the app is in the background").
 */
export function activeBindings<B extends Pick<ProjectFolderBinding, 'projectId' | 'background'>>(
  bindings: readonly B[],
  openProjectIds: ReadonlySet<string>,
): B[] {
  return bindings.filter((binding) => binding.background || openProjectIds.has(binding.projectId))
}

/** A Windows sharing violation or a busy file: worth trying again (`read`). */
export const isSharingViolation = (code: string | undefined): boolean =>
  code === 'EBUSY' || code === 'EAGAIN'
