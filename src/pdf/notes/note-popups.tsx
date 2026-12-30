/**
 * Open note popups on the page, mounted in the page view's `overlays.notePopups` slot. WIRING
 * (`pdf-pane.tsx`):
 *
 * ```tsx
 * overlays={{ notePopups: <PdfNotePopups markups={shown} selection={store} run={run}
 *   runOpen={runWithoutUndo} shown={showNotePopups} interactive={selectTool} … /> }}
 * ```
 *
 * - **Drawing:** every open popup of the shown markups (hide/isolate applied by the caller, hidden
 *   layers left out, as their markups), at paper size above the page's markups (`notePopupDrawer`
 *   through a `MarkupLayer` of their own: the selection and hover halos follow the popup's
 *   outline). View › Show note popups off (`shown`) draws none, the saved state unchanged. The
 *   popup whose text is edited in place (`editingId`) is drawn without its text, also while it is
 *   closed or the popups are hidden.
 * - **Select tool** (`interactive`): a press on a popup is claimed (`registerPdfPressOwner`), so
 *   neither a marquee nor the selection's drag starts. Dragging the title bar moves the popup and
 *   the corner grip resizes it (each one undo step, `setNotePopupBoxMutation`); Escape during the
 *   drag ends it with nothing saved. A click on the close × closes it, any other click on it selects
 *   its note as a click on the note does (Delete then deletes the note). A double-click is the page
 *   interactions' (`popup` candidates): it edits the text in place.
 * - **Opening by a click:** a plain click whose first pick is a note's icon (or a text markup with
 *   a note) with its popup closed opens the popup, while popups are shown.
 * - Open and close commit through `runOpen` (no undo step, Q1: `NOTE_POPUP_OPEN_COMMIT`).
 * - **Scrolling:** the wheel over a popup whose text overflows scrolls the text inside (session
 *   only), not the page; ⌘/Ctrl wheel still zooms. The wheel over the in-place editor scrolls the
 *   editor when it overflows.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { isNode } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { DRAG_START_PX } from '../../config/editor-policy'
import { firstClickable } from '../../editor/cursor-candidates'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold, releaseCapture } from '../../scene/interaction/pointer-drag'
import { pickModifier } from '../../scene/touch-select'
import { setNotePopupBoxMutation, setNotePopupsOpenMutation } from '../commands/note-popups'
import type { PdfRunCommand } from '../inspector/run-command'
import { formatMarkupTime } from '../inspector/markup-fields'
import { leaveEditGroupFor } from '../interaction/page-interactions'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PdfPickSkip, skipsMarkup } from '../interaction/pick-groups'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { type PdfSelectionStore, usePdfSelection } from '../interaction/selection'
import {
  DEFAULT_PDF_SELECTION_BEHAVIOUR,
  type PdfSelectionBehaviour,
  pdfClickMerge,
  selectClickedMarkup,
} from '../interaction/selection-behaviour'
import {
  clampPopupScroll,
  markupPopupNote,
  type NotePopupPart,
  notePopupGeometry,
  notePopupPartAt,
  notePopupTextLayout,
  popupBoxMoved,
  popupBoxResized,
  withPopupBox,
} from '../markups/geometry/note-popup'
import { MARKUP_LAYER_Z, type MarkupHaloColors, MarkupLayer } from '../markups/render/markup-layer'
import { notePopupDrawer } from '../markups/render/note-popup-batch'
import type { PdfMarkup } from '../model/markup'
import { noteFontOf, type PdfNotePopupBox } from '../model/note'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'

export interface PdfNotePopupsProps {
  /** The markups shown (hide/isolate applied, dimmed ones left out). */
  markups: readonly PdfMarkup[]
  hiddenLayerIds?: ReadonlySet<string>
  selection: PdfSelectionStore
  colors: MarkupHaloColors
  /** View › Show note popups (N8): off, no popup is drawn or picked. */
  shown: boolean
  /** The Select tool runs here (no drawing or modify tool, no text being edited). */
  interactive: boolean
  /** The markup whose text is edited in place in its popup, or null. */
  editingId?: string | null
  pickSkip?: PdfPickSkip | null
  selectionBehaviour?: PdfSelectionBehaviour | null
  /** An ordinary command (one undo step): move and resize. */
  run: PdfRunCommand
  /** A command without an undo step (`NOTE_POPUP_OPEN_COMMIT`): open and close. */
  runOpen: PdfRunCommand
  onMessage?(message: string | null): void
  /**
   * A click on a popup's replies (PDF comments plan): the note is selected, then this opens its
   * thread in the Inspector's Comments view.
   */
  onOpenThread?(markupId: string): void
}

