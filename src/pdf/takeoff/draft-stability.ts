/**
 * What keeps the condition dialog's redraws small: its rows are memoized, so a value a row reads
 * must stay the same object unless it changed, and the Name's text lives outside the draft, so a
 * key redraws only what reads it.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * `next` with each part that equals `previous`'s replaced by `previous`'s own object, and `previous`
 * itself when nothing differs. The draft's edit clones the whole type, so without this every field
 * default and the pricing would be new objects after any edit. For plain saved data; the result
 * equals `next`.
 */
export function keepUnchanged<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous
  if (Array.isArray(previous) && Array.isArray(next)) {
    const items = next.map((item, index) =>
      index < previous.length ? keepUnchanged(previous[index], item) : item,
    )
    const same =
      items.length === previous.length && items.every((item, index) => item === previous[index])
    return same ? previous : (items as T)
  }
  if (isRecord(previous) && isRecord(next)) {
    const out: Record<string, unknown> = {}
    const keys = Object.keys(next)
    let same = keys.length === Object.keys(previous).length
    for (const key of keys) {
      const held = key in previous
      out[key] = held ? keepUnchanged(previous[key], next[key]) : next[key]
      if (!held || out[key] !== previous[key]) same = false
    }
    return same ? previous : (out as T)
  }
  return next
}

/** A text as it is typed, read with `useSyncExternalStore` by the few things that follow it. */
export interface TypedText {
  get(): string
  set(text: string): void
  subscribe(listener: () => void): () => void
}

export function typedText(initial: string): TypedText {
  let text = initial
  const listeners = new Set<() => void>()
  return {
    get: () => text,
    set(next) {
      if (next === text) return
      text = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
