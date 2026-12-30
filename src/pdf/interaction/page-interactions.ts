/**
 * Page interactions of the PDF page view (PDF-2 brief, P2-g; plan audit: a narrower copy of the
 * design scene's `ViewportInteractions`, listed for later merging): hover, click, Shift/⌘ click,
 * Tab cycling with the Tab hint chip, window/crossing marquee across the visible pages and touch
 * selection, for markups in the Select tool.
 *
 * - The markups answer through one pick provider on the registry's `sketch` layer, so other parts
 *   (the grips of `P2-j`) can register on `model` or `dimensions` and claim a press (`owns`);
 *   a claimed press is left alone here. Picks and marquees go through `pickAt` and `marqueeAt`
 *   over every layer.
 * - A held modifier merges a click or marquee into the selection (`pickModifier`, `marqueeModifier`:
 *   ⌘/Ctrl adds and Shift removes, or under the toggle scheme Shift adds and ⌘/Ctrl toggles); a
 *   plain click on nothing clears the selection.
 *   A marquee dragged to the right is a window (wholly inside), to the left a crossing.
 * - Tab (Shift+Tab back) cycles the candidates under a resting pointer in the active pane; a click
 *   then selects the cycled one. Moving away drops the cycle.
 * - A finger: a tap selects, the first finger draws the marquee, a second abandons it (pan and
 *   pinch); a tap over several candidates turns the chip into a button that steps.
 * - Escape cancels a marquee, then drops a Tab cycle, then clears the selection, then leaves Edit
 *   group (one level).
 * - Markup groups (P4-f): a pick selects its unit (`PdfSelectionStore.selectPicked`: the top-level
 *   group, or inside Edit group the group under the edited one). A double-click on a group's markup
 *   opens Edit group of that group; inside it a marquee takes only the group's markups, and a click
 *   on a markup outside it leaves Edit group first.
 * - A right-click or a long press (the context menu, `usePageContextPick`) cancels a marquee and a
 *   Tab cycle.
 * - Links (PDF-5 plan; P5-d: a plain click no longer follows): a plain click selects a link as any
 *   markup (the pane's Go to button beside it follows), and with `onLinkClick` a ⌘/Ctrl-click
 *   follows it, the cursor a hand over it while ⌘/Ctrl is held. ⌘/Ctrl Shift-click merges it as
 *   ⌘/Ctrl does elsewhere, Shift-click as Shift does; the marquee takes links as any markup. With
 *   `onLinkOpen` (a project's Sheets tab), ⌘/Ctrl-click and a middle-click on a link open it in a
 *   new tab instead.
 *
 * - Form fields (`FORM-e`): with `fields`, the widget under the pointer is picked after the markups
 *   (a markup over a field wins). Hovering one reports it (the field layer's highlight) and shows
 *   the hand over a fillable one; a plain click on it goes to `fields.click` instead of selecting,
 *   and any other plain click reports null (the field loses the focus).
 *
 * - Selection options: the view's `pickable.skip` makes skipped markups and guide lines Tab-only
 *   candidates, so hover shows nothing and a click passes through them; a skipped link is neither
 *   followed nor opened (a Tab-cycled one is selected), and with Form fields off no widget is
 *   hovered or takes a click. A click that hits only skipped items reports their groups
 *   (`onSkippedPick`).
 * - Behaviour switches (`behaviour`): with Select Multiple a plain click or tap toggles the picked
 *   unit, a click on nothing keeps the selection, a marquee adds and a link is selected rather than
 *   followed; with Select group members a click selects the group's markup itself (the marquee
 *   still takes units, a double-click still opens Edit group). Drag on selection is the drags' own
 *   (`PdfMarkupGrips`, the guide-line layer): a press here that is not theirs already becomes a
 *   marquee.
 *
 * - Item mode: the view's `pickable` holds only the count, and `onPageClick`, `onMarqueeBox` and
 *   `onEscape` take the clicks, the marquee and Escape, so its items are picked with the hover,
 *   threshold, touch and pan rules above.
 *
 * Everything runs only while `enabled` (the Select tool: no pan mode and no drawing tool).
 */
import { isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument } from '../../app-windows/owner'
import { useEffect, useRef } from 'react'
import { DRAG_START_PX } from '../../config/editor-policy'
import {
  type CursorCandidate,
  cycleCandidate,
  firstClickable,
} from '../../editor/cursor-candidates'
import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import { createFrameCoalescer } from '../../scene/interaction/frame-coalescer'
import {
  type PickCandidate,
  layerOwnsPointer,
  marqueeAt,
  notifyCycled,
  pickAt,
  registerPickProvider,
} from '../../scene/interaction/pick-registry'
import {
  type DragPress,
  releaseCapture,
  startPress,
  trackPress,
} from '../../scene/interaction/pointer-drag'
import {
  abandonsMarquee,
  marqueeModifier,
  marqueeStarts,
  pickModifier,
} from '../../scene/touch-select'
import { tabHintEligible } from '../../ui/tab-hint-chip'
import type { MarkupCandidate } from '../markups/geometry/hits'
import { type PageStack, type ViewportSize, cssPxPerMm, screenToStack } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import { formFieldAt, type PdfFormPick, type PickableFormFields } from './form-picking'
import { linkClientRect, type PdfLinkHoverReport } from './link-hover'
import type { PageOverlayStore } from './page-overlay'
import { createOwnedPress } from './press-owners'
import { type PdfPickGroupId, skipsGroup } from './pick-groups'
import { skippedPickGroups } from './skipped-pick'
import {
  type PaneRect,
  type PickableMarkups,
  lengthStringOfCandidate,
  noteCycledLengthSegment,
  markupCandidatesAt,
  markupsInStackMarquee,
  marqueeRect,
  paneRectToStack,
  withLengthStringCandidates,
} from './picking'
import type { PdfSelectionModifier, PdfSelectionStore } from './selection'
import { stitchMarqueeAt } from './stitch-marquee'
import {
  DEFAULT_PDF_SELECTION_BEHAVIOUR,
  type PdfSelectionBehaviour,
  pdfClickMerge,
  pdfEmptyClickClears,
  selectClickedMarkup,
  selectClickedString,
  takesLengthString,
} from './selection-behaviour'

/** Pane travel before a press on the page becomes a marquee (a finger: the touch value). */
const MARQUEE_THRESHOLD = { px: DRAG_START_PX.marquee, touch: true } as const
/** How far the pointer may stray from where Tab collected its candidates and keep the cycle. */
const CYCLE_STABILITY_PX = 4

/** What the interactions read of the view, always the latest. */
export interface PageInteractionView {
  stack: PageStack
  camera: PdfCamera
  size: ViewportSize
  pickable: PickableMarkups
}

/** The form fields a view picks after its markups. */
export interface PageFormFieldPicks {
  /** The source's fields, or null while they are read or without a form. */
  fields(): PickableFormFields | null
  /** A hover over a widget, or null off every widget (or over a markup). */
  hover(pick: PdfFormPick | null): void
  /** Whether a click on the widget edits it (the hand shows). */
  fillable(pick: PdfFormPick): boolean
  /** A plain click on a widget, or null for any other plain click (a markup, nothing). */
  click(pick: PdfFormPick | null, event: PointerEvent): void
}

