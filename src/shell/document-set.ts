/**
 * A document's project (document sets plan): the rule and the stores of `document-set-rule.ts`
 * (kept free of React for the headless agent tools), with the React hook that follows them.
 */
import { useSyncExternalStore } from 'react'
import { currentSet, subscribeDocumentSets } from './document-set-rule'

export * from './document-set-rule'

// ── React ────────────────────────────────────────────────────────────────────────────────────

/** The tab's current project, following changes made by any app. */
export function useCurrentSet(): string | null {
  return useSyncExternalStore(subscribeDocumentSets, currentSet, () => null)
}
