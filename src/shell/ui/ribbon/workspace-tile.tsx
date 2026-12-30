/**
 * The workspace tile at the ribbon's left end (the plan of record, which reverses M2, M3 and R17's
 * separate File button): the open app's mark large, its name and a blue File pill (WTF1), a rounded
 * block of its own beside the ribbon's panel with the app's ramp along its top edge. It is the one
 * target in the corner: its menu (`TileMenuBody`, tile-menu.tsx) holds the apps, the app's File
 * entries, the Library, the projects, the recent documents and the places. It carries
 * `data-file-menu` and `data-ribbon-home="file"`, so Search's reveal of a File entry points at it.
 *
 * Choosing an app inside a project shows that app in the project (reversing `PRM-2`'s leave);
 * outside one it switches to the app (the app saving first, P1-j). While a project is shown its
 * name sits on the tile over the pill, and the menu's first row is the project (WTF5: the overview,
 * its settings and Close project, which leaves the project for the regular apps). The home screen's
 * tile reads the workspace (no File). In the embed (M13) the tile opens File alone: the embed has
 * no library, projects, places or other apps.
 *
 * The hub's content is a pure model (`workspaceHub`), as is the sorting of File's entries
 * (`tileFileSections`, tile-menu-model.ts), both tested without React.
 *
 * The switcher: with a team workspace besides Personal, the menu has the active workspace's name as
 * a row whose pane lists every workspace (Personal first, then the team workspaces by name, the
 * active one checked), New workspace… and Workspace settings…. Choosing one switches the window
 * (`chooseWorkspace`: Home of the new workspace, WS4). `WS` and its command-line row open the menu
 * on that pane (`openWorkspaceSwitcher`). Without a switcher (no cloud, signed out, Personal only:
 * WS7, WS8) the row is left out.
 */
import { ChevronDown, FolderKanban } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { usePhone } from '../../../ui/lib/device-layout'
import { cn } from '../../../ui/lib/utils'
import { type WorkspaceId, useActiveWorkspace } from '../../active-workspace'
import type { AppBarMenus } from '../../app-bar'
import type { KeptAppKind } from '../../app-visibility'
import { rampTransition } from '../../motion'
import {
  type WorkspaceChoice,
  onOpenWorkspaceSwitcher,
  useWorkspaceChoices,
  workspaceLabel,
} from '../../workspace-switcher'
import {
  ALL_APPS,
  APPS,
  type AppSwitcherCurrent,
  BrandMark,
  KEPT_APPS,
  RAMPS,
  type SwitchDocumentKind,
  useHomeAvailable,
} from '../app-switcher'
import type { CloseThen } from '../application-menu'
import {
  type ProjectChoice,
  type ProjectSwitcherValue,
  useProjectSwitcher,
} from '../project-switcher'
import { TileMenuBody } from './tile-menu'

/** Each app's line in the hub (R3): what it is for and its tabs (the plan's tables). */
export const HUB_APP_INFO: Readonly<
  Record<SwitchDocumentKind, { description: string; tabs: readonly string[] }>
> = {
  design: {
    description: 'Model buildings, place lifts, draw sheets',
    tabs: ['Build', 'Modify', 'Annotate', 'View', 'Manage'],
  },
  pdf: {
    description: 'Mark up, measure and take off drawing sets',
    tabs: ['Markup', 'Modify', 'Measure', 'Takeoff', 'Document', 'View'],
  },
  estimate: {
    description: 'Price the job from cost books and takeoff',
    tabs: ['Estimate', 'Takeoff', 'Pricing', 'Output', 'View'],
  },
}

/** The Recent documents the hub lists at most. */
export const HUB_RECENT_LIMIT = 5

/**
 * A recent document as the hub lists it: the shape of the welcome screens' rows
 * (`useRecentDocuments`'s `RecentDocument`), so the frame passes that list as it is.
 */
export interface HubRecentDocument {
  key: string
  name: string
  kind: 'design' | 'pdf' | 'estimate' | 'cost-book'
  open(): void
  /** The shown document: left out of the hub (it is open already). */
  current?: boolean
  /** Its library id, for Open in new window; absent: not offered. */
  libraryId?: string
}

/** One app row of the hub. */
export interface HubApp {
  kind: SwitchDocumentKind
  name: string
  description: string
  tabs: readonly string[]
  /** The open app (marked Current). */
  current: boolean
}

