/**
 * The page view of a PDF tab (PDF-1 brief, P1-i; plan): the document's pages stacked top to bottom
 * and scrolled continuously in its own flat scene, drawn from a low-resolution image per page and
 * tiles at the current zoom.
 *
 * - Its own `<Canvas orthographic frameloop="demand">` (plan audit: a narrower copy of the design
 *   scene's canvas setup, listed for later merging).
 * - Pan and zoom through `useOrthoPanZoom` (Space or middle drag, the Pan tool, pinch,
 *   Ctrl/⌘-wheel); the PDF adds zoom at the cursor for the wheel, and a plain wheel scrolls.
 * - Fit page, fit width, Rotate view, Page Up/Down, Home/End and Go to page through the
 *   controller (`controllerRef`), for the app's commands, status bar and left panel.
 * - The page in the middle of the pane is the current page, reported through `onChange`.
 * - Search hits and other page boxes drawn over the pages (`highlights`, page mm), and the Select
 *   text tool's selection as quads in the selection color.
 * - Markups (PDF-2 brief, P2-g): the markup layer of every shown page over its tiles, with hover
 *   and selection halos from the presentation's selection store; in the Select tool (`interactive`
 *   with `panMode` off) the page interactions pick, cycle and marquee them. Slots above the
 *   markups (`overlays`) take the tool previews, grips and text editor, which read the page scene
 *   (`usePdfPageScene`). The PDF's own annotations are part of the page images and never picked.
 * - A Two colors overlay tints the sheet shown (`pageTint`): the tiles of its pages, the
 *   low-resolution ones too, drawn as a Lighten through one fragment line on the same material
 *   (`withPageTint`), the paper rectangles left white.
 * - A page's appearance (`pageAppearanceOf`): Dim and Dark are uniforms on the same material
 *   (`withPageTone`), one program for every tile and mode, so a change draws a frame and no tile.
 *   The paper and the veils take the paper's color, and a page holds at that color until its photos
 *   are known (`usePagePhotos`), asked for only while it is not Original. In a Two colors
 *   comparison on Dark the tiles also write their ink into the frame's alpha, which
 *   `FrameAlphaRestore` puts back (`withPageCompare`, `../overlay/overlay-blend`).
 *
 * State lives with the caller (the tab's presentation): the view reports every camera, page and
 * rotation change through `onChange` and shows what it is given.
 */
import { sideBarInsetNow } from '../../ui/lib/device-layout'
import type { PdfLinkHoverReport } from '../interaction/link-hover'
import { Canvas, useThree } from '@react-three/fiber'
import { LeanDefaults } from '../../scene/lean-defaults'
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  type Texture,
} from 'three'
import { PDF_SKETCH_VEIL } from '../../config/editor-policy'
import { PDF_LINKS, PDF_LOCATE, PDF_PAGE_VIEW } from '../../config/pdf-policy'
import {
  originalPageAppearances,
  PdfPageAppearanceProvider,
  type PdfPageAppearances,
} from '../appearance/page-appearance-context'
import { PAGE_INTERACTION_COLORS } from '../appearance/page-overlay-colors'
import { useCanvasWindow } from '../../app-windows/canvas-window'
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import {
  appDrawingPool,
  normalizeRotation,
  type PdfBox,
  type PdfPoint,
  type PdfReader,
  type PdfRotation,
} from '../../integrations/pdf'
import { featureFlag } from '../../config/feature-flags'
import { layerVisibilityKey } from '../../integrations/pdf/layers'
import type { PdfEffectiveAppearance } from '../appearance/appearance'
import {
  type PagePhoto,
  createTilePhotoArrays,
  tileFrame,
  writeTilePhotos,
} from '../appearance/page-photos'
import {
  createPageToneUniforms,
  pageToneModeValue,
  pageToneWhileSampling,
  sketchVeilColor,
} from '../appearance/page-tone-state'
import {
  PAGE_TONE_PROGRAM_KEY,
  PAGE_TONE_UNIFORMS,
  type PageToneMode,
  type Rgb,
  pagePaperColor,
  withPageTone,
} from '../appearance/tone'
import {
  type PagePhotoRequest,
  type PreviewImage,
  usePagePhotos,
} from '../appearance/use-page-photos'
import type { PageContent } from '../store/types'
import {
  OVERLAY_ALPHA_RESTORE_BLEND,
  OVERLAY_ALPHA_RESTORE_ORDER,
  type OverlayPageTint,
  PAGE_COMPARE_INK_UNIFORM,
  PAGE_COMPARE_PAPER_UNIFORM,
  PAGE_COMPARE_PROGRAM_KEY,
  PAGE_INK_ALPHA_UNIFORM,
  PAGE_TINT_PROGRAM_KEY,
  PAGE_TINT_UNIFORM,
  withPageCompare,
  withPageTint,
} from '../overlay/overlay-blend'
import { pageCompareColors } from '../overlay/overlay-appearance'
import { useOrthoPanZoom, wheelZoom } from '../../scene/ortho-pan-zoom'
import { GradientBackground, useViewBackground } from '../../scene/view-background'
import { createPageOverlayStore, PageInteractionOverlay } from '../interaction/page-overlay'
import { type PdfPageContext, usePageContextPick } from '../interaction/page-context-pick'
import { fadedMarkup } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import {
  type PageFormFieldPicks,
  type PageInteractionsOptions,
  usePageInteractions,
} from '../interaction/page-interactions'
import { createTouchPan, doubleTapZoom, panByPx } from './touch-pan'
import { PdfPageSceneProvider } from '../interaction/page-scene-context'
import type { PdfPickGroupId, PdfPickSkip } from '../interaction/pick-groups'
import type { PdfSelectionBehaviour } from '../interaction/selection-behaviour'
import { markupCandidatesAt, markupsByPage, type PaneRect } from '../interaction/picking'
import type { PickableGuideLines } from '../guide-lines/picking'
import type { MarkupLabelTest } from '../markups/geometry/hits'
import { dimmedDrawer } from '../markups/render/dimmed-drawing'
import { type RevealedLook, revealedOverlayDrawer } from '../markups/render/revealed-drawing'
import type { Point2 } from '../../geometry/vec2'
import { placeFadeTriangles } from './place-fade'
import { createPdfPipetteStore, type PdfPipetteStore, usePdfPipette } from '../interaction/pipette'
import { type PdfSelectionStore, usePdfSelection } from '../interaction/selection'
import {
  MARKUP_LAYER_RENDER_ORDER,
  MARKUP_LAYER_Z,
  MarkupLayer,
} from '../markups/render/markup-layer'
import {
  drawHeaderFooterBatch as drawHeaderFooter,
  drawMarkupBatch,
  type MarkupBatchDrawer,
} from '../markups/render/markup-batch-drawing'
import type { PdfMarkup, PdfQuad } from '../model/markup'
import { type PdfLiveCameras, usePdfLiveCamera } from '../workspace/camera-store'
import type {
  PdfCamera,
  PdfPageMode,
  PdfPresentation,
  PdfViewRotation,
} from '../workspace/contracts'
import {
  type PageSlot,
  type PageStack,
  type PdfGoToPlacement,
  type StackFrame,
  handoverCamera,
  type PageHandover,
  handoverRotation,
  type StackOutline,
  type StackPage,
  cameraFrame,
  constrainCamera,
  clampPdfZoom,
  cssPxPerMm,
  currentPageId,
  fitPageBoxCamera,
  fitPageCamera,
  fitWidthCamera,
  goToPageCamera,
  pageBoxToStack,
  pagesInRect,
  pageQuadsToStackTriangles,
  pageToStack,
  stackToScreen,
  isPagedMode,
  pagedScroll,
  type PageArrangement,
  type PageFoldPlace,
  ghostOf,
  type ViewportSize,
  refoldedCamera,
  relaidCamera,
  resizedPagesCamera,
  rowOfPage,
  sameSlotGeometry,
  screenToStack,
  shownStack,
  stackPages,
  steppedPageId,
  visibleRect,
  zoomAbout,
  cappedBoxCamera,
  showCameraForNow,
  typingCamera,
} from './page-layout'
import { useBriefMark } from './use-brief-mark'
import { createZoomEase, type ZoomEase } from './zoom-ease'
import { usePdfContentFormRevisions } from '../forms/form-drawing'
import { pageTileBytes, pageTileCache, pageTileDrawStats } from './page-textures'
import {
  createPipetteSampleStore,
  PipetteLoupe,
  type PipettePointer,
  PipetteSampler,
  type PipetteSamplerHandle,
} from './pipette-loupe'
import {
  formFallback,
  type HiddenOf,
  keptTileLevel,
  isSheetFile,
  nextTileLevel,
  PREVIEW_PX_PER_MM,
  previewFallback,
  previewJob,
  scheduleTiles,
  sheetPreviewPxPerMm,
  type TileJob,
  tileLevel,
} from './tile-schedule'
import { storedPreviewEdge, subscribeSheetPreviews } from './sheet-previews'
import { createTileProgressStore, type TileProgressStore } from './tile-progress'
import { TileProgressHud } from './tile-progress-hud'
import { pdfViewSync, type ViewSyncGhost } from '../workspace/view-sync'
import { useViewSyncGhosts, useViewSyncGhostWindow } from './use-view-sync-pane'
import { PageGhosts } from './page-ghosts'
import { viewHasChange } from './view-change'
import { flyCamera, flyPlan, type LocateRect, locateRect } from './locate'
import { useAppShown } from '../../shell/app-visibility'
import { continueFlipGesture, pdfWheelTelemetry, wheelScrollPx } from './page-wheel'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import {
  createSceneCameraFrame,
  createSceneCameraMotion,
  sceneCameraContentKey,
} from './scene-camera-motion'
import { pdfLiveCameras } from '../workspace/camera-store'
import {
  anchoredCamera,
  pageAnchorOf,
  pdfPageAnchors,
  pendingAnchorStep,
} from '../workspace/page-anchor'

let pageSceneRenders = 0
let cameraApplications = 0
registerPerfProbe('pdfPageSceneRenders', () => pageSceneRenders)
registerPerfProbe('pdfCameraApplications', () => cameraApplications)

/** What the view shows of a tab: its presentation's camera, page, rotation and layers. */
export type PdfPageViewState = Pick<
  PdfPresentation,
  'camera' | 'pageId' | 'rotation' | 'pageMode' | 'coverPage' | 'layerVisibility'
>

/** Fade drawing's place: the page and its loops (page mm, even-odd), and the strength (0 to 1). */
export interface PdfPageFade {
  pageId: string
  loops: readonly (readonly Point2[])[]
  strength: number
}

/** A change the view reports; the caller writes it into the tab's presentation. */
export interface PdfPageViewChange {
  camera?: PdfCamera
  pageId?: string
  rotation?: PdfViewRotation
  pageMode?: PdfPageMode
  coverPage?: boolean
}

/** A box drawn over a page (a search hit), page mm; `current` is the hit stepped to. */
export interface PdfPageBoxHighlight {
  pageId: string
  box: PdfBox
  current?: boolean
  /** A followed region link's arrival flash (LK9): the selection color, briefly. */
  flash?: boolean
}

/**
 * Quads drawn over a page in the selection color (the Select text tool's selection), page mm,
 * four corners each in order around the quad; rotated text gives quads that are not boxes.
 */
export interface PdfPageQuadHighlight {
  pageId: string
  quads: readonly PdfQuad[]
}

/** What the highlight layer draws above the tiles and under the markups. */
export type PdfPageHighlight = PdfPageBoxHighlight | PdfPageQuadHighlight

/** Commands on a page view. Each reports its result through `onChange`. */
/** How a page step from the keyboard shows itself. */
export interface PdfPageStepOptions {
  /** Shows the page reached for a moment (`pagePosition`), also when the step stays at an end. */
  flash?: boolean
}

/** A stitched plan's next sheet, seen from the one shown. */
export interface PdfPageHandover extends PageHandover {
  pageId: string
  /** The plan's outline as that sheet sees it. */
  outline: StackOutline
  /** Stays where it is on screen if the plan has to turn (stack mm); default the pane's centre. */
  anchor?: PdfPoint
}

export interface PdfPageViewController {
  /**
   * Shows `pageId` from its top, or with `pointMm` (page mm) at the pane's centre or, for a
   * bookmark's destination, its upper left (`placement`).
   */
  goToPage(pageId: string, pointMm?: PdfPoint, placement?: PdfGoToPlacement): void
  /**
   * The page `step` rows after the current one (negative: before): a page, or a spread in the
   * side-by-side modes.
   */
  stepPage(step: number, options?: PdfPageStepOptions): void
  firstPage(options?: PdfPageStepOptions): void
  lastPage(options?: PdfPageStepOptions): void
  /** Scrolls the pages by `share` of the pane's height (positive: down the document). */
  scrollBy(share: number): void
  fitPage(): void
  fitWidth(): void
  /**
   * Fits a box of `pageId` (page mm) to the pane (a region link, LK6), beside `setInsetLeft`;
   * `maxPxPerMm` (CSS px per page mm) caps the zoom for a small box (a sketch's Show issue, SLP12).
   */
  fitBox(pageId: string, boxMm: PdfBox, options?: { maxPxPerMm?: number }): void
  /**
   * Shows the text being typed at `atMm` of `pageId` at a size to read and clear of an on-screen
   * keyboard (`typingCamera`). Returns the way back, which does nothing once the view has moved
   * since; null when nothing had to move.
   */
  showTyping(
    pageId: string,
    atMm: PdfPoint,
    text: { widthMm?: number; minPxPerMm: number },
  ): (() => void) | null
  /**
   * How much of the pane's left a panel covers now, CSS px (0: none): `fitBox` fits beside it and
   * the view can scroll what lies under it clear.
   */
  setInsetLeft(px: number): void
  /**
   * Locates a box of `pageId` (page mm; a text hit): flies the view to put it at the pane's centre
   * at the current zoom, then a ring homes in on it. A long hop, a page on another row in a paged
   * mode or reduced motion jumps; every call starts again.
   */
  locate(pageId: string, boxMm: PdfBox): void
  /** Turns the view, keeping the point at the pane's centre. */
  rotateView(rotation: PdfViewRotation): void
  /** A zoom about the pane's centre (1 = actual size), clamped to the policy's limits. */
  zoomTo(zoom: number): void
  /**
   * Hands a stitched plan over to another of its sheets: nothing on screen moves. The view rotation
   * it ends at, or null where this view does not hold that page.
   */
  handOver(to: PdfPageHandover): PdfViewRotation | null
  /** A hand-over has not reached the view yet: the sheet shown is about to change. */
  handingOver(): boolean
  /** Lays the pages out in another page mode (decision 21), keeping the current page. */
  setPageMode(mode: PdfPageMode, coverPage: boolean): void
  /**
   * Pans just enough to show `pointMm` of `pageId` with a margin, the zoom kept (a Detect helper's
   * end); nothing when it shows already.
   */
  reveal?(pageId: string, pointMm: PdfPoint): void
}

