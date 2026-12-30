/**
 * Overlay on a project tab: a view mode of the tab that draws another revision of a sheet (an
 * earlier one, or a later one than the revision shown, OV8) on the revision shown, tinted in
 * Overlay Pages' color of its second row, aligned by the register's stored alignments between them
 * (`revisionTransformBetween`; inverted for a later one), with the live overlays' look (OV4:
 * Opacity, Compare, Tint and Placement of `LiveOverlaySettings`, Under by default,
 * `PRESET_PLACEMENT.revision`). Nothing is written: the state is per app session, as the live
 * overlays' is (`./live-overlay-store.ts`), and the drawing is theirs (`LiveSheetOverlay`: the
 * revision's page tiles through the transform), fed by `./use-revision-overlay.ts`.
 *
 * Entry points: the Overlay menu's Revision ▸ (`revisionOverlayMenu`: the sheet's other revisions,
 * newest first; also in the Versions view on an earlier revision) and Overlay Pages' **Show on
 * sheet** for two revisions of one sheet (`revisionOverlayOfRows`). The scene toolbar's Rev ▾
 * before the Levels group (`revisionPicker`) no longer overlays: it opens an earlier revision in
 * the Versions view, labelled with the revision shown by its issue. Exit with None or Escape (Back
 * in the Versions view). One overlay at a time: turning it on turns the live overlay's preset off,
 * and the reverse (`exclusiveOverlays`). Pure but for the stores.
 */
import { useSyncExternalStore } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { revisionLabel } from '../../persistence/project-register'
import {
  DEFAULT_PAGE_ALIGNMENT,
  displayedCornersAlignment,
  invertSimilarity,
  type PageAsStored,
  similarityAffine,
} from '../compare/alignment'
import type { DocumentSource } from '../compare/document-source'
import type { CompareLayerOverlay } from '../compare/project-compare'
import type { PdfPage } from '../model/document'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import { projectRegister } from '../store/project-pages'
import { revisionTransformBetween } from '../store/sheet-revisions'
import {
  type LiveOverlayPlacement,
  type LiveOverlaySettings,
  type LiveOverlayView,
  PRESET_PLACEMENT,
} from './live-overlay'
import type { LiveOverlayStore } from './live-overlay-store'
import { type OverlayRow, overlayDefaultColor } from './overlay-model'

/** The overlay shown on a project tab. */
export interface RevisionOverlayState {
  /** The project tab (`projectSheetsDocumentId`). */
  documentId: string
  sheetId: string
  /** The revision shown: a page of the tab's view. */
  pageId: string
  /** The revision overlaid on it: an earlier one, or a later one (OV8). */
  overlaidPageId: string
  /** `#rrggbb`. */
  color: string
}

export const REVISION_OVERLAY = Object.freeze({
  /** Overlay Pages' color of the older row (its second). */
  color: overlayDefaultColor(1),
})

/** The revision before the one on a page (the old Rev toggle's offer). */
export interface RevisionOverlayOffer {
  sheetId: string
  pageId: string
  /** The revision before it. */
  overlaidPageId: string
  /** The revision shown, by its issue: "100CD" (`currentRevisionLabel`). */
  label: string
  /** The older revision drawn under: "Rev 1 (Bulletin 1)" (`revisionButtonLabel`, its issue). */
  older: string
}

/**
 * The offer on page `pageId` of a project tab: the sheet's revision before it, when it has one (a
 * drawing sheet's revision page, not a spec section's later page); null otherwise.
 */
export function revisionOverlayOffer(
  project: ProjectDocument | null,
  pageId: string | null,
): RevisionOverlayOffer | null {
  if (!project || !pageId) return null
  const page = projectRegister(project).page(pageId)
  if (!page || page.sectionPage || page.revisionIndex === 0) return null
  const register = projectRegister(project)
  const older = page.sheet.revisions[page.revisionIndex - 1]
  const olderIssue = register.issue(older.issueId)?.name
  const olderLabel = revisionButtonLabel(revisionLabel(page.sheet, page.revisionIndex - 1))
  return {
    sheetId: page.sheet.id,
    pageId: page.revision.pageId,
    overlaidPageId: older.pageId,
    label: currentRevisionLabel(project, pageId) ?? olderLabel,
    older: olderIssue ? `${olderLabel} (${olderIssue})` : olderLabel,
  }
}