/** What the workspace tile's menu shows (`workspaceHub`). */
export interface WorkspaceHub {
  /**
   * Whether the tile opens a menu at all: with File's entries (also in the embed, M13) or anything
   * else to offer.
   */
  menu: boolean
  apps: HubApp[]
  home: boolean
  library: boolean
  /** The projects part; null without projects (no library, the embed). */
  projects: {
    current: ProjectChoice | null
    /** The current project first, then the recent ones. */
    recent: ProjectChoice[]
  } | null
  recent: HubRecentDocument[]
  /** The switcher (WS9); null without one (no cloud, signed out, Personal only: WS7, WS8). */
  workspaces: HubWorkspaces | null
}

/** The switcher's part of the hub (WS9). */
export interface HubWorkspaces {
  /** The active workspace's name: the submenu's trigger and the tile's subline. */
  name: string
  /** Personal first, then the team workspaces by name. */
  choices: readonly (WorkspaceChoice & { active: boolean })[]
  /** The organization Workspace settings… opens (the active workspace's). */
  settingsOrgId: string | null
}

/**
 * The switcher's part of the hub (WS9) from the switcher's rows and the active workspace: null
 * without rows. An active workspace the rows do not list (being lost, WS16) reads Workspace.
 */
export function hubWorkspaces(
  choices: readonly WorkspaceChoice[] | null,
  active: WorkspaceId,
): HubWorkspaces | null {
  if (!choices?.length) return null
  const current = choices.find((choice) => choice.id === active) ?? null
  return {
    name: workspaceLabel(active, choices) ?? 'Workspace',
    choices: choices.map((choice) => ({ ...choice, active: choice.id === active })),
    settingsOrgId: current?.orgId ?? null,
  }
}

export interface WorkspaceHubInput {
  current: AppSwitcherCurrent
  /** The apps offered (default every app; the open one always). */
  apps?: readonly SwitchDocumentKind[]
  /** The current app's tab labels as its ribbon shows them (default: `HUB_APP_INFO`'s). */
  tabs?: readonly string[]
  projects: ProjectSwitcherValue | null
  /** There is a home screen to go to (`useHomeAvailable`). */
  home: boolean
  library: boolean
  /** Switching apps is possible (`onSwitch`, or leaving a project). */
  switchable: boolean
  /** The app lends its menus: File's entries are in the tile's menu (WTF1). */
  file?: boolean
  recent?: readonly HubRecentDocument[]
  embed?: boolean
  /** The switcher's rows (`useWorkspaceChoices`) and the active workspace; absent: no switcher. */
  workspaces?: { choices: readonly WorkspaceChoice[] | null; active: WorkspaceId }
}

/** The hub's content (R17, M13, WTF6): pure, from what the tile is given. */
export function workspaceHub(input: WorkspaceHubInput): WorkspaceHub {
  const { current, projects } = input
  const offered = input.apps ?? ALL_APPS
  const apps = ALL_APPS.filter((kind) => kind === current || offered.includes(kind)).map(
    (kind): HubApp => ({
      kind,
      name: APPS[kind],
      description: HUB_APP_INFO[kind].description,
      tabs: kind === current && input.tabs ? input.tabs : HUB_APP_INFO[kind].tabs,
      current: kind === current,
    }),
  )
  if (input.embed)
    return {
      menu: !!input.file,
      apps,
      home: false,
      library: false,
      projects: null,
      recent: [],
      workspaces: null,
    }
  const workspaces = input.workspaces
    ? hubWorkspaces(input.workspaces.choices, input.workspaces.active)
    : null
  const project = projects?.current ?? null
  const hubProjects = projects && {
    current: project,
    recent:
      project && !projects.recent.some((entry) => entry.id === project.id)
        ? [project, ...projects.recent]
        : [...projects.recent],
  }
  const home = input.home && current !== 'home'
  const recent = (input.recent ?? []).filter((doc) => !doc.current).slice(0, HUB_RECENT_LIMIT)
  return {
    menu:
      !!input.file ||
      input.switchable ||
      home ||
      input.library ||
      !!hubProjects ||
      recent.length > 0 ||
      !!workspaces,
    apps,
    home,
    library: input.library,
    projects: hubProjects,
    recent,
    workspaces,
  }
}

