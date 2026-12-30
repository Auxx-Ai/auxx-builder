/**
 * One tab's page view with its markups (PDF-2 brief, P2-m): `PdfPageView` with the presentation's
 * selection (P2-g), the running drawing tool's pointer, preview and badges (P2-h, P2-i), the grips
 * and drag of the Select tool and the Move, Copy, Rotate and Scale overlay (P2-j), and the text
 * tools' inline editor. The tool itself is hosted by `PdfApp` (one tool for the app, run in the
 * active pane); this pane draws it and feeds it the canvas's pointer.
 *
 * Tools and the page view's modes:
 * - Select: picks, Tab, marquee and grips (`interactive`, `panMode` off);
 * - a count in item mode: the Select tool on that count's items alone, the rest of the drawing
 *   under the veil (`countItems`);
 * - Pan: a primary drag pans (`panMode`);
 * - a drawing tool or Select text (active pane only): its pointer claims primary presses; markups
 *   are not picked, hovered or gripped;
 * - Move, Copy, Rotate or Scale: the Select mode, with the modify overlay claiming presses once the
 *   tool has its members; drawing tools and Pan wait (the app disables them).
 *
 * Measurements drawn with their live values (`measurementDrawer`), scale regions
 * (`PdfScaleRegions`) shown while a measure tool runs, while one is selected or with View › Show
 * scale regions, the tab's content snapping for grips and modify tools, count point and Continue
 * grips, and the markup an Edit sketch session edits left out of the drawing.
 *
 * Form fields (`FORM-e`): in the Select tool the source's fields are picked after the markups and
 * filled in place by the field layer (`PdfFormLayer`), drawn over the canvas.
 *
 * The context menu (PDF context menu plan): the pane is the menu's trigger, its content the app's.
 * It opens in Select and in Pan; while a tool, a modify tool, the format painter or an inline text
 * edit runs, a right-click on the canvas opens nothing, and a text being edited keeps the
 * browser's own menu.
 */
import type { PdfLinkHoverReport } from '../interaction/link-hover'
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { PageContentOf } from '../store/types'
import { ContextMenu, ContextMenuTrigger } from '../../ui/components/context-menu'
import type { MeasurementContext } from '../../ui/measurement-field'
import { useContextMenuGate } from '../../ui/lib/context-menu-gate'
import { listenElement } from '../../ui/lib/listen-element'
import type { ToolCursor } from '../../ui/tool-cursor'
import type { PdfCountPointTarget } from '../commands/count-points'
import { PdfCountItemMode } from '../edit/count-item-mode'
import { PdfMarkupGrips, type PdfMarkupGripsProps } from '../edit/markup-grips'
import {
  clickedCountItems,
  countItemAtStack,
  countItemEscape,
  countItemsInBox,
  countItemUnder,
  marqueedCountItems,
  type PdfCountMarkup,
} from '../interaction/count-items'
import { PdfMarkupModifyBadges } from '../edit/modify-badges'
import { PdfMarkupModifyOverlay } from '../edit/modify-overlay'
import { paneNoDrawMarkupIds } from '../edit/modify-session'
import { markupMoveShowsBadges } from '../edit/move-badges'
import { PdfDimensionTextOverlay } from '../edit/dimension-text-overlay'
import { PdfSelectedAreaBadges } from '../edit/selected-area-badges'
import { PdfSimplifyPreviewOverlay, usePdfSimplifyPreview } from '../edit/simplify-preview'
import { foldOverlayItems, PdfFoldOverlay } from '../edit/fold-overlay'
import { takesLabelButton } from '../edit/label-button'
import { pdfModifyStore, usePdfModifyState } from '../edit/modify-store'
import { documentForm, documentFormValues } from '../forms/document-form'
import { useFormLinks } from '../forms/use-form-links'
import { usePageCoordinateGrid } from './use-page-coordinate-grid'
import { PdfFormProposalOverlay, type PdfFormProposalOverlayProps } from '../forms/form-proposals'
import type { PdfFormValue } from '../model/form'
import { fillButtonAction, type PdfFormButtonRunner, runFormButtonAction } from '../forms/buttons'
import type { PdfFormFieldIndex } from '../forms/field-cache'
import { PdfFormTabOrderBadges } from '../forms/tab-order-badges'
import { pdfFormFocusStore } from '../forms/form-focus'
import { PDF_FORM_ENCRYPTED_NOTICE } from '../forms/form-notices'
import {
  createPdfFormSceneStore,
  type PdfFormActions,
  PdfFormLayer,
  PdfFormSceneBridge,
  pdfFormFieldPicks,
} from '../forms/form-layer'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfPageContext } from '../interaction/page-context-pick'
import { DrawingToolBridge } from './drawing-tool-bridge'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { pdfPipetteStore, usePdfPipette } from '../interaction/pipette'
import { pdfSelectionStore, usePdfSelection } from '../interaction/selection'
import { footprintMinPaperMm, hasSizedCountTypes } from '../measure/count-outlines'
import { measurementHoverTitle } from '../measure/hover-title'
import {
  type PdfEdgeHover,
  type PdfEdgeHoverStore,
  usePdfEdgeHover,
} from '../edit/edge-hover-store'
import {
  edgePickTarget,
  PdfEdgePicking,
  type PdfEdgeSelection,
  pressOnPickableEdge,
} from '../edit/edge-picking'
import { edgeHoverTitle } from '../inspector/edge-fields'
import { markupsByPage, stackBoxToPage } from '../interaction/picking'
import { addedEdges, edgesInBox } from '../markups/geometry/edge-hits'
import { hasTaggableEdges, type PdfEdgeRef, type PdfEdgeTagMarkup } from '../model/edge-tags'
import type { PdfDocument } from '../model/document'
import { PdfToolBadges, type PdfToolHost, usePdfToolCanvasKeys } from '../tools/host'
import type { ToolTyping } from '../../shell/tools/hosted-tool-traits'
import {
  markupWithEditedText,
  type PdfTextEditRequest,
  type PdfTextEditValue,
  pdfTextEditInput,
} from '../tools/text'
import {
  type PdfPageHighlight,
  PdfPageView,
  type PdfPageViewChange,
  type PdfPageViewController,
} from '../view'
import { type PageStack, stackToPageMm, type ViewportSize } from '../view/page-layout'
import type { HiddenOf } from '../view/tile-schedule'
import { pdfLiveCameras, usePdfLiveCamera, usePdfLiveZoom } from '../workspace/camera-store'
import { useDimensionValueEdit } from './dimension-value-edit'
import type { PdfCamera, PdfPresentation } from '../workspace/contracts'
import type { PdfToolId } from './actions'
import { formatPagePosition } from './format'
import { markupLabelTest } from '../markups/label-pick'
import { measurementDrawer } from '../markups/render/measurements'
import type { MarkupGripKey } from '../edit/grips'
import type { PdfMarkup, PdfRichText, PdfMeasurementMarkup } from '../model/markup'
import type { PdfPointSnap } from '../snap/provider'
import { PdfScaleRegions } from './pdf-scale-regions'
import { dimmedTooltip, HIDE_ISOLATE_LABEL, type HideIsolateView } from '../view/hide-isolate'
import { type PdfPickSkip, withLockedMarkups } from '../interaction/pick-groups'
import { colorByZones } from '../takeoff/category-panel'
import { REVEAL_HIDDEN_FRAME_LABEL, type RevealedLook } from '../view/hide-isolate-reveal'
import { PdfHideIsolateMenuItems, type PdfHideIsolateMenuProps } from './pdf-hide-isolate-control'
import { ViewModeFrame } from '../../ui/view-mode-frame'
import { type PdfPageFade, usePdfPasteboardColor } from '../view/page-view'
import { PageTextEditor } from '../view/typing-view'
import type { StackOutline } from '../view/page-layout'
import { PdfPlaceIsolateBar, type PdfPlaceIsolateBarProps } from './pdf-place-isolate-bar'
import { DrawingIndexOverlay } from '../drawing-index/overlay-layer'
import {
  LiveDrawingIndexOverlay,
  type HiddenDrawingOverlayProjection,
} from './live-drawing-index-overlay'
import type { VisualSearchPaneProps } from '../visual-search/use-visual-search'
import { VisualSearchOverlay } from '../visual-search/ui/visual-search-overlay'
import { VisualSearchReviewBar } from '../visual-search/ui/review-bar'
import { PdfCrosshairs } from '../view/crosshairs-overlay'
import { PreviewAppearanceScope } from '../appearance/use-preview-tone'
import { NavigatorOverlay, useNavigatorWideWindow } from '../view/navigator-overlay'
import type { OverlayLegendContent } from '../overlay/live-overlay'
import { OverlayLegend } from '../overlay/overlay-legend'
import { Notice } from '../../ui/components/notice'
import { RULER_SIZE_PX } from '../view/rulers'
import { PdfRulers, type PdfRulersProps } from '../view/rulers-overlay'
import type { PdfDisplayUnits } from './format'
import { PageRail } from '../view/page-rail-overlay'
import { PdfGuideLineBadges } from '../guide-lines/guide-line-badges'
import { PdfLinkGoButton } from '../links/link-go-button'
import { PdfGuideLineLayer } from '../guide-lines/guide-line-layer'
import { guideLinesByPage, type PickableGuideLines } from '../guide-lines/picking'
import { guideLineSessionStore } from '../guide-lines/session'
import type { SheetFold } from '../view/page-folds'
import { PageFoldLines } from '../view/page-fold-lines'
import { type ModelOverlayItem, ModelSheetOverlay } from '../project/model-overlay'
import { LiveSheetOverlay, type LiveSheetOverlayProps } from '../overlay/live-overlay-layer'
import { overlayPageTint } from '../overlay/overlay-blend'
import type { PdfPageAppearances } from '../appearance/page-appearance-context'
import { PAGE_INTERACTION_COLORS } from '../appearance/page-overlay-colors'
import { usePdfEffectiveAppearance } from '../appearance/use-pdf-appearance'
import { LiveOverlayPane, type LiveOverlayPaneProjection } from './live-overlay-pane'
import { StitchLayer, type StitchMarkupLook, type StitchPaneProps } from '../overlay/stitch-layer'
import { stitchPageMarkups } from '../overlay/stitch-view'
import type { SeamFrame } from '../takeoff/seam-cut'
import type { CompareLayerRegions } from '../compare/project-compare'
import { ProjectCompareLayer } from '../compare/project-compare-layer'
import { type RevisionStackPane, RevisionStackLayer } from '../revisions/stack-layer'
import type { OverlayItem } from '../drawing-index/panel-model'
import { useHeaderFooterMarkups } from '../view/use-header-footers'
import { ZONES_LAYER_ID } from '../model/zone'
import { type EditFormState, PDF_EDIT_FORM_TOOL_ID } from '../forms/authoring/edit-form-tool'
import { PdfFormAuthoringLayer } from '../forms/authoring/form-authoring-layer'
import { type PdfFormPreviewPort, previewFormClick } from '../forms/authoring/form-preview'
import { usePdfSelectionOptions } from './use-pdf-selection-options'
import { showNotPickableNote } from './not-pickable-note'
import type { PdfSelectionBehaviour } from '../interaction/selection-behaviour'
import { noteHoverAllowed } from '../notes/note-hover'
import { usePdfNoteHover } from '../notes/note-hover-card'
import { popupOpen } from '../markups/geometry/note-popup'
import { PdfNotePopups } from '../notes/note-popups'

