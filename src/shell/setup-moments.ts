/**
 * The setup wizard's questions asked later, in the app, when they matter: the rules for which small
 * card may show, and the signal of a modifier-click. Only for someone who saw the first visit
 * (`firstVisitAt`): everyone before it answered or skipped the wizard.
 *
 * - `keys`: Which keys are you used to? The first time an item is clicked with a modifier held.
 * - `saved`: Saved in this browser. Once, after the first document of their own is saved.
 *
 * Pure apart from the signal's listeners. The builder's and the PDF app's selection code call
 * `noteModifierSelect`, so this file imports types only; `src/app/setup-moments-host.tsx` listens.
 */
import type { SelectionModifierScheme } from '../config/editor-policy'
import type { DeviceLayout } from '../ui/lib/device-layout'
import type { FirstRunCloud, FirstRunState } from './first-run'

export type SetupMoment = 'keys' | 'saved'

type MomentState = Pick<FirstRunState, 'firstVisitAt' | 'software' | 'keysAskedAt' | 'savedNoteAt'>

/** Whether the keys question is still open for this person. */
const keysOpen = (state: MomentState) => !state.software && !state.keysAskedAt

/** Whether any moment may still come: false for nearly everyone, for whom the host does nothing. */
export const setupMomentsOpen = (state: MomentState): boolean =>
  !!state.firstVisitAt && (keysOpen(state) || !state.savedNoteAt)

/** The document a path shows in one of the apps; null on Home, a project page or an empty app. */
export function shownDocumentId(pathname: string): string | null {
  const match = /^(?:\/project\/[^/]+)?\/(?:design|pdf|estimate|board)\/([^/]+)\/?$/.exec(pathname)
  return match ? match[1]! : null
}

/** What the rules read of a library row (`LibraryEntry`, structurally). */
export interface MomentDocument {
  readonly id: string
  readonly kind: string
  readonly trashed: boolean
  readonly cloud?: unknown
}

const DOCUMENT_KINDS: ReadonlySet<string> = new Set(['design', 'pdf', 'estimate', 'board'])

export interface SetupMomentInput {
  readonly state: MomentState
  readonly pathname: string
  readonly device: DeviceLayout
  /** The selection keys in use, one per app that has them. */
  readonly schemes: readonly SelectionModifierScheme[]
  /** An item was clicked with a modifier held since the page loaded. */
  readonly modifierSelected: boolean
  /** Documents are kept in the browser: the web, not desktop. */
  readonly inBrowser: boolean
  readonly cloud: FirstRunCloud
  readonly documents: readonly MomentDocument[]
  /** Library ids of the samples, which are nobody's work. */
  readonly samples: readonly string[]
}

/**
 * The one card that may show now. The keys question first: it answers the click just made. It is not
 * asked where the keys were changed in Preferences, which answers it, nor without a keyboard.
 */
export function setupMoment(input: SetupMomentInput): SetupMoment | null {
  const { state } = input
  const shown = shownDocumentId(input.pathname)
  if (!state.firstVisitAt || !shown) return null
  if (
    keysOpen(state) &&
    input.modifierSelected &&
    input.device === 'desktop' &&
    input.schemes.every((scheme) => scheme === 'revit')
  )
    return 'keys'
  const signedOut = input.cloud === 'signed-out' || input.cloud === 'off'
  if (state.savedNoteAt || !input.inBrowser || !signedOut || input.samples.includes(shown))
    return null
  const own = input.documents.some(
    (document) =>
      DOCUMENT_KINDS.has(document.kind) &&
      !document.trashed &&
      !document.cloud &&
      !input.samples.includes(document.id),
  )
  return own ? 'saved' : null
}

// ── The signal ───────────────────────────────────────────────────────────────

const listeners = new Set<() => void>()

/** An item was clicked with a selection key held. Called once per click, never per frame. */
export function noteModifierSelect(): void {
  for (const listener of [...listeners]) listener()
}

/** Calls `listener` on each `noteModifierSelect`; returns the unsubscribe. */
export function onModifierSelect(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
