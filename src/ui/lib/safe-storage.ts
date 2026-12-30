/**
 * Local storage that never throws: a blocked or full storage (private mode, a sandboxed frame, the
 * quota) reads as nothing stored and drops the write, so a remembered choice simply lasts until
 * the page is left.
 */
export const safeLocalStorage = {
  /** The value stored under `key`; null when there is none or storage cannot be read. */
  get(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  /** Stores `value` under `key`, or does nothing when storage is blocked. */
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value)
    } catch {}
  },
  /** Forgets `key`, or does nothing when storage is blocked. */
  remove(key: string): void {
    try {
      localStorage.removeItem(key)
    } catch {}
  },
}
