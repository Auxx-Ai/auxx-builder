/**
 * The account side of preferences as types and pure mapping: the `UserRoom` message a write travels
 * as, the D1 row it is kept in, and the port the store sends through. No implementation of the port
 * here: the cloud's attaches it to the store when the person is signed in; the zod schema of the
 * message lives with the room's contract.
 */
import type { PreferenceEntry, PreferenceEntryValue, StoredPreferences } from './types'

/**
 * `preference.set { id, entry, updatedAt }`: a preference written (or, with `entry: null`, reset
 * to its default) at `updatedAt`. Sent by a device and fanned out by the room to the person's
 * other connections; the newest `updatedAt` of an id wins.
 */
export interface PreferenceSetMessage {
  type: 'preference.set'
  id: string
  entry: PreferenceEntryValue | null
  /** Milliseconds since the epoch. */
  updatedAt: number
}

/** D1 `user_preference`: one row per preference not at its default (a reset deletes the row). */
export interface UserPreferenceRow {
  user_id: string
  id: string
  /** The `PreferenceEntryValue` as JSON. */
  value_json: string
  /** Milliseconds since the epoch. */
  updated_at: number
}

/**
 * Where the store sends writes made while signed in. The implementation sends them to the room
 * (or keeps them while offline) and calls the store's `acknowledge` once the room has them, and
 * `receive` for every message the room sends.
 */
export interface PreferenceSyncPort {
  send(messages: readonly PreferenceSetMessage[]): void
}

/** The row a write leaves in the account, or null for a reset (the row is deleted). */
export function preferenceRow(
  userId: string,
  message: PreferenceSetMessage,
): UserPreferenceRow | null {
  if (message.entry === null) return null
  return {
    user_id: userId,
    id: message.id,
    value_json: JSON.stringify(message.entry),
    updated_at: message.updatedAt,
  }
}

/** The message a stored row is sent as; null when its JSON is not an entry. */
export function preferenceRowMessage(row: UserPreferenceRow): PreferenceSetMessage | null {
  let entry: unknown
  try {
    entry = JSON.parse(row.value_json)
  } catch {
    return null
  }
  if (!isEntryValue(entry)) return null
  return { type: 'preference.set', id: row.id, entry, updatedAt: row.updated_at }
}

/** `{ value }` or `{ perApp }` (an object of app values). */
export function isEntryValue(value: unknown): value is PreferenceEntryValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if ('perApp' in value) {
    const perApp = (value as { perApp: unknown }).perApp
    return perApp !== null && typeof perApp === 'object' && !Array.isArray(perApp)
  }
  return 'value' in value
}

// ---- The account's rows on the device ---------------------------------

/** The account's saved values from its rows (resets carry none). */
export function accountEntries(
  rows: readonly PreferenceSetMessage[],
): Record<string, PreferenceEntry> {
  const entries: Record<string, PreferenceEntry> = {}
  for (const row of rows) {
    if (row.entry === null || !isEntryValue(row.entry)) continue
    const known = entries[row.id]
    if (!known || known.updatedAt < row.updatedAt)
      entries[row.id] = { ...row.entry, updatedAt: row.updatedAt }
  }
  return entries
}

/** An entry without its time, as JSON, for comparing two (undefined: no value, the default). */
const entryText = (entry: PreferenceEntry | undefined): string | undefined => {
  if (!entry) return undefined
  const { updatedAt: _at, ...value } = entry
  return JSON.stringify(value)
}

/** Whether two saved values are the same value, whenever each was written. */
export function sameEntry(a: PreferenceEntry | undefined, b: PreferenceEntry | undefined): boolean {
  return entryText(a) === entryText(b)
}

/**
 * Whether this device has preferences of its own to compare with an account at sign-in (UP14):
 * values changed from the default, or writes never sent (a reset left queued at sign-out).
 */
export function hasDeviceChanges(stored: StoredPreferences): boolean {
  return (
    Object.keys(stored.values).length > 0 ||
    stored.pending.length > 0 ||
    Object.keys(stored.cleared ?? {}).length > 0
  )
}

/**
 * The ids whose value on this device differs from the account's (UP14): set on one side only, or
 * set to another value; in the device's order, then the account's.
 */
export function preferenceDifferences(
  stored: StoredPreferences,
  rows: readonly PreferenceSetMessage[],
): string[] {
  const account = accountEntries(rows)
  const ids = new Set([
    ...Object.keys(stored.values),
    ...stored.pending,
    ...Object.keys(stored.cleared ?? {}),
    ...Object.keys(account),
  ])
  return [...ids].filter((id) => !sameEntry(stored.values[id], account[id]))
}