/**
 * Rev ▾'s label on page `pageId` of a project tab (any revision of a sheet): the revision shown by its issue's name
 * ("100CD"), else its revision label ("Rev 2"); null when the page is not a project sheet's.
 */
export function currentRevisionLabel(
  project: ProjectDocument | null,
  pageId: string | null,
): string | null {
  if (!project || !pageId) return null
  const register = projectRegister(project)
  const page = register.page(pageId)
  if (!page) return null
  const issue = register.issue(page.revision.issueId)?.name.trim()
  return issue || revisionButtonLabel(revisionLabel(page.sheet, page.revisionIndex))
}

/** Rev's words for a revision label: "Rev 2", "Rev #1" for a revision without a name. */
export const revisionButtonLabel = (label: string): string =>
  label.startsWith('Rev ') ? label : `Rev ${label}`

/** The state overlaying revision `overlaidPageId` on `pageId` (the default color). */
export const revisionOverlayOf = (
  documentId: string,
  choice: Pick<RevisionOverlayState, 'sheetId' | 'pageId' | 'overlaidPageId'>,
  color: string = REVISION_OVERLAY.color,
): RevisionOverlayState => ({
  documentId,
  sheetId: choice.sheetId,
  pageId: choice.pageId,
  overlaidPageId: choice.overlaidPageId,
  color,
})

export const REVISION_OVERLAY_REFUSAL =
  'Show on sheet overlays two revisions of one sheet: pick a sheet’s revision first, then an earlier revision of it.'

/**
 * Overlay Pages' Show on sheet: its two rows (the first the newer, as the dialog's base page) as
 * the overlay of the tab, the second row's color kept; the refusal when they are not a revision
 * and an earlier one of one sheet of an open project tab.
 */
export function revisionOverlayOfRows(
  source: Pick<DocumentSource, 'revisionPair'>,
  rows: readonly OverlayRow[],
): RevisionOverlayState | string {
  if (rows.length !== 2) return REVISION_OVERLAY_REFUSAL
  const [newer, older] = rows
  const pair = source.revisionPair(older.page, newer.page)
  if (!pair) return REVISION_OVERLAY_REFUSAL
  return revisionOverlayOf(
    newer.page.documentId,
    { sheetId: pair.sheetId, pageId: newer.page.pageId, overlaidPageId: older.page.pageId },
    older.color,
  )
}

/** Where a revision draws (OV4): the Overlay menu's Placement, else under the drawing. */
export const revisionOverlayPlacement = (
  settings: Pick<LiveOverlaySettings, 'placement'>,
): LiveOverlayPlacement => settings.placement ?? PRESET_PLACEMENT.revision

/** What the overlay draws: the view on the shown page with its source, and the menu's words. */
export interface RevisionOverlayModel {
  /** By page id (the shown page only). */
  views: ReadonlyMap<string, readonly LiveOverlayView[]>
  /** "A-101 Rev 2 on Rev 3". */
  label: string
  /** The overlaid revision's label: "Rev 2", "#1". */
  revision: string
  /** The Overlay menu's button while on (OV3): "Rev 2", "Rev #1" (`revisionButtonLabel`). */
  button: string
  /** The revision shown, as the button names a revision: "Rev 3" (the legend's words, OC3). */
  shown: string
  /**
   * The overlaid revision is the newer one (OV8: an earlier revision shown with a later one on it);
   * the legend's Added and Removed follow it.
   */
  overlaidNewer: boolean
  /** The register has no alignment between them: the shown pages' lower-left corners are together. */
  unaligned: boolean
}

