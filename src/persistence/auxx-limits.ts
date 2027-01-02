/**
 * Limits of an `.auxx` file (`auxx.ts`), checked from the zip directory before anything inflates.
 * `maxDocumentBytes`: the document inside (`design.json`, `pdf.json`); 5 MiB (`MAX_BACKUP_BYTES`)
 * until `DT-1`, raised to 64 MiB when the `web` library left `localStorage`, so a design the web or
 * desktop app saves can always be exported and imported again. `maxDesignFileBytes` and
 * `maxDesignDocumentBytes`: the same two for a design, larger since imported buildings keep their
 * meshes and properties as files. The writer refuses what the reader would, so no design is saved
 * to a file that does not open.
 */
export const AUXX = Object.freeze({
  maxAssetBytes: 16 * 1024 * 1024,
  maxDocumentBytes: 64 * 1024 * 1024,
  maxFileBytes: 128 * 1024 * 1024,
  maxDesignDocumentBytes: 256 * 1024 * 1024,
  maxDesignFileBytes: 1024 * 1024 * 1024,
} as const)
