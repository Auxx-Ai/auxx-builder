/**
 * Grips and drag move of the selected markups (PDF-2 brief, P2-j), mounted in the page view's
 * `overlays.grips` slot. WIRING for `P2-m`:
 *
 * ```tsx
 * overlays={{ grips: <PdfMarkupGrips document={doc} selection={store} run={run}
 *   enabled={selectTool} hiddenLayerIds={hidden} colors={colors} onMessage={showStatus} /> }}
 * ```
 *
 * - One selected, unlocked markup on a shown layer gets its grips (`./grips`), drawn by the
 *   building editor's `AnnotationGrips` (decision 14); a drag previews the edited markup and the
 *   release saves one `setMarkupGeometriesMutation` (one undo step). Grip points snap to the other
 *   markups (decision 7; Alt: free) and may lie past the page's edge (decision 6). A grip with a
 *   fixed neighbour (a line end, a vertex, a leader's tip from its knee, a knee from the middle of
 *   the box side its landing leaves) follows the snap menu's angle from it, Shift inverting
 *   orthogonal, as when drawing (`markupGripAnchor`).
 * - A press on a selected markup and a drag moves the selection (`./drag`); ⌘/Ctrl or Alt held at
 *   the drop copies it. The press is claimed through the pick registry's `model` layer (`owns`), so
 *   the page interactions start no marquee; a press without travel selects as a click does.
 * - Escape during a drag ends it with nothing saved.
 * - A selected markup group (P4-f: the selection is exactly one group of two markups or more, none
 *   locked or on a hidden layer) gets the group grips (`./group-grips`): a centre grip that moves
 *   it and a rotate grip above it, saved as one `transformMarkupsMutation`.
 * - Snapping of existing markups: the body drag and the move grips snap by the markup's own points
 *   (`./drag`, `./grip-snap`), the rotate grips as Rotate's ray, with the own points, the glyph and
 *   the guides drawn by `PdfSnapMarks`.
 * - Nodes: with one polyline, polygon, cloud, Linear, area, perimeter or zone selected, ⌘/Ctrl
 *   click on one of its nodes (its grip, or the line there) removes it and on one of its edges adds
 *   a node at the nearest point (`./nodes`), one undo step each; ⌘/Ctrl held over an edge shows the
 *   new node where a click would add it. ⌘/Ctrl click elsewhere still toggles the selection, and a
 *   press with travel still copies.
 * - Selection options: the press is taken by the first markup a click would pick (`pickSkip`), or
 *   where only skipped markups lie by a selected one of them (one Tab reached); a press without
 *   travel merges as the page interactions' click (`selectionBehaviour`: Select Multiple takes a
 *   selected markup out, Select group members selects the markup itself). Only selected markups
 *   drag, so Drag on selection off changes nothing here: a press on an unselected markup is already
 *   the marquee's.
 */
