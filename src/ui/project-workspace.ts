/**
 * The project workspace (projects plan): what the shell shows around the apps while a project is
 * shown. Today a project is the tab's current set (`document-set-rule.ts`, `currentSet`); `PJ-2`
 * makes it the project document. Pure: no React, no router, no library code; `ui/project-shell.tsx`
 * draws it.
 *
 * - **When**: the shell shows the project while the route shows the project's overview or one of
 *   its members (`projectShown`). A document opened outside the project opens in its app as before.
 * - **Tabs**: one tab bar across apps, the overview first, then one tab per app with project
 *   documents open (`projectAppTabs`, project routes plan), naming the app and its last focused
 *   document; the apps' own tabs list the documents (the PDF app's tile tabs). The members opened
 *   while the project was shown are kept per project for the browser tab, the last focused last
 *   (`withProjectTab`, session storage). The focused tab is the route's document's app, which
 *   brings its toolbar, Inspector and status bar.
 * - **Rail and overview**: Home (the overview) and Items, the members by kind (`projectItemGroups`)
 *   or by folder; each row opens its document.
 */
import { PDF_ONLY } from '../config/app-edition'
import { checklistCounts, type ChecklistStatus } from '../guides/project-state'
import {
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../persistence/set-disciplines'
import {
  type ProjectDocument,
  type ProjectMemberKind,
  visibleMembers,
} from '../persistence/project-document'
import type { ProjectFile } from '../project-records/records'
import type { KeptAppKind } from '../shell/app-visibility'
import { projectOfSheetsTab, type ProjectSheetsFilter } from '../shell/project-sheets-route'
import { appOfDocument } from '../shell/shell-split'
import { TAKEOFF_LABEL, TAKEOFF_RAIL_SECTION } from '../takeoff/contract/tile'

/** A document of a project: its kind and library id. */
export interface ProjectDocumentRef {
  kind: ProjectMemberKind
  id: string
}

/**
 * What the route shows: the project's overview, a document, or nothing of a project. A document on
 * a project's route (`/project/:pid/pdf/:id`) carries the route's project (`setId`); on a plain
 * route the shell looks its project up.
 */
export type ProjectFocus =
  | { kind: 'overview'; setId: string }
  | (ProjectDocumentRef & { setId?: string })
  | null

/**
 * The PDF route's id when the route names no document (`/pdf/new`). Inside a project
 * (`/project/:pid/pdf/new`) it is the PDF app showing only tabs that are no document, such as the
 * takeoff workbook after its Sheets tab closed (tile close, TC2): the project stays shown, the PDF
 * app keeps its app tab, and a reload does not open the closed tab again.
 */
export const NO_PDF_DOCUMENT = 'new'

const isNoPdfTab = (tab: ProjectDocumentRef) => tab.kind === 'pdf' && tab.id === NO_PDF_DOCUMENT

/**
 * The rail's sections below the overview (P2; project Home H1, H2): Sheets (the Sheets grid),
 * Items, the project's documents and files by kind or by folder (`PRM-10`'s Files tree), Takeoff
 * (the workbook's tile tab), Estimate (the one estimate, or a panel of them), and Agent (✦, in-app
 * agent plan, IA23: the Agent panel, `src/shell/agent/`, shown while the agent is on), then the
 * app's own panel.
 */
export const PROJECT_RAIL_SECTIONS = [
  'sheets',
  TAKEOFF_RAIL_SECTION,
  'estimate',
  'items',
  'agent',
] as const
export type ProjectRailSection = (typeof PROJECT_RAIL_SECTIONS)[number]
export const PROJECT_RAIL_LABELS: Readonly<Record<ProjectRailSection, string>> = {
  sheets: 'Sheets',
  [TAKEOFF_RAIL_SECTION]: TAKEOFF_LABEL,
  estimate: 'Estimate',
  items: 'Items',
  agent: 'Agent',
}
/**
 * The sections whose panel is the rail's own (Sheets, Items); Agent's is the Agent panel, which
 * lives outside the rail (it stays open while the canvas is used, and floats).
 */
export type ProjectRailPanelSection = Exclude<ProjectRailSection, 'agent'>

/** The library entry fields the workspace reads (`LibraryEntry`). */
export interface ProjectLibraryEntry {
  id: string
  kind: string
  name: string
  trashed: boolean
  modifiedAt: string | null
  /** The estimate's header summary: its total and its outcome (`EstimateBidSummary`). */
  bid?: { total?: number; currency?: string; status?: string }
}

/** Whether the shell shows project `set` for `focus`: its overview, or one of its members. */
export function projectShown(
  set: Pick<ProjectDocument, 'documentId' | 'members'> | null,
  focus: ProjectFocus,
): boolean {
  if (!set || !focus) return false
  if (focus.kind === 'overview') return focus.setId === set.documentId
  if (isNoPdfTab(focus)) return focus.setId === set.documentId
  // The project's own sheets tab (`sheets.<pid>`) is in the project though no member.
  if (projectOfSheetsTab(focus.id) === set.documentId) return true
  return set.members.some((member) => member.documentId === focus.id)
}

const sameRef = (a: ProjectDocumentRef, b: ProjectDocumentRef) => a.id === b.id

/**
 * `tabs` with `ref` last (moved there when it is open already): the last of an app's documents is
 * the one its app tab names and opens. The same array when `ref` is last already.
 */
export function withProjectTab(
  tabs: readonly ProjectDocumentRef[],
  ref: ProjectDocumentRef,
): readonly ProjectDocumentRef[] {
  if (tabs.length && sameRef(tabs[tabs.length - 1], ref)) return tabs
  return [...tabs.filter((tab) => !sameRef(tab, ref)), { kind: ref.kind, id: ref.id }]
}

/** The apps' tabs in the project tab bar, in this order. Boards are the PDF app's. */
export const PROJECT_APP_ORDER: readonly KeptAppKind[] = ['pdf', 'design', 'estimator']

/** An app's tab in the project tab bar: the app and its last focused project document. */
export interface ProjectAppTab {
  app: KeptAppKind
  /** The app's last focused project document: the tab names and opens it. */
  document: ProjectDocumentRef
  /** How many of the project's documents the app has open in this browser tab. */
  count: number
}

/** One tab per app with project documents open in `tabs`, in `PROJECT_APP_ORDER`. */
export function projectAppTabs(tabs: readonly ProjectDocumentRef[]): ProjectAppTab[] {
  return PROJECT_APP_ORDER.flatMap((app) => {
    const own = tabs.filter((tab) => appOfDocument(tab.kind) === app)
    const document = own[own.length - 1]
    return document ? [{ app, document, count: own.length }] : []
  })
}

/**
 * `tabs` without app `app`'s documents (closing its app tab), and the document to focus when that
 * app was focused: the next app tab's, else the previous one's, else null (the overview). `app`
 * may have no tab left (its documents already dropped); its place in the order still decides.
 */
export function withoutProjectApp(
  tabs: readonly ProjectDocumentRef[],
  app: KeptAppKind,
): { tabs: readonly ProjectDocumentRef[]; next: ProjectDocumentRef | null } {
  const place = (kind: KeptAppKind) => PROJECT_APP_ORDER.indexOf(kind)
  const others = projectAppTabs(tabs).filter((tab) => tab.app !== app)
  const after = others.find((tab) => place(tab.app) > place(app))
  const next = (after ?? others[others.length - 1])?.document ?? null
  const rest = tabs.filter((tab) => appOfDocument(tab.kind) !== app)
  return { tabs: rest.length === tabs.length ? tabs : rest, next }
}

/**
 * Closing app `app` in a shown project (tile close): the tabs left, whether a split with the app
 * ends, and where to go: the split's other side, else the next app tab, else the previous, else the
 * overview; null (stay) when the app was not the focused one.
 */
export function closingProjectApp(
  tabs: readonly ProjectDocumentRef[],
  app: KeptAppKind,
  focusedApp: KeptAppKind | null,
  split: { left: ProjectDocumentRef; right: ProjectDocumentRef; other: ProjectDocumentRef } | null,
): {
  tabs: readonly ProjectDocumentRef[]
  endSplit: boolean
  open: ProjectDocumentRef | 'overview' | null
} {
  const { tabs: rest, next } = withoutProjectApp(tabs, app)
  const endSplit =
    !!split && (appOfDocument(split.left.kind) === app || appOfDocument(split.right.kind) === app)
  if (focusedApp !== app) return { tabs: rest, endSplit, open: null }
  return { tabs: rest, endSplit, open: (endSplit ? split.other : next) ?? 'overview' }
}

/**
 * Where app `app` opens inside project `set` (the workspace tile's apps in a project): its app tab's
 * document when it has one in `tabs`; else the PDF app on the project's Sheets when the project has
 * PDFs, else its first board; the builder on its first design; the Estimator on its first estimate;
 * else `new` (the app's New dialog into the project).
 */
export type ProjectAppStart =
  | { kind: 'document'; document: ProjectDocumentRef }
  | { kind: 'sheets' }
  | { kind: 'new' }

export function projectAppStart(
  set: ProjectDocument,
  tabs: readonly ProjectDocumentRef[],
  app: KeptAppKind,
): ProjectAppStart {
  const tab = projectAppTabs(tabs).find((entry) => entry.app === app)
  if (tab) return { kind: 'document', document: tab.document }
  const members = visibleMembers(set)
  const kindOf = (member: (typeof members)[number]): ProjectMemberKind => member.kind ?? 'pdf'
  if (app === 'pdf' && members.some((member) => kindOf(member) === 'pdf')) return { kind: 'sheets' }
  const wanted: ProjectMemberKind =
    app === 'design' ? 'design' : app === 'estimator' ? 'estimate' : 'board'
  const first = members.find((member) => kindOf(member) === wanted)
  return first
    ? { kind: 'document', document: { kind: wanted, id: first.documentId } }
    : { kind: 'new' }
}

/**
 * `tabs` without the documents an app closed in its own tabs (the PDF app's tile tabs), so the
 * app's tab names the app's next focused document, or goes when it has none. The same array when
 * none of them is listed.
 */
export function withoutProjectDocuments(
  tabs: readonly ProjectDocumentRef[],
  closed: readonly ProjectDocumentRef[],
): readonly ProjectDocumentRef[] {
  const kept = tabs.filter((tab) => !closed.some((ref) => sameRef(ref, tab)))
  return kept.length === tabs.length ? tabs : kept
}

/**
 * The tabs still members of `set` (a member removed leaves the bar), and the project's own sheets
 * tab (`sheets.<pid>`, no member: the bar names it Sheets).
 */
export function projectTabsIn(
  tabs: readonly ProjectDocumentRef[],
  set: Pick<ProjectDocument, 'members'> & { documentId?: string },
): readonly ProjectDocumentRef[] {
  const ids = new Set(set.members.map((member) => member.documentId))
  const kept = tabs.filter(
    (tab) =>
      ids.has(tab.id) ||
      isNoPdfTab(tab) ||
      (!!set.documentId && projectOfSheetsTab(tab.id) === set.documentId),
  )
  return kept.length === tabs.length ? tabs : kept
}

// ── Tabs per project, for the browser tab ────────────────────────────────────────────────────

const TABS_KEY = 'auxx-project-tabs'
type Listener = () => void
const listeners = new Set<Listener>()
let tabsMemory: Record<string, readonly ProjectDocumentRef[]> | null = null

const isRef = (value: unknown): value is ProjectDocumentRef => {
  const ref = value as Partial<ProjectDocumentRef> | null
  return (
    !!ref &&
    typeof ref.id === 'string' &&
    !!ref.id &&
    (ref.kind === 'pdf' || ref.kind === 'design' || ref.kind === 'estimate' || ref.kind === 'board')
  )
}

function allTabs(): Record<string, readonly ProjectDocumentRef[]> {
  if (tabsMemory) return tabsMemory
  tabsMemory = {}
  try {
    const json = globalThis.sessionStorage?.getItem(TABS_KEY)
    const value = json ? (JSON.parse(json) as unknown) : null
    if (value && typeof value === 'object' && !Array.isArray(value))
      for (const [setId, tabs] of Object.entries(value))
        if (Array.isArray(tabs)) tabsMemory[setId] = tabs.filter(isRef)
  } catch {
    /* no session storage: memory only */
  }
  return tabsMemory
}

const NO_TABS: readonly ProjectDocumentRef[] = Object.freeze([])

/** The open tabs of project `setId` in this browser tab (overview not included). */
export function projectTabs(setId: string | null): readonly ProjectDocumentRef[] {
  return (setId && allTabs()[setId]) || NO_TABS
}

/** Replaces the open tabs of project `setId`. */
export function setProjectTabs(setId: string, tabs: readonly ProjectDocumentRef[]): void {
  if (projectTabs(setId) === tabs) return
  tabsMemory = { ...allTabs(), [setId]: tabs }
  try {
    globalThis.sessionStorage?.setItem(TABS_KEY, JSON.stringify(tabsMemory))
  } catch {
    /* a convenience: never in the way */
  }
  for (const listener of listeners) listener()
}

/** Drops documents an app closed from every project's tabs in this browser tab. */
export function dropProjectTabs(closed: readonly ProjectDocumentRef[]): void {
  for (const [setId, tabs] of Object.entries(allTabs()))
    setProjectTabs(setId, withoutProjectDocuments(tabs, closed))
}

export function subscribeProjectTabs(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Forgets every project's tabs (tests). */
export function forgetProjectTabs(): void {
  tabsMemory = null
  try {
    globalThis.sessionStorage?.removeItem(TABS_KEY)
  } catch {
    /* nothing kept */
  }
}

// ── The overview and the rail ────────────────────────────────────────────────────────────────

/** A member as the rail and the overview list it. */
export interface ProjectRow extends ProjectDocumentRef {
  name: string
  modifiedAt: string | null
}

export interface ProjectDrawingGroup {
  /** The discipline; null: members with none. */
  discipline: SetDiscipline | null
  label: string
  rows: ProjectRow[]
}

/**
 * A discipline of the project's register on Home's Drawings card: its sheets' count and the Sheets
 * tab's filter that shows them.
 */
export interface ProjectSheetGroup {
  /** The discipline; null: sheets with none. */
  discipline: SetDiscipline | null
  label: string
  count: number
  filter: ProjectSheetsFilter
}

export interface ProjectEstimateRow extends ProjectRow {
  /** The bid total from the estimate's header (its last save); absent before its first save. */
  total?: number
  currency?: string
}

export interface ProjectFindingGroup {
  kind: string
  label: string
  count: number
  confirmed: number
}

/** A finding as Home's Findings card lists it. */
export interface ProjectFindingRow {
  id: string
  label: string
  text: string
  confirmed: boolean
}

export interface ProjectOverview {
  /** The member PDFs by discipline (a project without register sheets). */
  drawings: ProjectDrawingGroup[]
  /** The register's drawing sheets by discipline; empty without a register. */
  sheets: ProjectSheetGroup[]
  models: ProjectRow[]
  estimates: ProjectEstimateRow[]
  boards: ProjectRow[]
  takeoff: {
    counts: Record<ChecklistStatus, number>
    /** Checklist items in all. */
    total: number
  }
  findings: ProjectFindingGroup[]
  /** The last findings recorded, the newest first (`PROJECT_LATEST_FINDINGS` of them). */
  latestFindings: ProjectFindingRow[]
  /** The members most recently changed, newest first. */
  activity: ProjectRow[]
  /** Members the library does not hold (gone, or in Trash). */
  missing: number
}

const FINDING_LABELS: Readonly<Record<string, string>> = {
  classification: 'Classifications',
  correction: 'Corrections',
  element: 'Elements',
  exclusion: 'Exclusions',
  note: 'Notes',
}

/** How many findings Home's Findings card lists. */
export const PROJECT_LATEST_FINDINGS = 3

const FINDING_KIND_LABELS: Readonly<Record<string, string>> = {
  classification: 'Classification',
  correction: 'Correction',
  element: 'Element',
  exclusion: 'Exclusion',
  note: 'Note',
}

/** One line of what finding `finding` says. */
function findingText(finding: NonNullable<ProjectDocument['findings']>[number]): string {
  switch (finding.kind) {
    case 'note':
      return finding.text
    case 'exclusion':
      return finding.reason
    case 'element':
      return finding.mark
    case 'classification':
    case 'correction':
      return `${finding.field}: ${finding.value ?? '—'}`
    case 'fit':
      // A view's fit to the project grid.
      return `Fit to the project grid (${finding.method})`
  }
}

/** How many members the overview's Recent activity lists. */
export const PROJECT_ACTIVITY_ROWS = 8

const byName = (a: ProjectRow, b: ProjectRow) => a.name.localeCompare(b.name)

const disciplineRank = (discipline: SetDiscipline | null) =>
  discipline === null ? Infinity : (SET_DISCIPLINES as readonly string[]).indexOf(discipline)

/**
 * The register's drawing sheets by discipline: the Sheets tab's discipline filter, or for sheets
 * with none, their ids (`ProjectSheetsFilter.sheetIds`).
 */
export function projectSheetGroups(set: Pick<ProjectDocument, 'sheets'>): ProjectSheetGroup[] {
  const byDiscipline = new Map<SetDiscipline | null, string[]>()
  for (const sheet of set.sheets ?? []) {
    if (sheet.kind === 'spec') continue
    const discipline = sheet.discipline ?? null
    byDiscipline.set(discipline, [...(byDiscipline.get(discipline) ?? []), sheet.id])
  }
  return [...byDiscipline.entries()]
    .sort(([a], [b]) => disciplineRank(a) - disciplineRank(b))
    .map(([discipline, ids]) => ({
      discipline,
      label: discipline ? SET_DISCIPLINE_LABELS[discipline] : 'No discipline',
      count: ids.length,
      filter: discipline
        ? { disciplines: [discipline], kinds: ['drawing'] }
        : { sheetIds: ids, kinds: ['drawing'] },
    }))
}

/** How many sheets project `set`'s register holds (drawings and spec sections). */
export const projectSheetCount = (set: Pick<ProjectDocument, 'sheets'>): number =>
  set.sheets?.length ?? 0

/** The overview of project `set` over the library's `entries` (read only; P2). */
export function projectOverview(
  set: Pick<ProjectDocument, 'members' | 'findings' | 'guides' | 'sheets'>,
  entries: readonly ProjectLibraryEntry[],
): ProjectOverview {
  const byId = new Map(entries.filter((entry) => !entry.trashed).map((entry) => [entry.id, entry]))
  const drawings = new Map<SetDiscipline | null, ProjectRow[]>()
  const models: ProjectRow[] = []
  const estimates: ProjectEstimateRow[] = []
  const boards: ProjectRow[] = []
  const all: ProjectRow[] = []
  let missing = 0
  // Split sources (VS6) are kept hidden: not listed, not counted missing.
  for (const member of visibleMembers(set)) {
    const entry = byId.get(member.documentId)
    if (!entry) {
      missing++
      continue
    }
    const kind = (
      ['pdf', 'design', 'estimate', 'board'].includes(entry.kind) ? entry.kind : member.kind
    ) as ProjectMemberKind | undefined
    if (!kind) continue
    const row: ProjectRow = {
      kind,
      id: entry.id,
      name: entry.name,
      modifiedAt: entry.modifiedAt,
    }
    all.push(row)
    if (kind === 'pdf') {
      const discipline = member.discipline ?? null
      drawings.set(discipline, [...(drawings.get(discipline) ?? []), row])
    } else if (kind === 'design') models.push(row)
    else if (kind === 'board') boards.push(row)
    else
      estimates.push({
        ...row,
        ...(typeof entry.bid?.total === 'number' && { total: entry.bid.total }),
        ...(entry.bid?.currency && { currency: entry.bid.currency }),
      })
  }
  const groups = [...drawings.entries()]
    .sort(([a], [b]) => disciplineRank(a) - disciplineRank(b))
    .map(([discipline, rows]) => ({
      discipline,
      label: discipline ? SET_DISCIPLINE_LABELS[discipline] : 'No discipline',
      rows: rows.sort(byName),
    }))
  const findings = new Map<string, ProjectFindingGroup>()
  for (const finding of set.findings ?? []) {
    const group = findings.get(finding.kind) ?? {
      kind: finding.kind,
      label: FINDING_LABELS[finding.kind] ?? finding.kind,
      count: 0,
      confirmed: 0,
    }
    group.count++
    if (finding.confirmed) group.confirmed++
    findings.set(finding.kind, group)
  }
  const counts = checklistCounts(set.guides?.checklist)
  const activity = all
    .filter((row) => row.modifiedAt)
    .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
    .slice(0, PROJECT_ACTIVITY_ROWS)
  return {
    drawings: groups,
    sheets: projectSheetGroups(set),
    models: models.sort(byName),
    estimates: estimates.sort(byName),
    boards: boards.sort(byName),
    takeoff: { counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) },
    findings: [...findings.values()],
    latestFindings: (set.findings ?? [])
      .slice(-PROJECT_LATEST_FINDINGS)
      .reverse()
      .map((finding) => ({
        id: finding.id,
        label: FINDING_KIND_LABELS[finding.kind] ?? finding.kind,
        text: findingText(finding),
        confirmed: !!finding.confirmed,
      })),
    activity,
    missing,
  }
}

// ── Items by kind ────────────────────────────────────────────────────────────────────────────

/** The groups of Items by kind (H13), in this order. */
const PROJECT_ITEM_GROUPS = ['drawings', 'models', 'estimates', 'boards', 'files'] as const
export type ProjectItemGroupId = (typeof PROJECT_ITEM_GROUPS)[number]
export const PROJECT_ITEM_GROUP_LABELS: Readonly<Record<ProjectItemGroupId, string>> = {
  drawings: 'Drawings',
  models: 'Models',
  estimates: 'Estimates',
  boards: 'Boards',
  files: 'Files',
}

/** A group of Items by kind: drawings by discipline (`disciplines`), the others' rows. */
export type ProjectItemGroup =
  | { id: 'drawings'; label: string; count: number; disciplines: ProjectDrawingGroup[] }
  | { id: 'models' | 'estimates' | 'boards'; label: string; count: number; rows: ProjectRow[] }
  | { id: 'files'; label: string; count: number; files: ProjectFile[] }

/**
 * Items by kind (H13): Drawings by discipline, Models, Estimates, Boards and the project's Files,
 * in that order; an empty group is kept, for its New entries.
 */
export function projectItemGroups(
  overview: Pick<ProjectOverview, 'drawings' | 'models' | 'estimates' | 'boards'>,
  files: readonly ProjectFile[] = [],
): ProjectItemGroup[] {
  const L = PROJECT_ITEM_GROUP_LABELS
  const drawings = overview.drawings.reduce((sum, group) => sum + group.rows.length, 0)
  const groups: ProjectItemGroup[] = [
    { id: 'drawings', label: L.drawings, count: drawings, disciplines: overview.drawings },
    { id: 'models', label: L.models, count: overview.models.length, rows: overview.models },
    {
      id: 'estimates',
      label: L.estimates,
      count: overview.estimates.length,
      rows: overview.estimates,
    },
    { id: 'boards', label: L.boards, count: overview.boards.length, rows: overview.boards },
    {
      id: 'files',
      label: L.files,
      count: files.length,
      files: [...files].sort((a, b) => a.name.localeCompare(b.name)),
    },
  ]
  // Auxx PDF as its own app makes no designs or estimates, so their empty groups offer nothing.
  return PDF_ONLY
    ? groups.filter(({ id, count }) => count > 0 || (id !== 'models' && id !== 'estimates'))
    : groups
}

/** Whether project file `file` is a PDF (by its name; a link's address too): Open as drawing. */
export const isPdfFile = (file: Pick<ProjectFile, 'name' | 'url'>): boolean =>
  /\.pdf$/i.test(file.name) || (!!file.url && /\.pdf(?:[?#]|$)/i.test(file.url))
