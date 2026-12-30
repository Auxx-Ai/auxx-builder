/**
 * What the PDF app reads of the cost books (`EstimateLinkSource.books`), for the lists that follow a
 * condition's assembly (`field-defaults-section.tsx`, `field-rows-view.tsx`).
 */
import { useEffect, useState } from 'react'
import type { EstimateLinkBook } from '../../shell/estimate-link'
import { estimateLinkSource, hasEstimateLinkSource } from '../../shell/estimate-link'

const NO_BOOKS: readonly EstimateLinkBook[] = []
/** A selection change mounts the Inspector's rows: no second read of every book for that. */
const BOOKS_FRESH_MS = 5_000

let lastBooks: { list: readonly EstimateLinkBook[]; at: number } | null = null

/**
 * The cost books, the last read at once and read again on mount, so a list decided by them does not
 * jump each time it opens. Undefined until first read; empty with no link or a failed read.
 */
export function useEstimateLinkBooks(enabled = true): readonly EstimateLinkBook[] | undefined {
  const [books, setBooks] = useState<readonly EstimateLinkBook[] | undefined>(() =>
    hasEstimateLinkSource() ? lastBooks?.list : NO_BOOKS,
  )
  useEffect(() => {
    const link = estimateLinkSource()
    if (!link || !enabled) return
    if (lastBooks && Date.now() - lastBooks.at < BOOKS_FRESH_MS) return
    let current = true
    link
      .then((source) => source.books())
      .then(
        (list) => {
          lastBooks = { list, at: Date.now() }
          if (current) setBooks(list)
        },
        () => {
          if (current) setBooks((held) => held ?? NO_BOOKS)
        },
      )
    return () => {
      current = false
    }
  }, [enabled])
  return books
}