import { listenElement } from '../../ui/lib/listen-element'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerWindow } from '../../app-windows/owner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DRAG_START_PX } from '../../config/editor-policy'
import { firstClickable } from '../../editor/cursor-candidates'
import type { Point2 } from '../../geometry/vec2'
import { AnnotationGrips } from '../../scene/primitives/annotation-grips'
import { leaveEditGroupFor } from '../interaction/page-interactions'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { cycledItemOn } from '../../scene/interaction/pick-registry'
import { beyondDragThreshold, releaseCapture } from '../../scene/interaction/pointer-drag'
import { pickModifier } from '../../scene/touch-select'
import type { Transform2D } from '../../editor/actions/transform'
import { seamPieceShown, selectedGroupId } from '../commands/group-rules'
import {
  fitMarkupBoxesToTextMutation,
  setMarkupGeometriesMutation,
  transformedMarkup,
  transformMarkupsMutation,
} from '../commands/markups'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfPickSkip } from '../interaction/pick-groups'
import {
  cycledLengthSegmentOn,
  markupCandidatesAt,
  markupsByPage,
  reachableLengthString,
} from '../interaction/picking'
import {
  DEFAULT_PDF_SELECTION_BEHAVIOUR,
  type PdfSelectionBehaviour,
  pdfClickMerge,
  selectClickedMarkup,
  selectClickedString,
  takesLengthString,
} from '../interaction/selection-behaviour'
import { wholeLengthString } from '../commands/dimension-strings'
import { isTouchPointer } from '../../ui/lib/pointer-kind'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PdfSelectionStore, usePdfSelectionContent } from '../interaction/selection'
import { MARKUP_LAYER_Z, MarkupLayer, type MarkupHaloColors } from '../markups/render/markup-layer'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { useRestingTakeoff3dPreview } from '../takeoff-3d/preview-store'
import type { PageSlot } from '../view/page-layout'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'
import { markupDragDrop, markupDragPoints, markupDragPreview } from './drag'
import { stitchPreviewOnShown } from './stitch-modify'
import type { SeamFrame } from '../takeoff/seam-cut'
import { pressOnPickableEdge } from './edge-picking'
import { type GroupGripKey, groupExtent, groupGripTransform, groupGrips } from './group-grips'
import {
  groupMoveGripPoints,
  markupMoveGripPoints,
  snapMoveGrip,
  snapRotateGrip,
} from './grip-snap'
import {
  gripSnapMode,
  gripTurnCenter,
  isClickOnlyGrip,
  markupBox,
  type MarkupGripKey,
  markupGripAnchor,
  markupGripEdit,
  markupGrips,
} from './grips'
import { isDimensionMeasurementMarkup, PdfMeasureGripSet } from './measure-grips'
import type { PdfSnapContent } from '../snap/content'
import { PdfLabelGripSet, takesLabelGrip } from './label-grip'
import {
  nodeGhostAt,
  nodeModifier,
  nodeOfGripKey,
  nodeToleranceMm,
  runNodeClick,
} from './node-click'
import { hasNodes, type PdfNodeMarkup } from './nodes'
import { pageSketchPlane } from './page-plane'
import { movingSnapMarksOf, PdfSnapMarks, type PdfSnapMarksState, snapMarksOf } from './snap-marks'
import {
  type PdfMovingPoint,
  type PdfPointSnap,
  pdfSnapRadius,
  snapPdfPoint,
} from '../snap/provider'

export interface PdfMarkupGripsProps {
  document: PdfDocument
  selection: PdfSelectionStore
  run: PdfRunCommand
  /** The Select tool is on (no drawing or modify tool, no pan mode). */
  enabled: boolean
  hiddenLayerIds?: ReadonlySet<string>
  colors: MarkupHaloColors
  /** A refusal after a drop or a grip release (null: clear). */
  onMessage?(message: string | null): void
  /** Point snapping (`createPdfPointSnap` with the tab's content; default: markups only). */
  snap?: PdfPointSnap
  /** Draws the previewed markups (`measurementDrawer(document)` for measurements). */
  drawMarkup?: MarkupBatchDrawer
  /** The selected count's selected points: their grips are drawn round. */
  selectedCountPoints?: readonly number[]
  /**
   * Align to linework for a count point's turn grip: the nearest line's angle (mod 90°) around
   * `center`, or null (the switch off, no line near).
   */
  countAlignment?(markup: PdfMarkup, center: Point2, mmPerPixel: number): number | null
  /** The tab's snap content: printed dimension lines a dragged dimension line aligns to (DLS7). */
  snapContent?: PdfSnapContent
  /** A grip pressed and released without a drag (a count point, a polylength's `+`). */
  onGripClick?(markup: PdfMarkup, key: MarkupGripKey, pointer: { shiftKey: boolean }): void
  /** What the Select tool's picks skip; absent: nothing. */
  pickSkip?: PdfPickSkip | null
  /** The Selection options' behaviour switches (PSO3, PSO15); absent: today's behaviour. */
  selectionBehaviour?: PdfSelectionBehaviour | null
  /**
   * Open note popups are shown: a press on one is the popup's own (`PdfNotePopups`), never the drag
   * of a selected markup under it.
   */
  notePopups?: boolean
  /**
   * The stitched plan of the tab while Stitch is on: a drag moves a selection over its sheets
   * whole. Absent or null: one page.
   */
  stitch?: SeamFrame | null
}

