/**
 * The received PDFs of an accepted drop, kept in an asset store beside the sheet files under the id
 * the library PDF's file will have. The page's storage and the desktop's share these.
 */
import type { AssetStore } from './asset-store'
import type { IntakeJournalEntry } from './intake-journal'
import { SHEET_FILE_ID } from './project-sheet-storage'

/** Stores a received PDF; its id is its SHA-256. */
export const putAssetIntakeSource = async (assets: AssetStore, file: Blob): Promise<string> =>
  (await assets.putBlob(file, 'application/pdf')).id

/** The received PDF `sha256`, or null for an id that names no sheet file or a missing one. */
export const assetIntakeSource = (assets: AssetStore, sha256: string): Promise<Blob | null> =>
  SHEET_FILE_ID.test(sha256) ? assets.get(sha256) : Promise.resolve(null)

/** Deletes the received PDF `sha256` unless an intake journal (`journals`) still names it. */
export async function deleteAssetIntakeSource(
  assets: AssetStore,
  sha256: string,
  journals: () => Promise<readonly IntakeJournalEntry[]>,
): Promise<void> {
  if (!SHEET_FILE_ID.test(sha256)) return
  const named = (await journals()).some((entry) =>
    entry.pdfs.some((pdf) => pdf.sourceSha256 === sha256),
  )
  if (!named) await assets.delete(sha256)
}
