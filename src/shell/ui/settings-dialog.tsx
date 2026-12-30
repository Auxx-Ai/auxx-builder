/**
 * The one settings dialog's parts (project routes and motion; `settings-pages.ts`):
 *
 * - `SettingsDialogFrame`: the dialog in the Design library layout, as Estimate settings:
 *   `DialogSidebarPane` (resizable) with one `DialogSidebar` group per section, its heading the
 *   project's or the document's name, and the page beside it; under it the dialog's one footer:
 *   Cancel and OK. Size `3xl`.
 * - A page's drilled-in pages (the organization's Models on the AI agents page) are the shared
 *   `DialogSidebarSubpages`: the open one crossfades in and joins the pane's header as one more
 *   crumb with a back button ("Acme Builders › AI agents › Models"); the page's crumb, the back
 *   button and Escape go back.
 * - `ShellSettingsPages`: an app's document section. Inside the shell it lends the section to the
 *   shell's dialog (`settingsPages`), sends the app's settings entry there (`openPage`), and draws
 *   the shown page in the app's own tree, portalled into the dialog. Outside the shell (the Shopify
 *   embed) it draws the same dialog with its section only.
 * - `useSettingsCommit`: how a page's draft takes part in OK and Cancel. A section holds its draft
 *   above its pages (so it lasts while pages and sections change) and registers it once: `{ dirty,
 *   invalid, apply }`. OK applies every changed draft (the project's first), each one step of its
 *   own history, and closes; Cancel, Escape and × close, and the drafts go with the dialog. A new
 *   page joins its section's draft (the project's `edit`, the estimate's state); a new section
 *   registers its own.
 *
 * Design-free: the Estimator chunk uses it.
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Trash2 } from 'lucide-react'
import { createPortal } from 'react-dom'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { focusedAppWindow } from '../../app-windows/registry'
import { Button } from '../../ui/components/button'
import { PortalContainerProvider } from '../../ui/components/portal-container'
import { TooltipProvider } from '../../ui/components/tooltip'
import {
  DialogSidebar,
  type DialogSidebarAddAction,
  type DialogSidebarItem,
  DialogSidebarPane,
  DialogSidebarSearch,
  DialogSidebarSelect,
  useDialogSidebarDrill,
} from '../../ui/dialog-sidebar'
import { DocumentDialog, DocumentDialogActions } from '../../ui/document-dialog-parts'
import { useAppVisibility } from '../app-visibility'
import {
  type AppSettingsPages,
  applySettingsCommits,
  createSettingsCommits,
  type SettingsCommit,
  type SettingsCommits,
  type SettingsPageEntry,
  type SettingsSection,
  settingsInvalid,
  settingsPagesKey,
} from '../settings-pages'
import { useShellSlotsStore, useShellSlotValue } from '../shell-slots'

/** A section of the dialog's sidebar. */
export interface SettingsDialogGroup {
  id: string
  /** The heading: the project's name, or the document's with its kind ("Level 1 · PDF"). */
  heading: string
  /** At the heading's end: Preferences' cloud or laptop. */
  headingMark?: ReactNode
  pages: readonly SettingsPageEntry[]
}

/** The sidebar's value of page `page` of section `group`. */
export const settingsPageValue = (group: string, page: string) => `${group}:${page}`

/** The heading of a document's section: its name and the app's kind. */
export const documentSectionHeading = (pages: Pick<AppSettingsPages, 'title' | 'kind'>) =>
  `${pages.title || 'Untitled'} · ${pages.kind}`

/** How long a closed dialog's focus return is waited for (its exit animation). */
const FOCUS_RETURN_WAIT_MS = 1000

/**
 * Once a dialog that held the focus has gone (its exit animation done), gives the focus back to
 * `target` if it was left on the body.
 */
