/**
 * The device store of preferences, `auxx-preferences-v1`, and resolution: the value used is this
 * device's override, else the saved value (the account's cache signed in, this device's signed
 * out), else the default.
 *
 * - **Linked and split** (UP8): a preference of both apps saves one value until split, then one
 *   per app; joining keeps the builder's.
 * - **Saved only when changed**: writing the default is a reset; a reset deletes the value.
 * - **Sync** (UP3): signed in (`setAccount`), every write is queued in `pending` and sent through
 *   the attached `PreferenceSyncPort`; `receive` applies a message only when newer than what the
 *   device has, `applyAccountRows` the account's every row on connect. Signing out keeps the
 *   values (UP15) and the marks of writes not sent yet, so the next sign-in compares them with
 *   the account (`adoptAccount`, UP14) instead of losing them.
 * - **The move**: the first read with no `auxx-preferences-v1` reads each definition's old key
 *   once (only values that differ from the default); the old keys stay in place.
 * - **Storage failures never throw** (as `../preference-values.ts`): the store then lives in
 *   memory for the page session.
 *
 * No React: `hooks.ts` reads it in components.
 */
import { browserStorage, readStored, writeJson } from '../preference-values'
import {
  PREFERENCE_DEFINITIONS,
  type PreferenceId,
  type PreferenceValues,
  preferenceDefinition,
  isLinkedPreference,
} from './registry'
import {
  accountEntries,
  isEntryValue,
  type PreferenceSetMessage,
  type PreferenceSyncPort,
  sameEntry,
} from './sync'
import type {
  LegacyPreferenceSource,
  PreferenceApp,
  PreferenceDefinition,
  PreferenceEntry,
  PreferenceEntryValue,
  PreferenceState,
  StoredPreferences,
} from './types'

export const PREFERENCES_STORAGE_KEY = 'auxx-preferences-v1'

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

const emptyStore = (): StoredPreferences => ({ version: 1, values: {}, overrides: {}, pending: [] })

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const sameValue = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

function readEntries(value: unknown): Record<string, PreferenceEntry> {
  const entries: Record<string, PreferenceEntry> = {}
  if (!isPlainObject(value)) return entries
  for (const [id, entry] of Object.entries(value)) {
    if (!isEntryValue(entry)) continue
    const updatedAt = (entry as { updatedAt?: unknown }).updatedAt
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) continue
    entries[id] = entry as PreferenceEntry
  }
  return entries
}

/**
 * The stored value read field by field (an unreadable field is empty); null when the text is not
 * a version 1 store. Values of ids this release does not know are kept, so a newer release's are
 * not lost; values are validated when resolved, not here.
 */
export function parseStoredPreferences(raw: string): StoredPreferences | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isPlainObject(value) || value.version !== 1) return null
  const stored: StoredPreferences = {
    version: 1,
    values: readEntries(value.values),
    overrides: readEntries(value.overrides),
    pending: Array.isArray(value.pending)
      ? [...new Set(value.pending.filter((id): id is string => typeof id === 'string'))]
      : [],
  }
  if (isPlainObject(value.cleared)) {
    const cleared: Record<string, number> = {}
    for (const [id, at] of Object.entries(value.cleared))
      if (typeof at === 'number' && Number.isFinite(at)) cleared[id] = at
    if (Object.keys(cleared).length > 0) stored.cleared = cleared
  }
  if (typeof value.accountUserId === 'string') stored.accountUserId = value.accountUserId
  return stored
}

/**
 * The values of the old keys (the move): each definition's legacy value that is valid and not the
 * default, written at `at`. Keys that cannot be read are skipped.
 */
export function moveLegacyPreferences(
  storage: Pick<Storage, 'getItem'>,
  at: number,
): Record<string, PreferenceEntry> {
  const values: Record<string, PreferenceEntry> = {}
  for (const definition of Object.values(
    PREFERENCE_DEFINITIONS,
  ) as PreferenceDefinition<unknown>[]) {
    const legacy = definition.legacy
    if (!legacy) continue
    const sources = Array.isArray(legacy)
      ? (legacy as readonly LegacyPreferenceSource<unknown>[])
      : [legacy as LegacyPreferenceSource<unknown>]
    let read: unknown
    for (const source of sources) {
      const raw = readStored<string | null>(
        storage,
        source.key,
        (text) => text,
        () => null,
      )
      try {
        read = source.read(raw)
      } catch {
        read = undefined
      }
      if (read !== undefined) break
    }
    if (read === undefined) continue
    const value = definition.validate(read)
    if (value === undefined || sameValue(value, definition.default)) continue
    values[definition.id] = { value, updatedAt: at }
  }
  return values
}

