/**
 * Project folders in the main process, without Electron: the bindings and listings saved per
 * computer, the scan schedule, and every bridge call's work. `project-folders.ts` gives it the
 * scanner utility process, `fs.watch`, the folder dialog, `shell` and the IPC handlers;
 * `project-folders-service.test.ts` runs it on temporary folders with the scanner in process.
 *
 * - Saved data (per computer, not synced; no schema): `bindings.json` with every binding, and one
 *   `<folderId>.json` per folder with its last listing (`FolderListing`), both in
 *   `userData/project-folders/`, written atomically (`atomic-write.ts`). A listing is written only
 *   when it changed.
 * - Which folders are scanned (PF4): those of projects open in a window (`setOpenProjects`) and
 *   those bound with `background`. They are scanned when they become active (the project opened),
 *   when the app comes to the front (`onFocus`, at most every `FOCUS_GAP_MS`), on Scan now, and on
 *   the I3 timer: network every 2 minutes, local and synced every 10 (and `SETTLE_MS` after a scan
 *   that left files settling), unreachable every 10. On local and synced folders `fs.watch` events
 *   start a scan once they rested 2 s; on network drives events are not used.
 * - At most one scan per folder and two per server (`mayStartScan`); a request while a scan runs is
 *   served by one more scan after it (`requestScan`).
 * - PF10: unreachable and partial scans change no listing; unreachable shows Not reachable.
 * - PF11: nothing here writes, renames, moves or deletes inside a bound folder. `read` reads one
 *   listed file by its relative path, refusing paths that leave the folder and symbolic links.
 */
import { APP_NAME } from './app-edition.ts'
import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import type {
  ExistingFilesChoice,
  FolderFile,
  FolderFileState,
  FolderSourceKey,
  ProjectFolderBinding,
  ProjectFolderBound,
  ProjectFolderChange,
  ProjectFolderHintPlace,
  ProjectFolderHintResolved,
  ProjectFolderProvider,
  ProjectFolderStatus,
} from '../../src/platform/project-folders.ts'
import type { ScanRequest } from '../folder-scanner/protocol.ts'
import { writeFileAtomic } from './atomic-write.ts'
import { connectTarget, localPathOf, longPath, type MountEntry } from './network-paths.ts'
import {
  activeBindings,
  applyScan,
  classifyFolder,
  emptyListing,
  type FolderEnvironment,
  type FolderListing,
  folderCounts,
  folderFiles,
  hasSettling,
  hintLocalPaths,
  isInsideOrSame,
  isSafeRelativePath,
  isSharingViolation,
  markAllSeen,
  mayStartScan,
  parseListing,
  pathsToProbe,
  pdfCount,
  resolveInside,
  SETTLE_MS,
  STILL_COPYING_AFTER_MS,
  type ScanResult,
  scanIntervalMs,
  serverOf,
  unreachableReason,
  WATCH_DEBOUNCE_MS,
  watchesEvents,
  withIgnored,
  withKnownSources,
} from './project-folders-policy.ts'

export const BINDINGS_FILE_NAME = 'bindings.json'
/** How often due scans are looked for. */
const TICK_MS = 5_000
/** The app coming to the front scans a folder again only after this long. */
export const FOCUS_GAP_MS = 30_000
/** The mount table and mapped letters are read again after this long. */
const SYSTEM_TTL_MS = 30_000
/** `read`: a sharing violation is tried again this many times, waiting longer each time. */
const READ_ATTEMPTS = 5
const READ_RETRY_MS = 300
/** Connect: how long the share is waited for after opening it, and how often it is checked. */
const CONNECT_WAIT_MS = 30_000
const CONNECT_CHECK_MS = 2_000

const FOLDER_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A folder hint's id as the project saves it (`isSafeId`'s characters). */
const HINT_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const isHintId = (value: unknown): value is string =>
  typeof value === 'string' && HINT_ID.test(value)
const PROVIDERS: readonly ProjectFolderProvider[] = [
  'onedrive',
  'dropbox',
  'google-drive',
  'icloud',
]

