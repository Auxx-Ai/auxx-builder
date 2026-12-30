/**
 * Guide lines and ruler settings on project Sheets as session aids.
 *
 * On a project's Sheets the guide lines, a page's ruler origin and its Real/Paper choice are kept in
 * memory only: per project and window (`keptSessionGuides`, a module map that a reload clears), by
 * the sheet's revision page id (the view's page id), shared by every Sheets tab and tile over the
 * project's store. The store's history holds them as `ProjectHistoryDocument.sessionGuides`, so an
 * edit is an ordinary undo step; the history's document is the only place they live while the store
 * exists, mirrored here so a store made again in the same window (a Sheets tab closed and reopened)
 * finds them.
 *
 * They are never saved, indexed, sent live, conflicted, issued, exported or read by the agent's
 * sheet reads: views get them through `withSessionGuides`, an edited view's are read back by
 * `sessionGuidesOfView`, and a page entry leaving the store for a document of its own (a page
 * document, an export) drops the ruler fields (`withoutSessionRulers`); guide lines leave with no
 * record list the sinks take (they read markups, groups and calibrations only).
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfGuideLine, PdfRulerUnits } from '../model/guide-line'

/** A page's ruler settings (absent fields: the defaults). */
export interface SessionPageRulers {
  readonly rulerOrigin?: Point2
  readonly rulerUnits?: PdfRulerUnits
}

/** A project's session guide lines and ruler settings (frozen; shared by history steps). */
export interface ProjectSessionGuides {
  /** Every guide line, on any page of the project (by revision page id). */
  readonly guideLines: readonly PdfGuideLine[]
  /** By revision page id, its ruler settings; a page with neither is absent. */
  readonly rulers: Readonly<Record<string, SessionPageRulers>>
}

/** No guide lines, no ruler settings. */
export const EMPTY_SESSION_GUIDES: ProjectSessionGuides = Object.freeze({
  guideLines: Object.freeze([]) as readonly PdfGuideLine[],
  rulers: Object.freeze({}),
})

const kept = new Map<string, ProjectSessionGuides>()

/** The session aids of project `projectId` in this window (none until an edit). */
export const keptSessionGuides = (projectId: string): ProjectSessionGuides =>
  kept.get(projectId) ?? EMPTY_SESSION_GUIDES

/** Keeps `state` for project `projectId` for the window's lifetime. */
export function keepSessionGuides(projectId: string, state: ProjectSessionGuides): void {
  if (state.guideLines.length || Object.keys(state.rulers).length) kept.set(projectId, state)
  else kept.delete(projectId)
}

/** Forgets every project's session aids (tests). */
export function forgetSessionGuides(): void {
  kept.clear()
}

/** A page entry without its ruler settings (what leaves the store for a saved or exported page). */
export function withoutSessionRulers(page: PdfPage): PdfPage {
  if (page.rulerOrigin === undefined && page.rulerUnits === undefined) return page
  const { rulerOrigin: _origin, rulerUnits: _units, ...rest } = page
  return rest
}

/**
 * `view` with the session's ruler settings on its pages and its guide lines on them. Page entries
 * are shared (cached by the register), so a page with settings is a new object; `view` is the
 * store's own new view, changed in place.
 */
export function withSessionGuides(view: PdfDocument, state: ProjectSessionGuides): PdfDocument {
  if (state === EMPTY_SESSION_GUIDES) return view
  const withRulers = (page: PdfPage): PdfPage => {
    const rulers = state.rulers[page.id]
    return rulers ? { ...page, ...rulers } : page
  }
  view.pages = view.pages.map(withRulers)
  if (view.pageVersions) view.pageVersions = view.pageVersions.map(withRulers)
  const pageIds = new Set([
    ...view.pages.map((page) => page.id),
    ...(view.pageVersions ?? []).map((page) => page.id),
  ])
  const lines = state.guideLines.filter((line) => pageIds.has(line.pageId))
  if (lines.length) view.records = { ...view.records, guideLines: [...lines] }
  return view
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The session aids after the edit of a view from `before` to `after`: the guide lines and ruler
 * settings of `before`'s pages as `after` has them; those of pages the view does not show stay.
 * `state` itself when nothing changed.
 */
export function sessionGuidesOfView(
  state: ProjectSessionGuides,
  before: PdfDocument,
  after: PdfDocument,
): ProjectSessionGuides {
  const beforePages = [...before.pages, ...(before.pageVersions ?? [])]
  const shown = new Set(beforePages.map((page) => page.id))
  const lines = [
    ...state.guideLines.filter((line) => !shown.has(line.pageId)),
    ...(after.records.guideLines ?? []).filter((line) => shown.has(line.pageId)),
  ]
  const rulers: Record<string, SessionPageRulers> = { ...state.rulers }
  for (const page of [...after.pages, ...(after.pageVersions ?? [])]) {
    if (!shown.has(page.id)) continue
    const next: { rulerOrigin?: Point2; rulerUnits?: PdfRulerUnits } = {}
    if (page.rulerOrigin) next.rulerOrigin = { x: page.rulerOrigin.x, y: page.rulerOrigin.y }
    if (page.rulerUnits) next.rulerUnits = page.rulerUnits
    if (next.rulerOrigin || next.rulerUnits) rulers[page.id] = next
    else delete rulers[page.id]
  }
  const linesSame =
    lines.length === state.guideLines.length &&
    lines.every((line, i) => line === state.guideLines[i] || same(line, state.guideLines[i]))
  const rulersSame = same(rulers, state.rulers)
  if (linesSame && rulersSame) return state
  return deepFrozen({
    guideLines: linesSame ? state.guideLines : lines.map((line) => structuredClone(line)),
    rulers: rulersSame ? state.rulers : rulers,
  })
}

/**
 * Whether two lists of pages are the same but for the session ruler settings (what a project edit
 * may change of its pages).
 */
export function samePagesButRulers(
  a: readonly PdfPage[] | undefined,
  b: readonly PdfPage[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every(
    (page, i) => page === b[i] || same(withoutSessionRulers(page), withoutSessionRulers(b[i])),
  )
}

function deepFrozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const child of Object.values(value)) deepFrozen(child)
  return value
}
