/**
 * Seeds for property and fuzz tests. A normal run (local and CI) uses the first 4 seeds; set
 * `AUXX_PROPERTY_SEEDS=<n>` for a local soak over `n` seeds (no nightly job, the full counts stay
 * reachable on demand).
 *
 * ```ts
 * for (const seed of propertySeeds()) it(`holds for seed ${seed}`, () => run(seed))
 * // or: it.each(propertySeeds(10))('seed %i', (seed) => run(seed))  // 10: default when unset
 * ```
 */
export const DEFAULT_PROPERTY_SEEDS = 4

/**
 * The seeds `1..n`: `n` is `AUXX_PROPERTY_SEEDS` when it is a positive integer, else `fallback`
 * (default {@link DEFAULT_PROPERTY_SEEDS}). Seeds are consecutive so a failure names a seed that
 * any run with at least that count reproduces.
 */
export function propertySeeds(fallback = DEFAULT_PROPERTY_SEEDS): number[] {
  const count = propertySeedCount(process.env.AUXX_PROPERTY_SEEDS, fallback)
  return Array.from({ length: count }, (_, i) => i + 1)
}

/** The seed count `raw` (an env value) asks for, else `fallback`. Exported for its own test. */
export function propertySeedCount(raw: string | undefined, fallback = DEFAULT_PROPERTY_SEEDS) {
  const parsed = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}
