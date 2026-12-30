/**
 * Writes the summaries of sheets whose records just landed (`WB-Z-rows`). Intake saves records with
 * no summary, and only a Sheets tab opening wrote one, so until a person opened Sheets every read
 * elsewhere saw those sheets as uncovered: the workbook had no rows and a bid's markups could not be
 * found. This writes them at once, through the open tab's store when there is one (so its next save
 * meets no conflict), else a store made for the run. A failure leaves what the next Sheets tab
 * writes: the read stays partial and says so, so it never fails the step that called it.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { type HeadlessProjectStoreDeps, headlessProjectStore, openProjectStore } from './auto-links'

export interface IndexSavedRecordsDeps extends HeadlessProjectStoreDeps {
  storage: ProjectSheetStorage
  readProject(projectId: string): Promise<ProjectDocument>
}

export async function indexSavedRecords(
  deps: IndexSavedRecordsDeps,
  projectId: string,
  sheetIds: readonly string[],
): Promise<void> {
  try {
    const open = openProjectStore(projectId)
    if (open) {
      await open.followStored(sheetIds)
      open.reloadSetup()
      await open.reindex(sheetIds)?.finished
      return
    }
    const store = headlessProjectStore(await deps.readProject(projectId), deps)
    await store.ready
    await store.reindex(sheetIds)?.finished
  } catch {
    // The next Sheets tab indexes them.
  }
}
