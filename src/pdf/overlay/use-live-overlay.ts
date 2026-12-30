/**
 * The live overlays in the PDF app: the store's state over the drawing index the app reads
 * (`useDrawingIndex`): the level list, the fits and the sheet links, then each plan view of the
 * shown PDF with its sources (`liveOverlayViews`), the source PDFs' readers (`LiveOverlaySources`,
 * held while the overlays are on), the Overlay menu's model for the page shown, and Overlay Pages'
 * grid fit look-up. The menu's choices (Level ▸ Below and Above with what they would show,
 * Discipline ▸'s disciplines) are read for the view the navigation shows (`focus`, LG19).
 */
import { useMemo } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { type SetFinding, sheetToSheetLinks } from '../../persistence/set-findings'
import { usePlatform } from '../../platform/platform-context'
import type { ClipReaderHandle } from '../board/clip-tiles'
import type { DocumentIndex } from '../drawing-index/index-view'
import { readLevelList } from '../drawing-index/level-list'
import { readViewFits } from '../drawing-index/view-fits'
import type { PdfDocument } from '../model/document'
import { aspectListFor } from '../settings/drawing-tags'
import { pageDocumentOf } from '../store/store-index'
import type { SheetStore } from '../store/types'
import { useDrawingTags } from '../settings/use-drawing-tags'
import {
  LIVE_OVERLAY_PRESETS,
  type LiveOverlayPlacement,
  type LiveOverlayPreset,
  type LiveOverlayState,
  type LiveOverlayInputs,
  type LiveOverlayView,
  type OverlayChoices,
  liveOverlayOn,
  overlayChoices,
  overlayUnavailable,
  liveOverlayViews,
  type PageFitLookup,
  pageFitBetween,
  placementOf,
  presetLabel,
} from './live-overlay'
import type { LiveOverlaySources } from './live-overlay-sources'
import { useOverlaySources } from './use-overlay-sources'

/** What the Overlay menu shows for the page in view. */
export interface LiveOverlayMenuModel {
  state: LiveOverlayState
  placement: LiveOverlayPlacement
  /** The button's text: the preset's name, or Overlay. */
  label: string
  presets: readonly { id: LiveOverlayPreset; label: string }[]
  /** What each preset would show for the view in focus (LG19), or null with none in focus here. */
  choices: OverlayChoices | null
  /** The page's overlaid views (their sources with their fits, or why none). */
  views: readonly LiveOverlayView[]
  /** Why the overlays cannot show here (no PDF, nothing indexed), or null. */
  reason: string | null
  /** Why the overlay that is on draws nothing on the page in view, or null. */
  unavailable: string | null
  /** The index is read (the menu's choices are known). */
  loading: boolean
}

export interface LiveOverlayHost {
  /** What the pages draw (`shown()` of the store). */
  state: LiveOverlayState
  /**
   * What is chosen, where a preview may be over `state`: the menu's values and its warning hold to
   * this. Absent: `state`.
   */
  chosen?: LiveOverlayState
  /** The drawing index's data as the app reads it (`useDrawingIndex`). */
  indexes: readonly DocumentIndex[]
  findings: readonly SetFinding[]
  set: ProjectDocument | null
  loading: boolean
  /** The PDF shown in the active pages tab, and its page in view. */
  documentId: string | null
  pageId: string | null
  /** The active tab's store: its pages' real documents; absent: `documentId` names them. */
  store?: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null
  library: ReturnType<typeof usePlatform>['library']
  assets: ReturnType<typeof usePlatform>['assets']
  /** A PDF open in this app as it is now, or null. */
  liveDocument(documentId: string): PdfDocument | null
  /** The PDF session's shared reader of a PDF's pages (drawn in workers), if lent. */
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
  /**
   * The level list, fits and links already read by the app (the Levels group's navigation), so they
   * are read once; absent or null: read here.
   */
  inputs?: LiveOverlayInputs | null
  /** The view the navigation shows and the level it is at (LG19), or null. */
  focus?: { viewKey: string; levelId: string } | null
}

export interface LiveOverlayData {
  on: boolean
  /** By page id: the overlaid views of the shown PDF. */
  views: ReadonlyMap<string, readonly LiveOverlayView[]>
  placement: LiveOverlayPlacement
  /** The source readers, while the overlays are on. */
  sources: LiveOverlaySources | null
  menu: LiveOverlayMenuModel
  /** Overlay Pages' default alignment of two pages (LG9). */
  pageFit: PageFitLookup
  /** Project all page-dependent overlay consumers from one live page and focus. */
  forPage(pageId: string | null, focus: LiveOverlayHost['focus']): LiveOverlayData
}

