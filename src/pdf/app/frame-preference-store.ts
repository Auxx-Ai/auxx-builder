/**
 * The store the frame preferences' fields share (`navigator-preference.ts`,
 * `page-rail-preference.ts`, `sheet-bar-preference.ts`): one field of the frame preference in a
 * `SectionStateStore`, read once, and written per task only when it changed, over the stored value
 * as it is then (`writePdfFrameFields`).
 */
import { SectionStateStore } from '../../ui/section-state'

/** The storage the frame preference is read from and written to. */
export type FramePreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

/** A store of the frame preference field `T`, read from `read` and written through `write`. */
export function createFramePreferenceStore<T extends object>(
  read: () => T,
  write: (value: T) => void,
  schedule?: (flush: () => void) => void,
): SectionStateStore<Readonly<T>> {
  let written: Readonly<T> | null = null
  return new SectionStateStore<Readonly<T>>({
    read: () => {
      written = read()
      return written
    },
    write: (value) => {
      if (value === written) return
      written = value
      write(value)
    },
    openOf: () => undefined,
    ...(schedule ? { schedule } : {}),
  })
}

/** An accessor that makes the shared instance with `create` on first use. */
export function sharedOnFirstUse<S>(create: () => S): () => S {
  let shared: S | null = null
  return () => {
    shared ??= create()
    return shared
  }
}