export interface PdfPageViewProps {
  /**
   * What each page is drawn from, by page id (Seam 2: the reader of the file the page is in, the
   * page there and the file's key; `filePageContentOf` gives a single PDF's, every page from its
   * one reader); null for a page whose file is not open yet (drawn white). The view lays its slots
   * out from `pages` and asks each slot's content here, so pages from several files scroll in one
   * view. Keep its identity while the contents stay.
   */
  contentOf(pageId: string): PageContent | null
  /**
   * The pages' hidden drawing items (`HiddenOf`). Keep its identity while the masks stay; a changed
   * mask redraws that page's images only. Absent: none.
   */
  hiddenOf?: HiddenOf
  /** The document's pages, in order (`PdfDocument.pages`). */
  pages: readonly StackPage[]
  /**
   * The folds of hidden sheets among `pages` (`stackPages`): a wider gap at each, for the caller's
   * fold lines (`PageFoldLines`). When they change with the pages (a fold opened or closed) the
   * view keeps `foldAnchor`'s line in place if given (the line clicked), else the current page
   * (`refoldedCamera`). Absent: none.
   */
  folds?: readonly PageFoldPlace[]
  foldAnchor?: string | null
  view: PdfPageViewState
  /**
   * Where the camera lives while it moves: the scene reads `id`'s live camera there and shows it
   * ahead of `view.camera`, so a wheel step or pan frame renders the scene and not the caller.
   * Absent: `view.camera`.
   */
  liveCamera?: { cameras: PdfLiveCameras; id: string }
  onChange(change: PdfPageViewChange): void
  /** The active pane: Page Up/Down, Home and End move its pages. */
  active?: boolean
  /** A primary drag pans (the Pan tool). True in PDF-1, which has no Select tool yet. */
  panMode?: boolean
  dark?: boolean
  /**
   * The looks of this view's pages, for what is drawn over them. Absent: saved colors, and the app
   * theme's hover and selection, as a view without a preference draws.
   */
  pageAppearances?: PdfPageAppearances | null
  /**
   * A plan stitched around the shown page: the camera and fitting see its whole outline, in a paged
   * mode. Keep the same object while the plan does not change.
   */
  stitchOutline?: StackOutline | null
  /**
   * The outline a page would have if shown stitched, so a page turned to is framed as a plan from
   * the start; null: none. Absent: pages are framed alone.
   */
  stitchOutlineOf?(pageId: string): StackOutline | null
  highlights?: readonly PdfPageHighlight[]
  controllerRef?: Ref<PdfPageViewController | null>
  /** The page's place as the page flash reads it (`4 / 12`); without it a step shows no flash. */
  pagePosition?: (pageId: string) => string
  /** The document's markups (`records.markups`), drawn over the shown pages. */
  markups?: readonly PdfMarkup[]
  /** Markup layers switched off: their markups are not drawn, picked or kept selected. */
  hiddenMarkupLayerIds?: ReadonlySet<string>
  /**
   * The guide lines shown: picked after the markups, and kept selected while shown. They are drawn
   * by the caller's overlay. Absent: none.
   */
  guideLines?: PickableGuideLines | null
  /**
   * What the Select tool's clicks, hover and marquee skip: Tab still reaches it. Absent or null:
   * nothing.
   */
  pickSkip?: PdfPickSkip | null
  /** A click that hit only skipped items: their groups; absent: no note. */
  onSkippedPick?(groups: PdfPickGroupId[]): void
  /**
   * The Selection options' behaviour switches: Select Multiple and Select group members for clicks,
   * taps and the marquee. Absent: today's behaviour.
   */
  selectionBehaviour?: PdfSelectionBehaviour | null
  /**
   * Markups of `markups` dimmed by the tab's hidden set: drawn grey at about 20 % under the others
   * (`dimmedDrawer`), never picked, hovered or caught by a window. Hidden ones are left out of
   * `markups` by the caller.
   */
  dimmedMarkupIds?: ReadonlySet<string> | null
  /** The dimmed markup under the pointer in the Select tool while none is hovered, or null. */
  onDimmedHover?(markupId: string | null): void
  /**
   * Markups of `markups` the tab's set hides or dims but that draw anyway (Reveal Hidden, new
   * objects of a hidden condition), with their look: they draw and pick as usual, with an overlay
   * over them (`revealedOverlayDrawer`).
   */
  revealedMarkups?: ReadonlyMap<string, RevealedLook> | null
  /**
   * Fade drawing: the PDF content outside a place faded to the paper by `strength` (0 to 1), a mask
   * over the tiles and under the markups (`placeFade.ts`); the other pages fade whole. Null: none.
   */
  fadeDrawing?: PdfPageFade | null
  /**
   * Headers and footers by page (`headerFooterMarkups`): drawn under the markups, dimmed, never
   * picked, snapped to or selected.
   */
  headerFooters?: ReadonlyMap<string, readonly PdfMarkup[]>
  /** Draws each markup (`measurementDrawer(document)`, values live); default PDF-2's. */
  drawMarkup?: MarkupBatchDrawer
  /** The presentation's selection (`pdfSelectionStore`): halos, and what picks write. */
  selection?: PdfSelectionStore | null
  /** The Select tool: hover, click, Tab and marquee pick markups (only with `panMode` off). */
  interactive?: boolean
  /** A markup whose text the inline editor shows (its glyphs are hidden). */
  editingTextId?: string | null
  /**
   * A sketch session runs in this view: the page is washed lightly and the markups more strongly
   * (`PDF_SKETCH_VEIL`), the session's preview drawn above both.
   */
  sketchVeil?: boolean
  /**
   * Focus while active: under the sketch veil, this condition's objects stay at full strength while
   * the other markups fade.
   */
  sketchVeilKeepConditionId?: string | null
  /** A markup kept at full strength under the veil too (a count in item mode, CI6). */
  sketchVeilKeepMarkupId?: string | null
  /** Where the veil reads a measurement's style in force; absent: the markups are not faded. */
  sketchVeilDocument?: Pick<PdfDocument, 'records'>
  /** Only this markup can be hovered, picked or marqueed (a count in item mode, CI6). */
  pickOnlyMarkupId?: string | null
  /** Any click on the page first (`PageInteractionsOptions.onPageClick`). */
  onPageClick?: PageInteractionsOptions['onPageClick']
  /** A click on nothing before it clears (`PageInteractionsOptions.onEmptyClick`). */
  onEmptyClick?: PageInteractionsOptions['onEmptyClick']
  /** Escape before the selection (`PageInteractionsOptions.onEscape`). */
  onEscape?: PageInteractionsOptions['onEscape']
  /** View › Show links: every link's outline, hidden ones too. */
  showLinks?: boolean
  /**
   * The open note popups are shown (View › Show note popups): the Select tool picks a popup's note
   * over every markup. The popups are drawn by `overlays.notePopups`.
   */
  showNotePopups?: boolean
  /** A point on a drawn label picks its markup with the Select tool (`markupLabelTest`). */
  onMarkupLabel?: MarkupLabelTest
  /** Double click on a markup. */
  onMarkupDoubleClick?(markupId: string, pageId: string, modifiers?: { shift: boolean }): void
  /** A click on a markup; returning true takes it (the format painter), so the selection stays. */
  onMarkupClick?(markupId: string, pageId: string): boolean
  /** A marquee over these markups; returning true takes it (Match properties), the selection stays. */
  onMarquee?(markupIds: string[]): boolean
  /** A marquee's rectangle (stack mm) first; true takes it (edges picked). */
  onMarqueeBox?(box: PdfBox, stack: PageStack, additive: boolean): boolean
  /** A plain click on a link follows it; absent: links are selected as markups. */
  onLinkClick?(markupId: string, pageId: string): void
  /** ⌘/Ctrl-click or a middle-click on a link opens it in a new tab. */
  onLinkOpen?(markupId: string, pageId: string): void
  /** The link hovered, or long-pressed on touch, for its preview; with `onLinkClick`. */
  onLinkHover?(report: PdfLinkHoverReport | null): void
  /**
   * Form fields picked after the markups in the Select tool: hover and plain clicks on a widget go
   * to the field layer; absent: fields are not picked.
   */
  formFields?: PageFormFieldPicks | null
  /**
   * A right-click, a long press or the Menu key picks for the context menu and reports the place
   * (PDF context menu plan); absent: none of them is taken (a tool runs, or there is no menu).
   */
  onContext?(at: PdfPageContext): void
  /**
   * False: the right-click reports its place without picking (a sketch session's menu). Default
   * true.
   */
  contextPick?: boolean
  /** Parts drawn above the markups inside the canvas; they read `usePdfPageScene()`. */
  overlays?: PdfPageOverlays
  /**
   * The pipette: while this store has a request, the view runs the mode (crosshair, loupe, clicks
   * sample instead of picking; ⌥/Alt hides the markups). The active pane passes the app's store.
   */
  pipette?: PdfPipetteStore
  /**
   * The sheet shown, tinted while a Two colors overlay is on (`overlayPageTint`): the tiles of
   * `pageIds` drawn as a Lighten, `max(texel, color)`, so the ink takes the color and the paper
   * stays white. Null or absent: as drawn.
   */
  pageTint?: OverlayPageTint | null
  /**
   * How a page looks, in a comparison as on any page. Absent: every page in Original.
   */
  pageAppearanceOf?: (pageId: string) => PdfEffectiveAppearance
  /** Accessible name of the canvas. */
  label?: string
  className?: string
  style?: CSSProperties
}

/**
 * Slots inside the canvas above the markups (PDF-2 brief, P2-g), each in its own group with
 * `PDF_PAGE_OVERLAY_ORDER` as the render order to start from.
 */
export interface PdfPageOverlays {
  /** Open note popups (`PdfNotePopups`), above the markups. */
  notePopups?: ReactNode
  /** The drawing tool's preview (`P2-h`, `P2-i`). */
  tool?: ReactNode
  /** Grips of the selection (`P2-j`). */
  grips?: ReactNode
  /** The inline text editor overlay (`P2-i`). */
  textEditor?: ReactNode
}

/** First render orders of the slots: above every markup (each takes 4 orders after 10). */
export const PDF_PAGE_OVERLAY_ORDER = {
  notePopups: 900_000,
  tool: 1_000_000,
  grips: 1_100_000,
  textEditor: 1_200_000,
} as const

/**
 * Pane colours: the design scene's `sheetEdge`, and its `hover` and `selection`
 * for markup halos (plan decision 19), light and dark.
 */
interface PaneColors {
  pageEdge: string
  hit: string
  currentHit: string
  hover: string
  selection: string
}

/**
 * The pane's flat colour around the pages (the stitched view's cover takes it): the view
 * background's middle colour (`general.viewBackground`, the PDF app's value).
 */
export const usePdfPasteboardColor = () => useViewBackground('pdf').middle

const COLORS: Record<'light' | 'dark', PaneColors> = {
  light: {
    pageEdge: '#9aa3ab',
    hit: '#ffd43b',
    currentHit: '#ff922b',
    hover: '#8ab6f2',
    selection: '#4c8de8',
  },
  dark: {
    pageEdge: '#5b6672',
    hit: '#ffd43b',
    currentHit: '#ff922b',
    hover: '#b3d3ff',
    selection: '#79b4ff',
  },
}

/**
 * Draw order: edge, paper, preview, the previous level's tiles, tiles, the finer tiles kept while
 * the view moves, highlights, then the markups (`MARKUP_LAYER_Z`).
 */
const NO_TILE_JOBS: readonly TileJob[] = Object.freeze([])

const LAYER_Z = {
  edge: 0,
  paper: 1,
  preview: 2,
  fallback: 2.5,
  tile: 3,
  kept: 3.5,
  highlight: 4,
} as const

/**
 * Headers and footers: above the search hits and under the markups. Their text batches take
 * `renderOrder + 5` (one level, text rank), under the markups' first order.
 */
const HEADER_FOOTER_LAYER = { z: LAYER_Z.highlight + 0.5, renderOrder: LAYER_Z.highlight + 0.1 }

const NO_MARKUPS: readonly PdfMarkup[] = []
const NO_FOLDS: readonly PageFoldPlace[] = Object.freeze([])
const NO_SELECTED_IDS: ReadonlySet<string> = new Set()
/** A pipette that never starts (views without one). */
const NO_PIPETTE = createPdfPipetteStore()

const CAMERA_Z = 1000
/** A point the view reveals (`reveal`) stays this many CSS px inside the pane's edge. */
const PDF_REVEAL_MARGIN_PX = 48

const layoutKey = (rotation: PdfViewRotation, arrangement: PageArrangement) =>
  `${rotation}:${arrangement.mode}:${arrangement.coverPage ? 1 : 0}`

