/**
 * One settings dialog for the project and the open document (project routes and motion). The shell
 * draws the dialog (`ui/shell-settings-dialog.tsx`): a **Project** section while a project is shown
 * and the shown app's **document** section, each page a sidebar item. The apps lend their section
 * as they lend their menus, through the value slot `settingsPages` (`AppSettingsPages`: the
 * document's name, the app's kind word and the pages' id, label and icon), so the dialog names no
 * app code and the Estimator chunk stays design-free.
 *
 * A page's element is drawn by the app, in its own tree (`ShellSettingsPages`,
 * `ui/settings-dialog.tsx`), and portalled into the dialog's page (`ShellSettingsStore.host`):
 * it keeps the app's contexts, and the section's draft lasts across its pages (and the other
 * section's) while the dialog is open. Inside the shell this store says which page is shown;
 * outside it (the Shopify embed) each app draws the same dialog with its section only.
 *
 * **OK and Cancel**: every page edits a draft. Each draft registers a `SettingsCommit` in the
 * dialog's `SettingsCommits` (`useSettingsCommit`); the dialog's one footer applies the changed
 * ones on OK (the project's first, each one step of its document's or the project's history) and
 * Cancel, Escape and × drop them (the drafts unmount with the dialog). OK is disabled while a draft
 * says it is invalid.
 *
 * Types and a plain store only: no React rendering here.
 */
import type { ReactNode } from 'react'
import type { KeptAppKind } from './app-visibility'

/** A page of a section, as the sidebar lists it. */
export interface SettingsPageEntry {
  id: string
  label: string
  icon?: ReactNode
  /** At the row's end: the dot of a Preferences page with a changed row. */
  marker?: ReactNode
}

/** What an app lends the shell's settings dialog (`settingsPages`): its document's section. */
export interface AppSettingsPages {
  /** The section's heading: the document's name. */
  title: string
  /** The app's kind word beside it ("PDF", "Design", "Estimate"). */
  kind: string
  /** The pages, in order; the first is where the document's settings entry opens. */
  pages: readonly SettingsPageEntry[]
  /**
   * At the footer's far left while the section shows, as the project's Delete project…: the
   * dialog closes, then `run` (which asks before it deletes). Absent: none.
   */
  remove?: { label: string; run: () => void }
}

/**
 * The dialog's sections: the project's, the open document's, Preferences (the person's habits,
 * applied at once) and This device (AI agents, an app setting of this browser applied at once).
 */
export type SettingsSection = 'project' | 'document' | 'preferences' | 'device'

/**
 * The project's pages (`levels`; `sheets`; `folders`). `team` is a cloud project's members too (it
 * replaced People and roles).
 */
export type ProjectSettingsPageId =
  | 'general'
  | 'team'
  | 'measures'
  | 'contacts'
  | 'cost-books'
  | 'levels'
  | 'units'
  | 'sheets'
  /** Folders on disk: desktop only. */
  | 'folders'

export interface ShellSettingsState {
  open: boolean
  /** The app whose document section shows (the shown app when the dialog opened). */
  app: KeptAppKind | null
  /** The section of the page shown. */
  section: SettingsSection
  /** The project page shown, or last shown while a document page is. */
  projectPage: ProjectSettingsPageId
  /** The document page shown, or last shown while a project page is; null: the first. */
  documentPage: string | null
  /** The project, when it is not the one shown (`requestProjectDialog` of an estimate's home). */
  projectId: string | null
  /** The Preferences page shown, or last shown (`PreferencePageId`); null: General. */
  preferencesPage: string | null
}

const CLOSED: ShellSettingsState = {
  open: false,
  app: null,
  section: 'document',
  projectPage: 'general',
  documentPage: null,
  projectId: null,
  preferencesPage: null,
}

/** The dialog's state and the elements the shown app draws its page and footer into. */
export interface ShellSettingsStore {
  get(): ShellSettingsState
  /** Changes the state (`open: false` forgets the rest). */
  set(next: Partial<ShellSettingsState>): void
  subscribe(listener: () => void): () => void
  /** The element the app's section draws its page into. */
  host(name: 'body'): HTMLElement
  /** The drafts OK applies. */
  commits: SettingsCommits
}