const NO_HIDDEN: ReadonlySet<string> = new Set()
/** Above the markups and the tool preview: preview markups drawn by grips and drags. */
const PREVIEW_Z = MARKUP_LAYER_Z + 1

export function PdfMarkupGrips(props: PdfMarkupGripsProps) {
  const scene = usePdfPageScene()
  const selection = usePdfSelectionContent(props.selection)
  const hidden = props.hiddenLayerIds ?? NO_HIDDEN
  const [preview, setPreview] = useState<PdfMarkup[]>([])
  const drag = useMarkupDrag(props, setPreview)
  useRestingTakeoff3dPreview(preview, drag.copying.current)
  const dragging = drag.dragging
  const dragSlot = drag.pageId ? scene.stack.byId.get(drag.pageId) : undefined

  const gripped = useMemo(() => {
    if (!props.enabled) return null
    // A linked item is selected whole: the grips are its piece's on the page shown. A whole Linear
    // string is selected (DL5): the grips of its first segment, the one clicked, with every witness
    // of the string and its line.
    const string = wholeLengthString(props.document, selection.ids)
    const markup = string
      ? props.document.records.markups.find((item) => item.id === selection.ids[0])
      : seamPieceShown(props.document.records.markups, selection.ids, (pageId) =>
          scene.stack.byId.has(pageId),
        )
    if (!markup || markup.locked || hidden.has(markup.layerId)) return null
    return markup
  }, [props.enabled, props.document, selection.ids, hidden, scene.stack])
  const slot = gripped ? scene.stack.byId.get(gripped.pageId) : undefined
  const group = useMemo(() => {
    if (!props.enabled || selection.ids.length < 2) return null
    const records = props.document.records
    const groupId = selectedGroupId(records, selection.ids)
    if (!groupId) return null
    const wanted = new Set(selection.ids)
    const markups = records.markups.filter((m) => wanted.has(m.id))
    if (markups.some((m) => m.locked || hidden.has(m.layerId))) return null
    return { groupId, markups }
  }, [props.enabled, props.document, selection.ids, hidden])
  const groupSlot = group ? scene.stack.byId.get(group.markups[0].pageId) : undefined

  const stitch = props.stitch ?? null
  const previewSlots = useMemo(() => {
    // A piece on a sheet drawn around the shown one shows on it, where it will land.
    const shown = stitchPreviewOnShown(preview, stitch, (pageId) => scene.stack.byId.has(pageId))
    const byPage = markupsByPage(shown)
    return [...byPage].flatMap(([pageId, markups]) => {
      const pageSlot = scene.stack.byId.get(pageId)
      return pageSlot ? [{ slot: pageSlot, markups }] : []
    })
  }, [preview, scene.stack, stitch])
  const previewIds = useMemo(() => new Set(preview.map((m) => m.id)), [preview])

  return (
    <>
      {gripped && slot && !dragging && isDimensionMeasurementMarkup(gripped) && (
        <PdfMeasureGripSet
          key={gripped.id}
          markup={gripped}
          slot={slot}
          {...props}
          onPreview={setPreview}
        />
      )}
      {gripped && slot && !dragging && !isDimensionMeasurementMarkup(gripped) && (
        <MarkupGripSet
          key={gripped.id}
          markup={gripped}
          slot={slot}
          {...props}
          onPreview={(markup) => setPreview(markup ? [markup] : [])}
        />
      )}
      {gripped && slot && !dragging && takesLabelGrip(gripped) && (
        <PdfLabelGripSet
          key={`label:${gripped.id}`}
          markup={gripped}
          slot={slot}
          document={props.document}
          run={props.run}
          {...(props.onMessage ? { onMessage: props.onMessage } : {})}
          onPreview={setPreview}
        />
      )}
      {group && groupSlot && !dragging && (
        <GroupGripSet
          key={group.groupId}
          groupId={group.groupId}
          markups={group.markups}
          slot={groupSlot}
          {...props}
          onPreview={setPreview}
        />
      )}
      {dragSlot && <PdfSnapMarks slot={dragSlot} marks={drag.marks} />}
      {previewSlots.map(({ slot: pageSlot, markups }) => (
        <MarkupLayer
          key={`preview:${pageSlot.pageId}`}
          slot={pageSlot}
          markups={markups}
          selectedIds={previewIds}
          colors={props.colors}
          z={PREVIEW_Z}
          renderOrder={PDF_PAGE_OVERLAY_ORDER.grips}
          {...(props.drawMarkup ? { drawMarkup: props.drawMarkup } : {})}
        />
      ))}
    </>
  )
}