/** A hint place from the renderer, checked field by field; null when it names no place. */
export function cleanHintPlace(place: unknown): ProjectFolderHintPlace | null {
  if (!place || typeof place !== 'object') return null
  const { network, provider, providerPath } = place as Record<string, unknown>
  if (network && typeof network === 'object') {
    const { unc, smbUrl, inside } = network as Record<string, unknown>
    if (typeof unc === 'string' && unc) return { network: { unc } }
    if (typeof smbUrl === 'string' && /^smb:\/\//i.test(smbUrl))
      return { network: { smbUrl, inside: typeof inside === 'string' ? inside : '' } }
    return null
  }
  if (
    typeof provider === 'string' &&
    (PROVIDERS as readonly string[]).includes(provider) &&
    typeof providerPath === 'string' &&
    providerPath
  )
    return { provider: provider as ProjectFolderProvider, providerPath }
  return null
}

export interface ProjectFolderSystem {
  readonly mounts: readonly MountEntry[]
  readonly drives: ReadonlyMap<string, string>
}

export interface FolderWatcher {
  close(): void
}

export interface ProjectFolderServiceOptions {
  /** `userData/project-folders`. */
  readonly dir: string
  readonly scanner: { scan(request: ScanRequest): Promise<ScanResult> }
  /** A project's folders or files changed (`changed` to every window). */
  onChanged(projectId: string): void
  readonly platform?: NodeJS.Platform
  readonly home: string
  readonly env?: Readonly<Record<string, string | undefined>>
  /** The mount table (macOS) and mapped letters (Windows). */
  system?(): Promise<ProjectFolderSystem>
  /** Dropbox's folders (its `info.json`). */
  dropboxPaths?(): Promise<readonly string[]>
  /** macOS: the names in `~/Library/CloudStorage` (a synced hint's provider folders). */
  cloudStorage?(): Promise<readonly string[]>
  /** `fs.watch` on `path`; null when it cannot watch. Absent: no events (polling only). */
  watch?(
    path: string,
    recursive: boolean,
    onEvent: () => void,
    onError: () => void,
  ): FolderWatcher | null
  now?(): number
  newId?(): string
  sleep?(ms: number): Promise<void>
  readFile?(path: string): Promise<Uint8Array>
  setTimer?(callback: () => void, ms: number): unknown
  clearTimer?(handle: unknown): void
}

interface Deferred {
  promise: Promise<void>
  resolve(): void
}

const deferred = (): Deferred => {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** What the service keeps of one folder while it runs. */
interface FolderRuntime {
  listing: FolderListing
  /** The last scan's answer: reachable, or why not (PF10). */
  reachable: boolean
  reason?: string
  running: boolean
  /** A scan asked for and not started yet; resolved when that scan ends. */
  waiting?: Deferred
  /** Show `scanning` for the scan in flight (Scan now, binding, Connect). */
  visible: boolean
  nextDueAt?: number
  lastStartAt?: number
  watcher?: FolderWatcher
  watchedRoot?: string
  debounce?: unknown
  /** The listing as last written (to write only changes). */
  savedContent?: string
  /** What the renderer last saw (to send `changed` only for changes). */
  signature?: string
}

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The project folders' engine (see the header). */
export class ProjectFolderService {
  private readonly platform: NodeJS.Platform
  private readonly now: () => number
  private readonly bindings = new Map<string, ProjectFolderBinding>()
  private readonly folders = new Map<string, FolderRuntime>()
  private openProjects = new Set<string>()
  /** The folders active at the last `refreshActive`, to scan those that become active. */
  private activeIds = new Set<string>()
  private systemCache: { at: number; value: Promise<ProjectFolderSystem> } | null = null
  private ticker: unknown = null
  private writes = new Map<string, Promise<void>>()
  private stopped = false

  private readonly options: ProjectFolderServiceOptions

  constructor(options: ProjectFolderServiceOptions) {
    this.options = options
    this.platform = options.platform ?? process.platform
    this.now = options.now ?? Date.now
  }

  // --- Life ----------------------------------------------------------------------------------

  /** Reads the bindings and listings saved on this computer. */
  async load(): Promise<void> {
    await mkdir(this.options.dir, { recursive: true })
    const saved = await this.readJson(BINDINGS_FILE_NAME)
    const list = Array.isArray((saved as { bindings?: unknown } | null)?.bindings)
      ? ((saved as { bindings: ProjectFolderBinding[] }).bindings ?? [])
      : []
    for (const binding of list) {
      if (!binding || typeof binding.folderId !== 'string' || !FOLDER_ID.test(binding.folderId))
        continue
      if (typeof binding.path !== 'string' || typeof binding.projectId !== 'string') continue
      this.bindings.set(binding.folderId, binding)
      const listing = parseListing(binding.folderId, await this.readJson(listingFile(binding)))
      this.folders.set(binding.folderId, {
        listing,
        reachable: true,
        running: false,
        visible: false,
        savedContent: listingContent(listing),
      })
    }
  }

  /** Starts the timer (I3). */
  start(): void {
    if (this.ticker !== null) return
    this.stopped = false
    this.ticker = this.timer(() => this.tick(), TICK_MS, true)
    this.refreshActive()
  }

  /** Stops timers and watchers; scans in flight end without effect on the schedule. */
  stop(): void {
    this.stopped = true
    if (this.ticker !== null) this.clear(this.ticker)
    this.ticker = null
    for (const runtime of this.folders.values()) this.unwatch(runtime)
  }

  /** PF4: the projects open in a window; folders that become active are scanned now. */
  setOpenProjects(projectIds: Iterable<string>): void {
    this.openProjects = new Set(projectIds)
    this.refreshActive()
  }

  /** PF4: the app came to the front; active folders not scanned lately are scanned. */
  onFocus(): void {
    const now = this.now()
    for (const binding of this.active()) {
      const runtime = this.folders.get(binding.folderId)
      if (runtime && now - (runtime.lastStartAt ?? 0) >= FOCUS_GAP_MS)
        void this.requestScan(binding.folderId)
    }
  }

  /** Due scans (I3); the timer calls it every `TICK_MS`. */
  tick(): void {
    const now = this.now()
    for (const binding of this.active()) {
      const runtime = this.folders.get(binding.folderId)
      if (!runtime || runtime.running || runtime.waiting) continue
      if ((runtime.nextDueAt ?? 0) <= now) void this.requestScan(binding.folderId)
    }
  }

  // --- Bridge calls --------------------------------------------------------------------------

  /**
   * A folder bound to a project, and its first scan (PF12 asks with `existingPdfs`). `hintId`
   * (Watch here…): the binding follows that folder hint; a folder already bound takes it.
   */
  async bind(
    projectId: string,
    path: string,
    options: { hintId?: string } = {},
  ): Promise<ProjectFolderBound> {
    const hintId = isHintId(options.hintId) ? options.hintId : undefined
    if (typeof projectId !== 'string' || !projectId) throw new Error('No project to bind to.')
    if (typeof path !== 'string' || !path) throw new Error('No folder to bind.')
    const paths = this.platform === 'win32' ? win32 : posix
    let folder = paths.normalize(path).replace(/(?<=.)[\\/]+$/, '')
    if (this.platform === 'win32' && /^[a-z]:$/i.test(folder)) folder += '\\'
    const existing = [...this.bindings.values()].find(
      (binding) =>
        binding.projectId === projectId &&
        isInsideOrSame(binding.path, folder, this.platform) &&
        isInsideOrSame(folder, binding.path, this.platform),
    )
    if (existing) {
      const runtime = this.folders.get(existing.folderId) as FolderRuntime
      if (hintId && existing.hintId !== hintId) await this.update(existing.folderId, { hintId })
      return {
        binding: this.bindings.get(existing.folderId) ?? existing,
        existingPdfs: pdfCount(runtime.listing),
        reachable: runtime.reachable,
      }
    }
    const placed = classifyFolder(folder, await this.environment())
    const binding: ProjectFolderBinding = {
      folderId: this.options.newId?.() ?? crypto.randomUUID(),
      projectId,
      name: paths.basename(folder) || folder,
      path: folder,
      ...(placed.network ? { network: placed.network } : {}),
      kind: placed.kind,
      ...(placed.provider ? { provider: placed.provider } : {}),
      ...(placed.providerPath ? { providerPath: placed.providerPath } : {}),
      includeSubfolders: true,
      background: false,
      ...(hintId ? { hintId } : {}),
      boundAt: this.now(),
    }
    this.bindings.set(binding.folderId, binding)
    const listing = emptyListing(binding.folderId)
    this.folders.set(binding.folderId, { listing, reachable: true, running: false, visible: true })
    await this.saveBindings()
    await this.requestScan(binding.folderId, true)
    const runtime = this.folders.get(binding.folderId) as FolderRuntime
    this.refreshActive()
    this.options.onChanged(projectId)
    return {
      binding: this.bindings.get(binding.folderId) ?? binding,
      existingPdfs: pdfCount(runtime.listing),
      reachable: runtime.reachable,
    }
  }

  /** PF12: offer the PDFs there at binding (they settle on the next scan), or mark them seen. */
  async setExisting(folderId: string, choice: ExistingFilesChoice): Promise<void> {
    const { binding, runtime } = this.folder(folderId)
    if (choice === 'from-now') {
      runtime.listing = markAllSeen(runtime.listing)
      await this.saveListing(folderId)
      this.notify(binding)
    } else if (choice === 'offer') {
      runtime.nextDueAt = Math.min(runtime.nextDueAt ?? Infinity, this.now() + SETTLE_MS + 500)
    } else throw new Error('Unknown choice.')
  }

  async update(folderId: string, change: ProjectFolderChange): Promise<void> {
    const { binding, runtime } = this.folder(folderId)
    const next: ProjectFolderBinding = {
      ...binding,
      ...(typeof change?.name === 'string' && change.name.trim()
        ? { name: change.name.trim() }
        : {}),
      ...(typeof change?.includeSubfolders === 'boolean'
        ? { includeSubfolders: change.includeSubfolders }
        : {}),
      ...(typeof change?.background === 'boolean' ? { background: change.background } : {}),
      ...(isHintId(change?.hintId) ? { hintId: change.hintId } : {}),
    }
    this.bindings.set(folderId, next)
    await this.saveBindings()
    if (next.includeSubfolders !== binding.includeSubfolders) {
      this.unwatch(runtime)
      runtime.nextDueAt = 0
    }
    this.refreshActive()
    this.options.onChanged(binding.projectId)
  }

  /** The binding and its listing removed; nothing in the folder is touched (PF11). */
  async unbind(folderId: string): Promise<void> {
    const { binding, runtime } = this.folder(folderId)
    this.unwatch(runtime)
    this.bindings.delete(folderId)
    this.folders.delete(folderId)
    runtime.waiting?.resolve()
    await this.saveBindings()
    await this.queueWrite(listingFile(binding), () =>
      rm(join(this.options.dir, listingFile(binding)), { force: true }),
    )
    this.options.onChanged(binding.projectId)
  }

  list(projectId: string): ProjectFolderStatus[] {
    const now = this.now()
    return this.projectBindings(projectId).map((binding) => {
      const runtime = this.folders.get(binding.folderId) as FolderRuntime
      return {
        binding,
        state: this.stateOf(runtime),
        ...(runtime.listing.lastScanAt !== undefined
          ? { lastScanAt: runtime.listing.lastScanAt }
          : {}),
        ...(runtime.reachable || !runtime.reason ? {} : { reason: runtime.reason }),
        counts: folderCounts(folderFiles(runtime.listing, { now })),
      }
    })
  }

  files(projectId: string, states?: readonly FolderFileState[]): FolderFile[] {
    const now = this.now()
    const wanted = Array.isArray(states) && states.length ? new Set(states) : null
    return this.projectBindings(projectId).flatMap((binding) => {
      const runtime = this.folders.get(binding.folderId) as FolderRuntime
      const all = folderFiles(runtime.listing, { now })
      return wanted ? all.filter((file) => wanted.has(file.state)) : all
    })
  }

  /** I3: Scan now; resolves when a scan started after the call ended. */
  scanNow(folderId: string): Promise<void> {
    this.folder(folderId)
    return this.requestScan(folderId, true)
  }

  async ignore(
    folderId: string,
    relativePaths: readonly string[],
    ignored: boolean,
  ): Promise<void> {
    const { binding, runtime } = this.folder(folderId)
    if (!Array.isArray(relativePaths)) throw new Error('No files to ignore.')
    runtime.listing = withIgnored(runtime.listing, relativePaths, ignored === true)
    await this.saveListing(folderId)
    this.notify(binding)
  }

  async setKnownSources(folderId: string, keys: readonly FolderSourceKey[]): Promise<void> {
    const { binding, runtime } = this.folder(folderId)
    if (!Array.isArray(keys)) throw new Error('No source records.')
    runtime.listing = withKnownSources(runtime.listing, keys)
    await this.saveListing(folderId)
    this.notify(binding)
  }

  /**
   * A listed file's bytes, for intake (PF5: downloads an online-only file). Only a bound folder's
   * listed PDF, by a relative path that stays inside the folder with no symbolic link on its way;
   * a sharing violation (another program writes it) is tried again a few times.
   */
  async read(folderId: string, relativePath: string): Promise<Uint8Array> {
    const { binding, runtime } = this.folder(folderId)
    if (!isSafeRelativePath(relativePath, this.platform) || !runtime.listing.files[relativePath])
      throw new Error('That file is not in the folder.')
    const root = await this.scanRoot(binding)
    if (root.path === null) throw new Error(unreachableReason(root.code))
    const path = resolveInside(root.path, relativePath, this.platform)
    if (!path) throw new Error('That file is not in the folder.')
    const paths = this.platform === 'win32' ? win32 : posix
    let current = root.path
    for (const part of relativePath.split('/')) {
      current = paths.join(current, part)
      if ((await lstat(current)).isSymbolicLink())
        throw new Error('Links inside a project folder are not followed.')
    }
    const read = this.options.readFile ?? ((file: string) => readFile(file))
    return readWithRetry(() => read(path), this.options.sleep ?? sleepFor)
  }

  /**
   * PF3, PF10: Connect. A network folder's share is opened (`open`: the UNC path or the `smb://`
   * URL), then waited for; a scan follows. Whether the folder is reachable afterwards.
   */
  async connect(folderId: string, open: (target: string) => Promise<void>): Promise<boolean> {
    const { binding } = this.folder(folderId)
    const target = binding.network ? connectTarget(binding.network, this.platform) : null
    if (target) {
      await open(target)
      const sleep = this.options.sleep ?? sleepFor
      for (let waited = 0; waited < CONNECT_WAIT_MS; waited += CONNECT_CHECK_MS) {
        this.systemCache = null
        const root = await this.scanRoot(binding)
        if (root.path && (await lstat(root.path).catch(() => null))?.isDirectory()) break
        await sleep(CONNECT_CHECK_MS)
      }
    }
    this.systemCache = null
    await this.requestScan(folderId, true)
    return this.folders.get(folderId)?.reachable ?? false
  }

  /**
   * PF2 (Watch here…): a folder hint's folder on this computer (`hintLocalPaths`): the first
   * candidate that is a folder, else a network candidate as not reachable (a UNC path on Windows),
   * else null. With `open` the hint's share is opened first (as `connect`) and waited for.
   */
  async resolveHint(
    place: ProjectFolderHintPlace,
    open?: (target: string) => Promise<void>,
  ): Promise<ProjectFolderHintResolved | null> {
    const clean = cleanHintPlace(place)
    if (!clean) return null
    const find = async (): Promise<ProjectFolderHintResolved | null> => {
      this.systemCache = null
      const candidates = hintLocalPaths(clean, await this.environment())
      for (const path of candidates)
        if ((await lstat(longPath(path, this.platform, true)).catch(() => null))?.isDirectory())
          return { path, reachable: true }
      return clean.network && candidates[0] ? { path: candidates[0], reachable: false } : null
    }
    const target = clean.network ? connectTarget(clean.network, this.platform) : null
    if (!open || !target) return find()
    await open(target)
    const sleep = this.options.sleep ?? sleepFor
    let found = await find()
    for (
      let waited = 0;
      !found?.reachable && waited < CONNECT_WAIT_MS;
      waited += CONNECT_CHECK_MS
    ) {
      await sleep(CONNECT_CHECK_MS)
      found = await find()
    }
    return found
  }

  /** The folder's path on this computer and, for `reveal`, a listed file's path. */
  async locate(folderId: string, relativePath?: string): Promise<string> {
    const { binding } = this.folder(folderId)
    const root = (await this.scanRoot(binding)).path ?? binding.path
    if (relativePath === undefined) return root
    const path = resolveInside(root, relativePath, this.platform)
    if (!path) throw new Error('That file is not in the folder.')
    return path
  }

  binding(folderId: string): ProjectFolderBinding | undefined {
    return this.bindings.get(folderId)
  }

  // --- Scans ---------------------------------------------------------------------------------

  /**
   * A scan of `folderId` that starts after this call; resolves when it ended. A request while one
   * waits joins it; while one runs, one more follows it (PF4: one per folder, two per server).
   */
  requestScan(folderId: string, visible = false): Promise<void> {
    const runtime = this.folders.get(folderId)
    if (!runtime) return Promise.resolve()
    if (visible) runtime.visible = true
    if (!runtime.waiting) runtime.waiting = deferred()
    const { promise } = runtime.waiting
    this.pump()
    return promise
  }

  private pump(): void {
    for (const [folderId, runtime] of this.folders) {
      if (!runtime.waiting || runtime.running) continue
      const binding = this.bindings.get(folderId)
      if (!binding) continue
      const running = [...this.folders.entries()]
        .filter(([, other]) => other.running)
        .map(([id]) => ({ folderId: id, server: serverOf(this.bindings.get(id) ?? binding) }))
      if (!mayStartScan(folderId, serverOf(binding), running)) continue
      const waiting = runtime.waiting
      runtime.waiting = undefined
      runtime.running = true
      runtime.lastStartAt = this.now()
      if (runtime.visible) this.notify(binding)
      void this.runScan(folderId)
        .catch((error: unknown) => console.warn(`${APP_NAME}: a folder scan failed.`, error))
        .finally(() => {
          runtime.running = false
          runtime.visible = false
          waiting.resolve()
          this.pump()
        })
    }
  }

  private async runScan(folderId: string): Promise<void> {
    const binding = this.bindings.get(folderId)
    const runtime = this.folders.get(folderId)
    if (!binding || !runtime) return
    const root = await this.scanRoot(binding)
    const result: ScanResult =
      root.path !== null
        ? await this.options.scanner.scan({
            root: root.path,
            includeSubfolders: binding.includeSubfolders,
            probe: pathsToProbe(runtime.listing),
            onlineOnly: binding.kind === 'synced',
          })
        : { status: 'unreachable', code: root.code, at: this.now() }
    const current = this.bindings.get(folderId)
    if (!current || this.folders.get(folderId) !== runtime) return
    const at = this.now()
    if (result.status === 'complete') {
      runtime.listing = applyScan(runtime.listing, result.files, { now: at })
      runtime.reachable = true
      runtime.reason = undefined
      await this.saveListing(folderId)
      runtime.nextDueAt = at + scanIntervalMs(current.kind, true)
      // PF5: files settling on a local disk or in a synced folder are looked at again soon; a
      // file that never settles (locked for good) stops this after Still copying shows.
      if (watchesEvents(current.kind) && hasSettling(runtime.listing)) {
        const recent = Object.values(runtime.listing.files).some(
          (entry) => !entry.settled && at - (entry.copyingSince ?? at) < STILL_COPYING_AFTER_MS,
        )
        if (recent) runtime.nextDueAt = Math.min(runtime.nextDueAt, at + SETTLE_MS + 1_000)
      }
      if (root.path !== null && this.isActive(current))
        this.ensureWatch(current, runtime, root.path)
    } else if (result.status === 'unreachable') {
      runtime.reachable = false
      runtime.reason = unreachableReason(result.code)
      runtime.nextDueAt = at + scanIntervalMs(current.kind, false)
      this.unwatch(runtime)
    } else {
      // PF10: a scan that failed partway is thrown away; the next poll tries again.
      runtime.nextDueAt = at + scanIntervalMs(current.kind, runtime.reachable)
    }
    runtime.running = false
    this.notify(current)
  }

  /** What `classifyFolder` and `hintLocalPaths` need to know about this computer. */
  private async environment(): Promise<FolderEnvironment> {
    const system = await this.system()
    return {
      platform: this.platform,
      home: this.options.home,
      env: this.options.env ?? {},
      mounts: system.mounts,
      drives: system.drives,
      dropboxPaths: (await this.options.dropboxPaths?.().catch(() => [])) ?? [],
      cloudStorage: (await this.options.cloudStorage?.().catch(() => [])) ?? [],
    }
  }

  /**
   * Where to scan a folder on this computer (PF3): on macOS a network folder's share as mounted
   * now (`/Volumes/Jobs-1` after a remount; not mounted is unreachable, never empty), on Windows
   * the UNC path of a network folder; the long-path form on Windows.
   */
  private async scanRoot(
    binding: ProjectFolderBinding,
  ): Promise<{ path: string; code?: undefined } | { path: null; code: string }> {
    let path = binding.path
    if (binding.network) {
      if (this.platform === 'win32') {
        path = 'unc' in binding.network ? binding.network.unc : binding.path
      } else if ('smbUrl' in binding.network) {
        const system = await this.system()
        const mounted = localPathOf(binding.network, this.platform, system)
        if (!mounted) return { path: null, code: 'NOT_MOUNTED' }
        path = mounted
        if (mounted !== binding.path) {
          this.bindings.set(binding.folderId, { ...binding, path: mounted })
          await this.saveBindings()
        }
      }
    }
    return { path: longPath(path, this.platform, true) }
  }

  // --- Watching (PF4) ------------------------------------------------------------------------

  private refreshActive(): void {
    if (this.stopped) return
    const active = new Set(this.active().map((binding) => binding.folderId))
    for (const [folderId, runtime] of this.folders) {
      const binding = this.bindings.get(folderId)
      if (!binding) continue
      if (!active.has(folderId)) {
        this.unwatch(runtime)
        continue
      }
      // Newly active (the project opened): scanned now, unless it was just scanned (bound this
      // moment); watched once a scan succeeded.
      const justScanned =
        runtime.running || this.now() - (runtime.lastStartAt ?? -Infinity) < FOCUS_GAP_MS
      if (!this.activeIds.has(folderId) && !justScanned) void this.requestScan(folderId)
    }
    this.activeIds = active
  }

  private ensureWatch(binding: ProjectFolderBinding, runtime: FolderRuntime, root: string): void {
    if (!this.options.watch || !watchesEvents(binding.kind) || this.stopped) return
    if (runtime.watcher && runtime.watchedRoot === root) return
    this.unwatch(runtime)
    const onEvent = () => {
      if (runtime.debounce !== undefined) this.clear(runtime.debounce)
      runtime.debounce = this.timer(() => {
        runtime.debounce = undefined
        if (this.folders.get(binding.folderId) === runtime) void this.requestScan(binding.folderId)
      }, WATCH_DEBOUNCE_MS)
    }
    const onError = () => this.unwatch(runtime)
    const watcher = this.options.watch(root, binding.includeSubfolders, onEvent, onError)
    if (watcher) {
      runtime.watcher = watcher
      runtime.watchedRoot = root
    }
  }

  private unwatch(runtime: FolderRuntime): void {
    if (runtime.debounce !== undefined) this.clear(runtime.debounce)
    runtime.debounce = undefined
    try {
      runtime.watcher?.close()
    } catch {
      /* Already closed. */
    }
    runtime.watcher = undefined
    runtime.watchedRoot = undefined
  }

  // --- Helpers -------------------------------------------------------------------------------

  private active(): ProjectFolderBinding[] {
    return activeBindings([...this.bindings.values()], this.openProjects)
  }

  private isActive(binding: ProjectFolderBinding): boolean {
    return binding.background || this.openProjects.has(binding.projectId)
  }

  private projectBindings(projectId: string): ProjectFolderBinding[] {
    return [...this.bindings.values()]
      .filter((binding) => binding.projectId === projectId)
      .sort((a, b) => a.boundAt - b.boundAt)
  }

  private folder(folderId: string): { binding: ProjectFolderBinding; runtime: FolderRuntime } {
    const binding = typeof folderId === 'string' ? this.bindings.get(folderId) : undefined
    const runtime = binding ? this.folders.get(folderId) : undefined
    if (!binding || !runtime) throw new Error('That folder is not bound on this computer.')
    return { binding, runtime }
  }

  private stateOf(runtime: FolderRuntime): ProjectFolderStatus['state'] {
    if (runtime.running && runtime.visible) return 'scanning'
    return runtime.reachable ? 'watching' : 'not-reachable'
  }

  /** `changed` for the folder's project when what the renderer sees of it changed. */
  private notify(binding: ProjectFolderBinding): void {
    const runtime = this.folders.get(binding.folderId)
    if (!runtime) return
    const signature = JSON.stringify([
      this.stateOf(runtime),
      runtime.reason ?? null,
      folderFiles(runtime.listing, { now: this.now() }).map((file) => [
        file.relativePath,
        file.state,
        file.size,
        file.mtimeMs,
        file.onlineOnly ?? false,
        file.movedFrom ?? null,
      ]),
    ])
    if (signature === runtime.signature) return
    runtime.signature = signature
    this.options.onChanged(binding.projectId)
  }

  private system(): Promise<ProjectFolderSystem> {
    const now = this.now()
    if (!this.systemCache || now - this.systemCache.at > SYSTEM_TTL_MS) {
      const read = this.options.system?.() ?? Promise.resolve({ mounts: [], drives: new Map() })
      this.systemCache = {
        at: now,
        value: read.catch(() => ({ mounts: [], drives: new Map<string, string>() })),
      }
    }
    return this.systemCache.value
  }

  private async saveBindings(): Promise<void> {
    const json = `${JSON.stringify({ format: 1, bindings: [...this.bindings.values()] }, null, 2)}\n`
    await this.queueWrite(BINDINGS_FILE_NAME, () =>
      writeFileAtomic(join(this.options.dir, BINDINGS_FILE_NAME), new TextEncoder().encode(json)),
    )
  }

  private async saveListing(folderId: string): Promise<void> {
    const runtime = this.folders.get(folderId)
    const binding = this.bindings.get(folderId)
    if (!runtime || !binding) return
    const content = listingContent(runtime.listing)
    if (content === runtime.savedContent) return
    runtime.savedContent = content
    const json = JSON.stringify(runtime.listing)
    await this.queueWrite(listingFile(binding), () =>
      writeFileAtomic(join(this.options.dir, listingFile(binding)), new TextEncoder().encode(json)),
    )
  }

  /** Writes to one file one after another (an atomic rename never races another). */
  private queueWrite(name: string, write: () => Promise<void>): Promise<void> {
    const before = this.writes.get(name) ?? Promise.resolve()
    const next = before
      .catch(() => {})
      .then(async () => {
        await mkdir(this.options.dir, { recursive: true })
        await write()
      })
    this.writes.set(name, next)
    return next
  }

  private async readJson(name: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(join(this.options.dir, name), 'utf8'))
    } catch {
      return null
    }
  }

  private timer(callback: () => void, ms: number, repeat = false): unknown {
    if (this.options.setTimer && !repeat) return this.options.setTimer(callback, ms)
    if (repeat) return setInterval(callback, ms).unref()
    return setTimeout(callback, ms).unref()
  }

  private clear(handle: unknown): void {
    if (this.options.clearTimer) this.options.clearTimer(handle)
    clearTimeout(handle as ReturnType<typeof setTimeout>)
    clearInterval(handle as ReturnType<typeof setInterval>)
  }
}

const listingFile = (binding: Pick<ProjectFolderBinding, 'folderId'>) => `${binding.folderId}.json`

/** A listing without its scan time: written only when this changed. */
const listingContent = (listing: FolderListing) =>
  JSON.stringify({ ...listing, lastScanAt: undefined })

/** Reads with PF3's sharing-violation retry: another program writing the file is waited for. */
export async function readWithRetry(
  read: () => Promise<Uint8Array>,
  sleep: (ms: number) => Promise<void>,
  attempts = READ_ATTEMPTS,
): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    try {
      return new Uint8Array(await read())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (attempt >= attempts || !isSharingViolation(code)) throw error
      await sleep(READ_RETRY_MS * attempt)
    }
  }
}
