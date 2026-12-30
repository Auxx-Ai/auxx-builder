/**
 * Value comparison of drawing primitive props (R4-C): parents rebuild point arrays, position
 * tuples, dash and pattern objects and text layouts on every render, from records whose values did
 * not change. A primitive wrapped in `memo(…, contentPropsEqual([...]))` re-renders only when a
 * listed prop's content or another prop's identity changed.
 */

/** Typed arrays (flat line coordinates) compare element-wise like number arrays. */
function isNumberView(value: object): value is ArrayLike<number> {
  return ArrayBuffer.isView(value) && !(value instanceof DataView)
}

/**
 * Whether `a` and `b` hold the same plain data: arrays and typed arrays element by element, plain
 * objects key by key, `Object.is` leaves. Anything else (a class instance, a function, a `Map`)
 * compares by identity, so "same" is never wrong.
 */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const array = Array.isArray(a)
  if (array || isNumberView(a)) {
    if (array ? !Array.isArray(b) : !isNumberView(b) || a.constructor !== b.constructor)
      return false
    const left = a as ArrayLike<unknown>,
      right = b as ArrayLike<unknown>
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i += 1) if (!sameContent(left[i], right[i])) return false
    return true
  }
  const proto = Object.getPrototypeOf(a)
  if ((proto !== Object.prototype && proto !== null) || proto !== Object.getPrototypeOf(b))
    return false
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(right, key) || !sameContent(left[key], right[key])) return false
  }
  return true
}

/**
 * A `memo` comparator: props listed in `contentKeys` compare by `sameContent`, every other prop by
 * identity (callbacks, materials, tokens, live sources), and a prop present on one side only
 * counts as a change.
 */
export function contentPropsEqual<P extends object>(
  contentKeys: readonly (keyof P & string)[],
): (prev: Readonly<P>, next: Readonly<P>) => boolean {
  const content = new Set<string>(contentKeys)
  return (prev, next) => {
    const before = prev as Record<string, unknown>,
      after = next as Record<string, unknown>
    let count = 0
    for (const key in after) {
      count += 1
      if (!Object.hasOwn(before, key)) return false
      const same = content.has(key)
        ? sameContent(before[key], after[key])
        : Object.is(before[key], after[key])
      if (!same) return false
    }
    for (const _ in before) count -= 1
    return count === 0
  }
}
