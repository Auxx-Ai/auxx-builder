/**
 * The home screen's rules: the addresses of the home screen and the builder, the document Resume
 * opens, the startup rule of `/`, and the way home every app reaches through the shell (the logo,
 * the app switcher's Home, File › Home).
 *
 * - `/` is always the home screen (H2); `/design` is the builder with nothing open (H1), where `/`
 *   was before.
 * - **Resume** (H2, H4) is the newest document of any kind this browser remembers opening (the
 *   recent list every app writes, estimates and cost books among them), else the library's last
 *   active design or PDF. On desktop designs and PDFs are files and the platform keeps their
 *   order, so the library's last active document comes first there.
 * - **Open the last document at startup** (H15): on, the first load of `/` on a page opens Resume
 *   at once instead of the home screen.
 * - The router registers the way home (`registerHomeNavigator`); targets without a router (the
 *   Shopify embed, H6) register none, so no Home entry shows there.
 *
 * No React and no router here.
 */
import { PDF_ONLY } from '../config/app-edition'
import { projectRouteOf } from './project-routes'

/** The home screen's address (H2). */
export const HOME_ROUTE = '/'
/** The builder's address with nothing open (H1). */
export const DESIGN_APP_ROUTE = '/design'

/** A document Resume can open: the recent list's kinds. */
export interface ResumeDocument {
  kind: 'design' | 'pdf' | 'estimate' | 'cost-book'
  id: string
}

/**
 * The document Resume opens: `remembered` (the recent list, newest first, already left to what the
 * library still lists) first, else `lastActive`; with `files` (desktop, designs and PDFs kept as
 * files in the platform's own list) `lastActive` first. Null when there is neither.
 */
export function resumeDocument({
  remembered,
  lastActive,
  files,
}: {
  remembered: readonly ResumeDocument[]
  lastActive: ResumeDocument | null
  files: boolean
}): ResumeDocument | null {
  if (files && lastActive) return lastActive
  return remembered[0] ?? lastActive
}

/** The address of a document Resume opens (the plain route; it redirects into its project). */
export function resumeHref(document: ResumeDocument): string {
  if (document.kind === 'cost-book') return `/cost-book/${encodeURIComponent(document.id)}`
  return projectRouteOf(document.kind, document.id, null)
}

/**
 * Where `/` goes before anything is drawn (H2, H15), or null to show the home screen: the
 * builder where the target has no other apps (no home there), Resume on the page's first load when
 * "Open the last document at startup" is on and there is a document to resume.
 */
export function startRedirect({
  homeAvailable,
  first,
  openLastAtStartup,
  resume,
}: {
  /** The target has the home screen (web and desktop; not a target without the other apps). */
  homeAvailable: boolean
  /** The page's first route resolution. */
  first: boolean
  openLastAtStartup: boolean
  resume: ResumeDocument | null
}): string | null {
  if (!homeAvailable) return DESIGN_APP_ROUTE
  if (first && openLastAtStartup && resume) return resumeHref(resume)
  return null
}

// ── The way home (H7) ────────────────────────────────────────────────────────

let navigator: (() => void) | null = null
const listeners = new Set<() => void>()

/** The router's navigation to the home screen; returns the unregister. */
export function registerHomeNavigator(next: () => void): () => void {
  navigator = next
  for (const listener of [...listeners]) listener()
  return () => {
    if (navigator !== next) return
    navigator = null
    for (const listener of [...listeners]) listener()
  }
}

/** Whether there is a home screen to go to (a router registered its navigation). */
export const homeAvailable = (): boolean => navigator !== null

/** Whether Help offers Set up Auxx…: its steps are the account and the other apps' (`first-run.ts`). */
export const setUpAvailable = (): boolean => homeAvailable() && !PDF_ONLY

/** Goes to the home screen (the logo, the switcher's Home, File › Home); nothing without one. */
export function goHome(): void {
  navigator?.()
}

/** Calls `listener` when the way home comes or goes; returns the unsubscribe. */
export function subscribeHome(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
