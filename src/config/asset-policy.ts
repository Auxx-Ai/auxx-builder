/** The asset store (`src/persistence/asset-store.ts`): storage policy, never saved design data. */
export const ASSET_STORE = Object.freeze({
  /**
   * A stored file no saved design names is released only after it went unused this long: the undo
   * history of another open tab may still bring its record back, and the scan cannot see that.
   */
  graceDays: 7,
  /**
   * A file larger than this is stored in parts of this size. Chromium refuses an IndexedDB value
   * over 133,169,152 bytes (127 MiB) with an `UnknownError`, so a received volume of 164 MB could
   * not be stored as one value; half the limit leaves room for the value's own overhead.
   */
  partBytes: 64 * 1024 * 1024,
} as const)