/**
 * The transform from revision `fromPageId`'s page mm onto revision `toPageId`'s of `sheet`, either
 * way round (OV8: a later revision through the inverse); null without the stored alignments.
 */
export function revisionTransformOnto(
  sheet: Parameters<typeof revisionTransformBetween>[0],
  fromPageId: string,
  toPageId: string,
) {
  const forward = revisionTransformBetween(sheet, fromPageId, toPageId)
  if (forward) return forward
  const backward = revisionTransformBetween(sheet, toPageId, fromPageId)
  return backward ? invertSimilarity(backward) : null
}

/**
 * Where the overlaid revision goes without a stored alignment: as the two pages are displayed
 * (`displayedCornersAlignment`); the identity while either page's size is not known.
 */
const unalignedPlacement = (
  overlaid: PageAsStored | null | undefined,
  shown: PageAsStored | null | undefined,
): PdfSimilarityTransform =>
  overlaid && shown ? displayedCornersAlignment(overlaid, shown) : DEFAULT_PAGE_ALIGNMENT

/**
 * The overlay for Compare's clouds on tab `documentId` (`projectCompareLayer`'s `overlay`): the
 * overlaid revision, its transform onto the page shown (the overlay's own, the shown pages'
 * lower-left corners together without an alignment; `pageOf` gives a revision's page) and tint;
 * null when none is overlaid there or the register no longer has the two revisions.
 */
export function revisionOverlayCompare(
  state: RevisionOverlayState | null,
  documentId: string,
  project: ProjectDocument | null,
  pageOf?: (pageId: string) => PageAsStored | null,
): CompareLayerOverlay | null {
  if (!state || !project || state.documentId !== documentId) return null
  const register = projectRegister(project)
  const sheet = register.sheet(state.sheetId)
  const shown = register.page(state.pageId)
  const overlaid = register.page(state.overlaidPageId)
  if (!sheet || shown?.sheet !== sheet || overlaid?.sheet !== sheet) return null
  return {
    pageId: state.pageId,
    overlaidPageId: state.overlaidPageId,
    transform:
      revisionTransformOnto(sheet, state.overlaidPageId, state.pageId) ??
      unalignedPlacement(pageOf?.(state.overlaidPageId), pageOf?.(state.pageId)),
    color: state.color,
  }
}

/**
 * The overlay of `state` on the tab's page `page` (its size and rotation, page mm), `overlaidPage`
 * the overlaid revision's (placing it when the register has no alignment; null: not known yet);
 * null when the register no longer has the two revisions (the project changed under it).
 */
export function revisionOverlayModel(
  state: RevisionOverlayState,
  project: ProjectDocument | null,
  page: (PageAsStored & Pick<PdfPage, 'id'>) | null,
  overlaidPage?: PageAsStored | null,
): RevisionOverlayModel | null {
  if (!project || !page || page.id !== state.pageId) return null
  const register = projectRegister(project)
  const sheet = register.sheet(state.sheetId)
  const shown = register.page(state.pageId)
  const overlaid = register.page(state.overlaidPageId)
  if (!sheet || !shown || !overlaid || shown.sheet !== sheet || overlaid.sheet !== sheet)
    return null
  if (overlaid.revisionIndex === shown.revisionIndex) return null
  const transform = revisionTransformOnto(sheet, state.overlaidPageId, state.pageId)
  const placed = transform ?? unalignedPlacement(overlaidPage, page)
  const revision = revisionLabel(sheet, overlaid.revisionIndex)
  const overlaidName = `${sheet.number} ${revision}`
  const issue = register.issue(overlaid.revision.issueId)
  // On this page (n) ▸ (OV3): "linked" through the register's alignments, else "not aligned".
  const fit = transform ? 'linked' : 'not aligned · lower-left corners together'
  const view: LiveOverlayView = {
    documentId: state.documentId,
    viewId: `revision:${state.pageId}`,
    pageId: state.pageId,
    sheetNumber: sheet.number,
    title: sheet.title ?? null,
    boxMm: { minX: 0, minY: 0, maxX: page.widthMm, maxY: page.heightMm },
    discipline: null,
    levelName: null,
    note: null,
    skipped: null,
    sources: [
      {
        documentId: overlaid.revision.documentId,
        viewId: `revision:${state.overlaidPageId}`,
        pageId: overlaid.revision.pageId,
        sheetNumber: overlaidName,
        title: issue?.name ?? null,
        discipline: null,
        levelName: null,
        color: state.color,
        transform: similarityAffine(placed),
        scale: placed.scale,
        residualMm: null,
        quality: null,
        via: 'link',
        fit,
      },
    ],
  }
  return {
    views: new Map([[state.pageId, [view]]]),
    label: `${overlaidName} on ${revisionLabel(sheet, shown.revisionIndex)}`,
    revision,
    button: revisionButtonLabel(revision),
    shown: revisionButtonLabel(revisionLabel(sheet, shown.revisionIndex)),
    overlaidNewer: overlaid.revisionIndex > shown.revisionIndex,
    unaligned: !transform,
  }
}