export function PdfPageView(props: PdfPageViewProps) {
  const canvasWindow = useCanvasWindow()
  const paneAppearance = props.pageAppearances?.pane
  const colors = useMemo(() => {
    const theme = props.dark ? COLORS.dark : COLORS.light
    return paneAppearance ? { ...theme, ...PAGE_INTERACTION_COLORS[paneAppearance] } : theme
  }, [props.dark, paneAppearance])
  const viewBackground = useViewBackground('pdf')
  const [overlay] = useState(createPageOverlayStore)
  // The page tile HUD (`pageTileHud`): the scene reports its images, the chip below shows them.
  const [tileProgress] = useState<TileProgressStore | null>(() =>
    featureFlag('pageTileHud') ? createTileProgressStore() : null,
  )
  const pipetteStore = props.pipette ?? NO_PIPETTE
  const pipette = usePdfPipette(pipetteStore)
  const [samples] = useState(createPipetteSampleStore)
  const sampler = useRef<PipetteSamplerHandle | null>(null)
  const pipettePointer = useRef<PipettePointer | null>(null)
  const root = useRef<HTMLDivElement | null>(null)
  const pipetteRunning = !!pipette.request
  usePipettePointer(root, pipetteRunning, pipetteStore, sampler, pipettePointer)
  // The page flash: the page a keyboard step reached, for `pageFlashMs` (a new step restarts it).
  const [flash, onFlash] = useBriefMark<string>(PDF_PAGE_VIEW.pageFlashMs)
  const flashText = flash && props.pagePosition ? props.pagePosition(flash.of) : null
  // The locate ring (FN28): the hit's place on screen, for `ringMs` (a new locate restarts it).
  const [ring, onLocated] = useBriefMark<LocateRect>(PDF_LOCATE.ringMs)
  // Synced scrolling: the pane under the pointer or with focus leads; the ghost rows of the shown
  // stack are drawn over the canvas.
  const syncId = props.liveCamera?.id ?? null
  const [ghostScene, setGhostScene] = useState<{ stack: PageStack; size: ViewportSize } | null>(
    null,
  )
  const lead = syncId ? () => pdfViewSync.lead(syncId) : undefined
  return (
    <div
      ref={root}
      onPointerEnter={lead}
      onFocus={lead}
      className={props.className}
      style={{ position: 'relative', width: '100%', height: '100%', ...props.style }}
      data-pdf-page-view=""
      data-page-id={props.view.pageId ?? ''}
      // The workspace's zoom; the scene writes the live one while the view moves (`liveCamera`).
      data-zoom={props.view.camera.zoom.toFixed(4)}
      data-rotation={props.view.rotation}
      data-page-mode={props.view.pageMode}
      data-cover-page={props.view.coverPage ? '1' : '0'}
      data-pipette={pipetteRunning ? (pipette.bare ? 'bare' : 'on') : undefined}
      data-overlay-page-tint={props.pageTint?.color}
      data-pdf-markup-appearance={pipetteRunning ? 'original' : paneAppearance}
    >
      <Canvas
        resize={canvasWindow.resize}
        dpr={canvasWindow.dpr}
        orthographic
        flat
        frameloop="demand"
        camera={{ near: 1, far: CAMERA_Z * 2, position: [0, 0, CAMERA_Z] }}
        gl={{ antialias: true }}
        onCreated={({ gl }) => {
          gl.domElement.tabIndex = 0
          gl.domElement.dataset.pdfPageCanvas = ''
          gl.domElement.setAttribute('aria-label', props.label ?? 'PDF pages')
        }}
        style={{ touchAction: 'none' }}
      >
        <LeanDefaults />
        {/* The view background around the pages (`general.viewBackground`); Classic is flat. */}
        <GradientBackground top={viewBackground.top} bottom={viewBackground.bottom} />
        {/* The pipette reads what is shown, so it must find saved colors there. */}
        <PdfPageAppearanceProvider
          value={
            pipetteRunning && props.pageAppearances
              ? originalPageAppearances()
              : props.pageAppearances
          }
        >
          <PageScene
            {...props}
            root={root}
            colors={colors}
            overlay={overlay}
            pipetteMode={pipetteRunning ? { bare: pipette.bare } : null}
            onFlash={onFlash}
            onLocated={onLocated}
            onGhostScene={setGhostScene}
            tileProgress={tileProgress}
          />
        </PdfPageAppearanceProvider>
        {pipetteRunning && (
          <PipetteSampler pointer={pipettePointer} samples={samples} handle={sampler} />
        )}
      </Canvas>
      {syncId && ghostScene && (
        <SyncGhosts
          presentationId={syncId}
          {...(props.liveCamera ? { cameras: props.liveCamera.cameras } : {})}
          saved={props.view.camera}
          scene={ghostScene}
        />
      )}
      <PageInteractionOverlay store={overlay} />
      {ring && (
        <div
          key={ring.key}
          aria-hidden="true"
          data-pdf-locate-ring=""
          className="pdf-locate-ring"
          style={
            {
              left: ring.of.left,
              top: ring.of.top,
              width: ring.of.width,
              height: ring.of.height,
              '--pdf-locate-color': colors.currentHit,
              '--pdf-locate-start': `${PDF_LOCATE.ringStartPx}px`,
              '--pdf-locate-ms': `${PDF_LOCATE.ringMs}ms`,
            } as CSSProperties
          }
        />
      )}
      {flashText && (
        <div
          key={flash?.key}
          role="status"
          data-testid="pdf-page-flash"
          className="pointer-events-none absolute bottom-6 left-1/2 z-10 -translate-x-1/2 animate-in rounded-2xl border border-foreground/15 bg-popover/70 px-3 py-1.5 text-sm font-medium tabular-nums text-popover-foreground shadow-sm shadow-black/10 backdrop-blur-lg fade-in-0 zoom-in-95 dark:shadow-black/50"
        >
          Page {flashText}
        </div>
      )}
      {pipetteRunning && <PipetteLoupe label={pipette.request!.label} samples={samples} />}
      {tileProgress && <TileProgressHud store={tileProgress} />}
    </div>
  )
}

/** The ghost rows of a synced tab over the canvas (IS12), with the live camera. */
function SyncGhosts(props: {
  presentationId: string
  cameras?: PdfLiveCameras
  saved: PdfCamera
  scene: { stack: PageStack; size: ViewportSize }
}) {
  const camera = usePdfLiveCamera(props.presentationId, props.saved, props.cameras)
  const ghosts = useViewSyncGhosts(props.presentationId)
  return (
    <PageGhosts
      stack={props.scene.stack}
      camera={camera}
      viewport={props.scene.size}
      ghosts={ghosts}
      onShow={(ghost: ViewSyncGhost) => pdfViewSync.show(props.presentationId, ghost)}
    />
  )
}

/**
 * The pipette's pointer while the mode runs, ahead of the canvas's own listeners (capture on the
 * view's root, stopped there): a move reads the pixels on the next frame; a primary press or a
 * finger samples where it is lifted (Shift collects); a right-click cancels. The press keeps the
 * focus where it is (a rich text edit stays open). A middle drag still pans.
 */
function usePipettePointer(
  root: { readonly current: HTMLDivElement | null },
  running: boolean,
  store: PdfPipetteStore,
  sampler: { readonly current: PipetteSamplerHandle | null },
  pointer: { current: PipettePointer | null },
) {
  useEffect(() => {
    const element = root.current
    if (!running || !element) return
    const canvas = element.querySelector('canvas')
    if (!canvas) return
    let pressed: number | null = null
    const at = (event: PointerEvent): PipettePointer => {
      const bounds = canvas.getBoundingClientRect()
      return {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
        touch: event.pointerType === 'touch',
      }
    }
    const swallow = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const down = (event: PointerEvent) => {
      if (event.button === 1) return
      swallow(event)
      if (event.button !== 0) return
      pressed = event.pointerId
      pointer.current = at(event)
      sampler.current?.invalidate()
    }
    const move = (event: PointerEvent) => {
      // A finger shows the loupe only while it is down.
      if (event.pointerType === 'touch' && pressed !== event.pointerId) return
      pointer.current = at(event)
      sampler.current?.invalidate()
      if (pressed === event.pointerId) event.stopPropagation()
    }
    const up = (event: PointerEvent) => {
      if (pressed !== event.pointerId) return
      swallow(event)
      pressed = null
      const sample = sampler.current?.sampleAt(at(event))
      if (event.pointerType === 'touch') pointer.current = null
      if (sample?.hex) store.pick(sample.hex, { collect: event.shiftKey })
    }
    const cancelPress = (event: PointerEvent) => {
      if (pressed !== event.pointerId) return
      pressed = null
      if (event.pointerType === 'touch') pointer.current = null
      sampler.current?.invalidate()
    }
    const leave = (event: PointerEvent) => {
      if (event.target !== canvas || pressed !== null) return
      pointer.current = null
      sampler.current?.invalidate()
    }
    const contextMenu = (event: Event) => {
      swallow(event)
      store.cancel()
    }
    const options = { capture: true }
    element.addEventListener('pointerdown', down, options)
    element.addEventListener('pointermove', move, options)
    element.addEventListener('pointerup', up, options)
    element.addEventListener('pointercancel', cancelPress, options)
    element.addEventListener('pointerleave', leave, options)
    element.addEventListener('mousedown', swallow, options)
    element.addEventListener('click', swallow, options)
    element.addEventListener('dblclick', swallow, options)
    element.addEventListener('contextmenu', contextMenu, options)
    return () => {
      element.removeEventListener('pointerdown', down, options)
      element.removeEventListener('pointermove', move, options)
      element.removeEventListener('pointerup', up, options)
      element.removeEventListener('pointercancel', cancelPress, options)
      element.removeEventListener('pointerleave', leave, options)
      element.removeEventListener('mousedown', swallow, options)
      element.removeEventListener('click', swallow, options)
      element.removeEventListener('dblclick', swallow, options)
      element.removeEventListener('contextmenu', contextMenu, options)
      pointer.current = null
    }
  }, [root, running, store, sampler, pointer])
}

function textTarget(event: KeyboardEvent): boolean {
  return (
    isHTMLElement(event.target) &&
    !!event.target.closest('input,textarea,select,[contenteditable=true],[role=switch]')
  )
}

