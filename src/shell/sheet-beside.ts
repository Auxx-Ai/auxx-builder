/**
 * A PDF beside the design (IL-8 step 3). The design app may not import `src/pdf`
 * (`design-app-not-pdf`), so two things meet here:
 *
 * - **The page renderer:** the router lends a loader of the PDF side's renderer
 *   (`src/pdf/sheet-beside-entry.ts`, over the background reader of IM-5); it is loaded on the
 *   first sheet tab drawn, never before.
 * - **The beside request:** `open_document { beside }` (and anything else outside the design app)
 *   asks the design app shown to put a PDF in a tile; the design app answers while a design is open.
 *
 * In a project with a drawing register a tab may show a register sheet: the request names it as a
 * `PageRef` (`sheetId`), and the renderer's `follow` gives the page to show now (the sheet's
 * current revision, a sheet file `sf-<sha256>` the renderer reads as a library PDF).
 */

import type { PdfAppearancePreference } from './preferences/registry'

/** One page of a sheet's PDF, in page order. */
/**
 * A page by reference, as `PageRef` (`src/persistence/page-ref.ts`) has it: the shell may not import
 * persistence (`shell-only-shared`), so the shape is written out here (structurally the same).
 */
export interface SheetPageRef {
  sheetId?: string
  documentId: string
  pageId: string
}

export interface SheetPageInfo {
  id: string
  /** From 1, in page order. */
  number: number
  /** The page label (a sheet number such as A2.20, or the number). */
  label: string
  /** The page as shown (rotation applied), millimetres. */
  widthMm: number
  heightMm: number
}

/** A library PDF as a sheet tab shows it. */
export interface SheetDocumentInfo {
  documentId: string
  name: string
  pages: readonly SheetPageInfo[]
}

/**
 * A sheet preview on Dim or Dark, for lists outside the PDF app: the rules are the PDF side's.
 * Display only: `tonedOf` and `request` give a copy of a preview, for the screen.
 */
export interface SheetPreviewTone {
  /** The look of a preview that is in no pane. */
  look(preference: PdfAppearancePreference, appTheme: 'light' | 'dark'): 'original' | 'dim' | 'dark'
  /** The paper's CSS color in a look. */
  paper(look: 'dim' | 'dark'): string
  tonedOf(url: string, look: 'dim' | 'dark'): string | null
  /** Asks for the copy; `listener` hears what to show. The call returned lets go. */
  request(url: string, look: 'dim' | 'dark', listener: (shown: string) => void): () => void
  /** Frees the copies of a preview its owner let go. */
  forget(url: string): void
}

/** What the PDF side lends the design app's sheet tabs. */
export interface SheetPageRenderer {
  /** The display tone of its previews; absent: they show as they are. */
  previewTone?: SheetPreviewTone
  /** The PDF's name and pages, or the reason it cannot be shown. */
  document(documentId: string): Promise<SheetDocumentInfo | { refusal: string }>
  /**
   * Page `pageId` drawn `width` pixels wide, as a PNG. With its markups unless `markups` is false
   * (the sheet under takeoff in 3D).
   */
  render(
    documentId: string,
    pageId: string,
    width: number,
    options?: { markups?: boolean },
  ): Promise<Blob>
  /**
   * The page a tab of `ref` shows now: with `sheetId`, the sheet's current revision in the register
   * of `ref.documentId`'s project; without, the current revision of the sheet the page is a
   * revision of (`followPage`), else the page itself. The answer names the sheet (`sheetId`) when
   * there is one. Absent: show `ref`'s own page.
   */
  follow?(ref: SheetPageRef): Promise<SheetPageRef>
}

/** Where no PDF renderer is lent (the Shopify embed, a target without the PDF app). */
export const NO_SHEET_RENDERER = 'PDFs cannot be shown here.'

let loader: (() => Promise<SheetPageRenderer>) | null = null
let loaded: Promise<SheetPageRenderer> | null = null

/** Lends the renderer's loader; returns the unregistration. */
export function registerSheetPageRenderer(load: () => Promise<SheetPageRenderer>): () => void {
  loader = load
  loaded = null
  return () => {
    if (loader !== load) return
    loader = null
    loaded = null
  }
}

