/**
 * The book side of `TakeoffTemplatePort`: a project's templates, read live from its books, so a
 * change in the book reaches an open project with no save there. `src/takeoff/` imports no book:
 * `bookTemplate` is the estimate link's read, which upgrades and validates the book, and a book
 * that cannot be read counts as none. Which books a project picked is `WB-T3`'s; with none lent the
 * project is template-free (WB39).
 *
 * Reads are kept until the library says anything changed. The port listens from the start, ahead of
 * the reader, so whoever hears the change after it reads the new book. A read under way when the
 * change arrives keeps its old answer to itself.
 */
import type { TakeoffBookTemplate, TakeoffTemplatePort } from './contract/template'

/** A book's trade to compare, folded; a book with no trade has none to clash on. */
const foldedTrade = (template: TakeoffBookTemplate) => template.trade?.trim().toLowerCase() || null

export interface TakeoffTemplateSource {
  /** The books whose templates project `projectId` picked, one per trade; `WB-T3`'s. */
  projectBooks(projectId: string): Promise<readonly string[]>
  /** Book `bookId`'s template as saved now; null: no such book, or it cannot be read. */
  bookTemplate(bookId: string): Promise<TakeoffBookTemplate | null>
  /** Calls `listener` on any change a book or a pick can be in; returns the stop. */
  subscribe(listener: () => void): () => void
}

export function takeoffTemplatePort(source: TakeoffTemplateSource): TakeoffTemplatePort {
  let held = new Map<string, Promise<TakeoffBookTemplate | null>>()
  const heard = new Set<() => void>()
  source.subscribe(() => {
    held = new Map()
    for (const listener of [...heard]) listener()
  })
  const read = (bookId: string) => {
    const kept = held.get(bookId)
    if (kept) return kept
    const reads = held
    const reading = source.bookTemplate(bookId).catch(() => {
      reads.delete(bookId)
      return null
    })
    reads.set(bookId, reading)
    return reading
  }
  return {
    async projectTemplates(projectId) {
      const books = [...new Set(await source.projectBooks(projectId))]
      const templates = await Promise.all(books.map(read))
      // One per trade (WB36), folded: a book's trade can change after it was picked. First wins.
      const trades = new Set<string>()
      return templates.filter((template): template is TakeoffBookTemplate => {
        if (template === null) return false
        const trade = foldedTrade(template)
        if (trade === null) return true
        if (trades.has(trade)) return false
        trades.add(trade)
        return true
      })
    },
    subscribe(listener) {
      heard.add(listener)
      return () => {
        heard.delete(listener)
      }
    },
  }
}
