/** The PDF author store (`./author.ts`) in a component, apart from it so the store loads without React. */
import { useSyncExternalStore } from 'react'
import { type PdfAuthorSnapshot, type PdfAuthorStore, pdfAuthorStore } from './author'

/** The store's state in a component. */
export function usePdfAuthor(store: PdfAuthorStore = pdfAuthorStore()): PdfAuthorSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
