/**
 * Library imports of received volumes still owed. Intake names a volume in the register by the
 * library document id it reserved (`src/pdf/intake/source.ts`) and makes the document itself after
 * the register, from the stored source, as after-work. Until then the id names no library document.
 * The runner hands each such import here once its register landed (`oweSourceImport`);
 * `PdfSession.open` of that id waits for it, or starts it when it has not started yet, so opening
 * the source before its import still opens it.
 *
 * The imports run one at a time in the order owed (each reads its whole volume), and an import
 * asked for by an open goes ahead of those not started. Each runs once: a failed one is forgotten,
 * and the open that waited for it reports the PDF as not available. Page memory only: after a
 * refresh nothing is owed here, and the intake journal's `owed` runs the import again.
 */

interface Owed {
  run: () => Promise<void>
  done: Promise<void>
  start: () => void
  started: boolean
}

const owed = new Map<string, Owed>()
const waiting: string[] = []
let running = false

const next = () => {
  if (running) return
  const id = waiting.shift()
  if (id === undefined) return
  owed.get(id)?.start()
}

/**
 * Owes the library import `run` of the reserved document `documentId` (see the file comment); it
 * starts once the imports owed before it are done. A document owed already keeps its first import.
 * Resolves when the import ended; never rejects.
 */
export function oweSourceImport(documentId: string, run: () => Promise<void>): Promise<void> {
  const known = owed.get(documentId)
  if (known) return known.done
  let start!: () => void
  const entry: Owed = {
    run,
    started: false,
    start: () => start(),
    done: new Promise<void>((resolve) => {
      start = () => {
        if (entry.started) return
        entry.started = true
        running = true
        const at = waiting.indexOf(documentId)
        if (at >= 0) waiting.splice(at, 1)
        void entry
          .run()
          .catch(() => {})
          .finally(() => {
            owed.delete(documentId)
            running = false
            resolve()
            next()
          })
      }
    }),
  }
  owed.set(documentId, entry)
  waiting.push(documentId)
  next()
  return entry.done
}

/**
 * The owed import of `documentId`, moved to the front of those not started (an open waits for
 * it); null when none is owed (the document is in the library, or nothing reserved it).
 */
export function sourceImportOf(documentId: string): Promise<void> | null {
  const entry = owed.get(documentId)
  if (!entry) return null
  if (!entry.started) {
    const at = waiting.indexOf(documentId)
    if (at > 0) {
      waiting.splice(at, 1)
      waiting.unshift(documentId)
    }
    next()
  }
  return entry.done
}
