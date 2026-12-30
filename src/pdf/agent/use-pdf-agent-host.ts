/**
 * The PDF app lends agents its host while a PDF is open: the PDF tools (`PDF_AGENT_TOOLS`) and a
 * `PdfAgentHost` over the session's commands, Undo, the active tab's selection, its page and the
 * reader. Registered whatever the "Allow AI agents" setting; only the transports (`window.auxx`)
 * depend on it.
 */
import { useEffect, useRef } from 'react'
import { registerAgentHost, registerAgentTools } from '../../agent/core/registry'
import type { PdfPageText } from '../../integrations/pdf/text'
import type { PdfReaderHandle } from '../session/pdf-session'
import { createPdfAgentHost } from './host'
import type { PdfAgentBindings } from './host'
import { renderPagePicture } from './page-render'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'

/** What the app hands the hook each render: the bindings without the reader-based reads. */
export type PdfAgentAppBindings = Omit<PdfAgentBindings, 'pageText' | 'renderPage' | 'reader'> & {
  /** The open document's reader. */
  reader(): Promise<PdfReaderHandle>
  /** The asset store's bytes of a file, for the images `render_page` draws. */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
}

/** Registers the PDF host and tools while `documentId` is open. */
export function usePdfAgentHost(documentId: string | null, bindings: PdfAgentAppBindings | null) {
  const latest = useRef(bindings)
  latest.current = bindings
  useEffect(() => {
    if (!documentId) return
    const now = (): PdfAgentAppBindings => {
      const current = latest.current
      if (!current) throw new Error('No PDF is open.')
      return current
    }
    const host = createPdfAgentHost({
      document: () => latest.current?.document() ?? null,
      cloudDocumentId: () => latest.current?.cloudDocumentId?.() ?? null,
      history: () => latest.current?.history() ?? null,
      busy: () => now().busy(),
      // An agent edit ends an idle tool first, as Escape would.
      endActiveTool: (options) => latest.current?.endActiveTool?.(options) ?? null,
      activeTool: () => now().activeTool(),
      run: (mutate, options) => now().run(mutate, options),
      store: () => latest.current?.store?.() ?? null,
      undo: () => now().undo(),
      redo: () => now().redo(),
      selection: () => latest.current?.selection() ?? [],
      select: (ids) => now().select(ids),
      activePageId: () => latest.current?.activePageId() ?? null,
      author: () => now().author(),
      services: () => latest.current?.services?.() ?? null,
      layerVisibility: () => latest.current?.layerVisibility?.(),
      // An edit returns once it is saved, or refused naming why saving is paused.
      save: () =>
        latest.current?.save?.() ??
        Promise.resolve({ saved: false, reason: 'No PDF is open.', paused: false }),
      savePaused: () => latest.current?.savePaused?.() ?? null,
      // The set's edge rules, as Fill area and Detect rooms and walls read them.
      edgeRules: async () => (await latest.current?.edgeRules?.()) ?? null,
      // Through the store's content (a project's sheet comes from its own file).
      async pageText(pageId): Promise<PdfPageText> {
        const content = await host.contentOf(pageId)
        return content.reader.pageText(content.sourceIndex)
      },
      async renderPage(pageId, request) {
        const app = now()
        const document = app.document()
        if (!document) throw new Error('No PDF is open.')
        return renderPagePicture({
          document,
          pageId,
          content: await host.contentOf(pageId),
          request,
          author: app.author(),
          ...(app.assetBytes ? { assetBytes: (id: string) => app.assetBytes!(id) } : {}),
        })
      },
      reader: () => now().reader(),
    })
    const unregisterTools = registerAgentTools(PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS)
    const unregisterHost = registerAgentHost(host)
    return () => {
      unregisterHost()
      unregisterTools()
    }
  }, [documentId])
}
