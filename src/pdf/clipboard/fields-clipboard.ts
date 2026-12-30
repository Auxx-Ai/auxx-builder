/**
 * The fields clipboard: the last Copy fields, apart from the markup clipboard, so ⌘C, ⌘V and a
 * markup paste do not touch it nor it them.
 *
 * It lives in memory and in `localStorage` (`auxx-pdf-fields-clipboard`), so another tab or another
 * PDF of the project can paste it. What it holds is a `PdfCopiedFields` as saved, whose own `version`
 * `restoreCopiedFields` reads; a value that does not restore is empty. The newest copy wins, whichever
 * tab made it. The project id it carries is what Paste fields asks (`copiedFieldsReach`).
 */
import { type PdfCopiedFields, restoreCopiedFields } from '../commands/copy-fields'

export const PDF_FIELDS_CLIPBOARD_KEY = 'auxx-pdf-fields-clipboard'

export type FieldsClipboardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

let memory: PdfCopiedFields | null = null
/** The last stored text read, so a store's snapshot keeps its identity until the text changes. */
let read: { text: string; sample: PdfCopiedFields } | null = null
const listeners = new Set<() => void>()

const browserStorage = (): FieldsClipboardStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Holds `sample` as the newest copy (memory, and `localStorage` when there is one). */
export function writeFieldsClipboard(
  sample: PdfCopiedFields,
  storage: FieldsClipboardStorage | null = browserStorage(),
): void {
  memory = structuredClone(sample)
  try {
    storage?.setItem(PDF_FIELDS_CLIPBOARD_KEY, JSON.stringify(sample))
  } catch {
    // Quota or a private window: this tab's memory holds it, and an older stored copy must not win.
    try {
      storage?.removeItem(PDF_FIELDS_CLIPBOARD_KEY)
    } catch {
      // Nothing more to do: the read falls back as it can.
    }
  }
  for (const listener of listeners) listener()
}

/**
 * The newest copy: `localStorage` first (another tab may have copied), then this tab's memory. The
 * same object until it changes, so it may be a store's snapshot; read it, do not change it.
 */
export function readFieldsClipboard(
  storage: FieldsClipboardStorage | null = browserStorage(),
): PdfCopiedFields | null {
  try {
    const text = storage?.getItem(PDF_FIELDS_CLIPBOARD_KEY)
    if (text) {
      if (read?.text === text) return read.sample
      const sample = restoreCopiedFields(JSON.parse(text))
      if (sample) {
        read = { text, sample }
        return sample
      }
    }
  } catch {
    // Unreadable: fall back to memory.
  }
  return memory
}

/** Calls `listener` on a copy in this tab or, through the `storage` event, in another. */
export function subscribeFieldsClipboard(listener: () => void): () => void {
  const onStorage = (event: Pick<StorageEvent, 'key'>) => {
    if (event.key === PDF_FIELDS_CLIPBOARD_KEY || event.key === null) listener()
  }
  const view = typeof window === 'undefined' ? null : window
  listeners.add(listener)
  view?.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    view?.removeEventListener('storage', onStorage)
  }
}

/** Forgets this tab's copy (tests). */
export function resetFieldsClipboardMemory(): void {
  memory = null
  read = null
}