function PageScene(
  props: PdfPageViewProps & {
    colors: PaneColors
    overlay: ReturnType<typeof createPageOverlayStore>
    /** The pipette runs (no picking, no halos or grips); `bare`: ⌥/Alt hides the markups. */
    pipetteMode: { bare: boolean } | null
    /** The view's element, whose `data-zoom` follows the camera shown. */
    root: { readonly current: HTMLDivElement | null }
    /** Shows the page flash for `pageId`. */
    onFlash: (pageId: string) => void
    /** Shows the locate ring at `rect` (pane px), once the view is at the located hit. */
    onLocated: (rect: LocateRect) => void
    /** The shown stack and pane size while it has ghost rows (IS12), else null. */
    onGhostScene: (scene: { stack: PageStack; size: ViewportSize } | null) => void
    /** Where the page images' progress is reported (the `pageTileHud` flag), else null. */
    tileProgress: TileProgressStore | null
  },
) {
  pageSceneRenders++
  const { camera: threeCamera, gl, size, invalidate } = useThree()
  const { contentOf, colors } = props
  // The camera shown: the live one while the caller keeps it in a store (`liveCamera`). A change
  // with a page, rotation or page mode reaches the scene in two parts, the camera at once and the
  // rest with the caller's next render: until then the scene keeps the camera it showed, so a
  // camera is never shown on (or reported for) a page or layout it does not belong to.
  const awaited = useRef<{ change: PdfPageViewChange; view: PdfPageViewState } | null>(null)
  if (
    awaited.current &&
    (awaited.current.view !== props.view || viewHasChange(props.view, awaited.current.change))
  )
    awaited.current = null
  // The whole layout in the tab's page mode, and what is shown of it: in a paged mode only the
  // row (page or spread) of the current page.
  const arrangement = useMemo<PageArrangement>(
    () => ({ mode: props.view.pageMode, coverPage: props.view.coverPage }),
    [props.view.pageMode, props.view.coverPage],
  )
  const folds = props.folds ?? NO_FOLDS
  // A synced tab's ghost rows (IS12), and a paged follower's window on one (IS14).
  const syncId = props.liveCamera?.id ?? null
  const ghosts = useViewSyncGhosts(syncId)
  const ghostWindow = useViewSyncGhostWindow(syncId)
  const layout = useMemo(
    () =>
      stackPages(
        props.pages,
        props.view.rotation,
        arrangement,
        undefined,
        folds,
        undefined,
        ghosts,
      ),
    [props.pages, props.view.rotation, arrangement, folds, ghosts],
  )
  const paged = isPagedMode(props.view.pageMode)
  const windowPageId = paged
    ? ghostWindow !== null && ghostOf(layout, ghostWindow)
      ? ghostWindow
      : (rowOfPage(layout, props.view.pageId)?.slots[0]?.pageId ?? null)
    : null
  // Keyed by the row's first page, so the window changes with its row only.
  const outline = paged ? (props.stitchOutline ?? null) : null
  const stack = useMemo(
    () => shownStack(layout, windowPageId, outline),
    [layout, windowPageId, outline],
  )

  const cameraId = props.liveCamera?.id ?? null
  const cameras = props.liveCamera?.cameras ?? pdfLiveCameras
  const contentKey = useRef((camera: PdfCamera) =>
    sceneCameraContentKey(stack, camera, size, gl.getPixelRatio()),
  )
  contentKey.current = (camera) => sceneCameraContentKey(stack, camera, size, gl.getPixelRatio())
  const motion = useMemo(() => {
    const win = ownerWindow(gl.domElement)
    return createSceneCameraMotion(
      (cameraId ? cameras.get(cameraId) : undefined) ?? props.view.camera,
      {
        key: (camera) => contentKey.current(camera),
        scheduleRest: (callback, ms) => win.setTimeout(callback, ms),
        cancelRest: (handle) => win.clearTimeout(handle as number),
      },
    )
  }, [cameraId, cameras, gl])
  const motionSnapshot = useSyncExternalStore(motion.subscribe, motion.read, motion.read)
  const shownCamera = useRef(motionSnapshot.camera)
  const camera = awaited.current ? shownCamera.current : motion.readCamera()
  shownCamera.current = camera
  const view = useMemo(
    () => (camera === props.view.camera ? props.view : { ...props.view, camera }),
    [props.view, camera],
  )

  // The camera the next step starts from: the shown one, or one reported and not yet shown.
  const live = useRef(view.camera)
  const shown = useRef(view.camera)
  if (shown.current !== view.camera) live.current = shown.current = view.camera
  // What the pan hook last reported: it counts from the pan it was given, which lags `live` while a
  // change waits for its page, so only its steps are taken (`onPan`).
  const hookPan = useRef(view.camera.pan)
  const hookPanSeen = useRef(view.camera.pan)
  if (hookPanSeen.current.x !== view.camera.pan.x || hookPanSeen.current.y !== view.camera.pan.y)
    hookPanSeen.current = hookPan.current = view.camera.pan
  const latest = useRef({ props, stack, layout, size, ghosts })
  latest.current = { props, stack, layout, size, ghosts }
  // A stitched plan handed over to another sheet: `live` is already in that sheet's place while the
  // page is on its way, so a wheel or a drag in between is kept over that sheet, not the one shown.
  const handing = useRef<{
    pageId: string
    outline: StackOutline
    layout: PageStack | null
  } | null>(null)
  if (handing.current?.pageId === props.view.pageId) handing.current = null
  /**
   * Reports a change. A camera is kept over the shown pages first (`constrainCamera`: in a paged
   * mode the row of the page shown after the change, else every page), unless `onLayout` gives
   * the layout it belongs to (a new rotation or page mode).
   */
  const insetLeft = useRef(0)
  /** What covers the pane's left: a panel, or the toolbar column of a phone on its side. */
  const coveredLeft = () => Math.max(insetLeft.current, sideBarInsetNow())
  /** The outline `pageId` is framed by: the plan shown, or the plan of a page turned to. */
  const outlineFor = (pageId: string | null | undefined) => {
    const { props } = latest.current
    if (!pageId || pageId === props.view.pageId) return props.stitchOutline ?? null
    return props.stitchOutlineOf?.(pageId) ?? null
  }
  const emit = (
    change: PdfPageViewChange,
    onLayout?: PageStack,
    /** The outline to keep it over; default that of the page shown after the change, with no layout. */
    outline?: StackOutline | null,
    /**
     * The camera as given, not kept over the frame: a stitched hand-over, where the outline is the
     * same plan in the next sheet's terms. A camera it allowed before, it still allows; one it did
     * not (Stitch turned on moves nothing) must not be moved now, or the plan jumps under a click.
     */
    asGiven = false,
  ) => {
    // Another zoom (a command, a pinch) ends an eased wheel zoom; a scroll or pan does not.
    if (change.camera && change.camera.zoom !== live.current.zoom && !ease.current?.emitting())
      ease.current?.stop()
    // Any other camera change (a scroll, a pan, a zoom, another locate) ends a locate's fly.
    if (change.camera && !fly.current.emitting) stopFly()
    // A turn to a page leaves a follower's window on a ghost row (IS14).
    const syncId = latest.current.props.liveCamera?.id ?? null
    if (syncId && change.pageId !== undefined) pdfViewSync.setGhostWindow(syncId, null)
    if (change.camera && !asGiven) {
      const { layout, size, props } = latest.current
      const windowId = syncId ? pdfViewSync.ghostWindow(syncId) : null
      const held = change.pageId === undefined ? handing.current : null
      const pages = cameraFrame(
        onLayout ?? held?.layout ?? layout,
        change.pageId ?? held?.pageId ?? windowId ?? props.view.pageId,
        outline !== undefined
          ? outline
          : onLayout
            ? null
            : held
              ? held.outline
              : outlineFor(change.pageId),
      )
      const covered = coveredLeft() / cssPxPerMm(change.camera.zoom)
      const frame = { ...pages, left: pages.left - covered }
      change = {
        ...change,
        camera: constrainCamera(
          frame,
          change.camera,
          size,
          PDF_PAGE_VIEW.fitMarginPx,
          PDF_PAGE_VIEW.topScrollMarginPx,
        ),
      }
    }
    if (change.camera) live.current = change.camera
    if (change.pageId !== undefined) handing.current = null
    const { props: current } = latest.current
    if (current.liveCamera && !viewHasChange(current.view, change))
      awaited.current = { change, view: current.view }
    current.onChange(change)
  }

  // A reload's saved place: the sheet it was on and the distance from that sheet's top, put back
  // before anything reads a page from the camera. Its pan counts over the sheets' real sizes, and
  // the unread ones lie at a stand-in size now, so that pan alone falls on a later sheet.
  const restoring = useRef(cameraId ? pdfPageAnchors.restored(cameraId) : null)
  useLayoutEffect(() => {
    const anchor = restoring.current
    if (!anchor || !cameraId || !(size.width > 0 && size.height > 0)) return
    const slot = layout.byId.get(anchor.pageId)
    const step = pendingAnchorStep(layout.slots.length, !!slot)
    if (step === 'wait') return
    restoring.current = null
    pdfPageAnchors.settle(cameraId)
    if (step === 'apply')
      emit({ camera: anchoredCamera(anchor, slot!.top, live.current), pageId: anchor.pageId })
  })

  // Stitch turned off: the camera comes back over the page, wherever it was on the plan. Turned on,
  // nothing moves.
  const hadOutline = useRef(false)
  const hasOutline = !!props.stitchOutline
  useLayoutEffect(() => {
    if (hadOutline.current && !hasOutline) emit({ camera: live.current })
    hadOutline.current = hasOutline
  }, [hasOutline])

  // The same pages in another order (moved in the Pages section): the pane keeps showing the page
  // it showed, at the same place on it, though that page now lies elsewhere in the stack. The same
  // pages in the same order at other sizes (a project sheet's real size read in place of the
  // placeholder): the current page stays where it was on screen. A wheel ease or a pan drag steps
  // from the camera reported here (`live`, the pan hook's resynced pan), so neither undoes the
  // move. Folds opened or closed: pages join or leave the stack; the line clicked, else the current
  // page, stays where it was on screen (`refoldedCamera`). Ghost rows given or taken (a sync link
  // made or ended, IS12): the current page stays where it was on screen, as for folds.
  const order = useRef({ pages: props.pages, layout, stack, folds, ghosts })
  useLayoutEffect(() => {
    const previous = order.current
    order.current = { pages: props.pages, layout, stack, folds, ghosts }
    if (
      previous.ghosts !== ghosts &&
      previous.pages === props.pages &&
      previous.folds === folds &&
      previous.layout.viewRotation === layout.viewRotation &&
      previous.layout.arrangement.mode === layout.arrangement.mode &&
      previous.layout.arrangement.coverPage === layout.arrangement.coverPage
    ) {
      if (sameSlotGeometry(previous.layout, layout)) return
      const pageId = view.pageId ?? currentPageId(previous.stack, live.current, size)
      const camera = refoldedCamera(previous.layout, layout, live.current, { pageId })
      if (camera !== live.current) emit({ camera }, layout)
      return
    }
    if (
      previous.folds !== folds &&
      previous.layout.viewRotation === layout.viewRotation &&
      previous.layout.arrangement.mode === layout.arrangement.mode &&
      previous.layout.arrangement.coverPage === layout.arrangement.coverPage
    ) {
      if (sameSlotGeometry(previous.layout, layout)) return
      const pageId = view.pageId ?? currentPageId(previous.stack, live.current, size)
      const camera = refoldedCamera(previous.layout, layout, live.current, {
        pageId,
        foldId: props.foldAnchor ?? null,
      })
      const kept =
        pageId !== null && layout.byId.has(pageId) ? pageId : currentPageId(layout, camera, size)
      emit({ camera, ...(kept !== null ? { pageId: kept } : {}) }, layout)
      return
    }
    if (
      previous.pages === props.pages ||
      previous.pages.length !== props.pages.length ||
      previous.layout.viewRotation !== layout.viewRotation ||
      previous.layout.arrangement.mode !== layout.arrangement.mode ||
      previous.layout.arrangement.coverPage !== layout.arrangement.coverPage ||
      !props.pages.every((page) => previous.layout.byId.has(page.id))
    )
      return
    if (props.pages.every((page, index) => page.id === previous.pages[index].id)) {
      if (sameSlotGeometry(previous.layout, layout)) return
      const pageId = view.pageId ?? currentPageId(previous.stack, live.current, size)
      const camera = resizedPagesCamera(previous.layout, layout, live.current, pageId)
      if (camera !== live.current) emit({ camera, ...(pageId !== null ? { pageId } : {}) }, layout)
      return
    }
    const pageId = view.pageId ?? currentPageId(previous.stack, live.current, size)
    if (pageId === null) return
    emit({ camera: relaidCamera(previous.stack, layout, live.current, pageId), pageId }, layout)
  })

  // Camera movement is applied directly. Only a changed page/tile range reaches PageScene's
  // React subscription; tools and the overlay subtree can still read every exact camera.
  const paintCamera = useRef((_next: PdfCamera) => {})
  paintCamera.current = (next) => {
    cameraApplications++
    const camera = threeCamera as typeof threeCamera & { zoom: number }
    camera.position.set(next.pan.x, next.pan.y, CAMERA_Z)
    camera.zoom = cssPxPerMm(next.zoom)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    props.root.current?.setAttribute('data-zoom', next.zoom.toFixed(4))
    // The pan beside it, stack mm (the browser specs read where a point is on screen).
    props.root.current?.setAttribute(
      'data-pan',
      `${next.pan.x.toFixed(3)},${next.pan.y.toFixed(3)}`,
    )
    // The browser diagnostics and DOM controls must follow exact movement even while React keeps
    // the content snapshot. Reading the current stack also covers a rotation or resized page.
    const { stack: shownStack, size: shownSize } = latest.current
    const scale = cssPxPerMm(next.zoom)
    gl.domElement.dataset.pageRects = JSON.stringify(
      pagesInRect(shownStack, visibleRect(next, shownSize)).map((index) => {
        const slot = shownStack.slots[index]
        const px = (value: number) => Math.round(value * 10) / 10
        return {
          index: slot.index,
          left: px(shownSize.width / 2 + (slot.left - next.pan.x) * scale),
          right: px(shownSize.width / 2 + (slot.right - next.pan.x) * scale),
          top: px(shownSize.height / 2 - (slot.top - next.pan.y) * scale),
          bottom: px(shownSize.height / 2 - (slot.bottom - next.pan.y) * scale),
        }
      }),
    )
    invalidate()
  }
  const cameraFrameDispatch = useMemo(() => {
    const win = ownerWindow(gl.domElement)
    return createSceneCameraFrame(
      (callback) => win.requestAnimationFrame(callback),
      (id) => win.cancelAnimationFrame(id),
      (next) => paintCamera.current(next),
    )
  }, [gl])
  const applyLiveCamera = useRef((_next: PdfCamera) => {})
  applyLiveCamera.current = (next) => {
    live.current = shown.current = shownCamera.current = next
    motion.update(next)
    cameraFrameDispatch.update(next)
    if (restoring.current) return
    const { props: current, stack, size } = latest.current
    let shownPage = current.view.pageId
    if (current.view.pageId !== null && !awaited.current) {
      const pageId = currentPageId(stack, next, size, current.view.pageId)
      if (pageId !== null) shownPage = pageId
      if (pageId !== null && pageId !== current.view.pageId) emit({ pageId })
    }
    const shownSlot = shownPage !== null ? stack.byId.get(shownPage) : undefined
    if (cameraId && shownPage !== null && shownSlot)
      pdfPageAnchors.set(cameraId, pageAnchorOf(shownPage, shownSlot.top, next))
  }
  useLayoutEffect(() => {
    if (!awaited.current)
      applyLiveCamera.current((cameraId ? cameras.get(cameraId) : undefined) ?? props.view.camera)
    // Only camera-only motion waits for the frame. This commit may have moved the pages (a project
    // sheet's real size read, folds, a new order) with a camera that keeps them still on screen:
    // the two must reach the same drawn frame, or the sheet jumps away and back for one frame.
    cameraFrameDispatch.flush()
  })
  useLayoutEffect(() => {
    if (!cameraId) return
    return cameras.subscribe(cameraId, () => {
      if (awaited.current) return
      const camera = cameras.get(cameraId)
      if (camera) applyLiveCamera.current(camera)
    })
  }, [cameraId, cameras])
  useLayoutEffect(() => {
    // Three's pointer raycaster reads its camera matrix. Apply the latest pending camera before a
    // hover, press or release can pick, even if it arrives between animation frames. This is a
    // synchronous exception to frame coalescing: pointer correctness cannot wait for the frame.
    const canvas = gl.domElement
    const events = ['pointermove', 'pointerdown', 'pointerup'] as const
    for (const event of events) canvas.addEventListener(event, cameraFrameDispatch.flush, true)
    return () => {
      for (const event of events) canvas.removeEventListener(event, cameraFrameDispatch.flush, true)
      cameraFrameDispatch.dispose()
    }
  }, [cameraFrameDispatch, gl])
  useEffect(() => () => motion.dispose(), [motion])

  // Ctrl/⌘-wheel zooms at the cursor, eased to its target over a few frames (`wheelZoomEaseMs`);
  // further notches move the target. A plain wheel scrolls (both axes; Shift turns it).
  const ease = useRef<ZoomEase | null>(null)
  ease.current ??= createZoomEase({
    canvas: gl.domElement,
    camera: () => live.current,
    size: () => latest.current.size,
    emit: (camera) => emitLatest.current({ camera }),
  })
  // A locate's fly (FN27): its frame while it runs; its own steps do not end it.
  const fly = useRef({ frame: null as number | null, emitting: false })
  const stopFly = () => {
    if (fly.current.frame !== null)
      ownerWindow(gl.domElement).cancelAnimationFrame(fly.current.frame)
    fly.current.frame = null
  }
  useEffect(() => stopFly, [])
  const pageFlip = useRef({
    lastAt: Number.NEGATIVE_INFINITY,
    overflowPx: 0,
    flipped: false,
    moved: false,
  })
  /** A paged mode's turn to the next (1) or previous (-1) row, shown from its top or bottom. */
  const turnRow = (direction: 1 | -1) => {
    const { layout, size, props } = latest.current
    const pageId = steppedPageId(layout, props.view.pageId, direction)
    const slot = pageId !== null ? layout.byId.get(pageId) : undefined
    const row = slot && rowOfPage(layout, slot.pageId)
    // At the first or last row there is nothing to turn to.
    if (!slot || !row || row === rowOfPage(layout, props.view.pageId)) return
    emit({
      camera: goToPageCamera(
        slot,
        live.current,
        size,
        PDF_PAGE_VIEW.fitMarginPx,
        undefined,
        undefined,
        row,
        direction > 0 ? 'top' : 'bottom',
      ),
      pageId: slot.pageId,
    })
  }
  const emitLatest = useRef(emit)
  emitLatest.current = emit
  const turnLatest = useRef(turnRow)
  turnLatest.current = turnRow
  // One finger scrolls the page; the page interactions tell it from a tap.
  const fingerPan = useRef<ReturnType<typeof createTouchPan> | null>(null)
  fingerPan.current ??= createTouchPan({
    canvas: gl.domElement,
    pan: (dx, dy) =>
      panByPx(
        () => live.current,
        (camera) => emitLatest.current({ camera }),
        dx,
        dy,
      ),
    turn: () => {
      const { props } = latest.current
      return isPagedMode(props.view.pageMode) && !props.stitchOutline ? turnLatest.current : null
    },
    doubleTap(at) {
      const { layout, size, props } = latest.current
      const row = rowOfPage(layout, props.view.pageId)
      if (row) ease.current?.to(doubleTapZoom(live.current.zoom, row, size), at)
    },
  })
  useEffect(() => () => fingerPan.current?.stop(), [])
  useEffect(() => {
    const source = gl.domElement.parentElement ?? gl.domElement
    const navigation = pdfWheelTelemetry()
    const wheel = (event: WheelEvent) => {
      // Inspection cards scroll independently; the canvas capture listener must leave their
      // wheel's default action intact before it reaches the card's ScrollArea.
      if (isElement(event.target) && event.target.closest('[data-pdf-inspect-card]')) return
      const bounds = gl.domElement.getBoundingClientRect()
      if (event.ctrlKey || event.metaKey) {
        // Taken here, before the pan and zoom hook's listener (which keeps pinch zoom).
        event.preventDefault()
        event.stopPropagation()
        navigation.note('navigate.zoom')
        const from = ease.current?.target() ?? live.current.zoom
        const target = clampPdfZoom(wheelZoom(from, event.deltaY))
        navigation.zoomed(target)
        const at = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          const camera = live.current
          emit({
            camera: zoomAbout(camera, target, screenToStack(camera, latest.current.size, at)),
          })
          return
        }
        ease.current?.to(target, at)
        return
      }
      event.preventDefault()
      navigation.note('navigate.scroll')
      const { stack, size, props } = latest.current
      const { dx, dy } = wheelScrollPx(event, size.height)
      const camera = live.current
      const scale = cssPxPerMm(camera.zoom)
      const pan = { x: camera.pan.x + dx / scale, y: camera.pan.y - dy / scale }
      const row = stack.rows[0]
      // A stitched plan scrolls as one: its edge turns no page.
      if (!isPagedMode(props.view.pageMode) || !row || dy === 0 || props.stitchOutline) {
        emit({ camera: { zoom: camera.zoom, pan } })
        return
      }
      // A paged mode (Bluebeam): the shown page or spread scrolls until its edge is the fit margin
      // inside the pane; a further scroll past the edge turns to the next or previous one, shown
      // from its top or bottom edge. A wheel gesture (a pause ends one) that scrolled the page
      // stops at the edge; only a gesture that starts there turns, once, and the rest of it does
      // not scroll the page turned to.
      const flip = continueFlipGesture(pageFlip.current, event.timeStamp)
      const scroll = pagedScroll(
        row,
        camera,
        size,
        PDF_PAGE_VIEW.fitMarginPx,
        flip.flipped ? 0 : dy,
        PDF_PAGE_VIEW.topScrollMarginPx,
      )
      if (Math.abs((scroll.y - camera.pan.y) * scale) > 0.5) flip.moved = true
      emit({ camera: { zoom: camera.zoom, pan: { x: pan.x, y: scroll.y } } })
      if (Math.abs(scroll.overflowPx) < 0.5 || flip.flipped || flip.moved) {
        flip.overflowPx = 0
        return
      }
      if (Math.sign(scroll.overflowPx) !== Math.sign(flip.overflowPx)) flip.overflowPx = 0
      flip.overflowPx += scroll.overflowPx
      if (Math.abs(flip.overflowPx) < PDF_PAGE_VIEW.pageFlipWheelPx) return
      const direction = flip.overflowPx > 0 ? 1 : -1
      flip.flipped = true
      flip.overflowPx = 0
      turnRow(direction)
    }
    // Before the pan and zoom hook's own listener on the same element.
    source.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => {
      source.removeEventListener('wheel', wheel, { capture: true })
      ease.current?.stop()
      navigation.end()
    }
  }, [gl])

  useOrthoPanZoom({
    zoom: view.camera.zoom,
    // A pinch (the Ctrl/⌘-wheel is taken above).
    onZoom(zoom) {
      emit({ camera: { zoom, pan: live.current.pan } })
    },
    onZoomAt(zoom, client) {
      const bounds = gl.domElement.getBoundingClientRect()
      const camera = live.current
      const at = { x: client.x - bounds.left, y: client.y - bounds.top }
      emit({ camera: zoomAbout(camera, zoom, screenToStack(camera, latest.current.size, at)) })
    },
    pan: view.camera.pan,
    onPan(pan) {
      const step = { x: pan.x - hookPan.current.x, y: pan.y - hookPan.current.y }
      hookPan.current = pan
      const { zoom, pan: from } = live.current
      emit({ camera: { zoom, pan: { x: from.x + step.x, y: from.y + step.y } } })
    },
    clampZoom: clampPdfZoom,
    panMode: props.panMode ?? true,
    enabled: true,
    // The plain wheel was taken above.
    onOrdinaryWheel: () => true,
  })

  // The controller works on the latest props, layout and pane size. Go to page, fit and the steps
  // frame the page's row: the page, or its spread in the side-by-side modes.
  const pendingLayout = useRef<string | null>(null)
  const controller = useMemo<PdfPageViewController>(() => {
    const margin = PDF_PAGE_VIEW.fitMarginPx
    const current = (): PageSlot | undefined => {
      const { props, stack, layout } = latest.current
      const id = props.view.pageId ?? currentPageId(stack, live.current, latest.current.size)
      return (id !== null ? layout.byId.get(id) : undefined) ?? layout.slots[0]
    }
    const frameOf = (slot: PageSlot): StackFrame => {
      const { layout } = latest.current
      const outline = outlineFor(slot.pageId)
      return outline
        ? cameraFrame(layout, slot.pageId, outline)
        : (rowOfPage(layout, slot.pageId) ?? slot)
    }
    const goTo = (pageId: string | null, pointMm?: PdfPoint, placement?: PdfGoToPlacement) => {
      const { layout, size } = latest.current
      const slot = pageId !== null ? layout.byId.get(pageId) : undefined
      if (!slot) return
      emit({
        camera: goToPageCamera(slot, live.current, size, margin, pointMm, placement, frameOf(slot)),
        pageId: slot.pageId,
      })
    }
    const step = (pageId: string | null, options: PdfPageStepOptions | undefined) => {
      goTo(pageId)
      if (options?.flash && pageId !== null) latest.current.props.onFlash(pageId)
    }
    const relayout = (rotation: PdfViewRotation, next: PageArrangement) => {
      const { props, stack, layout } = latest.current
      const nextLayout = stackPages(
        props.pages,
        rotation,
        next,
        undefined,
        props.folds,
        undefined,
        latest.current.ghosts,
      )
      const pageId = props.view.pageId ?? currentPageId(stack, live.current, latest.current.size)
      pendingLayout.current = layoutKey(rotation, next)
      // A stitched plan turned stays a stitched plan; another page mode has none.
      const outline = next.mode === layout.arrangement.mode ? (props.stitchOutline ?? null) : null
      const camera = relaidCamera(stack, nextLayout, live.current, pageId, !!outline)
      const change: PdfPageViewChange = { camera }
      if (rotation !== layout.viewRotation) change.rotation = rotation
      if (next.mode !== props.view.pageMode) change.pageMode = next.mode
      if (next.coverPage !== props.view.coverPage) change.coverPage = next.coverPage
      if (pageId !== null) change.pageId = pageId
      emit(change, nextLayout, outline)
    }
    return {
      goToPage: goTo,
      stepPage(by, options) {
        step(steppedPageId(latest.current.layout, current()?.pageId ?? null, by), options)
      },
      firstPage(options) {
        step(latest.current.layout.slots[0]?.pageId ?? null, options)
      },
      lastPage(options) {
        step(latest.current.layout.slots.at(-1)?.pageId ?? null, options)
      },
      reveal(pageId, pointMm) {
        const slot = latest.current.layout.byId.get(pageId)
        if (!slot) return
        const camera = live.current
        const { width, height } = latest.current.size
        const at = stackToScreen(camera, latest.current.size, pageToStack(slot, pointMm))
        const edge = Math.min(PDF_REVEAL_MARGIN_PX, width / 4, height / 4)
        const over = (value: number, size: number) =>
          value < edge ? value - edge : value > size - edge ? value - (size - edge) : 0
        const dx = over(at.x, width)
        const dy = over(at.y, height)
        if (!dx && !dy) return
        const scale = cssPxPerMm(camera.zoom)
        emit({
          camera: {
            zoom: camera.zoom,
            pan: { x: camera.pan.x + dx / scale, y: camera.pan.y - dy / scale },
          },
        })
      },
      scrollBy(share) {
        const camera = live.current
        const dy = (share * latest.current.size.height) / cssPxPerMm(camera.zoom)
        const pan = { x: camera.pan.x, y: camera.pan.y - dy }
        emit({ camera: { zoom: camera.zoom, pan } })
      },
      fitPage() {
        const slot = current()
        if (slot)
          emit({
            camera: fitPageCamera(frameOf(slot), latest.current.size, margin, coveredLeft()),
            pageId: slot.pageId,
          })
      },
      showTyping(pageId, atMm, { widthMm, minPxPerMm }) {
        const slot = latest.current.layout.byId.get(pageId)
        if (!slot) return null
        return showCameraForNow(
          () => live.current,
          (camera) => emit({ camera }),
          (shown) =>
            typingCamera(shown, latest.current.size, pageToStack(slot, atMm), widthMm, minPxPerMm),
        )
      },
      fitBox(pageId, boxMm, options) {
        const slot = latest.current.layout.byId.get(pageId)
        if (!slot) return
        const inset = coveredLeft()
        const fitted = fitPageBoxCamera(slot, boxMm, latest.current.size, margin, inset)
        const max = options?.maxPxPerMm
        const camera =
          max && cssPxPerMm(fitted.zoom) > max
            ? cappedBoxCamera(fitted, cssPxPerMm(fitted.zoom), max, inset)
            : fitted
        emit({ camera, pageId })
      },
      setInsetLeft(px) {
        insetLeft.current = px
      },
      locate(pageId, boxMm) {
        const { layout, size, props } = latest.current
        const slot = layout.byId.get(pageId)
        if (!slot) return
        stopFly()
        const centre = { x: (boxMm.minX + boxMm.maxX) / 2, y: (boxMm.minY + boxMm.maxY) / 2 }
        const target = constrainCamera(
          cameraFrame(layout, pageId),
          goToPageCamera(slot, live.current, size, margin, centre, 'centre', frameOf(slot)),
          size,
          margin,
          PDF_PAGE_VIEW.topScrollMarginPx,
        )
        const win = ownerWindow(gl.domElement)
        const reduced = !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        // A paged mode shows one row: a hit on another is jumped to (FN27).
        const otherRow =
          isPagedMode(layout.arrangement.mode) &&
          rowOfPage(layout, pageId) !== rowOfPage(layout, props.view.pageId)
        const plan = reduced || otherRow ? null : flyPlan(live.current, target, size)
        const ring = () => {
          const shown = latest.current.layout.byId.get(pageId)
          if (shown)
            latest.current.props.onLocated(
              locateRect(live.current, latest.current.size, pageBoxToStack(shown, boxMm)),
            )
        }
        if (!plan) {
          emit({ camera: target, pageId })
          ring()
          return
        }
        const start = performance.now()
        const step = () => {
          const t = (performance.now() - start) / PDF_LOCATE.flyMs
          fly.current.emitting = true
          emit(t >= 1 ? { camera: plan.to, pageId } : { camera: flyCamera(plan, t) })
          fly.current.emitting = false
          if (t < 1) {
            fly.current.frame = win.requestAnimationFrame(step)
            return
          }
          fly.current.frame = null
          ring()
        }
        fly.current.frame = win.requestAnimationFrame(step)
      },
      fitWidth() {
        const slot = current()
        if (slot)
          emit({
            camera: fitWidthCamera(frameOf(slot), latest.current.size, margin, coveredLeft()),
            pageId: slot.pageId,
          })
      },
      rotateView(rotation) {
        const { layout } = latest.current
        if (rotation === layout.viewRotation) return
        relayout(rotation, layout.arrangement)
      },
      zoomTo(zoom) {
        emit({ camera: { zoom: clampPdfZoom(zoom), pan: live.current.pan } })
      },
      handingOver: () => handing.current !== null,
      handOver(to) {
        const { props, layout, stack, size } = latest.current
        const shown = props.view.pageId ?? currentPageId(stack, live.current, size)
        const from = shown !== null ? layout.byId.get(shown) : undefined
        const target = layout.byId.get(to.pageId)
        if (!from || !target) return null
        const viewRotation = layout.viewRotation
        const { rotation } = handoverRotation(
          from,
          {
            rotation: normalizeRotation(target.rotation - viewRotation),
            pageSize: target.pageSize,
          },
          to,
        )
        const nextLayout =
          rotation === viewRotation
            ? null
            : stackPages(
                props.pages,
                rotation,
                layout.arrangement,
                undefined,
                props.folds,
                undefined,
                latest.current.ghosts,
              )
        const onto = nextLayout?.byId.get(to.pageId) ?? target
        const camera = handoverCamera(from, onto, live.current, to, to.anchor)
        const change: PdfPageViewChange = { camera, pageId: to.pageId }
        if (nextLayout) {
          change.rotation = rotation
          pendingLayout.current = layoutKey(rotation, layout.arrangement)
        }
        // A zoom under way goes on across the sheets, in the next sheet's terms.
        ease.current?.rescale(to.scale)
        ease.current?.within(() => emit(change, nextLayout ?? undefined, to.outline, true))
        handing.current = { pageId: to.pageId, outline: to.outline, layout: nextLayout }
        return rotation
      },
      setPageMode(mode, coverPage) {
        const { layout } = latest.current
        if (mode === layout.arrangement.mode && coverPage === layout.arrangement.coverPage) return
        relayout(layout.viewRotation, { mode, coverPage })
      },
    }
  }, [])
  useImperativeHandle(props.controllerRef, () => controller, [controller])

  // Synced scrolling: the pane's geometry for the sync controller, and a follow applied through
  // `emit`, so it is kept over the pages as any camera change is and reaches the workspace as the
  // pane's own would.
  useLayoutEffect(() => {
    if (!syncId) return
    pdfViewSync.setPane(syncId, {
      layout,
      size,
      pageId: view.pageId,
      get ghostWindow() {
        return pdfViewSync.ghostWindow(syncId)
      },
      apply(follow) {
        pdfViewSync.setGhostWindow(syncId, follow.ghostWindow)
        emit({
          camera: follow.camera,
          ...(follow.pageId !== undefined ? { pageId: follow.pageId } : {}),
        })
      },
    })
  })
  useEffect(() => {
    if (!syncId) return
    return () => pdfViewSync.setPane(syncId, null)
  }, [syncId])
  const ghostsShown = !!stack.ghosts?.length
  useLayoutEffect(() => {
    props.onGhostScene(ghostsShown ? { stack, size } : null)
  }, [ghostsShown, stack, size])

  // A rotation or page mode changed by the caller (not through the controller) keeps the current
  // page and the point at the pane's centre too.
  const cameraStack = useRef<PageStack>(stack)
  useLayoutEffect(() => {
    const previous = cameraStack.current
    cameraStack.current = stack
    const key = layoutKey(layout.viewRotation, layout.arrangement)
    if (layoutKey(previous.viewRotation, previous.arrangement) === key) return
    if (pendingLayout.current !== key) {
      const pageId = latest.current.props.view.pageId ?? currentPageId(previous, live.current, size)
      emit(
        {
          camera: relaidCamera(previous, layout, live.current, pageId),
          ...(pageId !== null ? { pageId } : {}),
        },
        layout,
      )
    }
    pendingLayout.current = null
  }, [stack, layout])

  // First showing: fit the first page's width (its spread's in the side-by-side modes). Afterwards
  // the middle page is the current page. When the one page shown before is gone (a project's "No
  // sheets" stand-in replaced by its first sheets), it is a first showing again; a page deleted or
  // replaced among others is not (a reissue keeps the place).
  const hasPages = stack.slots.length > 0
  const sized = size.width > 0 && size.height > 0
  const pagesBefore = useRef<ReadonlySet<string> | null>(null)
  useLayoutEffect(() => {
    if (!hasPages || !sized) return
    const ids = new Set(layout.slots.map((slot) => slot.pageId))
    const before = pagesBefore.current
    pagesBefore.current = ids
    if (restoring.current) return
    const replaced =
      view.pageId !== null && !ids.has(view.pageId) && before?.size === 1 && before.has(view.pageId)
    if (view.pageId === null || replaced) {
      const first = layout.slots[0]
      emit({
        camera: fitWidthCamera(
          rowOfPage(layout, first.pageId) ?? first,
          size,
          PDF_PAGE_VIEW.fitMarginPx,
          coveredLeft(),
        ),
        pageId: first.pageId,
      })
      return
    }
    // The live camera: a relaid or resized layout's camera is emitted above and not shown yet.
    const id = currentPageId(stack, live.current, size, view.pageId)
    if (id !== null && id !== view.pageId) emit({ pageId: id })
  }, [hasPages, sized, stack, layout, view.camera, view.pageId])

  // Page Up/Down, Home and End (⌘ ↑ and ↓ on a Mac keyboard, which has neither) in the active pane,
  // while the PDF app is shown (the router keeps it mounted and hidden after leaving its routes).
  // The plain arrows step pages from the app, after the nudge (`PdfApp`'s `arrowPage`).
  const appShown = useAppShown()
  const active = (props.active ?? false) && appShown
  useEffect(() => {
    if (!active) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey) return
      if (textTarget(event) || ownerDocument(event).querySelector('[role=dialog]')) return
      const flash = { flash: true }
      const meta = event.metaKey
      if (!meta && event.key === 'PageDown') controller.stepPage(1, flash)
      else if (!meta && event.key === 'PageUp') controller.stepPage(-1, flash)
      else if (meta ? event.key === 'ArrowUp' : event.key === 'Home') controller.firstPage(flash)
      else if (meta ? event.key === 'ArrowDown' : event.key === 'End') controller.lastPage(flash)
      else return
      event.preventDefault()
    }
    return listenAppWindows('window', 'keydown', keyDown)
  }, [active, controller])

  // Tiles: a resolution level, the wanted images held in the reader's cache. A finer level waits
  // until the view rests (every camera change restarts the wait), so a zoom in does not draw tiles
  // for the zooms it passes; a coarser one is taken at once, as the finer tiles would only grow in
  // number while the view widens. While the view moves, tiles are asked at pixel ratio 1, and the
  // tiles of the last rest stay over them (`keepLevel`).
  const zoom = view.camera.zoom
  const moving = motionSnapshot.moving
  const pixelRatio = gl.getPixelRatio()
  const wantedLevel = tileLevel(zoom, pixelRatio)
  const [level, setLevel] = useState(wantedLevel)
  const nextLevel = nextTileLevel(level, zoom, pixelRatio, moving)
  if (nextLevel !== level) setLevel(nextLevel)
  const restedLevel = useRef(level)
  if (!moving) restedLevel.current = level
  const keepLevel = keptTileLevel(restedLevel.current, level, wantedLevel, moving)
  // The level whose tiles last covered the view, and the one kept under a new level's tiles until
  // they are drawn (`fallbackLevel`), so a change of level never shows the low-resolution image.
  const completeLevel = useRef<number | null>(null)
  const [fallbackLevel, setFallbackLevel] = useState<number | null>(null)
  const [shownLevel, setShownLevel] = useState(level)
  if (shownLevel !== level) {
    setShownLevel(level)
    if (completeLevel.current !== null && completeLevel.current !== fallbackLevel)
      setFallbackLevel(completeLevel.current)
  }
  // The readers the laid-out pages are drawn from (one for a single PDF).
  const readers = useMemo(() => {
    const found = new Set<PdfReader>()
    for (const slot of stack.slots) {
      const reader = contentOf(slot.pageId)?.reader
      if (reader) found.add(reader)
    }
    return [...found]
  }, [stack, contentOf])
  // Form values: a page's images are keyed by its form revision, so a changed value draws only the
  // pages with that field's widgets anew.
  const formRevision = usePdfContentFormRevisions(readers)
  const { hiddenOf } = props
  // The one tile cache of every view and file (Seam 2), keyed by file and page.
  const cache = pageTileCache()
  const [drawnCount, redraw] = useReducer((n: number) => n + 1, 0)
  // The kept tiles are those drawn: while there are any, the schedule follows the cache
  // (`keptDrawn`, read in `isReady` so the memo depends on it).
  const keptDrawn = keepLevel === null ? 0 : drawnCount
  // A project sheet's low-resolution image is its stored picture (`storedPreviewEdge`; a sheet
  // without one draws the usual low-resolution image, which is kept), at the zoom's power of two
  // (`sheetPreviewPxPerMm`).
  const [previewsKnown, previewsLearned] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeSheetPreviews(previewsLearned), [])
  const shownPxPerMm = cssPxPerMm(view.camera.zoom) * (moving ? 1 : pixelRatio)
  const previewLevel = 2 ** Math.floor(Math.log2(Math.max(shownPxPerMm, 1e-6)))
  const previewPxPerMm = useCallback(
    (slot: PageSlot, content: PageContent) =>
      isSheetFile(content)
        ? sheetPreviewPxPerMm(
            slot.pageSize,
            storedPreviewEdge(content.fileKey, content.sourceIndex),
            previewLevel,
          )
        : PREVIEW_PX_PER_MM,
    // `previewsKnown`: a picture's size learned.
    [previewsKnown, previewLevel],
  )
  // While the view moves, a page's tiles wait until it has been in view `tileDwellMs`: a page
  // scrolled past shows its low-resolution image only (perf/sheet-parse-once).
  const inView = useRef(new Map<string, number>())
  const [dwellTick, dwelled] = useReducer((n: number) => n + 1, 0)
  const dwell = useMemo(() => {
    const now = performance.now()
    const rect = visibleRect(view.camera, size)
    const ids = new Set(pagesInRect(stack, rect).map((index) => stack.slots[index].pageId))
    for (const id of [...inView.current.keys()]) if (!ids.has(id)) inView.current.delete(id)
    for (const id of ids) if (!inView.current.has(id)) inView.current.set(id, now)
    if (!moving) return { allowed: null as Set<string> | null, waitMs: 0 }
    const allowed = new Set<string>()
    let waitMs = 0
    for (const id of ids) {
      const left = PDF_PAGE_VIEW.tileDwellMs - (now - inView.current.get(id)!)
      if (left <= 0) allowed.add(id)
      else waitMs = Math.max(waitMs, left)
    }
    return { allowed: allowed.size === ids.size ? null : allowed, waitMs }
  }, [stack, view.camera, size, moving, dwellTick])
  useEffect(() => {
    if (!dwell.waitMs) return
    const timer = setTimeout(dwelled, dwell.waitMs + 1)
    return () => clearTimeout(timer)
  }, [dwell])
  const tilesKey = dwell.allowed ? [...dwell.allowed].sort().join(' ') : '*'
  // While the view moves, which visible pages' low-resolution images are drawn (the schedule leaves
  // out the tiles of those that show enough, `movingNeedPxPerMm`): a key that changes only with
  // them, not with every image the cache draws (which would draw the schedule again and again).
  const drawnPreviews = moving
    ? [...inView.current.keys()]
        .filter((id) => {
          const slot = stack.byId.get(id)
          const content = slot ? contentOf(id) : null
          if (!slot || !content) return false
          const job = previewJob(
            slot,
            content,
            view.layerVisibility,
            formRevision,
            previewPxPerMm(slot, content),
            hiddenOf,
          )
          return cache.state(job.key).status === 'ready'
        })
        .sort()
        .join(' ')
    : ''
  const schedule = useMemo(
    () =>
      scheduleTiles({
        stack,
        camera: view.camera,
        viewport: size,
        level,
        fallbackLevel,
        keepLevel,
        isReady: (key) => keptDrawn >= 0 && cache.state(key).status === 'ready',
        contentOf,
        layerVisibility: view.layerVisibility,
        formRevision,
        ...(hiddenOf ? { hiddenOf } : {}),
        ...(dwell.allowed ? { tilesFor: (id: string) => dwell.allowed!.has(id) } : {}),
        ...(moving ? { movingNeedPxPerMm: cssPxPerMm(view.camera.zoom) } : {}),
        previewPxPerMm,
      }),
    // `dwell` by the pages it allows (`tilesKey`).
    [
      tilesKey,
      moving,
      drawnPreviews,
      previewPxPerMm,
      stack,
      view.camera,
      size,
      level,
      fallbackLevel,
      keepLevel,
      keptDrawn,
      cache,
      contentOf,
      view.layerVisibility,
      formRevision,
      hiddenOf,
    ],
  )
  const client = useMemo(() => cache.client() ?? null, [cache])
  useEffect(() => () => client?.dispose(), [client])
  const isReady = (job: TileJob) => cache.state(job.key).status === 'ready'
  const complete = schedule.jobs.length > 0 && schedule.jobs.every(isReady)
  // The images of a page drawn before its form values changed, or its low-resolution image at
  // another resolution (`previewFallback`), kept until the new ones are drawn (as the previous
  // level's tiles are).
  const [formStale, setFormStale] = useState<readonly TileJob[]>(NO_TILE_JOBS)
  const previousJobs = useRef(schedule.jobs)
  if (previousJobs.current !== schedule.jobs) {
    const earlier = [...previousJobs.current, ...formStale]
    const stale = [
      ...formFallback(earlier, schedule.jobs),
      ...previewFallback(earlier, schedule.jobs),
    ].filter(isReady)
    previousJobs.current = schedule.jobs
    if (stale.length > 0 || formStale.length > 0) setFormStale(stale)
  }
  // A kept low-resolution image lies over the page's new one: it goes once that is drawn.
  const previewDrawn = new Set(
    schedule.jobs.filter((job) => job.kind === 'preview' && isReady(job)).map((job) => job.pageId),
  )
  // The previous level's tiles still in the cache: drawn, and held so they stay while drawn; never
  // asked for. Once the wanted images are all drawn the fallback is let go.
  const fallback = complete
    ? []
    : [...schedule.fallback, ...formStale].filter(
        (job) => isReady(job) && !(job.kind === 'preview' && previewDrawn.has(job.pageId)),
      )
  const fallbackKey = fallback.map((job) => job.key).join(' ')
  useEffect(() => {
    if (!complete) return
    if (level !== null) completeLevel.current = level
    if (fallbackLevel !== null) setFallbackLevel(null)
    setFormStale((stale) => (stale.length > 0 ? NO_TILE_JOBS : stale))
  }, [complete, level, fallbackLevel])
  // Hidden, only the low-resolution page images stay held: no tile is drawn, and the tiles let go
  // stay cached until the hidden app trims them (`PdfSession.trimPageTiles`).
  useEffect(() => {
    if (!appShown) {
      client?.hold(schedule.jobs.filter((job) => job.kind === 'preview'))
      return
    }
    const extra = [...fallback, ...schedule.kept]
    client?.hold(extra.length > 0 ? [...schedule.jobs, ...extra] : schedule.jobs)
  }, [client, schedule, fallbackKey, appShown])
  // The cache is shared by every tile and document. A thumbnail/other pane becoming ready must
  // not reconcile this scene; only a texture currently displayed or wanted can change it.
  const watchedImages = useRef({ jobs: NO_TILE_JOBS, ready: '' })
  const readyImagesKey = (jobs: readonly TileJob[]) =>
    jobs
      .map((job) => {
        const state = cache.state(job.key)
        return state.status === 'ready' ? `${job.key}:${state.texture.uuid}` : ''
      })
      .join('|')
  const watchedJobs = [...schedule.jobs, ...fallback, ...schedule.kept]
  watchedImages.current = { jobs: watchedJobs, ready: readyImagesKey(watchedJobs) }
  useEffect(
    () =>
      cache.subscribe(() => {
        const watched = watchedImages.current
        const ready = readyImagesKey(watched.jobs)
        if (ready === watched.ready) return
        watched.ready = ready
        redraw()
        invalidate()
      }),
    [cache, invalidate],
  )
  useEffect(() => {
    invalidate()
  })
  // Telemetry on the canvas for specs and budgets: images ready of those wanted, whether the view
  // is complete (the zoom's tile level settled and every image drawn), the images' bytes and the
  // time they took to draw.
  useEffect(() => {
    const ready = schedule.jobs.filter((job) => cache.state(job.key).status === 'ready').length
    gl.domElement.dataset.tiles = `${ready}/${schedule.jobs.length}`
    const done = !moving && level === wantedLevel && ready === schedule.jobs.length && ready > 0
    gl.domElement.dataset.tilesDone = done ? '1' : '0'
    // The same on the view's element for specs (`expectRendered`): `ready` once the view is
    // complete, `drawing` while tiles are still wanted or the view moves.
    props.root.current?.setAttribute('data-render-state', done ? 'ready' : 'drawing')
    // The bytes of the images of the files of the pages drawn (one budget holds every file's).
    const fileKeys = schedule.pages.flatMap(
      (index) => contentOf(stack.slots[index].pageId)?.fileKey ?? [],
    )
    gl.domElement.dataset.tileBytes = String(fileKeys.length ? pageTileBytes(fileKeys) : 0)
    // pdf.js's time for the drawings so far, ms, the drawings (a region cut into tiles is one) and
    // the images cut from them.
    const drawn = pageTileDrawStats(readers)
    gl.domElement.dataset.tileDraw = `${Math.round(drawn.drawMs)}/${drawn.images}/${drawn.tiles}`
    // The drawn pages in pane CSS px (origin top-left), for specs of the page modes.
    const scale = cssPxPerMm(view.camera.zoom)
    const px = (x: number, y: number) => ({
      x: Math.round((size.width / 2 + (x - view.camera.pan.x) * scale) * 10) / 10,
      y: Math.round((size.height / 2 - (y - view.camera.pan.y) * scale) * 10) / 10,
    })
    gl.domElement.dataset.pageRects = JSON.stringify(
      schedule.pages
        .map((index) => stack.slots[index])
        .map((slot) => {
          const a = px(slot.left, slot.top)
          const b = px(slot.right, slot.bottom)
          return { index: slot.index, left: a.x, top: a.y, right: b.x, bottom: b.y }
        })
        .filter((r) => r.right > 0 && r.left < size.width && r.bottom > 0 && r.top < size.height),
    )
  })

  // Markups: grouped by page for drawing and picking; the selection keeps only drawn markups.
  const markups = props.markups ?? NO_MARKUPS
  const hiddenLayers = props.hiddenMarkupLayerIds
  // Dimmed markups draw in a layer of their own and are never picked.
  const dimmedIds = props.dimmedMarkupIds?.size ? props.dimmedMarkupIds : null
  const split = useMemo(() => {
    if (!dimmedIds) return { shown: markups, dimmed: NO_MARKUPS }
    const shown: PdfMarkup[] = []
    const dimmed: PdfMarkup[] = []
    for (const markup of markups) (dimmedIds.has(markup.id) ? dimmed : shown).push(markup)
    return { shown, dimmed }
  }, [markups, dimmedIds])
  const byPage = useMemo(() => markupsByPage(split.shown), [split.shown])
  const dimmedByPage = useMemo(
    () => (split.dimmed.length ? markupsByPage(split.dimmed) : null),
    [split.dimmed],
  )
  const guideLines = props.guideLines ?? null
  const pickSkip = props.pickSkip ?? null
  const notePopups = !!props.showNotePopups
  const onLabel = props.onMarkupLabel
  const pickOnlyMarkupId = props.pickOnlyMarkupId ?? null
  const selectionStore = props.selection ?? null
  const pickable = useMemo(
    () =>
      pickOnlyMarkupId
        ? { byPage: onlyMarkup(byPage, pickOnlyMarkupId), hiddenLayerIds: hiddenLayers }
        : {
            byPage,
            hiddenLayerIds: hiddenLayers,
            guideLines,
            skip: pickSkip,
            notePopups,
            selected: selectionStore,
            ...(onLabel ? { onLabel } : {}),
          },
    [
      byPage,
      hiddenLayers,
      guideLines,
      pickSkip,
      notePopups,
      onLabel,
      pickOnlyMarkupId,
      selectionStore,
    ],
  )
  const dimmedPickable = useMemo(
    () => (dimmedByPage ? { byPage: dimmedByPage, hiddenLayerIds: hiddenLayers } : null),
    [dimmedByPage, hiddenLayers],
  )
  const drawDimmed = dimmedDrawer(props.drawMarkup ?? drawMarkupBatch)
  // Revealed markups: drawn and picked with the others, an overlay per look over them.
  const revealed = props.revealedMarkups?.size ? props.revealedMarkups : null
  const revealedByPage = useMemo(() => {
    if (!revealed) return null
    const byLook = new Map<RevealedLook, PdfMarkup[]>()
    for (const markup of split.shown) {
      const look = revealed.get(markup.id)
      if (!look) continue
      const list = byLook.get(look)
      if (list) list.push(markup)
      else byLook.set(look, [markup])
    }
    return [...byLook].map(([look, list]) => ({ look, byPage: markupsByPage(list) }))
  }, [split.shown, revealed])
  const selection = usePdfSelection(selectionStore)
  useEffect(() => {
    if (!selectionStore) return
    const shown = new Set(
      markups.filter((m) => !hiddenLayers?.has(m.layerId)).map((markup) => markup.id),
    )
    // Shown guide lines stay selected.
    if (guideLines)
      for (const list of guideLines.byPage.values()) for (const g of list) shown.add(g.id)
    selectionStore.dispatch({ type: 'retain', exists: (id) => shown.has(id) })
  }, [selectionStore, markups, hiddenLayers, guideLines])
  const selectedIds = useMemo(() => new Set(selection.ids), [selection.ids])
  // A sketch session's veil (A4): every markup faded (the session draws its own above them).
  const sketchVeil = !!props.sketchVeil
  const veilKeepConditionId = props.sketchVeilKeepConditionId ?? null
  const veilKeepMarkupId = props.sketchVeilKeepMarkupId ?? null
  const veilDocument = props.sketchVeilDocument
  const veiledByPage = useMemo(
    () =>
      sketchVeil && veilDocument
        ? fadedByPage(veilDocument, byPage, veilKeepConditionId, veilKeepMarkupId)
        : null,
    [sketchVeil, veilDocument, byPage, veilKeepConditionId, veilKeepMarkupId],
  )
  useEffect(() => {
    // For the browser specs: whether the sketch veil is drawn.
    if (sketchVeil) gl.domElement.dataset.sketchVeil = 'on'
    else delete gl.domElement.dataset.sketchVeil
    invalidate()
  }, [gl, sketchVeil, invalidate])
  // Edit group: the group's markups are drawn over a veil that dims everything else.
  const editGroupId = selection.editGroupId ?? null
  const editedByPage = useMemo(() => {
    if (!editGroupId || !selectionStore) return null
    const split = new Map<string, { members: PdfMarkup[]; others: PdfMarkup[] }>()
    for (const [pageId, list] of byPage) {
      const members: PdfMarkup[] = []
      const others: PdfMarkup[] = []
      for (const markup of list)
        (selectionStore.inEditedGroup(markup.id) ? members : others).push(markup)
      if (members.length) split.set(pageId, { members, others })
    }
    return split
  }, [editGroupId, selectionStore, byPage])
  const latestView = useRef({ stack, size, pickable })
  latestView.current = { stack, size, pickable }
  // The dimmed markup under the pointer (its tooltip says why, HI9) while nothing pickable is.
  const latestDimmed = useRef({ dimmedPickable, onDimmedHover: props.onDimmedHover })
  latestDimmed.current = { dimmedPickable, onDimmedHover: props.onDimmedHover }
  const dimmedHover =
    !!dimmedPickable &&
    !!props.onDimmedHover &&
    !!(props.interactive ?? false) &&
    !(props.panMode ?? true) &&
    !props.pipetteMode
  useEffect(() => {
    if (!dimmedHover) return
    const canvas = gl.domElement
    let last: string | null = null
    const report = (id: string | null) => {
      if (id === last) return
      last = id
      latestDimmed.current.onDimmedHover?.(id)
    }
    const move = (event: PointerEvent) => {
      const { dimmedPickable: dimmed } = latestDimmed.current
      if (!dimmed || event.buttons) return report(null)
      const bounds = canvas.getBoundingClientRect()
      const { stack: shown, size: viewport } = latestView.current
      const point = screenToStack(live.current, viewport, {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      })
      const hit = markupCandidatesAt(shown, dimmed, point, 1 / cssPxPerMm(live.current.zoom))[0]
      report(hit?.itemId ?? null)
    }
    const leave = () => report(null)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    return () => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      report(null)
    }
  }, [gl, dimmedHover])
  const { overlay } = props
  const showMarquee = useCallback(
    (rect: PaneRect | null) => overlay.set({ marquee: rect }),
    [overlay],
  )
  usePageInteractions({
    canvas: gl.domElement,
    enabled:
      !!selectionStore &&
      (props.interactive ?? false) &&
      !(props.panMode ?? true) &&
      !props.pipetteMode,
    active,
    view: () => ({ ...latestView.current, camera: live.current }),
    selection: selectionStore,
    overlay: props.overlay,
    onMarkupDoubleClick: props.onMarkupDoubleClick,
    onMarkupClick: props.onMarkupClick,
    onMarquee: props.onMarquee,
    onMarqueeBox: props.onMarqueeBox,
    ...(props.onPageClick ? { onPageClick: props.onPageClick } : {}),
    ...(props.onEmptyClick ? { onEmptyClick: props.onEmptyClick } : {}),
    ...(props.onEscape ? { onEscape: props.onEscape } : {}),
    onLinkClick: props.onLinkClick,
    ...(props.onLinkClick && props.onLinkOpen ? { onLinkOpen: props.onLinkOpen } : {}),
    ...(props.onLinkClick && props.onLinkHover ? { onLinkHover: props.onLinkHover } : {}),
    fields: props.formFields ?? null,
    ...(props.onSkippedPick ? { onSkippedPick: props.onSkippedPick } : {}),
    behaviour: props.selectionBehaviour ?? null,
    ...(fingerPan.current && { touchPan: fingerPan.current }),
    invalidate,
  })
  usePageContextPick({
    canvas: gl.domElement,
    enabled: !!selectionStore && !!props.onContext,
    active,
    view: () => ({ ...latestView.current, camera: live.current }),
    selection: selectionStore,
    overlay: props.overlay,
    onContext: props.onContext,
    pick: props.contextPick ?? true,
    // A link's menu without selecting it, where a click on it follows it (the Select tool).
    links: !!props.onLinkClick && (props.interactive ?? false) && !(props.panMode ?? true),
    ...(props.onLinkClick && props.onLinkHover ? { onLinkHover: props.onLinkHover } : {}),
    invalidate,
  })
  useEffect(() => {
    gl.domElement.dataset.selectedMarkups = selection.ids.join(' ')
  }, [gl, selection.ids])
  // Fade drawing's page and strength, for tests: the mask itself is a mesh.
  const fadeTag = props.fadeDrawing
    ? `${props.fadeDrawing.pageId} ${Math.round(props.fadeDrawing.strength * 100)}`
    : null
  useEffect(() => {
    if (fadeTag) gl.domElement.dataset.fadeDrawing = fadeTag
    else delete gl.domElement.dataset.fadeDrawing
  }, [gl, fadeTag])

  const ready = (job: TileJob): Texture | null => {
    const state = cache?.state(job.key)
    return state?.status === 'ready' ? state.texture : null
  }
  // The sheet shown's tint: a uniform per tile, so a change draws a frame, no compile.
  const pageTint = props.pageTint ?? null
  const tintOf = (pageId: string) => (pageTint?.pageIds.has(pageId) ? pageTint.color : null)
  // The page's look, off while the pipette reads the pixels shown; loaded pages change by uniforms.
  const { pageAppearanceOf } = props
  const pipetteRunning = !!props.pipetteMode
  const pageModeOf = (pageId: string): PageToneMode =>
    pageToneWhileSampling(pageAppearanceOf?.(pageId) ?? 'original', pipetteRunning)
  const photoRequests: PagePhotoRequest[] = []
  for (const index of schedule.pages) {
    const { pageId } = stack.slots[index]
    const mode = pageModeOf(pageId)
    const content = mode === 'original' ? null : contentOf(pageId)
    if (!content) continue
    const job = schedule.jobs.find((each) => each.kind === 'preview' && each.pageId === pageId)
    const image = job && (ready(job)?.image as PreviewImage | undefined)
    photoRequests.push({
      pageId,
      mode,
      reader: content.reader,
      sourceIndex: content.sourceIndex,
      layerKey: layerVisibilityKey(view.layerVisibility),
      preview: job && image ? { image, rotation: job.rotation } : null,
    })
  }
  const [, photosChanged] = useReducer((n: number) => n + 1, 0)
  const pageToneOf = usePagePhotos(photoRequests, () => {
    photosChanged()
    invalidate()
  })
  // For the browser specs: each shown page's look, whether it holds at the paper, and its photos.
  const pageToneTag = pageAppearanceOf
    ? schedule.pages
        .map((index) => {
          const { pageId } = stack.slots[index]
          const tone = pageToneOf(pageId)
          return `${pageId}=${pageModeOf(pageId)}/${tone.held ? 'held' : 'shown'}/${tone.photos.length}`
        })
        .join(' ')
    : null
  useEffect(() => {
    if (pageToneTag === null) delete gl.domElement.dataset.pageTone
    else gl.domElement.dataset.pageTone = pageToneTag
  }, [gl, pageToneTag])
  // The page tile HUD (`pageTileHud`): the same counts as `data-tiles`, with what is shown under
  // and over the wanted images, the pages that show paper only, and the drawing pool's work.
  const { tileProgress } = props
  useEffect(() => {
    if (!tileProgress) return
    const readyCount = (jobs: readonly TileJob[]) => jobs.filter(isReady).length
    const tiles = schedule.jobs.filter((job) => job.kind === 'tile')
    const ready = readyCount(schedule.jobs)
    const shown = new Set(
      [...schedule.jobs, ...fallback, ...schedule.kept]
        .filter((job) => isReady(job) && !pageToneOf(job.pageId).held)
        .map((job) => job.pageId),
    )
    const blankPages = schedule.pages.filter(
      (index) => !shown.has(stack.slots[index].pageId),
    ).length
    const pool = appDrawingPool()
    const poolStats = pool.available() ? pool.stats() : null
    tileProgress.report({
      total: schedule.jobs.length,
      ready,
      tilesTotal: tiles.length,
      tilesReady: readyCount(tiles),
      fallbackShown: fallback.length,
      keptShown: schedule.kept.length,
      blankPages,
      pages: schedule.pages.length,
      level,
      wantedLevel,
      fallbackLevel,
      keepLevel,
      moving,
      done: !moving && level === wantedLevel && ready === schedule.jobs.length && ready > 0,
      pool: poolStats
        ? { running: poolStats.running, queued: poolStats.queued, slots: pool.slots() }
        : null,
      draw: pageTileDrawStats(readers),
    })
  })
  const pageImage = (job: TileJob, z: number) => {
    const texture = ready(job)
    const tone = pageToneOf(job.pageId)
    if (!texture || tone.held) return null
    return (
      <Rect
        key={job.key}
        box={job.rect}
        z={z}
        map={texture}
        tint={tintOf(job.pageId)}
        inkAlpha={!!tintOf(job.pageId) && pageModeOf(job.pageId) === 'dark'}
        tone={{
          mode: pageModeOf(job.pageId),
          photos: tone.photos,
          white: tone.white,
          slot: stack.byId.get(job.pageId) ?? null,
          rotation: job.rotation,
        }}
      />
    )
  }
  const edgeMm = 1 / cssPxPerMm(view.camera.zoom)
  const shownPages = new Set(schedule.pages.map((index) => stack.slots[index].pageId))
  return (
    <>
      {schedule.pages.map((index) => {
        const slot = stack.slots[index]
        return (
          <group key={slot.pageId}>
            <Rect
              box={{
                minX: slot.left - edgeMm,
                maxX: slot.right + edgeMm,
                minY: slot.bottom - edgeMm,
                maxY: slot.top + edgeMm,
              }}
              z={LAYER_Z.edge}
              color={colors.pageEdge}
            />
            <Rect
              box={{ minX: slot.left, maxX: slot.right, minY: slot.bottom, maxY: slot.top }}
              z={LAYER_Z.paper}
              color={pagePaperColor(pageModeOf(slot.pageId))}
            />
          </group>
        )
      })}
      {fallback.map((job) => pageImage(job, LAYER_Z.fallback))}
      {schedule.jobs.map((job) =>
        pageImage(job, job.kind === 'preview' ? LAYER_Z.preview : LAYER_Z.tile),
      )}
      {schedule.kept.map((job) => pageImage(job, LAYER_Z.kept))}
      {stack.slots.map((slot) =>
        tintOf(slot.pageId) && pageModeOf(slot.pageId) === 'dark' ? (
          <FrameAlphaRestore key={`alpha:${slot.pageId}`} slot={slot} />
        ) : null,
      )}
      {props.highlights?.map((highlight, index) => {
        const slot = stack.byId.get(highlight.pageId)
        if (!slot || !shownPages.has(slot.pageId)) return null
        if ('quads' in highlight)
          return (
            <Quads
              key={index}
              slot={slot}
              quads={highlight.quads}
              z={LAYER_Z.highlight}
              color={colors.selection}
              opacity={TEXT_SELECTION_OPACITY}
            />
          )
        return (
          <Rect
            // Highlights have no id of their own; their order is the caller's.
            key={index}
            box={pageBoxToStack(slot, highlight.box)}
            z={LAYER_Z.highlight}
            color={
              highlight.flash
                ? colors.selection
                : highlight.current
                  ? colors.currentHit
                  : colors.hit
            }
            opacity={
              highlight.flash ? PDF_LINKS.arrivalFlashOpacity : highlight.current ? 0.5 : 0.35
            }
          />
        )
      })}
      {props.headerFooters &&
        schedule.pages.map((index) => {
          const slot = stack.slots[index]
          const list = props.headerFooters?.get(slot.pageId)
          if (!list?.length) return null
          return (
            <MarkupLayer
              key={`header-footer:${slot.pageId}`}
              slot={slot}
              markups={list}
              colors={colors}
              z={HEADER_FOOTER_LAYER.z}
              renderOrder={HEADER_FOOTER_LAYER.renderOrder}
              drawMarkup={drawHeaderFooter}
            />
          )
        })}
      {props.fadeDrawing &&
        schedule.pages.map((index) => {
          const slot = stack.slots[index]
          const fade = props.fadeDrawing!
          return slot.pageId === fade.pageId ? (
            <FadeMask
              key={`fade:${slot.pageId}`}
              slot={slot}
              loops={fade.loops}
              opacity={fade.strength}
              color={pagePaperColor(pageModeOf(slot.pageId))}
            />
          ) : (
            <Rect
              key={`fade:${slot.pageId}`}
              box={{ minX: slot.left, maxX: slot.right, minY: slot.bottom, maxY: slot.top }}
              z={FADE_LAYER.z}
              renderOrder={FADE_LAYER.renderOrder}
              color={pagePaperColor(pageModeOf(slot.pageId))}
              opacity={fade.strength}
            />
          )
        })}
      {sketchVeil &&
        schedule.pages.map((index) => {
          const slot = stack.slots[index]
          return (
            <Rect
              key={`sketch-veil:${slot.pageId}`}
              box={{ minX: slot.left, maxX: slot.right, minY: slot.bottom, maxY: slot.top }}
              z={SKETCH_VEIL_LAYER.z}
              renderOrder={SKETCH_VEIL_LAYER.renderOrder}
              color={sketchVeilColor(pageModeOf(slot.pageId), props.dark)}
              opacity={PDF_SKETCH_VEIL.page}
            />
          )
        })}
      {dimmedByPage &&
        !props.pipetteMode?.bare &&
        schedule.pages.map((index) => {
          const slot = stack.slots[index]
          const list = dimmedByPage.get(slot.pageId)
          if (!list) return null
          return (
            <MarkupLayer
              key={`dimmed:${slot.pageId}`}
              slot={slot}
              markups={list}
              hiddenLayerIds={hiddenLayers}
              colors={colors}
              z={DIMMED_LAYER.z}
              renderOrder={DIMMED_LAYER.renderOrder}
              drawMarkup={drawDimmed}
            />
          )
        })}
      {split.shown.length > 0 &&
        !props.pipetteMode?.bare &&
        schedule.pages.map((index) => {
          const slot = stack.slots[index]
          const pageMarkups = (veiledByPage ?? byPage).get(slot.pageId)
          if (!pageMarkups) return null
          const layer = (key: string, list: readonly PdfMarkup[], focus = false) => (
            <MarkupLayer
              key={key}
              slot={slot}
              markups={list}
              hiddenLayerIds={hiddenLayers}
              // The pipette samples the markups' own colors, not their halos.
              hoveredId={props.pipetteMode ? null : selection.hoveredId}
              hoveredStringIds={props.pipetteMode ? null : selection.hoveredStringIds}
              selectedIds={props.pipetteMode ? NO_SELECTED_IDS : selectedIds}
              editingTextId={props.editingTextId}
              colors={colors}
              showLinks={!!props.showLinks}
              {...(focus ? { z: EDIT_GROUP.z + 0.1, renderOrder: EDIT_GROUP.renderOrder + 1 } : {})}
              {...(props.drawMarkup ? { drawMarkup: props.drawMarkup } : {})}
            />
          )
          const edited = editedByPage?.get(slot.pageId)
          if (!edited) return layer(`markups:${slot.pageId}`, pageMarkups)
          return (
            <group key={`markups:${slot.pageId}`}>
              {layer('others', edited.others)}
              <Rect
                box={{ minX: slot.left, maxX: slot.right, minY: slot.bottom, maxY: slot.top }}
                z={EDIT_GROUP.z}
                renderOrder={EDIT_GROUP.renderOrder}
                color={pagePaperColor(pageModeOf(slot.pageId))}
                opacity={EDIT_GROUP.veilOpacity}
              />
              {layer('members', edited.members, true)}
            </group>
          )
        })}
      {revealedByPage &&
        !props.pipetteMode &&
        revealedByPage.flatMap(({ look, byPage: lookByPage }) =>
          schedule.pages.map((index) => {
            const slot = stack.slots[index]
            const list = lookByPage.get(slot.pageId)
            if (!list) return null
            return (
              <MarkupLayer
                key={`revealed:${look}:${slot.pageId}`}
                slot={slot}
                markups={list}
                hiddenLayerIds={hiddenLayers}
                colors={colors}
                z={REVEALED_LAYER.z}
                renderOrder={REVEALED_LAYER.renderOrder}
                drawMarkup={revealedOverlayDrawer(props.drawMarkup ?? drawMarkupBatch, look)}
              />
            )
          }),
        )}
      {props.overlays && (
        <PdfPageSceneProvider
          canvas={gl.domElement}
          stack={stack}
          camera={view.camera}
          liveCamera={motion}
          size={size}
          invalidate={invalidate}
          showMarquee={showMarquee}
        >
          <group name="pdf-overlay:note-popups">
            {!props.pipetteMode?.bare && props.overlays.notePopups}
          </group>
          <group name="pdf-overlay:tool">{props.overlays.tool}</group>
          <group name="pdf-overlay:grips">{!props.pipetteMode && props.overlays.grips}</group>
          <group name="pdf-overlay:text-editor">{props.overlays.textEditor}</group>
        </PdfPageSceneProvider>
      )}
    </>
  )
}