/**
 * `auxx-preferences-v1` as saved, the old keys moved into it when there is none yet (`moved`:
 * the caller saves it, so the move happens once). Unreadable storage: an empty store, not moved.
 */
export function readStoredPreferences(
  storage: Pick<Storage, 'getItem'>,
  now: () => number = Date.now,
): { stored: StoredPreferences; moved: boolean } {
  const raw = readStored<string | null | undefined>(
    storage,
    PREFERENCES_STORAGE_KEY,
    (text) => text,
    () => undefined,
  )
  if (raw === undefined) return { stored: emptyStore(), moved: false }
  if (raw !== null) return { stored: parseStoredPreferences(raw) ?? emptyStore(), moved: false }
  return { stored: { ...emptyStore(), values: moveLegacyPreferences(storage, now()) }, moved: true }
}

/** The value an entry gives `app`, or undefined when it holds no valid one. */
function entryValue<T>(
  definition: PreferenceDefinition<T>,
  entry: PreferenceEntry | undefined,
  app: PreferenceApp | undefined,
): T | undefined {
  if (!entry) return undefined
  if ('perApp' in entry) {
    const apps = definition.apps === 'all' ? undefined : definition.apps
    const chosen = app && (!apps || apps.includes(app)) ? app : (apps?.[0] ?? 'builder')
    return definition.validate(entry.perApp[chosen])
  }
  return definition.validate(entry.value)
}

/** Resolution: override, else saved value, else default. */
export function resolvePreference<T>(
  stored: StoredPreferences,
  definition: PreferenceDefinition<T>,
  app?: PreferenceApp,
): PreferenceState<T> {
  const saved = entryValue(definition, stored.values[definition.id], app)
  const baseValue = saved === undefined ? definition.default : saved
  const override = entryValue(definition, stored.overrides[definition.id], app)
  const split = 'perApp' in (stored.values[definition.id] ?? {})
  if (override !== undefined)
    return {
      value: definition.mergeOverride ? definition.mergeOverride(baseValue, override) : override,
      source: 'override',
      baseValue,
      split,
      overridden: true,
    }
  return {
    value: baseValue,
    source: saved === undefined ? 'default' : 'value',
    baseValue,
    split,
    overridden: false,
  }
}

export interface PreferenceStoreOptions {
  storage?: PreferenceStorage
  now?: () => number
}

export interface PreferenceStore {
  /** The value `app` uses; `app` matters only for a split row (else the builder's is read). */
  get<K extends PreferenceId>(id: K, app?: PreferenceApp): PreferenceValues[K]
  /** The value with where it comes from, for a row; the same object until something changes. */
  state<K extends PreferenceId>(id: K, app?: PreferenceApp): PreferenceState<PreferenceValues[K]>
  /**
   * Writes `value` (refused, false, when invalid). On a split row `app` writes that app's value
   * only, without it both; writing the default of an unsplit row is a reset.
   */
  set<K extends PreferenceId>(id: K, value: PreferenceValues[K], app?: PreferenceApp): boolean
  /** Back to the default: the saved value is deleted (and, signed in, the account's row). */
  reset(id: PreferenceId): void
  /** Set separately per app (UP8): both apps start from the current value. Linked rows only. */
  split(id: PreferenceId): void
  /** Joined again (UP8): both apps take the builder's value. */
  join(id: PreferenceId): void
  /** A value on this device only (UP11); not synced. */
  setOverride<K extends PreferenceId>(
    id: K,
    value: PreferenceValues[K],
    app?: PreferenceApp,
  ): boolean
  clearOverride(id: PreferenceId): void
  /** This device › Overrides › Clear all. */
  clearOverrides(): void
  /** Ids with a device override. */
  overrides(): string[]
  /**
   * Signed in as `userId`, or signed out (null). The values stay either way (UP15). Signing out
   * keeps the marks of writes not sent yet (`pending`, `cleared`; nothing is sent while signed
   * out), so the next sign-in's comparison (`adoptAccount`) still sees them; a change to another
   * account drops them, so nothing queued for one account is sent to another.
   */
  setAccount(userId: string | null): void
  accountUserId(): string | undefined
  /** Attaches the account's port (one at a time); queued writes are sent at once when signed in. */
  attachSync(port: PreferenceSyncPort): () => void
  /** The queued writes as messages (the values as they are now). */
  pendingMessages(): PreferenceSetMessage[]
  /** The room has the write of `id` at `updatedAt`: removed from the queue unless written since. */
  acknowledge(id: string, updatedAt: number): void
  /** A write from the account: applied when newer than this device's (true when applied). */
  receive(message: PreferenceSetMessage): boolean
  /** The newest `updatedAt` of the saved values and resets (0 with none), for the room's catch-up. */
  newestUpdatedAt(): number
  /**
   * The account's every row, on connect: each applied when newer; a value this device has that the
   * account has no row of and that is not queued was reset elsewhere, and goes.
   */
  applyAccountRows(rows: readonly PreferenceSetMessage[]): void
  /**
   * Signing in as `userId` where this device's values are not that account's yet (the first
   * sign-in here, after a sign-out, or another account; UP14): `keep: 'account'` takes the
   * account's values (Use account's, or nothing to ask); `keep: 'device'` keeps this device's and
   * queues each that differs for the account, a value the account has and this device has not as
   * a reset (Keep this device's, or an empty account). Overrides stay (UP11).
   */
  adoptAccount(
    userId: string,
    rows: readonly PreferenceSetMessage[],
    keep: 'account' | 'device',
  ): void
  /** The whole saved store (a copy is not made: do not change it). */
  snapshot(): StoredPreferences
  subscribe(listener: () => void): () => void
  /** Reads storage again (another tab wrote it) and tells the subscribers. */
  reload(): void
  /**
   * Values this page uses whatever is saved, for a page with a look of its own (a shared design's);
   * never written. They replace earlier ones; the result ends them.
   */
  pin(values: Partial<PreferenceValues>): () => void
}

