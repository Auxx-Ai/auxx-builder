/**
 * A typed value on a placed DI dimension (Linear, Angle, Radius, Diameter and Arc length): a
 * double-click on a dimension's value text, or a digit typed with one dimension selected, opens the
 * shared `BadgeEditor` at the text, as the builder's sketch dimensions do. A typed value moves the
 * geometry (`dimensionValueEdit`), saved by `setMarkupGeometriesMutation` as one undo step, as a
 * grip drag is. Every other double-click still reaches the app (the Inspector).
 *
 * - The end drawn second moves (an Angle's second ray, an Arc length's end); an arrow beside the
 *   field points at what moves and Tab flips it, keeping what was typed (DE3). A Radius or
 *   Diameter keeps its center, so its Tab flips nothing.
 * - While typing, the dimension as it would be is drawn as a ghost over it, its moving end marked.
 *
 * Two parts, as the drawing tool's badges: `bridge` inside the page view's canvas (the double-click
 * and digit listeners, the ghost) and `editor` over the canvas in the pane's positioned box.
 */
import { isElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument } from '../../app-windows/owner'
import { ArrowRight } from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import type { Point2 } from '../../geometry/vec2'
import type { CanvasMeasurement } from '../../editor/measurement-types'
import { useAppShown } from '../../shell/app-visibility'
import { BadgeEditor } from '../../ui/measurement-badge-inputs'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { pdfMeasurementContext } from '../inspector/measurement-context'
import type { PdfRunCommand } from '../inspector/run-command'
import { usePdfPageScene } from '../interaction/page-scene-context'
import type { PdfSelectionStore } from '../interaction/selection'
import { isMeasurementMarkup } from '../measure/scale'
import {
  drawMeasurementBatch,
  inMeasurementLabelBox,
  type MeasurementDrawOptions,
  measurementLabelBox,
  measurementLook,
} from '../markups/render/measurements'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { PdfToolOverlay } from '../tools/host/pdf-tool-overlay'
import {
  type DimensionMovingEnd,
  dimensionMovingPoint,
  dimensionValue,
  dimensionValueEdit,
  dimensionValueUnits,
  type DimensionMarkup,
  dimensionHasEnds,
  flippedEnd,
  takesDimensionValue,
} from '../tools/measure/dimension/value-edit'
import { cssPxPerMm, type PageStack, pageToStack, type ViewportSize } from '../view/page-layout'
import { usePdfLiveCamera } from '../workspace/camera-store'
import type { PdfCamera, PdfPresentation } from '../workspace/contracts'
import { fadedStyle } from '../model/markup'

/** How a double-click finds a value text: within this many screen pixels of its box. */
const LABEL_HIT_PX = 3
/** The ghost's opacity against the dimension's own. */
const GHOST_OPACITY = 0.45
/** What a digit typed on the canvas opens with (as the drawing tools' badges take). */
const TYPED = /^[0-9.]$/

/** The open value editor of one dimension. */
interface Editing {
  markupId: string
  moving: DimensionMovingEnd
  /** The text it opens with (a typed digit, or what was typed before Tab); absent: the value. */
  text?: string
  /** A new editor per open and per flip. */
  seq: number
}

interface DimensionScene {
  canvas: HTMLCanvasElement
  size: ViewportSize
  stack: PageStack
}

export interface DimensionValueEditOptions {
  /** The pane's presentation (its live camera places the editor). */
  presentation: PdfPresentation
  document: PdfDocument
  /** The markups the pane draws (hidden ones left out). */
  markups: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
  dimmedMarkupIds: ReadonlySet<string> | null
  selection: PdfSelectionStore
  /** The Select tool runs in the active pane (no tool, modify session or text editor). */
  enabled: boolean
  /** How the pane draws measurements (Hide measurement values hides the text to double-click). */
  drawOptions: MeasurementDrawOptions
  run: PdfRunCommand
}

