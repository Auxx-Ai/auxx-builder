import type { LIBRARY_SCHEMA_VERSION, SavedEntry } from './library-store'

/**
 * The design view of the library (`read()`): design entries only, as before collection schema 2,
 * so the design session sees no PDF document.
 */
export interface DesignCollection {
  schemaVersion: typeof LIBRARY_SCHEMA_VERSION
  activeDesignId: string | null
  designs: Record<string, SavedEntry>
}
