/**
 * The Auto-setup work last seen per document, per browser: the work signature
 * (`autoSetupWorkSignature`) the user saw when they opened the popover or applied, by document id.
 * Work whose signature differs is new, and the button glows for it. Only the newest
 * `PDF_AUTO_SETUP_SEEN_LIMIT` documents are kept.
 */
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'

export const PDF_AUTO_SETUP_SEEN_KEY = 'auxx-pdf-auto-setup-seen'
/** Documents remembered at most; the oldest seen drop off first. */
export const PDF_AUTO_SETUP_SEEN_LIMIT = 200

type Seen = Record<string, string>

const validSeen = (value: unknown): Seen => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Seen = {}
  for (const [id, signature] of Object.entries(value))
    if (typeof signature === 'string') out[id] = signature
  return out
}

/** The memory over `storage` (tests pass their own). */
export function autoSetupSeenMemory(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
) {
  const read = (): Seen => readJson(storage, PDF_AUTO_SETUP_SEEN_KEY, validSeen, () => ({}))
  return {
    /** The signature last seen for `documentId`, or null. */
    seen(documentId: string): string | null {
      return read()[documentId] ?? null
    },
    /** Remembers `signature` as seen for `documentId` (the newest entry). */
    markSeen(documentId: string, signature: string): void {
      const current = read()
      if (current[documentId] === signature) return
      delete current[documentId]
      const entries = [...Object.entries(current), [documentId, signature] as const]
      writeJson(
        storage,
        PDF_AUTO_SETUP_SEEN_KEY,
        Object.fromEntries(entries.slice(-PDF_AUTO_SETUP_SEEN_LIMIT)),
      )
    },
  }
}

export type AutoSetupSeenMemory = ReturnType<typeof autoSetupSeenMemory>

/**
 * Whether the button glows (AS2, AS3): there is ticked work (the count) and its signature is not the
 * one last seen for the document. No glow while there is nothing to apply.
 */
export const autoSetupIsNew = (count: number, signature: string, seen: string | null): boolean =>
  count > 0 && !!signature && signature !== seen
