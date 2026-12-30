/**
 * The app bar over a project's overview, where no app lends its menus or title: the overview's own
 * File, Edit and Help (P14 adds the shell's Project and Window around them and Open project… to
 * File), the command search as Go to (the project's documents and register sheets, then the
 * commands), the Agent button, and the project's name field and save status in place of a
 * document's. File › Library (⌘/Ctrl O) is first as in every app; Edit undoes the project's own
 * steps (`sharedSetEditor`, one history per project shared with Home's cards and the agent).
 */
import { PDF_ONLY } from '../config/app-edition'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { isHTMLElement } from '../app-windows/dom-guards'
import { listenAppWindows } from '../app-windows/listen'
import { ownerDocument } from '../app-windows/owner'
import type { ProjectDocument } from '../persistence/project-document'
import { sharedSetEditor } from '../persistence/set-editor'
import { renameSet } from '../persistence/set-edits'
import { usePlatform } from '../platform/platform-context'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from './components/command'
import { toast } from './components/sonner'
import type { NewInProjectKind } from './project-home/new-in-project'
import { useProjectFileActions } from './project-home/project-files'
import type { ProjectOpenTarget } from './project-shell'
import { type ProjectOverview, type ProjectRow, projectTabs } from './project-workspace'
import { among, createMenuStructure } from '../shell/actions/menu-structure'
import type { AppBarMenus, AppBarTitle } from '../shell/app-bar'
import { setCurrentSet } from '../shell/document-set'
import { SHARED_COMMAND_ICONS } from '../shell/actions/shared-icons'
import { requestAbout } from '../shell/about'
import { requestFirstRun } from '../shell/first-run'
import { openHelpCenter } from '../shell/help-center'
import {
  HELP_ABOUT_LABEL,
  HELP_CENTER_LABEL,
  HELP_PERFORMANCE_LABEL,
  HELP_SET_UP_LABEL,
  HELP_SHORTCUTS_LABEL,
  type HelpMenuIds,
  helpMenuGroups,
} from '../shell/help-menu'
import { openKeyboardSettings } from '../shell/keyboard/settings-keyboard'
import { goHome, homeAvailable, subscribeHome } from '../shell/home'
import { markProjectLeft } from '../shell/project-routes'
import { clearProjectDesignSessions } from '../shell/workspace/project-design-sessions'
import { openProjectSheets } from '../shell/project-sheets-route'
import { CommandPaletteDialog, type MenuCommand } from '../shell/ui/application-menu'
import { requestPerformance } from '../shell/ui/performance/performance-request'
import { openTakeoffTemplateTile, requestTakeoffSetUp } from '../shell/takeoff-setup-request'

type OverviewMenu = 'File' | 'Edit' | 'Help'
type OverviewCommand = MenuCommand<OverviewMenu>

const OVERVIEW_MENUS: readonly OverviewMenu[] = ['File', 'Edit', 'Help']

const ALL_NEW_KINDS: readonly { kind: NewInProjectKind; label: string }[] = [
  { kind: 'design', label: 'New Design' },
  { kind: 'pdf', label: 'New PDF' },
  { kind: 'estimate', label: 'New Estimate' },
]
const NEW_KINDS = ALL_NEW_KINDS.filter(({ kind }) => !PDF_ONLY || kind === 'pdf')

/** The Help menu's actions by role (`src/shell/help-menu.ts`): the overview has no tutorials. */
const OVERVIEW_HELP_IDS = {
  helpCenter: 'overview.help-center',
  shortcuts: 'overview.keyboard-shortcuts',
  performance: 'overview.performance',
  setUp: 'overview.set-up-auxx',
  about: 'overview.about',
} as const satisfies HelpMenuIds