/** The cursor over a page of the active pane (paste at the cursor). */
export interface PdfPanePointer {
  pageId: string
  point: { x: number; y: number }
}

/** The app's running drawing tool, given to the active pane only. */
export interface PdfPaneDrawing {
  host: PdfToolHost
  /** The text tools' inline editor, or null. */
  textEdit: PdfTextEditRequest | null
  /** The document's units and revision for the badges. */
  measurement: MeasurementContext
  /** The stack the tool's context holds (the pane's pages as laid out). */
  stack: PageStack
  /** The canvas cursor while the tool runs (Select text's I-beam); absent: the crosshair. */
  cursor?: string
  /** What a digit typed on the canvas opens now (the tool's `typing`); absent or null: nothing. */
  typing?: ToolTyping | null
  /** Space goes to the tool now (the tool's `space`). */
  space?: boolean
  /**
   * A measurement tool runs. No longer read: since `STS-1` every tool mid-draw takes points across
   * a stitched plan; kept until the app stops giving it.
   */
  measures?: boolean
}

export interface PdfPaneProps {
  presentation: PdfPresentation
  document: PdfDocument
  /**
   * What each page is drawn from (Seam 2; `filePageContentOf` for a single PDF): handed to the page
   * view, the Navigator and the form fields.
   */
  contentOf: PageContentOf
  active: boolean
  dark: boolean
  inspectOverlay?: ReactNode
  highlights?: readonly PdfPageHighlight[]
  controllerRef: Ref<PdfPageViewController | null>
  onChange(change: PdfPageViewChange): void
  label: string
  /** The app's canvas tool. */
  tool: PdfToolId
  /** The running drawing tool (active pane, a hosted tool running), or null. */
  drawing: PdfPaneDrawing | null
  run: PdfRunCommand
  /** A refusal of a grip edit or drop (null clears). */
  onMessage(message: string | null): void
  /** The cursor over a page of this pane, or null when it left (active pane only). */
  onPointer?(pointer: PdfPanePointer | null): void
  /** Any press on this pane, before a tool or the selection takes it. */
  onPress?(): void
  onMarkupDoubleClick?(markupId: string, pageId: string, modifiers?: { shift: boolean }): void
  /**
   * The cursor over the pages: the painter's, the running tool's or `select-add`
   * (`paneToolCursor`), or none. The pipette's, when it runs in the active pane, wins over it.
   */
  toolCursor?: ToolCursor
  /** A plain click on a markup in the Select tool; true takes it (the format painter). */
  onMarkupClick?(markupId: string, pageId: string): boolean
  /** A marquee in the Select tool over these markups; true takes it (Match properties). */
  onMarquee?(markupIds: string[]): boolean
  /**
   * Follows a link: a ⌘/Ctrl-click on it in the Select tool (a plain click selects it) and the Go
   * to button beside one selected link (`PdfLinkGoButton`).
   */
  onLinkClick?(markupId: string, pageId: string): void
  /** ⌘/Ctrl-click or a middle-click on a link opens it in a new tab (a Sheets tab, STB4). */
  onLinkOpen?(markupId: string, pageId: string): void
  /** The link hovered, or long-pressed on touch, for its preview. */
  onLinkHover?(report: PdfLinkHoverReport | null): void
  /** Point snapping of grips, drags and modify tools (the tab's linework and measurements). */
  snap?: PdfPointSnap
  /** Align to linework of a count point's turn grip (`PdfMarkupGripsProps.countAlignment`). */
  countAlignment?: PdfMarkupGripsProps['countAlignment']
  /** Printed dimension lines a dragged dimension line aligns to (`PdfMarkupGripsProps.snapContent`). */
  snapContent?: PdfMarkupGripsProps['snapContent']
  /**
   * Select Multiple: a plain click or tap toggles, a marquee adds. Session state of the app;
   * absent: off.
   */
  selectMultiple?: boolean
  /** Scale regions: shown (a measure tool, View › Show › Scale regions) and the selected one. */
  scaleRegions?: {
    visible: boolean
    selectedId: string | null
    onSelect(id: string | null): void
  }
  /**
   * View › Show drawing index: what the index found on each page, by page id, in a review color; a
   * click on an item in the Select tool selects its row.
   */
  hiddenDrawingOverlay?: HiddenDrawingOverlayProjection | null
  drawingIndex?: {
    items: ReadonlyMap<string, readonly OverlayItem[]>
    selectedId: string | null
    onSelect(item: OverlayItem, modifiers?: { additive: boolean }): void
    /** A click on a page taken before items (Pick region); true when taken. */
    onPagePoint?(
      pageId: string,
      point: { x: number; y: number },
      modifiers?: { alt: boolean; mmPerPixel: number },
    ): boolean
  } | null
  /**
   * View › Show model on sheet: the linked design levels' plan cuts on their pages, by page id,
   * page mm.
   */
  modelOverlay?: ReadonlyMap<string, readonly ModelOverlayItem[]> | null
  /** Live overlays of other views through the grid fits; absent: none. */
  liveOverlay?: LiveSheetOverlayProps | null
  /** The overlay's legend on the page in view, or null. */
  overlayLegend?: OverlayLegendContent | null
  /**
   * What the page in view shows in place of a project sheet it could not get (needs a connection,
   * not uploaded yet), or null.
   */
  sheetNotice?: string | null
  liveOverlayProjection?: LiveOverlayPaneProjection | null
  /** The plan stitched around the page shown; absent: none. */
  stitch?: (StitchPaneProps & { outlineOf(pageId: string): StackOutline | null }) | null
  /** The stitched plan a drag edits across, the active tab's only; absent: one page. */
  stitchFrame?: SeamFrame | null
  /** Compare's regions as clouds on a project tab's pages, a view layer; absent: none. */
  compareLayer?: CompareLayerRegions | null
  /**
   * Revision stacks on a project's sheets tab: paper edges behind a page whose sheet has earlier
   * revisions and the control that unfolds them; absent: none (a single or member PDF).
   */
  revisionStacks?: RevisionStackPane | null
  /**
   * The fold lines of a project's sheets tab: the folds of hidden sheets among `document.pages`,
   * given to the page view, the page rail and the Navigator alike, and the line's click. Absent or
   * null: none (a single or member PDF).
   */
  sheetFolds?: { folds: readonly SheetFold[]; onToggle(fold: SheetFold): void } | null
  /** Visual Search's hits and Review bar; absent: none. */
  visualSearch?: VisualSearchPaneProps | null
  /**
   * The Zones markup layer is shown whatever its visibility (while Draw zone runs or a zone is
   * selected).
   */
  showZones?: boolean
  /** The markups a session draws itself (Edit sketch, Crop): not drawn here. */
  hiddenMarkupIds?: readonly string[]
  /** The document's units and revision for a whole-markup Move's canvas badges (active pane). */
  modifyMeasurement?: MeasurementContext | null
  /** A sketch session runs in this pane: the page and markups are veiled. */
  sketchVeil?: boolean
  /** Focus: this condition's objects are not veiled. */
  sketchVeilKeepConditionId?: string | null
  /**
   * The tab's hidden set resolved (the Takeoff panel's eyes are part of it): hidden markups are not
   * drawn or picked, dimmed ones draw grey and are not picked; a dimmed one under the pointer says
   * why in the tooltip.
   */
  hideIsolate?: HideIsolateView | null
  /** The markups the tab's locks leave out of picking (`pick-locks.ts`): drawn, never selected. */
  lockedMarkupIds?: ReadonlySet<string> | null
  /**
   * The drawing items the tab hides per page: `PdfPageView.hiddenOf`. Keep its identity while the
   * masks stay. Absent: none, and the page view as ever.
   */
  hiddenOf?: HiddenOf
  /** The coloured frame labelled Hide/Isolate around the page view (the set is not empty). */
  hideIsolateFrame?: boolean
  /** What the frame's label opens: the bottom bar's menu. The active pane's tab only. */
  hideIsolateMenu?: PdfHideIsolateMenuProps | null
  /**
   * Markups the set hides or dims that draw anyway (Reveal Hidden, new objects of a hidden
   * condition), with their look; they are in `hideIsolate.revealedIds`, so they draw and pick.
   */
  revealedMarkups?: ReadonlyMap<string, RevealedLook> | null
  /** Reveal Hidden is on in this tab: its frame replaces the Hide/Isolate frame. */
  revealHiddenFrame?: boolean
  /** The tab's place isolate: its bar over the pane, or null while none is on. */
  placeIsolate?: PdfPlaceIsolateBarProps | null
  /** Fade drawing: the page content outside the place faded, or null. */
  fadeDrawing?: PdfPageFade | null
  /** View › Show › Headers and footers in this tab; default on. */
  showHeaderFooters?: boolean
  /** View › Hide measurement values in this tab: no measurement label drawn. */
  hideMeasurementValues?: boolean
  /** View › Show links in this tab: every link outlined. */
  showLinks?: boolean
  /**
   * View › Show note popups for this document: the open popups drawn and picked; default on.
   */
  showNotePopups?: boolean
  /**
   * A command without an undo step (a note's popup opened or closed: `NOTE_POPUP_OPEN_COMMIT`);
   * absent: `run`.
   */
  runWithoutUndo?: PdfRunCommand
  /** A click on a note popup's replies: its thread in the Comments view (PDF comments plan, Q4). */
  onOpenCommentThread?: (markupId: string) => void
  /** View › Color by (TK17): takeoff objects in their value's swatch of this category set. */
  colorBy?: string
  /** View › Pattern by: takeoff objects that take a pattern draw their value's hatch. */
  patternBy?: string
  /** The Author field of headers and footers. */
  author?: string
  /** The selected count's selected points (Delete removes them; the Fields card edits them). */
  selectedCountPoints?: readonly number[]
  /** The Fields card's Edit fields…: the Fields dialog on a field. */
  onEditFields?: (fieldId: string | null) => void
  /** The fold prompt's Draw fold: Edit sketch on the area, on its Fold tool (VF4). */
  onDrawFold?: (markupId: string) => void
  /**
   * A Space tap in Select mode without a Space-drag pan, with the count item under the cursor if
   * any: items of a Rectangular count turn by 90°, Shift the other way, as Space rotates the
   * builder's selection.
   */
  onSelectionSpace?(shift: boolean, hovered: PdfCountPointTarget | null): void
  /** Enter on the canvas in Select mode: Continue count on a selected count; true: it was used. */
  onSelectionEnter?(): boolean
  /**
   * The count open in item mode in this pane (CI6): `picked` are its items, `onPicks` sets them,
   * `onLeave` ends the mode. Absent: no mode.
   */
  countItems?: {
    markupId: string
    picked: readonly number[]
    onPicks(indexes: number[]): void
    onLeave(): void
  } | null
  /** A grip clicked without a drag (a count point, a polylength's `+`). */
  onGripClick?(markup: PdfMarkup, key: MarkupGripKey, pointer: { shiftKey: boolean }): void
  /**
   * Edge tags: the picked and hovered edges of the one selected area, perimeter or Linear (the
   * active pane's), and whether tagged edges draw their stripes. Absent: no edge picking and no
   * stripes.
   */
  edges?: {
    picked: PdfEdgeSelection | null
    /** The edge under the pointer, for the active pane; null elsewhere. */
    hover: PdfEdgeHoverStore | null
    onHover(hover: PdfEdgeHover | null): void
    onPick(markupId: string, edges: PdfEdgeRef[]): void
    /** View › Show edge tags, or a taggable markup selected (or the Tag edges tool). */
    showTags: boolean
    /** Edges are picked here (the active pane). */
    pickable: boolean
  }
  /** The selected area's picked holes (a click on a hole's corner): their badges rank as selected. */
  selectedHoles?: readonly number[] | null
  /** An existing markup's text edited in place (double-click), or null. */
  editText?: {
    markupId: string
    request: PdfTextEditRequest
    onCommit(value: PdfTextEditValue): void
    onCancel(): void
  } | null
  /** The source's form fields, or null while read or without a form. */
  formFields?: PdfFormFieldIndex | null
  /** The form cannot be filled here (a view-only document, an encrypted file). */
  formReadOnly?: boolean
  /**
   * Writes the Set's value of a Set-linked field while the document is shown in its Set (form
   * authoring FA36); absent: such fields write the document's own value.
   */
  writeSetFormValue?(name: string, value: PdfFormValue): void
  /** Detect and Table fill's proposals in the Edit form session (FA30, FA31): drawn dashed. */
  formProposals?: Omit<PdfFormProposalOverlayProps, 'stack' | 'camera' | 'size'>
  /** View › Highlight form fields: every fillable field tinted. */
  formHighlight?: boolean
  /**
   * Push buttons in fill (form authoring FA28, `FA-k`): the app's Reset form, print path, link
   * opening and messages; Go to page is shown by the pane. Absent: buttons are focused only.
   */
  formButtons?: Omit<PdfFormButtonRunner, 'goToPage'>
  /** Edit form's Preview (FA40): this pane fills the clicks the session hands it here. */
  formPreviewPort?: PdfFormPreviewPort
  /**
   * The Navigator overlay's Show in sidebar (PDF Navigator plan, N1): shows the sidebar with its
   * Navigator section open. Absent: the overlay's menu has no such item.
   */
  onShowNavigatorSection?(): void
  /**
   * View › Rulers: the rulers beside the canvas, which is inset by `RULER_SIZE_PX`; hidden on a
   * phone-width window. Absent or null: no rulers.
   */
  rulers?: PdfPaneRulers | null
  /**
   * Guide lines: drawn, picked, dragged and their location badges; absent or null: none (they still
   * snap through `snap`).
   */
  guideLines?: PdfPaneGuideLines | null
  /** The right-click menu: its content, and the place a right-click, long press or key reports. */
  contextMenu?: {
    content: ReactNode
    /** The app runs something a menu would interrupt (the format painter). */
    blocked: boolean
    /**
     * A sketch session runs in this pane and has a menu: the menu opens while it runs, and a
     * right-click reports its place without picking.
     */
    session?: boolean
    onContext(at: PdfPageContext): void
  }
}

