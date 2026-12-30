/**
 * The running Move, Copy, Array, Rotate, Scale or Mirror tool on markups in the page view (PDF-2
 * brief, P2-j; Array and Mirror), mounted in the page view's `overlays.tool` slot next to the
 * drawing tools. WIRING for `P2-m`:
 *
 * ```tsx
 * const modify = pdfModifyStore(presentationId)
 * const host = { store: modify, selection, run, context: () => ({ document, ids: selection.get().ids }) }
 * // Edit › Move / Copy / Rotate / Scale and the MV, CO, RO, RE chords:
 * beginPdfMarkupModify(host, 'move')
 * // the action bar: pdfModifyStatus(usePdfModifyState(modify)); Cancel → cancelPdfMarkupModify,
 * // Accept → pdfMarkupModifyKey(host, 'enter')
 * overlays={{ tool: <PdfMarkupModifyOverlay store={modify} … /> }}
 * ```
 *
 * While a tool has its members (after the selection step) the overlay claims every press on the
 * canvas through the pick registry's `dimensions` layer, so the page interactions neither select
 * nor start a marquee; in the selection step they select as usual and Enter confirms. Points are
 * the members' page mm, snapped to the other markups (Alt: free). Enter and Escape go to the tool
 * (capture phase, before the page interactions' Escape). The preview draws the markups as the click
 * would leave them with the builder's marks (`./pdf-transform-marks`): Rotate's and Scale's cross,
 * rays, arc and factor line; Move's, Copy's, Array's and a drawn Mirror axis's Start dot and solid
 * line, with Move's dashed originals and the three's dimension lines; a picked Mirror axis stays
 * solid in the selection color. A line tool draws its picked segment (Align's and Single Trim's
 * reference extended dashed only with `MODIFY_REFERENCE.extendReference`), and Trim/Extend and
 * Align what the hovered second pick's dry run changes, dashed in the selection color (ARX), not
 * its markups; Tab steps through overlapping picks under the cursor. Split's Knife mode draws the
 * cut so far with the live point, every piece it would make in its own tint and a cross where a
 * markup refuses; a double-click applies it, as Enter.
 *
 * Snapping (`./modify-snap`): the picks snap to the selection's own geometry (not Move's
 * destination), the members' own snap points are drawn as hollow markers that follow the preview,
 * the picked base point or origin stays marked with its glyph, Move and Copy land by any own point,
 * and Rotate's rays run through a snapped point or parallel to a segment.
 */
import { listenElement } from '../../ui/lib/listen-element'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument } from '../../app-windows/owner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PDF_SNAP_ACQUIRE } from '../../config/pdf-policy'
import { applyPoint } from '../../editor/actions/transform'
import type { AcquiredPoint } from '../../editor/snap/acquisition'
import {
  type AcquisitionTracker,
  createAcquisitionTracker,
} from '../../editor/snap/acquisition-tracker'
import type { SnapGlyph } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { DRAG_START_PX } from '../../config/editor-policy'
import { registerPickProvider } from '../../scene/interaction/pick-registry'
import { tabIntoBadge } from '../../ui/badge-hand-off'
import { beyondDragThreshold } from '../../scene/interaction/pointer-drag'
import type { PdfRunCommand } from '../inspector/run-command'
import { PdfPageGroup, usePdfPageScene } from '../interaction/page-scene-context'
import type { PdfSelectionStore } from '../interaction/selection'
import { markupDisplayColor } from '../appearance/markup-contrast'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { MARKUP_LAYER_Z, MarkupLayer, type MarkupHaloColors } from '../markups/render/markup-layer'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import { MarkupLine } from '../markups/render/markup-primitives'
import type { PdfDocument } from '../model/document'
import { useRestingTakeoff3dPreview } from '../takeoff-3d/preview-store'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'
import { pdfToolMeasurementSegments } from '../tools/common'
import {
  isMarkupLineSession,
  markupModifyMemberIds,
  markupMoveOriginalIds,
  markupModifyPage,
  markupModifyPointer,
  markupModifyView,
} from './modify-session'
import { createPdfLinePickCycle, type PdfLinePickCycle } from './line-pick'
import { markupModifyOwnPoints, markupModifySnapPlan, snapMarkupModifyPointer } from './modify-snap'
import { markupMoveBadges, markupMoveTabOpensBadge } from './move-badges'
import { moveOriginalLines } from './move-originals'
import { PdfTransformMarks } from './pdf-transform-marks'
import { PdfSnapMarks, type PdfSnapMarksState } from './snap-marks'
import { anchorSquareShown, transformMarkInputAt } from './transform-marks'
import {
  applyPdfModifyStep,
  type PdfModifyHost,
  type PdfModifyStore,
  pdfMarkupModifyKey,
  pdfModifyContext,
  usePdfModifyState,
} from './modify-store'
import { stitchPreviewOnShown } from './stitch-modify'
import type { PdfMarkup } from '../model/markup'
import { type PdfPointSnap, snapPdfPoint } from '../snap/provider'

