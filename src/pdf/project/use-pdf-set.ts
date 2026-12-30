/**
 * The active Set in React (PDF-5 plan; P5-l): `usePdfSetSession` makes the app's one
 * `PdfSetSession`, `PdfSetContext` hands it to the left panel and the Markups List (P5-m), and
 * `usePdfSetState` re-renders on its changes.
 */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { type PdfSetHost, PdfSetSession, type PdfSetState } from './session'

/**
 * The app's set session over `host`, made once; the host is read through a ref so it may change
 * every render (the open documents). Disposed when the app unmounts.
 */
export function usePdfSetSession(host: PdfSetHost): PdfSetSession {
  const latest = useRef(host)
  latest.current = host
  const [session] = useState(
    () =>
      new PdfSetSession({
        library: host.library,
        openDocument: (id) => latest.current.openDocument(id),
        assetBytes: (assetId) => latest.current.assetBytes?.(assetId) ?? Promise.resolve(null),
        sharedReader: (document) => latest.current.sharedReader?.(document) ?? null,
        ...(host.openReader && { openReader: (bytes) => latest.current.openReader!(bytes) }),
        ...(host.files && { files: host.files }),
      }),
  )
  // Disposed in a microtask, not at once: StrictMode (development) runs the cleanup and the effect
  // again in one go, and disposing then dropped the set being opened and the library's updates.
  const disposing = useRef(false)
  useEffect(() => {
    disposing.current = false
    return () => {
      disposing.current = true
      queueMicrotask(() => {
        if (disposing.current) session.dispose()
      })
    }
  }, [session])
  return session
}

const NO_SESSION_STATE = { subscribe: () => () => {}, getState: () => null }

/** The session's state, or null without a session. */
export function usePdfSetState(session: PdfSetSession | null): PdfSetState | null {
  const source = session ?? NO_SESSION_STATE
  return useSyncExternalStore(source.subscribe, source.getState, source.getState)
}

/** The PDF app's set session, for the panels below the app (the Set panel, P5-m's list). */
export const PdfSetContext = createContext<PdfSetSession | null>(null)

/** The app's set session and its state (`PdfSetContext`); both null outside the PDF app. */
export function usePdfActiveSet(): { session: PdfSetSession | null; state: PdfSetState | null } {
  const session = useContext(PdfSetContext)
  return { session, state: usePdfSetState(session) }
}