function returnFocusAfterClose(target: HTMLElement) {
  // In the target's own window (the dialog may have opened in a tile window, tile windows plan).
  const doc = ownerDocument(target)
  const win = ownerWindow(target)
  const started = Date.now()
  const timer = win.setInterval(() => {
    const active = doc.activeElement
    const leaving = active?.closest('[role="dialog"]')
    if (leaving && Date.now() - started < FOCUS_RETURN_WAIT_MS) return
    win.clearInterval(timer)
    if ((!active || active === doc.body) && target.isConnected) target.focus()
  }, 50)
}

/**
 * Gives the focus back to what held it when the dialog opened (the settings tile, a field) once the
 * dialog has closed and left it on the body: the dialog's own return reads the focused element
 * after its children mounted, and its scroll area can take the focus first (ribbon RB-Z). The
 * frame unmounts as it closes in most hosts, so the return also starts from the unmount.
 */
function useFocusReturn(open: boolean) {
  const returnTo = useRef<HTMLElement | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    // Read while rendering the opening, before any child can move the focus.
    if (open && typeof document !== 'undefined')
      returnTo.current = (focusedAppWindow()?.document.activeElement ?? null) as HTMLElement | null
  }
  const release = () => {
    const target = returnTo.current
    returnTo.current = null
    if (target && target !== ownerDocument(target).body) returnFocusAfterClose(target)
  }
  const releaseRef = useRef(release)
  releaseRef.current = release
  useEffect(() => {
    if (!open) releaseRef.current()
  }, [open])
  useEffect(() => () => releaseRef.current(), [])
}

export function SettingsDialogFrame({
  open,
  onOpenChange,
  groups,
  value,
  onValueChange,
  footer,
  leadingAction,
  title = 'Settings',
  description = "The project's settings and the open document's.",
  testId = 'settings-dialog',
  commits,
  sidebarAddAction,
  contentRef,
  search,
  sidebarTop,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groups: readonly SettingsDialogGroup[]
  /** The page shown (`settingsPageValue`). */
  value: string
  onValueChange: (value: string) => void
  /** Under the pane: the page's own footer; absent: Done. */
  footer?: ReactNode
  /** At the footer's far left with `commits` (the project's Delete project…). */
  leadingAction?: ReactNode
  /** The dialog's name (default "Settings"; Account settings' is its own). */
  title?: string
  description?: string
  testId?: string
  /**
   * The sections' drafts, which OK applies; absent: the page's footer, else Done (a dialog whose
   * settings apply at once, as Account settings).
   */
  commits?: SettingsCommits
  /** At the sidebar's foot, under its sections (Account settings' New organization). */
  sidebarAddAction?: DialogSidebarAddAction
  /** The dialog's body element (a drop target: the project's files); mounted a render later. */
  contentRef?: (element: HTMLDivElement | null) => void
  /** The search box at the top of the sidebar; the caller filters `groups`. */
  search?: { value: string; onChange: (value: string) => void }
  /**
   * A bar at the top of the sidebar, above its sections (Workspace settings' workspace picker),
   * drawn like the Projects dialog's Saved in filter.
   */
  sidebarTop?: ReactNode
  /** The page. */
  children: ReactNode
}) {
  const items = groups.flatMap((group) =>
    group.pages.map(
      (page): DialogSidebarItem<string> => ({
        value: settingsPageValue(group.id, page.id),
        label: page.label,
        icon: page.icon,
        secondary: page.marker,
        group: group.id,
        data: { 'data-settings-page': settingsPageValue(group.id, page.id) },
      }),
    ),
  )
  const sidebarGroups = groups.map((group) => ({
    id: group.id,
    label: group.heading,
    actions: group.headingMark,
  }))
  const shown = groups.find((group) =>
    group.pages.some((page) => settingsPageValue(group.id, page.id) === value),
  )
  const label = items.find((item) => item.value === value)?.label
  const close = () => onOpenChange(false)
  const drill = useDialogSidebarDrill()
  useFocusReturn(open)
  return (
    <DocumentDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="3xl"
      // A drilled-in page goes back first, then a search is cleared.
      onEscapeKeyDown={(event) => {
        drill.onEscapeKeyDown(event)
        if (event.defaultPrevented || !search?.value) return
        event.preventDefault()
        search.onChange('')
      }}
    >
      <TooltipProvider>
        <div ref={contentRef} className="flex min-h-0 flex-col" data-testid={testId}>
          <DialogSidebarPane
            resizeId="settings"
            className="h-[min(70vh,34rem)]"
            sidebar={
              <>
                {sidebarTop}
                {search && (
                  <DialogSidebarSearch
                    label="Search settings"
                    placeholder="Search settings…"
                    value={search.value}
                    testId="settings-search"
                    onChange={search.onChange}
                  />
                )}
                <DialogSidebar
                  aria-label="Settings"
                  items={items}
                  groups={sidebarGroups}
                  value={value}
                  onValueChange={onValueChange}
                  addAction={sidebarAddAction}
                />
              </>
            }
            narrowSidebar={
              <DialogSidebarSelect
                aria-label="Settings"
                items={items}
                groups={groups.length > 1 ? sidebarGroups : undefined}
                value={value}
                onValueChange={onValueChange}
              />
            }
            drill={drill}
            crumb={label ?? ''}
            crumbPrefix={
              shown &&
              groups.length > 1 && (
                <span className="truncate text-muted-foreground">{shown.heading} ›</span>
              )
            }
            // pr-5 clears the ScrollArea's scrollbar, drawn over the right 14px of the page;
            // flex-1 lets a page put an action at its foot (General's Delete account…).
            contentClassName="flex flex-1 flex-col gap-3 py-2 pr-5 pl-3"
          >
            {children}
          </DialogSidebarPane>
          {commits ? (
            <SettingsOkFooter commits={commits} onClose={close} leadingAction={leadingAction} />
          ) : (
            (footer ?? <DocumentDialogActions cancelLabel="Done" onCancel={close} />)
          )}
        </div>
      </TooltipProvider>
    </DocumentDialog>
  )
}

