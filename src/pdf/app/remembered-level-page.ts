import type { PdfPageStore } from '../workspace/page-store'

/** Follow the live page without rendering the Levels owner unless a remembered view is left. */
export function watchRememberedLevelPage(options: {
  store: PdfPageStore
  presentationId: string
  rememberedView(): string | null
  currentView(): string | null
  wasShown(): boolean
  markShown(): void
  forget(): void
}): () => void {
  return options.store.subscribe(options.presentationId, () => {
    const remembered = options.rememberedView()
    if (!remembered) return
    const current = options.currentView()
    if (current === remembered) options.markShown()
    else if (current !== null && options.wasShown()) options.forget()
  })
}