/** Above the page's markups, under the grips' previews. */
const POPUP_Z = MARKUP_LAYER_Z + 0.5
const DRAG = { px: DRAG_START_PX.item, touch: true } as const
/** CSS px of one wheel line (`deltaMode` 1). */
const WHEEL_LINE_PX = 16

const NO_SCROLL: ReadonlyMap<string, number> = new Map()

/** The markups whose popups are drawn: open ones while shown, and the one edited in place. */
export function drawnPopupMarkups(
  markups: readonly PdfMarkup[],
  shown: boolean,
  editingId: string | null,
): PdfMarkup[] {
  return markups.filter((markup) => {
    const note = markupPopupNote(markup)
    return !!note && ((shown && note.popup.open) || markup.id === editingId)
  })
}

export function PdfNotePopups(props: PdfNotePopupsProps) {
  const scene = usePdfPageScene()
  const selection = usePdfSelection(props.selection)
  const editingId = props.editingId ?? null
  const [scroll, setScroll] = useState<ReadonlyMap<string, number>>(NO_SCROLL)
  const [preview, setPreview] = useState<{ id: string; box: PdfNotePopupBox } | null>(null)
  const drawn = useMemo(() => {
    const list = drawnPopupMarkups(props.markups, props.shown, editingId)
    if (!preview) return list
    return list.map((markup) =>
      markup.id === preview.id ? withPopupBox(markup, preview.box) : markup,
    )
  }, [props.markups, props.shown, editingId, preview])
  const drawer = useMemo(
    () =>
      notePopupDrawer({
        scrollOf: (id) => scroll.get(id) ?? 0,
        editingId,
        modifiedText: (markup) => formatMarkupTime(markup.modifiedAt),
      }),
    [scroll, editingId],
  )
  const byPage = useMemo(() => markupsByPage(drawn), [drawn])
  const selectedIds = useMemo(() => new Set(selection.ids), [selection.ids])

  const latest = useRef({ props, scene, drawn, scroll })
  latest.current = { props, scene, drawn, scroll }
  useNotePopupInteractions(latest, setPreview, setScroll)

  return (
    <>
      {[...byPage].map(([pageId, list]) => {
        const slot = scene.stack.byId.get(pageId)
        if (!slot) return null
        return (
          <MarkupLayer
            key={`note-popups:${pageId}`}
            slot={slot}
            markups={list}
            hiddenLayerIds={props.hiddenLayerIds}
            hoveredId={selection.hoveredId}
            selectedIds={selectedIds}
            colors={props.colors}
            z={POPUP_Z}
            renderOrder={PDF_PAGE_OVERLAY_ORDER.notePopups}
            drawMarkup={drawer}
          />
        )
      })}
    </>
  )
}

type Latest = {
  current: {
    props: PdfNotePopupsProps
    scene: ReturnType<typeof usePdfPageScene>
    drawn: readonly PdfMarkup[]
    scroll: ReadonlyMap<string, number>
  }
}

/** The topmost drawn popup under a pointer event and the part it hits; null over none. */
function popupAt(
  now: Latest['current'],
  event: { clientX: number; clientY: number },
): { markup: PdfMarkup; part: NotePopupPart; at: Point2 } | null {
  const { scene, drawn, props } = now
  const stackPoint = scene.toStack(event)
  for (let i = drawn.length - 1; i >= 0; i--) {
    const markup = drawn[i]
    if (props.hiddenLayerIds?.has(markup.layerId)) continue
    if (props.pickSkip && skipsMarkup(props.pickSkip, markup)) continue
    const note = markupPopupNote(markup)
    const at = scene.toPageMm(markup.pageId, stackPoint)
    if (!note || !at) continue
    const part = notePopupPartAt(
      notePopupGeometry(note.popup.box, note.target, markup.comments.length),
      at,
    )
    if (part) return { markup, part, at }
  }
  return null
}

