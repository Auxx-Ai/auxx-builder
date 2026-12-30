/** Notifications are shared; each subscriber selects the data it actually reads. */
export function createSheetStoreChanges() {
  const listeners = new Set<() => void>()
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    publish() {
      for (const listener of [...listeners]) listener()
    },
  }
}

export type SheetStoreChanges = ReturnType<typeof createSheetStoreChanges>

/** A selector must keep its snapshot when its selected values did not change. */
export function selectedSheetStoreSnapshot(read: () => readonly unknown[]) {
  let snapshot: readonly unknown[] | undefined
  return () => {
    const next = read()
    if (
      !snapshot ||
      snapshot.length !== next.length ||
      next.some((value, i) => !Object.is(value, snapshot?.[i]))
    )
      snapshot = next
    return snapshot
  }
}
