/** File sizes as text. */

const trimmed = (value: number, digits: number) =>
  Number.parseFloat(value.toFixed(digits)).toString()

/** File size in binary units ("12.4 MB" for MiB as the operating systems show it). */
export function formatByteLength(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${trimmed(value, value < 10 ? 1 : 0)} ${units[unit]}`
}
