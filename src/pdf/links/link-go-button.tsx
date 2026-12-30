/**
 * The Go to button: a plain click selects a link as any markup instead of following it, and with
 * one link selected a `ViewportActionButton` beside its top right corner says where it goes
 * (`describeLinkAction`: "Go to page 3", "Open B.pdf, page 2", "Open https://…") and follows it on
 * a click, as ⌘/Ctrl-click on the link does. ⌘/Ctrl-click on the button opens it in a new tab where
 * the pane can (a project's Sheets tab, STB4).
 *
 * Mounted over the page view's canvas by `PdfPane`, positioned from the scene a
 * `PdfFormSceneBridge` hands it (stack, live camera and size), as the dimension text button.
 */
import { ArrowUpRight } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { ViewportActionButton } from '../../ui/viewport-action-button'
import type { PdfFormSceneStore } from '../forms/form-layer'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import type { PdfLinkMarkup } from './commands'
import { cssPxPerMm, pageBoxToStack } from '../view/page-layout'
import { describeLinkAction } from './targets'

/** The longest text the button shows; the whole of it is its tooltip. */
const GO_TEXT_MAX = 40

export interface PdfLinkGoButtonProps {
  /** The one selected link. */
  link: PdfLinkMarkup
  document: PdfDocument
  /** The page view's scene (`PdfFormSceneBridge`). */
  scene: PdfFormSceneStore
  /** Follows the link; `newTab`: ⌘/Ctrl held. */
  onGo(newTab: boolean): void
}

export function PdfLinkGoButton({ link, document, scene: sceneStore, onGo }: PdfLinkGoButtonProps) {
  const scene = useSyncExternalStore(sceneStore.subscribe, sceneStore.get, sceneStore.get)
  const slot = scene?.stack.byId.get(link.pageId)
  if (!scene || !slot) return null
  // The top right corner as shown (stack y up), whatever the page's rotation.
  const box = pageBoxToStack(slot, markupBounds(link))
  const scale = cssPxPerMm(scene.camera.zoom)
  const x = (box.maxX - scene.camera.pan.x) * scale + scene.size.width / 2
  const y = scene.size.height / 2 - (box.maxY - scene.camera.pan.y) * scale
  if (x < 0 || y < 0 || x > scene.size.width || y > scene.size.height) return null
  const text = describeLinkAction(document, link.geometry.action)
  const shown = text.length > GO_TEXT_MAX ? `${text.slice(0, GO_TEXT_MAX - 1)}…` : text
  return (
    <div
      data-link-go-overlay={link.id}
      style={{
        position: 'absolute',
        left: x + 4,
        top: y,
        transform: 'translate(0, -100%)',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <ViewportActionButton
        label={text}
        variant="info"
        data-testid="pdf-link-go"
        onClick={(event) => onGo(event.metaKey || event.ctrlKey)}
      >
        <ArrowUpRight size={11} aria-hidden="true" />
        {shown}
      </ViewportActionButton>
    </div>
  )
}
