/**
 * The Scope of a takeoff dialog (Risks, reused by `TFI-3`): the whole of what the tab reaches by
 * default, this sheet, or sheets picked. A dialog turns a scope into page ids (`takeoffScopePages`)
 * and plans on those. See `takeoff-scope-control.tsx` for the dropdown. Pure.
 *
 * **What the top entry reaches** is the tab's own pages, since takeoff lives in one document:
 *
 * - A plain or member PDF's tab: that PDF ("This PDF"), its own undo. Other members are other
 *   documents with their own conditions, so a project's members are never reached from here.
 * - A project's Sheets tab: the sheets the tab shows, in the project's one store and one undo step.
 *   That is "This project" when the tab lists every sheet, and "This tab" when a filter of the tab
 *   leaves some out. The user's hidden sheets are out of the tab either way, as they are in the
 *   picker, and a project's older revisions are not listed.
 */

export type TakeoffScope =
  | { kind: 'all' }
  | { kind: 'current' }
  | { kind: 'picked'; pageIds: readonly string[] }

export const TAKEOFF_SCOPE_ALL: TakeoffScope = { kind: 'all' }

/** What a tab's scope can reach. */
export interface TakeoffScopeReach {
  /** "sheet" on a project's Sheets tab, "page" on a PDF. */
  noun: 'sheet' | 'page'
  /** The top entry's name. */
  allLabel: 'This project' | 'This tab' | 'This PDF'
  /** The tab's pages. */
  pageIds: readonly string[]
  /** The page in view; null: none. */
  currentPageId: string | null
}

/**
 * The reach of a tab: `listedPageIds` are the project's sheets the picker lists for it (absent: not
 * a project's Sheets tab), `pageIds` the tab's pages.
 */
export function takeoffScopeReach(input: {
  pageIds: readonly string[]
  currentPageId: string | null
  listedPageIds?: readonly string[]
}): TakeoffScopeReach {
  const { pageIds, currentPageId, listedPageIds } = input
  const inTab = new Set(pageIds)
  return {
    noun: listedPageIds ? 'sheet' : 'page',
    allLabel: !listedPageIds
      ? 'This PDF'
      : listedPageIds.every((id) => inTab.has(id))
        ? 'This project'
        : 'This tab',
    pageIds,
    currentPageId: currentPageId && inTab.has(currentPageId) ? currentPageId : null,
  }
}

/** The pages `scope` names, of those the tab holds (a picked page gone since is left out). */
export function takeoffScopePages(scope: TakeoffScope, reach: TakeoffScopeReach): string[] {
  if (scope.kind === 'all') return [...reach.pageIds]
  if (scope.kind === 'current') return reach.currentPageId ? [reach.currentPageId] : []
  const inTab = new Set(reach.pageIds)
  return scope.pageIds.filter((id) => inTab.has(id))
}

/** A scope in words, as the dropdown shows it. */
export function takeoffScopeLabel(scope: TakeoffScope, reach: TakeoffScopeReach): string {
  const noun = reach.noun
  if (scope.kind === 'all') return reach.allLabel
  if (scope.kind === 'current') return `This ${noun}`
  return `Selected ${noun}s (${takeoffScopePages(scope, reach).length})`
}

/** Whether a scope is narrower than the tab, so what lies outside it stays as it is. */
export const takeoffScopeIsPartial = (scope: TakeoffScope, reach: TakeoffScopeReach) =>
  scope.kind !== 'all' || reach.allLabel === 'This tab'

/** A key that changes when a scope names other pages (a dialog plans again). */
export const takeoffScopeKey = (scope: TakeoffScope, reach: TakeoffScopeReach) =>
  `${scope.kind}:${takeoffScopePages(scope, reach).join(',')}`
