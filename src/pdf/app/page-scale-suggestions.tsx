import { createContext, useContext, type ReactNode, type RefObject } from 'react'
import { pageScaleOf } from '../measure/regions'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { PdfPageTextPort } from '../tools/text'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'
import { useScaleSuggestions } from './scale-suggestions'

type Suggestions = ReturnType<typeof useScaleSuggestions>
const Context = createContext<Suggestions>(() => [])

/** The scale reader updates only scale-list consumers as the displayed page changes. */
export function PageScaleSuggestionsProvider({
  pageStore,
  presentationId,
  document,
  store,
  pageText,
  textVersion,
  scaleUi,
  sink,
  children,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  document: PdfDocument | null
  store: Pick<SheetStore, 'pageFileOf'> | null
  pageText: PdfPageTextPort | null
  textVersion: number
  scaleUi: boolean
  sink: RefObject<Suggestions>
  children: ReactNode
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId)
  const uncalibrated = !!document && !!pageId && !pageScaleOf(document, pageId)
  const suggestions = useScaleSuggestions({
    document,
    store,
    pageId,
    pageText,
    textVersion,
    wanted: scaleUi || uncalibrated,
    passivePresentationId: scaleUi ? null : presentationId,
  })
  sink.current = suggestions
  return <Context.Provider value={suggestions}>{children}</Context.Provider>
}

export function PageScaleSuggestions({
  children,
}: {
  children(suggestions: Suggestions): ReactNode
}) {
  return children(useContext(Context))
}
