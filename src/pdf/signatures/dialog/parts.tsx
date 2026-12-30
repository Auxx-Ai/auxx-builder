/**
 * Small parts of the Signatures dialog: its footer, the paper a mark is made on, and the note for
 * signatures that are kept for this tab only.
 */
import type { ReactNode } from 'react'
import { type SignatureStore, useSignaturesPersisted } from '../store'

/** The dialog's footer: `children` at the left and right as given, Done last. */
export function DialogFooterBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-2">
      {children}
    </div>
  )
}

/**
 * The surface a mark is shown and made on. Ink is a document color (black by default), so the
 * paper is white in the light and the dark theme, as a PDF page is.
 */
export const SIGNATURE_PAPER = 'rounded-md border bg-white'

/** Says so when the browser could not store the signatures (storage full or refused). */
export function TabOnlyNote({ store }: { store: SignatureStore }) {
  const persisted = useSignaturesPersisted(store)
  return persisted ? null : (
    <p role="status" data-testid="signatures-tab-only" className="error">
      The signatures could not be saved in this browser. They are kept for this tab only: export
      them to keep them.
    </p>
  )
}