/**
 * What choosing app `kind` in the hub does: inside a project, show that app in the project
 * (`inProject`, the switcher's `onSwitchApp`; the open app too, which stays); else switch to another
 * app. Returns whether it acted.
 */
export function chooseHubApp(
  kind: SwitchDocumentKind,
  current: AppSwitcherCurrent,
  inProject: ((app: KeptAppKind) => void) | undefined,
  onSwitch: ((kind: SwitchDocumentKind) => void) | undefined,
): boolean {
  if (inProject) {
    inProject(KEPT_APPS[kind])
    return true
  }
  if (kind === current || !onSwitch) return false
  onSwitch(kind)
  return true
}

export interface WorkspaceTileProps {
  /** The app showing the tile (`'home'` on the home screen: Auxx's neutral ramp, no app current). */
  current: AppSwitcherCurrent
  /** Choosing another app (the app's navigation, saving first). Absent: no app switching. */
  onSwitch?: (kind: SwitchDocumentKind) => void
  /** The apps offered (default every app). */
  apps?: readonly SwitchDocumentKind[]
  /** Library…: the app's library dialog (File › Library); absent: the row is hidden. */
  onLibrary?: () => void
  /** Recent documents, newest first (`useRecentDocuments`'s rows); absent: none listed. */
  recent?: readonly HubRecentDocument[]
  /** The current app's tab labels (from its lent ribbon); absent: the plan's. */
  tabs?: readonly string[]
  /**
   * The shown app's menus as lent (`AppBarMenus`; the project overview's own): File's entries in
   * the tile's menu (WTF1). Absent (the app's chunk loading, the home screen): none.
   */
  menus?: AppBarMenus | undefined
  /** The ribbon is collapsed to its tab row (R9): the tile is one row, mark beside the name. */
  collapsed?: boolean
  /** The Shopify embed (M13): File alone, no apps, library, projects or places. */
  embed?: boolean
  className?: string
}

/** The app's ramp along the tile's top edge; its bands tween to a new app's. */
export function TileRamp({ kind }: { kind: AppSwitcherCurrent }) {
  return (
    <span className="pointer-events-none absolute inset-x-0 top-0 flex h-[3px]" aria-hidden>
      {RAMPS[kind].map((color, band) => (
        <motion.span
          key={band}
          className="flex-1"
          initial={false}
          animate={{ backgroundColor: color }}
          transition={rampTransition}
        />
      ))}
    </span>
  )
}

/** The look of both tiles (R17): a rounded block beside the ribbon's panel, as tall as it. */
export const tileClassName =
  'group relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border bg-background text-foreground shadow-xs outline-none focus-visible:border-ring'

/** The File pill on the tile's face (WTF1, mockup 2.1): the old File button's blue, in the tile. */
function FilePill() {
  return (
    <span
      data-tile-file-pill=""
      className="flex h-[18px] shrink-0 items-center gap-0.5 rounded bg-info px-1.5 text-[11px] font-medium text-white group-data-[state=open]:bg-info/80"
    >
      File
      <ChevronDown className="size-2.5" />
    </span>
  )
}

/**
 * The workspace tile (R3, R17, WTF1). See the file comment; the frame mounts it at the ribbon row's
 * left, outside the ribbon's panel.
 */
