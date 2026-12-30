/**
 * The PDF app's tabs as opening a document for a remote agent needs them (agent documents plan;
 * owner decision 2 of October 15): a document goes behind the current tab, and only the person's
 * Show brings it to the front. The PDF app registers them while it is mounted; the app's opener
 * (`src/app/agent-open.ts`) reads them.
 */
export interface AgentPdfTabs {
  /** The document has a tab. */
  has(documentId: string): boolean
  /** The document is the active tab's. */
  isActive(documentId: string): boolean
  /** Opens the document as a tab behind the active one. */
  openBehind(documentId: string): void
  /** Brings its tab to the front (the toast's Show). */
  show(documentId: string): void
  /** The detail board of the active tab, or null when the active tab is no board. */
  activeBoard?(): string | null
  /** The detail board has a tab. */
  hasBoard?(boardId: string): boolean
  /** Opens the detail board as a tab behind the active one (an agent's board edit). */
  openBoardBehind?(boardId: string): void
}

let registered: AgentPdfTabs[] = []

export function registerAgentPdfTabs(tabs: AgentPdfTabs): () => void {
  registered = [...registered, tabs]
  return () => {
    registered = registered.filter((entry) => entry !== tabs)
  }
}

/** The PDF app's tabs while it is mounted, else null. */
export function agentPdfTabs(): AgentPdfTabs | null {
  return registered[registered.length - 1] ?? null
}
