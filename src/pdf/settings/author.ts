/**
 * The markup author (plan decision 10; PDF-2 brief, decision 9): one name per browser in
 * `localStorage` (`auxx-pdf-author`), written on every new markup and comment. Before the first
 * markup is committed without a name, `request()` asks for it once in a small dialog (the drawn
 * markup waits for the answer); Cancel answers "Guest" for this page session without saving a
 * name, so the next session asks again. Settings › PDF author edits the name at any time.
 *
 * The store is plain state with subscribers; `PdfAuthorDialogHost` renders the dialog for it.
 *
 * Since the preferences delivery the name is the registry's `pdfMarkup.authorName` (empty: none
 * given), followed live (Preferences, another tab, another device); the old key is read once by the
 * move and no longer written.
 */
import { preferenceStoreFor } from '../../shell/preference-store-for'
import { browserStorage } from '../../shell/preference-values'
import type { PreferenceStore } from '../../shell/preferences'
import { GUEST_MARKUP_AUTHOR } from '../model/markup'

export const PDF_AUTHOR_STORAGE_KEY = 'auxx-pdf-author'
/** The longest author name kept. */
export const MAX_AUTHOR_LENGTH = 100

/** A typed name as saved (trimmed, inner white space as one space), or null when blank. */
export function normalizeAuthorName(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, MAX_AUTHOR_LENGTH).trim()
  return trimmed || null
}

const authorOf = (store: PreferenceStore): string | null =>
  normalizeAuthorName(store.get('pdfMarkup.authorName', 'pdf'))

export function readPdfAuthor(storage: Pick<Storage, 'getItem'>): string | null {
  return authorOf(preferenceStoreFor(storage))
}

/** Saves `name` (normalized; a blank one clears the name). */
export function writePdfAuthor(storage: Pick<Storage, 'setItem'>, name: string): void {
  preferenceStoreFor(storage).set('pdfMarkup.authorName', normalizeAuthorName(name) ?? '', 'pdf')
}

/** What the author dialog shows: the first-markup question or the Settings edit. */
export type PdfAuthorDialogMode = 'first-markup' | 'settings'

export interface PdfAuthorSnapshot {
  /** The saved name; null until one is given. */
  name: string | null
  /** The dialog to show, or null. */
  dialog: PdfAuthorDialogMode | null
}

export interface PdfAuthorStore {
  getSnapshot(): PdfAuthorSnapshot
  subscribe(listener: () => void): () => void
  /** The name new markups and comments take now: the saved one, else "Guest". */
  current(): string
  /**
   * The name for a markup about to be committed: at once when one is saved (or the question was
   * cancelled in this session), otherwise after the user answers the first-markup dialog. Every
   * caller waiting meanwhile gets the same answer.
   */
  request(): Promise<string>
  /** Settings › PDF author. */
  openSettings(): void
  /** The dialog's OK: saves the name (refuses a blank one) and answers waiting requests. */
  submit(name: string): string | null
  /** The dialog's Cancel: a waiting request is answered with "Guest". */
  cancel(): void
}

export function createPdfAuthorStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): PdfAuthorStore {
  const preferences = preferenceStoreFor(storage)
  let snapshot: PdfAuthorSnapshot = { name: authorOf(preferences), dialog: null }
  let declined = false
  let waiting: { promise: Promise<string>; resolve: (name: string) => void } | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<PdfAuthorSnapshot>) => {
    snapshot = { ...snapshot, ...next }
    for (const listener of listeners) listener()
  }
  const answer = (name: string) => {
    const pending = waiting
    waiting = null
    pending?.resolve(name)
  }
  // A name given in Preferences, another tab or another device; one given while the first-markup
  // question waits answers it.
  preferences.subscribe(() => {
    const name = authorOf(preferences)
    if (name === snapshot.name) return
    set({ name })
    if (name && waiting) {
      set({ dialog: null })
      answer(name)
    }
  })
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    current: () => snapshot.name ?? GUEST_MARKUP_AUTHOR,
    request() {
      if (snapshot.name) return Promise.resolve(snapshot.name)
      if (declined) return Promise.resolve(GUEST_MARKUP_AUTHOR)
      if (!waiting) {
        let resolve!: (name: string) => void
        const promise = new Promise<string>((done) => (resolve = done))
        waiting = { promise, resolve }
        set({ dialog: 'first-markup' })
      }
      return waiting.promise
    },
    openSettings() {
      set({ dialog: waiting ? 'first-markup' : 'settings' })
    },
    submit(name) {
      const normalized = normalizeAuthorName(name)
      if (!normalized) return 'Enter a name, or Cancel to mark up as Guest.'
      preferences.set('pdfMarkup.authorName', normalized, 'pdf')
      set({ name: normalized, dialog: null })
      answer(normalized)
      return null
    },
    cancel() {
      if (waiting) declined = true
      set({ dialog: null })
      answer(GUEST_MARKUP_AUTHOR)
    },
  }
}

let shared: PdfAuthorStore | null = null

/**
 * The PDF app's author store (one per page). WIRING for `P2-m`: Settings › PDF author calls
 * `pdfAuthorStore().openSettings()`, `PdfAuthorDialogHost` is mounted once in `PdfApp`, and the
 * tools' author prompt hook (`P2-h`, `tools/common.ts`) is `pdfAuthorStore().request`.
 */
export function pdfAuthorStore(): PdfAuthorStore {
  shared ??= createPdfAuthorStore()
  return shared
}