/** One row of the Overlay menu's Revision ▸ (OV3). */
export interface RevisionOverlayChoice {
  /** The revision's page (what choosing it overlays). */
  pageId: string
  /** "Rev 2 · Bulletin 3 · 2026-10-12" (the sheet history's words without the sheet number). */
  label: string
  /** The register has its alignment onto the revision shown; false: greyed "not aligned". */
  aligned: boolean
}

/**
 * Revision ▸'s rows on page `pageId` of a project tab (OV3, OV5, OV8): every other revision of the
 * sheet in view, newest first, the one shown left out; empty on a sheet with one revision, a spec
 * section's later page or a page that is not a project sheet's.
 */
export function revisionOverlayChoices(
  project: ProjectDocument | null,
  pageId: string | null,
): RevisionOverlayChoice[] {
  if (!project || !pageId) return []
  const register = projectRegister(project)
  const page = register.page(pageId)
  if (!page || page.sectionPage || page.sheet.revisions.length < 2) return []
  const sheet = page.sheet
  return sheet.revisions
    .map((revision, index) => ({ revision, index }))
    .filter(({ index }) => index !== page.revisionIndex)
    .reverse()
    .map(({ revision, index }) => {
      const issue = register.issue(revision.issueId)
      return {
        pageId: revision.pageId,
        label: [revisionButtonLabel(revisionLabel(sheet, index)), issue?.name, issue?.date]
          .filter(Boolean)
          .join(' · '),
        aligned: !!revisionTransformOnto(sheet, revision.pageId, page.revision.pageId),
      }
    })
}

/** The Overlay menu's Revision ▸ and its state on a project tab (OV3; `OverlayMenu`'s `revisions`). */
export interface RevisionOverlayMenu {
  /** The sheet in view's other revisions, newest first (`revisionOverlayChoices`). */
  rows: readonly RevisionOverlayChoice[]
  /** A revision is overlaid on this tab. */
  on: boolean
  /** The revision overlaid on the page in view (its row checked), or null. */
  chosen: string | null
  /** The button's words while on: "Rev 2". */
  button: string | null
  /** The overlay's views on the page in view (On this page ▸). */
  views: readonly LiveOverlayView[]
  /** Overlays revision `pageId` on the page in view. */
  onChoose(pageId: string): void
  /** Ends the overlay (None). */
  onEnd(): void
}

/**
 * The Overlay menu's Revision ▸ on tab `documentId` with `pageId` in view (see
 * `RevisionOverlayMenu`); null outside a project's sheets.
 */