/**
 * Dimmed markups: under the other markups, above the sketch veil (whose order is
 * `MARKUP_LAYER_RENDER_ORDER - 0.5`).
 */
const DIMMED_LAYER = {
  z: MARKUP_LAYER_Z - 0.05,
  renderOrder: MARKUP_LAYER_RENDER_ORDER - 0.25,
} as const

/**
 * The overlay over revealed markups: above the markups, under an edit group's veil.
 */
const REVEALED_LAYER = {
  z: MARKUP_LAYER_Z + 0.4,
  renderOrder: MARKUP_LAYER_RENDER_ORDER + 2_000,
} as const

/**
 * Fade drawing's mask: over the page, its highlights and its headers and footers, under the sketch
 * veil and every markup.
 */
const FADE_LAYER = {
  z: LAYER_Z.highlight + 0.6,
  renderOrder: MARKUP_LAYER_RENDER_ORDER - 0.75,
} as const

/**
 * The part of a page outside a place in the paper colour (Fade drawing): one mesh built when the
 * place or the page's slot changes, never on a camera move, so panning draws no new tile.
 */
function FadeMask(props: {
  slot: PageSlot
  loops: readonly (readonly Point2[])[]
  opacity: number
  /** The paper the faded drawing goes to (the page's own rectangle). */
  color: string
}) {
  const { slot, loops } = props
  const geometry = useMemo(() => {
    const triangles = placeFadeTriangles(slot.pageSize, loops)
    const positions = new Float32Array(triangles.length * 9)
    triangles.forEach((triangle, t) =>
      triangle.forEach((point, i) => {
        const at = pageToStack(slot, point)
        positions[t * 9 + i * 3] = at.x
        positions[t * 9 + i * 3 + 1] = at.y
      }),
    )
    const built = new BufferGeometry()
    built.setAttribute('position', new BufferAttribute(positions, 3))
    return built
  }, [slot, loops])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh
      geometry={geometry}
      position={[0, 0, FADE_LAYER.z]}
      renderOrder={FADE_LAYER.renderOrder}
      frustumCulled={false}
      raycast={() => {}}
      name="pdf-fade-drawing"
    >
      <meshBasicMaterial
        color={props.color}
        transparent
        opacity={props.opacity}
        side={DoubleSide}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}

