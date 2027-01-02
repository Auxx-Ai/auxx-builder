/**
 * Where the Agent panel lives (in-app agent plan, IA23, IA26), drawn once by the shell's frame:
 *
 * - **Docked**: a slot beside the project rail (in a project) or at the workspace's left edge
 *   (outside one), 400 px wide by default, over the layout like the rail's Items panel and with
 *   the same slide, and made wider or narrower by its right edge (←/→ step 16 px). Unlike Items it
 *   stays open while the person works on the canvas: a pointer down outside does nothing; ×, the
 *   rail button and Escape with the focus inside close it.
 * - **Docked and floating** sit at `z-[41]`: over the background work card (`z-40`, FLT21), under
 *   dialogs (`z-50`).
 * - **Floating**: one card over everything but dialogs, on the shared floating surface
 *   (`src/ui/floating/`): dragged by its header, snapping to a window corner when dropped within 24
 *   px of one (FLT6), made taller or shorter by a handle along its bottom edge (↑/↓ step 16 px) and
 *   wider or narrower by either side (←/→), its place (a corner or fractions of the window) and
 *   size (px) remembered per person, the docked width apart. Popping out morphs the docked
 *   rectangle into the card (size, corner radius, shadow), then the card bobs twice (1.6 s, 6 px);
 *   docking back tweens the card onto the slot (320 ms, `cubic-bezier(0.32, 0.72, 0, 1)`) and it
 *   becomes the docked panel. Under reduced motion the fades stay and the movement goes.
 *
 * **One host node** (as the `auxxai` mail composer's pop-out): the content is portalled into one
 * `div` made once, and that node is moved between the slot and the card with `appendChild`.
 * `createPortal` keys on the container's identity, not its place in the document, so nothing
 * remounts: a streaming conversation, the composer's text and its caret survive every move. Both
 * the slot and the card stay mounted for the same reason (unmounting the one holding the node
 * would detach it, and the focus with it, before the move).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isHTMLTag } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { FloatingHeightHandle, FloatingWidthHandle } from '../../ui/floating/resize-handles'
import { FLOATING_SURFACE_CLASS, useFloatingSurface } from '../../ui/floating/use-floating-surface'
import { cn } from '../../ui/lib/utils'
import { deferredComponent } from '../ui/deferred-component'
import { isAgentShortcut } from './agent-actions'
import {
  AGENT_FLOAT_EDGE,
  AGENT_FLOAT_MIN_HEIGHT,
  AGENT_OVERHANG,
  AGENT_PANEL_MAX_WIDTH,
  AGENT_PANEL_MIN_WIDTH,
  AGENT_PANEL_WIDTH,
  AGENT_SNAP_PX,
  type AgentFloat,
  agentFloatAtPop,
  agentPanelWidth,
  agentPlacementFromPixels,
  agentResizedPlacement,
  clampAgentSize,
  sameFloatingPlacement,
} from './agent-float'
import { useAgentAvailability } from './host'
import {
  agentPanelState,
  agentPersonId,
  closeAgentPanel,
  finishAgentDock,
  finishAgentMotion,
  saveAgentDockWidth,
  saveAgentFloat,
  savedAgentDockWidth,
  savedAgentFloat,
  openAgentPanel,
  toggleAgentPanel,
  useAgentPanel,
} from './store'
import '../../ui/styles/glass.css'
import './agent-panel.css'

/** Fetched when the panel first opens; from then on it stays mounted, open or not. */
let contentLoaded = false
const AgentPanelContent = deferredComponent(
  async () => {
    const { AgentPanelContent: Content } = await import('./agent-panel-content')
    contentLoaded = true
    return Content
  },
  { onFailed: () => closeAgentPanel() },
)

/**
 * Captures the focus and caret inside `host` before a move and gives them back after (moving a
 * node out of the document drops the focus). Focus outside the host is never touched.
 */
