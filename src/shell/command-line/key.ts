/**
 * Plain `/` opens the command line at the cursor: no ⌘/Ctrl or Alt (⇧⌘/ is Search help); Shift is
 * allowed, as some layouts type `/` with it. The caller applies its ignore rule first (`ignoreKey`,
 * `pdfKeyIgnored`), so `/` typed in a field stays a slash.
 */
export const isCommandLineKey = (event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}) => event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey
