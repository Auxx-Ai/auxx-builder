/**
 * The document windows' rules, free of Electron so `document-windows-policy.test.ts` runs them with
 * `node --test`, as `background.ts`'s. `document-windows.ts` wires them to `BrowserWindow` and IPC.
 *
 * - A window entry is what its renderer last reported (`DocumentWindowState`), plus the target it
 *   was made for until its renderer reports it (`pending`), so a second open of the same file or
 *   project while the window loads goes to it.
 * - `windowFor(target)`: the window that has the project, the document or the file. Paths are
 *   compared normalized, and case-folded on macOS and Windows (`pathKey`).
 * - `placeOpen(target, focused)`: that window (`existing`), else the focused window when it is
 *   empty (`reuse`), else a new one (DW1, DW2). A project's member goes to its project's window.
 * - One file, one window: `claim(windowId, path)` before a renderer opens a file it does not hold.
 *   The first claim wins; the second learns who holds it and hands over (the race of two windows
 *   opening one file). A claim ends when the window reports the file open (its documents hold it
 *   from then on), is released, or after `CLAIM_TTL_MS` (an open that never finished).
 */
import { posix, win32 } from 'node:path'
import type {
  DocumentWindowDocument,
  DocumentWindowState,
  DocumentWindowTarget,
} from '../../src/app-windows/document-window-host.ts'

export { DOCUMENT_WINDOW_CHANNELS, WINDOW_ID_ARGUMENT } from './document-window-channels.ts'

/** A claim not confirmed by a report within this long is dropped (an open that failed silently). */
export const CLAIM_TTL_MS = 60_000

/** How long a window's start target counts as its own before its renderer reports anything. */
export const PENDING_TTL_MS = 60_000

/** A window as the registry knows it. */
export interface DocumentWindowEntry extends DocumentWindowState {
  readonly windowId: string
  /** The target the window was made for, until its renderer reports it (or `PENDING_TTL_MS`). */
  readonly pending?: { readonly target: DocumentWindowTarget; readonly at: number }
  /** Order of creation, for "the first window". */
  readonly order: number
}

export type OpenPlacement =
  | { kind: 'existing'; windowId: string }
  | { kind: 'reuse'; windowId: string }
  | { kind: 'new' }

export type ClaimAnswer = { granted: true } | { granted: false; windowId: string }

/** `process.platform` values the path rule knows; anything else compares paths as POSIX. */
export type PathPlatform = NodeJS.Platform

/**
 * A file path as the registry compares it: normalized (`..`, `.`, doubled and trailing
 * separators), Windows separators unified, and case-folded where the file system ignores case by
 * default (macOS and Windows).
 */
export function pathKey(path: string, platform: PathPlatform): string {
  if (platform === 'win32') {
    const normal = win32.normalize(path).replace(/[\\/]+$/, '')
    return normal.toLowerCase()
  }
  const normal = posix.normalize(path)
  const trimmed = normal.length > 1 ? normal.replace(/\/+$/, '') : normal
  return platform === 'darwin' ? trimmed.normalize('NFC').toLowerCase() : trimmed
}

const holdsDocument = (documents: readonly DocumentWindowDocument[], id: string) =>
  documents.some((document) => document.libraryId === id)

/** Whether a reported state shows `target` (its pending start is then over). */
function stateShows(
  state: DocumentWindowState,
  target: DocumentWindowTarget,
  platform: PathPlatform,
): boolean {
  switch (target.kind) {
    case 'project':
      return state.projectId === target.projectId
    case 'document':
      return holdsDocument(state.documents, target.libraryId)
    case 'file': {
      const key = pathKey(target.path, platform)
      return state.documents.some(
        (document) =>
          document.filePath !== undefined && pathKey(document.filePath, platform) === key,
      )
    }
    case 'home':
      return true
  }
}

export interface DocumentWindowRegistryOptions {
  platform: PathPlatform
  /** The clock (tests pass their own). */
  now?: () => number
}

/** The registry of document windows: what each shows, where an open goes, who holds a file. */
export class DocumentWindowRegistry {
  private readonly windows = new Map<string, DocumentWindowEntry>()
  /** Claims by `pathKey`. */
  private readonly claims = new Map<string, { windowId: string; at: number }>()
  private order = 0
  private readonly platform: PathPlatform
  private readonly now: () => number