export function createPreferenceStore(options: PreferenceStoreOptions = {}): PreferenceStore {
  const storage = options.storage ?? browserStorage()
  const now = options.now ?? Date.now
  const first = readStoredPreferences(storage, now)
  let stored = first.stored
  if (first.moved) writeJson(storage, PREFERENCES_STORAGE_KEY, stored)
  const listeners = new Set<() => void>()
  let states = new Map<string, PreferenceState<unknown>>()
  let port: PreferenceSyncPort | null = null
  let pinned: Partial<PreferenceValues> = {}

  const definitionOf = (id: string) => {
    const definition = preferenceDefinition(id)
    if (!definition) throw new Error(`Unknown preference ${id}`)
    return definition
  }
  const changed = () => {
    states = new Map()
    for (const listener of [...listeners]) listener()
  }
  const save = () => {
    writeJson(storage, PREFERENCES_STORAGE_KEY, stored)
    changed()
  }
  /** A time after every write of `id` this device knows, so an edit always counts as newer. */
  const stamp = (id: string) => {
    const previous = Math.max(
      stored.values[id]?.updatedAt ?? 0,
      stored.cleared?.[id] ?? 0,
      stored.overrides[id]?.updatedAt ?? 0,
    )
    return Math.max(now(), previous + 1)
  }
  const message = (id: string): PreferenceSetMessage | null => {
    const entry = stored.values[id]
    if (entry) {
      const { updatedAt, ...value } = entry
      return { type: 'preference.set', id, entry: value as PreferenceEntryValue, updatedAt }
    }
    const at = stored.cleared?.[id]
    return at === undefined ? null : { type: 'preference.set', id, entry: null, updatedAt: at }
  }
  /** Queues and sends a write of the saved value of `id` when signed in. */
  const queue = (id: string) => {
    if (stored.accountUserId === undefined) return
    if (!stored.pending.includes(id)) stored.pending = [...stored.pending, id]
    const sent = message(id)
    if (sent && port) port.send([sent])
  }
  const putValue = (id: string, entry: PreferenceEntry | undefined) => {
    const values = { ...stored.values }
    const cleared = { ...stored.cleared }
    if (entry) {
      values[id] = entry
      delete cleared[id]
    } else {
      delete values[id]
      if (stored.accountUserId !== undefined) cleared[id] = stamp(id)
    }
    stored = { ...stored, values }
    if (Object.keys(cleared).length > 0) stored.cleared = cleared
    else delete stored.cleared
  }
  const write = (id: string, entry: PreferenceEntry | undefined) => {
    putValue(id, entry)
    queue(id)
    save()
  }

  const store: PreferenceStore = {
    get(id, app) {
      return store.state(id, app).value
    },
    state(id, app) {
      const key = `${id}|${app ?? ''}`
      let state = states.get(key)
      if (!state) {
        state = resolvePreference(stored, definitionOf(id), app)
        if (Object.hasOwn(pinned, id)) state = { ...state, value: pinned[id] }
        states.set(key, state)
      }
      return state as PreferenceState<PreferenceValues[typeof id]>
    },
    set(id, raw, app) {
      const definition = definitionOf(id)
      const value = definition.validate(raw)
      if (value === undefined) return false
      const current = stored.values[id]
      if (current && 'perApp' in current) {
        const perApp =
          app === undefined ? { builder: value, pdf: value } : { ...current.perApp, [app]: value }
        if (sameValue(perApp, current.perApp)) return true
        write(id, { perApp, updatedAt: stamp(id) })
        return true
      }
      if (sameValue(value, definition.default)) {
        if (current) write(id, undefined)
        return true
      }
      if (current && sameValue(current.value, value)) return true
      write(id, { value, updatedAt: stamp(id) })
      return true
    },
    reset(id) {
      definitionOf(id)
      if (!stored.values[id]) return
      write(id, undefined)
    },
    split(id) {
      const definition = definitionOf(id)
      if (!isLinkedPreference(definition) || 'perApp' in (stored.values[id] ?? {})) return
      const value = store.state(id).baseValue
      write(id, { perApp: { builder: value, pdf: value }, updatedAt: stamp(id) })
    },
    join(id) {
      const definition = definitionOf(id)
      const current = stored.values[id]
      if (!current || !('perApp' in current)) return
      const value = entryValue(definition, current, 'builder') ?? definition.default
      write(id, sameValue(value, definition.default) ? undefined : { value, updatedAt: stamp(id) })
    },
    setOverride(id, raw, app) {
      const definition = definitionOf(id)
      const value = definition.validate(raw)
      if (value === undefined) return false
      const current = stored.overrides[id]
      const entry: PreferenceEntry =
        isLinkedPreference(definition) && app !== undefined && 'perApp' in (stored.values[id] ?? {})
          ? {
              perApp: {
                ...(current && 'perApp' in current ? current.perApp : {}),
                [app]: value,
              },
              updatedAt: stamp(id),
            }
          : { value, updatedAt: stamp(id) }
      stored = { ...stored, overrides: { ...stored.overrides, [id]: entry } }
      save()
      return true
    },
    clearOverride(id) {
      if (!stored.overrides[id]) return
      const overrides = { ...stored.overrides }
      delete overrides[id]
      stored = { ...stored, overrides }
      save()
    },
    clearOverrides() {
      if (Object.keys(stored.overrides).length === 0) return
      stored = { ...stored, overrides: {} }
      save()
    },
    overrides: () => Object.keys(stored.overrides),
    setAccount(userId) {
      const next = userId ?? undefined
      if (next === stored.accountUserId) return
      if (next === undefined) {
        // Signed out: the marks of unsent writes stay for the next sign-in's comparison.
        const { accountUserId: _account, ...rest } = stored
        stored = rest
        save()
        return
      }
      const { cleared: _cleared, accountUserId: _account, ...rest } = stored
      stored = { ...rest, pending: [], accountUserId: next }
      save()
      if (port) store.attachSync(port)
    },
    accountUserId: () => stored.accountUserId,
    attachSync(next) {
      port = next
      const queued = store.pendingMessages()
      if (stored.accountUserId !== undefined && queued.length > 0) next.send(queued)
      return () => {
        if (port === next) port = null
      }
    },
    pendingMessages() {
      return stored.pending.flatMap((id) => message(id) ?? [])
    },
    acknowledge(id, updatedAt) {
      if (!stored.pending.includes(id)) return
      const latest = Math.max(stored.values[id]?.updatedAt ?? 0, stored.cleared?.[id] ?? 0)
      if (latest > updatedAt) return
      stored = { ...stored, pending: stored.pending.filter((pending) => pending !== id) }
      if (stored.cleared?.[id] !== undefined) {
        const cleared = { ...stored.cleared }
        delete cleared[id]
        if (Object.keys(cleared).length > 0) stored.cleared = cleared
        else delete stored.cleared
      }
      save()
    },
    receive(incoming) {
      if (incoming.type !== 'preference.set' || !Number.isFinite(incoming.updatedAt)) return false
      const local = Math.max(
        stored.values[incoming.id]?.updatedAt ?? -1,
        stored.cleared?.[incoming.id] ?? -1,
      )
      if (incoming.updatedAt <= local) return false
      if (incoming.entry !== null && !isEntryValue(incoming.entry)) return false
      putValue(
        incoming.id,
        incoming.entry === null ? undefined : { ...incoming.entry, updatedAt: incoming.updatedAt },
      )
      // The account's write is newer: nothing of this device's is left to send for the id.
      stored.pending = stored.pending.filter((pending) => pending !== incoming.id)
      if (stored.cleared?.[incoming.id] !== undefined) {
        const cleared = { ...stored.cleared }
        delete cleared[incoming.id]
        if (Object.keys(cleared).length > 0) stored.cleared = cleared
        else delete stored.cleared
      }
      save()
      return true
    },
    newestUpdatedAt() {
      let newest = 0
      for (const entry of Object.values(stored.values)) newest = Math.max(newest, entry.updatedAt)
      for (const at of Object.values(stored.cleared ?? {})) newest = Math.max(newest, at)
      return newest
    },
    applyAccountRows(rows) {
      const account = accountEntries(rows)
      const cleared = { ...stored.cleared }
      const values = { ...stored.values }
      let pending = stored.pending
      let changedAny = false
      for (const [id, entry] of Object.entries(account)) {
        const local = Math.max(values[id]?.updatedAt ?? -1, cleared[id] ?? -1)
        if (entry.updatedAt <= local) continue
        values[id] = entry
        delete cleared[id]
        pending = pending.filter((queued) => queued !== id)
        changedAny = true
      }
      for (const id of Object.keys(values)) {
        if (account[id] || pending.includes(id)) continue
        delete values[id]
        changedAny = true
      }
      if (!changedAny) return
      stored = { ...stored, values, pending }
      if (Object.keys(cleared).length > 0) stored.cleared = cleared
      else delete stored.cleared
      save()
    },
    adoptAccount(userId, rows, keep) {
      const account = accountEntries(rows)
      const device = stored.values
      const next: StoredPreferences = {
        ...stored,
        values: { ...account },
        pending: [],
        accountUserId: userId,
      }
      delete next.cleared
      if (keep === 'device') {
        const cleared: Record<string, number> = {}
        const at = now()
        for (const id of new Set([...Object.keys(device), ...Object.keys(account)])) {
          if (sameEntry(device[id], account[id])) continue
          // Later than the account's write, so the room keeps it (newest wins, UP3).
          const after = Math.max(at, (account[id]?.updatedAt ?? 0) + 1)
          const mine = device[id]
          if (mine) next.values[id] = { ...mine, updatedAt: Math.max(after, mine.updatedAt) }
          else {
            delete next.values[id]
            cleared[id] = after
          }
          next.pending.push(id)
        }
        if (Object.keys(cleared).length > 0) next.cleared = cleared
      }
      stored = next
      save()
      if (port) store.attachSync(port)
    },
    snapshot: () => stored,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    reload() {
      stored = readStoredPreferences(storage, now).stored
      changed()
    },
    pin(values) {
      pinned = values
      changed()
      return () => {
        if (pinned !== values) return
        pinned = {}
        changed()
      }
    },
  }
  return store
}