export function revisionOverlayMenu(input: {
  documentId: string | null
  project: ProjectDocument | null
  pageId: string | null
  state: RevisionOverlayState | null
  model: RevisionOverlayModel | null
  store: RevisionOverlayStore
}): RevisionOverlayMenu | null {
  const { documentId, project, pageId, state, model, store } = input
  if (!documentId || !project) return null
  const rows = revisionOverlayChoices(project, pageId)
  const on = !!(state && model && state.documentId === documentId)
  const sheetId = pageId ? projectRegister(project).page(pageId)?.sheet.id : undefined
  return {
    rows,
    on,
    chosen: on && state.pageId === pageId ? state.overlaidPageId : null,
    button: on ? model.button : null,
    views: on && pageId ? (model.views.get(pageId) ?? []) : [],
    onChoose: (overlaidPageId) => {
      if (!pageId || !sheetId) return
      store.set(revisionOverlayOf(documentId, { sheetId, pageId, overlaidPageId }))
    },
    onEnd: () => store.set(null),
  }
}

/** One row of Rev ▾: a revision of the sheet, newest first. */
export interface RevisionPickerRow {
  /** The revision's page (what choosing it opens). */
  pageId: string
  /** "S-201 Rev 2 · Bulletin 3 · 2026-11-04" (`SheetHistoryEntry.label`). */
  label: string
  /** The sheet's current revision (marked; choosing it is Back). */
  current: boolean
  /** The revision shown: on the tab, or in the Versions view (checked). */
  checked: boolean
}

/** The scene toolbar's Rev ▾ before the Levels group (`RevisionOverlayButton`). */
export interface RevisionPicker {
  /**
   * The revision shown by its issue ("100CD", else "Rev 2"), on the tab or in the Versions view;
   * "Rev" outside a project's sheets.
   */
  label: string
  /** An earlier revision is shown (the Versions view). */
  earlier: boolean
  /** Why it cannot open here, or null. */
  reason: string | null
  /** What a choice does, or why it cannot. */
  tooltip: string
  /**
   * What the latest issue changed on the sheet in view, shown above `tooltip`: "Rev 3 (Bulletin 3):
   * 4 changes", "#1 (100CD): new sheet" (`sheetChangeLine`; the project sheets bar no longer shows
   * it); null without one.
   */
  change: string | null
  /** The sheet's revisions, newest first; empty while off. */
  rows: readonly RevisionPickerRow[]
  /** An earlier revision: Open revision; the current one: Back. */
  onChoose(pageId: string): void
}

/** Discipline ▸ and Level ▸ in the Versions view: they draw on the tab's pages. */
export const REVISION_OVERLAY_VERSIONS_PRESETS_OFF =
  'Back to the current revision to overlay a discipline or a level'

export const REVISION_OVERLAY_REASONS = Object.freeze({
  notProject: 'Open a project’s sheets to show an earlier revision',
  noRevision: 'This sheet has no earlier revision',
})

/**
 * The page id of the current revision of the sheet `pageId` is a revision of, or null when it is
 * not a project sheet's page (the Versions view's page is the sheet's on the tab).
 */
export function currentRevisionPageOf(
  project: ProjectDocument | null,
  pageId: string | null,
): string | null {
  if (!project || !pageId) return null
  const page = projectRegister(project).page(pageId)
  return page?.sheet.revisions.at(-1)?.pageId ?? null
}

/**
 * Rev ▾ on tab `documentId` (null: no tab) with `pageId` in view and `shownPageId` the earlier
 * revision in the Versions view (null: none): the sheet's history (`tabSheetHistory`, oldest first)
 * newest first, the one shown checked; off with why when `project` is null (not a project's
 * sheets) or the sheet has one revision.
 *
 * On a tab showing the set as issued the tab itself shows `pageId` at the revision in force then
 * (`inIssuedSet`): that revision is checked while no Versions view is open, and choosing any other,
 * the current one too, opens it in the Versions view (the tab never shows another revision of the
 * sheet).
 */