/**
 * A sketch session's page veil (A4): over the page, its highlights and its headers and footers,
 * under every markup (whose first order is `MARKUP_LAYER_RENDER_ORDER`).
 */
const SKETCH_VEIL_LAYER = {
  z: LAYER_Z.highlight + 0.75,
  renderOrder: MARKUP_LAYER_RENDER_ORDER - 0.5,
} as const

/** `byPage` with only the markup `id` (a view that picks one markup, CI6). */
function onlyMarkup(
  byPage: ReadonlyMap<string, readonly PdfMarkup[]>,
  id: string,
): Map<string, readonly PdfMarkup[]> {
  const out = new Map<string, readonly PdfMarkup[]>()
  for (const [pageId, list] of byPage) {
    const kept = list.filter((markup) => markup.id === id)
    if (kept.length) out.set(pageId, kept)
  }
  return out
}

/**
 * The markups by page drawn at `1 - PDF_SKETCH_VEIL.markups` of their opacity (A4), but those of
 * `keepConditionId` (Focus) and the markup `keepMarkupId` (a count's item mode, CI6), kept at full
 * strength.
 */
function fadedByPage(
  document: Pick<PdfDocument, 'records'>,
  byPage: ReadonlyMap<string, readonly PdfMarkup[]>,
  keepConditionId: string | null,
  keepMarkupId: string | null,
): Map<string, readonly PdfMarkup[]> {
  const keep = 1 - PDF_SKETCH_VEIL.markups
  const out = new Map<string, readonly PdfMarkup[]>()
  for (const [pageId, list] of byPage)
    out.set(
      pageId,
      list.map((markup) =>
        markup.id === keepMarkupId ||
        (keepConditionId && 'typeId' in markup && markup.typeId === keepConditionId)
          ? markup
          : fadedMarkup(document, markup, keep),
      ),
    )
  return out
}

