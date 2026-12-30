/**
 * The free-name rule of the PDF app's copies and brought-in items: a name another item already has
 * (regardless of case) is numbered `name (2)`, `name (3)`… until it is free.
 */

/** How `freeName` compares and builds names. */
interface FreeNameOptions {
  /** Whether `name` itself is returned when it is free; by default the first try is `name (2)`. */
  keepFree?: boolean
  /**
   * What is trimmed: `all` (the default) numbers the trimmed name and compares names trimmed,
   * `compared` numbers `name` as given but compares names trimmed, and `none` trims nothing.
   */
  trim?: 'all' | 'compared' | 'none'
}

/**
 * `name (2)`, `name (3)`… (or `name` itself with `keepFree`): the first name whose lower-case form
 * `taken` (lower-case names) lacks, trimmed as `options.trim` says.
 */
export function freeName(
  name: string,
  taken: ReadonlySet<string>,
  options: FreeNameOptions = {},
): string {
  const trim = options.trim ?? 'all'
  const key = (text: string) => (trim === 'none' ? text : text.trim()).toLowerCase()
  if (options.keepFree && !taken.has(key(name))) return name
  const base = trim === 'all' ? name.trim() : name
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`
    if (!taken.has(key(candidate))) return candidate
  }
}