/**
 * An app's section is rendered in the app's React tree and only placed in the dialog's DOM
 * (`SettingsHost`), so its overlays (a `RecordPicker`'s list, other popovers) are not under
 * `DialogContent`, whose `onWheel` stop keeps the dialog's scroll lock (Radix `RemoveScroll` on
 * the overlay, listening on `document`) from cancelling their wheel. This is that stop for the
 * section's tree: without it a popover's list opened from a settings page does not scroll.
 */
function DialogWheelScope({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: 'contents' }} onWheel={(event) => event.stopPropagation()}>
      {children}
    </div>
  )
}

/** Holds `host` (an element an app's section portals into) here; `hidden`: out of sight. */
export function SettingsHost({ host, hidden = false }: { host: HTMLElement; hidden?: boolean }) {
  const place = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = place.current
    if (!anchor) return
    if (host.parentNode !== anchor) anchor.appendChild(host)
    return () => {
      if (host.parentNode === anchor) anchor.removeChild(host)
    }
  }, [host])
  return <div ref={place} style={{ display: hidden ? 'none' : 'contents' }} />
}

const SettingsCommitsContext = createContext<{
  commits: SettingsCommits
  section: SettingsSection
} | null>(null)

/** The drafts of section `section` register in `commits` (`useSettingsCommit`). */
export function SettingsCommitsScope({
  commits,
  section,
  children,
}: {
  commits: SettingsCommits
  section: SettingsSection
  children: ReactNode
}) {
  const value = useMemo(() => ({ commits, section }), [commits, section])
  return <SettingsCommitsContext.Provider value={value}>{children}</SettingsCommitsContext.Provider>
}

/**
 * A section's draft in the dialog's OK and Cancel, while the calling component is mounted: OK
 * applies it when it is `dirty` (and is disabled while it is `invalid`, the reason beside OK; the
 * field shows it too); Cancel drops it with the dialog. `apply` is read at OK, so it may close over
 * the latest draft.
 */