export function WorkspaceTile({
  current,
  onSwitch,
  apps,
  onLibrary,
  recent,
  tabs,
  menus,
  collapsed = false,
  embed = false,
  className,
}: WorkspaceTileProps) {
  const phone = usePhone()
  const projects = useProjectSwitcher()
  const homeAvailable = useHomeAvailable()
  const choices = useWorkspaceChoices()
  const activeWorkspace = useActiveWorkspace()
  const inProject = projects?.current ? projects.onSwitchApp : undefined
  // Controlled, so `WS` (`openWorkspaceSwitcher`) opens the menu on the workspace pane.
  const [open, setOpen] = useState(false)
  const [paneRequest, setPaneRequest] = useState<{ key: string; serial: number } | null>(null)
  const offersSwitcher = !embed && !!choices
  useEffect(() => {
    if (!offersSwitcher) return
    return onOpenWorkspaceSwitcher(() => {
      setOpen(true)
      setPaneRequest((last) => ({ key: 'workspace', serial: (last?.serial ?? 0) + 1 }))
    })
  }, [offersSwitcher])
  const hub = workspaceHub({
    current,
    ...(apps ? { apps } : {}),
    ...(tabs ? { tabs } : {}),
    projects: embed ? null : projects,
    home: homeAvailable,
    library: !!onLibrary,
    switchable: !!onSwitch || !!inProject,
    file: !!menus,
    ...(recent ? { recent } : {}),
    embed,
    ...(embed ? {} : { workspaces: { choices, active: activeWorkspace } }),
  })
  const project = !embed ? (projects?.current ?? null) : null
  // The home screen has no File: its tile reads the workspace (mockup 4.3); elsewhere the pill.
  const file = hub.menu && current !== 'home'
  const face = (
    <>
      <TileRamp kind={current} />
      {/*
       * Compact, the mark is the button's left end: full height, flush to its edge, square
       *           (the tile's rounded corners clip it), over the ramp. `!` beats `.brand-mark`'s 25 px.
       */}
      <span
        className={cn(
          phone
            ? '[&_.brand-mark]:size-[30px] [&_.brand-mark]:rounded-lg'
            : collapsed
              ? 'ribbon-tile-mark relative z-10 aspect-square self-stretch [&_.brand-mark]:absolute [&_.brand-mark]:inset-0 [&_.brand-mark]:size-full! [&_.brand-mark]:rounded-none!'
              : '[&_.brand-mark]:size-8',
        )}
      >
        <BrandMark kind={current} />
      </span>
      <span
        className={cn(
          'flex items-center leading-tight',
          collapsed ? 'flex-row gap-2' : 'flex-col gap-0.5',
        )}
      >
        <span className="ribbon-tile-name text-xs font-semibold whitespace-nowrap">
          {APPS[current].replace('Auxx ', '')}
        </span>
        {/* The project folds into the tile (WTF5): its name over the pill. */}
        {project && !collapsed && (
          <span
            className="flex max-w-[84px] items-center gap-0.5 text-[10px] text-muted-foreground"
            title={project.name}
          >
            <FolderKanban className="size-2.5 shrink-0" />
            <span className="truncate">{project.name}</span>
          </span>
        )}
        {file ? (
          <FilePill />
        ) : (
          !collapsed &&
          hub.menu && (
            <span
              className="flex max-w-[84px] items-center gap-0.5 text-[10px] text-muted-foreground"
              data-workspace-name={hub.workspaces ? activeWorkspace : undefined}
            >
              <span className="truncate">{hub.workspaces?.name ?? 'Workspace'}</span>
              <ChevronDown className="size-2.5 shrink-0" />
            </span>
          )
        )}
      </span>
    </>
  )
  // Compact (collapsed, home): one row at least as wide as the full tile, wider for a long name.
  const shape = cn(
    tileClassName,
    collapsed ? 'w-auto min-w-[92px] flex-row justify-start gap-2 pr-2.5 pl-0' : 'w-[92px]',
    className,
  )
  if (!hub.menu)
    return (
      <div className={shape} data-workspace-tile={current} data-document-kind={current}>
        {face}
      </div>
    )
  const close = () => setOpen(false)
  const closeThen: CloseThen = (then) => {
    setOpen(false)
    window.setTimeout(then, 0)
  }
  const slot = menus?.contentMenus?.File
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setPaneRequest(null)
      }}
    >
      <DropdownMenuTrigger
        className={cn(shape, 'hover:bg-accent data-[state=open]:bg-accent')}
        aria-label={
          project
            ? `${APPS[current]}, ${project.name}: switch app or project`
            : `${APPS[current]}: ${hub.workspaces ? `${hub.workspaces.name} workspace` : 'workspace'}`
        }
        data-workspace-tile={current}
        data-document-kind={current}
        data-file-menu=""
        data-ribbon-home="file"
      >
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className={cn(
          'phone-menu',
          embed ? 'min-w-56' : current === 'home' ? 'w-[560px] p-1.5' : 'w-[600px] p-1.5',
          embed && slot?.className,
        )}
        aria-label={embed ? (slot?.['aria-label'] ?? 'File') : undefined}
      >
        <TileMenuBody
          open={open}
          hub={hub}
          current={current}
          menus={menus}
          embed={embed}
          projects={embed ? null : projects}
          onLibrary={onLibrary}
          canSwitch={!!onSwitch || !!inProject}
          onChooseApp={(kind) => chooseHubApp(kind, current, inProject, onSwitch)}
          paneRequest={paneRequest}
          close={close}
          closeThen={closeThen}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