function preserveFocusAcrossMove(host: HTMLElement): () => void {
  const active = document.activeElement as HTMLElement | null
  if (!active || !host.contains(active)) return () => {}
  const input = isHTMLTag(active, 'input') || isHTMLTag(active, 'textarea') ? active : null
  const start = input?.selectionStart ?? null
  const end = input?.selectionEnd ?? null
  const selection = window.getSelection()
  const range =
    !input && selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null
  return () => {
    active.focus({ preventScroll: true })
    if (input && start !== null && end !== null) input.setSelectionRange(start, end)
    else if (range) {
      const next = window.getSelection()
      next?.removeAllRanges()
      next?.addRange(range)
    }
  }
}

export function AgentPanelHost({
  anchor,
  inset,
}: {
  /** The element the docked panel covers the left edge of (the project workspace, the layout). */
  anchor: () => HTMLElement | null
  /** How far right of the anchor's left edge the docked panel starts (the rail's width). */
  inset: number
}) {
  const availability = useAgentAvailability()
  const panel = useAgentPanel()
  const shown = availability.state !== 'off'
  const [host] = useState(() => {
    if (typeof document === 'undefined') return null
    const element = document.createElement('div')
    element.className = 'agent-panel-host'
    return element
  })
  const slotRef = useRef<HTMLElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const floating = panel.open && panel.placement === 'floating'
  const docked = panel.open && panel.placement === 'docked'
  // Closed before its code came: unmounted, so the next opening asks for it again.
  const opened = useRef(false)
  opened.current = panel.open || (opened.current && contentLoaded)

  // The slot's place: the anchor's left edge (plus the rail), its top and height.
  const [dock, setDock] = useState<{ left: number; top: number; height: number }>({
    left: inset,
    top: 0,
    height: 0,
  })
  // The docked width: the person's, kept inside the window.
  const [dockWidth, setDockWidth] = useState(AGENT_PANEL_WIDTH)
  useEffect(() => {
    if (!shown) return
    const saved = savedAgentDockWidth(agentPersonId())
    if (saved) setDockWidth(agentPanelWidth(saved, window.innerWidth - dock.left))
  }, [shown, availability.state])
  const resizeDock = (edge: number, save: boolean) => {
    const next = agentPanelWidth(edge - dock.left, window.innerWidth - dock.left)
    setDockWidth(next)
    if (save) saveAgentDockWidth(agentPersonId(), next)
  }
  const measure = useCallback(() => {
    const element = anchor()
    const box = element?.getBoundingClientRect()
    const next =
      box && box.height > 0
        ? {
            left: Math.round(box.left + inset),
            top: Math.round(box.top),
            height: Math.round(box.height),
          }
        : { left: inset, top: 40, height: Math.max(0, window.innerHeight - 40) }
    setDock((before) =>
      before.left === next.left && before.top === next.top && before.height === next.height
        ? before
        : next,
    )
  }, [anchor, inset])
  useLayoutEffect(() => {
    if (!shown) return
    measure()
    const element = anchor()
    const observer = new ResizeObserver(measure)
    if (element) observer.observe(element)
    observer.observe(document.documentElement)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [shown, measure, anchor, panel.open])

  // The one host node goes where the panel is.
  useLayoutEffect(() => {
    if (!host || !shown) return
    const parent = floating ? cardRef.current : slotRef.current
    if (!parent || host.parentElement === parent) return
    const restore = preserveFocusAcrossMove(host)
    parent.appendChild(host)
    restore()
  })
  useEffect(() => () => host?.remove(), [host])

  // ⌘J / Ctrl+J (`isAgentShortcut`): opens the panel and puts the caret in the composer; open with
  // focus elsewhere, it moves focus in; pressed with focus inside the panel, it closes (a floating
  // window docks back), as the rail's ✦ does. Captured first, so no app key handler sees it.
  useEffect(() => {
    if (!shown || !host) return
    const key = (event: KeyboardEvent) => {
      if (!isAgentShortcut(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (agentPanelState().open && host.contains(document.activeElement)) {
        toggleAgentPanel()
        return
      }
      openAgentPanel()
      const focusContent = () =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!agentPanelState().open) return
            const target =
              host.querySelector<HTMLElement>('textarea[aria-label="Message the agent"]') ??
              host.querySelector<HTMLElement>('[data-agent-content] button')
            target?.focus({ preventScroll: true })
          }),
        )
      if (contentLoaded) focusContent()
      // A failed load is told by the content, which closes the panel.
      else void AgentPanelContent.load().then(focusContent, () => {})
    }
    // Every app window: ⌘J in a popped-out tile's window opens the panel too.
    return listenAppWindows('window', 'keydown', key, true)
  }, [shown, host])

  // The floating card's place and size, and everything that moves it: the shared surface.
  const [float, setFloat] = useState<AgentFloat>(() =>
    agentFloatAtPop(null, { width: 0, height: 0 }, 0),
  )
  const surface = useFloatingSurface<HTMLDivElement>({
    placement: float.placement,
    onPlace: (placement) => {
      const person = agentPersonId()
      saveAgentFloat(person, { ...savedSize(person), placement })
      const changed = !sameFloatingPlacement(placement, float.placement)
      if (changed) setFloat((current) => ({ ...current, placement }))
      return changed
    },
    size: (room) => clampAgentSize(float, room),
    marginPx: AGENT_FLOAT_EDGE,
    snapPx: AGENT_SNAP_PX,
    overhang: AGENT_OVERHANG,
    gripEnabled: floating && panel.motion !== 'dock',
  })
  const { box, room, surfaceRef } = surface
  const setCard = useCallback(
    (element: HTMLDivElement | null) => {
      cardRef.current = element
      surfaceRef(element)
    },
    [surfaceRef],
  )
  const movable = floating && panel.motion !== 'dock'
  // Opening docked after a dock tween shows the slot at once (no slide: the card was there).
  const [instant, setInstant] = useState(false)
  const docRect = () => ({
    left: dock.left,
    top: dock.top,
    width: dockWidth,
    height: dock.height,
  })

  // Pop out: the morph from the docked rectangle to the place the person saved, then the bob.
  useLayoutEffect(() => {
    if (panel.motion !== 'pop') return
    const measured = surface.measureRoom()
    const saved = savedAgentFloat(agentPersonId(), (pixels) =>
      agentPlacementFromPixels(pixels, measured, dock.top),
    )
    const next = agentFloatAtPop(saved, measured, dock.top)
    setFloat(next)
    surface.flyOut({
      from: docRect(),
      to: surface.boxFor(next.placement, clampAgentSize(next, measured)),
      onFinish: finishAgentMotion,
    })
  }, [panel.motion])

  // Dock back: the tween onto the slot, then docked.
  useLayoutEffect(() => {
    if (panel.motion !== 'dock') return
    surface.flyIn({
      to: docRect(),
      onFinish: () => {
        setInstant(true)
        finishAgentDock()
      },
    })
  }, [panel.motion])
  // The instant open lasts one open: the next close and open slide again.
  useEffect(() => {
    if (!docked && instant) setInstant(false)
  }, [docked, instant])

  // The menu bar button while floating: the card bobs where it is.
  useEffect(() => {
    if (!panel.attention || !floating || panel.motion !== 'none') return
    surface.bob()
  }, [panel.attention])

  // Closing while floating forgets the motion.
  useEffect(() => {
    if (!panel.open) surface.stop()
  }, [panel.open])

  /** The person's saved size, the part a new place or the other side's resize leaves alone. */
  const savedSize = (person: string) => {
    const saved = savedAgentFloat(person, () => float.placement)
    return {
      ...(saved?.height && { height: saved.height }),
      ...(saved?.width && { width: saved.width }),
    }
  }
  /** A resize: the place follows the side that stayed; a release saves the size just resized. */
  const resizeTo = (
    next: AgentFloat,
    topLeft: { left: number; top: number },
    resized: { height?: number; width?: number } | null,
  ) => {
    const placement = agentResizedPlacement(room, float.placement, topLeft, next)
    setFloat({ ...next, placement })
    if (!resized) return
    const person = agentPersonId()
    saveAgentFloat(person, { ...savedSize(person), ...resized, placement })
  }
  // By the bottom edge: the top stays, the bottom stays above the window's edge.
  const resizeBottom = (edge: number, save: boolean) => {
    const bottom = Math.max(AGENT_FLOAT_MIN_HEIGHT, room.height - box.top - AGENT_FLOAT_EDGE)
    const { height } = clampAgentSize(
      { width: box.width, height: Math.min(edge - box.top, bottom) },
      room,
    )
    resizeTo({ ...float, height }, box, save ? { height } : null)
  }
  // By a side: the other side stays.
  const resizeSide = (side: 'left' | 'right', edge: number, save: boolean) => {
    const right = box.left + box.width
    const space =
      side === 'left' ? right - AGENT_FLOAT_EDGE : room.width - AGENT_FLOAT_EDGE - box.left
    const width = agentPanelWidth(side === 'left' ? right - edge : edge - box.left, space)
    resizeTo(
      { ...float, width },
      { left: side === 'left' ? right - width : box.left, top: box.top },
      save ? { width } : null,
    )
  }

  if (!shown || !host) return null
  return (
    <>
      <aside
        ref={slotRef}
        aria-label="Agent"
        data-agent-panel="docked"
        data-open={docked}
        data-instant={instant || undefined}
        inert={!docked}
        className="agent-panel-dock glass-tokens fixed z-[41] flex flex-col border-r border-border"
        style={{ left: dock.left, top: dock.top, height: dock.height, width: dockWidth }}
      >
        <FloatingWidthHandle
          side="right"
          edge={dock.left + dockWidth}
          width={dockWidth}
          min={AGENT_PANEL_MIN_WIDTH}
          max={AGENT_PANEL_MAX_WIDTH}
          enabled={docked}
          label="Resize Agent panel"
          data-agent-resize-width="right"
          onResize={resizeDock}
        />
      </aside>
      {typeof document !== 'undefined' &&
        createPortal(
          // The room: the window, under dialogs and over the background work card (FLT21), taking
          // no pointer itself.
          <div
            ref={surface.roomRef}
            data-floating-room=""
            className="pointer-events-none fixed inset-0 z-[41]"
          >
            {/*
             * Not `role="dialog"`: the apps' keys (Space-pan, tool keys, Page Down) stand aside
             * while any dialog is in the document, and the card is always mounted and non-modal.
             */}
            <div
              ref={setCard}
              role="complementary"
              aria-label="Agent"
              data-agent-panel="floating"
              data-open={floating}
              inert={!floating}
              className={cn(
                FLOATING_SURFACE_CLASS,
                'agent-panel-card glass-tokens flex flex-col overflow-hidden border border-border',
              )}
              {...surface.surfaceProps}
            >
              <FloatingHeightHandle
                edge={box.top + box.height}
                height={box.height}
                min={AGENT_FLOAT_MIN_HEIGHT}
                enabled={movable}
                label="Resize Agent window"
                data-agent-resize=""
                onStart={surface.land}
                onResize={resizeBottom}
              />
              {(['left', 'right'] as const).map((side) => (
                <FloatingWidthHandle
                  key={side}
                  side={side}
                  edge={side === 'left' ? box.left : box.left + box.width}
                  width={box.width}
                  min={AGENT_PANEL_MIN_WIDTH}
                  max={AGENT_PANEL_MAX_WIDTH}
                  enabled={movable}
                  label={`Resize Agent window from the ${side}`}
                  data-agent-resize-width={side}
                  onStart={surface.land}
                  onResize={(edge, save) => resizeSide(side, edge, save)}
                />
              ))}
            </div>
          </div>,
          document.body,
        )}
      {createPortal(
        // Escape with the focus inside closes the docked panel (a menu or popover of the panel
        // handles its own Escape first). Keys typed here never reach the apps' shortcuts.
        <div
          className="contents"
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key !== 'Escape' || event.defaultPrevented) return
            if (panel.placement === 'docked') closeAgentPanel()
          }}
        >
          {opened.current && <AgentPanelContent grip={surface.grip} />}
        </div>,
        host,
      )}
    </>
  )
}
