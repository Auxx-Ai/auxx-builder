/**
 * Simplify's hover preview on the page: while the pointer is on the bar's Simplify, the nodes the
 * click removes are drawn as red ✕ and the nodes kept for their edges' data (G4) as amber rings. A
 * special tool's short bar adds the moved nodes' new places (red dots) and the outlines as they
 * would be (dashed red). The bar sets what to draw in a store held out of the app's state (as the
 * edge hover is), so a hover renders the pane and not the whole app; the active pane draws the
 * markups of its own document over its page view (`PdfFormSceneBridge`). Nothing is saved.
 */
import { useSyncExternalStore } from 'react'
import type { Point2 } from '../../geometry/vec2'
import type { PdfFormScene, PdfFormSceneStore } from '../forms/form-layer'
import type { PdfDocument } from '../model/document'
import { pageToStack, stackToScreen } from '../view/page-layout'
import type { PdfSimplifyPreview } from './simplify'

export interface PdfSimplifyPreviewStore {
  get(): PdfSimplifyPreview | null
  set(preview: PdfSimplifyPreview | null): void
  subscribe(listener: () => void): () => void
}

export function createPdfSimplifyPreviewStore(): PdfSimplifyPreviewStore {
  let current: PdfSimplifyPreview | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set(preview) {
      if (preview === current) return
      current = preview
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** The one preview of the app: one selection bar sets it, the active pane draws it. */
export const pdfSimplifyPreviewStore = createPdfSimplifyPreviewStore()

export function usePdfSimplifyPreview(
  store: PdfSimplifyPreviewStore = pdfSimplifyPreviewStore,
): PdfSimplifyPreview | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** Half the ✕'s size and the ring's radius, CSS px. */
const MARK_PX = 4.5

export function PdfSimplifyPreviewOverlay(props: {
  preview: PdfSimplifyPreview
  document: PdfDocument
  scene: PdfFormSceneStore
}) {
  const { scene: store } = props
  const scene = useSyncExternalStore(store.subscribe, store.get, store.get)
  return scene ? <Marks {...props} view={scene} /> : null
}

function Marks({
  preview,
  document,
  view,
}: {
  preview: PdfSimplifyPreview
  document: PdfDocument
  view: PdfFormScene
}) {
  const ids = new Set(document.records.markups.map((markup) => markup.id))
  const shown = preview.markups.filter(
    (item) => (item.session || ids.has(item.markupId)) && view.stack.byId.has(item.pageId),
  )
  if (!shown.length) return null
  const toPane = (pageId: string, point: Point2) =>
    stackToScreen(view.camera, view.size, pageToStack(view.stack.byId.get(pageId)!, point))
  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
      aria-hidden
      data-simplify-preview
    >
      {shown.map((item, index) => (
        <g
          key={item.session ? `session:${index}` : item.markupId}
          data-simplify-preview-markup={item.session ? 'session' : item.markupId}
        >
          {item.outlines?.map((outline, index) => {
            const points = outline.points.map((point) => toPane(item.pageId, point))
            if (points.length < 2) return null
            const d = `${points.map(({ x, y }, at) => `${at ? 'L' : 'M'}${x} ${y}`).join('')}${outline.closed ? 'Z' : ''}`
            return (
              <path
                key={`o${index}`}
                data-simplify-outline
                className="text-red-600"
                d={d}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            )
          })}
          {item.moved?.map((point, index) => {
            const { x, y } = toPane(item.pageId, point)
            return (
              <circle
                key={`m${index}`}
                data-simplify-moved
                className="text-red-600"
                cx={x}
                cy={y}
                r={MARK_PX - 1}
                fill="currentColor"
                stroke="white"
                strokeWidth={1.5}
              />
            )
          })}
          {item.removed.map((point, index) => {
            const { x, y } = toPane(item.pageId, point)
            return (
              <g key={`r${index}`} data-simplify-removed className="text-red-600">
                <circle cx={x} cy={y} r={MARK_PX + 2} fill="white" opacity={0.85} />
                <path
                  d={`M${x - MARK_PX} ${y - MARK_PX}L${x + MARK_PX} ${y + MARK_PX}M${x + MARK_PX} ${y - MARK_PX}L${x - MARK_PX} ${y + MARK_PX}`}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </g>
            )
          })}
          {item.kept.map((point, index) => {
            const { x, y } = toPane(item.pageId, point)
            return (
              <circle
                key={`k${index}`}
                data-simplify-kept
                className="text-amber-500"
                cx={x}
                cy={y}
                r={MARK_PX + 1}
                fill="white"
                stroke="currentColor"
                strokeWidth={2.5}
              />
            )
          })}
        </g>
      ))}
    </svg>
  )
}
