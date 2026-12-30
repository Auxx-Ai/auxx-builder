/**
 * The right-click pick of the PDF page view (PDF context menu plan, "When the menu opens"): before
 * the pane's context menu opens, the selection is set by where the click fell, and the place is
 * reported to the app (Paste lands there, Page acts on that page).
 *
 * - A markup outside the selection is selected as a click selects it (its unit, leaving Edit group
 *   when it lies outside it); a markup inside the selection leaves the selection as it is, so the
 *   menu acts on all of it; an empty place clears it (`contextPick`). With `links` (the Select
 *   tool) a link outside the selection is not selected: the selection stays and the link is
 *   reported (`linkId`), for the link menu (Follow link, Edit link…, Copy link target).
 * - The candidates are a click's (`markupCandidatesAt`, a Length's whole string first:
 *   `withLengthStringCandidates`), the first clickable one, or the one a Tab cycle made current. A grip is its markup: over one (the canvas's grip layer, or a markup grip's
 *   DOM overlay), the selection stays.
 * - A leader of the one selected text box or callout under the right-click (after the pick above,
 *   over a grip too) is reported (`leader`, `contextLeaderAt`), for its menu with Delete leader.
 * - A finger: a long press sends the same `contextmenu` event at the press (iOS sends none); the
 *   browser's own event for that press (Android) is dropped, so the menu opens once.
 * - The Menu key and Shift F10 in the active pane open the menu for the selection at its bounds,
 *   or at the pane's center with nothing selected.
 *
 * It runs in Select and in Pan (`enabled`), not only while the page interactions do. The listener
 * sits in the capture phase above the canvas, so it reads the Tab cycle before the page
 * interactions drop it for the same event; the event then goes on to the menu's trigger.
 */
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument } from '../../app-windows/owner'
import { useEffect, useRef } from 'react'
import { firstClickable } from '../../editor/cursor-candidates'
import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import { layerOwnsPointer } from '../../scene/interaction/pick-registry'
import { createLongPress } from '../../scene/interaction/touch-gestures'
import { markupBounds } from '../markups/geometry/hits'
import { type LeaderRef, leaderAt } from '../markups/geometry/leaders'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import type { PdfMarkup } from '../model/markup'
import { cssPxPerMm, pageBoxToStack, screenToStack } from '../view/page-layout'
import { linkClientRect, type PdfLinkHoverReport } from './link-hover'
import { isLinkCandidate, leaveEditGroupFor, type PageInteractionView } from './page-interactions'
import type { PageOverlayStore } from './page-overlay'
import {
  lengthStringOfCandidate,
  markupCandidatesAt,
  pagePointAt,
  withLengthStringCandidates,
} from './picking'
import { DEFAULT_PDF_SELECTION_BEHAVIOUR, takesLengthString } from './selection-behaviour'
import type { PdfSelectionStore } from './selection'

/** Where a context menu was asked for: the page and its point (mm), null beside the pages. */
export interface PdfPageContext {
  pageId: string | null
  point: PdfPoint | null
  /** A link right-clicked outside the selection (with `links`): the link menu is for it alone. */
  linkId?: string
  /** A leader of the selected text box or callout right-clicked (L7): its menu has Delete leader. */
  leader?: { markupId: string } & LeaderRef
}

export interface PageContextPickOptions {
  canvas: HTMLCanvasElement
  /** The pane takes a context menu now: the Select tool or Pan, and no tool running. */
  enabled: boolean
  /** The active pane: the Menu key and Shift F10 act here. */
  active: boolean
  view(): PageInteractionView
  selection: PdfSelectionStore | null
  overlay: PageOverlayStore
  onContext?(at: PdfPageContext): void
  /** The Select tool: a link outside the selection gets the link menu, not selected (L2). */
  links?: boolean
  /**
   * A finger's long press on a link (with `links`) opens the link's hover preview instead of its
   * menu; the report's `menu` opens the menu after all.
   */
  onLinkHover?(report: PdfLinkHoverReport | null): void
  /**
   * False while a sketch session owns the canvas: the place is reported and nothing is picked (the
   * selection, a link, a leader stay as they are). Default true.
   */
  pick?: boolean
  invalidate(): void
}

/** How long after the Menu key the browser's own `contextmenu` for it is dropped. */
const KEY_EVENT_MS = 800
/** The keyboard menu keeps this far inside the pane when the selection lies outside it. */
const KEY_MARGIN_PX = 8

/**
 * The selection after a right-click on `markupId` (null: an empty place), and the menu it opens:
 * a markup outside the selection replaces it, one inside keeps it, an empty place clears it.
 */