  constructor(options: DocumentWindowRegistryOptions) {
    this.platform = options.platform
    this.now = options.now ?? Date.now
  }

  /** A window made for `target` (null: the launch window or Home). */
  add(windowId: string, target: DocumentWindowTarget | null = null): DocumentWindowEntry {
    const live = target && target.kind !== 'home'
    const entry: DocumentWindowEntry = {
      windowId,
      documents: [],
      empty: !live,
      order: this.order++,
      ...(live ? { pending: { target, at: this.now() } } : {}),
    }
    this.windows.set(windowId, entry)
    if (target?.kind === 'file')
      this.claims.set(this.key(target.path), { windowId, at: this.now() })
    return entry
  }

  /** A window was given a new target (the hidden window revealed for it). */
  retarget(windowId: string, target: DocumentWindowTarget | null): void {
    const entry = this.windows.get(windowId)
    if (!entry) {
      this.add(windowId, target)
      return
    }
    const live = target && target.kind !== 'home'
    this.windows.set(windowId, {
      windowId,
      order: entry.order,
      documents: [],
      empty: !live,
      ...(live ? { pending: { target, at: this.now() } } : {}),
    })
    if (target?.kind === 'file')
      this.claims.set(this.key(target.path), { windowId, at: this.now() })
  }

  /** The renderer's report: replaces what the window shows; claims it now holds end. */
  update(windowId: string, state: DocumentWindowState): DocumentWindowEntry | undefined {
    const entry = this.windows.get(windowId)
    if (!entry) return undefined
    const pending =
      entry.pending &&
      !stateShows(state, entry.pending.target, this.platform) &&
      !this.expired(entry.pending.at, PENDING_TTL_MS)
        ? entry.pending
        : undefined
    const next: DocumentWindowEntry = {
      windowId,
      order: entry.order,
      documents: state.documents.map((document) => ({ ...document })),
      // A window still loading its target is not empty, whatever it reports meanwhile.
      empty: state.empty && !pending,
      ...(state.workspaceId !== undefined ? { workspaceId: state.workspaceId } : {}),
      ...(state.projectId !== undefined ? { projectId: state.projectId } : {}),
      // A report without a title keeps the one `setTitle` gave.
      ...(state.title !== undefined
        ? { title: state.title }
        : entry.title !== undefined
          ? { title: entry.title }
          : {}),
      ...(state.activeDocumentId !== undefined ? { activeDocumentId: state.activeDocumentId } : {}),
      ...(pending ? { pending } : {}),
    }
    this.windows.set(windowId, next)
    for (const document of next.documents)
      if (document.filePath !== undefined) {
        const key = this.key(document.filePath)
        if (this.claims.get(key)?.windowId === windowId) this.claims.delete(key)
      }
    return next
  }

  /** A window closed: its entry and claims go. */
  remove(windowId: string): void {
    this.windows.delete(windowId)
    for (const [key, claim] of this.claims) if (claim.windowId === windowId) this.claims.delete(key)
  }

  get(windowId: string): DocumentWindowEntry | undefined {
    return this.windows.get(windowId)
  }

  /** Every window, oldest first. */
  entries(): DocumentWindowEntry[] {
    return [...this.windows.values()].sort((a, b) => a.order - b.order)
  }

  /** The window that has `target`, if any (DW1, DW2: "already open in a window"). */
  windowFor(target: DocumentWindowTarget): string | undefined {
    switch (target.kind) {
      case 'home':
        return undefined
      case 'file':
        return this.holderOf(target.path)
      case 'project':
        return this.find(
          (entry) =>
            entry.projectId === target.projectId ||
            (entry.pending?.target.kind === 'project' &&
              entry.pending.target.projectId === target.projectId),
        )
      case 'document': {
        const holder = this.find(
          (entry) =>
            holdsDocument(entry.documents, target.libraryId) ||
            (entry.pending?.target.kind === 'document' &&
              entry.pending.target.libraryId === target.libraryId),
        )
        if (holder) return holder
        // A project's member opens in the project's window (DW1).
        return target.projectId
          ? this.windowFor({ kind: 'project', projectId: target.projectId })
          : undefined
      }
    }
  }

