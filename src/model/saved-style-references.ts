/**
 * The saved style references of one record or document field: every `lineStyleId`
 * (`line-styles.ts`) and every pattern ref (`patterns.ts`), found in one walk of its JSON. The
 * design validation checks both kinds on every record, so a pass shares the walk through a
 * `StyleReferenceMemo` instead of reading the whole document once per kind. Headless-neutral.
 */

/** The saved fields that name a line style, a line pattern or a fill pattern. */
export type StyleReferenceKey =
  | 'lineStyleId'
  | 'patternId'
  | 'cutPattern'
  | 'surfacePattern'
  | 'linePattern'

export interface SavedStyleReference {
  key: StyleReferenceKey
  /** The nearest key above the reference (array indexes left out), else the owner's. */
  parentKey: string
  /** The field path below the owner, `/`-separated, ending in `key`. */
  path: string
  value: unknown
}

/**
 * The references of each object walked so far in one validation pass, held by its record context:
 * a new pass starts with none, so a record edited in place between passes is walked again.
 */
export type StyleReferenceMemo = WeakMap<object, readonly SavedStyleReference[]>

const NONE: readonly SavedStyleReference[] = Object.freeze([])

/**
 * Every style reference of `owner` (unknown JSON), in document order; `ownerKey`: the key it is
 * under. A `lineStyleId` or `patternId` counts whatever its value, the other three only as a
 * string (elsewhere those keys hold an object that is walked).
 */
export function savedStyleReferences(
  owner: unknown,
  ownerKey: string,
  memo?: StyleReferenceMemo,
): readonly SavedStyleReference[] {
  if (owner === null || typeof owner !== 'object') return NONE
  const known = memo?.get(owner)
  if (known) return known
  let found: SavedStyleReference[] | undefined
  const path: string[] = []
  // Runs on every object of a design: no imported helper, no call per key.
  const walk = (value: object, parentKey: string) => {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i]
        if (item === null || typeof item !== 'object') continue
        path.push(String(i))
        walk(item, parentKey)
        path.pop()
      }
      return
    }
    for (const key of Object.keys(value)) {
      const child = (value as Record<string, unknown>)[key]
      if (
        key === 'patternId' ||
        key === 'lineStyleId' ||
        (typeof child === 'string' &&
          (key === 'cutPattern' || key === 'surfacePattern' || key === 'linePattern'))
      ) {
        ;(found ??= []).push({ key, parentKey, path: [...path, key].join('/'), value: child })
        continue
      }
      if (child === null || typeof child !== 'object') continue
      path.push(key)
      walk(child, key)
      path.pop()
    }
  }
  walk(owner, ownerKey)
  const references = found ?? NONE
  memo?.set(owner, references)
  return references
}

/**
 * Calls `visit` for every style reference of `document` (a design or unknown JSON): its own
 * fields' (owner `design`, the path starting with the field) and those of every record of every
 * collection but `skip`.
 */
export function forEachSavedStyleReference(
  document: unknown,
  skip: ReadonlySet<string>,
  visit: (ownerId: string, reference: SavedStyleReference) => void,
  memo?: StyleReferenceMemo,
): void {
  if (!isObject(document)) return
  for (const key of Object.keys(document)) {
    const field = document[key]
    if (key !== 'records') {
      for (const reference of savedStyleReferences(field, key, memo))
        visit('design', { ...reference, path: `${key}/${reference.path}` })
      continue
    }
    if (!isObject(field)) continue
    for (const collection of Object.keys(field)) {
      if (skip.has(collection)) continue
      const records = field[collection]
      if (!isObject(records)) continue
      for (const id of Object.keys(records))
        for (const reference of savedStyleReferences(records[id], collection, memo))
          visit(id, reference)
    }
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
