import type { ProjectSheet } from '../../persistence/project-register'
import type { ProjectIndexSheet } from './project-source'
import type { DrawingIndexData } from './use-drawing-index'
import {
  projectIndexDocuments,
  projectIndexSheets,
  scopedIndexes,
  scopedSheets,
  sheetOfPage,
  sheetsNotIndexed,
} from './project-source'

/** The current sheet's file documents, also used by Analyze at command time. */
export function onPageIndexDocuments(
  register: readonly ProjectSheet[] | undefined,
  sheets: readonly ProjectIndexSheet[],
  pageId: string | null,
) {
  const onPage = sheetOfPage(register, pageId)?.id ?? null
  return projectIndexDocuments(scopedSheets(sheets, 'on-page', { inView: null, onPage }))
}

/** Project only the panel's On page rows. Whole-project navigation and commands stay unchanged. */
export function onPageIndexData(data: DrawingIndexData, pageId: string | null): DrawingIndexData {
  if (!data.project || data.project.scope !== 'on-page') return data
  const register = data.set?.sheets
  const sheets = projectIndexSheets({ sheets: register })
  const documents = onPageIndexDocuments(register, sheets, pageId)
  const sheetDocuments = scopedIndexes(data.navigation ?? data.documents, documents)
  const shown = documents.reduce((sum, document) => sum + document.sheets.length, 0)
  return {
    ...data,
    sheetDocuments,
    project: { ...data.project, shown, notIndexed: sheetsNotIndexed(sheetDocuments, documents) },
  }
}