  /** Where an open of `target` goes, the focused window being `focusedId` (DW1, DW2). */
  placeOpen(target: DocumentWindowTarget, focusedId: string | undefined): OpenPlacement {
    const existing = this.windowFor(target)
    if (existing) return { kind: 'existing', windowId: existing }
    if (target.kind === 'home') return { kind: 'new' }
    const focused = focusedId === undefined ? undefined : this.windows.get(focusedId)
    if (focused?.empty) return { kind: 'reuse', windowId: focused.windowId }
    return { kind: 'new' }
  }

  /**
   * Window `windowId` is about to open the file at `path`: granted when no other window holds or
   * claimed it (the claim is then this window's), else the holder.
   */
  claim(windowId: string, path: string): ClaimAnswer {
    const holder = this.holderOf(path)
    if (holder !== undefined && holder !== windowId) return { granted: false, windowId: holder }
    const key = this.key(path)
    const reported = this.find(
      (entry) =>
        entry.windowId === windowId &&
        entry.documents.some(
          (document) => document.filePath !== undefined && this.key(document.filePath) === key,
        ),
    )
    if (!reported) this.claims.set(key, { windowId, at: this.now() })
    return { granted: true }
  }

  /** Window `windowId`'s claim on `path` ends (the open failed). */
  release(windowId: string, path: string): void {
    const key = this.key(path)
    if (this.claims.get(key)?.windowId === windowId) this.claims.delete(key)
  }

  /** The window that has the file at `path` open or claimed. */
  holderOf(path: string): string | undefined {
    const key = this.key(path)
    const open = this.find((entry) =>
      entry.documents.some(
        (document) => document.filePath !== undefined && this.key(document.filePath) === key,
      ),
    )
    if (open) return open
    const claim = this.claims.get(key)
    if (!claim) return undefined
    if (this.expired(claim.at, CLAIM_TTL_MS) || !this.windows.has(claim.windowId)) {
      this.claims.delete(key)
      return undefined
    }
    return claim.windowId
  }

  /**
   * The windows holding each of `paths` (DW6: the file writer's unwritten files mapped to the
   * windows that show them); a path no window holds is left out.
   */
  windowsForFiles(paths: Iterable<string>): Map<string, string[]> {
    const byWindow = new Map<string, string[]>()
    for (const path of paths) {
      const windowId = this.holderOf(path)
      if (windowId === undefined) continue
      const list = byWindow.get(windowId) ?? []
      list.push(path)
      byWindow.set(windowId, list)
    }
    return byWindow
  }

  /** The library ids every window but `windowId` holds (a flush leaves them to their window). */
  documentsOfOthers(windowId: string): string[] {
    const ids = new Set<string>()
    for (const entry of this.windows.values())
      if (entry.windowId !== windowId)
        for (const document of entry.documents) ids.add(document.libraryId)
    return [...ids]
  }

  private find(test: (entry: DocumentWindowEntry) => boolean): string | undefined {
    for (const entry of this.entries()) if (test(entry)) return entry.windowId
    return undefined
  }
  private key(path: string): string {
    return pathKey(path, this.platform)
  }
  private expired(at: number, ttl: number): boolean {
    return this.now() - at > ttl
  }
}

/**
 * Who answers which flush: closing one window of several flushes only its own documents; closing
 * the last, quitting, reloading the app's only window, the updater and the interval write give the
 * first listening window everything except what the other windows hold (`skip`), and each other
 * window its own.
 */
export interface FlushAssignment {
  windowId: string
  scope: 'own' | 'all'
  skip: string[]
}

export function assignFlush(
  registry: DocumentWindowRegistry,
  listening: readonly string[],
  only?: string,
): FlushAssignment[] {
  if (only !== undefined) {
    if (!listening.includes(only)) return []
    const others = listening.filter((id) => id !== only)
    return [
      others.length
        ? { windowId: only, scope: 'own', skip: [] }
        : { windowId: only, scope: 'all', skip: [] },
    ]
  }
  const ordered = [...listening].sort(
    (a, b) => (registry.get(a)?.order ?? Infinity) - (registry.get(b)?.order ?? Infinity),
  )
  return ordered.map((windowId, index) =>
    index === 0
      ? { windowId, scope: 'all', skip: registry.documentsOfOthers(windowId) }
      : { windowId, scope: 'own', skip: [] },
  )
}
