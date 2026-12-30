/**
 * The entry of `map` under `key` when it is an own key (never an `Object.prototype` member such as
 * `toString`), else undefined; an absent map has no entries.
 */
export function ownEntry<T>(
  map: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return map && Object.hasOwn(map, key) ? map[key] : undefined
}
