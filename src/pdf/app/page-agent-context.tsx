import type { PdfPageStore } from '../workspace/page-store'
import { usePdfCurrentPage } from '../workspace/page-store'
import { usePdfAgentContext, type PdfAgentContextInput } from './agent-context'

/** Publish agent context for the displayed page without subscribing the app shell. */
export function PageAgentContext({
  pageStore,
  presentationId,
  input,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  input: Omit<PdfAgentContextInput, 'pageId'>
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId)
  usePdfAgentContext({ ...input, pageId })
  return null
}
