/**
 * Where the saved signatures are kept: `localStorage` `auxx-pdf-signatures` v1 (per browser, G10;
 * they move to the account once accounts exist), with this tab's memory as the fallback when
 * storage is missing, full or refused. Other tabs' writes arrive through the `storage` event. A
 * stored value this build cannot read is treated as an empty book and is not overwritten until the
 * next edit.
 *
 * Signatures are larger than most stored values (an image mark), so a refused write is expected
 * now and then: `persisted()` tells the dialog that the book is kept for this tab only.
 */
import { useSyncExternalStore } from 'react'
import {
  emptySignatureBook,
  PDF_SIGNATURES_KEY,
  parseSignatureBook,
  type PdfSignatureBook,
} from './model'

/** Storage the book is written to (tests pass a map). */
export interface SignatureStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const browserStorage = (): SignatureStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The stored book and whether storage could be read at all. */
function loadSignatureBook(storage: SignatureStorage | null): {
  book: PdfSignatureBook
  reached: boolean
} {
  if (!storage) return { book: emptySignatureBook(), reached: false }
  let text: string | null
  try {
    text = storage.getItem(PDF_SIGNATURES_KEY)
  } catch {
    return { book: emptySignatureBook(), reached: false }
  }
  try {
    if (text)
      return { book: parseSignatureBook(JSON.parse(text)) ?? emptySignatureBook(), reached: true }
  } catch {
    // Unreadable: empty.
  }
  return { book: emptySignatureBook(), reached: true }
}

/** Reads the book from storage; empty when absent or unreadable. */
export function readSignatureBook(
  storage: SignatureStorage | null = browserStorage(),
): PdfSignatureBook {
  return loadSignatureBook(storage).book
}

/** Writes the book; false when storage refused it (quota, private window). */
export function writeSignatureBook(
  book: PdfSignatureBook,
  storage: SignatureStorage | null = browserStorage(),
): boolean {
  try {
    if (!storage) return false
    storage.setItem(PDF_SIGNATURES_KEY, JSON.stringify(book))
    return true
  } catch {
    return false
  }
}

/** The signatures of this tab, saved on every change and shared with React. */
export interface SignatureStore {
  get(): PdfSignatureBook
  /** Replaces the book and saves it; returns false when it is kept for this tab only. */
  set(book: PdfSignatureBook): boolean
  /** Applies an edit (`book.ts`) to the current book. */
  update(edit: (book: PdfSignatureBook) => PdfSignatureBook): boolean
  /** Reads the book from storage again (another tab wrote it). */
  reload(): void
  /**
   * Whether the book is in the browser's storage: false when the last write was refused or storage
   * could not be reached, so the signatures last only as long as this tab.
   */
  persisted(): boolean
  subscribe(listener: () => void): () => void
}

export function createSignatureStore(
  storage: SignatureStorage | null = browserStorage(),
): SignatureStore {
  let current: PdfSignatureBook | null = null
  let saved = false
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const load = () => {
    const loaded = loadSignatureBook(storage)
    current = loaded.book
    saved = loaded.reached
    return loaded.book
  }
  const get = () => current ?? load()
  const set = (book: PdfSignatureBook) => {
    current = book
    saved = writeSignatureBook(book, storage)
    notify()
    return saved
  }
  return {
    get,
    set,
    update: (edit) => set(edit(get())),
    reload() {
      load()
      notify()
    },
    persisted() {
      get()
      return saved
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let appStore: SignatureStore | null = null

/** The app's signatures (browser storage), with other tabs' writes followed. */
export function pdfSignatureStore(): SignatureStore {
  if (appStore) return appStore
  const store = createSignatureStore()
  appStore = store
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (event) => {
      if (event.key === PDF_SIGNATURES_KEY) store.reload()
    })
  return store
}

/** The saved signatures for React (re-renders on every change). */
export function useSignatures(store: SignatureStore = pdfSignatureStore()): PdfSignatureBook {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** Whether the signatures are in the browser's storage, for React (`SignatureStore.persisted`). */
export function useSignaturesPersisted(store: SignatureStore = pdfSignatureStore()): boolean {
  return useSyncExternalStore(store.subscribe, store.persisted, store.persisted)
}