/** The renderer, loaded on first use; null when none is lent. */
export function sheetPageRenderer(): Promise<SheetPageRenderer> | null {
  if (!loader) return null
  const load = loader
  loaded ??= load().catch((error: unknown) => {
    loaded = null
    throw error
  })
  return loaded
}

/** Whether a renderer is lent (the design app offers Open beside only then). */
export const hasSheetPageRenderer = (): boolean => loader !== null

/**
 * The page `page` names in `pages`: a page id, a number from 1 (or its digits) or a page label
 * (case and spaces ignored); null when none matches.
 */
export function findSheetPage(
  pages: readonly SheetPageInfo[],
  page: string | number,
): SheetPageInfo | null {
  if (typeof page === 'number') return pages[page - 1] ?? null
  const text = page.trim()
  const byId = pages.find((entry) => entry.id === text)
  if (byId) return byId
  const key = (value: string) => value.replace(/\s+/g, '').toUpperCase()
  const byLabel = pages.find((entry) => key(entry.label) === key(text))
  if (byLabel) return byLabel
  return /^\d+$/.test(text) ? (pages[Number(text) - 1] ?? null) : null
}

/** A request to show a library PDF beside the design. */
export interface SheetBesideRequest {
  /**
   * A register sheet: the tab follows it to its current revision (`follow`); `documentId` and
   * `page` name the revision it was asked at.
   */
  sheetId?: string
  documentId: string
  /** A page id, number from 1 or label; absent: the page its tab shows, else the first. */
  page?: string | number
}

/** Shows a PDF beside the open design; resolves to the refusal, or null when it is shown. */
export type SheetBesideHandler = (request: SheetBesideRequest) => Promise<string | null>

/** Where no design is open to show a PDF beside. */
export const NO_DESIGN_FOR_BESIDE =
  'No design is open. Open a design with open_document first, then open the PDF beside it.'

let handler: SheetBesideHandler | null = null

/** The design app takes beside requests while a design is open; returns the unregistration. */
export function onSheetBeside(next: SheetBesideHandler): () => void {
  handler = next
  return () => {
    if (handler === next) handler = null
  }
}

/** Asks the design app to show `request` beside the open design. */
export function showSheetBeside(request: SheetBesideRequest): Promise<string | null> {
  return handler ? handler(request) : Promise.resolve(NO_DESIGN_FOR_BESIDE)
}

/** Whether a design app takes beside requests now. */
export const canShowSheetBeside = (): boolean => handler !== null

/**
 * Where a beside request opens (the design app's sheet tabs): the page it names in its PDF, then
 * followed through the renderer's `follow` (a register sheet's current revision, which may be
 * another file); the refusal in words when the PDF or the page cannot be shown.
 */
export async function resolveSheetBeside(
  renderer: SheetPageRenderer,
  request: SheetBesideRequest,
): Promise<{ documentId: string; pageId?: string; name: string } | { refusal: string }> {
  const info = await renderer.document(request.documentId)
  if ('refusal' in info) return info
  let pageId: string | undefined
  if (request.page !== undefined) {
    const found = findSheetPage(info.pages, request.page)
    if (!found)
      return {
        refusal: `There is no page "${request.page}" in "${info.name}" (pages 1 to ${info.pages.length}).`,
      }
    pageId = found.id
  }
  const asked = pageId ?? info.pages[0]?.id
  if (!renderer.follow || !asked || (request.sheetId === undefined && pageId === undefined))
    return { documentId: request.documentId, ...(pageId ? { pageId } : {}), name: info.name }
  const followed = await renderer
    .follow({
      ...(request.sheetId !== undefined ? { sheetId: request.sheetId } : {}),
      documentId: request.documentId,
      pageId: asked,
    })
    .catch(() => null)
  if (!followed || (followed.documentId === request.documentId && followed.pageId === asked))
    return { documentId: request.documentId, ...(pageId ? { pageId } : {}), name: info.name }
  if (followed.documentId === request.documentId)
    return { documentId: request.documentId, pageId: followed.pageId, name: info.name }
  const other = await renderer.document(followed.documentId)
  if ('refusal' in other)
    return { documentId: request.documentId, ...(pageId ? { pageId } : {}), name: info.name }
  return { documentId: followed.documentId, pageId: followed.pageId, name: other.name }
}
