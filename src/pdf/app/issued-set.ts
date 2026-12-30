/**
 * A Sheets tab showing the set as issued: what the banner, the tab name, the followers and the
 * agent read of a tab whose filter names `asOfIssueId`. Pure but for the follower hook.
 *
 * - **The issue shown** (`issuedSetOf`): the tab's `asOfIssueId` when the project holds that issue;
 *   an issue the project no longer holds is the current set (as `scrollPages` ignores it).
 * - **Words** (`issueShortDate`, `issuedSetBanner`, `issuedSetSuffix`): "As issued 100CD (Sep 30)",
 *   the tab name's " · 100CD" (STB6 adds the suffix only).
 * - **Back to current** (`currentSetFilter`): the tab's section filter with Show as issued off and
 *   no issue picked, so the tab shows the current set under its other filters (the header's switch
 *   turned off keeps the issue as a "came with" filter instead; the banner's words promise the
 *   current set).
 * - **Followers** (`currentSetDocument`): the Markups List, Summary and Cost follow the last active
 *   Sheets tab showing the current set; while an issued-set tab is active they keep the project's
 *   last such tab (still open), else the active one.
 */
import { useRef } from 'react'
import type { ProjectIssue } from '../../persistence/project-register'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import { type SheetsGridFilter, withIssue } from '../panel/sheets-section/model'
import { projectRegister } from '../store/project-pages'
import type { ProjectSheetTab } from './project-sheet-tab'

type TabLike = Pick<ProjectSheetTab, 'filter' | 'project'>

/** The issue tab `tab` shows the set as issued of, or null (the current set, or no Sheets tab). */
export function issuedSetOf(tab: TabLike | null | undefined): ProjectIssue | null {
  const issueId = tab?.filter().asOfIssueId
  const project = issueId ? tab?.project() : null
  return (project && projectRegister(project).issue(issueId)) || null
}

/** An issue's date as the banner shows it ("Sep 30"; the text itself when it is no ISO date). */
export function issueShortDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  if (!match) return date
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (Number.isNaN(at.getTime())) return date
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** The banner's words: "As issued 100CD (Sep 30)". */
export const issuedSetBanner = (issue: Pick<ProjectIssue, 'name' | 'date'>): string =>
  `As issued ${issue.name} (${issueShortDate(issue.date)})`

/** The tab name's suffix (IS1, STB6): " · 100CD". */
export const issuedSetSuffix = (issue: Pick<ProjectIssue, 'name'>): string => ` · ${issue.name}`

/** Back to current (IS1): `section` with Show as issued off and no issue picked (file comment). */
export function currentSetFilter(section: SheetsGridFilter): SheetsGridFilter {
  if (!section.asOfIssueId) return section
  return withIssue(section, null)
}

/**
 * The document the followers show: `activeId` unless it is a Sheets tab showing a set as issued;
 * then the last active Sheets tab of the same project showing the current set that `isOpen` still
 * answers for, else `activeId` (no such tab open: a known limit). `lastCurrent` remembers, by
 * project, the last active Sheets tab showing the current set (updated here).
 */
export function currentSetDocument(
  activeId: string | null,
  lastCurrent: Map<string, string>,
  tabOf: (documentId: string) => TabLike | null | undefined,
  isOpen: (documentId: string) => boolean,
): string | null {
  if (!activeId) return null
  const projectId = projectOfSheetsTab(activeId)
  if (!projectId) return activeId
  if (!issuedSetOf(tabOf(activeId))) {
    lastCurrent.set(projectId, activeId)
    return activeId
  }
  const kept = lastCurrent.get(projectId)
  return kept && kept !== activeId && isOpen(kept) && !issuedSetOf(tabOf(kept)) ? kept : activeId
}

/** `currentSetDocument` with its memory kept for the app's life. */
export function useCurrentSetDocument(
  activeId: string | null,
  tabOf: (documentId: string) => TabLike | null | undefined,
  isOpen: (documentId: string) => boolean,
): string | null {
  const lastCurrent = useRef<Map<string, string>>(new Map())
  return currentSetDocument(activeId, lastCurrent.current, tabOf, isOpen)
}