/**
 * ⌘/Ctrl held over the one selected chain markup (N6): the new node drawn where a click would add
 * it, the cursor `copy` over an edge and `pointer` over a node. Reads only; nothing is saved.
 */
function useNodeGhost(markup: PdfMarkup, slot: PageSlot): PdfSnapMarksState | null {
  const scene = usePdfPageScene()
  const latest = useRef({ markup, scene })
  latest.current = { markup, scene }
  const [ghost, setGhost] = useState<Point2 | null>(null)
  const { canvas } = scene
  useEffect(() => {
    if (!hasNodes(markup.kind)) return
    let last: { clientX: number; clientY: number } | null = null
    // Whether this hook set the cursor (it clears only its own).
    let cursor = false
    const setCursor = (value: string) => {
      if (!value && !cursor) return
      cursor = !!value
      canvas.style.cursor = value
    }
    const update = (modifier: boolean) => {
      const { markup: m, scene: s } = latest.current
      const at = last && modifier ? s.toPageMm(slot.pageId, s.toStack(last)) : null
      const shown = at ? nodeGhostAt(m as PdfNodeMarkup, at, nodeToleranceMm(s.mmPerPixel)) : null
      setGhost(shown?.kind === 'add' ? shown.point : null)
      setCursor(shown ? (shown.kind === 'add' ? 'copy' : 'pointer') : '')
      s.invalidate()
    }
    const move = (event: PointerEvent) => {
      last = { clientX: event.clientX, clientY: event.clientY }
      update(nodeModifier(event) && event.buttons === 0)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Meta' || event.key === 'Control') update(event.type === 'keydown')
    }
    const leave = () => {
      last = null
      update(false)
    }
    const stopCanvas = listenElement(canvas, { pointermove: move, pointerleave: leave })
    const stops = [
      listenAppWindows('window', 'keydown', key),
      listenAppWindows('window', 'keyup', key),
    ]
    return () => {
      stopCanvas()
      for (const stop of stops) stop()
      setCursor('')
    }
  }, [canvas, markup.kind, slot.pageId])
  return ghost ? { point: ghost, glyph: null, guides: [], anchor: ghost } : null
}