/** The rulers of a pane (`PdfPaneProps.rulers`). */
/** The guide lines of a pane (`PdfPaneProps.guideLines`). */
export interface PdfPaneGuideLines {
  /** View › Show guide lines. */
  shown: boolean
  /** The guide-line color preference. */
  color: string
  paperUnits: PdfDisplayUnits
  /** Why guide lines cannot change here, or null (none since project Sheets keep them). */
  editRefusal: string | null
  /** A guide line was pulled out of a ruler. */
  onCreated?(): void
}

export interface PdfPaneRulers {
  /** The frame's paper units. */
  paperUnits: PdfDisplayUnits
  /** Why ruler settings cannot change here, or null (none since project Sheets keep them). */
  editRefusal: string | null
  /** A press on a ruler strip (drag out a guide line). */
  onRulerDragStart?: PdfRulersProps['onRulerDragStart']
}

export function PdfPane(props: PdfPaneProps) {
  const { document, active, drawing, tool, presentation } = props
  const pasteboard = usePdfPasteboardColor()
  usePageCoordinateGrid(document, presentation.pageId, props.contentOf)
  // The camera as shown is the live one: the page view's scene reads it, and so do the parts drawn
  // over the canvas while a tool or form session runs, so a wheel step or pan frame renders those
  // and not the pane. The pane itself follows the zoom only.
  const zoom = usePdfLiveZoom(presentation.id, presentation.camera.zoom)
  const liveCamera = useMemo(
    () => ({ cameras: pdfLiveCameras, id: presentation.id }),
    [presentation.id],
  )
  const selection = pdfSelectionStore(presentation.id)
  const modify = pdfModifyStore(presentation.id)
  const modifySession = usePdfModifyState(modify).session
  const modifying = !!modifySession
  // Drawn by no layer: what a session draws itself, and Move's originals, which the overlay draws
  // dashed. By its text, so a pointer move changes nothing downstream.
  const noDrawKey = paneNoDrawMarkupIds(props.hiddenMarkupIds, modifySession).join('\u0000')
  const noDrawIds = useMemo(
    () => new Set<string>(noDrawKey ? noDrawKey.split('\u0000') : []),
    [noDrawKey],
  )
  const movesWithBadges = active && markupMoveShowsBadges(modifySession, document)
  const modifyBadgeScene = useMemo(createPdfFormSceneStore, [])
  // Markup groups: picks select a markup's group; Edit group leaves when its group is gone.
  const records = document.records
  useEffect(() => selection.setGroupRecords(records), [selection, records])
  // Markup layers switched off (decision 11): not drawn, picked, snapped or gripped.
  const layers = document.layers
  const showZones = !!props.showZones
  // Color by: while the Zones layer is off and nothing else shows it, the set's zones draw faintly
  // (dimmed: not picked) and the other sets' stay hidden.
  const zonesOff = !showZones && layers.some((l) => l.id === ZONES_LAYER_ID && !l.visible)
  const colorByZoneView = useMemo(
    () => (zonesOff ? colorByZones(document.records.markups, props.colorBy) : null),
    [zonesOff, document.records.markups, props.colorBy],
  )
  const hiddenLayerIds = useMemo(
    () =>
      new Set(
        layers
          .filter(
            (layer) =>
              !layer.visible && !((showZones || colorByZoneView) && layer.id === ZONES_LAYER_ID),
          )
          .map((layer) => layer.id),
      ),
    [layers, showZones, colorByZoneView],
  )
  const appearance = usePdfEffectiveAppearance(presentation.showOriginalColors)
  // Markup halos and grips (plan decision 19) by the look of the pane's pages.
  const colors = PAGE_INTERACTION_COLORS[appearance]
  // Guide lines: picked by the page view while shown, drawn by their layer.
  const guides = props.guideLines ?? null
  const guideSession = guideLineSessionStore(presentation.id)
  const guideLineList = document.records.guideLines
  const guidePickable = useMemo<PickableGuideLines | null>(
    () =>
      guides?.shown && guideLineList?.length ? { byPage: guideLinesByPage(guideLineList) } : null,
    [guides?.shown, guideLineList],
  )
  // Selection options: what the Select tool's picks skip.
  const selectionOptions = usePdfSelectionOptions()
  // The tab's locks (pick-locks.ts) are left out as the turned-off groups are.
  const lockedIds = props.lockedMarkupIds ?? null
  const pickSkip = useMemo(
    () => withLockedMarkups(selectionOptions.skip, lockedIds),
    [selectionOptions.skip, lockedIds],
  )
  // Its behaviour switches for the clicks, the marquee and the drags.
  const selectMultiple = !!props.selectMultiple
  const { dragOnSelection, selectGroupMembers } = selectionOptions
  const selectionBehaviour = useMemo<PdfSelectionBehaviour>(
    () => ({ selectMultiple, dragOnSelection, selectGroupMembers }),
    [selectMultiple, dragOnSelection, selectGroupMembers],
  )
  const drawingHere = active && !!drawing
  const selectMode = !drawingHere && (tool === 'select' || modifying)
  // A count in item mode: the page view still picks, only that count, and every other Select-tool
  // layer stands down (`pagePicks`).
  const countItems = active && selectMode && !modifying ? (props.countItems ?? null) : null
  const countItemsMarkup = countItems
    ? document.records.markups.find(
        (markup): markup is PdfCountMarkup =>
          markup.id === countItems.markupId && markup.kind === 'measure-count',
      )
    : undefined
  const pagePicks = selectMode && !countItems
  const edgesPickHere =
    !!props.edges?.pickable && active && pagePicks && !modifying && !props.editText
  const [scene, setScene] = useState<{ canvas: HTMLCanvasElement; size: ViewportSize } | null>(null)
  // The fold lines: the page view's shown stack and size, and the line last clicked (the view keeps
  // it in place as its fold opens or closes).
  const sheetFolds = props.sheetFolds?.folds.length ? props.sheetFolds : null
  const [foldScene, setFoldScene] = useState<{ stack: PageStack; size: ViewportSize } | null>(null)
  const [foldAnchor, setFoldAnchor] = useState<string | null>(null)
  // Measurements drawn with their live values (one drawer while scales and types are unchanged).
  // Sized count footprints too small on screen draw as their symbol.
  const minFootprintMm = hasSizedCountTypes(document) ? footprintMinPaperMm(zoom) : 0
  const dimensionDrawOptions = useMemo(
    () => ({ hideValues: !!props.hideMeasurementValues }),
    [props.hideMeasurementValues],
  )
  const onMarkupLabel = useMemo(
    () => markupLabelTest(document, dimensionDrawOptions),
    [document, dimensionDrawOptions],
  )
  const drawMarkup = measurementDrawer(document, {
    hideValues: !!props.hideMeasurementValues,
    ...(props.colorBy ? { colorBy: props.colorBy } : {}),
    ...(props.patternBy ? { patternBy: props.patternBy } : {}),
    ...(minFootprintMm ? { minFootprintMm } : {}),
    ...(props.edges?.showTags ? { showEdgeTags: true } : {}),
  })
  // A hovered measurement's value as a tooltip (shown when its label is hidden too).
  const { hoveredId, ids: selectedIds } = usePdfSelection(selection)
  // The dimension text button beside one selected dimension.
  const textDimension = useMemo(() => {
    if (!active || tool !== 'select' || drawingHere || modifying || props.editText) return null
    if (selectedIds.length !== 1) return null
    const markup = document.records.markups.find((m) => m.id === selectedIds[0])
    return markup &&
      takesLabelButton(markup) &&
      !hiddenLayerIds.has(markup.layerId) &&
      !noDrawIds.has(markup.id)
      ? markup
      : null
  }, [
    active,
    tool,
    drawingHere,
    modifying,
    props.editText,
    selectedIds,
    document,
    hiddenLayerIds,
    noDrawIds,
  ])
  const textScene = useMemo(createPdfFormSceneStore, [])
  // The edge badges of one selected area, varying and Side slope, one pass for both.
  const areaBadgesScene = useMemo(createPdfFormSceneStore, [])
  // Simplify's hover preview, in the active pane.
  const simplifyScene = useMemo(createPdfFormSceneStore, [])
  const simplifyPreviewShown = usePdfSimplifyPreview()
  const simplifyPreview = active ? simplifyPreviewShown : null
  const badgesArea = useMemo(() => {
    if (!active || tool !== 'select' || drawingHere || modifying || props.editText) return null
    if (selectedIds.length !== 1) return null
    const markup = document.records.markups.find((m) => m.id === selectedIds[0])
    return markup?.kind === 'measure-area' &&
      !hiddenLayerIds.has(markup.layerId) &&
      !noDrawIds.has(markup.id)
      ? (markup as PdfMeasurementMarkup)
      : null
  }, [
    active,
    tool,
    drawingHere,
    modifying,
    props.editText,
    selectedIds,
    document,
    hiddenLayerIds,
    noDrawIds,
  ])
  // Open editors of edge badges, varying or Side slope: the T and Fields buttons hide meanwhile.
  const [badgeEditors, setBadgeEditors] = useState(0)
  const countBadgeEditor = useCallback(
    (open: boolean) => setBadgeEditors((count) => count + (open ? 1 : -1)),
    [],
  )
  // Fold lines of the selected area and the fold prompt (VF4); flagged areas keep a mark.
  const varyingFoldScene = useMemo(createPdfFormSceneStore, [])
  const foldItems = useMemo(
    () =>
      !active || tool !== 'select' || drawingHere || modifying || props.editText
        ? null
        : foldOverlayItems(document, selectedIds, hiddenLayerIds, noDrawIds),
    [
      active,
      tool,
      drawingHere,
      modifying,
      props.editText,
      document,
      selectedIds,
      hiddenLayerIds,
      noDrawIds,
    ],
  )
  // The Go to button beside one selected link (a plain click selects a link).
  const goLink = useMemo(() => {
    if (!props.onLinkClick || !active || tool !== 'select' || drawingHere || modifying) return null
    if (selectedIds.length !== 1) return null
    const markup = document.records.markups.find((m) => m.id === selectedIds[0])
    return markup?.kind === 'link' &&
      !hiddenLayerIds.has(markup.layerId) &&
      !noDrawIds.has(markup.id)
      ? markup
      : null
  }, [
    !!props.onLinkClick,
    active,
    tool,
    drawingHere,
    modifying,
    selectedIds,
    document,
    hiddenLayerIds,
    noDrawIds,
  ])
  const linkScene = useMemo(createPdfFormSceneStore, [])
  // A hovered edge of the selected area: its length and tags (ET9), before the markup's value.
  const hoveredEdge = usePdfEdgeHover(props.edges?.hover ?? null)
  // The picked edges of the selected object: the Fields card edits them (F19).
  const edgePicked = props.edges?.picked ?? null
  const hoverTitle = useMemo(() => {
    if (!selectMode) return null
    const edgeMarkup = hoveredEdge
      ? document.records.markups.find((markup) => markup.id === hoveredEdge.markupId)
      : undefined
    if (hoveredEdge && edgeMarkup && hasTaggableEdges(edgeMarkup.kind))
      return edgeHoverTitle(document, edgeMarkup as PdfEdgeTagMarkup, hoveredEdge.edge)
    return measurementHoverTitle(document, hoveredId)
  }, [document, hoveredId, hoveredEdge, selectMode])
  // The context menu: in Select and Pan (the app's tool, also for a pane it does not run in), and
  // in a sketch session that has one; not while the pipette runs, where a right-click ends it.
  const pipetteRuns = usePdfPipette().request !== null
  const sessionMenu = !!props.contextMenu?.session && drawingHere && !pipetteRuns
  const menuOpens =
    sessionMenu ||
    (!!props.contextMenu &&
      !pipetteRuns &&
      !props.contextMenu.blocked &&
      (tool === 'select' || tool === 'pan') &&
      !drawing &&
      !modifying &&
      !props.editText)
  const root = useRef<HTMLDivElement>(null)
  // The Navigator overlay has its own menu, open whatever runs.
  useContextMenuGate(root, (target) =>
    menuOpens || target.closest('[data-pdf-navigator]') ? 'menu' : 'none',
  )
  // An existing text box's or callout's text as typed in place (keyed by its editor): the markup
  // draws grown to it while the editor is open.
  const [editedText, setEditedText] = useState<{ key: string; content: PdfRichText } | null>(null)
  const editTextKey = props.editText?.request.key ?? null
  const editTextId = props.editText?.markupId ?? null
  const liveContent = editedText && editedText.key === editTextKey ? editedText.content : null
  const documentMarkups = document.records.markups
  const allMarkups = useMemo(
    () =>
      liveContent && editTextId
        ? documentMarkups.map((m) =>
            m.id === editTextId ? markupWithEditedText(m, liveContent) : m,
          )
        : documentMarkups,
    [documentMarkups, liveContent, editTextId],
  )
  // The hidden set's view is kept while the set and the markups stay (`hideIsolateView`).
  const hidden = props.hideIsolate ?? null
  const hiddenMarkupIds = hidden?.hiddenIds.size ? hidden.hiddenIds : null
  const otherZoneIds = colorByZoneView?.hiddenIds.size ? colorByZoneView.hiddenIds : null
  const stitchView = props.stitch?.view ?? null
  // The sheet shown, tinted while a Two colors overlay is on.
  const projectedLiveOverlay = props.liveOverlayProjection
    ? props.liveOverlayProjection.read(
        props.liveOverlayProjection.store.getPage(props.liveOverlayProjection.presentationId),
      )
    : null
  const liveOverlayViews =
    props.liveOverlay?.views ??
    (projectedLiveOverlay?.on && projectedLiveOverlay.sources
      ? projectedLiveOverlay.views
      : undefined)
  const liveOverlayColors = props.liveOverlay?.colors ?? props.liveOverlayProjection?.colors
  const liveOverlayPageColor = liveOverlayColors?.page ?? null
  const pageTint = useMemo(
    () =>
      liveOverlayViews
        ? overlayPageTint({ views: liveOverlayViews, colors: { page: liveOverlayPageColor } })
        : null,
    [liveOverlayViews, liveOverlayPageColor],
  )
  // A page's look: the pane's, in a live comparison as on any page.
  const pageAppearances = useMemo<PdfPageAppearances>(
    () => ({ pane: appearance, ofPage: () => appearance }),
    [appearance],
  )
  const overlayBlend =
    liveOverlayViews && liveOverlayViews.size > 0 && liveOverlayColors
      ? liveOverlayColors.multiply
        ? 'multiply'
        : 'alpha'
      : undefined
  const markups = useMemo(() => {
    const kept =
      noDrawIds.size || hiddenMarkupIds || otherZoneIds
        ? allMarkups.filter(
            (m) => !noDrawIds.has(m.id) && !hiddenMarkupIds?.has(m.id) && !otherZoneIds?.has(m.id),
          )
        : allMarkups
    // Stitched: a link mark on the hidden part goes, a markup of a view of this page that is a
    // neighbour draws in its place in the plan.
    return stitchView ? stitchPageMarkups(stitchView, kept) : kept
  }, [allMarkups, noDrawIds, hiddenMarkupIds, otherZoneIds, stitchView])
  const dimmedMarkupIds = useMemo(() => {
    const dimmed = hidden?.dimmedIds ?? null
    if (!colorByZoneView) return dimmed
    // A zone of the set that the hidden set hides or dims is drawn and picked under Reveal Hidden.
    const revealed = hidden?.revealedIds
    if (!dimmed?.size && !revealed?.size) return colorByZoneView.shownIds
    const faint = [...colorByZoneView.shownIds].filter((id) => !revealed?.has(id))
    return new Set([...(dimmed ?? []), ...faint])
  }, [hidden?.dimmedIds, hidden?.revealedIds, colorByZoneView])
  // Note popups: of the markups drawn at full strength, not the dimmed.
  const showNotePopups = props.showNotePopups ?? true
  // The Note tool's note being typed is drawn with its popup open.
  const toolPreviewDrafts = drawingHere ? drawing?.host.preview?.drafts : undefined
  const popupMarkups = useMemo(() => {
    const base = dimmedMarkupIds?.size ? markups.filter((m) => !dimmedMarkupIds.has(m.id)) : markups
    const drafts = (toolPreviewDrafts ?? []).filter((m) => m.kind === 'note' && popupOpen(m))
    return drafts.length ? [...base, ...drafts] : base
  }, [markups, dimmedMarkupIds, toolPreviewDrafts])
  // A dimmed markup under the pointer while nothing is hovered: why it is dimmed (HI9).
  const [dimmedHoverId, setDimmedHoverId] = useState<string | null>(null)
  const dimmedTitle =
    dimmedHoverId && !hoveredId && hidden?.dimmedIds.has(dimmedHoverId)
      ? dimmedTooltip(hidden.reasons.get(dimmedHoverId))
      : null
  // The hover card of notes: in Select or any tool that is not busy.
  const noteHover = usePdfNoteHover({
    markups,
    hiddenLayerIds,
    dimmedMarkupIds,
    enabled: noteHoverAllowed({
      toolBusy: drawingHere && (!!drawing?.host.busy || !!drawing?.textEdit),
      modifying,
      pipette: pipetteRuns,
      editingText: !!props.editText,
    }),
  })

  // Form fields (`FORM-e`): picked in Select (not while a modify tool or an inline text edit runs)
  // and filled by the field layer over the canvas.
  const formFocus = pdfFormFocusStore(presentation.id)
  const formScene = useMemo(createPdfFormSceneStore, [])
  const formFields = props.formFields?.hasFields ? props.formFields : null
  // Tab order badges (`FA-h`) and data links (FA35): the owned form's fields or the file's.
  const paneForm = useMemo(
    () => documentForm(document, props.formFields ?? null),
    [document, props.formFields],
  )
  const formLinks = useFormLinks(document, paneForm)
  // Linked fields show their link's value and calculated fields their computed one (FA26, FA35).
  const formValues = useMemo(
    () => documentFormValues(document, formFields, formLinks),
    [document.records.form, records.formValues, document.pages, formFields, formLinks],
  )
  const writeSetFormValue = props.writeSetFormValue
  const formActions: PdfFormActions = {
    fields: formFields,
    values: formValues,
    focus: formFocus,
    run: props.run,
    readOnly: !!props.formReadOnly || !!formFields?.form.encrypted,
    readOnlyReason: formFields?.form.encrypted ? PDF_FORM_ENCRYPTED_NOTICE : null,
    onMessage: props.onMessage,
    // A Set-linked field shown in its Set writes the Set's value (FA36).
    writeValue: (field, value) => {
      if (!writeSetFormValue || formLinks?.byName.get(field.name)?.writesTo !== 'set')
        return undefined
      writeSetFormValue(field.name, value)
      return null
    },
    ...(props.formButtons
      ? {
          onButton: (field, widget) => {
            const runner = latestButtons.current
            const action = runner ? fillButtonAction(field, widget, document.pages) : null
            if (!runner || !action) return
            runFormButtonAction(action, document.pages, {
              ...runner,
              goToPage: (pageId) => controller.current?.goToPage(pageId),
            })
          },
        }
      : {}),
  }
  const latestButtons = useRef(props.formButtons)
  latestButtons.current = props.formButtons
  const latestForm = useRef(formActions)
  latestForm.current = formActions
  const formPicks = useMemo(() => pdfFormFieldPicks(() => latestForm.current), [])
  // Edit form's Preview (FA40): the session's clicks fill (`formPreviewPort`), the layer edits.
  const formPreview =
    drawingHere &&
    drawing?.host.toolId === PDF_EDIT_FORM_TOOL_ID &&
    !!(drawing.host.state as EditFormState | null)?.preview
  const formsOn =
    !!formFields && (pagePicks || formPreview) && !modifying && !props.editText && !pipetteRuns
  const previewPort = props.formPreviewPort
  const pagesForPreview = document.pages
  useEffect(() => {
    if (!previewPort || !formPreview || !formFields) return
    const click = (pageId: string, point: { x: number; y: number }) =>
      void previewFormClick(latestForm.current, pagesForPreview, pageId, point)
    previewPort.current = click
    return () => {
      if (previewPort.current === click) previewPort.current = null
    }
  }, [previewPort, formPreview, formFields, pagesForPreview])
  const tabOrderForm = paneForm
  // The view's controller, also forwarded to the app's: Tab onto a field out of view shows it.
  const controller = useRef<PdfPageViewController | null>(null)
  const forwardController = props.controllerRef
  const controllerRef = useCallback(
    (next: PdfPageViewController | null) => {
      controller.current = next
      if (typeof forwardController === 'function') forwardController(next)
      else if (forwardController)
        (forwardController as { current: PdfPageViewController | null }).current = next
    },
    [forwardController],
  )

  // Edit form (`FA-d`): the session's outlines, names and name badge.
  const formSession =
    drawingHere && drawing?.host.toolId === PDF_EDIT_FORM_TOOL_ID
      ? ((drawing.host.state as EditFormState | null) ?? null)
      : null
  const formSessionRuns = !!formSession
  const fileFormFields = props.formFields ?? null
  const authoringForm = useMemo(
    () => (formSessionRuns ? documentForm(document, fileFormFields) : null),
    [formSessionRuns, document, fileFormFields],
  )

  // The Navigator's cameras go the way of the page view's pan and wheel steps (N8).
  const latestOnChange = useRef(props.onChange)
  latestOnChange.current = props.onChange
  const onNavigatorCamera = useCallback(
    (camera: PdfCamera, pageId: string) => latestOnChange.current({ camera, pageId }),
    [],
  )
  // The Page rail goes to a page as the left panel does.
  const onRailGoToPage = useCallback((pageId: string) => controller.current?.goToPage(pageId), [])

  const headerFooters = useHeaderFooterMarkups(document, {
    shown: props.showHeaderFooters !== false,
    ...(props.author ? { author: props.author } : {}),
  })

  // A typed value on a placed dimension: its value text's double-click, or a digit with one
  // dimension selected.
  const dimensionValue = useDimensionValueEdit({
    presentation,
    document,
    markups,
    hiddenLayerIds,
    dimmedMarkupIds,
    selection,
    enabled: active && pagePicks && !modifying && !props.editText,
    drawOptions: dimensionDrawOptions,
    run: props.run,
  })

  const stitchOutline = useMemo(
    () => stitchView && { pageId: stitchView.member.pageId, boxMm: stitchView.boxMm },
    [stitchView],
  )
  // A neighbour's markups read as this pane's own do.
  const stitchMarkups = props.stitch?.markups ?? null
  const stitchEdgeTags = !!props.edges?.showTags
  const stitchMarkupOptions = useMemo(
    () => ({
      hideValues: !!props.hideMeasurementValues,
      ...(props.colorBy ? { colorBy: props.colorBy } : {}),
      ...(props.patternBy ? { patternBy: props.patternBy } : {}),
      ...(stitchEdgeTags ? { showEdgeTags: true } : {}),
    }),
    [props.hideMeasurementValues, props.colorBy, props.patternBy, stitchEdgeTags],
  )
  const stitchLook = useMemo<StitchMarkupLook | null>(
    () =>
      stitchMarkups && {
        ...stitchMarkups,
        colors,
        options: stitchMarkupOptions,
        zoom,
        showZones,
        // A running Move's originals go on the neighbours too, and a marquee there skips what the
        // picks skip.
        noDraw: noDrawIds,
        pickSkip,
      },
    [stitchMarkups, colors, stitchMarkupOptions, zoom, showZones, noDrawIds, pickSkip],
  )
  // Stitched: mid-draw and in a modify session the sheet stays and every cell of the plan takes
  // points, in the active page's frame; a press handed over to a neighbour waits for the running
  // tool to read that sheet, so its first click places its first point there.
  const stitchHold =
    modifying ||
    (drawingHere && (!!drawing?.host.busy || !!drawing?.host.steps?.forward || !!drawing?.textEdit))
  const drawingHost = drawingHere ? (drawing?.host ?? null) : null
  const stitchToolReady = useMemo(
    () =>
      drawingHost
        ? (pageId: string) => drawingHost.toolStack?.().byId.has(pageId) ?? true
        : undefined,
    [drawingHost],
  )
  const sendTyped = (value: PdfTextEditValue, final: boolean) =>
    drawing?.host.send({ type: 'typed', input: pdfTextEditInput(value, final) })
  const overlays = {
    tool: (
      <>
        {props.inspectOverlay}
        {dimensionValue.bridge}
        {noteHover.bridge}
        {sheetFolds && <FoldSceneBridge onScene={setFoldScene} />}
        {drawingHere && drawing && (
          <DrawingToolBridge
            host={drawing.host}
            onScene={setScene}
            drawMarkup={drawMarkup}
            cursor={drawing.cursor ?? 'crosshair'}
          />
        )}
        {props.scaleRegions && (
          <PdfScaleRegions
            document={document}
            visible={props.scaleRegions.visible}
            selectedId={props.scaleRegions.selectedId}
            interactive={active && pagePicks && !modifying}
            onSelect={props.scaleRegions.onSelect}
            run={props.run}
            onMessage={props.onMessage}
            hiddenLayerIds={hiddenLayerIds}
            selectionColor={colors.selection}
            pickSkip={pickSkip}
          />
        )}
        {props.modelOverlay && props.modelOverlay.size > 0 && (
          <ModelSheetOverlay items={props.modelOverlay} />
        )}
        {props.liveOverlay && props.liveOverlay.views.size > 0 && (
          <LiveSheetOverlay
            {...props.liveOverlay}
            interactive={active && pagePicks && !modifying}
          />
        )}
        {props.liveOverlayProjection && (
          <LiveOverlayPane
            projection={props.liveOverlayProjection}
            interactive={active && pagePicks && !modifying}
          />
        )}
        {props.stitch && (
          <StitchLayer
            view={props.stitch.view}
            sources={props.stitch.sources}
            markups={stitchLook}
            onActivate={props.stitch.onActivate}
            pasteboard={pasteboard}
            panMode={!drawingHere && !modifying && tool === 'pan'}
            hold={stitchHold}
            spanning={stitchHold}
            {...(stitchToolReady ? { toolReady: stitchToolReady } : {})}
          />
        )}
        {props.compareLayer && props.compareLayer.size > 0 && (
          <ProjectCompareLayer regions={props.compareLayer} />
        )}
        {props.revisionStacks && (
          <RevisionStackLayer {...props.revisionStacks} pages={document.pages} dark={props.dark} />
        )}
        {props.drawingIndex && props.hiddenDrawingOverlay ? (
          <LiveDrawingIndexOverlay
            hidden={props.hiddenDrawingOverlay!}
            document={document}
            items={props.drawingIndex.items}
            selectedId={props.drawingIndex.selectedId}
            interactive={active && pagePicks && !modifying}
            hiddenLayerIds={hiddenLayerIds}
            pickSkip={pickSkip}
            onSkippedPick={showNotPickableNote}
            onSelect={props.drawingIndex.onSelect}
            {...(props.drawingIndex.onPagePoint
              ? { onPagePoint: props.drawingIndex.onPagePoint }
              : {})}
          />
        ) : props.drawingIndex ? (
          <DrawingIndexOverlay
            document={document}
            items={props.drawingIndex.items}
            selectedId={props.drawingIndex.selectedId}
            interactive={active && pagePicks && !modifying}
            hiddenLayerIds={hiddenLayerIds}
            pickSkip={pickSkip}
            onSkippedPick={showNotPickableNote}
            onSelect={props.drawingIndex.onSelect}
            {...(props.drawingIndex.onPagePoint
              ? { onPagePoint: props.drawingIndex.onPagePoint }
              : {})}
          />
        ) : null}
        {props.visualSearch && (
          <VisualSearchOverlay
            store={props.visualSearch.store}
            document={document}
            interactive={active && pagePicks && !modifying}
            hiddenLayerIds={hiddenLayerIds}
            {...(active && props.visualSearch.editBox
              ? { editBox: props.visualSearch.editBox }
              : {})}
          />
        )}
        {guides && (
          <PdfGuideLineLayer
            presentationId={presentation.id}
            document={document}
            selection={selection}
            session={guideSession}
            run={props.run}
            onMessage={props.onMessage}
            {...(props.snap ? { snap: props.snap } : {})}
            hiddenLayerIds={hiddenLayerIds}
            shown={guides.shown}
            pickable={guidePickable}
            pickSkip={pickSkip}
            selectionBehaviour={selectionBehaviour}
            color={guides.color}
            selectionColor={colors.selection}
            hoverColor={colors.hover}
            interactive={active && pagePicks && !modifying && !props.editText}
            rulerDrags={!!props.rulers}
            editRefusal={guides.editRefusal}
            {...(guides.onCreated ? { onCreated: guides.onCreated } : {})}
          />
        )}
        <PdfMarkupModifyOverlay
          store={modify}
          document={document}
          selection={selection}
          run={props.run}
          hiddenLayerIds={hiddenLayerIds}
          colors={colors}
          active={active}
          drawMarkup={drawMarkup}
          {...(props.snap ? { snap: props.snap } : {})}
        />
        {movesWithBadges && <PdfFormSceneBridge store={modifyBadgeScene} />}
        {(formFields || tabOrderForm.hasFields) && <PdfFormSceneBridge store={formScene} />}
        {textDimension && <PdfFormSceneBridge store={textScene} />}
        {badgesArea && <PdfFormSceneBridge store={areaBadgesScene} />}
        {simplifyPreview && <PdfFormSceneBridge store={simplifyScene} />}
        {foldItems && <PdfFormSceneBridge store={varyingFoldScene} />}
        {goLink && <PdfFormSceneBridge store={linkScene} />}
        {props.edges && (
          <PdfEdgePicking
            document={document}
            selection={selection}
            enabled={edgesPickHere}
            hiddenLayerIds={hiddenLayerIds}
            color={colors.selection}
            picked={props.edges.picked}
            hovered={hoveredEdge}
            onHover={props.edges.onHover}
            onPick={props.edges.onPick}
          />
        )}
        {active && props.onPointer && <PointerTracker onPointer={props.onPointer} />}
        {active && selectMode && !modifying && !props.editText && props.onSelectionSpace && (
          <SelectionSpace
            onSpace={props.onSelectionSpace}
            {...(props.onSelectionEnter ? { onEnter: props.onSelectionEnter } : {})}
            markups={markups}
            hiddenLayerIds={hiddenLayerIds}
            pickSkip={pickSkip}
            onlyMarkupId={countItemsMarkup?.id ?? null}
          />
        )}
        {countItems && countItemsMarkup && (
          <PdfCountItemMode
            document={document}
            markup={countItemsMarkup}
            picked={countItems.picked}
            onPicks={countItems.onPicks}
            run={props.run}
            hiddenLayerIds={hiddenLayerIds}
            colors={colors}
            onMessage={props.onMessage}
            drawMarkup={drawMarkup}
            {...(props.snap ? { snap: props.snap } : {})}
          />
        )}
      </>
    ),
    // Open note popups.
    notePopups: (
      <PdfNotePopups
        markups={popupMarkups}
        hiddenLayerIds={hiddenLayerIds}
        selection={selection}
        colors={colors}
        shown={showNotePopups}
        interactive={active && pagePicks && !modifying && !props.editText}
        editingId={!drawingHere ? (props.editText?.markupId ?? null) : null}
        pickSkip={pickSkip}
        selectionBehaviour={selectionBehaviour}
        run={props.run}
        runOpen={props.runWithoutUndo ?? props.run}
        onMessage={props.onMessage}
        {...(props.onOpenCommentThread ? { onOpenThread: props.onOpenCommentThread } : {})}
      />
    ),
    grips: (
      <PdfMarkupGrips
        document={document}
        selection={selection}
        run={props.run}
        enabled={pagePicks && !modifying}
        hiddenLayerIds={hiddenLayerIds}
        colors={colors}
        onMessage={props.onMessage}
        drawMarkup={drawMarkup}
        pickSkip={pickSkip}
        selectionBehaviour={selectionBehaviour}
        notePopups={showNotePopups}
        {...(props.snap ? { snap: props.snap } : {})}
        {...(props.selectedCountPoints ? { selectedCountPoints: props.selectedCountPoints } : {})}
        {...(props.countAlignment ? { countAlignment: props.countAlignment } : {})}
        {...(props.snapContent ? { snapContent: props.snapContent } : {})}
        {...(props.onGripClick ? { onGripClick: props.onGripClick } : {})}
        stitch={props.stitchFrame ?? null}
      />
    ),
    textEditor:
      drawingHere && drawing?.textEdit ? (
        <PageTextEditor
          key={drawing.textEdit.key}
          controller={controller}
          request={drawing.textEdit}
          onChange={(value) => sendTyped(value, false)}
          onCommit={(value) => sendTyped(value, true)}
          onCancel={() => drawing.host.send({ type: 'escape' })}
        />
      ) : props.editText && !drawingHere ? (
        <PageTextEditor
          key={props.editText.request.key}
          controller={controller}
          request={props.editText.request}
          onChange={(value) => {
            if (typeof value !== 'string' && editTextKey)
              setEditedText({ key: editTextKey, content: value })
          }}
          onCommit={props.editText.onCommit}
          onCancel={props.editText.onCancel}
        />
      ) : null,
  } satisfies Record<string, ReactNode>

  // The rulers: the canvas inset by their width; none on a phone (the Navigator's rule).
  const wideWindow = useNavigatorWideWindow()
  const rulers = props.rulers && wideWindow ? props.rulers : null

  const body = (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={!menuOpens}>
        <div
          ref={root}
          onPointerDownCapture={props.onPress}
          style={
            rulers
              ? {
                  position: 'absolute',
                  top: RULER_SIZE_PX,
                  left: RULER_SIZE_PX,
                  right: 0,
                  bottom: 0,
                }
              : { position: 'relative', width: '100%', height: '100%' }
          }
          title={
            (drawingHere ? drawing?.host.preview?.title : null) ??
            hoverTitle ??
            dimmedTitle ??
            undefined
          }
          data-hide-isolate-hover={dimmedTitle ? dimmedHoverId : undefined}
          data-hide-isolate-dimmed={hidden?.dimmedIds.size || undefined}
          data-pdf-tool={active ? (modifying ? 'modify' : tool) : undefined}
          data-pdf-tool-busy={(drawingHere && drawing?.host.busy) || undefined}
          data-overlay-blend={overlayBlend}
          data-pdf-tool-drafts={
            (drawingHere && drawing?.host.preview?.drafts.map((draft) => draft.id).join(' ')) ||
            undefined
          }
          data-stitch={
            stitchView?.neighbours.map((each) => each.member.sheetNumber).join(' ') || undefined
          }
          data-stitch-active={stitchView?.member.sheetNumber ?? undefined}
          data-tool-cursor={active && pipetteRuns ? 'pipette' : props.toolCursor}
        >
          <PdfPageView
            contentOf={props.contentOf}
            {...(props.hiddenOf ? { hiddenOf: props.hiddenOf } : {})}
            pages={document.pages}
            {...(sheetFolds ? { folds: sheetFolds.folds, foldAnchor } : {})}
            view={presentation}
            liveCamera={liveCamera}
            onChange={props.onChange}
            active={active}
            panMode={!drawingHere && !modifying && tool === 'pan'}
            stitchOutline={stitchOutline}
            stitchOutlineOf={props.stitch?.outlineOf}
            interactive={selectMode}
            dark={props.dark}
            pageAppearances={pageAppearances}
            highlights={props.highlights}
            controllerRef={controllerRef}
            pagePosition={(pageId) => formatPagePosition(document.pages, pageId)}
            label={props.label}
            pageTint={pageTint}
            pageAppearanceOf={pageAppearances.ofPage}
            markups={markups}
            drawMarkup={drawMarkup}
            hiddenMarkupLayerIds={hiddenLayerIds}
            guideLines={guidePickable}
            pickSkip={pickSkip}
            onSkippedPick={showNotPickableNote}
            selectionBehaviour={selectionBehaviour}
            dimmedMarkupIds={dimmedMarkupIds}
            onDimmedHover={setDimmedHoverId}
            revealedMarkups={props.revealedMarkups ?? null}
            fadeDrawing={props.fadeDrawing ?? null}
            headerFooters={headerFooters}
            selection={selection}
            editingTextId={!drawingHere ? (props.editText?.markupId ?? null) : null}
            sketchVeil={!!props.sketchVeil}
            sketchVeilKeepConditionId={props.sketchVeilKeepConditionId ?? null}
            sketchVeilKeepMarkupId={countItemsMarkup?.id ?? null}
            sketchVeilDocument={document}
            pickOnlyMarkupId={countItemsMarkup?.id ?? null}
            showLinks={!!props.showLinks}
            showNotePopups={showNotePopups}
            onMarkupLabel={onMarkupLabel}
            onMarkupDoubleClick={props.onMarkupDoubleClick}
            {...(props.onMarkupClick ? { onMarkupClick: props.onMarkupClick } : {})}
            {...(props.onMarquee ? { onMarquee: props.onMarquee } : {})}
            onPageClick={(event, point, stack, mmPerPixel) => {
              // Item mode (CI6): a click picks an item of the count, on empty paper clears.
              if (!countItems || !countItemsMarkup) return false
              const index = countItemAtStack(countItemsMarkup, stack, point, mmPerPixel)
              countItems.onPicks(clickedCountItems(countItems.picked, index, event.shiftKey))
              return true
            }}
            onEmptyClick={(event, point, stack, mmPerPixel) => {
              // A finger's tap beside the selected object's edge picks the edge (EB7), so it stays selected.
              if (event.pointerType !== 'touch' || !edgesPickHere) return false
              const { ids } = selection.get()
              const markup = edgePickTarget(document, ids, hiddenLayerIds)
              const slot = markup && stack.byId.get(markup.pageId)
              return (
                !!slot &&
                pressOnPickableEdge(
                  document,
                  ids,
                  hiddenLayerIds,
                  stackToPageMm(slot, point),
                  mmPerPixel,
                  event.pointerType,
                )
              )
            }}
            onEscape={() => {
              if (!countItems) return false
              if (countItemEscape(countItems.picked) === 'clear') countItems.onPicks([])
              else countItems.onLeave()
              return true
            }}
            onMarqueeBox={(box, stack, additive) => {
              // Item mode (CI6): a marquee picks the items whose centers it holds.
              const itemSlot = countItemsMarkup && stack.byId.get(countItemsMarkup.pageId)
              if (countItems && countItemsMarkup) {
                const inside = itemSlot
                  ? countItemsInBox(countItemsMarkup, stackBoxToPage(itemSlot, box))
                  : []
                countItems.onPicks(marqueedCountItems(countItems.picked, inside, additive))
                return true
              }
              // A window while edges of the selected area are picked picks edges (ET8).
              const edges = props.edges
              const picked = edges?.picked
              if (!edges?.pickable || !picked?.edges.length) return false
              const markup = edgePickTarget(document, selection.get().ids, hiddenLayerIds)
              const slot = markup && markup.id === picked.markupId && stack.byId.get(markup.pageId)
              if (!markup || !slot) return false
              const crossed = edgesInBox(markup, stackBoxToPage(slot, box))
              edges.onPick(markup.id, addedEdges(picked.edges, crossed, additive))
              return true
            }}
            {...(props.onLinkClick && pagePicks && !modifying
              ? {
                  onLinkClick: props.onLinkClick,
                  ...(props.onLinkOpen ? { onLinkOpen: props.onLinkOpen } : {}),
                  ...(props.onLinkHover ? { onLinkHover: props.onLinkHover } : {}),
                }
              : {})}
            {...(menuOpens && props.contextMenu ? { onContext: props.contextMenu.onContext } : {})}
            contextPick={!sessionMenu}
            formFields={formsOn ? formPicks : null}
            overlays={overlays}
            // The pipette runs in the active pane: the Inspector and the bars that start it follow
            // that pane.
            {...(active ? { pipette: pdfPipetteStore } : {})}
          />
          {/*
           * The frame while the tab hides something or Reveal Hidden is on (it wins); its label
           *               opens the bottom bar's menu, a plain label in a pane that is not the active one.
           */}
          {(props.revealHiddenFrame || props.hideIsolateFrame) && (
            <ViewModeFrame
              variant={props.revealHiddenFrame ? 'reveal' : 'temporary'}
              label={props.revealHiddenFrame ? REVEAL_HIDDEN_FRAME_LABEL : HIDE_ISOLATE_LABEL}
              menu={
                props.hideIsolateMenu ? (
                  <PdfHideIsolateMenuItems {...props.hideIsolateMenu} />
                ) : undefined
              }
              onMenuOpenChange={(open) =>
                open || props.hideIsolateMenu?.onPreviewDrawing?.(null, false)
              }
            />
          )}
          {props.placeIsolate && <PdfPlaceIsolateBar {...props.placeIsolate} />}
          {noteHover.card}
          {props.visualSearch && (
            <VisualSearchReviewBar
              store={props.visualSearch.store}
              show={props.visualSearch.onShowHit}
            />
          )}
          <OverlayLegend legend={props.overlayLegend ?? null} appearance={appearance} />
          {props.sheetNotice ? (
            <div
              data-sheet-notice
              className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3"
            >
              <Notice layout="box" className="pointer-events-auto max-w-sm">
                {props.sheetNotice}
              </Notice>
            </div>
          ) : null}
          <PreviewAppearanceScope showOriginalColors={presentation.showOriginalColors}>
            <NavigatorOverlay
              presentation={presentation}
              document={document}
              contentOf={props.contentOf}
              headerFooters={headerFooters}
              hideIsolate={hidden}
              fadeDrawing={props.fadeDrawing ?? null}
              onCamera={onNavigatorCamera}
              isolateBarShown={!!props.placeIsolate}
              {...(props.onShowNavigatorSection
                ? { onShowInSidebar: props.onShowNavigatorSection }
                : {})}
              {...(sheetFolds ? { folds: sheetFolds.folds } : {})}
            />
          </PreviewAppearanceScope>
          {sheetFolds && foldScene && (
            <LiveCamera presentation={presentation}>
              {(camera) => (
                <PageFoldLines
                  stack={foldScene.stack}
                  camera={camera}
                  viewport={foldScene.size}
                  folds={sheetFolds.folds}
                  onToggle={(fold) => {
                    setFoldAnchor(fold.id)
                    sheetFolds.onToggle(fold)
                  }}
                />
              )}
            </LiveCamera>
          )}
          <PageRail
            presentation={presentation}
            document={document}
            {...(sheetFolds ? { folds: sheetFolds.folds } : {})}
            onGoToPage={onRailGoToPage}
            onCamera={onNavigatorCamera}
          />
          {formFields && (
            <PdfFormLayer
              scene={formScene}
              actions={formActions}
              pages={document.pages}
              contentOf={props.contentOf}
              enabled={formsOn}
              highlight={props.formHighlight !== false}
              currentPageId={presentation.pageId ?? null}
              onReveal={(pageId, point) => controller.current?.goToPage(pageId, point, 'centre')}
            />
          )}
          {formSession && !formSession.preview && authoringForm && drawing && scene && (
            <LiveCamera presentation={presentation}>
              {(camera) => (
                <PdfFormAuthoringLayer
                  form={authoringForm}
                  state={formSession}
                  stack={drawing.stack}
                  camera={camera}
                  viewport={scene.size}
                  send={drawing.host.send}
                />
              )}
            </LiveCamera>
          )}
          {props.formProposals && drawing && scene && (
            <LiveCamera presentation={presentation}>
              {(camera) => (
                <PdfFormProposalOverlay
                  stack={drawing.stack}
                  camera={camera}
                  size={scene.size}
                  {...props.formProposals!}
                />
              )}
            </LiveCamera>
          )}
          {tabOrderForm.hasFields && (
            <PdfFormTabOrderBadges scene={formScene} form={tabOrderForm} />
          )}
          {dimensionValue.editor}
          {guides && (
            <PdfGuideLineBadges
              presentation={presentation}
              document={document}
              selection={selection}
              session={guideSession}
              paperUnits={guides.paperUnits}
              run={props.run}
              onMessage={props.onMessage}
              shown={guides.shown}
              editable={active && pagePicks && !modifying && !guides.editRefusal}
            />
          )}
          {foldItems && (
            <PdfFoldOverlay
              items={foldItems}
              document={document}
              scene={varyingFoldScene}
              run={props.run}
              onSelect={(id) => selection.select([id])}
              onMessage={props.onMessage}
              {...(props.onDrawFold ? { onDrawFold: props.onDrawFold } : {})}
            />
          )}
          {simplifyPreview && (
            <PdfSimplifyPreviewOverlay
              preview={simplifyPreview}
              document={document}
              scene={simplifyScene}
            />
          )}
          {badgesArea && (
            <PdfSelectedAreaBadges
              markup={badgesArea}
              document={document}
              scene={areaBadgesScene}
              run={props.run}
              editable={pagePicks && !badgesArea.locked}
              isSelected={() => {
                const { ids } = selection.get()
                return ids.length === 1 && ids[0] === badgesArea.id
              }}
              drawOptions={dimensionDrawOptions}
              picked={edgePicked}
              hovered={hoveredEdge}
              pickedHoles={props.selectedHoles ?? null}
              onEditing={countBadgeEditor}
              onMessage={props.onMessage}
            />
          )}
          {/* The text button stays off a badge being typed in. */}
          {textDimension && dimensionValue.editingId !== textDimension.id && !badgeEditors && (
            <PdfDimensionTextOverlay
              markup={textDimension}
              document={document}
              scene={textScene}
              drawOptions={dimensionDrawOptions}
              run={props.run}
              {...(props.selectedCountPoints
                ? { selectedCountPoints: props.selectedCountPoints }
                : {})}
              {...(edgePicked?.markupId === textDimension.id
                ? { selectedEdges: edgePicked.edges }
                : {})}
              {...(props.onEditFields ? { onEditFields: props.onEditFields } : {})}
            />
          )}
          {goLink && props.onLinkClick && (
            <PdfLinkGoButton
              link={goLink}
              document={document}
              scene={linkScene}
              onGo={(newTab) =>
                newTab && props.onLinkOpen
                  ? props.onLinkOpen(goLink.id, goLink.pageId)
                  : props.onLinkClick?.(goLink.id, goLink.pageId)
              }
            />
          )}
          {movesWithBadges && props.modifyMeasurement && (
            <PdfMarkupModifyBadges
              store={modify}
              selection={selection}
              run={props.run}
              document={document}
              hiddenLayerIds={hiddenLayerIds}
              presentation={presentation}
              scene={modifyBadgeScene}
              measurement={props.modifyMeasurement}
            />
          )}
          {drawingHere && drawing && scene && (
            <DrawingToolBadges
              drawing={drawing}
              document={props.document}
              presentation={presentation}
              scene={scene}
            />
          )}
        </div>
      </ContextMenuTrigger>
      {props.contextMenu?.content}
    </ContextMenu>
  )
  // Always the same wrapper, so turning the rulers on or off never mounts the page view again.
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      {body}
      {/* Before the rulers, at their height: they cover the lines where a bar pushes them down. */}
      <PdfCrosshairs presentation={presentation} canvasRef={root} />
      {rulers && (
        <PdfRulers
          presentation={presentation}
          document={document}
          {...(sheetFolds ? { folds: sheetFolds.folds } : {})}
          canvasRef={root}
          paperUnits={rulers.paperUnits}
          run={props.run}
          onMessage={props.onMessage}
          editRefusal={rulers.editRefusal}
          selectionColor={colors.selection}
          {...(rulers.onRulerDragStart ? { onRulerDragStart: rulers.onRulerDragStart } : {})}
        />
      )}
    </div>
  )
}