export function revisionPicker(input: {
  documentId: string | null
  project: ProjectDocument | null
  pageId: string | null
  shownPageId: string | null
  history: readonly { pageId: string; label: string; current: boolean }[]
  change?: string | null
  /** The tab shows a set as issued (IS6): `pageId` is the revision it shows. */
  inIssuedSet?: boolean
  onOpen(pageId: string): void
  onBack(): void
}): RevisionPicker {
  const { documentId, project, history } = input
  const change = (documentId && input.change) || null
  const shown = input.shownPageId ?? input.pageId
  const label = (documentId ? currentRevisionLabel(project, shown) : null) ?? 'Rev'
  const off = (reason: string): RevisionPicker => ({
    label,
    earlier: false,
    reason,
    tooltip: reason,
    change,
    rows: [],
    onChoose: () => {},
  })
  if (!documentId || !project) return off(REVISION_OVERLAY_REASONS.notProject)
  if (history.length < 2) return off(REVISION_OVERLAY_REASONS.noRevision)
  const current = history.find((entry) => entry.current)
  // A set as issued: the revision on the tab, unless the Versions view shows another.
  const onTab = input.inIssuedSet ? input.pageId : null
  const checked = input.shownPageId ?? onTab ?? current?.pageId ?? null
  const earlier = checked !== null && checked !== current?.pageId
  return {
    label,
    earlier,
    reason: null,
    tooltip: earlier
      ? 'An earlier revision, read-only; choose the current one to go back'
      : 'Show an earlier revision of this sheet, read-only',
    change,
    rows: [...history].reverse().map((entry) => ({
      pageId: entry.pageId,
      label: entry.label,
      current: entry.current,
      checked: entry.pageId === checked,
    })),
    onChoose: (pageId) => {
      const entry = history.find((each) => each.pageId === pageId)
      if (!entry || entry.pageId === checked) return
      // The revision the tab shows closes the Versions view; on a set as issued, the current one
      // is not on the tab, so it opens in the Versions view as an earlier one does.
      if (entry.pageId === (onTab ?? current?.pageId)) input.onBack()
      else input.onOpen(pageId)
    },
  }
}

/**
 * One overlay at a time: the revision overlay turned on turns the live overlay (the Overlay menu's
 * preset or chosen sources) off, and a live overlay turned on exits the revision overlay. Returns
 * the unsubscribe.
 */
export function exclusiveOverlays(
  revision: RevisionOverlayStore,
  live: Pick<LiveOverlayStore, 'get' | 'set' | 'subscribe'>,
): () => void {
  const liveOn = () => {
    const { settings, custom } = live.get()
    return custom !== null || settings.preset !== 'none'
  }
  let revisionWas = revision.get() !== null
  let liveWas = liveOn()
  const offRevision = revision.subscribe(() => {
    const now = revision.get() !== null
    if (now && !revisionWas && liveOn()) live.set({ preset: 'none' })
    revisionWas = now
  })
  const offLive = live.subscribe(() => {
    const now = liveOn()
    if (now && !liveWas && revision.get()) revision.set(null)
    liveWas = now
  })
  return () => {
    offRevision()
    offLive()
  }
}

// ── The state, per app session ───────────────────────────────────────────────────────────────

export interface RevisionOverlayStore {
  get(): RevisionOverlayState | null
  /** Shows `state` (null: exits). */
  set(state: RevisionOverlayState | null): void
  subscribe(listener: () => void): () => void
}

export function createRevisionOverlayStore(): RevisionOverlayStore {
  let state: RevisionOverlayState | null = null
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  return {
    get: () => state,
    set(next) {
      state = next
      emit()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let shared: RevisionOverlayStore | null = null

/** The app's one store. */
export function revisionOverlayStore(): RevisionOverlayStore {
  shared ??= createRevisionOverlayStore()
  return shared
}

/** The overlay shown now (the app's store by default), rendering on every change. */
export function useRevisionOverlayState(
  store: RevisionOverlayStore = revisionOverlayStore(),
): RevisionOverlayState | null {
  return useSyncExternalStore(store.subscribe, store.get)
}
