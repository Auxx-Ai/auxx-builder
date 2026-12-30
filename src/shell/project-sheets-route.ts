/**
 * Opening a project's sheets (`PS-7` wiring): the contract between the Sheets grid (the project
 * rail's Drawings) and the PDF app's project tab, the continuous scroll of the project's sheets.
 *
 * - **The tab.** A project's sheets are one tab of the PDF app whose document id is
 *   `projectSheetsDocumentId(projectId)` (`sheets.<projectId>`): its address is the project's PDF
 *   route of that id (`/project/<pid>/pdf/sheets.<pid>`), so the project's open tabs in the address
 *   bring it back on reload like any member PDF. No library entry has that id. Further tabs of the
 *   same project are `sheets.<projectId>~<key>` (`newProjectSheetsTabId`); `projectOfSheetsTab`
 *   reads the project of any of them, `isFirstSheetsTab` tells the first.
 * - **What it shows.** The filter (discipline, issue, revision, drawings or specs) and the sheet to
 *   scroll to travel beside the navigation (`takeProjectSheetsRequest`, as `document-handoff.ts`
 *   hands files over), to the tab the request names, else the project's last active Sheets tab
 *   (`registerProjectSheetsLastActive`, STB5), else its first open one; a request with `newTab`
 *   asks the app for a new Sheets tab first (`takeNewProjectSheetsTabs`); the last filter of each Sheets tab is kept for this browser tab (session
 *   storage, by tab id), so a reload keeps it; the first tab reads the per-project key earlier
 *   versions wrote once.
 * - **Who navigates.** The router registers the navigation (`registerProjectSheetsNavigator`);
 *   `openProjectSheets` is a no-op answering false where nothing registered it (the embed).
 *
 * No React, no router and nothing of `src/pdf` here (`shell-only-shared`).
 */
import { projectRouteOf } from './project-routes'

/** A register sheet's kind: a drawing sheet, or a spec section (`ProjectSheet.kind: 'spec'`). */
export type ProjectSheetsKind = 'drawing' | 'spec'

/**
 * Which sheets the scroll shows (fields combine with "and"; absent matches every sheet), the same
 * fields as the project store's `ProjectScrollFilter`.
 */
export interface ProjectSheetsFilter {
  /** `SetDiscipline` values (`architectural`, `structural`, …). */
  disciplines?: readonly string[]
  /** Sheets whose current revision came with one of these issues (`ProjectIssue.id`). */
  issueIds?: readonly string[]
  /**
   * The set as issued: each sheet at its revision in force at this issue (`ProjectIssue.id`),
   * read-only; kept per tab with the rest of the filter.
   */
  asOfIssueId?: string
  /** Sheets whose current revision is named one of these ("3", "B"). */
  revisions?: readonly string[]
  /** Drawings, spec sections, or both (absent). */
  kinds?: readonly ProjectSheetsKind[]
  /**
   * Only these register sheets (`ProjectSheet.id`), in the scroll's order (a search, the revised
   * sheets, sheets with no discipline: whatever the grid narrowed to). Absent: no such limit.
   */
  sheetIds?: readonly string[]
  /** `register` (default): the register's order; `discipline`: by discipline, then the register's. */
  order?: 'register' | 'discipline'
}

/** What to open: a project's sheets, filtered, scrolled to one sheet. */
export interface ProjectSheetsTarget {
  projectId: string
  /** Absent: the project's last filter in this browser tab (none at first: every sheet). */
  filter?: ProjectSheetsFilter
  /** The register sheet to scroll to (`ProjectSheet.id`). */
  sheetId?: string
  /**
   * The revision of `sheetId` to show (`ProjectSheetRevision.pageId`, an earlier revision's card);
   * absent: its current revision. An earlier revision is shown where the scroll holds it (an
   * earlier page version with markups); otherwise the sheet's current revision is (until `PS-9`).
   */
  revisionPageId?: string
  /**
   * Where on the sheet's page to show (SG6: a level jump, `goto_view`, a match line or a link to
   * another sheet keeps its framing): a view's region fitted to the pane, else a centre at a zoom;
   * page mm. Absent: the page as the scroll shows it.
   */
  frame?: ProjectSheetsFrame
  /**
   * The Sheets tab to show it in (`projectSheetsTabId`); absent: the project's last active Sheets
   * tab, else the first one open.
   */
  tabId?: string
  /**
   * Shown in a new Sheets tab (STB4): `tab` beside the active tab, `tile` in a new tile; a copy of
   * the active tab when that is one of the project's Sheets tabs (STB3), else every sheet (or
   * `filter`).
   */
  newTab?: 'tab' | 'tile'
  /**
   * Once the tab is open, Check revision links… on its Levels tab, on this newer issue (null: the
   * latest): asked from outside the PDF app.
   */
  revisionLinks?: { issueId: string | null }
}