const CURSORS: Record<NotePopupPart, string> = {
  close: 'pointer',
  replies: 'pointer',
  grip: 'nwse-resize',
  title: 'move',
  body: 'default',
}

function useNotePopupInteractions(
  latest: Latest,
  setPreview: (preview: { id: string; box: PdfNotePopupBox } | null) => void,
  setScroll: (update: (scroll: ReadonlyMap<string, number>) => ReadonlyMap<string, number>) => void,
) {
  const { canvas } = latest.current.scene
  const interactive = latest.current.props.interactive

  useEffect(() => {
    if (!interactive) return
    const now = () => latest.current
    const panning = () => canvas.dataset.scenePan === 'true' || canvas.dataset.spacePan === 'true'
    const behaviour = () => now().props.selectionBehaviour ?? DEFAULT_PDF_SELECTION_BEHAVIOUR

    let press: {
      pointer: number
      markup: PdfMarkup
      part: NotePopupPart
      start: Point2
      startPage: Point2
      box: PdfNotePopupBox
      moved: boolean
      next: PdfNotePopupBox | null
    } | null = null
    /** A plain press elsewhere (a note's icon may open its popup on release). */
    let plain: { pointer: number; start: Point2 } | null = null
    let cursorSet = false

    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && !panning() && !!popupAt(now(), event),
    )
    const end = () => {
      if (press?.moved) releaseCapture(canvas, press.pointer)
      press = null
      setPreview(null)
      now().scene.invalidate()
    }
    const down = (event: PointerEvent) => {
      plain = null
      if (event.button !== 0 || press || panning()) return
      if (event.pointerType === 'touch' && !event.isPrimary) return
      const hit = popupAt(now(), event)
      if (!hit) {
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey)
          plain = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY } }
        return
      }
      const note = markupPopupNote(hit.markup)
      if (!note) return
      press = {
        pointer: event.pointerId,
        markup: hit.markup,
        part: hit.part,
        start: { x: event.clientX, y: event.clientY },
        startPage: hit.at,
        box: note.popup.box,
        moved: false,
        next: null,
      }
    }
    const hover = (event: PointerEvent) => {
      if (event.buttons || panning()) return
      const hit = popupAt(now(), event)
      if (hit) {
        canvas.style.cursor = CURSORS[hit.part]
        cursorSet = true
      } else if (cursorSet) {
        canvas.style.cursor = ''
        cursorSet = false
      }
    }
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return hover(event)
      if (press.part !== 'title' && press.part !== 'grip') return
      if (press.markup.locked) return
      if (!press.moved) {
        const at = { x: event.clientX, y: event.clientY }
        if (!beyondDragThreshold(press.start, at, DRAG, event.pointerType)) return
        press.moved = true
        canvas.setPointerCapture?.(event.pointerId)
      }
      const { scene } = now()
      const page = scene.toPageMm(press.markup.pageId, scene.toStack(event))
      if (!page) return
      const delta = { x: page.x - press.startPage.x, y: page.y - press.startPage.y }
      press.next =
        press.part === 'title' ? popupBoxMoved(press.box, delta) : popupBoxResized(press.box, delta)
      setPreview({ id: press.markup.id, box: press.next })
      scene.invalidate()
    }
    const up = (event: PointerEvent) => {
      if (plain && event.pointerId === plain.pointer) {
        const from = plain.start
        plain = null
        if (
          !beyondDragThreshold(
            from,
            { x: event.clientX, y: event.clientY },
            DRAG,
            event.pointerType,
          )
        )
          openClickedNote(event)
        return
      }
      if (!press || event.pointerId !== press.pointer) return
      const { props } = now()
      const pressed = press
      end()
      if (pressed.moved && pressed.next) {
        const refusal = props.run(setNotePopupBoxMutation(pressed.markup.id, pressed.next))
        props.onMessage?.(refusal)
        return
      }
      if (pressed.moved) return
      if (pressed.part === 'close') {
        const refusal = props.runOpen(
          setNotePopupsOpenMutation({ kind: 'markups', ids: [pressed.markup.id] }, false),
        )
        props.onMessage?.(refusal)
        return
      }
      // A click on the popup: its note is selected as a click on the note selects it.
      leaveEditGroupFor(props.selection, pressed.markup.id)
      if (pressed.part === 'replies') props.selection.select([pressed.markup.id])
      else
        selectClickedMarkup(
          props.selection,
          pressed.markup.id,
          pdfClickMerge(pickModifier(event, false, 'pdf'), behaviour()),
          behaviour(),
        )
      if (pressed.part === 'replies') props.onOpenThread?.(pressed.markup.id)
      now().scene.invalidate()
    }
    /** A plain click whose first pick is a note (or a text markup's note) with a closed popup. */
    const openClickedNote = (event: PointerEvent) => {
      const { props, scene } = now()
      if (!props.shown) return
      const candidate = firstClickable(
        markupCandidatesAt(
          scene.stack,
          {
            byPage: markupsByPage(props.markups),
            hiddenLayerIds: props.hiddenLayerIds,
            skip: props.pickSkip ?? null,
            selected: props.selection,
          },
          scene.toStack(event),
          scene.mmPerPixel,
        ),
      )
      const markup = candidate && props.markups.find((item) => item.id === candidate.itemId)
      const note = markup && markupPopupNote(markup)
      if (!markup || !note || note.popup.open) return
      const refusal = props.runOpen(
        setNotePopupsOpenMutation({ kind: 'markups', ids: [markup.id] }, true),
      )
      props.onMessage?.(refusal)
    }
    const cancel = (event: PointerEvent) => {
      if (plain?.pointer === event.pointerId) plain = null
      if (press && event.pointerId === press.pointer) end()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !press?.moved) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    const leave = () => {
      if (!cursorSet) return
      canvas.style.cursor = ''
      cursorSet = false
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('pointerleave', leave)
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      end()
      leave()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('pointerleave', leave)
      stopKeys()
    }
  }, [canvas, interactive, latest, setPreview])

  // The wheel over a popup scrolls its text; over the editor in a popup, the editor. Taken on the
  // document before the page view's own wheel listener (on the canvas's parent, capturing).
  useEffect(() => {
    const doc = canvas.ownerDocument
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return
      const target = event.target
      const host = canvas.parentElement
      if (!host || !isNode(target) || !host.contains(target)) return
      if (target !== canvas) {
        // The in-place editor's field scrolls itself when its text overflows.
        const field = (target as Element).closest?.('[data-rich-text-field]')
        if (field && field.scrollHeight > field.clientHeight + 1) event.stopPropagation()
        return
      }
      const current = latest.current
      const hit = popupAt(current, event)
      if (!hit || hit.markup.id === current.props.editingId) return
      const note = markupPopupNote(hit.markup)
      if (!note) return
      const geometry = notePopupGeometry(note.popup.box, note.target)
      const layout = notePopupTextLayout(note.content, noteFontOf(hit.markup.style), geometry)
      const was = current.scroll.get(hit.markup.id) ?? 0
      const px = event.deltaY * (event.deltaMode === 1 ? WHEEL_LINE_PX : 1)
      const next = clampPopupScroll(was + px * current.scene.mmPerPixel, layout)
      if (Math.abs(next - was) < 1e-9 && clampPopupScroll(Infinity, layout) === 0) return
      event.preventDefault()
      event.stopPropagation()
      if (Math.abs(next - was) < 1e-9) return
      setScroll((scroll) => new Map(scroll).set(hit.markup.id, next))
      current.scene.invalidate()
    }
    doc.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => doc.removeEventListener('wheel', wheel, { capture: true })
  }, [canvas, latest, setScroll])
}
