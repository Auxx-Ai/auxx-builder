/**
 * The picture warmer, moved from `pdf-app.tsx`: each shown document's reader draws the pictures of
 * the pages not asked for yet while the view rests; ended with the reader or when the tab is not
 * shown. Dropped or library files only (a hash key; an owned form's copy has values on its pages).
 */
import { useEffect, useRef } from 'react'
import type { PdfReaderHandle, PdfSession } from '../../session/pdf-session'
import { startPictureWarmer, warmableFileKey, type PictureWarmer } from '../../view/picture-warmer'
import type { PdfPageStore } from '../../workspace/page-store'
import type { PdfWorkspace } from '../../workspace/state'
import { pagesDocumentId } from '../../workspace/contracts'

export interface PictureWarmerInput {
  readers: Readonly<Record<string, PdfReaderHandle>>
  /** The ids of the documents whose readers are shown, and their key (`readerShownKey`). */
  readerShownIds: readonly string[]
  readerShownKey: string
  /** Each reader's file key (the root's `readerFileKeys` ref). */
  readerFileKeys: { readonly current: WeakMap<object, string> }
  workspace: PdfWorkspace
  session: PdfSession | null
  pageStore: PdfPageStore
}

export function usePictureWarmer({
  readers,
  readerShownIds,
  readerShownKey,
  readerFileKeys,
  workspace,
  session,
  pageStore,
}: PictureWarmerInput): void {
  const warmers = useRef(new Map<PdfReaderHandle, PictureWarmer>())
  const warmerView = useRef({ workspace, session })
  warmerView.current = { workspace, session }
  useEffect(() => {
    const live = new Set<PdfReaderHandle>()
    for (const id of readerShownIds) {
      const reader = readers[id]
      const fileKey = reader ? readerFileKeys.current.get(reader) : undefined
      if (!reader || !fileKey || !warmableFileKey(fileKey)) continue
      live.add(reader)
      if (warmers.current.has(reader)) continue
      const pagesOf = () => warmerView.current.session?.get(id)?.document.pages ?? []
      const currentPage = () => {
        const state = warmerView.current.workspace
        const shows = (presentationId: string) =>
          pagesDocumentId(state?.presentations[presentationId]) === id
        const presentationId =
          state && shows(state.activePresentationId)
            ? state.activePresentationId
            : Object.keys(state?.presentations ?? {}).find(shows)
        const pageId = presentationId ? pageStore.getPage(presentationId) : null
        return pagesOf().find((page) => page.id === pageId)?.sourceIndex ?? 0
      }
      const warmer = startPictureWarmer({
        reader,
        fileKey,
        pages: () => pagesOf().map((page) => page.sourceIndex),
        currentPage,
      })
      void warmer.done.catch(() => {})
      warmers.current.set(reader, warmer)
    }
    for (const [reader, warmer] of warmers.current)
      if (!live.has(reader)) {
        warmer.stop()
        warmers.current.delete(reader)
      }
    // Deps kept as in pdf-app.tsx
  }, [readers, readerShownKey, pageStore])
  useEffect(
    () => () => {
      for (const warmer of warmers.current.values()) warmer.stop()
      warmers.current.clear()
    },
    [],
  )
}