export function contextPick(
  selection: PdfSelectionStore,
  markupId: string | null,
  /** `markupId` is a link and the Select tool runs: outside the selection it is not selected. */
  link = false,
  /**
   * The whole Linear string a click on `markupId` takes (`reachableLengthString`): outside the
   * selection, all of it is selected.
   */
  string: readonly string[] | null = null,
): 'markups' | 'page' | 'link' {
  if (!markupId) {
    selection.clear()
    return 'page'
  }
  if (link && !selection.has(markupId)) return 'link'
  if (!selection.has(markupId)) {
    leaveEditGroupFor(selection, markupId)
    selection.selectPicked(string?.length ? string : [markupId])
  }
  return 'markups'
}

/**
 * The leader under `point` (page mm of the page whose markups are `markups`) of the one selected
 * markup when it is a text box or callout, within `toleranceMm` of its drawn line; null otherwise.
 */
export function contextLeaderAt(
  selectedIds: readonly string[],
  markups: readonly PdfMarkup[],
  point: PdfPoint,
  toleranceMm: number,
): ({ markupId: string } & LeaderRef) | null {
  if (selectedIds.length !== 1) return null
  const markup = markups.find((candidate) => candidate.id === selectedIds[0])
  if (!markup || (markup.kind !== 'text-box' && markup.kind !== 'callout')) return null
  const leader = leaderAt(markup.geometry, point, toleranceMm)
  return leader && { markupId: markup.id, ...leader }
}

function textTarget(target: EventTarget | null): boolean {
  return (
    isHTMLElement(target) &&
    !!target.closest('input,textarea,select,[contenteditable=true],[role=switch]')
  )
}

