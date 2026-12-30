/**
 * The documents this window's apps have open: every app publishes its open documents (the design
 * shown, the PDF tabs, the estimate) whether it is the app shown or kept mounted and hidden, so the
 * window's report to the desktop's window registry (`src/platform/desktop/window-state.ts`) names
 * everything the window holds (one file, one window). Fed by `useAgentOpenDocuments`
 * (`src/ui/cloud-document.tsx`) beside the user room's list. Platform-neutral and React-free; on
 * the web nothing reads it.
 */

/** A document an app has open: its library id and kind. */
export interface WindowAppDocument {
  readonly libraryId: string
  readonly kind: string
}

type Listener = () => void
const byApp = new Map<string, { documents: readonly WindowAppDocument[] }[]>()
const listeners = new Set<Listener>()
let snapshot: readonly WindowAppDocument[] = []

function update(): void {
  const seen = new Set<string>()
  const next: WindowAppDocument[] = []
  for (const published of byApp.values()) {
    // The app's most recent publication not released is its own (a route change publishes the
    // next before releasing the last).
    for (const document of published.at(-1)?.documents ?? []) {
      if (seen.has(document.libraryId)) continue
      seen.add(document.libraryId)
      next.push(document)
    }
  }
  const same =
    next.length === snapshot.length &&
    next.every(
      (document, index) =>
        document.libraryId === snapshot[index]?.libraryId &&
        document.kind === snapshot[index]?.kind,
    )
  if (same) return
  snapshot = next
  for (const listener of [...listeners]) listener()
}

/** Publishes `app`'s open documents; returns the release. */
export function publishWindowDocuments(
  app: string,
  documents: readonly WindowAppDocument[],
): () => void {
  const entry = {
    documents: documents.map((document) => ({
      libraryId: document.libraryId,
      kind: document.kind,
    })),
  }
  const list = byApp.get(app) ?? []
  list.push(entry)
  byApp.set(app, list)
  update()
  return () => {
    const current = byApp.get(app)
    const index = current?.indexOf(entry) ?? -1
    if (!current || index < 0) return
    current.splice(index, 1)
    if (!current.length) byApp.delete(app)
    update()
  }
}

/** Every document the window's apps have open, each once. */
export function windowDocuments(): readonly WindowAppDocument[] {
  return snapshot
}

export function subscribeWindowDocuments(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// ── The focused tab's document (for the native branch's `activeDocumentId`) ─────────────

let active: string | null = null

/** The library id of the document the focused tab shows (the shell's crumb sets it), or null. */
export function activeWindowDocument(): string | null {
  return active
}

/** Sets the focused tab's document; the window's report follows. */
export function setActiveWindowDocument(id: string | null): void {
  if (id === active) return
  active = id
  for (const listener of [...listeners]) listener()
}