export interface PageInteractionsOptions {
  canvas: HTMLCanvasElement
  /** The Select tool is on: hover, picks and marquee run. */
  enabled: boolean
  /** The active pane: Tab and Escape act here. */
  active: boolean
  view(): PageInteractionView
  selection: PdfSelectionStore | null
  overlay: PageOverlayStore
  /** Double click on a markup (text kinds open their editor, `P2-i`). */
  onMarkupDoubleClick?(markupId: string, pageId: string, modifiers?: { shift: boolean }): void
  /**
   * A plain click on a markup, before it is selected; returning true takes the click (the format
   * painter applies to the markup) and the selection is left as it is.
   */
  onMarkupClick?(markupId: string, pageId: string): boolean
  /**
   * A marquee over these markups, before they are selected; returning true takes it (Match
   * properties applies to them) and the selection is left as it is.
   */
  onMarquee?(markupIds: string[]): boolean
  /**
   * A marquee's rectangle in stack mm, before anything else: returning true takes it (edges of the
   * selected area picked) and the selection is left as it is.
   */
  onMarqueeBox?(box: PdfBox, stack: PageStack, additive: boolean): boolean
  /**
   * Any click on the page, with its point in stack mm, before anything else: returning true takes
   * it (a count's items picked) and the selection is left as it is.
   */
  onPageClick?(event: PointerEvent, point: PdfPoint, stack: PageStack, mmPerPixel: number): boolean
  /**
   * A click on no markup that would clear the selection: returning true keeps it (a finger's tap
   * within reach of the selected markup's edge, which picks that edge).
   */
  onEmptyClick?(event: PointerEvent, point: PdfPoint, stack: PageStack, mmPerPixel: number): boolean
  /**
   * Escape with no marquee or Tab cycle to end, before the selection: returning true takes it
   * (item mode's picks, then the mode, CI6).
   */
  onEscape?(): boolean
  /** A plain click on a link: follow it (the link is not selected). Absent: links select. */
  onLinkClick?(markupId: string, pageId: string): void
  /**
   * ⌘/Ctrl-click (no Shift) or a middle-click on a link: open its target in a new tab (STB4).
   * Absent: ⌘/Ctrl-click selects the link, a middle-click does nothing.
   */
  onLinkOpen?(markupId: string, pageId: string): void
  /**
   * The link under the pointer, where a plain click follows it, or null off every link, while
   * pressing or after leaving (the hover preview).
   */
  onLinkHover?(report: PdfLinkHoverReport | null): void
  /** Form fields picked after the markups; absent: none. */
  fields?: PageFormFieldPicks | null
  /**
   * A click that hit only items of pick groups turned off: their groups, in pick order, for the
   * not-pickable note. Absent: no note.
   */
  onSkippedPick?(groups: PdfPickGroupId[]): void
  /** The Selection options' behaviour switches (PSO3, PSO15); absent: today's behaviour. */
  behaviour?: PdfSelectionBehaviour | null
  /**
   * A finger's drag on the page scrolls it (phone and tablet layout; with Select Multiple on it
   * draws the marquee instead). Absent: a finger draws the marquee.
   */
  touchPan?: TouchPan
  invalidate(): void
}

/** One finger's scroll: each step in px, and the speed it was let go at (px per ms). */
export interface TouchPan {
  /** A finger is down: a glide still running stops. */
  start(): void
  by(dx: number, dy: number): void
  release(velocity: PdfPoint): void
  /** Two taps on nothing, at a place of the pane. */
  doubleTap?(at: PdfPoint): void
}

/** The longest time between, and distance of, the two taps of a double tap. */
const DOUBLE_TAP = { ms: 320, px: 28 } as const

/** The finger's speed over its last moves (px per ms); 0 once it rested before the release. */
export function touchVelocity(
  trail: readonly { x: number; y: number; at: number }[],
  now: number,
  windowMs = 80,
): PdfPoint {
  const recent = trail.filter((point) => now - point.at <= windowMs)
  const first = recent[0]
  const last = recent.at(-1)
  if (!first || !last || last.at - first.at < 8) return { x: 0, y: 0 }
  const time = last.at - first.at
  return { x: (last.x - first.x) / time, y: (last.y - first.y) / time }
}

const isMarkupPick = (candidate: PickCandidate): candidate is PickCandidate & MarkupCandidate =>
  candidate.layer === 'sketch' && 'pageId' in candidate

/** Whether a markup candidate is a link of the pickable markups. */
export function isLinkCandidate(
  pickable: PickableMarkups,
  candidate: { itemId: string; pageId: string },
): boolean {
  return !!pickable.byPage
    .get(candidate.pageId)
    ?.some((markup) => markup.id === candidate.itemId && markup.kind === 'link')
}

function textTarget(event: KeyboardEvent): boolean {
  return (
    isHTMLElement(event.target) &&
    !!event.target.closest('input,textarea,select,[contenteditable=true],[role=switch]')
  )
}

/** A pick of `markupId` outside the group open in Edit group leaves Edit group until it is inside. */
export function leaveEditGroupFor(selection: PdfSelectionStore, markupId: string): void {
  while (selection.get().editGroupId && !selection.inEditedGroup(markupId))
    if (!selection.leaveEditGroup()) return
}