/** A place on a sheet's page (`ProjectSheetsTarget.frame`), page mm. */
export interface ProjectSheetsFrame {
  region?: { minX: number; minY: number; maxX: number; maxY: number }
  view?: { centerMm: { x: number; y: number }; zoom: number } | null
}

// ── The tab's id ─────────────────────────────────────────────────────────────────────────────────

/** The prefix of a project-sheets tab's document id. */
export const PROJECT_SHEETS_TAB_PREFIX = 'sheets.'

/** What parts a further Sheets tab's key from the project id (project ids never hold it). */
const SHEETS_TAB_KEY_MARK = '~'

/** The PDF app's document id of project `projectId`'s first sheets tab. */
export const projectSheetsDocumentId = (projectId: string): string =>
  `${PROJECT_SHEETS_TAB_PREFIX}${projectId}`

/**
 * The document id of a Sheets tab of project `projectId`: `key` absent the first tab's
 * (`sheets.<projectId>`), else a further tab's (`sheets.<projectId>~<key>`).
 */
export const projectSheetsTabId = (projectId: string, key?: string): string =>
  key
    ? `${projectSheetsDocumentId(projectId)}${SHEETS_TAB_KEY_MARK}${key}`
    : projectSheetsDocumentId(projectId)

/** A fresh id for a further Sheets tab of project `projectId` (a short random key). */
export function newProjectSheetsTabId(projectId: string): string {
  const key =
    globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 10) ??
    Math.random().toString(36).slice(2, 12)
  return projectSheetsTabId(projectId, key)
}

/**
 * The project whose sheets tab `documentId` is (any of its tabs: the `~<key>` part is cut off), or
 * null for any other document.
 */
export function projectOfSheetsTab(documentId: string | null | undefined): string | null {
  if (!documentId?.startsWith(PROJECT_SHEETS_TAB_PREFIX)) return null
  const rest = documentId.slice(PROJECT_SHEETS_TAB_PREFIX.length)
  const mark = rest.indexOf(SHEETS_TAB_KEY_MARK)
  const projectId = mark < 0 ? rest : rest.slice(0, mark)
  return projectId || null
}

/** Whether `documentId` is a project's first Sheets tab (`sheets.<projectId>`, no `~<key>`). */
export const isFirstSheetsTab = (documentId: string | null | undefined): boolean => {
  const projectId = projectOfSheetsTab(documentId)
  return !!projectId && documentId === projectSheetsDocumentId(projectId)
}

/**
 * The name a project's Sheets tab shows ("Fig St · Sheets"): the project's own, as renaming the tab
 * renames the project; "Sheets" while the name is not known.
 */
export const projectSheetsTabName = (projectName: string | null | undefined): string =>
  projectName?.trim() ? `${projectName.trim()} · Sheets` : 'Sheets'

/**
 * The address of project `projectId`'s Sheets tab `tabId` (with the project's open tabs); `tabId`
 * absent: its first tab.
 */
export const projectSheetsRouteOf = (projectId: string, tabId?: string): string =>
  projectRouteOf(
    'pdf',
    tabId && projectOfSheetsTab(tabId) === projectId ? tabId : projectSheetsDocumentId(projectId),
    projectId,
  )

// ── The request beside the navigation ────────────────────────────────────────────────────────────

/**
 * The requests waiting for their tab: one naming a tab under its tab id, the newest naming none
 * under its project's id (tab ids are `sheets.…`, so the two never meet).
 */
const requests = new Map<string, ProjectSheetsTarget>()
const listeners = new Set<() => void>()
const FILTER_KEY = 'auxx-project-sheets-filter'
/** The kept filters in memory too (no session storage: tests, a locked-down browser). */
const keptFilters = new Map<string, string>()

/**
 * The request for Sheets tab `tabId` of project `projectId`, once: the one naming that tab, else
 * the project's request naming none (the caller asks with the tab such a request goes to: the
 * project's last active Sheets tab, else its first open one, STB5); null when there is none.
 */
export function takeProjectSheetsRequest(
  projectId: string,
  tabId: string,
): ProjectSheetsTarget | null {
  for (const key of [tabId, projectId]) {
    const request = requests.get(key)
    if (!request) continue
    requests.delete(key)
    return request
  }
  return null
}