function MarkupGripSet(
  props: PdfMarkupGripsProps & {
    markup: PdfMarkup
    slot: PageSlot
    onPreview(markup: PdfMarkup | null): void
  },
) {
  const { markup, slot } = props
  const { canvas } = usePdfPageScene()
  const plane = useMemo(() => pageSketchPlane(slot, PREVIEW_Z), [slot])
  const latest = useRef(props)
  latest.current = props
  const except = useMemo(() => new Set([markup.id]), [markup.id])
  const [marks, setMarks] = useState<PdfSnapMarksState | null>(null)
  const ghost = useNodeGhost(markup, slot)
  return (
    <>
      <AnnotationGrips<MarkupGripKey, PdfMarkup>
        id={markup.id}
        hook="pdf-markup"
        plane={plane}
        grips={(mmPerPixel) =>
          markupGrips(latest.current.markup, mmPerPixel, latest.current.selectedCountPoints)
        }
        onClick={(key, pointer) => {
          const l = latest.current
          // ⌘/Ctrl click on a vertex grip removes the node.
          const node = nodeModifier(pointer) ? nodeOfGripKey(key) : null
          if (node && runNodeClick(l, l.markup.id, { x: 0, y: 0 }, 0, node)) return
          l.onGripClick?.(l.markup, key, { shiftKey: pointer.shiftKey })
        }}
        onDoubleClick={(key, pointer) => {
          // A text box's or callout's corner or side: the box fits to its text (Fit box to text).
          const l = latest.current
          const kind = l.markup.kind
          if (kind !== 'text-box' && kind !== 'callout') return
          if (!key.startsWith('corner-') && !key.startsWith('side-')) return
          // Under a finger the grips cover most of a small box: its double tap opens the text.
          if (isTouchPointer()) {
            const { clientX, clientY } = pointer
            canvas.dispatchEvent(
              new (ownerWindow(canvas).MouseEvent)('dblclick', {
                bubbles: true,
                cancelable: true,
                clientX,
                clientY,
              }),
            )
            return
          }
          l.onMessage?.(l.run(fitMarkupBoxesToTextMutation([l.markup.id])))
        }}
        edit={(key, raw, pointer) => {
          const l = latest.current
          if (isClickOnlyGrip(key)) return null
          let point: Point2 = raw
          const snap = l.snap ?? snapPdfPoint
          const mode = gripSnapMode(key)
          const box = markupBox(l.markup)
          const center = mode === 'ray' ? gripTurnCenter(l.markup, key) : null
          const page = {
            document: l.document,
            pageId: l.markup.pageId,
            mmPerPixel: pointer.mmPerPixel,
            exceptIds: except,
            hiddenLayerIds: l.hiddenLayerIds,
            free: pointer.altKey,
          }
          if (mode === 'moving' && box) {
            // The move grip: the body drag's rule, by the markup's own points.
            const moved = snapMoveGrip(
              snap,
              page,
              markupMoveGripPoints(l.document, l.markup, snap),
              box.center,
              raw,
            )
            point = moved.point
            setMarks(movingSnapMarksOf(moved.moved, point))
          } else if (mode === 'ray' && center && !pointer.shiftKey) {
            // The rotate grip (a count point's turn grip): Rotate's ray from the center (Shift
            // keeps its own steps).
            const turned = snapRotateGrip(snap, { ...page, point: raw }, center)
            point = turned.point
            setMarks({
              point: turned.ray.point,
              glyph: turned.ray.glyph,
              guides: turned.ray.guides,
            })
          } else if (mode === 'point') {
            // The angle setting and Shift apply from the grip's fixed neighbour, as when drawing.
            const anchor = markupGripAnchor(l.markup, key, raw)
            const snapped = (l.snap ?? snapPdfPoint)({
              document: l.document,
              pageId: l.markup.pageId,
              point,
              mmPerPixel: pointer.mmPerPixel,
              exceptIds: except,
              hiddenLayerIds: l.hiddenLayerIds,
              free: pointer.altKey,
              ...(anchor
                ? {
                    from: anchor.from,
                    previousSegment: anchor.previousSegment,
                    shift: pointer.shiftKey,
                  }
                : {}),
            })
            point = snapped.point
            setMarks(snapMarksOf(snapped))
          }
          const countAlignRad =
            key.startsWith('turn-') && center && !pointer.shiftKey
              ? (l.countAlignment?.(l.markup, center, pointer.mmPerPixel) ?? null)
              : null
          const geometry = markupGripEdit(l.markup, key, point, { ...pointer, countAlignRad })
          return geometry ? ({ ...l.markup, geometry } as PdfMarkup) : null
        }}
        onPreview={(edited) => {
          if (!edited) {
            setMarks(null)
            ;(latest.current.snap ?? snapPdfPoint).release()
          }
          latest.current.onPreview(edited)
        }}
        onCommit={(edited) => {
          const l = latest.current
          const refusal = l.run(
            setMarkupGeometriesMutation([{ id: edited.id, geometry: edited.geometry }]),
          )
          l.onMessage?.(refusal)
        }}
      />
      <PdfSnapMarks slot={slot} marks={marks ?? ghost} />
    </>
  )
}