let browserStore: PreferenceStore | null = null

/**
 * This browser's store, made on first use; other tabs' writes reach it through the `storage` event
 * (without the room).
 */
export function preferenceStore(): PreferenceStore {
  if (browserStore) return browserStore
  const store = createPreferenceStore()
  browserStore = store
  try {
    globalThis.addEventListener?.('storage', (event: StorageEvent) => {
      if (event.key === PREFERENCES_STORAGE_KEY || event.key === null) store.reload()
    })
  } catch {
    /* No window (a worker or a test): no other tabs to follow. */
  }
  return store
}

/** The value `app` uses, outside React. */
export function preference<K extends PreferenceId>(
  id: K,
  app?: PreferenceApp,
): PreferenceValues[K] {
  return preferenceStore().get(id, app)
}

export function preferenceState<K extends PreferenceId>(
  id: K,
  app?: PreferenceApp,
): PreferenceState<PreferenceValues[K]> {
  return preferenceStore().state(id, app)
}

export function setPreference<K extends PreferenceId>(
  id: K,
  value: PreferenceValues[K],
  app?: PreferenceApp,
): boolean {
  return preferenceStore().set(id, value, app)
}

export function resetPreference(id: PreferenceId): void {
  preferenceStore().reset(id)
}

export function splitPreference(id: PreferenceId): void {
  preferenceStore().split(id)
}

export function joinPreference(id: PreferenceId): void {
  preferenceStore().join(id)
}

export function setPreferenceOverride<K extends PreferenceId>(
  id: K,
  value: PreferenceValues[K],
  app?: PreferenceApp,
): boolean {
  return preferenceStore().setOverride(id, value, app)
}

export function clearPreferenceOverride(id: PreferenceId): void {
  preferenceStore().clearOverride(id)
}

/** Tests only: forget the browser's store so the next use reads storage again. */
export function resetPreferenceStoreForTests(): void {
  browserStore = null
}
