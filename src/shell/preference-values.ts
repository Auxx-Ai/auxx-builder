/**
 * Per-user preferences in local storage, guarded once: storage failures (unavailable storage,
 * quota, sandboxed frames, unreadable values) must never prevent editing or change the saved
 * design, so every read falls back and every write is skipped quietly.
 */

const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}

/** `window.localStorage`, or a store that holds nothing where reaching it throws. */
export function browserStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    return window.localStorage
  } catch {
    return NO_STORAGE
  }
}

/** This browser tab's `window.sessionStorage`, or a store that holds nothing where reaching it throws. */
export function browserTabStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    return window.sessionStorage
  } catch {
    return NO_STORAGE
  }
}

/** `parse` of the stored text for `key` (null when none); `fallback()` when anything throws. */
export function readStored<T>(
  storage: Pick<Storage, 'getItem'>,
  key: string,
  parse: (raw: string | null) => T,
  fallback: () => T,
): T {
  try {
    return parse(storage.getItem(key))
  } catch {
    return fallback()
  }
}

/** `validate` of the stored JSON value for `key` (null when none); `fallback()` when anything throws. */
export function readJson<T>(
  storage: Pick<Storage, 'getItem'>,
  key: string,
  validate: (value: unknown) => T,
  fallback: () => T,
): T {
  return readStored(storage, key, (raw) => validate(JSON.parse(raw ?? 'null')), fallback)
}

/** Stores the text `serialize` returns under `key`; a failure is ignored. */
export function writeStored(
  storage: Pick<Storage, 'setItem'>,
  key: string,
  serialize: () => string,
): void {
  try {
    storage.setItem(key, serialize())
  } catch {
    /* Local storage is optional. */
  }
}

/** Stores `value` as JSON under `key`; a failure is ignored. */
export function writeJson(storage: Pick<Storage, 'setItem'>, key: string, value: unknown): void {
  writeStored(storage, key, () => JSON.stringify(value))
}

/** Removes `key` from `storage`; a failure is ignored. */
export function removeStored(storage: Pick<Storage, 'removeItem'>, key: string): void {
  try {
    storage.removeItem(key)
  } catch {
    /* Optional browser storage. */
  }
}
