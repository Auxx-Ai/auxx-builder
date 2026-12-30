import { expect } from 'vitest'

/**
 * Asserts relative order only: for each `[a, b]` pair, `a` occurs in `list` and comes before `b`
 * (first occurrences). Use it instead of pinning a whole sequence when only some orderings are the
 * contract (draw layers, menu groups, event order), so unrelated insertions do not break the test.
 *
 * ```ts
 * expectOrder(ops.map((op) => op.layer), [['fill', 'stroke'], ['stroke', 'label']])
 * ```
 */
export function expectOrder<T>(list: readonly T[], pairs: readonly (readonly [T, T])[]): void {
  for (const [a, b] of pairs) {
    const ia = list.indexOf(a)
    const ib = list.indexOf(b)
    expect(ia, `${String(a)} is in the list`).toBeGreaterThanOrEqual(0)
    expect(ib, `${String(b)} is in the list`).toBeGreaterThanOrEqual(0)
    expect(ia, `${String(a)} comes before ${String(b)}`).toBeLessThan(ib)
  }
}