/** The open dimension of `editing`, if it still takes a value. */
const editedMarkup = (document: PdfDocument, editing: Editing | null) => {
  const markup = editing
    ? document.records.markups.find((item) => item.id === editing.markupId)
    : undefined
  return markup && takesDimensionValue(markup) ? markup : null
}

/**
 * The value editor of the pane's dimensions: `bridge` goes into the page view's tool overlays,
 * `editor` over the canvas.
 */
export function useDimensionValueEdit(options: DimensionValueEditOptions): {
  bridge: ReactNode
  editor: ReactNode
  /** The dimension whose value editor is open (the pane hides its text button meanwhile). */
  editingId: string | null
} {
  const [editing, setEditing] = useState<Editing | null>(null)
  const [draft, setDraft] = useState<{ value: number | null; text: string } | null>(null)
  // The page view makes a new stack as it moves and only an open editor reads it: kept here, and the
  // pane rendered for it only while one is open.
  const sceneNow = useRef<DimensionScene | null>(null)
  const editorOpen = useRef(false)
  editorOpen.current = !!editing
  const [, showScene] = useReducer((shown: number) => shown + 1, 0)
  const onScene = useCallback((next: DimensionScene | null) => {
    sceneNow.current = next
    if (editorOpen.current) showScene()
  }, [])
  const scene = sceneNow.current
  const seq = useRef(0)
  const { document, enabled } = options
  const markup = editedMarkup(document, editing)
  // Closed when the dimension goes, or when the Select tool stops.
  useEffect(() => {
    if (editing && (!markup || !enabled)) {
      setEditing(null)
      setDraft(null)
    }
  }, [editing, markup, enabled])
  // A new editor starts without a draft (one opened with text reports it as it mounts).
  const open = (markupId: string, text?: string) => {
    setDraft(null)
    setEditing({ markupId, moving: 'end', seq: ++seq.current, ...(text ? { text } : {}) })
  }
  const ghost = useMemo(() => {
    if (!editing || !markup || draft?.value == null) return null
    const edit = dimensionValueEdit(document, markup.id, draft.value, editing.moving)
    if ('refusal' in edit) return null
    const moved = edit.markups.find((item) => item.id === markup.id)
    return {
      pageId: markup.pageId,
      drafts: edit.markups,
      at: moved && takesDimensionValue(moved) ? dimensionMovingPoint(moved, editing.moving) : null,
    }
  }, [document, editing, markup, draft?.value])
  const bridge = (
    <DimensionValueBridge
      options={options}
      editing={!!editing}
      onScene={onScene}
      onOpen={open}
      ghost={ghost}
    />
  )
  const editor =
    editing && markup && scene ? (
      <DimensionValueEditor
        key={editing.seq}
        options={options}
        scene={scene}
        markup={markup}
        editing={editing}
        onDraft={(value, text) => setDraft({ value, text })}
        onFlip={() =>
          setEditing({
            ...editing,
            moving: dimensionHasEnds(markup) ? flippedEnd(editing.moving) : editing.moving,
            seq: ++seq.current,
            ...(draft ? { text: draft.text } : {}),
          })
        }
        onClose={() => {
          setEditing(null)
          setDraft(null)
        }}
      />
    ) : null
  return { bridge, editor, editingId: editing && markup && scene ? markup.id : null }
}

/** The drawer of the ghost: the dimension's own look, fainter. */
function ghostDrawer(
  document: PdfDocument,
  drawOptions: MeasurementDrawOptions,
): MarkupBatchDrawer {
  return (markup, out) => {
    if (!isMeasurementMarkup(markup)) return
    const look = measurementLook(document, markup, drawOptions)
    drawMeasurementBatch(markup, fadedStyle(look, GHOST_OPACITY), out)
  }
}

/** The box of a dimension's value text; with the values hidden, where the text would stand. */
function labelBox(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  drawOptions: MeasurementDrawOptions,
) {
  const look = measurementLook(document, markup, drawOptions)
  return measurementLabelBox(markup, look)
}

