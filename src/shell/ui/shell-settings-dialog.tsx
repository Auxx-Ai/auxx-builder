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
import { BookMarked, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  AgentSettings,
  DEVICE_SETTINGS_PAGES,
  useAgentSettingsAvailable,
} from '../../ui/agent-settings-page'
import { PDF_ONLY } from '../../config/app-edition'
import { usePhone } from '../../ui/lib/device-layout'
import { Button } from '../../ui/components/button'
import { toast } from '../../ui/components/sonner'
import { DeleteProjectDialog } from '../../ui/delete-project-dialog'
import { TakeoffGuidesPage, useTakeoffGuidesAvailable } from '../../ui/guides/takeoff-guides-page'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { useProjectFileActions } from '../../ui/project-home/project-files'
import { useProjectSettingsSection } from '../../ui/project-shell'
import type { KeptAppKind } from '../app-visibility'
import { setKeyboardSettingsOpener } from '../keyboard/settings-keyboard'
import { type ShellSlotsStore, useShownSlotValue } from '../shell-slots'
import { useFileDropTarget } from './file-drop/targets'
import {
  applySettingsCommits,
  leaveSettings,
  type ProjectSettingsPageId,
  type SettingsLeaveChoice,
  type SettingsPageEntry,
} from '../settings-pages'
import { CustomizeShortcutHost } from './preferences/keyboard/customize-shortcut'
import { matchesSearch, searchWords } from './preferences/model'
import {
  OVERRIDES_PAGE_ID,
  OverridesSettingsPage,
  useOverridesPageEntry,
} from './preferences/overrides-page'
import {
  PREFERENCES_SECTION,
  PreferencesSearch,
  PreferencesSectionMark,
  PreferencesSettingsPage,
  preferencePagesMatching,
  usePreferencesSettingsPages,
} from './preferences/preferences-section'
import {
  documentSectionHeading,
  type SettingsDialogGroup,
  SettingsDialogFrame,
  SettingsHost,
  SettingsRemoveButton,
  settingsPageValue,
  useSettingsCommitIn,
} from './settings-dialog'

/** This device › Takeoff guides: the guides in no workspace. */
const DEVICE_GUIDES_PAGE: SettingsPageEntry = {
  id: 'guides',
  label: 'Takeoff guides',
  icon: <BookMarked />,
}

/** The pages of a section left by the search (UP5): every page while there is none. */
function pagesMatching(
  pages: readonly SettingsPageEntry[],
  query: string,
): readonly SettingsPageEntry[] {
  const words = searchWords(query)
  return words.length ? pages.filter((page) => matchesSearch(words, [page.label])) : pages
}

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

