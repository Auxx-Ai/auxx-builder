/**
 * Project routes: the one place that spells a document's or a project's address, and the project a
 * route shows.
 *
 * - `/project/:pid` is the project's overview (R1); `/project/:pid/{pdf,design,estimate,board}/:id`
 *   a member in its project. The plain routes (`/pdf/:id`, …) stay for documents outside a project,
 *   and redirect into the document's project when it has one (R2, the router's `beforeLoad`).
 * - **Left projects:** leaving a project (an app in the switcher) goes to the plain route and marks
 *   the project as left for this browser tab (session storage), so the redirect does not bring it
 *   straight back. Opening the
 *   project again (its overview, a tab, the switcher: any project route) clears the mark.
 *
 * - **The open tabs in the address**: a project route carries the project's open documents (the app
 *   tabs' list, `projectTabs`) in its `tabs` search parameter, so a reload, Back and Forward and a
 *   shared link bring them back. The address is the truth on a project route (the router copies it
 *   into the tab list before the route draws); the browser tab's session storage is the fallback
 *   for a project route opened without it. Every project address built here carries the list; a
 *   plain route never does.
 *
 * No React and no router here: the router builds its navigations from these paths (`href`).
 */
import {
  type ProjectDocumentRef,
  type ProjectFocus,
  projectTabs,
  withProjectTab,
} from '../ui/project-workspace'
import { decodeProjectTakeoff, PROJECT_TAKEOFF_PARAM } from '../takeoff/contract/tile'
import { type DocumentSetEntry, currentSet, projectOf } from './document-set-rule'

/** The kinds of a project's member, each the route segment of its app's document route. */
export type ProjectRouteKind = ProjectDocumentRef['kind']

/**
 * The address of document `id` of `kind`: inside project `pid` (`/project/:pid/pdf/:id`), or the
 * plain route when `pid` is null (`/pdf/:id`; the router's redirect then finds its project). A
 * project address carries the project's open tabs with this document last.
 */
export function projectRouteOf(kind: ProjectRouteKind, id: string, pid: string | null): string {
  const document = `/${kind}/${encodeURIComponent(id)}`
  if (!pid) return document
  const tabs = withProjectTab(projectTabs(pid), { kind, id })
  return `${projectPath(pid)}${document}${projectTabsQuery(tabs, pid)}`
}

/** The address of project `pid`'s overview (R1), with its open tabs. */
export function projectOverviewRouteOf(pid: string): string {
  return `${projectPath(pid)}${projectTabsQuery(projectTabs(pid), pid)}`
}

const projectPath = (pid: string) => `/project/${encodeURIComponent(pid)}`

// ── The open tabs in the address ─────────────────────────────────────────────

/** The search parameter of a project route that lists its open tabs. */
export const PROJECT_TABS_PARAM = 'tabs'

const TAB_KINDS: readonly ProjectRouteKind[] = ['pdf', 'design', 'estimate', 'board']

/**
 * The open tabs as the parameter's value: `kind.id` in order, joined by `_`
 * (`pdf.0a75d1df-…_design.43f4c10a-…`): short, readable, and made of the characters the router
 * leaves as they are in a search parameter (letters, digits, `-`, `.`, `_`). A `%` or `_` in an
 * id is escaped (`%25`, `%5F`). Empty for no tabs.
 */
export function encodeProjectTabs(tabs: readonly ProjectDocumentRef[]): string {
  return tabs
    .map((tab) => `${tab.kind}.${tab.id.replace(/%/g, '%25').replace(/_/g, '%5F')}`)
    .join('_')
}

/**
 * The tabs of a parameter's value (`encodeProjectTabs`); entries that do not read (an unknown kind,
 * no id) are left out, and a document listed twice is kept once, at its last place. Undefined when
 * the value is not a string (no parameter).
 */
export function decodeProjectTabs(value: unknown): ProjectDocumentRef[] | undefined {
  if (typeof value !== 'string') return undefined
  let tabs: readonly ProjectDocumentRef[] = []
  for (const part of value.split('_')) {
    const at = part.indexOf('.')
    if (at < 0) continue
    const kind = part.slice(0, at) as ProjectRouteKind
    let id = part.slice(at + 1)
    try {
      id = decodeURIComponent(id)
    } catch {
      continue
    }
    if (!TAB_KINDS.includes(kind) || !id) continue
    tabs = withProjectTab(tabs, { kind, id })
  }
  return [...tabs]
}

/**
 * `?tabs=…` for `tabs`, or nothing for none; with `pid`, also project `pid`'s takeoff tile
 * (`projectTakeoffParam`), so every address of the project keeps it.
 */
export function projectTabsQuery(tabs: readonly ProjectDocumentRef[], pid?: string): string {
  const takeoff = pid ? projectTakeoffParam(pid) : ''
  const parts = [
    ...(tabs.length ? [`${PROJECT_TABS_PARAM}=${encodeProjectTabs(tabs)}`] : []),
    ...(takeoff ? [`${PROJECT_TAKEOFF_PARAM}=${takeoff}`] : []),
  ]
  return parts.length ? `?${parts.join('&')}` : ''
}

// ── The takeoff tile in the address ──────────────────────────────────

const takeoffParams = new Map<string, string>()
const takeoffListeners = new Set<() => void>()

/** Project `pid`'s `takeoff` parameter ('': the tile is not open). The address is its truth. */
export const projectTakeoffParam = (pid: string): string => takeoffParams.get(pid) ?? ''

