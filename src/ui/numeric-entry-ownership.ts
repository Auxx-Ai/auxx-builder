interface NumericEntryOwner {
  /** Refuse transfer while the current owner is applying an asynchronous edit. */
  release: () => boolean
}

export function createNumericEntryOwnership() {
  let active: NumericEntryOwner | null = null
  return {
    claim(owner: NumericEntryOwner): boolean {
      if (active !== owner && active && !active.release()) return false
      active = owner
      return true
    },
    release(owner: NumericEntryOwner) {
      if (active === owner) active = null
    },
  }
}

export const numericEntryOwnership = createNumericEntryOwnership()
