/**
 * One app kept by the router. The app is rendered into an element of its own (a portal), which is
 * in the page while the app is shown and taken out of it while the app is hidden: a hidden app
 * keeps its React state, its sessions and its WebGL contexts, but nothing of it is drawn, laid out,
 * focused, clicked or found by a query of the page (the plan's `display: none` and `inert`, and
 * more). Shown, the element lays out as if it were not there (`display: contents`). Its overlays
 * (menus, dialogs, popovers, tooltips) are portalled into it (`PortalContainerProvider`) and not
 * rendered while the app is hidden, so none keeps its page-wide effects (aria-hidden on the rest of
 * the page, the scroll lock) over the app shown. The app hears whether it is shown through
 * `useAppVisibility()`.
 */
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { PortalContainerProvider } from '../../ui/components/portal-container'
import { AppVisibilityProvider, type KeptAppKind } from '../app-visibility'

export function AppSlot({
  kind,
  shown,
  visible = shown,
  children,
}: {
  kind: KeptAppKind
  shown: boolean
  /** Drawn beside the shown app (a split across kinds); default: `shown`. */
  visible?: boolean
  children: ReactNode
}) {
  const [host] = useState(() => {
    const element = document.createElement('div')
    element.dataset.appSlot = kind
    element.style.display = 'contents'
    return element
  })
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const visibility = useMemo(() => ({ kind, shown, visible }), [kind, shown, visible])
  const portals = useMemo(() => ({ container, hidden: !shown }), [container, shown])
  // A ref, not an effect: the place is rendered before the app, so the app's element is in the page
  // before the app's own layout effects measure it.
  const place = useCallback(
    (anchor: HTMLDivElement | null) => {
      if (!anchor) return
      host.dataset.appShown = shown ? '1' : '0'
      if (shown) {
        if (host.parentNode !== anchor) anchor.appendChild(host)
      } else host.remove()
    },
    [host, shown],
  )
  return (
    <>
      <div ref={place} data-app-place={kind} style={{ display: 'contents' }} />
      {createPortal(
        <AppVisibilityProvider value={visibility}>
          <PortalContainerProvider value={portals}>{children}</PortalContainerProvider>
          <div ref={setContainer} data-app-portals={kind} style={{ display: 'contents' }} />
        </AppVisibilityProvider>,
        host,
      )}
    </>
  )
}