export function usePageInteractions(options: PageInteractionsOptions): void {
  const latest = useRef(options)
  latest.current = options
  const { canvas, enabled } = options
  // A tap's chip names what lay under it: after an edit (a delete, a move) that is another item.
  const { overlay } = options
  const markups = options.view().pickable.byPage
  useEffect(() => {
    if (overlay.get().tap) overlay.set({ tap: null, candidates: [], activeKey: null })
  }, [overlay, markups])

  useEffect(() => {
    if (!enabled) return
    const opts = () => latest.current
    const local = (event: { clientX: number; clientY: number }): PdfPoint => {
      const bounds = canvas.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    }
    const mmPerPixel = () => 1 / cssPxPerMm(opts().view().camera.zoom)
    const behaviour = () => opts().behaviour ?? DEFAULT_PDF_SELECTION_BEHAVIOUR

    const takesString = (id: string) => takesLengthString(opts().selection, id, behaviour())
    const selectString = (ids: readonly string[], modifier: PdfSelectionModifier) => {
      const selection = opts().selection
      if (selection) selectClickedString(selection, ids, modifier, behaviour())
    }

    const unregister = registerPickProvider(canvas, 'sketch', {
      candidates(event) {
        const { stack, camera, size, pickable } = opts().view()
        return withLengthStringCandidates(
          markupCandidatesAt(
            stack,
            pickable,
            screenToStack(camera, size, local(event)),
            mmPerPixel(),
          ),
          pickable,
          takesString,
        )
      },
      cycled(id, key) {
        noteCycledLengthSegment(canvas, id, key)
      },
      marquee(rect: PaneRect) {
        const { stack, camera, size, pickable } = opts().view()
        const box = paneRectToStack(camera, size, rect)
        const mode = rect.crossing ? 'crossing' : 'window'
        const ids = markupsInStackMarquee(stack, pickable, box, mode)
        // Stitched: the neighbours' markups it covers too, each in its own page's mm.
        const across = stitchMarqueeAt(canvas, box, mode)
        if (!across.length) return ids
        const have = new Set(ids)
        return [...ids, ...across.filter((id) => !have.has(id))]
      },
    })

    let press: (DragPress & { start: PdfPoint }) | null = null
    const ownedPress = createOwnedPress(DRAG_START_PX.item)
    let marquee: PaneRect | null = null
    let cycled: { key: string; anchor: PdfPoint } | null = null
    let lastMove: PointerEvent | null = null
    let inside = false
    const coalescer = createFrameCoalescer()

    const hover = (id: string | null, string?: readonly string[] | null) => {
      opts().selection?.setHovered(id, string)
      canvas.dataset.hoveredMarkup = id ?? ''
      opts().invalidate()
    }
    // The hand over a link that a plain click follows, or over a fillable form field; cleared
    // only when this hook set it.
    let hand: 'link' | 'field' | null = null
    const setHand = (on: boolean | 'field') => {
      const next = on === 'field' ? 'field' : on ? 'link' : null
      if (next === hand) return
      hand = next
      canvas.style.cursor = next ? 'pointer' : ''
      canvas.dataset.linkCursor = next === 'link' ? 'true' : ''
      canvas.dataset.formFieldCursor = next === 'field' ? 'true' : ''
    }
    // The form field under the pointer (after the markups), and the one last reported as hovered.
    const fieldAt = (event: MouseEvent): PdfFormPick | null => {
      const fields = opts().fields
      if (!fields) return null
      const { stack, camera, size, pickable } = opts().view()
      // Form fields off: the click passes through to the drawing and markups (PSO8, PSO17).
      if (skipsGroup(pickable.skip, 'form-fields')) return null
      return formFieldAt(stack, fields.fields(), screenToStack(camera, size, local(event)))
    }
    let hoveredField: PdfFormPick | null = null
    const hoverField = (pick: PdfFormPick | null) => {
      const same =
        pick === hoveredField ||
        (!!pick &&
          !!hoveredField &&
          pick.pageId === hoveredField.pageId &&
          pick.widget === hoveredField.widget)
      if (same) return
      hoveredField = pick
      opts().fields?.hover(pick)
    }
    /** A link the pointer is over, for its preview and a ⌘/Ctrl-click. */
    const linkUnder = (
      candidate: { itemId: string; cycleOnly?: true } | null | undefined,
    ): candidate is { itemId: string; pageId: string } =>
      !!candidate &&
      !candidate.cycleOnly &&
      'pageId' in candidate &&
      typeof candidate.pageId === 'string' &&
      !!opts().onLinkClick &&
      // Select Multiple selects a link as any markup (PSO3).
      !behaviour().selectMultiple &&
      isLinkCandidate(opts().view().pickable, {
        itemId: candidate.itemId,
        pageId: candidate.pageId,
      })
    /** ⌘/Ctrl without Shift: a link's own click (followed, or opened in a new tab). */
    const linkCommandOf = (event: MouseEvent) => (event.metaKey || event.ctrlKey) && !event.shiftKey
    /** A link a ⌘/Ctrl-click follows. */
    const follows = (
      candidate: { itemId: string; cycleOnly?: true } | null | undefined,
      event: MouseEvent,
    ): candidate is { itemId: string; pageId: string } =>
      linkCommandOf(event) && linkUnder(candidate)
    /** A link `onLinkOpen` opens (⌘/Ctrl-click, a middle-click). */
    const opensLink = (
      candidate: { itemId: string; cycleOnly?: true } | null | undefined,
    ): candidate is { itemId: string; pageId: string } =>
      !!candidate &&
      !candidate.cycleOnly &&
      'pageId' in candidate &&
      typeof candidate.pageId === 'string' &&
      !!opts().onLinkOpen &&
      isLinkCandidate(opts().view().pickable, {
        itemId: candidate.itemId,
        pageId: candidate.pageId,
      })
    // A middle press's place: a middle-click on a link opens it in a new tab, a middle drag
    // (panning) does not.
    let middleAt: PdfPoint | null = null
    const middleDown = (event: PointerEvent) => {
      middleAt = event.button === 1 ? local(event) : null
    }
    const middleClick = (event: MouseEvent) => {
      const from = middleAt
      middleAt = null
      if (event.button !== 1 || !from || !opts().onLinkOpen) return
      const at = local(event)
      if (Math.hypot(at.x - from.x, at.y - from.y) > MARQUEE_THRESHOLD.px) return
      const candidate = firstClickable(markupPicks(event))
      if (!opensLink(candidate)) return
      event.preventDefault()
      opts().onLinkOpen?.(candidate.itemId, candidate.pageId)
    }
    // The link last reported to `onLinkHover`, by `pageId|markupId`.
    let hoveredLink: string | null = null
    const reportLink = (link: { itemId: string; pageId: string } | null) => {
      const key = link ? `${link.pageId}|${link.itemId}` : null
      if (key === hoveredLink) return
      hoveredLink = key
      const report = opts().onLinkHover
      if (!report) return
      const rect = link
        ? linkClientRect(opts().view(), canvas.getBoundingClientRect(), link.itemId, link.pageId)
        : null
      report(
        link && rect ? { markupId: link.itemId, pageId: link.pageId, rect, touch: false } : null,
      )
    }
    const markupPicks = (event: MouseEvent) => pickAt(canvas, event).filter(isMarkupPick)
    const dropCycle = () => {
      if (!cycled) return
      cycled = null
      notifyCycled(canvas, null)
    }
    const showCandidates = (list: readonly CursorCandidate[], pointer: PdfPoint | null) =>
      opts().overlay.set({
        candidates: list.map((c) =>
          c.cycleOnly ? { key: c.key, cycleOnly: true } : { key: c.key },
        ),
        activeKey: cycled?.key ?? null,
        pointer,
      })
    const otherLayerOwns = (event: MouseEvent) =>
      layerOwnsPointer(canvas, 'model', event) || layerOwnsPointer(canvas, 'dimensions', event)
    const panning = () => canvas.dataset.scenePan === 'true' || canvas.dataset.spacePan === 'true'

    const hoverAt = (event: PointerEvent) => {
      if (press || ownedPress.held || panning()) return
      const at = local(event)
      if (cycled && Math.hypot(at.x - cycled.anchor.x, at.y - cycled.anchor.y) > CYCLE_STABILITY_PX)
        dropCycle()
      const list = markupPicks(event)
      const current = cycled ? list.find((c) => c.key === cycled?.key) : firstClickable(list)
      hover(current?.itemId ?? null, current ? lengthStringOfCandidate(current) : null)
      const field = current ? null : fieldAt(event)
      hoverField(field)
      const link = linkUnder(current) ? current : null
      setHand(
        (!!link && linkCommandOf(event)) ||
          (!!field && !!opts().fields?.fillable(field) && 'field'),
      )
      reportLink(link)
      showCandidates(list, at)
    }

    const endMarquee = () => {
      marquee = null
      opts().overlay.set({ marquee: null })
    }
    // A finger's scroll of the page, its last moves for the glide.
    let scroll: { x: number; y: number; at: number }[] | null = null
    const endPress = () => {
      if (press) releaseCapture(canvas, press.pointer)
      press = null
      scroll = null
      endMarquee()
    }

    const down = (event: PointerEvent) => {
      if (press && abandonsMarquee(press.pointer, event)) {
        endPress()
        return
      }
      if (event.button !== 0 || press || panning()) return
      if (event.pointerType === 'touch' && !event.isPrimary) return
      if (event.pointerType === 'touch') opts().touchPan?.start()
      if (otherLayerOwns(event)) {
        // A finger hovers nothing, so its press has nothing to hold back.
        if (event.pointerType !== 'touch') ownedPress.press(event.pointerId, local(event))
        return
      }
      opts().overlay.set({ tap: null })
      reportLink(null)
      press = startPress(event, { start: local(event) }, local(event))
    }
    const move = (event: PointerEvent) => {
      lastMove = event
      inside = true
      if (press && event.pointerId === press.pointer) {
        const at = local(event)
        const travelled = press.moved
        if (!trackPress(press, at, MARQUEE_THRESHOLD) || !marqueeStarts(event)) return
        const touchPan = event.pointerType === 'touch' ? opts().touchPan : undefined
        if (touchPan && !marquee && !behaviour().selectMultiple) {
          const from = scroll?.at(-1)
          if (!from) {
            // From here, so the page does not jump by the travel that told a drag from a tap.
            if (!travelled) canvas.setPointerCapture?.(event.pointerId)
            scroll = [{ ...at, at: event.timeStamp }]
            return
          }
          scroll = [...(scroll ?? []).slice(-7), { ...at, at: event.timeStamp }]
          touchPan.by(at.x - from.x, at.y - from.y)
          return
        }
        if (!marquee) {
          canvas.setPointerCapture?.(event.pointerId)
          hover(null)
          hoverField(null)
          setHand(false)
          dropCycle()
          opts().overlay.set({ candidates: [], activeKey: null })
        }
        marquee = marqueeRect(press.start, at)
        opts().overlay.set({ marquee })
        return
      }
      const owned = ownedPress.move(event.pointerId, local(event), event.buttons)
      // Once the press travels what the pointer was over is out of date and nothing follows it until
      // the release: the hover goes, as for a marquee.
      if (owned === 'travelled') {
        coalescer.cancel()
        hover(null)
        hoverField(null)
        setHand(false)
        reportLink(null)
        dropCycle()
        opts().overlay.set({ candidates: [], activeKey: null })
      }
      if (owned !== 'free') return
      if (event.pointerType !== 'touch') coalescer.push(() => hoverAt(event), 'hover')
    }
    const up = (event: PointerEvent) => {
      // In the next frame, after the owner's drop whichever of the two hears the release first.
      if (ownedPress.release(event.pointerId)) coalescer.push(() => hoverAt(event), 'hover')
      if (!press || event.pointerId !== press.pointer) return
      coalescer.flush()
      if (scroll) {
        opts().touchPan?.release(touchVelocity(scroll, event.timeStamp))
        endPress()
        return
      }
      const selection = opts().selection
      const view = marquee ? opts().view() : null
      const box = marquee && view ? paneRectToStack(view.camera, view.size, marquee) : null
      if (marquee && view && box && opts().onMarqueeBox?.(box, view.stack, event.shiftKey)) {
        // Taken (edges picked).
      } else if (marquee) {
        let ids = marqueeAt(canvas, marquee)
        if (selection?.get().editGroupId) ids = ids.filter((id) => selection.inEditedGroup(id))
        if (!opts().onMarquee?.(ids))
          // Select Multiple: a marquee adds (PSO3); it takes units whatever Select group members.
          selection?.selectPicked(ids, marqueeModifier(event, behaviour().selectMultiple, 'pdf'))
      } else if (!press.moved) {
        click(event)
      }
      endPress()
      opts().invalidate()
    }
    // The last tap on nothing, for a double tap.
    let lastTap: { x: number; y: number; at: number } | null = null
    const click = (event: PointerEvent) => {
      const shown = opts().view()
      const point = screenToStack(shown.camera, shown.size, local(event))
      if (opts().onPageClick?.(event, point, shown.stack, mmPerPixel())) {
        dropCycle()
        return
      }
      const selection = opts().selection
      const list = markupPicks(event)
      const candidate = cycled ? list.find((c) => c.key === cycled?.key) : firstClickable(list)
      const modifier = pickModifier(event, false, 'pdf')
      const linkCommand = linkCommandOf(event)
      const pageId = candidate && 'pageId' in candidate ? String(candidate.pageId) : ''
      // A form field under no markup takes a plain click; any other plain click unfocuses it.
      const fields = opts().fields
      if (fields && !modifier) {
        const field = candidate ? null : fieldAt(event)
        fields.click(field, event)
        if (field) {
          // Select Multiple keeps the selection while a field is filled (PSO3).
          if (!behaviour().selectMultiple) selection?.clear()
          dropCycle()
          if (event.pointerType === 'touch') opts().overlay.set({ tap: null, candidates: [] })
          return
        }
      }
      // Only skipped items under the click: the not-pickable note (PSO12).
      if (!candidate && opts().onSkippedPick) {
        const view = opts().view()
        const groups = skippedPickGroups(list, view.pickable)
        if (
          fields &&
          skipsGroup(view.pickable.skip, 'form-fields') &&
          formFieldAt(
            view.stack,
            fields.fields(),
            screenToStack(view.camera, view.size, local(event)),
          )
        )
          groups.push('form-fields')
        if (groups.length) opts().onSkippedPick?.(groups)
      }
      if (linkCommand && opensLink(candidate)) {
        dropCycle()
        opts().onLinkOpen?.(candidate.itemId, candidate.pageId)
        return
      }
      if (follows(candidate, event)) {
        dropCycle()
        opts().onLinkClick?.(candidate.itemId, candidate.pageId)
        return
      }
      if (candidate && !modifier && opts().onMarkupClick?.(candidate.itemId, pageId)) {
        dropCycle()
        return
      }
      if (candidate && selection) {
        leaveEditGroupFor(selection, candidate.itemId)
        // A ⌘/Ctrl-click that does not follow (Select Multiple) selects the link alone.
        const linkPick =
          linkCommand &&
          !!opts().onLinkClick &&
          'pageId' in candidate &&
          isLinkCandidate(opts().view().pickable, candidate as { itemId: string; pageId: string })
        const string = lengthStringOfCandidate(candidate)
        if (string) selectString(string, pdfClickMerge(modifier, behaviour()))
        // Select Multiple toggles, Select group members takes the markup itself (PSO3, PSO15).
        else
          selectClickedMarkup(
            selection,
            candidate.itemId,
            linkPick ? 'replace' : pdfClickMerge(modifier, behaviour()),
            behaviour(),
          )
      } else if (
        pdfEmptyClickClears(modifier, behaviour()) &&
        !opts().onEmptyClick?.(event, point, shown.stack, mmPerPixel())
      )
        selection?.clear()
      dropCycle()
      if (event.pointerType === 'touch') {
        const at = local(event)
        const before = lastTap
        lastTap = candidate ? null : { ...at, at: event.timeStamp }
        if (
          before &&
          lastTap &&
          event.timeStamp - before.at < DOUBLE_TAP.ms &&
          Math.hypot(at.x - before.x, at.y - before.y) < DOUBLE_TAP.px
        ) {
          lastTap = null
          opts().touchPan?.doubleTap?.(at)
        }
      }
      // A touch tap over several candidates: the chip is a button at the tap that steps.
      if (event.pointerType === 'touch' && tabHintEligible(list)) {
        const at = local(event)
        cycled = candidate ? { key: candidate.key, anchor: at } : null
        showCandidates(list, null)
        opts().overlay.set({ tap: at })
        opts().overlay.next = () => {
          const next = cycleCandidate(list, cycled?.key ?? null) as (typeof list)[number] | null
          if (!next) return
          cycled = { key: next.key, anchor: at }
          const string = lengthStringOfCandidate(next)
          if (string) selectString(string, 'replace')
          else opts().selection?.selectPicked([next.itemId])
          opts().overlay.set({ activeKey: next.key })
          opts().invalidate()
        }
      } else if (event.pointerType === 'touch') {
        opts().overlay.set({ tap: null, candidates: [] })
      }
    }
    const cancel = (event: PointerEvent) => {
      ownedPress.release(event.pointerId)
      if (press && event.pointerId === press.pointer) endPress()
    }
    // A right-click or long press (`usePageContextPick` has picked by now): a running marquee
    // and a Tab cycle end, and the release of a long press is not a tap.
    const context = () => {
      endPress()
      dropCycle()
      opts().overlay.set({ candidates: [], activeKey: null, tap: null })
      opts().invalidate()
    }
    const enter = () => {
      inside = true
    }
    const leave = (event: PointerEvent) => {
      inside = false
      if (event.pointerType === 'touch' || press) return
      coalescer.cancel()
      dropCycle()
      hover(null)
      hoverField(null)
      setHand(false)
      reportLink(null)
      opts().overlay.set({ pointer: null, candidates: [], activeKey: null })
    }
    const doubleClick = (event: MouseEvent) => {
      const candidate = markupPicks(event).find((c) => !c.cycleOnly)
      if (!candidate) return
      const selection = opts().selection
      const groupId = selection?.unitGroupOf(candidate.itemId) ?? null
      if (selection && groupId) {
        // A group's markup: open Edit group with the clicked markup's unit inside it selected.
        selection.editGroup(groupId)
        selection.selectPicked([candidate.itemId])
        opts().invalidate()
        return
      }
      opts().onMarkupDoubleClick?.(candidate.itemId, candidate.pageId, { shift: event.shiftKey })
    }

    const keyDown = (event: KeyboardEvent) => {
      if (!opts().active || event.defaultPrevented || textTarget(event)) return
      if (ownerDocument(event).querySelector('[role=dialog]')) return
      if (event.key === 'Escape') {
        if (marquee) endPress()
        else if (cycled) {
          dropCycle()
          if (lastMove) hoverAt(lastMove)
        } else if (opts().onEscape?.()) {
          // Taken (a count's picks, then its item mode).
        } else if (opts().selection?.get().ids.length) opts().selection?.clear()
        else if (!opts().selection?.leaveEditGroup()) return
        event.preventDefault()
        opts().invalidate()
        return
      }
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      if (!inside || !lastMove || press) return
      const list = markupPicks(lastMove)
      const next = cycleCandidate(list, cycled?.key ?? null, event.shiftKey) as
        | (typeof list)[number]
        | null
      if (!next) return
      event.preventDefault()
      cycled = { key: next.key, anchor: local(lastMove) }
      notifyCycled(canvas, next)
      hover(next.itemId, lengthStringOfCandidate(next))
      showCandidates(list, local(lastMove))
    }

    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerdown', middleDown)
    canvas.addEventListener('auxclick', middleClick)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('pointerenter', enter)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('dblclick', doubleClick)
    canvas.addEventListener('contextmenu', context)
    const stopKeys = listenAppWindows('window', 'keydown', keyDown)
    return () => {
      unregister()
      coalescer.cancel()
      if (press) releaseCapture(canvas, press.pointer)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerdown', middleDown)
      canvas.removeEventListener('auxclick', middleClick)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('pointerenter', enter)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('dblclick', doubleClick)
      canvas.removeEventListener('contextmenu', context)
      stopKeys()
      notifyCycled(canvas, null)
      opts().selection?.setHovered(null)
      canvas.dataset.hoveredMarkup = ''
      hoverField(null)
      setHand(false)
      reportLink(null)
      opts().overlay.set({
        marquee: null,
        candidates: [],
        activeKey: null,
        pointer: null,
        tap: null,
      })
      opts().overlay.next = null
    }
  }, [canvas, enabled])
}
