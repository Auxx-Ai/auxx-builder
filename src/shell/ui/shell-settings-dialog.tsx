/**
 * The one settings dialog (project routes and motion), drawn by `ShellFrame` and opened through
 * `ShellSlotsStore.settings`:
 *
 * - **Project** (heading: the project's name) while a project is shown, or for the project an app
 *   asked for (`requestProjectDialog`): General, Team, People and roles (a cloud project's),
 *   Measures, Cost books (`useProjectSettingsSection`), over a draft;
 * - **the document** (heading: its name with the app's kind) of the app shown when the dialog
 *   opened (in a split, the focused tile's): the pages the app lends (`settingsPages`), drawn by the
 *   app into the dialog (`ShellSettingsPages`), over the app's draft. A board lends none, so there
 *   is no document section.
 *
 * - **Preferences**, signed in or out: the person's habits from the registry
 *   (`src/shell/preferences/`), one page per `PREFERENCE_PAGES` entry (`./preferences/`), applied
 *   at once like This device, so OK and Cancel leave them alone (the footer says so while a
 *   Preferences page shows). The heading's cloud or laptop says where they are saved.
 * - **This device**: AI agents (`AgentSettings`), the app setting of this browser with its
 *   sessions, local connection help and the device's level (the account's AI apps are Account
 *   settings › You); applied at once, so OK and Cancel leave it alone. Where the app offers no AI
 *   agents (the embed) there is none. Open the last document at startup, which it had where the
 *   cloud is off, is Preferences › Saving & startup (UP6). **Overrides**, always: the Preferences
 *   rows with a value on this device only, counted in the sidebar
 *   (`./preferences/overrides-page.tsx`). **Takeoff guides**: the guides on this device that belong
 *   to no workspace (`TakeoffGuidesPage`); a workspace's are in Account settings.
 *
 * A search box at the top of the sidebar (UP5) filters the pages by name and Preferences by its
 * rows, listing the matching rows grouped by page in the pane; choosing one opens its page and
 * flashes the row.
 *
 * Files dropped on the dialog while it has a Project section are added to that project at once (PDFs
 * as drawings, images as its files), each one step of its history: OK and Cancel do not apply to
 * them, as a toast says.
 *
 * The Project section's footer has Delete project… at its far left (`DeleteProjectDialog`): the
 * project moves to Trash at once, with the kinds of its own documents the person ticks (none at
 * first; OK and Cancel do not apply to it), and the dialog closes.
 *
 * One footer, Cancel and OK: OK applies the project's draft (one step of its history) and then the
 * document's (one step of the document's), and closes; Cancel, Escape and × drop both. The drafts
 * live while the dialog is open (`OpenSettingsDialog`), across pages and sections.
 *
 * Outside a project the dialog has the document's section, Preferences and This device. The app
 * bar's Settings opens it on the document's first page, else the project's General, else
 * Preferences › General.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { KeptAppKind } from '../app-visibility'
import { setKeyboardSettingsOpener } from '../keyboard/settings-keyboard'
import type { ShellSlotsStore } from '../shell-slots'
import { deferredComponent } from './deferred-component'
import { CustomizeShortcutHost } from './preferences/keyboard/customize-shortcut'

/** The dialog's pages and frame, fetched when it first opens. */
const OpenSettingsDialog = deferredComponent(
  () => import('./open-settings-dialog').then((module) => module.OpenSettingsDialog),
  { onFailed: ({ store }) => store.settings.set({ open: false }) },
)

export function ShellSettingsDialog({
  store,
  projectId,
  shownApp = null,
  onOpenCostBook,
}: {
  store: ShellSlotsStore
  /** The shown project (null: none). */
  projectId: string | null
  /** The app on screen: its document section shows beside Preferences when `KY` opens it. */
  shownApp?: KeptAppKind | null
  /** Opens a cost book in its app (Project › Cost books' Open, SF13); absent: not offered. */
  onOpenCostBook?: (id: string) => void
}) {
  const settings = store.settings
  const state = useSyncExternalStore(settings.subscribe, settings.get, settings.get)
  // `KY` and Help › Customize shortcuts: Preferences › Keyboard.
  useEffect(
    () =>
      setKeyboardSettingsOpener(() =>
        settings.set({
          open: true,
          app: shownApp,
          section: 'preferences',
          preferencesPage: 'keyboard',
          projectId: null,
        }),
      ),
    [settings, shownApp],
  )
  return (
    <>
      {/* Customize shortcut… on ribbon buttons and menu rows. */}
      <CustomizeShortcutHost shownApp={shownApp} />
      {state.open && (
        <OpenSettingsDialog store={store} projectId={projectId} onOpenCostBook={onOpenCostBook} />
      )}
    </>
  )
}
