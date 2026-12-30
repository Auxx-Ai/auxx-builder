/**
 * Revision stacks on a project's sheets tab: behind each page in view whose sheet has more than one
 * revision, one to three paper edges (`stack-edges.ts`), and in its top right corner a small
 * control that unfolds the stack (shown while the pointer is over the page, or on keyboard focus).
 * Mounted in the page view's tool overlay slot, as the compare layer is.
 *
 * - **No layout shift:** the edges are drawn in the page gap under the page's own edge and paper
 *   (negative render orders), never in the layout's page sizes.
 * - **Cheap while scrolling:** a scroll frame reads the pages in view (`pagesInRect`, a search over
 *   the rows) and a memoized depth per page (`RevisionDepths`, the register read once per page).
 *   The edges' meshes and the controls' DOM are memoized on the stacked pages in view and the zoom,
 *   so a pan frame changes neither: the controls' layer is moved by one style write (a transform
 *   and a `--stack-px` scale), not by rendering its React root again. Nothing is loaded.
 *
 * A hidden element (`data-testid="revision-stack-edges"`) lists the stacked pages drawn
 * (`pageId:edges`) and the edge offset in CSS px, for tests and the agent's eyes.
 */
import { Layers } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MeshBasicMaterial, PlaneGeometry } from 'three'
import { isNode } from '../../app-windows/dom-guards'
import { PDF_VIEW } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import { useDomOverlay } from '../../scene/use-dom-overlay'
import { usePdfPageScene } from '../interaction/page-scene-context'
import type { PdfPage } from '../model/document'
import { cssPxPerMm, type PageSlot, pagesInRect, visibleRect } from '../view/page-layout'
import {
  REVISION_STACK_LOOK,
  type RevisionDepths,
  stackEdgeBoxes,
  stackEdgeCount,
  stackEdgeOffsetMm,
} from './stack-edges'

/** What a pane needs to draw its revision stacks (`PdfPaneProps.revisionStacks`). */
export interface RevisionStackPane {
  /** The depth of each page's sheet (`revisionDepthsOf(store, documentId)`). */
  depths: RevisionDepths
  /** The control of page `pageId` was pressed: unfold its stack. */
  onUnfold(pageId: string): void
}

export interface RevisionStackLayerProps extends RevisionStackPane {
  /** The pane document's pages (the depth memo's key, and the controls' sheet numbers). */
  pages: readonly PdfPage[]
  dark: boolean
}

/** Under the page's edge (render order 0) and paper (1): the edges never cover the page. */
const EDGE_Z = -1
const edgeOrder = (depth: number, part: 'border' | 'paper') =>
  -10 * depth + (part === 'paper' ? 1 : 0)

const PLANE = new PlaneGeometry(1, 1)
const material = (color: string) =>
  new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, toneMapped: false })
const MATERIALS = {
  paper: material(REVISION_STACK_LOOK.paper),
  light: material(REVISION_STACK_LOOK.border.light),
  dark: material(REVISION_STACK_LOOK.border.dark),
}
const noRaycast = () => {}

