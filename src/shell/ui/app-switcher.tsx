import { BookOpen, ChevronDown, FolderKanban, Home, Settings2, Users } from 'lucide-react'
import { PDF_ONLY } from '../../config/app-edition'
import { motion } from 'motion/react'
import { useSyncExternalStore } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import type { KeptAppKind } from '../app-visibility'
import { goHome, homeAvailable, subscribeHome } from '../home'
import { rampTransition } from '../motion'
import { useProjectSwitcher } from './project-switcher'

/**
 * The apps of the app bar's switcher (the library's `DocumentKind`): the builder, the PDF app and
 * the Estimator (its estimates and cost books open in one app).
 */
export type SwitchDocumentKind = 'design' | 'pdf' | 'estimate'
/** The switcher's brand: an app, or the home screen, which is none of them. */
export type AppSwitcherCurrent = SwitchDocumentKind | 'home'

export interface AppSwitcherProps {
  /** The app showing the switcher: its brand is shown and its item checked. */
  current: SwitchDocumentKind
  /**
   * Choosing the other app: the app supplies the navigation (saving first, P1-j). Absent: the
   * brand only, no menu (the embed, which offers no PDF).
   */
  onSwitch?: (kind: SwitchDocumentKind) => void
  /** The apps offered (default: every app; the embed's builder offers none). */
  apps?: readonly SwitchDocumentKind[]
  /** Design Library…: the app's library dialog (File › Library); absent: the item is hidden. */
  onLibrary?: () => void
}

/** Each app's name (the switcher, the workspace tile's hub). */
export const APPS: Record<AppSwitcherCurrent, string> = {
  design: 'Auxx Builder',
  pdf: 'Auxx PDF',
  estimate: 'Auxx Estimator',
  home: 'Home',
}
export const ALL_APPS: readonly SwitchDocumentKind[] = PDF_ONLY
  ? ['pdf']
  : ['design', 'pdf', 'estimate']

/**
 * Each app's tape ramp (the VHS cassette marks, mockups/vhs-logos.html, concept 2): five bands,
 * the app's colour in the middle (Builder blue, PDF red, Estimator green). The app bar's stripes
 * behind the account menu use the open app's ramp too. The home screen, no app, has a neutral one.
 */
export const RAMPS: Record<AppSwitcherCurrent, readonly string[]> = {
  design: ['#f2c14e', '#2bb3a3', '#3b82f6', '#4338ca', '#2b1f6b'],
  pdf: ['#ecb942', '#ef7a2a', '#fa0f00', '#ab2459', '#6c2460'],
  estimate: ['#f2c14e', '#9cc63b', '#16a34a', '#0f766e', '#134e4a'],
  home: ['#f2c14e', '#d6d3d1', '#a8a29e', '#57534e', '#292524'],
}

/**
 * The app's mark: a white A on black, the app's ramp sweeping through the lower right corner. The
 * bands are kept by place, so switching apps tweens the ramp to the new app's colours.
 */
export function BrandMark({ kind }: { kind: AppSwitcherCurrent }) {
  return (
    <span className="brand-mark" data-document-kind={kind} aria-hidden>
      <svg viewBox="0 0 100 100">
        <rect width="100" height="100" fill="#161514" />
        <g transform="rotate(-35 50 50)">
          {RAMPS[kind].map((color, i) => (
            <motion.rect
              key={i}
              x="-40"
              y={56 + i * 10}
              width="180"
              height="10.4"
              initial={false}
              animate={{ fill: color }}
              transition={rampTransition}
            />
          ))}
        </g>
        <text x="37" y="52" textAnchor="middle" fontSize="48" fontWeight="800" fill="#fff">
          A
        </text>
      </svg>
    </span>
  )
}

/** The app's mark and name (the switcher's trigger, and the skeleton frame's app bar). */
export function AppBrand({ kind }: { kind: AppSwitcherCurrent }) {
  return (
    <>
      <BrandMark kind={kind} />
      <span className="app-name">{APPS[kind]}</span>
    </>
  )
}

/** The kept app of each switcher kind. */
export const KEPT_APPS: Record<SwitchDocumentKind, KeptAppKind> = {
  design: 'design',
  pdf: 'pdf',
  estimate: 'estimator',
}

/** Whether there is a home screen to go to (none in the embed). */
export const useHomeAvailable = (): boolean =>
  useSyncExternalStore(subscribeHome, homeAvailable, homeAvailable)

/**
 * The logo as the way home: a button before the switcher's trigger where there is a home screen,
 * inside a project too; on the home screen itself the mark alone.
 */