/**
 * Edit group's veil: over the page and its other markups, under the group's markups (above the
 * markup batches' orders, below the scale regions' `MARKUP_LAYER_RENDER_ORDER + 5_000`).
 */
const EDIT_GROUP = {
  z: MARKUP_LAYER_Z + 0.5,
  renderOrder: MARKUP_LAYER_RENDER_ORDER + 3_000,
  veilOpacity: 0.6,
} as const

/** Opacity of a text selection's quads over the page (the selection color, light and dark). */
const TEXT_SELECTION_OPACITY = 0.35

/** Quads of a page (page mm) as one translucent mesh in stack mm. */
function Quads(props: {
  slot: PageSlot
  quads: readonly PdfQuad[]
  z: number
  color: string
  opacity: number
}) {
  const { slot, quads } = props
  const geometry = useMemo(() => {
    const built = new BufferGeometry()
    built.setAttribute('position', new BufferAttribute(pageQuadsToStackTriangles(slot, quads), 3))
    return built
  }, [slot, quads])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh
      geometry={geometry}
      position={[0, 0, props.z]}
      renderOrder={props.z}
      frustumCulled={false}
      raycast={() => {}}
    >
      <meshBasicMaterial
        color={props.color}
        transparent
        opacity={props.opacity}
        side={DoubleSide}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}