/**
 * Every request a tab of `openIds` (the document ids open in tabs) takes now, with its tab, once
 * (`takeProjectSheetsRequest`): a request naming an open tab goes to it; one naming none to the
 * project's `lastActive` Sheets tab when it is open, else to its first open one. A request whose
 * tab is not open yet waits for it.
 */
export function takeOpenProjectSheetsRequests(
  openIds: readonly string[],
  lastActive: (projectId: string) => string | null,
): { tabId: string; request: ProjectSheetsTarget }[] {
  const taken: { tabId: string; request: ProjectSheetsTarget }[] = []
  const projects = new Map<string, string[]>()
  for (const id of openIds) {
    const projectId = projectOfSheetsTab(id)
    if (projectId) projects.set(projectId, [...(projects.get(projectId) ?? []), id])
  }
  for (const [projectId, tabIds] of projects) {
    const last = lastActive(projectId)
    const routed = last && tabIds.includes(last) ? last : tabIds[0]
    for (const tabId of tabIds) {
      const named = requests.get(tabId)
      if (named) {
        requests.delete(tabId)
        taken.push({ tabId, request: named })
      }
    }
    const request = takeProjectSheetsRequest(projectId, routed)
    if (request) taken.push({ tabId: routed, request })
  }
  return taken
}

/**
 * The new Sheets tabs requests ask for (`ProjectSheetsTarget.newTab`) that the app has not opened
 * yet, once each: the app opens each (forked from its active tab when that is the project's,
 * STB3), and its request is taken when the tab is open.
 */
export function takeNewProjectSheetsTabs(): {
  tabId: string
  projectId: string
  newTab: 'tab' | 'tile'
}[] {
  const asked: { tabId: string; projectId: string; newTab: 'tab' | 'tile' }[] = []
  for (const [key, request] of requests) {
    if (!request.newTab || !request.tabId) continue
    asked.push({ tabId: request.tabId, projectId: request.projectId, newTab: request.newTab })
    const { newTab: _opened, ...rest } = request
    requests.set(key, rest)
  }
  return asked
}

/** Calls `listener` when a request is made (a tab already shown scrolls to it); the unsubscribe. */
export function onProjectSheetsRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * A value kept per Sheets tab in session storage under `prefix:<tabId>` (and in memory): the first
 * tab of a project reads the per-project key earlier versions wrote (`prefix:<projectId>`) once,
 * moving it to its own key, so a reload after the update keeps what it showed.
 */
export function readSheetsTabValue(
  prefix: string,
  tabId: string,
  memory: Map<string, string>,
): string | null {
  try {
    const own = globalThis.sessionStorage?.getItem(`${prefix}:${tabId}`) ?? memory.get(tabId)
    if (own != null) return own
    const projectId = isFirstSheetsTab(tabId) ? projectOfSheetsTab(tabId) : null
    if (!projectId) return null
    const old =
      globalThis.sessionStorage?.getItem(`${prefix}:${projectId}`) ?? memory.get(projectId)
    if (old == null) return null
    writeSheetsTabValue(prefix, tabId, old, memory)
    memory.delete(projectId)
    globalThis.sessionStorage?.removeItem(`${prefix}:${projectId}`)
    return old
  } catch {
    return null
  }
}

/** Keeps `value` for Sheets tab `tabId` (`readSheetsTabValue`); null removes it. */
export function writeSheetsTabValue(
  prefix: string,
  tabId: string,
  value: string | null,
  memory: Map<string, string>,
): void {
  if (value === null) memory.delete(tabId)
  else memory.set(tabId, value)
  try {
    if (value === null) globalThis.sessionStorage?.removeItem(`${prefix}:${tabId}`)
    else globalThis.sessionStorage?.setItem(`${prefix}:${tabId}`, value)
  } catch {
    /* a convenience: never in the way */
  }
}

