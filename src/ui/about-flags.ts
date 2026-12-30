/**
 * The About dialog's feature flags section (development builds): each flag of `FEATURE_FLAGS` with
 * its value now and where it came from, and the address that reloads the page with flags turned
 * on or off. Flags are read once per page (`src/config/feature-flags.ts`), so the switches only
 * stage their values and **Apply and reload** reloads the page once with its `?flags=` list
 * rewritten for all of them, rather than flip values nothing reads again.
 */
import {
  FEATURE_FLAGS,
  type FeatureFlag,
  featureFlag,
  featureFlagSource,
  parseFlagList,
} from '../config/feature-flags'

export interface FlagRow {
  name: FeatureFlag
  on: boolean
  /** `build`: the build-time value; `url`, `window` or `env`: a runtime override; `test`: `setFeatureFlag`. */
  source: ReturnType<typeof featureFlagSource>
}

/** Every flag, in the order of `FEATURE_FLAGS`. */
export function flagRows(): FlagRow[] {
  return (Object.keys(FEATURE_FLAGS) as FeatureFlag[]).map((name) => ({
    name,
    on: featureFlag(name),
    source: featureFlagSource(name),
  }))
}

/**
 * `href` with its `flags` parameter naming `name` as `on` (`name`) or off (`-name`), the other
 * entries kept; the parameter is dropped when nothing is left in it. A flag set to its build-time
 * value needs no entry.
 */
export function hrefWithFlag(href: string, name: FeatureFlag, on: boolean): string {
  const url = new URL(href)
  const current = parseFlagList(url.searchParams.get('flags'))
  delete current[name]
  if (on !== FEATURE_FLAGS[name]) current[name] = on
  const entries = Object.entries(current).map(([flag, value]) => (value ? flag : `-${flag}`))
  if (entries.length) url.searchParams.set('flags', entries.join(','))
  else url.searchParams.delete('flags')
  return url.toString()
}

/** The staged values of the section's switches: the flags whose switch differs from its value now. */
export type FlagChanges = Partial<Record<FeatureFlag, boolean>>

/** `changes` with `name` staged as `on`; a switch put back to the flag's value now stages nothing. */
export function stageFlag(
  changes: FlagChanges,
  rows: readonly FlagRow[],
  name: FeatureFlag,
  on: boolean,
): FlagChanges {
  const next = { ...changes }
  delete next[name]
  if (rows.find((row) => row.name === name)?.on !== on) next[name] = on
  return next
}

/** `href` with every staged flag written into its `flags` parameter (`hrefWithFlag` for each). */
export function hrefWithFlags(href: string, changes: FlagChanges): string {
  return (Object.entries(changes) as [FeatureFlag, boolean][]).reduce(
    (address, [name, on]) => hrefWithFlag(address, name, on),
    href,
  )
}
