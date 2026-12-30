/**
 * The board as the canvas shows it now: the saved board with the running tool's preview applied (a
 * move's delta, a clip turned or zoomed, a bend dragged, an markup edited by a grip or being
 * drawn), and the hits on it. Built for each frame and each pointer event (`BoardScene`); pure
 * apart from the page rotation it is given.
 *
 * Hits read the saved items (a clip where it is saved, not where a gesture shows it), as the
 * canvas always did: a hit is only asked for while no gesture moves anything.
 */
import {
  type BoardCalloutSpot,
  boardItemFrame,
  clipItemFrame,
  type ItemFrame,
  type ResolvedConnector,
  resolveConnector,
} from '../../../board/connectors'
import type { BoardDocument } from '../../../board/document'
import { clipContains } from '../../../board/geometry'
import { pointInPolygon, pointPolylineDistance } from '../../../geometry/vec2'
import type {
  BoardClip,
  BoardConnector,
  BoardMarkupItem,
  BoardPlacement,
  BoardPoint,
  BoardStrip,
} from '../../../board/model'
import { markupItemAt, markupItemMoved, markupItemsOf } from '../markups'
import { CONNECTOR_LOOK } from '../connector-drawing'

/** What a running tool shows differently from the saved board. */
export interface BoardPreview {
  /** Items dragged by `delta` (clips, strips, unlocked markups; connectors' bends along). */
  move?: { ids: readonly string[]; delta: BoardPoint }
  /** A clip's placement while it is turned or zoomed by a grip. */
  placement?: { id: string; placement: BoardPlacement }
  /** A connector's bends while one is dragged, added or removed. */
  bends?: { id: string; bends: BoardPoint[] }
  /** A markup as a grip edits it. */
  annotation?: BoardMarkupItem
  /** A markup being drawn (not on the board yet). */
  draft?: BoardMarkupItem
}

export const clipsOf = (board: BoardDocument) =>
  board.items.filter((item): item is BoardClip => item.kind === 'clip')
export const connectorsOf = (board: BoardDocument) =>
  board.items.filter((item): item is BoardConnector => item.kind === 'connector')
/** The board's markup items (BA1), in drawing order. */
export const annotationsOf = (board: BoardDocument) => markupItemsOf(board.items)
export const stripsOf = (board: BoardDocument) =>
  board.items.filter((item): item is BoardStrip => item.kind === 'strip')

/** The board now: saved items, a tool's preview and the hits. */
export class BoardScene {
  readonly clips: BoardClip[]
  readonly connectors: BoardConnector[]
  readonly annotations: BoardMarkupItem[]
  readonly strips: BoardStrip[]
  private frames = new Map<string, ItemFrame | null>()
  private byId: Map<string, BoardDocument['items'][number]> | null = null
  private routes: ResolvedConnector[] | null = null
  private annotationsShown: BoardMarkupItem[] | null = null

  constructor(
    readonly board: BoardDocument,
    readonly preview: BoardPreview | null,
    /** A clip's page rotation (its /Rotate, clockwise degrees) as read now. */
    readonly pageRotation: (clip: BoardClip) => number,
  ) {
    this.clips = clipsOf(board)
    this.connectors = connectorsOf(board)
    this.annotations = annotationsOf(board)
    this.strips = stripsOf(board)
  }

  private moved(id: string): BoardPoint | null {
    const move = this.preview?.move
    return move?.ids.includes(id) ? move.delta : null
  }

  /** The placement a clip is drawn at now: the preview's, else its own. */
  placementOf(clip: BoardClip): BoardPlacement {
    const delta = this.moved(clip.id)
    if (delta)
      return { ...clip.placement, x: clip.placement.x + delta.x, y: clip.placement.y + delta.y }
    const turned = this.preview?.placement
    return turned?.id === clip.id ? turned.placement : clip.placement
  }

  /** A strip as drawn now: moved with a move's preview. */
  stripNow(strip: BoardStrip): BoardStrip {
    const delta = this.moved(strip.id)
    return delta
      ? {
          ...strip,
          placement: {
            ...strip.placement,
            x: strip.placement.x + delta.x,
            y: strip.placement.y + delta.y,
          },
        }
      : strip
  }

  /** An item's frame as drawn now (clips at their preview's placement). */
  frameOf = (id: string): ItemFrame | null => {
    if (this.frames.has(id)) return this.frames.get(id)!
    this.byId ??= new Map(this.board.items.map((item) => [item.id, item]))
    const item = this.byId.get(id)
    const frame = !item
      ? null
      : item.kind === 'clip'
        ? clipItemFrame(item, this.placementOf(item), this.pageRotation(item))
        : item.kind === 'strip'
          ? boardItemFrame(this.stripNow(item))
          : boardItemFrame(item)
    this.frames.set(id, frame)
    return frame
  }