const splitKey = (key: string): [string, string] => {
  const at = key.indexOf('|')
  return [key.slice(0, at), key.slice(at + 1)]
}

const NO_VIEWS: ReadonlyMap<string, readonly LiveOverlayView[]> = new Map()
const NO_PAGE_VIEWS: readonly LiveOverlayView[] = []

export function useLiveOverlay(host: LiveOverlayHost): LiveOverlayData {
  const { state, indexes, findings, set, documentId, pageId, library, assets } = host
  const on = liveOverlayOn(state)
  const chosen = host.chosen ?? state
  const previewing = chosen !== state
  const aspects = aspectListFor(useDrawingTags())
  const shared = host.inputs ?? null
  const own = useMemo(() => {
    if (shared) return null
    const register = set?.sheets
    const list = readLevelList(indexes, {
      findings,
      register,
      members: set?.members,
      aspects,
      levels: set?.levels,
      rejectedLevels: set?.rejectedLevels,
      levelShifts: set?.levelShifts,
    })
    const fits = readViewFits(indexes, { findings, grid: set?.grid, register })
    return { list, fits, links: sheetToSheetLinks(set?.sheetLinks) }
  }, [shared, indexes, findings, set, aspects])
  const focus = host.focus ?? null
  const store = host.store ?? null
  const sources = useOverlaySources(on, {
    library,
    assets,
    liveDocument: host.liveDocument,
    ...(host.sharedReader && { sharedReader: host.sharedReader }),
    holder: 'live-overlay',
  })
  const placement = placementOf(state)
  const baseInputs = (shared ?? own)!
  const pageFit = useMemo<PageFitLookup>(
    () => (older, newer) => pageFitBetween(baseInputs.fits, baseInputs.links, older, newer),
    [baseInputs],
  )
  // Projection is shared by the pane and the menu; it holds no readers or second state authority.
  const forPage = useMemo(() => {
    let lastKey: string | null = null
    let last: LiveOverlayData | null = null
    const project = (
      targetPage: string | null,
      targetFocus: LiveOverlayHost['focus'],
    ): LiveOverlayData => {
      const key = JSON.stringify([targetPage, targetFocus?.viewKey, targetFocus?.levelId])
      if (last && lastKey === key) return last
      const inputs: LiveOverlayInputs = { ...baseInputs, focus: targetFocus ?? null }
      const views = documentId
        ? liveOverlayViews(
            inputs,
            state,
            store ? (id, page) => pageDocumentOf(store, page) === id : documentId,
          )
        : []
      const pageDocument = store && targetPage ? pageDocumentOf(store, targetPage) : documentId
      const byPage = new Map<string, LiveOverlayView[]>()
      for (const view of views) byPage.set(view.pageId, [...(byPage.get(view.pageId) ?? []), view])
      const pageViews = (targetPage && byPage.get(targetPage)) || NO_PAGE_VIEWS
      const focusView = targetFocus ? inputs.list.view(...splitKey(targetFocus.viewKey)) : undefined
      const choices =
        focusView && focusView.documentId === pageDocument && focusView.pageId === targetPage
          ? overlayChoices(inputs, focusView, state.settings)
          : null
      const under = choices
        ? state.settings.discipline && state.settings.discipline !== focusView?.discipline
          ? state.settings.discipline
          : choices.defaultDiscipline
        : null
      const reason = !documentId
        ? 'Open a PDF first'
        : !host.loading &&
            !indexes.some((index) => index.documentId === pageDocument && index.state !== 'none')
          ? 'This page is not indexed yet (Drawing index)'
          : null
      const menu: LiveOverlayMenuModel = {
        state: chosen,
        placement: placementOf(chosen),
        label: chosen.custom
          ? 'Overlay: chosen'
          : chosen.settings.preset === 'none'
            ? 'Overlay'
            : presetLabel(chosen.settings.preset, under),
        presets: LIVE_OVERLAY_PRESETS.map((id) => ({ id, label: presetLabel(id, under) })),
        choices,
        views: pageViews,
        reason,
        // A row only pointed at says nothing (the toast of an overlay chosen that draws nothing).
        unavailable: on && !previewing && !host.loading ? overlayUnavailable(pageViews) : null,
        loading: host.loading,
      }
      lastKey = key
      last = {
        on,
        views: on ? byPage : NO_VIEWS,
        placement,
        sources,
        menu,
        pageFit,
        forPage: project,
      }
      return last
    }
    return project
  }, [
    baseInputs,
    chosen,
    documentId,
    host.loading,
    indexes,
    on,
    pageFit,
    placement,
    previewing,
    sources,
    state,
    store,
  ])
  return forPage(pageId, focus)
}
