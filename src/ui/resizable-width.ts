/**
 * The width of a pane a handle resizes, remembered per pane (`resizeId`) in local storage: held
 * between `min` and what `maxWidth` allows in its container, and read back as `defaultWidth` when
 * nothing (or nothing readable) is stored. Storing the default forgets the stored width, so a reset
 * leaves no record. The tile split (`tile-split-width.ts`) and the dialog sidebar
 * (`dialog-sidebar-width.ts`) each make one with their own limits.
 */
import { safeLocalStorage } from './lib/safe-storage'
import { clamp } from '../units/numbers'

interface WidthPersistenceOptions<Default extends number | null> {
  /** The storage key before the pane's `resizeId`. */
  prefix: string
  /** The narrowest the pane can be. */
  min: number
  /** The widest the pane can be in a container `containerWidth` wide (0: not measured); never below `min`. */
  maxWidth: (containerWidth: number) => number
  /** The width with nothing stored (null: the pane's own default); a width that is not finite clamps to it. */
  defaultWidth: Default
}

/** The clamp, read and store of one kind of resizable pane. */
export function createWidthPersistence<Default extends number | null>({
  prefix,
  min,
  maxWidth,
  defaultWidth,
}: WidthPersistenceOptions<Default>) {
  const storageKey = (resizeId: string) => `${prefix}${resizeId}`

  /** `width` within the limits, in whole px, in a container `containerWidth` wide (0: not measured). */
  const clampWidth = (width: number, containerWidth = 0): number => {
    if (defaultWidth !== null && !Number.isFinite(width)) return defaultWidth
    return Math.round(clamp(width, min, maxWidth(containerWidth)))
  }

  /** The remembered width of the pane `resizeId`, or the default. */
  const read = (resizeId: string | undefined): number | Default => {
    if (!resizeId) return defaultWidth
    const stored = safeLocalStorage.get(storageKey(resizeId))
    const width = stored === null ? Number.NaN : Number(stored)
    return Number.isFinite(width) ? clampWidth(width) : defaultWidth
  }

  /** Remembers the width of the pane `resizeId`; null or the default (a reset) forgets it. */
  const store = (resizeId: string | undefined, width: number | null): void => {
    if (!resizeId) return
    if (width === null || width === defaultWidth) safeLocalStorage.remove(storageKey(resizeId))
    else safeLocalStorage.set(storageKey(resizeId), String(width))
  }

  return { clamp: clampWidth, read, store }
}