  /** A connector's bends now (a bend being dragged). */
  bendsOf(connector: BoardConnector): BoardPoint[] {
    const bends = this.preview?.bends
    return bends?.id === connector.id ? bends.bends : connector.bends
  }

  /** The connectors as drawn now; moved bends with a move that takes the connector along. */
  resolvedConnectors(): ResolvedConnector[] {
    if (this.routes) return this.routes
    const move = this.preview?.move
    this.routes = this.connectors.flatMap((connector) => {
      let bends = this.bendsOf(connector)
      if (
        move &&
        (move.ids.includes(connector.id) ||
          (move.ids.includes(connector.from.itemId) && move.ids.includes(connector.to.itemId)))
      )
        bends = bends.map((p) => ({ x: p.x + move.delta.x, y: p.y + move.delta.y }))
      return resolveConnector(connector, this.frameOf, bends) ?? []
    })
    return this.routes
  }

  /** The markups as drawn now: a move's, a grip's and a drawing tool's previews. */
  annotationsNow(): BoardMarkupItem[] {
    if (this.annotationsShown) return this.annotationsShown
    const edited = this.preview?.annotation
    const list = this.annotations.map((annotation) => {
      const delta = annotation.markup.locked ? null : this.moved(annotation.id)
      if (delta) return markupItemMoved(annotation, delta)
      return edited?.id === annotation.id ? edited : annotation
    })
    if (this.preview?.draft) list.push(this.preview.draft)
    this.annotationsShown = list
    return list
  }

  // Selection ------------------------------------------------------------------------------------

  /** The single selected clip, unlocked, or null. */
  selectedClip(selection: readonly string[]): BoardClip | null {
    if (selection.length !== 1) return null
    return this.clips.find((clip) => clip.id === selection[0] && !clip.locked) ?? null
  }

  /** The single selected markup, unlocked, as a grip edits it; or null. */
  selectedAnnotation(selection: readonly string[]): BoardMarkupItem | null {
    if (selection.length !== 1) return null
    const edited = this.preview?.annotation
    if (edited?.id === selection[0]) return edited
    return this.annotations.find((item) => item.id === selection[0] && !item.markup.locked) ?? null
  }

  /** The single selected connector and its route, or null. */
  selectedConnectorRoute(
    selection: readonly string[],
  ): { connector: BoardConnector; route: ResolvedConnector } | null {
    if (selection.length !== 1) return null
    const connector = this.connectors.find((item) => item.id === selection[0])
    const route = connector && this.resolvedConnectors().find((item) => item.id === connector.id)
    return connector && route ? { connector, route } : null
  }

  // Hits -------------------------------------------------------------------------------------------

  /**
   * The clip on top under board point `p` (where it is saved), or null. Inside its region's loops
   * even-odd (DB22): a point in a hole falls through to what is behind.
   */
  clipAt(p: BoardPoint): BoardClip | null {
    for (let i = this.clips.length - 1; i >= 0; i--) {
      const clip = this.clips[i]
      if (clipContains(clip.source.region, clip.placement, p, this.pageRotation(clip))) return clip
    }
    return null
  }

  /** The strip on top under `p`, or null. */
  stripAt(p: BoardPoint): BoardStrip | null {
    for (let i = this.strips.length - 1; i >= 0; i--) {
      const outline = boardItemFrame(this.strips[i])?.outline
      if (outline && pointInPolygon(p, outline)) return this.strips[i]
    }
    return null
  }

  /** The connector on top within `toleranceMm` (plus half its width) of `p`, or null. */
  connectorAt(p: BoardPoint, toleranceMm: number): ResolvedConnector | null {
    const resolved = this.resolvedConnectors()
    for (let i = resolved.length - 1; i >= 0; i--) {
      const connector = this.connectors.find((item) => item.id === resolved[i].id)
      const width = (connector?.style ?? this.board.settings.connectorStyle).widthMm
      if (pointPolylineDistance(p, resolved[i].points) <= toleranceMm + width / 2)
        return resolved[i]
    }
    return null
  }

  /** The markup on top under `p`, or null. */
  annotationAt(p: BoardPoint, mmPerPixel: number): BoardMarkupItem | null {
    return markupItemAt(this.annotations, p, mmPerPixel)
  }

  /** The id of the item on top under `p`: a markup, a connector, a clip, then a strip. */
  hitIdAt(p: BoardPoint, mmPerPixel: number): string | null {
    return (
      this.annotationAt(p, mmPerPixel)?.id ??
      this.connectorAt(p, CONNECTOR_LOOK.hitPx * mmPerPixel)?.id ??
      this.clipAt(p)?.id ??
      this.stripAt(p)?.id ??
      null
    )
  }
}

/** The callouts of a clip's page inside its region (the Connector tool's spots). */
export type CalloutSpotsOf = (clip: BoardClip) => readonly BoardCalloutSpot[]
