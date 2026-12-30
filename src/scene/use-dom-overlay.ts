import { HANDLE_STYLE } from '../config/editor-policy'
import { bru } from '../config/bru-profile'
import { Component, createElement, memo, useEffect, useRef, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useSceneTheme } from './scene-theme'
import { useOffscreen } from './offscreen/offscreen-context'
import {
  createOverlayHub,
  type OverlayEntry,
  type OverlayHandle,
  type OverlaySink,
} from './dom-overlay-store'

/**
 * A failing overlay shows nothing until its content changes, and takes no other overlay of the
 * shared root with it.
 */
class OverlayBoundary extends Component<{ node: ReactNode }, { failed: boolean; node: ReactNode }> {
  state = { failed: false, node: this.props.node }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  static getDerivedStateFromProps(
    props: { node: ReactNode },
    state: { failed: boolean; node: ReactNode },
  ) {
    return props.node === state.node ? null : { failed: false, node: props.node }
  }
  render() {
    return this.state.failed ? null : this.props.node
  }
}

/** One overlay in the shared root: renders only when its own node changed. */
const OverlayLeaf = memo(function OverlayLeaf(props: { mount: HTMLElement; node: ReactNode }) {
  return createPortal(createElement(OverlayBoundary, { node: props.node }), props.mount)
})

/**
 * The shared react-dom root of one host. Its own container stays out of the document: every
 * overlay is a portal into its `scene-dom-overlay-root` element, which react-dom listens on.
 */
function overlaySink(host: HTMLElement): OverlaySink<HTMLElement> {
  const view = host.ownerDocument.defaultView
  const root = createRoot(host.ownerDocument.createElement('div'), {
    // As an error no boundary caught: reported, never silent.
    onCaughtError: (error) => (view ? view.reportError(error) : console.error(error)),
  })
  return {
    render(entries: readonly OverlayEntry<HTMLElement>[], sync) {
      const tree = entries.map((entry) =>
        createElement(OverlayLeaf, { key: entry.id, mount: entry.mount, node: entry.node }),
      )
      // Called from a microtask, so never inside a render or commit.
      if (sync) flushSync(() => root.render(tree))
      else root.render(tree)
    },
    dispose: () => root.unmount(),
  }
}

const hub = createOverlayHub<HTMLElement, HTMLElement>({
  sink: overlaySink,
  count: (key) => bru?.add(`ela3.overlay.${key}`),
})

/** A DOM root must be separate from R3F's Three.js reconciler, including portals. */
/**
 * `keep`: the overlay stays at full strength under the edit-focus veil (the session's own badges);
 * every other overlay fades with the view while an edit session is open.
 *
 * Off screen (a view rendered into a sheet viewport or a PDF raster) no overlay mounts: DOM
 * overlays are editing aids of the live view and never print.
 *
 * The overlays of one `parent` share one react-dom root (`dom-overlay-store.ts`): what the scene
 * components of one commit pass here is rendered together a microtask later, in one commit, and
 * an overlay whose node did not change is not rendered at all.
 */
export function useDomOverlay(
  parent: HTMLElement | null,
  node: ReactNode,
  options: { keep?: boolean; keepDuringDrag?: boolean } = {},
) {
  const palette = useSceneTheme()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const host = useOffscreen() ? null : parent
  const overlay = useRef<OverlayHandle | null>(null)
  useEffect(() => {
    if (!host) return
    const container = host.ownerDocument.createElement('div')
    container.className = 'scene-dom-overlay-root'
    containerRef.current = container
    if (options.keep) container.dataset.editFocus = 'keep'
    if (options.keepDuringDrag) container.dataset.dragOverlay = 'keep'
    host.appendChild(container)
    const handle = hub.add(host, container)
    overlay.current = handle
    return () => {
      overlay.current = null
      containerRef.current = null
      // Marked closed at once (the unmount waits for a microtask): a field still in it must not
      // act on the blur it gets when a new root takes the focus (StrictMode mounts twice in dev).
      container.dataset.overlayClosed = 'true'
      handle.remove(() => container.remove())
    }
  }, [host])
  useEffect(() => {
    const container = containerRef.current
    if (container) {
      if (options.keep) container.dataset.editFocus = 'keep'
      else delete container.dataset.editFocus
      if (options.keepDuringDrag) container.dataset.dragOverlay = 'keep'
      else delete container.dataset.dragOverlay
      container.style.setProperty('--marker-color', palette.gridline)
      container.style.setProperty('--marker-selected', palette.selection)
      container.style.setProperty('--grip-ring-width', String(HANDLE_STYLE.ringWidthPx))
      container.style.setProperty('--grip-back-opacity', String(HANDLE_STYLE.backOpacity))
      container.style.setProperty('--handle-ring', palette.background)
      container.style.setProperty('--handle-preview-opacity', String(HANDLE_STYLE.previewOpacity))
      container.style.setProperty('--handle-hover-ring', String(HANDLE_STYLE.hoverRingPx))
      container.style.setProperty(
        '--handle-hover-ring-opacity',
        `${Math.round(HANDLE_STYLE.hoverRingOpacity * 100)}%`,
      )
    }
    overlay.current?.set(node)
  }, [node, host, palette, options.keep, options.keepDuringDrag])
}
