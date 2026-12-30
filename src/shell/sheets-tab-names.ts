/**
 * The names of a project's Sheets tabs: the first tab (`sheets.<projectId>`) keeps "<Project> ·
 * Sheets", which renaming it renames; every further tab (`sheets.<projectId>~<key>`) is named after
 * the sheet in view, "A-101 · Floor Plan Level 1", and follows the scroll ("<Project> · Sheets"
 * until its sheet is known). A tab showing the set as issued adds the issue's name to either:
 * "<Project> · Sheets · 100CD", "A-101 · Floor Plan Level 1 · 100CD" (the suffix only, STB6's rule
 * unchanged).
 *
 * The PDF app reports each further tab's sheet in view (`reportSheetsTabSheets`, the whole set at
 * once, from each tab's page in view and the register) and lends the project's last active Sheets
 * tab (`registerProjectSheetsLastActive` in `project-sheets-route.ts`); the shell frame, the project tab bar and the agent's opener
 * read them (`sheetsTabName`, `subscribeSheetsTabNames`, `lastActiveSheetsTab`).
 *
 * No React, no router and nothing of `src/pdf` here (`shell-only-shared`).
 */
import {
  isFirstSheetsTab,
  lastActiveProjectSheetsTab,
  projectOfSheetsTab,
  projectSheetsTabName,
} from './project-sheets-route'

/** A register sheet as a tab's name needs it (`ProjectSheet`'s number and title). */
export interface SheetsTabSheet {
  number: string
  title?: string | null
}

/** A further Sheets tab's name for `sheet` (the number alone). */
export function sheetTabName(sheet: SheetsTabSheet): string {
  const number = sheet.number.trim()
  const title = sheet.title?.trim()
  if (!number) return title ?? ''
  return title ? `${number} · ${title}` : number
}

let names: ReadonlyMap<string, string> = new Map()
/** By Sheets tab id (the first too), the issue name of the set as issued it shows (IS1). */
let issues: ReadonlyMap<string, string> = new Map()
const listeners = new Set<() => void>()

const sameMap = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
  a.size === b.size && [...a].every(([id, name]) => b.get(id) === name)

/**
 * The further Sheets tabs' sheets in view, by tab id (every tab the app shows: tabs left out lose
 * their name), and the issue of each Sheets tab showing a set as issued (`asIssued`, by tab id,
 * the first tab too). Listeners hear only a change.
 */
export function reportSheetsTabSheets(
  sheets: ReadonlyMap<string, SheetsTabSheet>,
  asIssued: ReadonlyMap<string, string> = new Map(),
): void {
  const next = new Map<string, string>()
  for (const [tabId, sheet] of sheets) {
    if (isFirstSheetsTab(tabId) || !projectOfSheetsTab(tabId)) continue
    const name = sheetTabName(sheet)
    if (name) next.set(tabId, name)
  }
  const nextIssues = new Map([...asIssued].filter(([tabId]) => !!projectOfSheetsTab(tabId)))
  if (sameMap(next, names) && sameMap(nextIssues, issues)) return
  names = next
  issues = nextIssues
  for (const listener of [...listeners]) listener()
}

/** The suffix a Sheets tab's name takes for the set as issued it shows (" · 100CD"), else "". */
export const sheetsTabIssueSuffix = (tabId: string): string => {
  const issue = issues.get(tabId)
  return issue ? ` · ${issue}` : ''
}

/** Calls `listener` when a tab's name changes; the unsubscribe. */
export function subscribeSheetsTabNames(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The names now (a new object at each change, for `useSyncExternalStore`): an issue suffix
 * changing alone makes a new `names` too (`reportSheetsTabSheets` replaces both).
 */
export const sheetsTabNamesSnapshot = (): ReadonlyMap<string, string> => names

/** The sheet name further Sheets tab `tabId` reports, or null (the first tab, not known yet). */
export const sheetsTabSheetName = (tabId: string): string | null => names.get(tabId) ?? null

/**
 * The name Sheets tab `tabId` shows (STB6): the first tab's "<Project> · Sheets"; a further tab's
 * sheet in view, else "<Project> · Sheets" until it is known.
 */
export function sheetsTabName(tabId: string, projectName: string | null | undefined): string {
  const suffix = sheetsTabIssueSuffix(tabId)
  if (isFirstSheetsTab(tabId)) return projectSheetsTabName(projectName) + suffix
  return (sheetsTabSheetName(tabId) ?? projectSheetsTabName(projectName)) + suffix
}

/**
 * Project `projectId`'s last active Sheets tab (the agent's tab, STB5), else its first tab's id
 * (no PDF app mounted, no tab open): the one the PDF app registers for requests
 * (`registerProjectSheetsLastActive`).
 */
export const lastActiveSheetsTab = (projectId: string): string =>
  lastActiveProjectSheetsTab(projectId)

/** For tests: forgets what was reported. */
export function resetSheetsTabNames(): void {
  names = new Map()
  issues = new Map()
  listeners.clear()
}
