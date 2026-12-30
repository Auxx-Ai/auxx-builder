/**
 * The runtime's event log: the last cell writes and command calls, in order, so "why did this
 * change" is answered by reading it (`window.editor.debug().entries()` in development). A ring
 * buffer: past its capacity the oldest entry goes. Off, it records nothing.
 */

export type EditorLogEntry =
  | {
      readonly kind: 'write'
      /** The cell's name (`'selection.selection'`). */
      readonly name: string
      readonly previous: unknown
      readonly next: unknown
      readonly time: number
    }
  | {
      readonly kind: 'command'
      readonly name: string
      readonly time: number
      /** A short description of what it returned (or threw), not the value itself. */
      readonly result: string
    }

export interface EditorEventLog {
  readonly capacity: number
  enabled: boolean
  /** The entries, oldest first. */
  entries(): EditorLogEntry[]
  clear(): void
  write(name: string, previous: unknown, next: unknown): void
  command(name: string, result: string): void
}

export const DEFAULT_LOG_CAPACITY = 500

const MAX_TEXT = 60

/** A short description of a value for the log: no deep copies, nothing kept alive. */
export function summarize(value: unknown): string {
  if (value === null || value === undefined) return String(value)
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value)
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value)
    case 'function':
      return 'function'
    case 'symbol':
      return value.toString()
  }
  if (Array.isArray(value)) return `array(${value.length})`
  if (value instanceof Promise) return 'promise'
  if (value instanceof Error) return `error: ${summarize(value.message)}`
  const name = (value as { constructor?: { name?: string } }).constructor?.name
  return name && name !== 'Object' ? name : 'object'
}

export function createEventLog({
  capacity = DEFAULT_LOG_CAPACITY,
  enabled = false,
  now = () => performance.now(),
}: {
  capacity?: number
  enabled?: boolean
  now?: () => number
} = {}): EditorEventLog {
  const size = Math.max(1, Math.floor(capacity))
  const ring: (EditorLogEntry | undefined)[] = new Array(size)
  let next = 0
  let count = 0
  const push = (entry: EditorLogEntry) => {
    ring[next] = entry
    next = (next + 1) % size
    count = Math.min(count + 1, size)
  }
  const log: EditorEventLog = {
    capacity: size,
    enabled,
    entries() {
      const out: EditorLogEntry[] = []
      const start = (next - count + size) % size
      for (let i = 0; i < count; i += 1) out.push(ring[(start + i) % size]!)
      return out
    },
    clear() {
      ring.fill(undefined)
      next = 0
      count = 0
    },
    write(name, previous, value) {
      if (log.enabled) push({ kind: 'write', name, previous, next: value, time: now() })
    },
    command(name, result) {
      if (log.enabled) push({ kind: 'command', name, time: now(), result })
    },
  }
  return log
}