/** The last filter of Sheets tab `tabId` in this browser tab (`{}`: none). */
export function lastProjectSheetsFilter(tabId: string): ProjectSheetsFilter {
  try {
    const json = readSheetsTabValue(FILTER_KEY, tabId, keptFilters)
    const value = json ? (JSON.parse(json) as unknown) : null
    return value && typeof value === 'object' ? readFilter(value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Keeps `filter` as Sheets tab `tabId`'s last (the tab's own filter bar writes it too). */
export function keepProjectSheetsFilter(tabId: string, filter: ProjectSheetsFilter): void {
  writeSheetsTabValue(FILTER_KEY, tabId, JSON.stringify(filter), keptFilters)
}

/** Forgets Sheets tab `tabId`'s kept filter (a further tab closed: STB8). */
export function forgetProjectSheetsFilter(tabId: string): void {
  writeSheetsTabValue(FILTER_KEY, tabId, null, keptFilters)
}

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined

/** The well-formed fields of a kept filter (session storage outlives the code that wrote it). */
function readFilter(value: Record<string, unknown>): ProjectSheetsFilter {
  const filter: { -readonly [K in keyof ProjectSheetsFilter]: ProjectSheetsFilter[K] } = {}
  const disciplines = strings(value.disciplines)
  const issueIds = strings(value.issueIds)
  const revisions = strings(value.revisions)
  const sheetIds = strings(value.sheetIds)
  const kinds = strings(value.kinds)?.filter(
    (kind): kind is ProjectSheetsKind => kind === 'drawing' || kind === 'spec',
  )
  if (disciplines?.length) filter.disciplines = disciplines
  if (issueIds?.length) filter.issueIds = issueIds
  if (typeof value.asOfIssueId === 'string' && value.asOfIssueId)
    filter.asOfIssueId = value.asOfIssueId
  if (revisions?.length) filter.revisions = revisions
  if (sheetIds?.length) filter.sheetIds = sheetIds
  if (kinds?.length) filter.kinds = kinds
  if (value.order === 'register' || value.order === 'discipline') filter.order = value.order
  return filter
}

// ── Opening ──────────────────────────────────────────────────────────────────────────────────────

let navigator: ((href: string) => void) | null = null
let lastActiveTab: ((projectId: string) => string | null) | null = null

/** The router's navigation to an address (`href`); returns the take-back. */
export function registerProjectSheetsNavigator(navigate: (href: string) => void): () => void {
  navigator = navigate
  return () => {
    if (navigator === navigate) navigator = null
  }
}

/**
 * The PDF app's answer to "which Sheets tab of a project was active last" (STB5), so a request
 * naming no tab goes to it and the address names it; returns the take-back.
 */
export function registerProjectSheetsLastActive(
  lastActive: (projectId: string) => string | null,
): () => void {
  lastActiveTab = lastActive
  return () => {
    if (lastActiveTab === lastActive) lastActiveTab = null
  }
}

/**
 * Project `projectId`'s last active Sheets tab (STB5: requests, the address, the agent's tab),
 * else its first tab's id (no PDF app mounted, no tab open).
 */
export function lastActiveProjectSheetsTab(projectId: string): string {
  const tabId = lastActiveTab?.(projectId) ?? null
  return tabId && projectOfSheetsTab(tabId) === projectId
    ? tabId
    : projectSheetsDocumentId(projectId)
}

/** Whether project sheets can be opened here (a router registered). */
export const canOpenProjectSheets = (): boolean => !!navigator

/**
 * Opens project `target.projectId`'s sheets in the PDF app, filtered by `target.filter` (kept as
 * the tab's last) and scrolled to `target.sheetId`: in the tab it names, else the project's last
 * active Sheets tab, else its first (STB5); with `newTab` in a new Sheets tab (STB4), whose id is
 * minted here. False when project sheets cannot be opened here (`canOpenProjectSheets`).
 */
export function openProjectSheets(target: ProjectSheetsTarget): boolean {
  if (!canOpenProjectSheets() || !navigator) return false
  const { projectId } = target
  const named =
    target.tabId && projectOfSheetsTab(target.tabId) === projectId ? target.tabId : undefined
  const tabId = target.newTab
    ? (named ?? newProjectSheetsTabId(projectId))
    : (named ?? lastActiveProjectSheetsTab(projectId))
  if (target.filter) keepProjectSheetsFilter(tabId, target.filter)
  // A new tab's request names it; any other names the tab only when the caller did, so the PDF
  // app routes it to the tab active when it arrives.
  const { tabId: _asked, ...rest } = target
  const request: ProjectSheetsTarget = target.newTab || named ? { ...rest, tabId } : rest
  requests.set(request.tabId ?? projectId, request)
  for (const listener of [...listeners]) listener()
  // A new tab's address is its own: the app opens it in its tile first (the request's listener
  // runs before the navigation lands), and the route then only activates it.
  navigator(projectSheetsRouteOf(projectId, tabId))
  return true
}

/** Whether tab `id` is outside project `project`: no member, and not its own Sheets tab. */
export const tabOutsideProject = (
  id: string,
  project: { id: string; members: ReadonlySet<string> },
): boolean => !project.members.has(id) && projectOfSheetsTab(id) !== project.id
