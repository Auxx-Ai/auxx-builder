/**
 * Read counters of the library store (built with `ASW-1`): how often this page read the stored
 * collection, parsed it, parsed a stored design's body, listed the library, read a PDF document or
 * a set, and wrote. The app-switching benchmark reads them from `window.__auxxLibraryStats` to
 * count the reads one switch causes. Kept only in development builds and under WebDriver, as
 * `?pick-zones` is; elsewhere nothing is counted and the global is never set.
 */

export interface LibraryStats {
  /** Reads of the stored collection (`LibraryRepository.parseStored`), cached or not. */
  reads: number
  /** Reads that parsed the collection again (nothing changed: the kept parse is returned). */
  parses: number
  /** Stored designs upgraded and validated through the design codec. */
  designBodyParses: number
  listLibrary: number
  readPdf: number
  readProject: number
  /** Committed writes of the collection. */
  writes: number
  /**
   * Design saves of the web library: written as only the rows that changed, or written whole
   * (`lastFullReason` says why the last whole write was made).
   */
  rowSaves: number
  fullSaves: number
  /** Design rows (head, fields and buckets) put by committed saves. */
  rowsWritten: number
  /** Design records those rows carried for a change (every record for a whole write). */
  recordsWritten: number
  /** Why the last whole design write was made; empty when none since `reset`. */
  lastFullReason: string
  /** Sets every counter back to 0. */
  reset(): void
}

export type LibraryStatsCounter = Exclude<keyof LibraryStats, 'reset' | 'lastFullReason'>

/** True in development builds and under WebDriver: counters and checks that only those keep. */
export const counting = (): boolean => {
  try {
    return (
      import.meta.env?.DEV === true ||
      (typeof navigator !== 'undefined' && navigator.webdriver === true)
    )
  } catch {
    return false
  }
}

function createStats(): LibraryStats {
  const stats: LibraryStats = {
    reads: 0,
    parses: 0,
    designBodyParses: 0,
    listLibrary: 0,
    readPdf: 0,
    readProject: 0,
    writes: 0,
    rowSaves: 0,
    fullSaves: 0,
    rowsWritten: 0,
    recordsWritten: 0,
    lastFullReason: '',
    reset() {
      stats.reads = 0
      stats.parses = 0
      stats.designBodyParses = 0
      stats.listLibrary = 0
      stats.readPdf = 0
      stats.readProject = 0
      stats.writes = 0
      stats.rowSaves = 0
      stats.fullSaves = 0
      stats.rowsWritten = 0
      stats.recordsWritten = 0
      stats.lastFullReason = ''
    },
  }
  return stats
}

/** This page's counters, or null where nothing is counted (production in an ordinary browser). */
export const libraryStats: LibraryStats | null = counting() ? createStats() : null
if (libraryStats)
  (globalThis as { __auxxLibraryStats?: LibraryStats }).__auxxLibraryStats = libraryStats

/** Adds `by` (one) to `counter` where counting is on. */
export function countLibrary(counter: LibraryStatsCounter, by = 1): void {
  if (libraryStats) libraryStats[counter] += by
}