/** Inside the canvas: the double-click on a value text, digits with one dimension selected, the ghost. */
function DimensionValueBridge({
  options,
  editing,
  onScene,
  onOpen,
  ghost,
}: {
  options: DimensionValueEditOptions
  editing: boolean
  onScene(scene: DimensionScene | null): void
  onOpen(markupId: string, text?: string): void
  ghost: { pageId: string; drafts: PdfMarkup[]; at: Point2 | null } | null
}) {
  const scene = usePdfPageScene()
  const { canvas, size, stack } = scene
  const latest = useRef({ options, editing, scene, onOpen })
  latest.current = { options, editing, scene, onOpen }
  const shown = useAppShown()
  useEffect(() => {
    onScene({ canvas, size, stack })
  }, [canvas, size.width, size.height, stack])
  useEffect(() => () => onScene(null), [])
  useEffect(() => {
    if (!shown) return
    // Before the page's own double-click (which opens the Inspector): a hit on a value text is
    // taken here.
    const doubleClick = (event: MouseEvent) => {
      const { options: o, scene: s, onOpen: openAt } = latest.current
      if (!o.enabled) return
      const at = s.pagePointAt(event)
      if (!at) return
      const pad = LABEL_HIT_PX * s.mmPerPixel
      let hit: PdfMarkup | null = null
      for (const markup of o.markups) {
        if (markup.pageId !== at.pageId || !takesDimensionValue(markup)) continue
        if (o.hiddenLayerIds.has(markup.layerId) || o.dimmedMarkupIds?.has(markup.id)) continue
        const box = labelBox(o.document, markup, o.drawOptions)
        // The last drawn (topmost) wins.
        if (box && inMeasurementLabelBox(box, at.point, pad)) hit = markup
      }
      if (!hit) return
      event.preventDefault()
      event.stopImmediatePropagation()
      o.selection.select([hit.id])
      openAt(hit.id)
    }
    const keyDown = (event: KeyboardEvent) => {
      const { options: o, editing: open, onOpen: openAt } = latest.current
      if (!o.enabled || open || event.defaultPrevented) return
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
      if (!TYPED.test(event.key) || ownedElsewhere(event.target)) return
      const ids = o.selection.get().ids
      if (ids.length !== 1) return
      const markup = o.markups.find((item) => item.id === ids[0])
      if (!markup || !takesDimensionValue(markup)) return
      event.preventDefault()
      event.stopPropagation()
      openAt(markup.id, event.key)
    }
    canvas.addEventListener('dblclick', doubleClick, { capture: true })
    const stopKeys = listenAppWindows('window', 'keydown', keyDown, { capture: true })
    return () => {
      canvas.removeEventListener('dblclick', doubleClick, { capture: true })
      stopKeys()
    }
  }, [canvas, shown])
  const { document, drawOptions } = options
  const drawer = useMemo(() => ghostDrawer(document, drawOptions), [document, drawOptions])
  useEffect(() => scene.invalidate(), [ghost])
  if (!ghost) return null
  return (
    <PdfToolOverlay
      preview={{
        pageId: ghost.pageId,
        drafts: ghost.drafts,
        markers: ghost.at ? [{ at: ghost.at, role: 'vertex' }] : [],
        guides: [],
        measurements: [],
      }}
      stack={stack}
      drawMarkup={drawer}
    />
  )
}

/** A key typed in a field, dialog or menu is not the canvas's (as the drawing tools' digits). */
const ownedElsewhere = (target: EventTarget | null) =>
  (isElement(target) &&
    !!target.closest(
      'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="combobox"]',
    )) ||
  !!ownerDocument(target).querySelector('[role="dialog"], [role="menu"]')

/** A page point of `pageId` on the screen of the pane (CSS px from its top left). */
function screenPoint(
  stack: PageStack,
  camera: PdfCamera,
  size: ViewportSize,
  pageId: string,
  point: Point2,
): Point2 | null {
  const slot = stack.byId.get(pageId)
  if (!slot) return null
  const s = pageToStack(slot, point)
  const scale = cssPxPerMm(camera.zoom)
  return {
    x: (s.x - camera.pan.x) * scale + size.width / 2,
    y: size.height / 2 - (s.y - camera.pan.y) * scale,
  }
}