/**
 * Sets it, from the address (the router) or the tile (the PDF app, opened, closed, another tab);
 * the router writes a change into the address (`ProjectTabsInAddress`).
 */
export function setProjectTakeoffParam(pid: string, value: string | null | undefined): void {
  if (projectTakeoffParam(pid) === (value ?? '')) return
  if (value) takeoffParams.set(pid, value)
  else takeoffParams.delete(pid)
  for (const listener of [...takeoffListeners]) listener()
}

export function subscribeProjectTakeoff(listener: () => void): () => void {
  takeoffListeners.add(listener)
  return () => takeoffListeners.delete(listener)
}

/**
 * A project route's search (`validateSearch`): its `tabs` parameter, when it is a string, and the
 * takeoff tile's (`PROJECT_TAKEOFF_PARAM`), when it reads.
 */
export function projectRouteSearch(search: Record<string, unknown>): {
  tabs?: string
  takeoff?: string
} {
  const tabs = search[PROJECT_TABS_PARAM]
  const takeoff = search[PROJECT_TAKEOFF_PARAM]
  return {
    ...(typeof tabs === 'string' && { tabs }),
    ...(decodeProjectTakeoff(takeoff) && { takeoff: takeoff as string }),
  }
}

/** The id of a new PDF (`/pdf/new`) and of the Estimator's New dialog (`/estimate/new`). */
const NEW_DOCUMENT = 'new'

/**
 * What the leaf route `routeId` shows of a project, from its `pid` and `id` parameters: the
 * overview, a member with the route's project (`setId`), a document on a plain route (its project
 * looked up by the shell), or nothing of a project. `rootDesignId` is the design the design app
 * reports on `/design` (the home screen on `/` shows none).
 */
export function projectFocusOf(
  routeId: string,
  params: { id?: string; pid?: string },
  rootDesignId: string | null = null,
): ProjectFocus {
  const { id, pid } = params
  if (routeId === '/design') return rootDesignId ? { kind: 'design', id: rootDesignId } : null
  if (routeId === '/project/$pid') return pid ? { kind: 'overview', setId: pid } : null
  if (!id) return null
  const inProject = (kind: ProjectRouteKind) => (pid ? { kind, id, setId: pid } : null)
  switch (routeId) {
    case '/project/$pid/pdf/$id':
      return inProject('pdf')
    case '/project/$pid/design/$id':
      return inProject('design')
    case '/project/$pid/estimate/$id':
      return inProject('estimate')
    case '/project/$pid/board/$id':
      return inProject('board')
    case '/pdf/$id':
      return id === NEW_DOCUMENT ? null : { kind: 'pdf', id }
    case '/board/$id':
      return { kind: 'board', id }
    case '/design/$id':
      return { kind: 'design', id }
    case '/estimate/$id':
      return id === NEW_DOCUMENT ? null : { kind: 'estimate', id }
    default:
      return null
  }
}

/**
 * The project a plain route of document `documentId` redirects into (R2), among `projects` (its
 * `projectsContaining`): `projectOf` (its home, else a referencing project it was opened from or
 * that `shownId` names), unless that project was left in this tab. Null: stay on the plain route.
 */
export function redirectProjectOf(
  documentId: string,
  projects: readonly DocumentSetEntry[],
  shownId: string | null = currentSet(),
): string | null {
  const project = projectOf(documentId, projects, shownId)
  return project && !projectLeft(project.id) ? project.id : null
}

// ── Projects left in this tab ────────────────────────────────────────────────────────────────

const LEFT_KEY = 'auxx-projects-left'
type Listener = () => void
const listeners = new Set<Listener>()
let leftMemory: readonly string[] | null = null

function leftProjects(): readonly string[] {
  if (leftMemory) return leftMemory
  leftMemory = []
  try {
    const json = globalThis.sessionStorage?.getItem(LEFT_KEY)
    const value = json ? (JSON.parse(json) as unknown) : null
    if (Array.isArray(value))
      leftMemory = value.filter((id): id is string => typeof id === 'string' && !!id)
  } catch {
    /* no session storage: memory only */
  }
  return leftMemory
}

function writeLeft(next: readonly string[]): void {
  leftMemory = next
  try {
    globalThis.sessionStorage?.setItem(LEFT_KEY, JSON.stringify(next))
  } catch {
    /* a convenience: never in the way */
  }
  for (const listener of listeners) listener()
}

/** Whether project `pid` was left in this tab (an app in the switcher), so nothing brings it back. */
export function projectLeft(pid: string): boolean {
  return leftProjects().includes(pid)
}

/** Leaving a project: `pid` is not shown again in this tab until one of its routes opens it. */
export function markProjectLeft(pid: string): void {
  if (!projectLeft(pid)) writeLeft([...leftProjects(), pid])
}

/** A route of project `pid` opened it again: it is no longer left. */
export function clearProjectLeft(pid: string): void {
  if (projectLeft(pid)) writeLeft(leftProjects().filter((id) => id !== pid))
}

/** Calls `listener` when a project is left or opened again; returns the unsubscribe. */
export function subscribeProjectsLeft(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The left projects as one value that changes when they do (`useSyncExternalStore`). */
export function projectsLeftSnapshot(): readonly string[] {
  return leftProjects()
}

/** Forgets the projects left (tests). */
export function forgetProjectsLeft(): void {
  leftMemory = null
  try {
    globalThis.sessionStorage?.removeItem(LEFT_KEY)
  } catch {
    /* nothing kept */
  }
}