function GroupGripSet(
  props: PdfMarkupGripsProps & {
    groupId: string
    markups: PdfMarkup[]
    slot: PageSlot
    onPreview(markups: PdfMarkup[]): void
  },
) {
  const plane = useMemo(() => pageSketchPlane(props.slot, PREVIEW_Z), [props.slot])
  const latest = useRef(props)
  latest.current = props
  type GroupEdit = { ids: string[]; transform: Transform2D; markups: PdfMarkup[] }
  const except = useMemo(() => new Set(props.markups.map((m) => m.id)), [props.markups])
  const [marks, setMarks] = useState<PdfSnapMarksState | null>(null)
  return (
    <>
      <AnnotationGrips<GroupGripKey, GroupEdit>
        id={`group:${props.groupId}`}
        hook="pdf-markup-group"
        plane={plane}
        grips={(mmPerPixel) => groupGrips(latest.current.markups, mmPerPixel)}
        edit={(key, raw, pointer) => {
          const l = latest.current
          const snap = l.snap ?? snapPdfPoint
          const center = groupExtent(l.markups)?.center
          let point: Point2 = raw
          const page = {
            document: l.document,
            pageId: l.markups[0].pageId,
            mmPerPixel: pointer.mmPerPixel,
            exceptIds: except,
            hiddenLayerIds: l.hiddenLayerIds,
            free: pointer.altKey,
          }
          if (center && key === 'move') {
            // The body drag's rule, by the corners and center of the group's box.
            const moved = snapMoveGrip(snap, page, groupMoveGripPoints(l.markups), center, raw)
            point = moved.point
            setMarks(movingSnapMarksOf(moved.moved, point))
          } else if (center && key === 'rotate' && !pointer.shiftKey) {
            const turned = snapRotateGrip(snap, { ...page, point: raw }, center)
            point = turned.point
            setMarks({
              point: turned.ray.point,
              glyph: turned.ray.glyph,
              guides: turned.ray.guides,
            })
          }
          const transform = groupGripTransform(l.markups, key, point, pointer)
          if (!transform) return null
          try {
            const markups = l.markups.map((markup) => transformedMarkup(markup, transform))
            return { ids: l.markups.map((markup) => markup.id), transform, markups }
          } catch {
            return null
          }
        }}
        onPreview={(edit) => {
          if (!edit) {
            setMarks(null)
            ;(latest.current.snap ?? snapPdfPoint).release()
          }
          latest.current.onPreview(edit?.markups ?? [])
        }}
        onCommit={(edit) => {
          const l = latest.current
          l.onMessage?.(l.run(transformMarkupsMutation(edit.ids, edit.transform)))
        }}
      />
      <PdfSnapMarks slot={props.slot} marks={marks} />
    </>
  )
}

const DRAG = { px: DRAG_START_PX.item, touch: true } as const

/**
 * Drag move of the selection from a press on a selected markup: whether a drag runs, and the snap
 * marks of the move (the own points, the glyph and the guides) with the page they are on.
 */
