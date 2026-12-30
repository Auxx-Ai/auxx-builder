/**
 * View › Rulers: whether the page tiles show their rulers, a view preference per browser
 * (`auxx-pdf-rulers`, version 1), not saved in the PDF. Off by default. A store of its own, so the
 * toggle renders only what reads it; another tab's change arrives through the `storage` event.
 */
import { useSyncExternalStore } from 'react'
import { browserStorage } from '../../shell/preference-values'

export const PDF_RULERS_STORAGE_KEY = 'auxx-pdf-rulers'
const VERSION = 1

/** The stored text's `shown`, false for anything else. */
export function readPdfRulersShown(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    const text = storage.getItem(PDF_RULERS_STORAGE_KEY)
    if (!text) return false
    const value = JSON.parse(text) as unknown
    return (
      !!value &&
      typeof value === 'object' &&
      (value as { version?: unknown }).version === VERSION &&
      (value as { shown?: unknown }).shown === true
    )
  } catch {
    return false
  }
}

export interface PdfRulersStore {
  get(): boolean
  set(shown: boolean): void
  subscribe(listener: () => void): () => void
}

export function createPdfRulersStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): PdfRulersStore {
  let shown: boolean | null = null
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PDF_RULERS_STORAGE_KEY) return
    const next = readPdfRulersShown(storage)
    if (next === shown) return
    shown = next
    notify()
  }
  const get = () => {
    shown ??= readPdfRulersShown(storage)
    return shown
  }
  return {
    get,
    set(next) {
      if (next === get()) return
      shown = next
      try {
        storage.setItem(PDF_RULERS_STORAGE_KEY, JSON.stringify({ version: VERSION, shown: next }))
      } catch {
        // A full or blocked storage keeps the choice for this session.
      }
      notify()
    },
    subscribe(listener) {
      if (!listeners.size && typeof window !== 'undefined')
        window.addEventListener('storage', onStorage)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size && typeof window !== 'undefined')
          window.removeEventListener('storage', onStorage)
      }
    },
  }
}

let shared: PdfRulersStore | null = null

/** The browser's store, made on first use. */
export function pdfRulersStore(): PdfRulersStore {
  shared ??= createPdfRulersStore()
  return shared
}

/** Whether View › Rulers is on. */
export function usePdfRulersShown(store: PdfRulersStore = pdfRulersStore()): boolean {
  return useSyncExternalStore(store.subscribe, store.get, () => false)
}

/** Turns the rulers on or off. */
export const setPdfRulersShown = (shown: boolean, store: PdfRulersStore = pdfRulersStore()) =>
  store.set(shown)
