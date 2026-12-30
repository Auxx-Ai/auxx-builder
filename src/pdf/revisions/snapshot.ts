/**
 * A snapshot of a sheet's markups kept with its superseded revision (Revisions). When a new
 * revision of a sheet comes in, the sheet's stored records as they were are saved once more under a
 * key of their own, `snapshot~<sheetId>~<pageId>` (the superseded revision's page), in the same
 * `ProjectSheetStorage` (web, desktop folder, cloud: no new store, no format step). The project
 * store does not count these keys as sheets (`isRevisionSnapshotId`).
 *
 * Later edits move markups onto the current revision (first-edit rewrite) or change them; the
 * snapshot keeps what was there when the revision was superseded, for review and export.
 */
import type { ProjectSheetStorage, SheetRecords } from '../../persistence/project-sheet-storage'

const PREFIX = 'snapshot~'

/** The storage key of the snapshot of sheet `sheetId` kept with its revision `pageId`. */
export const revisionSnapshotId = (sheetId: string, pageId: string): string =>
  `${PREFIX}${sheetId}~${pageId}`

/** Whether a stored records key is a revision snapshot (not a sheet). */
export const isRevisionSnapshotId = (id: string): boolean => id.startsWith(PREFIX)

/**
 * Saves the stored records of `sheetId` as the snapshot of its superseded revision `pageId`, once
 * (an existing snapshot is kept). Returns the snapshot's key, or null when the sheet has no records.
 */
export async function saveRevisionSnapshot(
  storage: Pick<ProjectSheetStorage, 'getRecords' | 'saveRecords'>,
  projectId: string,
  sheetId: string,
  pageId: string,
): Promise<string | null> {
  const id = revisionSnapshotId(sheetId, pageId)
  const found = await storage.getRecords(projectId, [sheetId, id])
  const records: SheetRecords | undefined = found.get(sheetId)
  if (!records) return null
  if (found.has(id)) return id
  if (!records.markups.length && !records.groups.length && !records.calibrations.length) return null
  const [answer] = await storage.saveRecords(projectId, {
    writes: [
      {
        sheetId: id,
        baseRevision: null,
        records: {
          pdfSchemaVersion: records.pdfSchemaVersion,
          setupRevision: records.setupRevision,
          markups: records.markups,
          groups: records.groups,
          calibrations: records.calibrations,
        },
      },
    ],
  })
  return answer?.status === 'saved' || answer?.status === 'conflict' ? id : null
}

/** The snapshot kept with revision `pageId` of sheet `sheetId`, or null. */
export async function readRevisionSnapshot(
  storage: Pick<ProjectSheetStorage, 'getRecords'>,
  projectId: string,
  sheetId: string,
  pageId: string,
): Promise<SheetRecords | null> {
  const id = revisionSnapshotId(sheetId, pageId)
  return (await storage.getRecords(projectId, [id])).get(id) ?? null
}
