/**
 * The edge badges of the one selected area: one scene, one placement pass over the varying and Side
 * slope badges, and both overlays drawing from its result. Holds what the two share: the field
 * asked for, what is open, and the previous result, which the next pass stays still by.
 *
 * Over the page view's canvas, beside the overlays' own roots, from the scene a `PdfFormSceneBridge` hands
 * it. Hover is not an input to the pass: moving the pointer can never reshuffle the sheet. It only
 * raises a peek over the result (`PdfEdgeBadgePeeks`).
 */
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Point2 } from '../../geometry/vec2'
import { formatDisplayLength } from '../../units/display'
import type { PdfFormScene, PdfFormSceneStore } from '../forms/form-layer'
import { fieldRowsLength } from '../inspector/field-rows'
import { PdfDrawnSlopeArrowContext } from '../inspector/field-rows-view'
import type { PdfRunCommand } from '../inspector/run-command'
import type { MeasurementDrawOptions } from '../markups/render/measurements'
import { resolveMeasurementSettings } from '../measure/chain'
import { measurementScale } from '../measure/scale'
import { sideSlopeEdges, sideSlopeOfMarkup } from '../measure/side-slope'
import { arrowEndValues } from '../measure/varying-arrow'
import { varyingFieldIdsOf } from '../measure/varying-read'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMeasurementMarkup } from '../model/markup'
import { pageToStack, stackToScreen } from '../view/page-layout'
import { useViewMoving } from '../view/use-view-moving'
import {
  type EdgeBadgePicks,
  lastPickedEdge,
  openVaryingTargets,
  paneDirection,
  prepareSideSlopeBadges,
  prepareVaryingBadges,
  projectEdgeBadges,
  selectedAreaBadgeLayout,
  varyingBadgeCenter,
  varyingBadgeHome,
  varyingFixedPlaces,
} from './edge-badge-inputs'
import type { ArrangedEdgeBadge } from './edge-badge-layout'
import { PdfEdgeBadgePeeks } from './edge-badge-peeks'
import type { PdfEdgeHover, PdfEdgeSelection } from './edge-picking'
import { holeBadgeInputs, holeBadgesOf, holeCornerBoxes } from './hole-badges'
import { PdfHoleBadgesOverlay } from './hole-badges-overlay'
import { labelKeepOut, labelKeepOutBoxes } from './label-button'
import { PdfSideSlopeOverlay } from './side-slope-overlay'
import {
  EDGE_BADGE_HEIGHT_PX,
  edgeBadgeWidthPx,
  varyingTargets,
  varyingTargetText,
} from './varying-badges'
import { PdfVaryingOverlay } from './varying-overlay'

const NO_EDGES: readonly PdfEdgeRef[] = []
const NO_TARGETS = { edges: [], points: [] }
const NO_HOLES: readonly number[] = []

export interface PdfSelectedAreaBadgesProps {
  markup: PdfMeasurementMarkup
  document: PdfDocument
  scene: PdfFormSceneStore
  run: PdfRunCommand
  /** A click opens a badge (the Select tool, not locked). */
  editable: boolean
  /** Whether this markup is, right now, the one selected; the canvas settles a click first. */
  isSelected(): boolean
  /** How the pane draws measurements: the label's box, which badges stay clear of. */
  drawOptions: MeasurementDrawOptions
  /** The picked edges: a picked edge's badges rank as selected. */
  picked: PdfEdgeSelection | null
  /** The edge under the pointer: a tick there peeks. Never an input to the pass. */
  hovered: PdfEdgeHover | null
  /** The picked holes (a click on a hole's corner): their badges rank as selected. */
  pickedHoles?: readonly number[] | null
  /** An editor opened or closed (the pane hides the T and Fields buttons meanwhile). */
  onEditing?(open: boolean): void
  onMessage(message: string | null): void
}

export function PdfSelectedAreaBadges(props: PdfSelectedAreaBadgesProps) {
  const { scene: store } = props
  const scene = useSyncExternalStore(store.subscribe, store.get, store.get)
  return scene ? <Arranged {...props} view={scene} /> : null
}