function useMarkupDrag(
  props: PdfMarkupGripsProps,
  setPreview: (markups: PdfMarkup[]) => void,
): {
  dragging: boolean
  copying: { readonly current: boolean }
  marks: PdfSnapMarksState | null
  pageId: string | null
} {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene, setPreview })
  latest.current = { props, scene, setPreview }
  const [dragging, setDragging] = useState(false)
  const [shown, setShown] = useState<{ marks: PdfSnapMarksState; pageId: string } | null>(null)
  // The drag copies (Alt, ⌘/Ctrl): its preview's markups are copies under their originals' ids.
  const copying = useRef(false)
  const { canvas } = scene
  const { enabled } = props

  useEffect(() => {
    if (!enabled) return
    const now = () => latest.current
    const hitAt = (event: MouseEvent) => {
      const { props: p, scene: s } = now()
      const list = markupCandidatesAt(
        s.stack,
        {
          byPage: markupsByPage(p.document.records.markups),
          hiddenLayerIds: p.hiddenLayerIds,
          skip: p.pickSkip ?? null,
          notePopups: !!p.notePopups,
          selected: p.selection,
        },
        s.toStack(event),
        s.mmPerPixel,
      )
      // A skipped markup never takes the press from a pickable one over it; selected (by Tab), it
      // still drags where nothing pickable lies (PSO5, PSO6).
      return (firstClickable(list) ?? list.find((hit) => p.selection.has(hit.itemId)) ?? null) as
        | (typeof list)[number]
        | null
    }
    const selectedHit = (event: MouseEvent) => {
      // Tab stepped to a markup that is not selected: the click is the page's, which selects it.
      const cycled = cycledItemOn(canvas)
      if (cycled && !now().props.selection.has(cycled)) return null
      const hit = hitAt(event)
      // A press on an open note popup is the popup's (move, resize, close), not a drag.
      if (!hit || hit.popup || !now().props.selection.has(hit.itemId)) return null
      // ⌘/Ctrl-click on a selected link follows it (the page interactions): not a drag.
      const linkCommand = (event.metaKey || event.ctrlKey) && !event.shiftKey
      if (
        linkCommand &&
        now().props.document.records.markups.some(
          (markup) => markup.id === hit.itemId && markup.kind === 'link',
        )
      )
        return null
      return hit
    }

    let press: {
      pointer: number
      itemId: string
      pageId: string
      start: { x: number; y: number }
      startPage: Point2
      /** The own points the move snaps by, where they were at the press. */
      points: PdfMovingPoint[]
      moved: boolean
      delta: Point2
    } | null = null

    const context = () => {
      const { props: p } = now()
      // Stitch on: the drag's delta is in the pressed sheet's mm.
      const stitch = p.stitch && press ? { stitch: { frame: p.stitch, pageId: press.pageId } } : {}
      return { document: p.document, ids: p.selection.get().ids, ...stitch }
    }
    const deltaAt = (event: PointerEvent): Point2 | null => {
      if (!press) return null
      const { props: p, scene: s } = now()
      const at = s.toPageMm(press.pageId, s.toStack(event))
      if (!at) return null
      // The move snaps by the markup's own points, not by the pressed spot.
      const raw = { x: at.x - press.startPage.x, y: at.y - press.startPage.y }
      const snapped = (p.snap ?? snapPdfPoint).moving(
        {
          document: p.document,
          pageId: press.pageId,
          mmPerPixel: s.mmPerPixel,
          exceptIds: new Set(p.selection.get().ids),
          hiddenLayerIds: p.hiddenLayerIds,
          free: event.altKey,
          pointerType: event.pointerType,
        },
        press.points,
        raw,
      )
      setShown({ marks: movingSnapMarksOf(snapped, at), pageId: press.pageId })
      canvas.dataset.pdfOwnPoints = String(snapped.own.length)
      canvas.dataset.pdfSnapGlyph = snapped.glyph ?? ''
      return snapped.delta
    }
    const end = () => {
      if (press?.moved) releaseCapture(canvas, press.pointer)
      press = null
      copying.current = false
      setDragging(false)
      setShown(null)
      delete canvas.dataset.pdfOwnPoints
      delete canvas.dataset.pdfSnapGlyph
      now().setPreview([])
      now().scene.invalidate()
    }

    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && !!selectedHit(event),
    )
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      if (event.pointerType === 'touch' && !event.isPrimary) return
      const hit = selectedHit(event)
      if (!hit) return
      const { props: p, scene: s } = now()
      const startPage = s.toPageMm(hit.pageId, s.toStack(event))
      if (!startPage) return
      const snap = p.snap ?? snapPdfPoint
      snap.release()
      const points = markupDragPoints(
        p.document,
        p.selection.get().ids,
        hit.itemId,
        startPage,
        pdfSnapRadius({ mmPerPixel: s.mmPerPixel, pointerType: event.pointerType }),
        snap,
      )
      // A press on an own point picks it for the drag: it is marked from the press (E3).
      setShown({
        marks: {
          point: startPage,
          glyph: null,
          guides: [],
          own: points.map((point) => ({ point: point.point, active: points.length === 1 })),
        },
        pageId: hit.pageId,
      })
      press = {
        pointer: event.pointerId,
        itemId: hit.itemId,
        pageId: hit.pageId,
        start: { x: event.clientX, y: event.clientY },
        startPage,
        points,
        moved: false,
        delta: { x: 0, y: 0 },
      }
    }
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      if (!press.moved) {
        if (
          !beyondDragThreshold(
            press.start,
            { x: event.clientX, y: event.clientY },
            DRAG,
            event.pointerType,
          )
        )
          return
        press.moved = true
        canvas.setPointerCapture?.(event.pointerId)
        setDragging(true)
      }
      const delta = deltaAt(event)
      if (!delta) return
      press.delta = delta
      const copy = event.altKey || event.metaKey || event.ctrlKey
      const shown = markupDragPreview(context(), delta, copy)
      copying.current = copy
      // The preview's refusal is reported once, at the drop, not on every move.
      now().setPreview(shown.markups)
      now().scene.invalidate()
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const { props: p } = now()
      if (!press.moved) {
        // ⌘/Ctrl click on the one selected chain markup's node or edge.
        if (
          nodeModifier(event) &&
          runNodeClick(p, press.itemId, press.startPage, nodeToleranceMm(now().scene.mmPerPixel))
        ) {
          end()
          return
        }
        // ⇧ on an edge of the selected area picks the edge (`PdfEdgePicking`, ET8), not the markup.
        if (
          event.shiftKey &&
          pressOnPickableEdge(
            p.document,
            p.selection.get().ids,
            p.hiddenLayerIds ?? new Set(),
            press.startPage,
            now().scene.mmPerPixel,
            event.pointerType,
          )
        ) {
          end()
          return
        }
        // A press without travel: the click the page interactions yielded. On a Length of a string
        // it takes the whole string, unless Tab made the one segment current (DL5).
        const behaviour = p.selectionBehaviour ?? DEFAULT_PDF_SELECTION_BEHAVIOUR
        const merge = pdfClickMerge(pickModifier(event, false, 'pdf'), behaviour)
        leaveEditGroupFor(p.selection, press.itemId)
        const string =
          cycledLengthSegmentOn(canvas) === press.itemId
            ? null
            : reachableLengthString(
                {
                  byPage: markupsByPage(p.document.records.markups),
                  hiddenLayerIds: p.hiddenLayerIds,
                  skip: p.pickSkip ?? null,
                },
                press.pageId,
                press.itemId,
                (id) => takesLengthString(p.selection, id, behaviour),
              )
        if (string) selectClickedString(p.selection, string, merge, behaviour)
        else selectClickedMarkup(p.selection, press.itemId, merge, behaviour)
        end()
        return
      }
      const copy = event.altKey || event.metaKey || event.ctrlKey
      const drop = markupDragDrop(context(), press.delta, copy)
      end()
      if (!drop) return
      if ('error' in drop) {
        p.onMessage?.(drop.error)
        return
      }
      const refusal = p.run(drop.commit.mutation)
      p.onMessage?.(refusal)
      if (!refusal) p.selection.select(drop.commit.selectIds)
    }
    const cancel = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) end()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !press?.moved) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
    })
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      end()
      stopCanvas()
      stopKeys()
    }
  }, [canvas, enabled])

  return { dragging, copying, marks: shown?.marks ?? null, pageId: shown?.pageId ?? null }
}