function HomeLink({ current }: { current: AppSwitcherCurrent }) {
  if (current === 'home')
    return (
      <span className="app-home-link">
        <BrandMark kind={current} />
      </span>
    )
  return (
    <button type="button" className="app-home-link" aria-label="Home" onClick={goHome}>
      <BrandMark kind={current} />
    </button>
  )
}

/**
 * The app bar's brand and its one switcher (PDF editor plan; projects plan). One trigger of one
 * width: inside a project the project's name, else the current app's mark and name. Its menu lists
 * the projects (`useProjectSwitcher`: recent ones, the open one checked, All projects…, Project
 * settings…, People and roles…) and Design Library… above the apps (Auxx Builder, Auxx PDF, Auxx
 * Estimator). Inside a project choosing an app shows it in the project. It takes callbacks only, so
 * the PDF chunk stays design-free. Where there is a home screen the menu starts with Home and the
 * logo is a button of its own that goes home, inside a project too (one look either way); on the
 * home screen (`current` `'home'`) the brand is Home and no app is checked.
 */
export function AppSwitcher({
  current,
  onSwitch,
  apps = ALL_APPS,
  onLibrary,
}: Omit<AppSwitcherProps, 'current'> & { current: AppSwitcherCurrent }) {
  const projects = useProjectSwitcher()
  const home = useHomeAvailable()
  const project = projects?.current ?? null
  // Inside a project an app shows in the project (reversing `PRM-2`'s leave).
  const leave = project ? (projects?.onSwitchApp ?? projects?.onLeave) : undefined
  if (!onSwitch && !leave)
    return home ? (
      <h1 className="app-identity">
        <HomeLink current={current} />
        <span className="app-name">{APPS[current]}</span>
      </h1>
    ) : (
      <h1 className="app-identity">
        <AppBrand kind={current} />
      </h1>
    )
  const recent =
    projects && project && !projects.recent.some((entry) => entry.id === project.id)
      ? [project, ...projects.recent]
      : (projects?.recent ?? [])
  const choose = (kind: SwitchDocumentKind) => {
    if (leave) leave(KEPT_APPS[kind])
    else if (kind !== current) onSwitch?.(kind)
  }
  return (
    <DropdownMenu>
      {home && <HomeLink current={current} />}
      {project ? (
        <DropdownMenuTrigger
          className="app-identity app-switcher"
          aria-label={`${project.name}, switch project or app`}
          data-project-switcher={project.id}
          data-home-link={home || undefined}
        >
          {!home && <FolderKanban className="size-4 shrink-0" />}
          <span className="app-name truncate">{project.name}</span>
          <ChevronDown size={14} className="app-switcher-chevron" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          className="app-identity app-switcher"
          aria-label={`${APPS[current]}, switch app`}
          data-home-link={home || undefined}
        >
          {home ? <span className="app-name">{APPS[current]}</span> : <AppBrand kind={current} />}
          <ChevronDown size={14} className="app-switcher-chevron" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align="start" className="min-w-56">
        {home && current !== 'home' && (
          <>
            <DropdownMenuItem onSelect={goHome} data-switch-home="">
              <Home />
              Home
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {projects && (
          <>
            {recent.length > 0 && (
              <>
                <DropdownMenuLabel>Recent projects</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={project?.id ?? ''}
                  onValueChange={(id) => id !== project?.id && projects.onOpenProject(id)}
                >
                  {recent.map((entry) => (
                    <DropdownMenuRadioItem
                      key={entry.id}
                      value={entry.id}
                      data-project-choice={entry.id}
                    >
                      <span className="truncate">{entry.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={projects.onAllProjects}>
              <FolderKanban />
              All projects…
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!projects.onSettings} onSelect={projects.onSettings}>
              <Settings2 />
              Project settings…
            </DropdownMenuItem>
            {projects.onPeople && (
              <DropdownMenuItem onSelect={projects.onPeople}>
                <Users />
                People and roles…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {onLibrary && (
          <>
            <DropdownMenuItem onSelect={onLibrary}>
              <BookOpen />
              Design Library…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {projects && <DropdownMenuLabel>Apps</DropdownMenuLabel>}
        {/* Inside a project, and on the home screen, no app is checked: any app opens. */}
        <DropdownMenuRadioGroup
          value={project || current === 'home' ? '' : current}
          onValueChange={(kind) => choose(kind as SwitchDocumentKind)}
        >
          {ALL_APPS.filter((kind) => kind === current || apps.includes(kind)).map((kind) => (
            <DropdownMenuRadioItem key={kind} value={kind} data-document-kind={kind}>
              <AppBrand kind={kind} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
