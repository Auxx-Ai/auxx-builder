/**
 * Tab order badges (`FA-h`): with the Form toolbar's **Tab order** switch on, every widget of the
 * pages in view carries a numbered badge, its place in its page's Tab order (from 1). DOM over the
 * canvas like the field layer (`form-layer.tsx`), placed with the same scene store, so never drawn
 * into tiles or exports.
 *
 * The switch is `pdfFormTabOrderStore`: one flag for the app (not saved), set by the Form toolbar
 * (`FA-d`) and read here.
 */
import { useSyncExternalStore } from 'react'
import { pageToStack, visibleRect } from '../view/page-layout'
import type { PdfDocumentForm } from './document-form'
import type { PdfFormScene, PdfFormSceneStore } from './form-layer'
import { stackToScreen } from './placement'

// ── The switch ─────────────────────────────────────────────────────────────────────────────

export interface PdfFormTabOrderStore {
  get(): boolean
  set(show: boolean): void
  toggle(): void
  subscribe(listener: () => void): () => void
}

export function createPdfFormTabOrderStore(initial = false): PdfFormTabOrderStore {
  let show = initial
  const listeners = new Set<() => void>()
  const set = (next: boolean) => {
    if (next === show) return
    show = next
    for (const listener of [...listeners]) listener()
  }
  return {
    get: () => show,
    set,
    toggle: () => set(!show),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** The app's Tab order switch (the Form toolbar's, `FA-d`). */
export const pdfFormTabOrderStore: PdfFormTabOrderStore = createPdfFormTabOrderStore()

/** Whether the Tab order badges show (`store`: the app's by default). */
export function useShowPdfFormTabOrder(store: PdfFormTabOrderStore = pdfFormTabOrderStore) {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

// ── The badges ─────────────────────────────────────────────────────────────────────────────

export interface PdfFormTabBadge {
  key: string
  widgetId: string
  pageId: string
  /** Its place in the page's Tab order, from 1. */
  number: number
  /** The widget's top-left corner as shown (pane CSS px): where the badge sits. */
  x: number
  y: number
}

/** The badges of the widgets on the pages in view, numbered per page in Tab order. */
export function tabOrderBadges(
  scene: Pick<PdfFormScene, 'stack' | 'camera' | 'size'>,
  form: Pick<PdfDocumentForm, 'pageWidgets'>,
): PdfFormTabBadge[] {
  const view = visibleRect(scene.camera, scene.size)
  const badges: PdfFormTabBadge[] = []
  for (const slot of scene.stack.slots) {
    const top = Math.max(slot.top, slot.bottom)
    const bottom = Math.min(slot.top, slot.bottom)
    if (slot.right < view.minX || slot.left > view.maxX || top < view.minY || bottom > view.maxY)
      continue
    // A file's hidden widgets are no stops and have no place (adoption drops them).
    const shown = form.pageWidgets(slot.pageId).filter((entry) => !entry.widget.hidden)
    shown.forEach(({ widget }, index) => {
      const { box } = widget
      // The corner that shows top-left whatever the page's and the view's rotation.
      const corners = [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.minY },
        { x: box.minX, y: box.maxY },
        { x: box.maxX, y: box.maxY },
      ].map((point) => stackToScreen(scene.camera, scene.size, pageToStack(slot, point)))
      const corner = corners.reduce((best, point) =>
        point.x + point.y < best.x + best.y ? point : best,
      )
      badges.push({
        key: `${slot.pageId}:${widget.id}`,
        widgetId: widget.id,
        pageId: slot.pageId,
        number: index + 1,
        x: Math.round(corner.x * 10) / 10,
        y: Math.round(corner.y * 10) / 10,
      })
    })
  }
  return badges
}

export interface PdfFormTabOrderBadgesProps {
  scene: PdfFormSceneStore
  form: PdfDocumentForm
  /** The switch; the app's by default. */
  store?: PdfFormTabOrderStore
}

/** The badge layer: mount beside the field layer in the pane's positioned box. */
export function PdfFormTabOrderBadges({
  scene: sceneStore,
  form,
  store,
}: PdfFormTabOrderBadgesProps) {
  const show = useShowPdfFormTabOrder(store)
  const scene = useSyncExternalStore(sceneStore.subscribe, sceneStore.get, sceneStore.get)
  if (!show || !scene || !form.hasFields) return null
  return (
    <div
      data-pdf-form-tab-order=""
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      {tabOrderBadges(scene, form).map((badge) => (
        <span
          key={badge.key}
          data-pdf-form-tab-badge={badge.widgetId}
          className="absolute min-w-4 rounded-full bg-info px-1 text-center font-medium text-[10px] text-white leading-4 shadow-sm"
          style={{ left: badge.x, top: badge.y, transform: 'translate(-50%, -50%)' }}
        >
          {badge.number}
        </span>
      ))}
    </div>
  )
}
