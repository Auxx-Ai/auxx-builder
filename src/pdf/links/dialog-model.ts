/**
 * The link dialog's model (PDF-5 plan; P5-d): a draft of the three actions the dialog offers and
 * the action it makes, kept apart from React so it is tested.
 *
 * - **Page**: a page of this document, picked from its pages (with labels), or **Use current
 *   view**: the page and view the active tab shows now (`currentView`).
 * - **Document**: a PDF of the library (Locate file… uses the same list), then one of its pages;
 *   saved with the file name, the page label and the page index, resolved by label then index.
 * - **URL**: http, https or mailto (`safeLinkUrl`; a bare host is taken as https).
 * - **Regions**: a Page or Document target opens at its whole page, at a view the drawing index
 *   found on the target page (**Pick view**, `from` filled; the default when the page has views,
 *   Q5), or at a **drawn region** (no `from`). A region belongs to its page: another page opens
 *   whole.
 */
import type { PdfDocument, PdfPage } from '../model/document'
import type { DrawingView } from '../drawing/views'
import {
  isLinkRegion,
  linkCenterView,
  type PdfLinkAction,
  type PdfLinkActionKind,
  type PdfLinkBoxMm,
  type PdfLinkRegion,
  type PdfLinkView,
} from '../model/link'
import { linkRegionOfView } from './link-regions'
import { linkFileName, safeLinkUrl } from './targets'

/** A PDF of the library as the dialog lists it. */
export interface PdfLinkLibraryEntry {
  id: string
  name: string
}

/** A page of another document as the dialog lists it. */
export type PdfLinkTargetPage = Pick<PdfPage, 'id' | 'label'>

export interface PdfLinkDraft {
  kind: PdfLinkActionKind
  /** Page: the target page of this document. */
  pageId: string | null
  /** Page: the target is the page and view the active tab shows (`currentView`). */
  useCurrentView: boolean
  /** Page: a view kept from the link being edited, on its page `viewPageId`. */
  view: PdfLinkView | null
  viewPageId: string | null
  /** Document: the library PDF and its file name. */
  documentId: string | null
  fileName: string
  /** Document: the page picked from the target's pages; null keeps `pageLabel`/`pageIndex`. */
  targetPageId: string | null
  pageLabel?: string
  pageIndex?: number
  /** URL: as typed. */
  url: string
  /** Page and Document: the region the link opens at (LK6): picked from a view, drawn or kept. */
  region: PdfLinkRegion | null
  /**
   * The page `region` is on (this document's page, or the target document's page id);
   * `LINK_REGION_INITIAL_PAGE` for a document target's kept region until its pages are read.
   */
  regionPageId: string | null
  /** Pick view is the choice (Q5) and no view is picked yet: OK asks for one. */
  pickView: boolean
}

/** A kept document region whose page is the target's initial page (pages not read yet). */
export const LINK_REGION_INITIAL_PAGE = ':initial-page'

/** The page and view the active tab shows now. */
export interface PdfLinkCurrentView {
  pageId: string
  view: PdfLinkView | null
}

export const LINK_PAGE_REQUIRED = 'Choose the page the link opens.'
export const LINK_DOCUMENT_REQUIRED = 'Choose the PDF the link opens.'
export const LINK_URL_INVALID = 'Type a web address (http or https) or an email address (mailto:).'
export const LINK_CURRENT_VIEW_MISSING = 'There is no current view of this PDF to link to.'
export const LINK_VIEW_REQUIRED = 'Choose the view the link opens, or Whole page.'

/** The views the index found on a target page, and its sheet number (Pick view, LK9). */
export interface PdfLinkPageViews {
  sheet: string | null
  views: readonly DrawingView[]
}

/** `draft` opening at `view` of the page `pageId` (Pick view: `from` filled, LK7). */
export function draftWithView(
  draft: PdfLinkDraft,
  pageId: string,
  view: DrawingView,
  sheet: string,
): PdfLinkDraft {
  return {
    ...draft,
    useCurrentView: false,
    region: linkRegionOfView(view, sheet),
    regionPageId: pageId,
    pickView: false,
  }
}

/** `draft` opening at a region drawn on the page `pageId` (Draw region: no `from`). */
export function draftWithDrawnRegion(
  draft: PdfLinkDraft,
  pageId: string,
  boxMm: PdfLinkBoxMm,
): PdfLinkDraft {
  return {
    ...draft,
    useCurrentView: false,
    region: { kind: 'region', boxMm: { ...boxMm } },
    regionPageId: pageId,
    pickView: false,
  }
}

/** The page whose region the draft would open at now (Page: `pageId`; Document: its page). */
export function draftRegionPageId(draft: PdfLinkDraft): string | null {
  return draft.kind === 'page'
    ? draft.pageId
    : draft.kind === 'document'
      ? draft.targetPageId
      : null
}

/** The draft's region when it is on the page it opens (else the page opens whole). */
export function draftRegion(draft: PdfLinkDraft): PdfLinkRegion | null {
  if (!draft.region || draft.useCurrentView) return null
  const pageId = draftRegionPageId(draft)
  return draft.regionPageId === pageId ||
    (draft.kind === 'document' && draft.regionPageId === LINK_REGION_INITIAL_PAGE)
    ? draft.region
    : null
}