/** The dialog while it is open: it holds the project's draft, so closing drops it. */
function OpenSettingsDialog({
  store,
  projectId,
  onOpenCostBook,
}: {
  store: ShellSlotsStore
  projectId: string | null
  onOpenCostBook?: (id: string) => void
}) {
  const settings = store.settings
  const state = useSyncExternalStore(settings.subscribe, settings.get, settings.get)
  const document = useShownSlotValue(store, state.open ? state.app : null, 'settingsPages')
  const forProject = state.open ? (state.projectId ?? projectId) : null
  // Open leaves the dialog: it applies the drafts as OK does, so a ticked book is not lost (SF13).
  const openCostBook =
    onOpenCostBook &&
    ((id: string) => {
      void applySettingsCommits(settings.commits.get()).then(
        (refusal) => {
          if (refusal) return void toast.error(refusal)
          settings.set({ open: false })
          onOpenCostBook(id)
        },
        (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
      )
    })
  const [confirm, LeaveDialog] = useConfirm()
  /** A page's Go to (LR9): out of the dialog, asking Save, Discard or Stay over pending edits. */
  const leave = async (go: () => void) => {
    const { left, refusal } = await leaveSettings(settings.commits, async () => {
      const answer = await confirm({
        title: 'Save your changes?',
        description: 'Going there closes Settings. Your changes here are not saved yet.',
        confirmText: 'Save',
        alternateText: 'Discard',
        cancelText: 'Stay',
      })
      const choice: SettingsLeaveChoice =
        answer === true ? 'save' : answer === 'alternate' ? 'discard' : 'stay'
      return choice
    })
    if (refusal) toast.error(refusal)
    if (!left) return
    settings.set({ open: false })
    go()
  }
  const project = useProjectSettingsSection(forProject, openCostBook, leave)
  const agents = useAgentSettingsAvailable()
  const guidesAvailable = useTakeoffGuidesAvailable()
  const overridesPage = useOverridesPageEntry()
  // This device: AI agents where the app offers them, the takeoff guides on this device (PG7)
  // where the library has guides (not in the embed), and Overrides always (UP11).
  const devicePages = [
    ...(agents ? DEVICE_SETTINGS_PAGES : []),
    ...(guidesAvailable ? [DEVICE_GUIDES_PAGE] : []),
    // Without an account every value is this device's.
    ...(PDF_ONLY ? [] : [overridesPage]),
  ]
  const allPreferencePages = usePreferencesSettingsPages()
  const phone = usePhone()
  // Keyboard is of little use on a phone: last there.
  const preferencePages = phone
    ? [...allPreferencePages].sort(
        (a, b) => Number(a.id === 'keyboard') - Number(b.id === 'keyboard'),
      )
    : allPreferencePages
  const [devicePageId, setDevicePageId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const searching = searchWords(query).length > 0
  // The row the search chose: it flashes once (UP5), then the mark goes so a second pick flashes.
  const [flashId, setFlashId] = useState<string | null>(null)
  useEffect(() => {
    if (!flashId) return
    const timer = window.setTimeout(() => setFlashId(null), 1500)
    return () => window.clearTimeout(timer)
  }, [flashId])
  const [asking, setAsking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deleteProject = async (ids: readonly string[]) => {
    if (!project) return
    setDeleting(true)
    const refusal = await project.trash(ids)
    setDeleting(false)
    if (refusal) return void toast.error(refusal)
    setAsking(false)
    settings.set({ open: false })
  }
  const scope = useMemo(
    () => ({ commits: settings.commits, section: 'project' as const }),
    [settings.commits],
  )
  useSettingsCommitIn(scope, project?.commit ?? NO_DRAFT)
  // The dialog's body in state: the dialog mounts its portal a render after this one, so a plain
  // ref would still be empty when the target registers.
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const bodyRef = useMemo(() => ({ current: body }), [body])
  const fileActions = useProjectFileActions(forProject ?? '')
  useFileDropTarget(
    bodyRef,
    !!forProject &&
      !!project && {
        accepts: ['pdf', 'image'],
        label: `Add to ${project.name}`,
        onDrop: (dropped) => {
          fileActions.drop(dropped)
          toast.info(
            `Adding ${dropped.length === 1 ? dropped[0].name : `${dropped.length} files`} to ${project.name}: OK and Cancel do not apply to them.`,
          )
        },
      },
  )
  if (!state.open) return null
  const matchingPreferences = preferencePagesMatching(query)
  const groups: SettingsDialogGroup[] = [
    ...(project
      ? [{ id: 'project', heading: project.name, pages: pagesMatching(project.pages, query) }]
      : []),
    ...(document
      ? [
          {
            id: 'document',
            heading: documentSectionHeading(document),
            pages: pagesMatching(document.pages, query),
          },
        ]
      : []),
    {
      id: PREFERENCES_SECTION,
      heading: 'Preferences',
      headingMark: <PreferencesSectionMark />,
      pages: searching
        ? preferencePages.filter((page) => matchingPreferences.has(page.id))
        : preferencePages,
    },
    { id: 'device', heading: 'This device', pages: pagesMatching(devicePages, query) },
  ].filter((group) => group.pages.length > 0)
  const section =
    state.section === 'device'
      ? 'device'
      : state.section === 'preferences'
        ? 'preferences'
        : (state.section === 'project' || !document) && forProject
          ? 'project'
          : document
            ? 'document'
            : 'preferences'
  // The project's pages show once it is read.
  if (section === 'project' && !project) return null
  const projectPage =
    project?.pages.find((page) => page.id === state.projectPage) ?? project?.pages[0]
  const documentPage =
    document?.pages.find((page) => page.id === state.documentPage) ?? document?.pages[0]
  const devicePage = devicePages.find((page) => page.id === devicePageId) ?? devicePages[0]!
  const preferencesPage =
    preferencePages.find((page) => page.id === state.preferencesPage) ?? preferencePages[0]!
  const value =
    section === 'project'
      ? settingsPageValue('project', projectPage?.id ?? '')
      : section === 'device'
        ? settingsPageValue('device', devicePage.id)
        : section === 'preferences'
          ? settingsPageValue(PREFERENCES_SECTION, preferencesPage.id)
          : settingsPageValue('document', documentPage?.id ?? '')
  const close = () => settings.set({ open: false })
  return (
    <>
      <SettingsDialogFrame
        open
        onOpenChange={(open) => !open && settings.set({ open: false })}
        groups={groups}
        value={value}
        search={{ value: query, onChange: setQuery }}
        onValueChange={(next) => {
          const at = next.indexOf(':')
          const group = next.slice(0, at)
          const page = next.slice(at + 1)
          setQuery('')
          if (group === 'project')
            settings.set({ section: 'project', projectPage: page as ProjectSettingsPageId })
          else if (group === PREFERENCES_SECTION)
            settings.set({ section: 'preferences', preferencesPage: page })
          else if (group === 'device') {
            setDevicePageId(page)
            settings.set({ section: 'device' })
          } else settings.set({ section: 'document', documentPage: page })
        }}
        commits={settings.commits}
        leadingAction={
          section === 'project' && project ? (
            <Button
              variant="destructive-ghost"
              disabled={deleting}
              data-testid="settings-delete-project"
              onClick={() => setAsking(true)}
            >
              <Trash2 /> Delete project…
            </Button>
          ) : section === 'document' && document?.remove ? (
            <SettingsRemoveButton remove={document.remove} onClose={close} />
          ) : (
            section === 'preferences' &&
            !searching && (
              <span className="text-xs text-muted-foreground" data-testid="preferences-footer-note">
                {phone
                  ? 'Preferences apply at once.'
                  : 'Preferences apply at once. OK and Cancel apply to the project and the document.'}
              </span>
            )
          )
        }
        contentRef={setBody}
      >
        {searching ? (
          <PreferencesSearch
            query={query}
            onChoose={(page, rowId) => {
              setQuery('')
              setFlashId(rowId)
              settings.set({ section: 'preferences', preferencesPage: page })
            }}
          />
        ) : (
          <>
            {section === 'project' && projectPage?.element}
            {section === 'preferences' && (
              <PreferencesSettingsPage
                pageId={preferencesPage.id}
                flashId={flashId}
                close={close}
              />
            )}
            {section === 'device' &&
              (devicePage.id === OVERRIDES_PAGE_ID ? (
                <OverridesSettingsPage close={close} />
              ) : devicePage.id === DEVICE_GUIDES_PAGE.id ? (
                <TakeoffGuidesPage orgId={null} role={null} onClose={close} />
              ) : (
                <AgentSettings />
              ))}
          </>
        )}
        <SettingsHost host={settings.host('body')} hidden={section !== 'document' || searching} />
      </SettingsDialogFrame>
      <LeaveDialog />
      {project && (
        <DeleteProjectDialog
          open={asking}
          name={project.name}
          groups={project.trashGroups}
          busy={deleting}
          onCancel={() => setAsking(false)}
          onConfirm={(ids) => void deleteProject(ids)}
        />
      )}
    </>
  )
}

const NO_DRAFT = { dirty: false, invalid: null, apply: () => null }
