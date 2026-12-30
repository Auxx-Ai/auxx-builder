/**
 * The stitched plan on a page, in the page view's tool overlay slot. The active sheet stays a real
 * page: its tools, snaps and markups work unchanged, and this layer only adds to it, above the page
 * and under the markups:
 *
 * - **The cover:** the page outside the active cell in the pasteboard colour, so its title block is
 *   gone without the page being clipped.
 * - **The neighbours:** each from its page's tiles (`useSourceTiles`, the tabs' own) through
 *   `overlayStackAffine`, in full colour on opaque paper. The mesh is the cell, triangulated, in the
 *   neighbour's stack mm: a rectangular clip cannot hold a cell that runs past the page or jogs. Each
 *   tile draws that one mesh, the fragments outside the tile thrown away.
 * - **The seams:** a faint line, as it marks where one sheet's accuracy ends.
 * - **Dim and Dark**: a neighbour follows the look as a page does: its paper in the paper's color,
 *   its tiles through `withPageTone`, its photos left out and held at the paper until known
 *   (`useSourcePageTone`). Uniforms on the same tiles: a change draws no region. The seams and the
 *   neighbours' markups take the display colors of their page, the cover stays the pasteboard.
 * - **The neighbours' markups** (`NeighbourMarkups`): each neighbour's in its group, by the page's
 *   own `MarkupLayer` (`buildPageBatches`, `PageBatchMesh`, the pictures), with the labels takeoff
 *   shows, read-only and not clipped to the cell. What is drawn is `stitchDrawnMarkups`. The
 *   document is the tab's own store's where it knows the page (a Sheets tab's sheet: unsaved edits
 *   too, which a sheet file read through `LiveOverlaySources` lacks), else the source's.
 *
 * **Pointer** (`useStitchPointerGate`, its rules in `stitch-pointer-gate.ts`): a press on a gap or
 * the hidden part goes nowhere, and a hover there is a pointer that left the page, so the hidden
 * title block can be neither picked nor snapped to; a pan (Space, the middle button, the Pan tool,
 * a wheel, a pinch) still works anywhere. A press on a neighbour (`stitchHitAt`) makes it active
 * and is then given again, so the plan acts as one surface: a click selects, a window opens, a
 * tool's first click places its first point and a right-click opens the menu on whichever sheet it
 * lands. The press waits for the running tool to read the new sheet (`toolReady`). Only the Pan
 * tool's left press waits for the release, as its drag is a pan. Mid-draw (`spanning`: every
 * drawing tool with input placed and every modify session, STS5) the gate passes presses and hovers
 * on any cell, and only a gap goes nowhere. Those points stay in the active page's frame, past its
 * edge, because the sheet is held; a takeoff's commit cuts them at the seams, any other markup is
 * saved whole on that page.
 *
 * **A marquee** across the seams (`setStitchMarquee`): each neighbour's drawn markups are tested in
 * its own page mm, so a window selects on every sheet it covers. A running Move's originals
 * (`StitchMarkupLook.noDraw`) are not drawn on the neighbours, as on the active page.
 *
 * **Following** (`useStitchFollow`): the neighbour under the pane's centre becomes active as the
 * camera comes to rest on it or passes over it, unless `hold`. A sheet clicked stands until the
 * view next moves over the plan, and so does the sheet a spanning run ends on: its finish hands
 * nothing over, so the next run's points are not taken in another frame by surprise.
 *
 * Never printed, not markups, not pickable (no raycast). The live overlay's swipe, flicker and tint
 * stay out of this: it shares that layer's helpers, not its component.
 */