export interface PdfMarkupModifyOverlayProps {
  store: PdfModifyStore
  document: PdfDocument
  selection: PdfSelectionStore
  run: PdfRunCommand
  hiddenLayerIds?: ReadonlySet<string>
  colors: MarkupHaloColors
  /** The active pane: Enter and Escape act here. */
  active?: boolean
  snap?: PdfPointSnap
  /** Draws the previewed markups (`measurementDrawer(document)` for measurements). */
  drawMarkup?: MarkupBatchDrawer
}

const CLICK = { px: DRAG_START_PX.item, touch: true } as const
const NO_ACQUIRED: readonly AcquiredPoint[] = Object.freeze([])
/** The Knife's piece tints: one per piece, in turn. */
const KNIFE_TINTS = ['#e8590c', '#1971c2', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599'] as const
const KNIFE_REFUSAL_COLOR = '#e03131'
/** Half the size of the Knife's refusal cross, px. */
const REFUSAL_MARK_PX = 5

function textTarget(event: KeyboardEvent): boolean {
  return (
    isHTMLElement(event.target) &&
    !!event.target.closest('input,textarea,select,[contenteditable=true]')
  )
}

export function PdfMarkupModifyOverlay(props: PdfMarkupModifyOverlayProps) {
  const scene = usePdfPageScene()
  const state = usePdfModifyState(props.store)
  const session = state.session
  // The last sample: the snapped cursor, the glyph and guides, and the own points that landed.
  const [sample, setSample] = useState<{
    cursor: Point2
    glyphAt: Point2
    glyph: SnapGlyph | null
    guides: readonly { start: Point2; end: Point2 }[]
    activeKeys: readonly string[]
  } | null>(null)
  // The glyph the base point or origin was picked with: it stays marked until the tool ends.
  const [anchorGlyph, setAnchorGlyph] = useState<SnapGlyph | null>(null)
  const cursor = sample?.cursor ?? null
  const { canvas } = scene
  // A line tool picks on the page under the cursor until its first pick holds a page.
  const lineTool = !!session && isMarkupLineSession(session)
  const pinnedPage = session ? markupModifyPage(session) : null
  const [hoverPage, setHoverPage] = useState<string | null>(null)
  const pageId = pinnedPage ?? (lineTool ? hoverPage : null)
  // The members' own snap points, where they are before the edit (E1).
  const memberIds = session ? markupModifyMemberIds(session) : null
  const memberKey = memberIds?.join('\u0000') ?? ''
  const snapPort = props.snap ?? snapPdfPoint
  // A stitched selection's members off the pinned page are not snapped by (their mm differ).
  const own = useMemo(() => {
    const ids = new Set(memberKey ? memberKey.split('\u0000') : [])
    const onPage = props.document.records.markups
      .filter((markup) => ids.has(markup.id) && (!pinnedPage || markup.pageId === pinnedPage))
      .map((markup) => markup.id)
    return markupModifyOwnPoints(props.document, onPage, snapPort)
  }, [props.document, memberKey, snapPort, pinnedPage])
  // Acquired tracking points of the run (snap tracking): the cursor resting on a snap point of a
  // point pick acquires it; the tool's page and tool reset them.
  const [acquired, setAcquired] = useState<readonly AcquiredPoint[]>(NO_ACQUIRED)
  const tracker = useRef<AcquisitionTracker | null>(null)
  tracker.current ??= createAcquisitionTracker(setAcquired, undefined, PDF_SNAP_ACQUIRE)
  const glyph = sample?.glyph ?? null
  const latest = useRef({ props, scene, own, acquired, glyph })
  latest.current = { props, scene, own, acquired, glyph }
  // The last pointer sample, to snap again without a pointer move (Tab, a point acquired).
  const lastPointer = useRef<{
    stack: Point2
    client: { clientX: number; clientY: number }
    altKey: boolean
    shiftKey: boolean
    pointerType: string
  } | null>(null)
  const resample = useRef<((cycle: number) => void) | null>(null)
  // A line tool's Tab choice among the overlapping picks under the cursor.
  const lineCycle = useRef<PdfLinePickCycle | null>(null)
  lineCycle.current ??= createPdfLinePickCycle()
  const running = !!session
  const active = props.active ?? true

  const host = (): PdfModifyHost => {
    const p = latest.current.props
    return {
      store: p.store,
      selection: p.selection,
      run: p.run,
      context: () => ({
        document: latest.current.props.document,
        ids: p.selection.get().ids,
        ...(latest.current.props.hiddenLayerIds
          ? { hiddenLayerIds: latest.current.props.hiddenLayerIds }
          : {}),
      }),
    }
  }

  // Pointer: claimed once the tool has members on a page, or from the start for a line tool.
  const claims = lineTool ? 'line' : pinnedPage
  useEffect(() => {
    if (!claims) return
    const acquisition = tracker.current!
    interface Sampled {
      stack: Point2
      client: { clientX: number; clientY: number }
      altKey: boolean
      shiftKey: boolean
      pointerType: string
    }
    const sampleAt = (at: Sampled, phase: 'move' | 'click', cycle: number) => {
      const { props: p, scene: s, own: ownPoints, acquired: held } = latest.current
      const current = p.store.get().session
      if (!current) return
      const pinned = markupModifyPage(current)
      const located = pinned
        ? { pageId: pinned, point: s.toPageMm(pinned, at.stack) }
        : isMarkupLineSession(current)
          ? s.pagePointAt(at.client)
          : null
      if (!located?.point) return
      const { pageId, point } = located
      if (isMarkupLineSession(current)) setHoverPage(pageId)
      const plan = markupModifySnapPlan(current)
      if (plan.kind === 'none') return
      const snapped = snapMarkupModifyPointer(
        plan,
        p.snap ?? snapPdfPoint,
        {
          document: p.document,
          pageId,
          point,
          mmPerPixel: s.mmPerPixel,
          hiddenLayerIds: p.hiddenLayerIds,
          free: at.altKey,
          shift: at.shiftKey,
          pointerType: at.pointerType,
          cycle,
          ...(held.length ? { acquired: held } : {}),
        },
        ownPoints,
        lineCycle.current,
      )
      // A click takes the Tab choice; the next pick starts from the nearest again.
      if (phase === 'click') lineCycle.current?.reset()
      setSample({
        cursor: snapped.pointer.point,
        glyphAt: snapped.glyphAt,
        glyph: snapped.glyph,
        guides: snapped.guides,
        activeKeys: snapped.activeKeys,
      })
      canvas.dataset.pdfSnapGlyph = snapped.glyph ?? ''
      // The first pick (base point, origin) keeps its glyph.
      if (phase === 'click' && plan.kind === 'point' && !plan.from) setAnchorGlyph(snapped.glyph)
      // A click drops the crosses and does not acquire the point it placed; with acquiring off, nothing rests.
      if (phase === 'click') acquisition.release()
      else if (!(p.snap ?? snapPdfPoint).acquiring()) acquisition.observe(null)
      else acquisition.observe(snapped.observed?.inference ?? null, snapped.observed?.targets)
      const h = host()
      const step = markupModifyPointer(
        current,
        { phase, ...snapped.pointer, pageId },
        pdfModifyContext(h),
      )
      if (phase === 'move' && !step.commit && !step.error && step.session === current) return
      applyPdfModifyStep(h, step)
      latest.current.scene.invalidate()
    }
    const sample = (event: PointerEvent, phase: 'move' | 'click') => {
      const at = {
        stack: latest.current.scene.toStack(event),
        client: { clientX: event.clientX, clientY: event.clientY },
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        pointerType: event.pointerType,
      }
      lastPointer.current = at
      const { mmPerPixel } = latest.current.scene
      acquisition.pointer({ x: at.stack.x / mmPerPixel, y: at.stack.y / mmPerPixel }, mmPerPixel)
      sampleAt(at, phase, 0)
    }
    resample.current = (cycle) => {
      // Not during a pointer drag (a press that travelled).
      if (lastPointer.current && !press?.moved) sampleAt(lastPointer.current, 'move', cycle)
    }
    let press: {
      pointer: number
      x: number
      y: number
      moved: boolean
      at: Sampled
    } | null = null
    const unregister = registerPickProvider(canvas, 'dimensions', {
      candidates: () => [],
      owns: (event) => event.button === 0,
    })
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      press = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false,
        at: {
          stack: latest.current.scene.toStack(event),
          client: { clientX: event.clientX, clientY: event.clientY },
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          pointerType: event.pointerType,
        },
      }
    }
    const move = (event: PointerEvent) => {
      if (
        press &&
        event.pointerId === press.pointer &&
        !press.moved &&
        beyondDragThreshold(press, { x: event.clientX, y: event.clientY }, CLICK, event.pointerType)
      ) {
        press.moved = true
        // The Knife draws a segment by press-drag-release: a drag that starts the cut places its
        // first point at the press; the release places the next one.
        const current = latest.current.props.store.get().session
        if (
          event.pointerType !== 'touch' &&
          current?.tool === 'knife' &&
          !current.chain.vertices.length
        )
          sampleAt(press.at, 'click', 0)
      }
      sample(event, 'move')
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const click = !press.moved || event.pointerType !== 'touch'
      press = null
      if (click) sample(event, 'click')
    }
    // The Knife applies its cut on a double-click, as Enter (its second click placed nothing).
    const double = (event: MouseEvent) => {
      if (event.button !== 0 || latest.current.props.store.get().session?.tool !== 'knife') return
      if (pdfMarkupModifyKey(host(), 'enter')) latest.current.scene.invalidate()
    }
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      dblclick: double,
    })
    return () => {
      unregister()
      stopCanvas()
      setSample(null)
      setAnchorGlyph(null)
      setHoverPage(null)
      delete canvas.dataset.pdfSnapGlyph
      resample.current = null
      lastPointer.current = null
      lineCycle.current?.reset()
      acquisition.clear()
      ;(latest.current.props.snap ?? snapPdfPoint).release()
    }
  }, [canvas, claims, session?.tool])

  // A point acquired or released by the dwell timer: snap again from the resting cursor.
  useEffect(() => {
    canvas.dataset.pdfAcquired = String(acquired.length)
    resample.current?.(0)
    return () => {
      delete canvas.dataset.pdfAcquired
    }
  }, [canvas, acquired])
  useEffect(() => () => tracker.current?.dispose(), [])

  // Enter and Escape go to the running tool, before the page interactions' Escape; Tab steps
  // through the snaps under the cursor of a point pick.
  useEffect(() => {
    if (!running || !active) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        if (event.defaultPrevented || textTarget(event) || !resample.current) return
        if (event.altKey || event.ctrlKey || event.metaKey) return
        if (ownerDocument(event).querySelector('[role=dialog]')) return
        // A badge's own button takes Tab as any button.
        if (isHTMLElement(event.target) && event.target.closest('[data-measurement-helper]')) return
        const { props: p, scene: s, glyph: snapped } = latest.current
        // Into the canvas badges, unless a snap under the cursor has Tab to step through.
        if (
          markupMoveTabOpensBadge(p.store.get().session, p.document, snapped) &&
          tabIntoBadge(s.canvas, event.shiftKey)
        ) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        resample.current(event.shiftKey ? -1 : 1)
        return
      }
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      if (event.defaultPrevented || textTarget(event)) return
      if (ownerDocument(event).querySelector('[role=dialog]')) return
      // Escape first drops the acquired tracking points, as in the builder.
      if (event.key === 'Escape' && tracker.current?.state.acquired.length) {
        tracker.current.release()
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (!pdfMarkupModifyKey(host(), event.key === 'Enter' ? 'enter' : 'escape')) return
      if (event.key === 'Enter') tracker.current?.release()
      event.preventDefault()
      event.stopPropagation()
      latest.current.scene.invalidate()
    }
    return listenAppWindows('window', 'keydown', key, true)
  }, [running, active])

  useEffect(() => {
    canvas.dataset.pdfModifyTool = session?.tool ?? ''
    canvas.style.cursor = pageId || lineTool ? 'crosshair' : ''
    return () => {
      canvas.dataset.pdfModifyTool = ''
      canvas.style.cursor = ''
    }
  }, [canvas, session?.tool, pageId, lineTool])

  const view = useMemo(
    () =>
      session
        ? markupModifyView(session, { document: props.document, ids: [] }, props.drawMarkup)
        : null,
    [session, props.document, props.drawMarkup],
  )
  // How many pieces the Knife's cut would make (for the browser specs).
  const pieceCount = view?.outlines.length ? new Set(view.outlines.map((o) => o.tint)).size : 0
  useEffect(() => {
    if (session?.tool !== 'knife') return
    canvas.dataset.pdfKnifePieces = String(pieceCount)
    return () => {
      delete canvas.dataset.pdfKnifePieces
    }
  }, [canvas, session?.tool, pieceCount])
  const slot = pageId ? scene.stack.byId.get(pageId) : undefined
  const appearance = usePageAppearance(pageId ?? '')
  // How many markups the preview draws (for the browser specs: a dry run is showing); for
  // Trim/Extend and Align, how many dashed result lines (ARX: they draw no markups).
  const previewCount = (view?.markups.length ?? 0) + (view?.result.length ?? 0)
  useEffect(() => {
    if (!session) return
    canvas.dataset.pdfModifyPreview = String(previewCount)
    return () => {
      delete canvas.dataset.pdfModifyPreview
    }
  }, [canvas, session, previewCount])
  // The Takeoff in 3D tile at pointer rest: Move, Copy and Array; the other tools at commit.
  const movesMarkups =
    session?.tool === 'move' || session?.tool === 'copy' || session?.tool === 'array'
  useRestingTakeoff3dPreview(movesMarkups ? view?.markups : null, session?.tool === 'copy')
  const previewIds = useMemo(() => new Set(view?.markups.map((m) => m.id) ?? []), [view])
  // A stitched edit's preview: each page's markups on their own page, or carried onto the shown
  // sheet where their page is drawn around it.
  const stitchFrame = session ? (props.store.stitch?.()?.frame ?? null) : null
  const previewGroups = useMemo((): { slot: NonNullable<typeof slot>; markups: PdfMarkup[] }[] => {
    const markups = view?.markups ?? []
    if (!slot || !markups.length) return []
    if (!stitchFrame || markups.every((markup) => markup.pageId === slot.pageId))
      return [{ slot, markups }]
    const byPage = new Map<string, PdfMarkup[]>()
    for (const markup of stitchPreviewOnShown(markups, stitchFrame, (id) =>
      scene.stack.byId.has(id),
    ))
      byPage.set(markup.pageId, [...(byPage.get(markup.pageId) ?? []), markup])
    return [...byPage].flatMap(([id, list]) => {
      const pageSlot = scene.stack.byId.get(id)
      return pageSlot ? [{ slot: pageSlot, markups: list }] : []
    })
  }, [view, slot, stitchFrame, scene.stack])
  // The own points on the preview (hollow, the landed one filled), the picked base point or
  // origin (filled, with its glyph), the live glyph and the guides.
  const marks = useMemo((): PdfSnapMarksState | null => {
    if (!view) return null
    const transform = view.transform
    const active = new Set(sample?.activeKeys ?? [])
    return {
      point: sample?.glyphAt ?? view.anchor ?? { x: 0, y: 0 },
      glyph: sample?.glyph ?? null,
      guides: sample?.guides ?? [],
      own: own.map((mark) => ({
        point: transform ? applyPoint(transform, mark.point) : mark.point,
        active: active.has(mark.key),
      })),
      anchor: view.anchor,
      // The cross or the Start dot stands there instead; the glyph it was picked with stays.
      anchorSquare: anchorSquareShown(view),
      anchorGlyph: view.anchor ? anchorGlyph : null,
      acquired: acquired.map((point) => point.point),
    }
  }, [view, sample, own, anchorGlyph, acquired])
  useEffect(() => {
    // Only while a tool has its members: the body drag writes the same attribute.
    if (!session || !pageId) return
    canvas.dataset.pdfOwnPoints = String(own.length)
    return () => {
      delete canvas.dataset.pdfOwnPoints
    }
  }, [canvas, session, pageId, own])
  const transformInput = useMemo(
    () => (view?.marks ? transformMarkInputAt(view.marks, cursor) : null),
    [view?.marks, cursor],
  )
  // Move's dashed originals (TG3): read from the markups' batch items, not drawn from them.
  const originalKey = markupMoveOriginalIds(session).join('\u0000')
  const originals = useMemo(
    () =>
      slot && originalKey
        ? moveOriginalLines(
            props.document,
            originalKey.split('\u0000'),
            slot,
            MARKUP_LAYER_Z + 1,
            props.drawMarkup,
          )
        : null,
    [props.document, originalKey, slot, props.drawMarkup],
  )
  // The canvas badges' dimension lines, at the live zoom (TG10); the badges are `PdfMarkupModifyBadges`.
  const { mmPerPixel } = scene
  const dimensionLines = useMemo(
    () =>
      pdfToolMeasurementSegments(
        markupMoveBadges(session, props.document, mmPerPixel)?.measurements ?? [],
      ),
    [session, props.document, mmPerPixel],
  )
  if (!session || !view || !slot) return null
  return (
    <>
      {previewGroups.map((group) => (
        <MarkupLayer
          key={group.slot.pageId}
          slot={group.slot}
          markups={group.markups}
          selectedIds={previewIds}
          colors={props.colors}
          z={MARKUP_LAYER_Z + 1}
          renderOrder={PDF_PAGE_OVERLAY_ORDER.tool}
          {...(props.drawMarkup ? { drawMarkup: props.drawMarkup } : {})}
        />
      ))}
      {view.axis && !view.marks && (
        <PdfPageGroup pageId={slot.pageId} z={MARKUP_LAYER_Z + 1}>
          <MarkupLine
            points={[...view.axis]}
            closed={false}
            widthMm={0}
            minPx={1.5}
            color={props.colors.selection}
            opacity={1}
            renderOrder={PDF_PAGE_OVERLAY_ORDER.tool + 1}
          />
        </PdfPageGroup>
      )}
      {view.lines.map((points, index) => (
        <PdfPageGroup key={index} pageId={slot.pageId} z={MARKUP_LAYER_Z + 1}>
          <MarkupLine
            points={[...points]}
            closed={false}
            widthMm={0}
            minPx={2}
            color={props.colors.selection}
            opacity={1}
            renderOrder={PDF_PAGE_OVERLAY_ORDER.tool + 1}
          />
        </PdfPageGroup>
      ))}
      {view.outlines.map((outline, index) => (
        <PdfPageGroup key={`piece-${index}`} pageId={slot.pageId} z={MARKUP_LAYER_Z + 1}>
          <MarkupLine
            points={[...outline.points]}
            closed
            widthMm={0}
            minPx={2.5}
            color={markupDisplayColor(KNIFE_TINTS[outline.tint % KNIFE_TINTS.length], appearance)}
            opacity={1}
            renderOrder={PDF_PAGE_OVERLAY_ORDER.tool}
          />
        </PdfPageGroup>
      ))}
      {view.refusals.map((point, index) => {
        const r = REFUSAL_MARK_PX * scene.mmPerPixel
        return (
          <PdfPageGroup key={`refused-${index}`} pageId={slot.pageId} z={MARKUP_LAYER_Z + 1}>
            {[
              [
                { x: point.x - r, y: point.y - r },
                { x: point.x + r, y: point.y + r },
              ],
              [
                { x: point.x - r, y: point.y + r },
                { x: point.x + r, y: point.y - r },
              ],
            ].map((stroke, at) => (
              <MarkupLine
                key={at}
                points={stroke}
                closed={false}
                widthMm={0}
                minPx={2}
                color={markupDisplayColor(KNIFE_REFUSAL_COLOR, appearance)}
                opacity={1}
                renderOrder={PDF_PAGE_OVERLAY_ORDER.tool + 1}
              />
            ))}
          </PdfPageGroup>
        )
      })}
      <PdfTransformMarks
        slot={slot}
        input={transformInput}
        reference={view.reference}
        referenceColor={props.colors.selection}
        result={view.result}
        originals={originals}
        dimensionLines={dimensionLines}
      />
      <PdfSnapMarks slot={slot} marks={marks} />
    </>
  )
}