function EdgeRect(props: { box: PdfBox; order: number; material: MeshBasicMaterial }) {
  const { box } = props
  return (
    <mesh
      geometry={PLANE}
      material={props.material}
      dispose={null}
      position={[(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, EDGE_Z]}
      scale={[box.maxX - box.minX, box.maxY - box.minY, 1]}
      renderOrder={props.order}
      raycast={noRaycast}
    />
  )
}

const SlotEdges = memo(function SlotEdges(props: {
  slot: PageSlot
  edges: number
  offsetMm: number
  hairlineMm: number
  dark: boolean
}) {
  const boxes = stackEdgeBoxes(props.slot, props.edges, props.offsetMm, props.hairlineMm)
  const border = props.dark ? MATERIALS.dark : MATERIALS.light
  return (
    <group name={`pdf-revision-stack:${props.slot.pageId}`}>
      {boxes.map((edge) => (
        <group key={edge.depth}>
          <EdgeRect box={edge.border} order={edgeOrder(edge.depth, 'border')} material={border} />
          <EdgeRect
            box={edge.paper}
            order={edgeOrder(edge.depth, 'paper')}
            material={MATERIALS.paper}
          />
        </group>
      ))}
    </group>
  )
})

interface Stacked {
  slot: PageSlot
  edges: number
}

/** The control's inset from the page's top right corner, CSS px. */
const CONTROL_INSET_PX = 6

/** The stacks of the pages in view, inside the page view's tool overlay slot. */
export function RevisionStackLayer(props: RevisionStackLayerProps) {
  const scene = usePdfPageScene()
  const { stack, camera, size, canvas } = scene
  const { depths, pages, dark } = props
  const scale = cssPxPerMm(camera.zoom)

  // The stacked pages in view (one row more on each side, drawn ahead of the scroll).
  const stacked: Stacked[] = []
  for (const index of pagesInRect(stack, visibleRect(camera, size), 1)) {
    const slot = stack.slots[index]
    if (!slot) continue
    const edges = stackEdgeCount(depths.of(slot.pageId, pages))
    if (edges > 0) stacked.push({ slot, edges })
  }
  const key = stacked.map((each) => `${each.slot.pageId}:${each.edges}`).join(' ')
  const maxEdges = stacked.reduce((most, each) => Math.max(most, each.edges), 0)
  const offsetMm = stackEdgeOffsetMm(maxEdges || 1, scale, PDF_VIEW.pageGapMm)
  const hairlineMm = REVISION_STACK_LOOK.hairlinePx / scale

  // `key` stands for `stacked` (its slots are of `stack`).
  const edges = useMemo(
    () =>
      stacked.map((each) => (
        <SlotEdges
          key={each.slot.pageId}
          slot={each.slot}
          edges={each.edges}
          offsetMm={offsetMm}
          hairlineMm={hairlineMm}
          dark={dark}
        />
      )),
    [key, stack, offsetMm, hairlineMm, dark],
  )

  // The page under the pointer shows its control.
  const [hovered, setHovered] = useState<string | null>(null)
  const latestScene = useRef(scene)
  latestScene.current = scene
  const layer = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const at = latestScene.current.pagePointAt(event)
      setHovered(at?.pageId ?? null)
    }
    const leave = (event: PointerEvent) => {
      const to = event.relatedTarget
      if (isNode(to) && layer.current?.contains(to)) return
      setHovered(null)
    }
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    return () => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
    }
  }, [canvas])

  const unfold = useRef(props.onUnfold)
  unfold.current = props.onUnfold
  const labels = useMemo(() => new Map(pages.map((page) => [page.id, page.label])), [pages])

  // The controls' layer: positioned in stack px (`--stack-px` per mm) and moved by a transform,
  // both written straight to the element on every frame (no React render of the overlay root).
  const placement = useRef({ transform: '', scale: 1 })
  placement.current = {
    transform: `translate(${size.width / 2 - camera.pan.x * scale}px, ${size.height / 2 + camera.pan.y * scale}px)`,
    scale,
  }
  const mover = useRef<HTMLDivElement | null>(null)
  const place = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    element.style.transform = placement.current.transform
    element.style.setProperty('--stack-px', String(placement.current.scale))
  }, [])
  const attachMover = useCallback(
    (element: HTMLDivElement | null) => {
      mover.current = element
      place(element)
    },
    [place],
  )
  const attachLayer = useCallback((element: HTMLDivElement | null) => {
    layer.current = element
  }, [])
  useLayoutEffect(() => place(mover.current))

  const offsetPx = Math.round(offsetMm * scale * 10) / 10
  // `key` stands for `stacked` (its slots are of `stack`).
  const controls = useMemo(
    () => (
      <div
        ref={attachLayer}
        className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
        data-revision-stack-layer=""
      >
        <span
          hidden
          data-testid="revision-stack-edges"
          data-revision-stack-pages={key}
          data-revision-stack-offset={offsetPx}
        />
        <div ref={attachMover} className="absolute top-0 left-0 h-0 w-0">
          {stacked.map(({ slot }) => {
            const label = `Show revisions of ${labels.get(slot.pageId) ?? 'this sheet'}`
            const shown = hovered === slot.pageId
            return (
              <button
                key={slot.pageId}
                type="button"
                aria-label={label}
                title={label}
                data-testid="revision-stack-unfold"
                data-revision-stack-page={slot.pageId}
                data-shown={shown ? '' : undefined}
                className={`absolute flex size-7 -translate-x-full items-center justify-center rounded-md border border-neutral-300 bg-white/95 text-neutral-600 shadow-sm transition-opacity hover:text-neutral-900 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary-500 ${shown ? 'pointer-events-auto opacity-100' : 'opacity-0'}`}
                style={{
                  left: `calc(${slot.right}px * var(--stack-px) - ${CONTROL_INSET_PX}px)`,
                  top: `calc(${-slot.top}px * var(--stack-px) + ${CONTROL_INSET_PX}px)`,
                }}
                onPointerLeave={(event) => {
                  if (event.relatedTarget !== canvas) setHovered(null)
                }}
                onClick={() => unfold.current(slot.pageId)}
              >
                <Layers className="size-4" aria-hidden />
              </button>
            )
          })}
        </div>
      </div>
    ),
    [key, stack, hovered, labels, offsetPx, canvas, attachLayer, attachMover],
  )
  useDomOverlay(canvas.parentElement, stacked.length ? controls : null)
  return <>{edges}</>
}