/** Renders `children` with the presentation's live camera, on every change of it. */
function LiveCamera({
  presentation,
  children,
}: {
  presentation: PdfPresentation
  children(camera: PdfCamera): ReactNode
}) {
  return children(usePdfLiveCamera(presentation.id, presentation.camera))
}

/**
 * Inside the canvas: the shown stack and the pane size, for the fold lines drawn over the pane
 * (`PageFoldLines`, HTML in the pane, not the canvas).
 */
function FoldSceneBridge({
  onScene,
}: {
  onScene(scene: { stack: PageStack; size: ViewportSize } | null): void
}) {
  const { stack, size } = usePdfPageScene()
  useLayoutEffect(() => {
    onScene({ stack, size })
  }, [stack, size.width, size.height])
  useEffect(() => () => onScene(null), [])
  return null
}

/**
 * Space tapped on the canvas in Select mode (`PdfPaneProps.onSelectionSpace`). The pointer's last
 * place over the canvas is kept and read at the tap, so a hover needs no selection and costs
 * nothing until then (CI3).
 */
function SelectionSpace(props: {
  onSpace: NonNullable<PdfPaneProps['onSelectionSpace']>
  onEnter?: () => boolean
  markups: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
  pickSkip: PdfPickSkip | null
  onlyMarkupId: string | null
}) {
  const scene = usePdfPageScene()
  const { canvas } = scene
  const pointer = useRef<{ clientX: number; clientY: number } | null>(null)
  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      pointer.current = { clientX: event.clientX, clientY: event.clientY }
    }
    const leave = () => {
      pointer.current = null
    }
    return listenElement(canvas, { pointermove: move, pointerleave: leave })
  }, [canvas])
  usePdfToolCanvasKeys({
    canvas,
    typing: null,
    space: true,
    ...(props.onEnter ? { enter: props.onEnter } : {}),
    send: (event) => {
      const at = pointer.current
      const hovered = at
        ? countItemUnder(
            scene.stack,
            {
              byPage: markupsByPage(props.markups),
              hiddenLayerIds: props.hiddenLayerIds,
              skip: props.pickSkip,
            },
            scene.toStack(at),
            scene.mmPerPixel,
            props.onlyMarkupId,
          )
        : null
      props.onSpace(event.type === 'typed' && !!event.shift, hovered)
    },
  })
  return null
}

