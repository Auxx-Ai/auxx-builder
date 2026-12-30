/** Naming helpers shared by the records: a free name beside the ones taken. */

/** A name folded for comparison: trimmed, case aside. */
export const nameKey = (name: string): string => name.trim().toLowerCase()

/**
 * "<base>", else "<base> 2", "<base> 3" … the first `isTaken` refuses. Pass `start` to count
 * from 1 instead.
 */
export function freeSuffixedName(
  base: string,
  isTaken: (candidate: string) => boolean,
  start = 2,
): string {
  let name = base
  for (let n = start; isTaken(name); n++) name = `${base} ${n}`
  return name
}

/** `freeSuffixedName` against a list of names, compared trimmed and case aside. */
export function freeNameAmong(base: string, taken: Iterable<string>, start = 2): string {
  const keys = new Set<string>()
  for (const name of taken) keys.add(nameKey(name))
  return freeSuffixedName(base, (candidate) => keys.has(nameKey(candidate)), start)
}
