import { useEffect } from 'react'
import type { ProjectSheetTab } from './project-sheet-tab'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'

/** Keeps the project sheet reader window around the page that is actually displayed. */
export function PageProjectWindow({
  pageStore,
  presentationId,
  tab,
  enabled,
  fallbackPageId,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  tab: Pick<ProjectSheetTab, 'showWindow'> | null
  enabled: boolean
  fallbackPageId: string | null
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId) ?? fallbackPageId
  useEffect(() => {
    if (tab && enabled && pageId) tab.showWindow([pageId])
  }, [tab, enabled, pageId])
  return null
}