function Arranged(props: PdfSelectedAreaBadgesProps & { view: PdfFormScene }) {
  const { markup, document, view, editable, drawOptions } = props
  const slot = view.stack.byId.get(markup.pageId)
  const fields = document.records.fields
  const ids = useMemo(() => varyingFieldIdsOf(markup, fields), [markup, fields])
  const [asked, setAsked] = useState<string | null>(null)
  const fieldId = asked && ids.includes(asked) ? asked : (ids[0] ?? null)
  // What the open varying editor writes; it stands at the first.
  const [openKeys, setOpenKeys] = useState<readonly string[]>([])
  const [sideSlopeOpen, setSideSlopeOpen] = useState<string | null>(null)
  // The hole whose pick of choices is open (HF15).
  const [holeOpen, setHoleOpen] = useState<number | null>(null)
  // A session's Finish drew an arrow on this object: show that field, whichever showed before.
  const drawnArrow = useContext(PdfDrawnSlopeArrowContext)
  useEffect(() => {
    if (drawnArrow?.markupId !== markup.id) return
    setAsked(drawnArrow.fieldId)
    setOpenKeys([])
  }, [drawnArrow, markup.id])
  // A selection that moved takes what was open with it, so it does not reopen on another object.
  useEffect(() => {
    setOpenKeys([])
    setSideSlopeOpen(null)
    setHoleOpen(null)
  }, [markup.id])

  const geometry = markup.kind === 'measure-area' ? markup.geometry : null
  const targets = useMemo(
    () => (geometry && fieldId ? varyingTargets(geometry, fieldId) : NO_TARGETS),
    [geometry, fieldId],
  )
  const length = useMemo(
    () => fieldRowsLength(document, { target: { kind: 'markups', ids: [markup.id] } }),
    [document, markup.id],
  )
  const keepOut = useMemo(
    () => labelKeepOut(document, markup, drawOptions),
    [document, markup, drawOptions],
  )
  // On the document and markup, not the camera: the surface is the soffit engine.
  const sideSlope = useMemo(() => {
    const settings = resolveMeasurementSettings(document, markup)
    return {
      edges: sideSlopeEdges(document, markup, settings.type),
      surface: sideSlopeOfMarkup(
        document,
        markup,
        settings.type,
        settings.quantities.depthMm,
        measurementScale(document, markup)?.ratio,
      ),
    }
  }, [document, markup])

  // On the document and markup, not the camera: each hole's value may run a formula (HF9).
  const holes = useMemo(() => holeBadgesOf(document, markup), [document, markup])
  const pickedHoles = props.pickedHoles ?? NO_HOLES

  // The picks are kept sorted, so which came last shows only in what changed.
  const picked = props.picked?.markupId === markup.id ? props.picked.edges : NO_EDGES
  const pickMemory = useRef<EdgeBadgePicks>({ picked: NO_EDGES, last: null })
  const picks = useMemo(
    (): EdgeBadgePicks => ({ picked, last: lastPickedEdge(pickMemory.current, picked) }),
    [picked],
  )
  useEffect(() => {
    pickMemory.current = picks
  }, [picks])

  // A view coming to rest changes `moving`, and that pass is the only one where a held-back tick expands.
  const moving = useViewMoving(view.camera)
  const previous = useRef<{
    markupId: string
    fieldId: string | null
    arranged: ReadonlyMap<string, ArrangedEdgeBadge>
  } | null>(null)
  const openKey = editable ? sideSlopeOpen : null
  /*
   * Split in two so an eased zoom or a pan does not work the whole pass out each frame: `prepared` holds
   * what no camera changes (texts, widths, ranks, tones, field names, the arrow's text), on the document,
   * markup and selection; `layout` only projects it and runs the placement pass. The pass still runs on
   * every camera change: badges are screen px while edges scale, so a zoom out has to turn badges into
   * ticks as their edges grow too short, and moving a held arrangement along with the camera would let
   * badges overlap or run past their edges until the view rests. `previous` already keeps it still.
   */
  const prepared = useMemo(() => {
    if (!slot) return null
    const paneWay = paneDirection(slot)
    const write = (mm: number) => formatDisplayLength(mm, length)
    const textOf = (target: Parameters<typeof varyingTargetText>[0]) =>
      varyingTargetText(target, write, paneWay)
    const arrow = geometry && fieldId ? geometry.varyingArrows?.[fieldId] : undefined
    const arrowValues = arrow ? arrowEndValues(arrow) : null
    return {
      arrow,
      arrowText: arrowValues
        ? varyingTargetText({ shown: [arrowValues.tail, arrowValues.head] }, write)
        : '',
      varying: prepareVaryingBadges({
        targets,
        open: editable ? openVaryingTargets(targets, openKeys) : [],
        picks,
        textOf,
      }),
      sideSlope: prepareSideSlopeBadges({
        markupId: markup.id,
        edges: sideSlope.edges,
        loops: geometry?.loops ?? [],
        openKey,
        picks,
      }),
      fieldNames: ids.map((id) => fields?.find((field) => field.id === id)?.name ?? id),
      // Each edge's badge as it stands closed, whatever is open (`varyingFixedPlaces`).
      closedWidths: targets.edges.map((edge) => edgeBadgeWidthPx(textOf(edge))),
    }
  }, [
    slot,
    length,
    targets,
    editable,
    openKeys,
    picks,
    geometry,
    fieldId,
    ids,
    fields,
    markup.id,
    sideSlope.edges,
    openKey,
  ])
  const layout = useMemo(() => {
    if (!slot || !prepared) return null
    const toPane = (point: Point2) =>
      stackToScreen(view.camera, view.size, pageToStack(slot, point))
    const { arrow, arrowText } = prepared
    const center = varyingBadgeCenter(targets.points, toPane)
    const labelBoxes = labelKeepOutBoxes(keepOut, toPane)
    const before = previous.current
    return {
      arrowText,
      ...selectedAreaBadgeLayout({
        varying: projectEdgeBadges(prepared.varying, { toPane, center }),
        sideSlope: projectEdgeBadges(prepared.sideSlope, { toPane, center }),
        holes: holes
          ? holeBadgeInputs({
              badges: holes.badges,
              open: editable ? holeOpen : null,
              picked: pickedHoles,
              toPane,
            })
          : [],
        fixed: holes ? holeCornerBoxes(holes.badges, toPane) : [],
        places: fieldId
          ? varyingFixedPlaces({
              center,
              corners: targets.points.map((target) => toPane(target.from)),
              arrow: arrow
                ? { tail: toPane(arrow.tail), head: toPane(arrow.head), text: arrowText }
                : null,
              fieldNames: prepared.fieldNames,
              edgeBadges: targets.edges.map((edge, at) => ({
                home: varyingBadgeHome(edge, center, toPane),
                width: prepared.closedWidths[at],
                height: EDGE_BADGE_HEIGHT_PX,
              })),
              labelBoxes,
              pane: view.size,
            })
          : null,
        labelBoxes,
        previous:
          before?.markupId === markup.id && before.fieldId === fieldId ? before.arranged : null,
        moving,
      }),
    }
  }, [
    slot,
    prepared,
    view,
    targets,
    editable,
    keepOut,
    fieldId,
    markup.id,
    holes,
    holeOpen,
    pickedHoles,
    moving,
  ])
  useEffect(() => {
    previous.current = layout && { markupId: markup.id, fieldId, arranged: layout.arranged }
  }, [layout, markup.id, fieldId])

  if (!slot || !layout) return null
  // One root's SVG draws the ticks, so an edge with both kinds of badge has one.
  return (
    <>
      {fieldId && geometry && (
        <PdfVaryingOverlay
          markup={markup}
          document={document}
          scene={view}
          run={props.run}
          editable={editable}
          isSelected={props.isSelected}
          fieldIds={ids}
          fieldId={fieldId}
          onAskField={setAsked}
          targets={targets}
          length={length}
          openKeys={openKeys}
          setOpenKeys={setOpenKeys}
          layout={layout}
          {...(props.onEditing ? { onEditing: props.onEditing } : {})}
          onMessage={props.onMessage}
        />
      )}
      {sideSlope.edges.length > 0 && (
        <PdfSideSlopeOverlay
          markup={markup}
          scene={view}
          run={props.run}
          editable={editable}
          edges={sideSlope.edges}
          surface={sideSlope.surface}
          openKey={openKey}
          setOpenKey={setSideSlopeOpen}
          arranged={layout.arranged}
          ticks={fieldId && geometry ? [] : layout.ticks}
          {...(props.onEditing ? { onEditing: props.onEditing } : {})}
        />
      )}
      {holes && (
        <PdfHoleBadgesOverlay
          markup={markup}
          document={document}
          scene={view}
          run={props.run}
          editable={editable}
          holes={holes}
          open={holeOpen}
          setOpen={setHoleOpen}
          arranged={layout.arranged}
          ticks={layout.holeTicks}
          hoveredLoop={props.hovered?.markupId === markup.id ? props.hovered.edge.loop : null}
          moving={moving}
          onMessage={props.onMessage}
        />
      )}
      <PdfEdgeBadgePeeks
        markup={markup}
        scene={view}
        editable={editable}
        hovered={props.hovered?.markupId === markup.id ? props.hovered.edge : null}
        moving={moving}
        arranged={layout.arranged}
        ticks={layout.ticks}
        varying={
          fieldId
            ? {
                fieldId,
                fieldName: fields?.find((field) => field.id === fieldId)?.name ?? fieldId,
                edges: targets.edges,
                length,
                onOpen: (key) => setOpenKeys([key]),
              }
            : null
        }
        sideSlopeEdges={sideSlope.edges}
        onOpenSideSlope={setSideSlopeOpen}
      />
    </>
  )
}