export function useSettingsCommit(commit: SettingsCommit): void {
  useSettingsCommitIn(useContext(SettingsCommitsContext), commit)
}

/** `useSettingsCommit` in `scope` (the shell's dialog registers the project's draft so). */
export function useSettingsCommitIn(
  scope: { commits: SettingsCommits; section: SettingsSection } | null,
  { dirty, invalid, apply }: SettingsCommit,
): void {
  const id = useId()
  const key = `${scope?.section ?? 'document'}:${id}`
  const latest = useRef(apply)
  latest.current = apply
  useLayoutEffect(() => {
    scope?.commits.set(key, { dirty, invalid, apply: () => latest.current() })
  }, [scope, key, dirty, invalid])
  useLayoutEffect(() => () => scope?.commits.set(key, null), [scope, key])
}

/**
 * The dialog's one footer: Cancel (Escape) and OK. OK applies the changed drafts and closes; a
 * refusal stays beside it with the dialog open.
 */
function SettingsOkFooter({
  commits,
  onClose,
  leadingAction,
}: {
  commits: SettingsCommits
  onClose: () => void
  leadingAction?: ReactNode
}) {
  const drafts = useSyncExternalStore(commits.subscribe, commits.get, commits.get)
  const invalid = settingsInvalid(drafts)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A changed draft takes the last refusal away.
  useEffect(() => setError(null), [drafts])
  const ok = async () => {
    setBusy(true)
    try {
      const refusal = await applySettingsCommits(commits.get())
      if (refusal) setError(refusal)
      else onClose()
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : String(thrown))
    } finally {
      setBusy(false)
    }
  }
  return (
    <DocumentDialogActions
      error={error ?? invalid}
      leadingAction={leadingAction}
      onCancel={onClose}
      submitLabel="OK"
      submitDisabled={!!invalid}
      busy={busy}
      onSubmit={() => void ok()}
    />
  )
}

export interface ShellSettingsPagesProps extends AppSettingsPages {
  /**
   * The page the app's entry asks for (the app bar's settings entry and ⌘, the first page; the
   * builder's units item its Units page); null: none asked. Inside the shell the ask goes to the
   * shell's dialog and `onClose` follows at once; outside it the dialog shows while it is set.
   */
  openPage: string | null
  /** The app's ask is done with (handed to the shell, or the dialog closed). */
  onClose: () => void
  /**
   * The section's content while the dialog is open: page `page`, over the section's draft
   * (`useSettingsCommit`). Mounted for as long as the dialog is open, so a draft held in it lasts
   * across its pages (and across the project's pages, where it is out of sight).
   */
  children: (page: string, close: () => void) => ReactNode
}

const NO_STORE = {
  subscribe: () => () => {},
  get: () => null,
}

/**
 * An app's document section of the one settings dialog. No pages (a board): nothing is lent, and
 * the app's entry opens the project's pages only.
 */