const overviewMenuStructure = createMenuStructure<OverviewCommand>(
  [
    {
      menu: 'File',
      title: 'New',
      has: among(...NEW_KINDS.map(({ kind }) => `overview.new.${kind}`)),
      prefix: 'New ',
      inline: true,
    },
  ],
  // The shell's Project and Window entries are searched too (P14 composes them in).
  ['File', 'Edit', 'Project', 'Window', 'Help'] as unknown as OverviewMenu[],
  { Help: helpMenuGroups(OVERVIEW_HELP_IDS) },
)

const KIND_LABELS: Record<ProjectRow['kind'], string> = {
  pdf: 'PDF',
  design: 'Design',
  estimate: 'Estimate',
  board: 'Board',
}

/** A key press in a text field (Undo there is the field's own). */
const inTextField = (target: EventTarget | null) =>
  isHTMLElement(target) &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

export interface ProjectOverviewBar {
  menus: AppBarMenus
  title: AppBarTitle
  /** The Go to dialog (⌘/Ctrl K), drawn by the shell beside the bar. */
  palette: ReactNode
}

const NO_TEMPLATES: readonly { bookId: string }[] = []

/**
 * The overview's bar while `active` (the overview of project `setId` is shown); null otherwise.
 * Its keys (⌘/Ctrl O, K, Z and ⇧ Z) are taken only while it is active.
 */
