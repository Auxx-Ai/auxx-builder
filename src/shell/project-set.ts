/**
 * The Set a document was opened from (drawing index plan: "a design opened from a set knows its set
 * (the shell keeps the set as context, as a set session does for PDFs today)"). The PDF app's Set
 * panel notes it when it opens a design member, and the set tools (`get_project`,
 * `record_findings`) take it as their default set with that design open, so the design side finds
 * its drawings without asking for ids. Kept for the tab's session (it survives a reload, not a new
 * tab); neither app's code, so both may read it.
 */

const KEY = 'auxx-project-set'

let memory: Record<string, string> = {}

function stored(): Record<string, string> {
  try {
    const json = globalThis.sessionStorage?.getItem(KEY)
    const value = json ? (JSON.parse(json) as unknown) : null
    if (value && typeof value === 'object' && !Array.isArray(value))
      memory = { ...(value as Record<string, string>), ...memory }
  } catch {
    /* no session storage: memory only */
  }
  return memory
}

/** Notes that `documentId` (a design or a PDF) was opened from set `setId`. */
export function rememberProjectSet(documentId: string, setId: string): void {
  memory = { ...stored(), [documentId]: setId }
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(memory))
  } catch {
    /* a preference: never in the way */
  }
}

/** The set `documentId` was opened from in this tab, or null. */
export function projectSetOf(documentId: string): string | null {
  const value = stored()[documentId]
  return typeof value === 'string' && value ? value : null
}

/** Forgets every remembered set (tests). */
export function forgetProjectSets(): void {
  memory = {}
  try {
    globalThis.sessionStorage?.removeItem(KEY)
  } catch {
    /* nothing kept */
  }
}
