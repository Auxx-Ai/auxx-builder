/**
 * Account settings' state: one dialog in the settings dialog's layout (`SettingsDialogFrame`) for
 * the person, next to Settings (the project, the file and This device, `ShellSettingsDialog`). Its
 * sections:
 *
 * - **you** (heading: the person's name; signed in only): AI agents, what belongs to the account:
 *   the remote MCP URL with how to connect an AI app, the connected AI apps with Revoke, and their
 *   recent work (this browser's switch and level are Settings › This device). Its General page
 *   (Open the last document at startup) is Settings › Preferences › Saving & startup now (UP6);
 * - **organization** (heading: its name; signed in only): General (name, your role, Leave or
 *   Delete), Plan, Members (invitations in it), AI agents, API tokens (admins and owners) and
 *   Storage.
 *
 * Signed out it has nothing to show and does not open (UP6). New organization is under the
 * sidebar. The account menu's Account settings opens it on You › AI agents, and draws it
 * (`src/cloud/ui/account-settings-dialog.tsx`). A plain store: no React rendering here.
 */
import { useSyncExternalStore } from 'react'

/** The dialog's two sections. */
export type AccountSettingsSection = 'you' | 'organization'

/** You's pages (UP6: General went to Preferences). */
export type YouSettingsPageId = 'agents'

/** An organization's pages; `api-tokens` for admins and owners only. */
export type OrganizationSettingsPageId =
  | 'general'
  | 'plan'
  | 'members'
  | 'directory'
  | 'guides'
  | 'agents'
  | 'api-tokens'
  | 'storage'

export type AccountSettingsState =
  | { open: false }
  | {
      open: true
      section: AccountSettingsSection
      page: string
      /** The organization shown; null: the session's current one. */
      organizationId: string | null
      /**
       * New workspace is open over the dialog (`openCreateWorkspace`: "Cloud storage full" in
       * Personal). `PP-5` turns it into Create team workspace.
       */
      creatingWorkspace?: boolean
    }

let state: AccountSettingsState = { open: false }
const listeners = new Set<() => void>()

function set(next: AccountSettingsState) {
  state = next
  for (const listener of [...listeners]) listener()
}

/**
 * Opens You › AI agents (This device's link, the agent's settings): takes no argument, so it can be
 * a click handler.
 */
export function openAccountSettings(): void {
  openYouSettings('agents')
}

/** Opens page `page` of You (the account menu's Account settings: AI agents, UP6). */
export function openYouSettings(page: YouSettingsPageId = 'agents'): void {
  set({ open: true, section: 'you', page, organizationId: null })
}

/** Opens page `page` (default General) of organization `organizationId`. */
export function openOrganizationSettings(
  organizationId: string,
  page: OrganizationSettingsPageId = 'general',
): void {
  set({ open: true, section: 'organization', page, organizationId })
}

/** Shows page `page` of `section` in the open dialog. */
export function showAccountSettingsPage(section: AccountSettingsSection, page: string): void {
  if (state.open) set({ ...state, section, page })
}

/**
 * Opens New workspace over the account settings dialog (the way out of "Cloud storage full" in
 * Personal is a team workspace; `PP-5` makes this Create team workspace with its trial and price).
 * Takes no argument, so it can be a click handler.
 */
export function openCreateWorkspace(): void {
  set(
    state.open
      ? { ...state, creatingWorkspace: true }
      : {
          open: true,
          section: 'you',
          page: 'agents',
          organizationId: null,
          creatingWorkspace: true,
        },
  )
}

/** Closes New workspace (the dialog behind it stays open). */
export function closeCreateWorkspace(): void {
  if (state.open && state.creatingWorkspace) set({ ...state, creatingWorkspace: false })
}

export function closeAccountSettings(): void {
  if (state.open) set({ open: false })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => state

/** The dialog's state. */
export function useAccountSettings(): AccountSettingsState {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