export function ShellSettingsPages({
  title,
  kind,
  pages,
  remove,
  openPage,
  onClose,
  children,
}: ShellSettingsPagesProps) {
  const store = useShellSlotsStore()
  const { kind: app } = useAppVisibility()
  const inShell = !!store && !!app
  const key = settingsPagesKey({ title, kind, pages, remove })
  // The footer's remove runs the latest `run`, so a new closure does not lend the value again.
  const latestRemove = useRef(remove)
  latestRemove.current = remove
  // The value is lent again only when an id, a label or the name changes.
  const lent = useMemo(
    () =>
      pages.length
        ? {
            title,
            kind,
            pages,
            ...(remove && {
              remove: { label: remove.label, run: () => latestRemove.current?.run() },
            }),
          }
        : undefined,
    [key],
  )
  useShellSlotValue('settingsPages', lent)
  const latestClose = useRef(onClose)
  latestClose.current = onClose
  // Inside the shell the app's entry opens the shell's dialog.
  useEffect(() => {
    if (!inShell || openPage === null) return
    store.settings.set({
      open: true,
      app,
      section: pages.length ? 'document' : 'project',
      documentPage: openPage,
      projectPage: 'general',
      projectId: null,
    })
    latestClose.current()
    // Only a new ask opens it.
  }, [inShell, openPage])
  const settings = store?.settings ?? NO_STORE
  const state = useSyncExternalStore(settings.subscribe, settings.get, settings.get)
  if (!inShell)
    return (
      <StandaloneSettingsPages
        title={title}
        kind={kind}
        pages={pages}
        remove={remove}
        openPage={openPage}
        onClose={onClose}
      >
        {children}
      </StandaloneSettingsPages>
    )
  if (!state?.open || state.app !== app || !pages.length) return null
  const page = pages.some((entry) => entry.id === state.documentPage)
    ? (state.documentPage as string)
    : pages[0].id
  const close = () => store.settings.set({ open: false })
  // The shell's dialog is portalled into the document's body, above the app slot: the pages'
  // own overlays (selects, menus, dialogs) go there too, not into the app slot under the dialog.
  return createPortal(
    <PortalContainerProvider value={SHELL_OVERLAYS}>
      <SettingsCommitsScope commits={store.settings.commits} section="document">
        <DialogWheelScope>
          <TooltipProvider>{children(page, close)}</TooltipProvider>
        </DialogWheelScope>
      </SettingsCommitsScope>
    </PortalContainerProvider>,
    store.settings.host('body'),
  )
}

const SHELL_OVERLAYS = { container: null, hidden: false }

/**
 * A document section's remove at the footer's far left (`AppSettingsPages.remove`, Delete
 * design…), drawn as the project's Delete project…: the dialog closes, then the app asks.
 */
export function SettingsRemoveButton({
  remove,
  onClose,
}: {
  remove: NonNullable<AppSettingsPages['remove']>
  onClose: () => void
}) {
  return (
    <Button
      variant="destructive-ghost"
      data-testid="settings-delete-document"
      onClick={() => {
        onClose()
        remove.run()
      }}
    >
      <Trash2 /> {remove.label}
    </Button>
  )
}

/** Outside the shell: the dialog with the document's section only, drawn by the app. */
function StandaloneSettingsPages({
  title,
  kind,
  pages,
  remove,
  openPage,
  onClose,
  children,
}: ShellSettingsPagesProps) {
  const [page, setPage] = useState<string | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [commits] = useState(createSettingsCommits)
  const open = openPage !== null && pages.length > 0
  // A new opening starts on the page asked for.
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setPage(openPage)
  }
  useEffect(() => {
    if (open && !host) setHost(document.createElement('div'))
  }, [open, host])
  useEffect(() => {
    // An ask with no pages (a board) has nothing to show.
    if (openPage !== null && !pages.length) onClose()
  }, [openPage, pages.length, onClose])
  if (!open || !host) return null
  const current = pages.find((entry) => entry.id === page) ?? pages[0]
  return (
    <>
      <SettingsDialogFrame
        open
        onOpenChange={(next) => !next && onClose()}
        groups={[{ id: 'document', heading: documentSectionHeading({ title, kind }), pages }]}
        value={settingsPageValue('document', current.id)}
        onValueChange={(value) => setPage(value.slice('document:'.length))}
        commits={commits}
        leadingAction={remove && <SettingsRemoveButton remove={remove} onClose={onClose} />}
      >
        <SettingsHost host={host} />
      </SettingsDialogFrame>
      {createPortal(
        <SettingsCommitsScope commits={commits} section="document">
          <DialogWheelScope>
            <TooltipProvider>{children(current.id, onClose)}</TooltipProvider>
          </DialogWheelScope>
        </SettingsCommitsScope>,
        host,
      )}
    </>
  )
}