/** What the arrow beside the field names: the end, ray or size the typed value moves. */
function movingLabel(markup: DimensionMarkup, moving: DimensionMovingEnd): string {
  if (!dimensionHasEnds(markup)) return 'Changes the radius'
  const which = moving === 'end' ? 'second' : 'first'
  return markup.kind === 'measure-angle' ? `Turns the ${which} ray` : `Moves the ${which} end`
}

/** Over the canvas: the badge editor at the value text, with the moving end's arrow. */
function DimensionValueEditor({
  options,
  scene,
  markup,
  editing,
  onDraft,
  onFlip,
  onClose,
}: {
  options: DimensionValueEditOptions
  scene: DimensionScene
  markup: DimensionMarkup
  editing: Editing
  onDraft(value: number | null, text: string): void
  onFlip(): void
  onClose(): void
}) {
  const { document, drawOptions } = options
  const camera = usePdfLiveCamera(options.presentation.id, options.presentation.camera)
  const value = dimensionValue(document, markup)
  // At the drawn text; with the values hidden, where the value would stand.
  const look = measurementLook(document, markup, drawOptions)
  const box = measurementLabelBox(
    markup,
    look.lines.length ? look : { ...look, lines: [value.text], above: 1 },
  )
  const anchor = box
    ? screenPoint(scene.stack, camera, scene.size, markup.pageId, box.center)
    : null
  const moving = screenPoint(
    scene.stack,
    camera,
    scene.size,
    markup.pageId,
    dimensionMovingPoint(markup, editing.moving),
  )
  if (!anchor) return null
  const context = pdfMeasurementContext(document, 'mm')
  const units = dimensionValueUnits(value)
  const measurement: CanvasMeasurement = {
    id: `pdf-dimension:${markup.id}:typed`,
    label: 'Dimension value',
    kind: value.kind,
    value: value.value,
    displayText: value.text,
    ...(units ? { displayUnits: units } : {}),
    anchor: [box!.center.x, box!.center.y, 0],
    minimum: 0,
    hint: dimensionHasEnds(markup) ? 'Tab moves the other end' : 'The center stays',
  }
  const turn = moving ? Math.atan2(moving.y - anchor.y, moving.x - anchor.x) : 0
  const close = (focus = false) => {
    onClose()
    if (focus) scene.canvas.focus({ preventScroll: true })
  }
  return (
    <div
      data-measurement-helper={measurement.id}
      data-pdf-dimension-editor={markup.id}
      data-moving-end={editing.moving}
      className="measurement-helper dimension"
      style={{ left: anchor.x, top: anchor.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <BadgeEditor
        context={context}
        measurements={[measurement]}
        anchors={[]}
        canvas={scene.canvas}
        measurement={measurement}
        // Relative typing stays out of the PDF app.
        relativeEntry={false}
        {...(editing.text !== undefined ? { initialText: editing.text } : {})}
        onDraft={onDraft}
        apply={(_measurement, typed, _revision, reason) => {
          // Tab flips the moving end (`advance`), keeping the text; nothing is saved.
          if (reason === 'tab') return null
          const edit = dimensionValueEdit(document, markup.id, typed, editing.moving)
          if ('refusal' in edit) return edit.refusal
          return options.run(
            setMarkupGeometriesMutation(
              edit.markups.map((item) => ({ id: item.id, geometry: item.geometry })),
            ),
          )
        }}
        close={close}
        advance={onFlip}
      />
      <span
        data-pdf-dimension-moving-end={editing.moving}
        aria-label={movingLabel(markup, editing.moving)}
        title={dimensionHasEnds(markup) ? 'Tab moves the other end' : 'The center stays'}
        style={{ display: 'inline-flex', transform: `rotate(${turn}rad)`, color: '#354b65' }}
      >
        <ArrowRight size={12} aria-hidden="true" />
      </span>
    </div>
  )
}