function DrawingToolBadges({
  drawing,
  document,
  presentation,
  scene,
}: {
  drawing: PdfPaneDrawing
  document: PdfDocument
  presentation: PdfPresentation
  scene: { canvas: HTMLCanvasElement; size: ViewportSize }
}) {
  const camera = usePdfLiveCamera(presentation.id, presentation.camera)
  // A digit opens the tool's badge and Space reaches the tool, as in the builder (PSM-3 gaps).
  usePdfToolCanvasKeys({
    canvas: scene.canvas,
    typing: drawing.typing ?? null,
    space: !!drawing.space,
    send: drawing.host.send,
  })
  return (
    <PdfToolBadges
      preview={drawing.host.preview}
      stack={drawing.stack}
      camera={camera}
      viewport={scene.size}
      canvas={scene.canvas}
      context={drawing.measurement}
      document={document}
      send={drawing.host.send}
    />
  )
}

/**
 * Reports the page point under the cursor (paste at the cursor), also while files are dragged over
 * the pane (an image lands where it is dropped).
 */
function PointerTracker({ onPointer }: { onPointer(pointer: PdfPanePointer | null): void }) {
  const scene = usePdfPageScene()
  const latest = useRef({ scene, onPointer })
  latest.current = { scene, onPointer }
  const { canvas } = scene
  useEffect(() => {
    const move = (event: PointerEvent | DragEvent) => {
      const at = latest.current.scene.pagePointAt(event)
      latest.current.onPointer(at ? { pageId: at.pageId, point: at.point } : null)
    }
    const leave = () => latest.current.onPointer(null)
    const stop = listenElement(canvas, {
      pointermove: move,
      pointerleave: leave,
      dragover: move,
      dragleave: leave,
    })
    return () => {
      stop()
      leave()
    }
  }, [canvas])
  return null
}