/** An axis-aligned rectangle in stack mm, flat colour or a texture. */
function Rect(props: {
  box: PdfBox
  z: number
  color?: string
  map?: Texture
  /**
   * A textured rectangle's Lighten tint (`withPageTint`); null: as drawn. Every textured rectangle
   * carries the patch (black leaves it as drawn), so a tint turned on or off changes a uniform
   * only.
   */
  tint?: string | null
  /** Writes the page's ink into the frame's alpha (`withPageCompare`): a uniform, as the tint is. */
  inkAlpha?: boolean
  /**
   * A textured rectangle's page tone (`withPageTone`). Every textured rectangle carries the patch,
   * so a change of mode or photos changes uniforms only. Absent: Original.
   */
  tone?: {
    mode: PageToneMode
    photos: readonly PagePhoto[]
    white: Rgb
    /** The page it lies on; null: no photos are left out. */
    slot: PageSlot | null
    /** The rotation it was drawn with. */
    rotation: PdfRotation
  }
  opacity?: number
  /** Default `z`. */
  renderOrder?: number
}) {
  const { box } = props
  const transparent = props.opacity !== undefined
  const textured = !!props.map
  const [tint] = useState(() => ({ value: new Color(0, 0, 0) }))
  tint.value.set(props.tint ?? 0x000000)
  const invalidate = useThree((state) => state.invalidate)
  const tintKey = props.tint ?? null
  const [inkAlpha] = useState(() => ({
    on: { value: 0 },
    paper: { value: new Float32Array(3) },
    ink: { value: new Float32Array(3) },
  }))
  inkAlpha.on.value = props.inkAlpha ? 1 : 0
  if (props.inkAlpha && props.tint) {
    const shown = pageCompareColors(props.tint)
    inkAlpha.paper.value.set(shown.paper)
    inkAlpha.ink.value.set(shown.ink)
  }
  const [tone] = useState(createRectTone)
  const { uniforms } = tone
  const shownTone = props.tone
  const toneMode = pageToneModeValue(shownTone?.mode ?? 'original')
  const tonePhotos = shownTone?.slot ? shownTone.photos : NO_PHOTOS
  const toneRotation = shownTone?.rotation ?? 0
  const toneWhite = shownTone?.white ?? NO_WHITE
  uniforms[PAGE_TONE_UNIFORMS.mode].value = toneMode
  uniforms[PAGE_TONE_UNIFORMS.white].value.set(toneWhite)
  const frame = shownTone?.slot ? tileFrame(box, shownTone.slot) : null
  useMemo(() => {
    uniforms[PAGE_TONE_UNIFORMS.photoCount].value = frame
      ? writeTilePhotos(tone.arrays, tonePhotos, frame, toneRotation)
      : 0
    // By the frame's numbers: it is made again every render.
  }, [tone, tonePhotos, toneRotation, frame?.x0, frame?.y0, frame?.dx, frame?.dy])
  useEffect(() => {
    if (textured) invalidate()
  }, [textured, tintKey, inkAlpha.on.value, toneMode, tonePhotos, toneWhite, invalidate])
  return (
    <mesh
      position={[(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, props.z]}
      scale={[box.maxX - box.minX, box.maxY - box.minY, 1]}
      renderOrder={props.renderOrder ?? props.z}
      raycast={() => {}}
    >
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        color={props.color ?? '#ffffff'}
        map={props.map ?? null}
        transparent={transparent}
        opacity={props.opacity ?? 1}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
        {...(textured
          ? {
              onBeforeCompile: (shader: {
                uniforms: Record<string, unknown>
                fragmentShader: string
              }) => {
                shader.uniforms[PAGE_TINT_UNIFORM] = tint
                shader.uniforms[PAGE_INK_ALPHA_UNIFORM] = inkAlpha.on
                shader.uniforms[PAGE_COMPARE_PAPER_UNIFORM] = inkAlpha.paper
                shader.uniforms[PAGE_COMPARE_INK_UNIFORM] = inkAlpha.ink
                Object.assign(shader.uniforms, uniforms)
                shader.fragmentShader = withPageTone(
                  withPageCompare(withPageTint(shader.fragmentShader)),
                )
              },
              customProgramCacheKey: pageImageProgramKey,
            }
          : {})}
      />
    </mesh>
  )
}

/** One program for every page image, tint and tone, whatever the mode or the photos. */
const pageImageProgramKey = () =>
  `${PAGE_TINT_PROGRAM_KEY}+${PAGE_COMPARE_PROGRAM_KEY}+${PAGE_TONE_PROGRAM_KEY}`

/** The frame's alpha over a page, back to 1 once a comparison on Dark has read it (`overlay-blend`). */
function FrameAlphaRestore({ slot }: { slot: PageSlot }) {
  return (
    <mesh
      position={[(slot.left + slot.right) / 2, (slot.bottom + slot.top) / 2, 0]}
      scale={[slot.right - slot.left, slot.top - slot.bottom, 1]}
      renderOrder={OVERLAY_ALPHA_RESTORE_ORDER}
      frustumCulled={false}
      raycast={() => {}}
    >
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        transparent
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
        blending={CustomBlending}
        {...OVERLAY_ALPHA_RESTORE_BLEND}
      />
    </mesh>
  )
}

const NO_PHOTOS: readonly PagePhoto[] = []
const NO_WHITE: Rgb = [1, 1, 1]

/** A textured rectangle's tone uniforms, and the arrays they hold. */
function createRectTone() {
  const arrays = createTilePhotoArrays()
  return { arrays, uniforms: createPageToneUniforms(arrays) }
}
