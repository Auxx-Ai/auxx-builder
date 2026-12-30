/**
 * One read of the stored index at a time, shared by the Drawing index panel (`useDrawingIndex`) and
 * the settings page's level review (`../level-review-entry.ts`).
 */

/** While the store is written, a list reads it again at most this often. */
export const RUN_REFRESH_MS = 1000

/**
 * Reads one at a time (the panel's store reads): `request` while one goes runs the newest request
 * once after it (a refresh), or with `replace` cancels the one going first (other documents).
 */
export class SerialReads {
  private running: AbortController | null = null
  private queued: ((signal: AbortSignal) => Promise<void>) | null = null
  private disposed = false

  request(read: (signal: AbortSignal) => Promise<void>, replace = false): void {
    if (this.disposed) return
    this.queued = read
    if (!this.running) this.next()
    else if (replace) this.running.abort()
  }

  /** Whether a read is going (tests). */
  get busy(): boolean {
    return !!this.running
  }

  private next() {
    const read = this.queued
    this.queued = null
    if (!read || this.disposed) return
    const controller = new AbortController()
    this.running = controller
    void read(controller.signal)
      .catch(() => {})
      .finally(() => {
        this.running = null
        this.next()
      })
  }

  /** Cancels the read going and drops the one waiting. */
  dispose(): void {
    this.disposed = true
    this.queued = null
    this.running?.abort()
  }
}