export function useProjectOverviewBar({
  active,
  setId,
  set,
  overview,
  onOpen,
  onLibrary,
  onNew,
  onSettings,
}: {
  active: boolean
  setId: string | null
  set: ProjectDocument | null
  overview: ProjectOverview | null
  onOpen: (target: ProjectOpenTarget) => void
  /** File › Library: the shell's library dialog; absent: not offered. */
  onLibrary?: () => void
  onNew?: (kind: NewInProjectKind) => void
  onSettings: () => void
}): ProjectOverviewBar | null {
  const { library, files } = usePlatform()
  const editor = sharedSetEditor(library)
  const fileActions = useProjectFileActions(setId ?? '')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [saveState, setSaveState] = useState<'saving' | 'failed' | undefined>()
  const home = useSyncExternalStore(subscribeHome, homeAvailable, homeAvailable)
  // The labels of the steps Undo and Redo would take, read again after each step on any project.
  const [, setSteps] = useState(0)
  useEffect(() => editor.subscribe(() => setSteps((count) => count + 1)), [editor])
  // The project's takeoff templates for File › Set up, each named by its cost book.
  const templateBooks = set?.takeoffTemplates ?? NO_TEMPLATES
  const [bookNames, setBookNames] = useState<ReadonlyMap<string, string>>(new Map())
  const templateKey = templateBooks.map((template) => template.bookId).join(' ')
  useEffect(() => {
    if (!templateKey) return
    let current = true
    void library.listLibrary().then(
      (entries) => {
        if (!current) return
        setBookNames(
          new Map(
            entries
              .filter((entry) => entry.kind === 'cost-book')
              .map((entry) => [entry.id, entry.name]),
          ),
        )
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [library, templateKey])
  const undoLabel = setId ? editor.nextStep(setId) : null
  const redoLabel = setId ? editor.nextStep(setId, true) : null

  const undo = useCallback(
    (redo: boolean) => {
      if (!setId) return
      void editor.undo(setId, redo).then((done) => {
        if (!done.ok) toast.error(done.reason)
      })
    },
    [editor, setId],
  )
  const rename = useCallback(
    (name: string): string | null => {
      if (!setId) return 'No project open.'
      setSaveState('saving')
      void editor
        .edit(setId, 'Rename project', (current) => renameSet(current, name))
        .then(
          (done) => {
            setSaveState(done.ok ? undefined : 'failed')
            if (!done.ok) toast.error(done.reason)
          },
          () => {
            setSaveState('failed')
            toast.error('The project could not be saved.')
          },
        )
      return null
    },
    [editor, setId],
  )
  const closeProject = useCallback(() => {
    if (!setId) return
    setCurrentSet(null)
    markProjectLeft(setId)
    clearProjectDesignSessions({ members: set?.members, tabs: projectTabs(setId) })
    goHome()
  }, [setId, set])
  const addFiles = useCallback(
    () =>
      void files.pickFiles('', true).then(
        (picked) => picked.length && fileActions.drop(picked),
        () => toast.error('The files could not be read.'),
      ),
    [files, fileActions],
  )

  const actions = useMemo((): OverviewCommand[] => {
    const list: OverviewCommand[] = []
    if (onLibrary)
      list.push({
        id: 'overview.library',
        menu: 'File',
        label: 'Library',
        shortcut: '⌘/Ctrl O',
        run: onLibrary,
      })
    if (onNew)
      NEW_KINDS.forEach(({ kind, label }, index) =>
        list.push({
          id: `overview.new.${kind}`,
          menu: 'File',
          label,
          separator: index === 0,
          run: () => onNew(kind),
        }),
      )
    list.push({
      id: 'overview.add-files',
      menu: 'File',
      label: 'Add files to project',
      separator: !onNew,
      run: addFiles,
    })
    // WB71: the one Set up: a book or a starter, or the template as a tile. A project of several
    // trades' templates lists one per book, and with any template Add a template (WB36) follows.
    // Auxx PDF as its own app has no Set up window.
    if (setId && !PDF_ONLY) {
      if (templateBooks.length > 1)
        templateBooks.forEach(({ bookId }) =>
          list.push({
            id: `overview.takeoff-setup.${bookId}`,
            menu: 'File',
            label: `Set up takeoff: ${bookNames.get(bookId) ?? 'Cost book'}`,
            run: () => openTakeoffTemplateTile(setId, bookId),
          }),
        )
      else
        list.push({
          id: 'overview.takeoff-setup',
          menu: 'File',
          label: 'Set up takeoff…',
          run: () => requestTakeoffSetUp({ projectId: setId }),
        })
      if (templateBooks.length)
        list.push({
          id: 'overview.takeoff-add-template',
          menu: 'File',
          label: 'Add a template…',
          run: () => requestTakeoffSetUp({ projectId: setId, another: true }),
        })
    }
    if (home)
      list.push(
        { id: 'overview.home', menu: 'File', label: 'Home', separator: true, run: goHome },
        { id: 'overview.close', menu: 'File', label: 'Close project', run: closeProject },
      )
    list.push(
      {
        id: 'overview.undo',
        menu: 'Edit',
        label: undoLabel ? `Undo ${undoLabel}` : 'Undo',
        shortcut: '⌘/Ctrl Z',
        disabled: !undoLabel,
        run: () => undo(false),
      },
      {
        id: 'overview.redo',
        menu: 'Edit',
        label: redoLabel ? `Redo ${redoLabel}` : 'Redo',
        shortcut: '⇧⌘/Ctrl Z',
        disabled: !redoLabel,
        run: () => undo(true),
      },
      {
        id: 'overview.settings',
        menu: 'Edit',
        label: 'Project settings…',
        separator: true,
        run: onSettings,
      },
    )
    // Help: every app's entries without an app's own (Getting started, its tutorials and sample).
    // The router that has a home screen has the help center.
    if (home)
      list.push({
        id: OVERVIEW_HELP_IDS.helpCenter,
        menu: 'Help',
        label: HELP_CENTER_LABEL,
        icon: SHARED_COMMAND_ICONS.helpCenter,
        run: () => openHelpCenter('start'),
      })
    list.push({
      id: OVERVIEW_HELP_IDS.shortcuts,
      menu: 'Help',
      label: HELP_SHORTCUTS_LABEL,
      run: () => void openKeyboardSettings(),
    })
    list.push({
      id: OVERVIEW_HELP_IDS.performance,
      menu: 'Help',
      label: HELP_PERFORMANCE_LABEL,
      icon: SHARED_COMMAND_ICONS.performance,
      run: () => requestPerformance(),
    })
    if (home && !PDF_ONLY)
      list.push({
        id: OVERVIEW_HELP_IDS.setUp,
        menu: 'Help',
        label: HELP_SET_UP_LABEL,
        run: () => requestFirstRun(),
      })
    list.push({
      id: OVERVIEW_HELP_IDS.about,
      menu: 'Help',
      label: HELP_ABOUT_LABEL,
      run: () => requestAbout(),
    })
    return list
  }, [
    onLibrary,
    onNew,
    addFiles,
    home,
    closeProject,
    undoLabel,
    redoLabel,
    undo,
    onSettings,
    setId,
    templateBooks,
    bookNames,
  ])

  // ⌘/Ctrl O (Library), K (Go to), Z and ⇧ Z (Undo, Redo) while the overview is shown. O and K are
  // always taken, so the browser's own file picker or address search never opens over it.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const dialog = !!ownerDocument(event).querySelector('[role="dialog"], [role="alertdialog"]')
      if (key === 'o' && !event.shiftKey) {
        event.preventDefault()
        if (!dialog) onLibrary?.()
      } else if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      } else if (key === 'z' && !dialog && !inTextField(event.target)) {
        event.preventDefault()
        undo(event.shiftKey)
      }
    }
    return listenAppWindows('window', 'keydown', onKey)
  }, [active, onLibrary, undo])
  useEffect(() => {
    if (!active) setPaletteOpen(false)
  }, [active])

  if (!active || !setId || !set) return null
  const documents: ProjectRow[] = overview
    ? [
        ...overview.drawings.flatMap((group) => group.rows),
        ...overview.models,
        ...overview.estimates,
        ...overview.boards,
      ]
    : []
  const sheets = set.sheets ?? []
  return {
    menus: {
      actions: actions as MenuCommand[],
      menus: OVERVIEW_MENUS,
      structure: overviewMenuStructure as never,
      onPaletteOpenChange: setPaletteOpen,
    },
    title: {
      name: set.name,
      id: setId,
      hasDocument: true,
      editable: true,
      onRename: rename,
      saveState,
      label: 'Project name',
      placeholder: 'Project',
      onSettings,
    },
    palette: (
      <CommandPaletteDialog<OverviewCommand>
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        palette={{
          title: 'Go to',
          description: 'Open a document or sheet of the project, or run a command.',
          render: ({ invoke, closeThen }) => (
            <Command loop>
              <CommandInput placeholder="Go to a document, sheet or command…" aria-label="Go to" />
              <CommandList>
                <CommandEmpty>Nothing found</CommandEmpty>
                {documents.length > 0 && (
                  <CommandGroup heading="Documents">
                    {documents.map((row) => (
                      <CommandItem
                        key={row.id}
                        value={`document ${row.id} ${row.name}`}
                        onSelect={() =>
                          closeThen(() => onOpen({ kind: row.kind, id: row.id, setId }))
                        }
                      >
                        <span className="min-w-0 flex-1 truncate">{row.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {KIND_LABELS[row.kind]}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {sheets.length > 0 && (
                  <CommandGroup heading="Sheets">
                    {sheets.map((sheet) => (
                      <CommandItem
                        key={sheet.id}
                        value={`sheet ${sheet.id} ${sheet.number} ${sheet.title ?? ''}`}
                        onSelect={() =>
                          closeThen(() =>
                            openProjectSheets({ projectId: setId, sheetId: sheet.id }),
                          )
                        }
                      >
                        <span className="w-20 shrink-0 truncate font-medium">{sheet.number}</span>
                        <span className="min-w-0 flex-1 truncate">{sheet.title}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                <CommandGroup heading="Commands">
                  {actions.map((action) => (
                    <CommandItem
                      key={action.id}
                      value={`command ${action.menu} ${action.label}`}
                      disabled={action.disabled}
                      onSelect={() => invoke(action)}
                    >
                      <span className="min-w-0 flex-1 truncate">{action.label}</span>
                      {action.shortcut && <CommandShortcut>{action.shortcut}</CommandShortcut>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          ),
        }}
      />
    ),
  }
}