export function usePageContextPick(options: PageContextPickOptions): void {
  const latest = useRef(options)
  latest.current = options
  const { canvas, enabled } = options

  useEffect(() => {
    if (!enabled) return
    const opts = () => latest.current
    const host = canvas.parentElement ?? canvas
    const local = (event: { clientX: number; clientY: number }): PdfPoint => {
      const bounds = canvas.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    }
    /** The event being sent for the Menu key: the selection stays as it is. */
    let fromKey = false
    let keyAt = Number.NEGATIVE_INFINITY
    /** A long press opened the menu for the press still down. */
    let longPressed = false
    /** The `contextmenu` being sent for a long press: a link under it opens its preview. */
    let previewPress = false

    const context = (event: MouseEvent) => {
      // A markup grip (a DOM overlay over the canvas) is its markup: the selection stays, and the
      // place is reported as on the canvas (a node's menu).
      const onGrip = isElement(event.target) && !!event.target.closest('[data-pdf-markup-grip]')
      if (event.target !== canvas && !onGrip) return
      // The browser's own event for a press or key that already opened the menu.
      if (event.isTrusted && (longPressed || performance.now() - keyAt < KEY_EVENT_MS)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      longPress.cancel()
      const forPreview = previewPress
      previewPress = false
      const { selection } = opts()
      if (!selection) return
      const { stack, camera, size, pickable } = opts().view()
      const at = screenToStack(camera, size, local(event))
      const report = opts().onLinkHover
      if (forPreview && report && opts().links && !gripOwnsAt(event, onGrip)) {
        const list = markupCandidatesAt(stack, pickable, at, 1 / cssPxPerMm(camera.zoom))
        const candidate = firstClickable(list)
        if (
          candidate &&
          'pageId' in candidate &&
          isLinkCandidate(pickable, candidate as { itemId: string; pageId: string })
        ) {
          const pageId = String(candidate.pageId)
          const rect = linkClientRect(
            opts().view(),
            canvas.getBoundingClientRect(),
            candidate.itemId,
            pageId,
          )
          if (rect) {
            event.preventDefault()
            const point = { x: event.clientX, y: event.clientY }
            report({
              markupId: candidate.itemId,
              pageId,
              rect,
              touch: true,
              menu: () => send(point),
            })
            return
          }
        }
      }
      const gripOwns =
        onGrip ||
        layerOwnsPointer(canvas, 'model', event) ||
        layerOwnsPointer(canvas, 'dimensions', event)
      let linkId: string | undefined
      const picks = opts().pick ?? true
      if (!picks) {
        const page = pagePointAt(stack, at)
        opts().onContext?.({ pageId: page?.pageId ?? null, point: page?.point ?? null })
        opts().invalidate()
        return
      }
      if (!fromKey && !gripOwns) {
        // A click's candidates, with a Length's string before its one segment (DL5).
        const list = withLengthStringCandidates(
          markupCandidatesAt(stack, pickable, at, 1 / cssPxPerMm(camera.zoom)),
          pickable,
          (id) => takesLengthString(selection, id, DEFAULT_PDF_SELECTION_BEHAVIOUR),
        )
        const cycledKey = opts().overlay.get().activeKey
        const candidate = cycledKey ? list.find((c) => c.key === cycledKey) : firstClickable(list)
        const link =
          !!candidate &&
          !!opts().links &&
          'pageId' in candidate &&
          isLinkCandidate(pickable, candidate as { itemId: string; pageId: string })
        const string = candidate ? lengthStringOfCandidate(candidate) : null
        if (contextPick(selection, candidate?.itemId ?? null, link, string) === 'link')
          linkId = candidate?.itemId
      }
      const page = pagePointAt(stack, at)
      const leader =
        !fromKey && !linkId && page
          ? contextLeaderAt(
              selection.get().ids,
              pickable.byPage.get(page.pageId) ?? [],
              page.point,
              MARKUP_GEOMETRY.pickTolerancePx / cssPxPerMm(camera.zoom),
            )
          : null
      opts().onContext?.({
        pageId: page?.pageId ?? null,
        point: page?.point ?? null,
        ...(linkId ? { linkId } : {}),
        ...(leader ? { leader } : {}),
      })
      opts().invalidate()
    }

    const gripOwnsAt = (event: MouseEvent, onGrip: boolean) =>
      onGrip ||
      layerOwnsPointer(canvas, 'model', event) ||
      layerOwnsPointer(canvas, 'dimensions', event)
    const send = (at: { x: number; y: number }) =>
      canvas.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          view: window,
          button: 2,
          clientX: at.x,
          clientY: at.y,
        }),
      )
    // Long press: sent as a `contextmenu` event at the press, as the design scene's.
    const longPress = createLongPress((at) => {
      longPressed = true
      previewPress = true
      send(at)
      previewPress = false
    })
    const down = (event: PointerEvent) => {
      longPress.cancel()
      longPressed = false
      // One finger only: a second one makes the press a pan or pinch.
      if (event.pointerType === 'touch' && event.isPrimary)
        longPress.down({ x: event.clientX, y: event.clientY })
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') longPress.move({ x: event.clientX, y: event.clientY })
    }
    const release = () => longPress.cancel()

    /** Where the keyboard's menu opens (client px): the selection's bounds, else the pane's center. */
    const keyPoint = (): { x: number; y: number } => {
      const { stack, camera, size, pickable } = opts().view()
      const selection = opts().selection
      const box: PdfBox = {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY,
      }
      for (const slot of stack.slots)
        for (const markup of pickable.byPage.get(slot.pageId) ?? []) {
          if (!selection?.has(markup.id)) continue
          const bounds = pageBoxToStack(slot, markupBounds(markup))
          box.minX = Math.min(box.minX, bounds.minX)
          box.minY = Math.min(box.minY, bounds.minY)
          box.maxX = Math.max(box.maxX, bounds.maxX)
          box.maxY = Math.max(box.maxY, bounds.maxY)
        }
      const rect = canvas.getBoundingClientRect()
      const scale = cssPxPerMm(camera.zoom)
      const clamp = (value: number, extent: number) =>
        Math.min(Math.max(value, KEY_MARGIN_PX), Math.max(KEY_MARGIN_PX, extent - KEY_MARGIN_PX))
      const x = Number.isFinite(box.minX)
        ? size.width / 2 + ((box.minX + box.maxX) / 2 - camera.pan.x) * scale
        : size.width / 2
      const y = Number.isFinite(box.minY)
        ? size.height / 2 - ((box.minY + box.maxY) / 2 - camera.pan.y) * scale
        : size.height / 2
      return { x: rect.left + clamp(x, size.width), y: rect.top + clamp(y, size.height) }
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
      if (!opts().active || event.defaultPrevented || textTarget(event.target)) return
      const keyDocument = ownerDocument(event)
      if (keyDocument.querySelector('[role=dialog],[role=menu]')) return
      // The pane has the focus (or nothing has): a panel's own rows keep their keys.
      const focused = keyDocument.activeElement
      const pane = canvas.closest('.workspace-tile-surface') ?? host
      if (focused && focused !== keyDocument.body && !pane.contains(focused)) return
      event.preventDefault()
      keyAt = performance.now()
      fromKey = true
      try {
        send(keyPoint())
      } finally {
        fromKey = false
      }
    }

    host.addEventListener('contextmenu', context, true)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', release)
    const stopKeys = listenAppWindows('window', 'keydown', keyDown)
    return () => {
      longPress.cancel()
      host.removeEventListener('contextmenu', context, true)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', release)
      canvas.removeEventListener('pointercancel', release)
      stopKeys()
    }
  }, [canvas, enabled])
}
