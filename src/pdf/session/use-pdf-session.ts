/**
 * The PDF session of the page for the PDF app (PDF-1 brief, P1-g): one `PdfSession` over the
 * platform's library and asset store, re-rendering on every change, pausing on another tab's write
 * (`platform.library.subscribe`) and saving what is unsaved when the page is hidden.
 */
import { useEffect, useReducer, useState } from 'react'
import { usePlatform } from '../../platform/platform-context'
import { AUTOSAVE_DELAY_UNDER_TEST_MS } from '../../persistence/save-status'
import { takeOverDocument } from '../../persistence/document-handover'
import { lockPresence } from '../../persistence/tab-presence'
import { pdfToolChestStore } from '../tool-chest/store'
import { applyTemplateToolSets } from '../template/apply'
import { pdfTemplateStore } from '../template/store'
import { PdfSession } from './pdf-session'

/**
 * `session` is the page's PDF session (null before the first effect); `version` changes with
 * every change of it, so components reading it re-render.
 */
export function usePdfSession(): { session: PdfSession | null; version: number } {
  const [version, render] = useReducer((n: number) => n + 1, 0)
  const [session, setSession] = useState<PdfSession | null>(null)
  const platform = usePlatform()
  useEffect(() => {
    // The session starts once the library is open (`writable` is final then).
    let next: PdfSession | null = null
    let stopped = false
    const hidden = () => {
      if (window.document.visibilityState === 'hidden') void next?.flush()
    }
    const leaving = () => void next?.flush()
    const stopListening = platform.library.subscribe(() => void next?.storageChanged())
    // The templates are read (and the Tool Chest's condition templates moved) first, so the default
    // for new PDFs is known when the first document is created.
    const templates = pdfTemplateStore(platform.library)
    void platform.library.ready
      .then(() => templates.load())
      .then(() => {
        if (stopped) return
        next = new PdfSession(platform.library, {
          assets: platform.assets,
          onChange: render,
          // The default template applies to PDFs created in the library.
          templateForNewPdfs: () => templates.defaultTemplate(),
          addTemplateToolSets: (template) =>
            pdfToolChestStore().update(
              (chest) => applyTemplateToolSets(chest, template.sections.toolSets ?? []).chest,
            ),
          // Which PDFs other tabs have open (the second tab is told).
          presence: lockPresence(),
          // A PDF the in-app runner has open for an agent is handed over first.
          takeOver: (kind, id) => takeOverDocument(kind, id),
          ...(navigator.webdriver && { delayMs: AUTOSAVE_DELAY_UNDER_TEST_MS }),
        })
        setSession(next)
      })
    window.addEventListener('pagehide', leaving)
    window.document.addEventListener('visibilitychange', hidden)
    return () => {
      stopped = true
      const closing = next
      if (closing) void closing.flush().finally(() => closing.dispose())
      stopListening()
      window.removeEventListener('pagehide', leaving)
      window.document.removeEventListener('visibilitychange', hidden)
      setSession(null)
    }
  }, [platform])
  return { session, version }
}