/** The draft for a new link (`action` null) or for editing `action`. */
export function initialLinkDraft(
  document: Pick<PdfDocument, 'pages'>,
  action: PdfLinkAction | null,
  current: PdfLinkCurrentView | null,
): PdfLinkDraft {
  const base: PdfLinkDraft = {
    kind: action?.kind ?? 'page',
    pageId: current?.pageId ?? document.pages[0]?.id ?? null,
    useCurrentView: false,
    view: null,
    viewPageId: null,
    documentId: null,
    fileName: '',
    targetPageId: null,
    url: '',
    region: null,
    regionPageId: null,
    pickView: false,
  }
  if (!action) return base
  switch (action.kind) {
    case 'page':
      return {
        ...base,
        pageId: action.pageId,
        view: structuredClone(linkCenterView(action.view)) ?? null,
        viewPageId: linkCenterView(action.view) ? action.pageId : null,
        // A region (LK6) is kept on its page.
        ...(action.view && isLinkRegion(action.view)
          ? { region: structuredClone(action.view), regionPageId: action.pageId }
          : {}),
      }
    case 'document':
      return {
        ...base,
        documentId: action.documentId,
        fileName: action.fileName,
        ...(action.pageLabel !== undefined ? { pageLabel: action.pageLabel } : {}),
        ...(action.pageIndex !== undefined ? { pageIndex: action.pageIndex } : {}),
        ...(action.region
          ? { region: structuredClone(action.region), regionPageId: LINK_REGION_INITIAL_PAGE }
          : {}),
      }
    case 'url':
      return { ...base, url: action.url }
  }
}

/**
 * The action of `draft`, or the reason it has none. `targetPages`: the pages of the chosen
 * document, when they could be read (the picked page is saved by label and index).
 */
export function linkActionOfDraft(
  draft: PdfLinkDraft,
  context: {
    document: Pick<PdfDocument, 'pages'>
    currentView: PdfLinkCurrentView | null
    targetPages: readonly PdfLinkTargetPage[] | null
  },
): { action: PdfLinkAction } | { error: string } {
  switch (draft.kind) {
    case 'page': {
      if (draft.useCurrentView) {
        const current = context.currentView
        if (!current) return { error: LINK_CURRENT_VIEW_MISSING }
        return {
          action: {
            kind: 'page',
            pageId: current.pageId,
            ...(current.view ? { view: structuredClone(current.view) } : {}),
          },
        }
      }
      const page = context.document.pages.find((item) => item.id === draft.pageId)
      if (!page) return { error: LINK_PAGE_REQUIRED }
      const region = draftRegion(draft)
      if (region)
        return { action: { kind: 'page', pageId: page.id, view: structuredClone(region) } }
      if (draft.pickView) return { error: LINK_VIEW_REQUIRED }
      // A kept view belongs to its page: another page opens fitted.
      const view = draft.view && draft.viewPageId === page.id ? draft.view : null
      return {
        action: { kind: 'page', pageId: page.id, ...(view ? { view: structuredClone(view) } : {}) },
      }
    }
    case 'document': {
      if (!draft.documentId) return { error: LINK_DOCUMENT_REQUIRED }
      const pages = context.targetPages
      const index =
        pages && draft.targetPageId ? pages.findIndex((p) => p.id === draft.targetPageId) : -1
      const target =
        pages && index >= 0
          ? { pageLabel: pages[index].label, pageIndex: index }
          : {
              ...(draft.pageLabel !== undefined ? { pageLabel: draft.pageLabel } : {}),
              ...(draft.pageIndex !== undefined ? { pageIndex: draft.pageIndex } : {}),
            }
      const region = draftRegion(draft)
      if (!region && draft.pickView) return { error: LINK_VIEW_REQUIRED }
      return {
        action: {
          kind: 'document',
          documentId: draft.documentId,
          fileName: linkFileName(draft.fileName),
          ...target,
          ...(region ? { region: structuredClone(region) } : {}),
        },
      }
    }
    case 'url': {
      const url = safeLinkUrl(draft.url)
      return url ? { action: { kind: 'url', url } } : { error: LINK_URL_INVALID }
    }
  }
}

/**
 * The page of `pages` the draft's document target names (label, then index), for the page list's
 * first choice; null when none.
 */
export function draftTargetPageId(
  draft: Pick<PdfLinkDraft, 'targetPageId' | 'pageLabel' | 'pageIndex'>,
  pages: readonly PdfLinkTargetPage[],
): string | null {
  if (draft.targetPageId && pages.some((page) => page.id === draft.targetPageId))
    return draft.targetPageId
  const byLabel =
    draft.pageLabel !== undefined ? pages.find((page) => page.label === draft.pageLabel) : undefined
  if (byLabel) return byLabel.id
  const index = draft.pageIndex
  if (index !== undefined && index >= 0 && index < pages.length) return pages[index].id
  return pages[0]?.id ?? null
}

/**
 * The pages of a stored PDF document as the dialog lists them, read leniently from the library's
 * stored body (`LibraryStore.readPdf`): entries without an id are skipped, a missing label is the
 * page number.
 */
export function storedPdfPages(stored: unknown): PdfLinkTargetPage[] {
  const pages = (stored as { pages?: unknown } | null)?.pages
  if (!Array.isArray(pages)) return []
  const out: PdfLinkTargetPage[] = []
  pages.forEach((page, index) => {
    const id = (page as { id?: unknown } | null)?.id
    const label = (page as { label?: unknown } | null)?.label
    if (typeof id === 'string' && id)
      out.push({ id, label: typeof label === 'string' && label ? label : String(index + 1) })
  })
  return out
}
