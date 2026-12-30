/**
 * Who else is in a live document, and where: the plain store between a live session's transport and
 * the presence UI. No sockets and no React: the app's live controller writes the room's roster,
 * pointers and remote edits into it and reads the tab's own presence and pointer out of it; the UI
 * subscribes (`useSyncExternalStore`) and calls the setters.
 *
 * Generic (LD9): a "view" is whatever the kind's pointer lives in (a design view's id, a PDF page,
 * an estimate grid); a point is the kind's own coordinates (a design's: model millimeters).
 * Selections are never here.
 */

/** A colleague's tab in the room. Several tabs of one person each have their own entry. */
export interface PresencePeer {
  tabId: string
  userId: string
  /** Display name; the user id until the organization's members are known. */
  name: string
  /** Two letters for the avatar. */
  initials: string
  /** The person's color (LD5a), from `presenceColor(userId)`. */
  color: string
  readOnly: boolean
  /** The active view first, then the other open ones (LD5d); empty when unknown. */
  views: readonly string[]
}

export interface PresencePointer {
  tabId: string
  view: string
  point: readonly [number, number, number]
  /** Milliseconds (the store's clock) it last moved: the name fades when it rests (LD5c). */
  movedAt: number
}

/** A colleague's edit that just landed (LD5f): highlighted in their color, fading. */
export interface PresenceRemoteEdit {
  key: number
  userId: string
  /** The records it changed (a design's element ids). */
  ids: readonly string[]
  at: number
}

export interface PresenceSnapshot {
  /** False until the room has the tab; the UI shows nothing then. */
  connected: boolean
  /** Other tabs only, in the room's order. */
  peers: readonly PresencePeer[]
  pointers: ReadonlyMap<string, PresencePointer>
  remoteEdits: readonly PresenceRemoteEdit[]
  /** The tab this one follows (LD5e) and the tile Follow was started from. */
  following: { tabId: string; tile: string | null } | null
  /** Preferences: others' pointers hidden (LD5). */
  pointersHidden: boolean
  /** This tab's own views (active first), as last set by the UI. */
  localViews: readonly string[]
  /** This tab's own pointer, as last set by the UI; null when off every view. */
  localPointer: { view: string; point: readonly [number, number, number] } | null
}

/** The six person colors of the mockup (LD5a); kept off the snap and sketch colors. */
export const PRESENCE_COLORS = [
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#ca8a04',
  '#16a34a',
  '#ea580c',
] as const

/** A person's color: the same in every tab, from their user id. */
export function presenceColor(userId: string): string {
  let hash = 0
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) | 0
  return PRESENCE_COLORS[Math.abs(hash) % PRESENCE_COLORS.length]
}

/** Two letters of a name ("Eva Berg" → "EB", "eva" → "EV"). */
export function presenceInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0].slice(0, 2)
  return letters.toUpperCase()
}

/** How long a remote edit stays highlighted (LD5f), in milliseconds. */
export const REMOTE_EDIT_HIGHLIGHT_MS = 1500
/** A pointer that has not moved for this long is dropped. */
export const POINTER_STALE_MS = 30_000

export interface PresenceStoreOptions {
  now?: () => number
}

export class PresenceStore {
  private snapshot: PresenceSnapshot = {
    connected: false,
    peers: [],
    pointers: new Map(),
    remoteEdits: [],
    following: null,
    pointersHidden: false,
    localViews: [],
    localPointer: null,
  }
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number
  private nextEditKey = 1

  constructor(options: PresenceStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now())
  }

  /** For `useSyncExternalStore`: a new object after every change. */
  getSnapshot = (): PresenceSnapshot => this.snapshot
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // --- Written by the live controller (the room's side) -----------------------------------------

  setConnected(connected: boolean): void {
    if (connected === this.snapshot.connected) return
    this.update(
      connected ? { connected } : { connected, peers: [], pointers: new Map(), following: null },
    )
  }

  /** The room's roster, less this tab. Pointers and Follow of tabs that left go. */
  setPeers(peers: readonly PresencePeer[]): void {
    const ids = new Set(peers.map((peer) => peer.tabId))
    const pointers = new Map([...this.snapshot.pointers].filter(([tabId]) => ids.has(tabId)))
    const following =
      this.snapshot.following && ids.has(this.snapshot.following.tabId)
        ? this.snapshot.following
        : null
    this.update({ peers, pointers, following })
  }

  /** A colleague's pointer moved, or left the view (`point` null). */
  setPointer(tabId: string, view: string, point: readonly [number, number, number] | null): void {
    const pointers = new Map(this.snapshot.pointers)
    if (point) pointers.set(tabId, { tabId, view, point, movedAt: this.now() })
    else pointers.delete(tabId)
    this.update({ pointers })
  }

  /** A colleague's edit landed (LD5f). */
  noteRemoteEdit(userId: string, ids: readonly string[]): void {
    if (!ids.length) return
    const at = this.now()
    const remoteEdits = [
      ...this.snapshot.remoteEdits.filter((edit) => at - edit.at < REMOTE_EDIT_HIGHLIGHT_MS),
      { key: this.nextEditKey++, userId, ids, at },
    ]
    this.update({ remoteEdits })
  }

  /** Drops faded highlights and stale pointers; the UI calls it on its animation tick. */
  prune(): void {
    const at = this.now()
    const remoteEdits = this.snapshot.remoteEdits.filter(
      (edit) => at - edit.at < REMOTE_EDIT_HIGHLIGHT_MS,
    )
    const pointers = new Map(
      [...this.snapshot.pointers].filter(([, pointer]) => at - pointer.movedAt < POINTER_STALE_MS),
    )
    if (
      remoteEdits.length !== this.snapshot.remoteEdits.length ||
      pointers.size !== this.snapshot.pointers.size
    )
      this.update({ remoteEdits, pointers })
  }

  // --- Written by the UI (this tab's side) -------------------------------------------------------

  /** This tab's views, active first (LD5d). The controller sends them as presence. */
  setLocalViews(views: readonly string[]): void {
    const same =
      views.length === this.snapshot.localViews.length &&
      views.every((view, i) => view === this.snapshot.localViews[i])
    if (!same) this.update({ localViews: [...views] })
  }

  /** This tab's pointer; the controller throttles and sends it only while somebody is there. */
  setLocalPointer(view: string | null, point: readonly [number, number, number] | null): void {
    const next = view && point ? { view, point } : null
    const prev = this.snapshot.localPointer
    if (!next && !prev) return
    this.update({ localPointer: next })
  }

  follow(tabId: string, tile: string | null): void {
    this.update({ following: { tabId, tile } })
  }
  stopFollowing(): void {
    if (this.snapshot.following) this.update({ following: null })
  }
  setPointersHidden(pointersHidden: boolean): void {
    if (pointersHidden !== this.snapshot.pointersHidden) this.update({ pointersHidden })
  }

  // --- Reads -------------------------------------------------------------------------------------

  /** Peers with `view` active (a filled dot, LD5b) and with it open in another tile (a ring). */
  peersIn(view: string): { active: PresencePeer[]; open: PresencePeer[] } {
    const active: PresencePeer[] = []
    const open: PresencePeer[] = []
    for (const peer of this.snapshot.peers) {
      if (peer.views[0] === view) active.push(peer)
      else if (peer.views.includes(view)) open.push(peer)
    }
    return { active, open }
  }

  /** Whether any colleague has `view` open: the tab sends pointers only then (LD5). */
  someoneIn(view: string): boolean {
    return this.snapshot.peers.some((peer) => peer.views.includes(view))
  }

  private update(patch: Partial<PresenceSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of [...this.listeners]) listener()
  }
}