/**
 * A draft of the settings dialog: what OK applies. A page's draft registers one with
 * `useSettingsCommit` (`ui/settings-dialog.tsx`) while it is mounted.
 */
export interface SettingsCommit {
  /** The draft differs from what it was made from: OK applies only changed drafts. */
  dirty: boolean
  /** Why the draft cannot be applied (shown beside OK, which is disabled); null: it can. */
  invalid: string | null
  /** Applies the draft as one step of its document's (or the project's) history: the refusal, or null. */
  apply(): string | null | Promise<string | null>
}

/** The drafts of an open settings dialog, by key (`project:…` before the document's). */
export interface SettingsCommits {
  set(key: string, commit: SettingsCommit | null): void
  /** The drafts, a new map after each change (`useSyncExternalStore`). */
  get(): ReadonlyMap<string, SettingsCommit>
  subscribe(listener: () => void): () => void
}

export function createSettingsCommits(): SettingsCommits {
  let commits: ReadonlyMap<string, SettingsCommit> = new Map()
  const listeners = new Set<() => void>()
  return {
    set(key, commit) {
      if (commits.get(key) === commit || (!commit && !commits.has(key))) return
      const next = new Map(commits)
      if (commit) next.set(key, commit)
      else next.delete(key)
      commits = next
      for (const listener of listeners) listener()
    },
    get: () => commits,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Why OK is disabled: the first invalid draft's reason, or null. */
export function settingsInvalid(commits: ReadonlyMap<string, SettingsCommit>): string | null {
  for (const commit of commits.values()) if (commit.invalid) return commit.invalid
  return null
}

/**
 * OK: applies the changed drafts, the project's first (an estimate mirrors it), one at a time;
 * stops at the first refusal and returns it (the drafts applied before stay applied).
 */
export async function applySettingsCommits(
  commits: ReadonlyMap<string, SettingsCommit>,
): Promise<string | null> {
  const invalid = settingsInvalid(commits)
  if (invalid) return invalid
  const ordered = [...commits.entries()].sort(
    ([a], [b]) => Number(!a.startsWith('project')) - Number(!b.startsWith('project')),
  )
  for (const [, commit] of ordered) {
    if (!commit.dirty) continue
    const refusal = await commit.apply()
    if (refusal) return refusal
  }
  return null
}

/** What the person answers to leaving the dialog with edits pending (LR9). */
export type SettingsLeaveChoice = 'save' | 'discard' | 'stay'

/**
 * Leaving the dialog for somewhere else (Go to): with no changed draft it just leaves; else `ask`
 * decides. Save is OK's (`applySettingsCommits`), and a refusal stays in the dialog. `left`: the
 * caller closes the dialog and goes on.
 */
export async function leaveSettings(
  commits: SettingsCommits,
  ask: () => Promise<SettingsLeaveChoice>,
): Promise<{ left: boolean; refusal: string | null }> {
  if (![...commits.get().values()].some((commit) => commit.dirty))
    return { left: true, refusal: null }
  const choice = await ask()
  if (choice === 'stay') return { left: false, refusal: null }
  if (choice === 'discard') return { left: true, refusal: null }
  const refusal = await applySettingsCommits(commits.get())
  return { left: !refusal, refusal }
}

export function createShellSettings(): ShellSettingsStore {
  let state = CLOSED
  const listeners = new Set<() => void>()
  const hosts = new Map<string, HTMLElement>()
  const commits = createSettingsCommits()
  return {
    commits,
    get: () => state,
    set(next) {
      const merged = { ...state, ...next }
      state = merged.open ? merged : CLOSED
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    host(name) {
      let element = hosts.get(name)
      if (!element) {
        element = document.createElement('div')
        element.dataset.settingsHost = name
        element.style.display = 'contents'
        hosts.set(name, element)
      }
      return element
    },
  }
}

/** The pages lent unchanged keep their value (a new object only when an id or label changes). */
export function settingsPagesKey(pages: AppSettingsPages): string {
  return JSON.stringify([
    pages.title,
    pages.kind,
    pages.pages.map((page) => [page.id, page.label]),
    pages.remove?.label ?? null,
  ])
}