import { ownerWindow } from '../../app-windows/owner'
import { listenElement } from '../../ui/lib/listen-element'
import { useThree } from '@react-three/fiber'
import { memo, useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, type Texture, Vector4 } from 'three'
import type { Point2 } from '../../geometry/vec2'
import { type PdfPageScene, usePdfPageScene } from '../interaction/page-scene-context'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import type { PagePhoto } from '../appearance/page-photos'
import { pagePaperColor, type PageToneMode, type Rgb, withPageTone } from '../appearance/tone'
import { displayBatchItems } from '../markups/render/display-items'
import { type BatchItem, buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { dimmedDrawer } from '../markups/render/dimmed-drawing'
import {
  MARKUP_LAYER_RENDER_ORDER,
  MARKUP_LAYER_Z,
  type MarkupHaloColors,
  MarkupLayer,
} from '../markups/render/markup-layer'
import { type MeasurementDrawOptions, measurementDrawer } from '../markups/render/measurements'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import { type RevealedLook, revealedOverlayDrawer } from '../markups/render/revealed-drawing'
import { footprintMinPaperMm, hasSizedCountTypes } from '../measure/count-outlines'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { StitchMember } from '../drawing-index/stitch-groups'
import { viewToGrid } from '../drawing-index/view-fits'
import type { HideIsolateView } from '../view/hide-isolate'
import type { PdfPickSkip } from '../interaction/pick-groups'
import { setStitchMarquee, stitchMarqueeIds } from '../interaction/stitch-marquee'
import {
  type PageSlot,
  type PageStack,
  pageToStack,
  stackToPageMm,
  visibleRect,
} from '../view/page-layout'
import type { TileJob } from '../view/tile-schedule'
import { LIVE_OVERLAY_UNDER } from './live-overlay-layer'
import {
  overlayClip,
  overlaySourcePart,
  overlayStackAffine,
  overlayTileLevel,
} from './live-overlay-draw'
import type { LiveOverlaySources } from './live-overlay-sources'
import {
  polygonTriangles,
  stitchCoverTriangles,
  stitchDrawnMarkups,
  stitchFollowAt,
  stitchHitAt,
  type StitchNeighbour,
  type StitchView,
} from './stitch-view'
import {
  STITCH_GIVE_WAIT_FRAMES,
  type StitchGateState,
  stitchGiveAgain,
  stitchHoverPasses,
  stitchPressAction,
} from './stitch-pointer-gate'
import { useSourcePageTone, useTileToneUniforms } from './use-source-tone'
import { useSourceTiles } from './use-source-tiles'

/** The look of the stitched plan. */
export const STITCH_LOOK = Object.freeze({
  seam: Object.freeze({ widthMm: 0.2, color: '#7a8591', opacity: 0.45, minPx: 1 }),
  /** The cover reaches this many CSS px past the page, over its edge line. */
  coverOverEdgePx: 2,
  /** The cursor over what takes no input: the gaps, and the hidden part of a sheet. */
  deadCursor: 'default',
  /** A press moved no further than this, CSS px, is a click. */
  clickSlopPx: 4,
})

/**
 * Draw orders: all in the live overlay's `under` place, above the page's tiles and under its
 * highlights and markups; the cover first, as a neighbour's cell can lie over the hidden part.
 */
const ORDER = {
  cover: LIVE_OVERLAY_UNDER.renderOrder - 0.05,
  paper: LIVE_OVERLAY_UNDER.renderOrder - 0.02,
  preview: LIVE_OVERLAY_UNDER.renderOrder,
  older: LIVE_OVERLAY_UNDER.renderOrder + 0.005,
  tile: LIVE_OVERLAY_UNDER.renderOrder + 0.01,
  seam: LIVE_OVERLAY_UNDER.renderOrder + 0.02,
} as const

/** The neighbours' markups: as a page's, a step under the active page's at the same rank. */
const MARKUPS = {
  shown: { z: MARKUP_LAYER_Z, renderOrder: MARKUP_LAYER_RENDER_ORDER - 0.1 },
  dimmed: { z: MARKUP_LAYER_Z - 0.05, renderOrder: MARKUP_LAYER_RENDER_ORDER - 0.3 },
  revealed: { z: MARKUP_LAYER_Z + 0.4, renderOrder: MARKUP_LAYER_RENDER_ORDER + 1_900 },
} as const

const VERTEX = /* glsl */ `
uniform vec4 rect;
varying vec2 vMapUv;
void main() {
  vMapUv = (position.xy - rect.xy) / (rect.zw - rect.xy);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/** With the page's tone (`withPageTone`), one program in every look. */
const FRAGMENT = withPageTone(/* glsl */ `
#include <common>
uniform sampler2D map;
varying vec2 vMapUv;
void main() {
  if (vMapUv.x < 0.0 || vMapUv.y < 0.0 || vMapUv.x > 1.0 || vMapUv.y > 1.0) discard;
  vec4 diffuseColor = vec4(1.0);
  #include <map_fragment>
  gl_FragColor = vec4(diffuseColor.rgb, 1.0);
  #include <colorspace_fragment>
}
`)

const SHADER_DEFINES = Object.freeze({ USE_MAP: '' })

/** Triangles as a geometry, each point through `at`. */
function trianglesGeometry(triangles: readonly (readonly Point2[])[], at: (p: Point2) => Point2) {
  const positions = new Float32Array(triangles.length * 9)
  triangles.forEach((triangle, t) =>
    triangle.forEach((point, i) => {
      const placed = at(point)
      positions[t * 9 + i * 3] = placed.x
      positions[t * 9 + i * 3 + 1] = placed.y
    }),
  )
  const built = new BufferGeometry()
  built.setAttribute('position', new BufferAttribute(positions, 3))
  return built
}

/** One tile on the cell's mesh. */
function CellTile(props: {
  geometry: BufferGeometry
  job: TileJob
  texture: Texture
  renderOrder: number
  tone: {
    mode: PageToneMode
    photos: readonly PagePhoto[]
    white: Rgb | undefined
    slot: PageSlot
  }
}) {
  const { rect } = props.job
  const toneUniforms = useTileToneUniforms({ ...props.tone, job: props.job })
  const uniforms = useMemo(
    () => ({ ...toneUniforms, map: { value: props.texture }, rect: { value: new Vector4() } }),
    [props.texture, toneUniforms],
  )
  uniforms.map.value = props.texture
  uniforms.rect.value.set(rect.minX, rect.minY, rect.maxX, rect.maxY)
  return (
    <mesh
      geometry={props.geometry}
      renderOrder={props.renderOrder}
      frustumCulled={false}
      raycast={() => {}}
    >
      <shaderMaterial
        args={[
          { uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: SHADER_DEFINES },
        ]}
        transparent
        side={DoubleSide}
        depthWrite={false}
        depthTest={false}
      />
    </mesh>
  )
}

/** Where the neighbours' markups come from: the tab's, as the app knows them. */
export interface StitchMarkupSource {
  /**
   * The neighbour's sheet as the tab's store holds it now, with what loads its records; null: not a
   * page of the tab's store (another PDF of a set), read from `LiveOverlaySources`.
   */
  documentOf(member: StitchMember): { document: PdfDocument; load(): Promise<void> } | null
  /** The tab's hidden set over `document`. */
  hideIsolateOf(document: PdfDocument): HideIsolateView
  /** How the markups the set reveals draw. */
  revealedOf(hidden: HideIsolateView): ReadonlyMap<string, RevealedLook> | null
}

/** What the pane adds: its drawing options, so a neighbour reads as its page would. */
export interface StitchMarkupLook extends StitchMarkupSource {
  colors: MarkupHaloColors
  options: Omit<MeasurementDrawOptions, 'minFootprintMm' | 'scope'>
  zoom: number
  showZones: boolean
  /** Not drawn: what a session draws itself and a running Move's originals (`paneNoDrawMarkupIds`). */
  noDraw?: ReadonlySet<string>
  /** What the Select tool's picks skip: left out of a marquee, as on the active page. */
  pickSkip?: PdfPickSkip | null
}

/** What a neighbour draws in full, for the marquee across the seams. */
interface NeighbourDrawn {
  markups: readonly PdfMarkup[]
  hiddenLayerIds: ReadonlySet<string>
}

const withoutIds = (markups: readonly PdfMarkup[], ids: ReadonlySet<string> | undefined) =>
  ids?.size ? markups.filter((markup) => !ids.has(markup.id)) : markups

/**
 * A neighbour's markups, in its group (see the file comment). Memoized, and off the scene's context:
 * a camera move draws them as they are.
 */
const NeighbourMarkups = memo(function NeighbourMarkups(props: {
  sourceSlot: PageSlot
  view: StitchView
  neighbour: StitchNeighbour
  /** The source's copy, for a page the tab's store does not have. */
  sourceDocument: PdfDocument | null
  look: StitchMarkupLook
  /** Told what the neighbour draws in full (null: nothing), for the marquee. */
  onDrawn(memberKey: string, drawn: NeighbourDrawn | null): void
}) {
  const { sourceSlot, view, neighbour, look, onDrawn } = props
  const { pageId } = neighbour.member
  const invalidate = useThree((state) => state.invalidate)
  const held = look.documentOf(neighbour.member)
  const document = held?.document ?? props.sourceDocument
  // A sheet not visited yet has no records: asked for once, and reading the view keeps it loaded.
  const load = held?.load
  const canLoad = !!load
  useEffect(() => {
    if (canLoad) void load?.().catch(() => {})
  }, [pageId, canLoad])
  const hidden = document ? look.hideIsolateOf(document) : null
  const { colorBy } = look.options
  const { showZones, noDraw } = look
  const drawn = useMemo(() => {
    if (!document) return null
    const all = stitchDrawnMarkups(view, neighbour, document, {
      hidden,
      showZones,
      ...(colorBy ? { colorBy } : {}),
    })
    // A running Move's originals go here as on the active page.
    return noDraw?.size
      ? { ...all, shown: withoutIds(all.shown, noDraw), dimmed: withoutIds(all.dimmed, noDraw) }
      : all
  }, [view, neighbour, document, hidden, showZones, colorBy, noDraw])
  const memberKey = neighbour.member.key
  useEffect(() => {
    onDrawn(
      memberKey,
      drawn ? { markups: drawn.shown, hiddenLayerIds: drawn.hiddenLayerIds } : null,
    )
    return () => onDrawn(memberKey, null)
  }, [memberKey, drawn, onDrawn])
  const minFootprintMm =
    document && hasSizedCountTypes(document) ? footprintMinPaperMm(look.zoom) : 0
  const draw = useMemo(
    () =>
      document
        ? measurementDrawer(document, {
            ...look.options,
            ...(minFootprintMm ? { minFootprintMm } : {}),
            scope: `stitch:${pageId}`,
          })
        : null,
    [document, look.options, minFootprintMm, pageId],
  )
  const revealed = useMemo(() => {
    const looks = hidden ? look.revealedOf(hidden) : null
    if (!looks || !drawn) return []
    const byLook = new Map<RevealedLook, PdfMarkup[]>()
    for (const markup of drawn.shown) {
      const each = looks.get(markup.id)
      if (each) byLook.set(each, [...(byLook.get(each) ?? []), markup])
    }
    return [...byLook]
  }, [hidden, drawn, look.revealedOf])
  // The canvas draws on demand.
  useEffect(() => invalidate(), [drawn, draw, invalidate])
  if (!drawn || !draw) return null
  return (
    <>
      {drawn.dimmed.length > 0 && (
        <MarkupLayer
          slot={sourceSlot}
          markups={drawn.dimmed}
          hiddenLayerIds={drawn.hiddenLayerIds}
          colors={look.colors}
          drawMarkup={dimmedDrawer(draw)}
          {...MARKUPS.dimmed}
        />
      )}
      {drawn.shown.length > 0 && (
        <MarkupLayer
          slot={sourceSlot}
          markups={drawn.shown}
          hiddenLayerIds={drawn.hiddenLayerIds}
          colors={look.colors}
          drawMarkup={draw}
          {...MARKUPS.shown}
        />
      )}
      {revealed.map(([each, markups]) => (
        <MarkupLayer
          key={each}
          slot={sourceSlot}
          markups={markups}
          hiddenLayerIds={drawn.hiddenLayerIds}
          colors={look.colors}
          drawMarkup={revealedOverlayDrawer(draw, each)}
          {...MARKUPS.revealed}
        />
      ))}
    </>
  )
})

/** One neighbour's cell drawn on the active page (see the file comment). */
function NeighbourCell(props: {
  slot: PageSlot
  view: StitchView
  neighbour: StitchNeighbour
  sources: LiveOverlaySources
  markups: StitchMarkupLook | null
  onDrawn(memberKey: string, drawn: NeighbourDrawn | null): void
}) {
  const { slot, view, neighbour, sources, markups } = props
  const { member, transform } = neighbour
  const scene = usePdfPageScene()
  const gl = useThree((state) => state.gl)
  const box = useMemo(() => {
    const xs = neighbour.polygon.map((p) => p.x)
    const ys = neighbour.polygon.map((p) => p.y)
    return {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    }
  }, [neighbour])
  const clip = overlayClip(slot, box, visibleRect(scene.camera, scene.size))
  const part = clip ? overlaySourcePart(slot, transform, clip) : null
  const level = overlayTileLevel(scene.camera.zoom, gl.getPixelRatio(), transform)
  const {
    sourceSlot,
    cache,
    jobs,
    document: sourceDocument,
  } = useSourceTiles(sources, member.documentId, member.pageId, part, level)
  const geometry = useMemo(() => {
    if (!sourceSlot) return null
    const triangles = polygonTriangles(neighbour.pageMm, neighbour.holesPageMm)
    return trianglesGeometry(triangles, (point) => pageToStack(sourceSlot, point))
  }, [sourceSlot, neighbour])
  useEffect(() => () => geometry?.dispose(), [geometry])
  const matrix = useMemo(
    () =>
      sourceSlot
        ? new Matrix4().fromArray(
            affineMatrixElements(overlayStackAffine(slot, transform, sourceSlot), 0),
          )
        : null,
    [slot, transform, sourceSlot],
  )
  const textureOf = (job: TileJob) => {
    const state = cache?.state(job.key)
    return state?.status === 'ready' ? state.texture : null
  }
  const mode = usePageAppearance(slot.pageId)
  const preview = jobs[0] ?? null
  const pageTone = useSourcePageTone(mode, preview, preview && textureOf(preview), scene.invalidate)
  // A new tile level shows over the last one, not over the blurred image, as the page's tiles do.
  const shownLevel = useRef({ level, jobs })
  const older = useRef<readonly TileJob[]>([])
  if (shownLevel.current.level !== level)
    older.current = shownLevel.current.jobs.filter((job) => job.kind !== 'preview')
  shownLevel.current = { level, jobs }
  if (jobs.every(textureOf)) older.current = []
  if (!geometry || !matrix || !sourceSlot) return null
  const tone = { mode, photos: pageTone.photos, white: pageTone.white, slot: sourceSlot }
  return (
    <group
      matrix={matrix}
      matrixAutoUpdate={false}
      name={`pdf-stitch-neighbour:${member.key}`}
      userData={{ pageId: member.pageId, sheetNumber: member.sheetNumber }}
    >
      <mesh geometry={geometry} renderOrder={ORDER.paper} frustumCulled={false} raycast={() => {}}>
        <meshBasicMaterial
          color={pagePaperColor(mode)}
          transparent
          side={DoubleSide}
          depthWrite={false}
          depthTest={false}
          toneMapped={false}
        />
      </mesh>
      {/* Paper is opaque, so a tile drawn over the low-resolution image hides it. */}
      {older.current.map((job) => {
        const texture = pageTone.held ? null : textureOf(job)
        return texture ? (
          <CellTile
            key={`older:${job.key}`}
            tone={tone}
            geometry={geometry}
            job={job}
            texture={texture}
            renderOrder={ORDER.older}
          />
        ) : null
      })}
      {jobs.map((job) => {
        const texture = pageTone.held ? null : textureOf(job)
        return texture ? (
          <CellTile
            key={job.key}
            tone={tone}
            geometry={geometry}
            job={job}
            texture={texture}
            renderOrder={job.kind === 'preview' ? ORDER.preview : ORDER.tile}
          />
        ) : null
      })}
      {markups && sourceSlot && (
        <NeighbourMarkups
          sourceSlot={sourceSlot}
          view={view}
          neighbour={neighbour}
          sourceDocument={sourceDocument}
          look={markups}
          onDrawn={props.onDrawn}
        />
      )}
    </group>
  )
}

/**
 * How far the cover reaches past the page: `coverOverEdgePx` at least, in steps of a power of two,
 * so a zoom does not cut the cover anew at every frame.
 */
export const coverGrowMm = (mmPerPixel: number) =>
  2 ** Math.ceil(Math.log2(STITCH_LOOK.coverOverEdgePx * mmPerPixel))

/** The active page outside its cell (see the file comment). */
function Cover(props: { slot: PageSlot; view: StitchView; color: string; growMm: number }) {
  const { slot, view, growMm } = props
  const geometry = useMemo(
    () =>
      trianglesGeometry(stitchCoverTriangles(slot.pageSize, view, growMm), (point) =>
        pageToStack(slot, point),
      ),
    [slot, view, growMm],
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh
      geometry={geometry}
      renderOrder={ORDER.cover}
      frustumCulled={false}
      raycast={() => {}}
      name="pdf-stitch-cover"
    >
      <meshBasicMaterial
        color={props.color}
        transparent
        side={DoubleSide}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}

/** The faint seams, page mm. */
export function stitchSeamItems(view: Pick<StitchView, 'seams'>): BatchItem[] {
  const { seam } = STITCH_LOOK
  return view.seams.map((line, index) =>
    collectBatchItem(`stitch-seam:${index}`, (out) => {
      out.line([...line], false, {
        widthMm: seam.widthMm,
        color: seam.color,
        opacity: seam.opacity,
        minPx: seam.minPx,
      })
    }),
  )
}

function Seams({ slot, view }: { slot: PageSlot; view: StitchView }) {
  const matrix = useMemo(
    () =>
      new Matrix4().fromArray(
        affineMatrixElements(pageToStackAffine(slot), LIVE_OVERLAY_UNDER.z + 0.02),
      ),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const seams = useMemo(
    () => buildPageBatches(displayBatchItems(stitchSeamItems(view), appearance)),
    [view, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name="pdf-stitch-seams">
      {seams.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={ORDER.seam + batch.order / 1000}
        />
      ))}
    </group>
  )
}

/**
 * Keeps input off what takes none (see the file comment). In the capture phase on the canvas's
 * parent, so before every listener on the canvas: the tools', the picks', the pan's.
 */
function useStitchPointerGate(
  view: StitchView,
  panMode: boolean,
  hold: boolean,
  spanning: boolean,
  toolReady: ((pageId: string) => boolean) | undefined,
  onClick: (memberKey: string, anchor: Point2) => void,
) {
  const scene = usePdfPageScene()
  const latest = useRef({ scene, view, panMode, hold, spanning, toolReady, onClick })
  latest.current = { scene, view, panMode, hold, spanning, toolReady, onClick }
  const { canvas } = scene
  /** Gives a press made on a neighbour again, once that sheet is the active one. */
  const giveAgain = useRef(() => {})
  useEffect(() => giveAgain.current(), [view])
  useEffect(() => {
    const host = canvas.parentElement
    if (!host) return
    /** The pressed pointers: taken here (outside the cell), or let through. */
    const blocked = new Set<number>()
    const passed = new Set<number>()
    let outside = false
    let lastInside: { clientX: number; clientY: number } | null = null
    let setCursor: string | null = null
    let shownCursor = ''
    /** The Pan tool's press on a neighbour, a click if it ends about where it began. */
    let pressed: {
      pointerId: number
      clientX: number
      clientY: number
      memberKey: string
      stack: Point2
    } | null = null
    /** The press was taken here: the mouse events it makes go nowhere, wherever they land now. */
    let swallow = false
    /** A press on a neighbour waiting for its sheet, with its menu and release if they came first. */
    let waiting: {
      press: PointerEventInit
      release: PointerEventInit | null
      menu: MouseEventInit | null
      /** Frames waited for the running tool to read the sheet. */
      frames: number
    } | null = null
    let frame = 0
    const pointerInit = (event: PointerEvent): PointerEventInit => ({
      bubbles: true,
      cancelable: true,
      composed: true,
      detail: event.detail,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      isPrimary: event.isPrimary,
      button: event.button,
      buttons: event.buttons,
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
    })
    const gateState = (): StitchGateState => ({
      panMode: latest.current.panMode,
      spacePan: canvas.dataset.spacePan === 'true',
      hold: latest.current.hold,
      spanning: latest.current.spanning,
    })
    const isFree = (event: MouseEvent) =>
      latest.current.panMode || canvas.dataset.spacePan === 'true' || event.button === 1
    const hitOf = (event: { clientX?: number; clientY?: number }) => {
      const { scene: s, view: v } = latest.current
      const point = s.toPageMm(
        v.member.pageId,
        s.toStack({ clientX: event.clientX ?? 0, clientY: event.clientY ?? 0 }),
      )
      return point ? stitchHitAt(v, point) : ({ kind: 'none' } as const)
    }
    const inCell = (event: { clientX: number; clientY: number }) =>
      stitchHoverPasses(hitOf(event).kind, gateState())
    const stop = (event: Event) => {
      event.stopPropagation()
      event.preventDefault()
    }
    const showDead = (dead: boolean) => {
      if (dead && setCursor === null) {
        shownCursor = canvas.style.cursor
        setCursor = STITCH_LOOK.deadCursor
        canvas.style.cursor = setCursor
      } else if (!dead && setCursor !== null) {
        // A tool that set its own cursor meanwhile keeps it.
        if (canvas.style.cursor === setCursor) canvas.style.cursor = shownCursor
        setCursor = null
      }
    }
    const down = (event: PointerEvent) => {
      swallow = false
      waiting = null
      ownerWindow(canvas).cancelAnimationFrame(frame)
      pressed = null
      if (event.target !== canvas) return
      const hit = hitOf(event)
      const action = stitchPressAction(hit.kind, event.button, gateState())
      if (hit.kind === 'neighbour' && action === 'hand-over') {
        waiting = { press: pointerInit(event), release: null, menu: null, frames: 0 }
        swallow = true
        stop(event)
        latest.current.onClick(hit.neighbour.member.key, latest.current.scene.toStack(event))
        return
      }
      if (hit.kind === 'neighbour' && action === 'pan-click') {
        const { pointerId, clientX, clientY } = event
        const stack = latest.current.scene.toStack(event)
        pressed = { pointerId, clientX, clientY, memberKey: hit.neighbour.member.key, stack }
      }
      if (action !== 'block') {
        passed.add(event.pointerId)
        return
      }
      blocked.add(event.pointerId)
      swallow = true
      stop(event)
    }
    giveAgain.current = () => {
      if (!waiting) return
      const hit = hitOf(waiting.press)
      const { toolReady: ready, view: v } = latest.current
      const next = stitchGiveAgain(
        hit.kind,
        waiting.frames >= STITCH_GIVE_WAIT_FRAMES || !ready || ready(v.member.pageId),
      )
      if (next === 'ask-again' && hit.kind === 'neighbour') {
        // Another sheet was on its way when this was pressed: ask again.
        const { scene: s } = latest.current
        const { clientX = 0, clientY = 0 } = waiting.press
        latest.current.onClick(hit.neighbour.member.key, s.toStack({ clientX, clientY }))
        return
      }
      if (next === 'wait') {
        // The sheet is active but the tool reads the one before: a first click would miss it.
        waiting.frames += 1
        ownerWindow(canvas).cancelAnimationFrame(frame)
        frame = ownerWindow(canvas).requestAnimationFrame(() => giveAgain.current())
        return
      }
      const { press, release, menu } = waiting
      waiting = null
      swallow = false
      outside = false
      showDead(false)
      if (next === 'drop') return
      canvas.focus({ preventScroll: true })
      // Let go already: the pointer can no longer be captured.
      if (release) canvas.setPointerCapture = () => {}
      canvas.dispatchEvent(new PointerEvent('pointerdown', press))
      if (menu) canvas.dispatchEvent(new MouseEvent('contextmenu', menu))
      if (release) {
        canvas.dispatchEvent(new PointerEvent('pointerup', release))
        Reflect.deleteProperty(canvas, 'setPointerCapture')
      }
    }
    const move = (event: PointerEvent) => {
      if (waiting?.press.pointerId === event.pointerId) {
        stop(event)
        return
      }
      if (event.target !== canvas) return
      if (blocked.has(event.pointerId)) {
        stop(event)
        return
      }
      if (passed.has(event.pointerId) || event.buttons !== 0 || isFree(event)) return
      if (inCell(event)) {
        lastInside = { clientX: event.clientX, clientY: event.clientY }
        outside = false
        showDead(false)
        return
      }
      event.stopPropagation()
      // A neighbour takes a press: only what takes nothing says so.
      showDead(hitOf(event).kind === 'none')
      if (outside) return
      outside = true
      // To everything on the canvas the pointer left the page: hovers end, previews stop.
      canvas.dispatchEvent(
        new PointerEvent('pointerleave', {
          ...(lastInside ?? { clientX: event.clientX, clientY: event.clientY }),
          pointerId: event.pointerId,
          pointerType: event.pointerType,
        }),
      )
    }
    const up = (event: PointerEvent) => {
      if (waiting?.press.pointerId === event.pointerId) {
        if (event.type === 'pointerup') waiting.release = pointerInit(event)
        else waiting = null
        stop(event)
        return
      }
      passed.delete(event.pointerId)
      if (blocked.delete(event.pointerId)) event.stopPropagation()
      const press = pressed
      pressed = null
      if (!press || press.pointerId !== event.pointerId || event.type !== 'pointerup') return
      const moved = Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY)
      if (moved <= STITCH_LOOK.clickSlopPx && !latest.current.hold)
        latest.current.onClick(press.memberKey, press.stack)
    }
    const click = (event: MouseEvent) => {
      if (event.target !== canvas) return
      if (waiting && event.type === 'contextmenu') {
        const { clientX, clientY } = event
        waiting.menu = { ...waiting.press, button: 2, clientX, clientY }
        stop(event)
        return
      }
      if (swallow) {
        stop(event)
        return
      }
      if (isFree(event) || inCell(event)) return
      stop(event)
    }
    const options = { capture: true }
    const stopHost = listenElement(
      host,
      {
        pointerdown: down,
        pointermove: move,
        pointerup: up,
        pointercancel: up,
        mousedown: click,
        mouseup: click,
        click,
        dblclick: click,
        contextmenu: click,
      },
      options,
    )
    return () => {
      stopHost()
      ownerWindow(canvas).cancelAnimationFrame(frame)
      giveAgain.current = () => {}
      showDead(false)
    }
  }, [canvas])
}

/**
 * Makes the neighbour under the pane's centre active (see the file comment), whatever moved the
 * camera, once for each neighbour reached: a neighbour the pane cannot show (its page is not in
 * this tab) stays a neighbour. A sheet chosen by a click stands though another lies under the
 * centre, until the view moves over the plan (`pinned`, what the centre showed then, grid mm; a
 * change of sheet keeps that where it is). Answers what a click calls to pin the sheet.
 */
function useStitchFollow(
  view: StitchView,
  hold: boolean,
  spanning: boolean,
  onActivate: StitchLayerProps['onActivate'],
) {
  const scene = usePdfPageScene()
  const { camera, stack, mmPerPixel } = scene
  const latest = useRef({ view, stack, camera, onActivate })
  latest.current = { view, stack, camera, onActivate }
  const asked = useRef<{ view: StitchView; memberKey: string } | null>(null)
  const pinned = useRef<Point2 | null>(null)
  const spanned = useRef(false)
  /** The sheet of the last run: a pin is read only once its sheet has come with the camera. */
  const seen = useRef<string | null>(null)
  const centreInGrid = (at: StitchView, onStack: PageStack, pan: Point2) => {
    const slot = onStack.byId.get(at.member.pageId)
    const toGrid = viewToGrid(at.member.fit)
    return slot && toGrid ? toGrid(stackToPageMm(slot, pan)) : null
  }
  useEffect(() => {
    if (hold) {
      spanned.current ||= spanning
      return
    }
    const slot = stack.byId.get(view.member.pageId)
    if (!slot) return
    // A spanning run's finish hands nothing over: the sheet stands until the view moves.
    if (spanned.current) {
      spanned.current = false
      pinned.current = centreInGrid(view, stack, camera.pan)
    }
    const arrived = seen.current !== view.member.key
    seen.current = view.member.key
    if (pinned.current) {
      // The clicked sheet can arrive a render before the camera handed over to it, its centre read
      // through the camera of the sheet before: the pin waits for the next run to compare.
      if (arrived) return
      const centre = centreInGrid(view, stack, camera.pan)
      const onePixel = mmPerPixel * (view.member.fit.scale ?? 1)
      const { x, y } = pinned.current
      if (centre && Math.hypot(centre.x - x, centre.y - y) <= onePixel) return
      pinned.current = null
    }
    const neighbour = stitchFollowAt(view, stackToPageMm(slot, camera.pan))
    if (!neighbour) {
      asked.current = null
      return
    }
    const memberKey = neighbour.member.key
    if (asked.current?.view === view && asked.current.memberKey === memberKey) return
    asked.current = { view, memberKey }
    latest.current.onActivate(memberKey)
  }, [camera, stack, view, hold, spanning, mmPerPixel])
  return (memberKey: string, anchor: Point2) => {
    const now = latest.current
    pinned.current = centreInGrid(now.view, now.stack, now.camera.pan)
    now.onActivate(memberKey, anchor)
  }
}

/**
 * A marquee across the seams (see the file comment): what each neighbour draws in full, told by its
 * `NeighbourMarkups`, set on the canvas as the stitched marquee while the neighbours' markups show.
 * Answers what a neighbour tells.
 */
function useStitchMarquee(view: StitchView, look: StitchMarkupLook | null) {
  const scene = usePdfPageScene()
  const drawn = useRef(new Map<string, NeighbourDrawn>())
  const latest = useRef({ scene, view, skip: look?.pickSkip ?? null })
  latest.current = { scene, view, skip: look?.pickSkip ?? null }
  const { canvas } = scene
  const shown = !!look
  useEffect(() => {
    if (!shown) return
    return setStitchMarquee(canvas, (box, mode) => {
      const { scene: s, view: v, skip } = latest.current
      const onPage = [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.maxY },
      ].flatMap((corner) => s.toPageMm(v.member.pageId, corner) ?? [])
      if (onPage.length < 2) return []
      const [a, b] = onPage as [Point2, Point2]
      const pageBox = {
        minX: Math.min(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x),
        maxY: Math.max(a.y, b.y),
      }
      const members = v.neighbours.flatMap((neighbour) => {
        const each = drawn.current.get(neighbour.member.key)
        return each
          ? [{ pageId: neighbour.member.pageId, transform: neighbour.transform, ...each }]
          : []
      })
      return stitchMarqueeIds(members, pageBox, mode, skip)
    })
  }, [canvas, shown])
  return useCallback((memberKey: string, each: NeighbourDrawn | null) => {
    if (each) drawn.current.set(memberKey, each)
    else drawn.current.delete(memberKey)
  }, [])
}

export interface StitchLayerProps {
  view: StitchView
  /** The neighbours' readers; null while they are made. */
  sources: LiveOverlaySources | null
  /** The neighbours' markups; null: none drawn. */
  markups: StitchMarkupLook | null
  /** The pane's colour around the pages. */
  pasteboard: string
  /** A primary drag pans (the Pan tool): it pans anywhere. */
  panMode: boolean
  /** A tool is mid-draw or a modify session runs: the active sheet stays, nothing hands over. */
  hold: boolean
  /**
   * Mid-draw (every drawing tool with input placed, every modify session): presses and hovers pass
   * on any sheet of the plan, in the active page's frame.
   */
  spanning: boolean
  /**
   * Whether the running tool reads page `pageId` now (its stack holds it); absent: no tool runs. A
   * press handed over to a neighbour waits for it, so a tool's first click lands on that sheet.
   */
  toolReady?(pageId: string): boolean
  /** Makes a member active: `anchor` (stack mm) was pressed and stays put; absent, it was followed. */
  onActivate(memberKey: string, anchor?: Point2): void
}

/**
 * What the app gives the pane (`pasteboard`, `panMode`, `hold`, `spanning`, `toolReady` and the look
 * are the pane's own).
 */
export type StitchPaneProps = Pick<StitchLayerProps, 'view' | 'sources' | 'onActivate'> & {
  markups: StitchMarkupSource
}

/** The neighbours in view, once their readers are made and as tiles arrive. */
function Neighbours({
  slot,
  view,
  sources,
  markups,
  onDrawn,
}: {
  slot: PageSlot
  view: StitchView
  sources: LiveOverlaySources
  markups: StitchMarkupLook | null
  onDrawn(memberKey: string, drawn: NeighbourDrawn | null): void
}) {
  const scene = usePdfPageScene()
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const { invalidate } = scene
  useEffect(
    () =>
      sources.subscribe(() => {
        bump()
        invalidate()
      }),
    [sources, invalidate],
  )
  return (
    <>
      {view.neighbours.map((neighbour) => (
        <NeighbourCell
          key={neighbour.member.key}
          slot={slot}
          view={view}
          neighbour={neighbour}
          sources={sources}
          markups={markups}
          onDrawn={onDrawn}
        />
      ))}
    </>
  )
}

/** The stitched plan, inside the page view's tool overlay slot. */
export function StitchLayer(props: StitchLayerProps) {
  const scene: PdfPageScene = usePdfPageScene()
  const { view, sources } = props
  const clicked = useStitchFollow(view, props.hold, props.spanning, props.onActivate)
  useStitchPointerGate(view, props.panMode, props.hold, props.spanning, props.toolReady, clicked)
  const drawn = useStitchMarquee(view, props.markups)
  const slot = scene.stack.byId.get(view.member.pageId)
  const { invalidate } = scene
  useEffect(() => {
    invalidate()
    return () => invalidate()
  }, [view, invalidate])
  if (!slot) return null
  return (
    <group name="pdf-stitch-layer">
      <Cover
        slot={slot}
        view={view}
        color={props.pasteboard}
        growMm={coverGrowMm(scene.mmPerPixel)}
      />
      {sources && (
        <Neighbours
          slot={slot}
          view={view}
          sources={sources}
          markups={props.markups}
          onDrawn={drawn}
        />
      )}
      <Seams slot={slot} view={view} />
    </group>
  )
}
