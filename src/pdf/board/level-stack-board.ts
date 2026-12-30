/**
 * Save as board of the level stack: a `level-stack` board of live clips (DB2), one per aligned cell
 * of the stack, each clip's region the area mapped onto its view and its source naming the area,
 * level and discipline (`BoardAreaRef`), so editing the area makes the regions again
 * (`withAreaRegions`). Revisions are offered as every clip's are (DB12: the clip names its page).
 *
 * Layout, board mm (Y up): rows by level, the highest at the top, columns by discipline, each cell
 * the area's bounds at one real scale (`zoom` per clip: the finest view at 1, the others by their
 * scales), every clip turned by its fit so the grid reads the same way in each, the area's centre at
 * the cell's centre. Pure.
 */
import type { Affine2 } from '../../geometry/affine2'
import { applyAffine } from '../../geometry/affine2'
import { boundsOf, type Point2 } from '../../geometry/vec2'
import { clampZoom, regionBounds } from '../../board/geometry'
import type { BoardDocument } from '../../board/document'
import type { BoardClip, BoardItem, BoardRegion } from '../../board/model'
import type { ProjectArea } from '../../persistence/project-levels'
import { SET_DISCIPLINE_LABELS } from '../../persistence/set-disciplines'
import type { HistoryMutation } from '../../shell/history/document-history'
import { type AreaClip, areaOnView, type LevelStack } from '../drawing-index/level-stack'
import type { ViewFitIndex } from '../drawing-index/view-fits'
import type { BoardRecipe } from './board-recipes'
import { BOARD_DROP_SPACING_MM, clipOf } from './edits'

const DEG = Math.PI / 180

/** The clip's turn on the board (degrees) and zoom that show `clip` in grid orientation at `k`. */
function placementOf(
  clip: Pick<AreaClip, 'transform'>,
  boardMmPerRealMm: number,
  pageRotationCw: number,
): { rotationDeg: number; zoom: number } | null {
  const t = clip.transform
  if (!t) return null
  const scale = Math.hypot(t[0], t[1])
  if (!(scale > 0)) return null
  return {
    rotationDeg: Math.atan2(t[1], t[0]) / DEG + pageRotationCw,
    zoom: clampZoom(boardMmPerRealMm * scale),
  }
}

/** Board point of the clip's placement that puts page point `pageAt` at board point `boardAt`. */
function centreFor(
  region: BoardRegion,
  pageAt: Point2,
  boardAt: Point2,
  rotationDeg: number,
  pageRotationCw: number,
  zoom: number,
): Point2 {
  const box = regionBounds(region)
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const angle = (rotationDeg - pageRotationCw) * DEG
  const cos = Math.cos(angle) * zoom
  const sin = Math.sin(angle) * zoom
  const dx = pageAt.x - c.x
  const dy = pageAt.y - c.y
  return { x: boardAt.x - (cos * dx - sin * dy), y: boardAt.y - (sin * dx + cos * dy) }
}

const polygonRegion = (points: readonly Point2[]): BoardRegion => ({
  kind: 'polygon',
  points: points.map((p) => ({ x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)) })),
})

const inverse = (t: Affine2): Affine2 | null => {
  const det = t[0] * t[3] - t[1] * t[2]
  if (!det) return null
  const a = t[3] / det
  const b = -t[1] / det
  const c = -t[2] / det
  const d = t[0] / det
  return [a, b, c, d, -(a * t[4] + c * t[5]), -(b * t[4] + d * t[5])]
}

/** The aligned clips of a stack with their row and column. */
const placed = (stack: LevelStack) =>
  stack.rows.flatMap((row, rowIndex) =>
    stack.disciplines.flatMap((discipline, column) => {
      const clip = row.cells[discipline]
      return clip?.status === 'aligned' && clip.regionMm && clip.view
        ? [{ clip, rowIndex, column }]
        : []
    }),
  )

/** What the recipe reads besides the stack: the project, a page's rotation. */
export interface LevelStackBoardInput {
  projectId: string
  /** A page's /Rotate, clockwise degrees (0 when not known). */
  rotationOf?(documentId: string, pageId: string): number
}

/** The level-stack board of `stack` (see the file comment), or why none can be made. */
export function levelStackRecipe(
  stack: LevelStack,
  input: LevelStackBoardInput,
): BoardRecipe | string {
  const cells = placed(stack)
  if (!cells.length) return 'No level shows the area on a fitted plan.'
  const scales = cells.map(({ clip }) => clip.view!.scale ?? 1)
  // One real scale: the finest view at its printed size.
  const k = 1 / Math.max(1e-6, Math.min(...scales))
  const width = stack.boundsMm.width * k
  const height = stack.boundsMm.height * k
  const centre = {
    x: stack.boundsMm.x + stack.boundsMm.width / 2,
    y: stack.boundsMm.y + stack.boundsMm.height / 2,
  }
  const items: BoardItem[] = []
  for (const { clip, rowIndex, column } of cells) {
    const view = clip.view!
    const rotation = input.rotationOf?.(view.documentId, view.pageId) ?? 0
    const shape = placementOf(clip, k, rotation)
    const back = clip.transform ? inverse(clip.transform) : null
    if (!shape || !back) continue
    const region = polygonRegion(clip.regionMm!)
    const boardAt = {
      x: column * (width + BOARD_DROP_SPACING_MM),
      y: -rowIndex * (height + BOARD_DROP_SPACING_MM),
    }
    const at = centreFor(
      region,
      applyAffine(back, centre),
      boardAt,
      shape.rotationDeg,
      rotation,
      shape.zoom,
    )
    items.push(
      clipOf({
        source: {
          documentId: view.documentId,
          pageId: view.pageId,
          region,
          area: { areaId: stack.area.id, levelId: clip.level.id, discipline: clip.discipline },
        },
        name: `${clip.level.name} · ${SET_DISCIPLINE_LABELS[clip.discipline]}${view.sheetNumber ? ` · ${view.sheetNumber}` : ''}`,
        at,
        zoom: shape.zoom,
        rotationDeg: shape.rotationDeg,
      }),
    )
  }
  if (!items.length) return 'No level shows the area on a fitted plan.'
  return {
    name: `${stack.area.name} level stack`,
    type: 'level-stack',
    subject: {
      kind: 'area',
      projectId: input.projectId,
      areaId: stack.area.id,
      name: stack.area.name,
    },
    items,
  }
}

/**
 * The clip's region after its area changed: the area mapped onto the view whose page the clip
 * shows, through that view's fit (the fitted view of the page whose box holds most of the clip's
 * old region); null when the page has no fitted view.
 */
export function areaRegionOf(
  clip: Pick<BoardClip, 'source'>,
  area: Pick<ProjectArea, 'polygon'>,
  fits: ViewFitIndex,
): BoardRegion | null {
  const old = regionBounds(clip.source.region)
  const centre = { x: old.x + old.width / 2, y: old.y + old.height / 2 }
  const onPage = fits.fits.filter(
    (fit) =>
      fit.documentId === clip.source.documentId &&
      fit.pageId === clip.source.pageId &&
      !!fit.transform,
  )
  const holding =
    onPage.find(
      (fit) =>
        centre.x >= fit.boxMm.minX &&
        centre.x <= fit.boxMm.maxX &&
        centre.y >= fit.boxMm.minY &&
        centre.y <= fit.boxMm.maxY,
    ) ?? (onPage.length === 1 ? onPage[0] : null)
  const region = holding ? areaOnView(area, holding) : null
  return region ? polygonRegion(region) : null
}

/**
 * The edit of `board` after area `area` changed (LG14): every clip naming it gets the area's new
 * region on its view, its placement moved so its page stays where it was on the board (the clip's
 * turn and zoom kept, so the clips stay aligned on the grid); null when no clip names it or nothing
 * changed.
 */
export function withAreaRegions(
  board: BoardDocument,
  area: ProjectArea,
  fits: ViewFitIndex,
  rotationOf?: (documentId: string, pageId: string) => number,
): HistoryMutation<BoardDocument> | null {
  const changes = new Map<string, BoardClip>()
  for (const item of board.items) {
    if (item.kind !== 'clip' || item.source.area?.areaId !== area.id) continue
    const region = areaRegionOf(item, area, fits)
    if (!region || JSON.stringify(region) === JSON.stringify(item.source.region)) continue
    // Each page point stays on its board point: the placement moves by the regions' centres' shift.
    const oldBox = regionBounds(item.source.region)
    const newBox = regionBounds(region)
    const turned = rotationOf?.(item.source.documentId, item.source.pageId) ?? 0
    const angle = (item.placement.rotationDeg - turned) * DEG
    const z = item.placement.zoom
    const dx = newBox.x + newBox.width / 2 - (oldBox.x + oldBox.width / 2)
    const dy = newBox.y + newBox.height / 2 - (oldBox.y + oldBox.height / 2)
    changes.set(item.id, {
      ...item,
      source: { ...item.source, region },
      placement: {
        ...item.placement,
        x: item.placement.x + z * (Math.cos(angle) * dx - Math.sin(angle) * dy),
        y: item.placement.y + z * (Math.sin(angle) * dx + Math.cos(angle) * dy),
      },
    })
  }
  if (!changes.size) return null
  return (draft) => {
    draft.items = draft.items.map((item) => changes.get(item.id) ?? item)
    if (draft.subject?.kind === 'area' && draft.subject.areaId === area.id)
      draft.subject = { ...draft.subject, name: area.name }
  }
}

/** Whether a board shows area `areaId` (a clip naming it, or its subject). */
export const boardShowsArea = (board: BoardDocument, areaId: string): boolean =>
  (board.subject?.kind === 'area' && board.subject.areaId === areaId) ||
  board.items.some((item) => item.kind === 'clip' && item.source.area?.areaId === areaId)

/** The bounds of a recipe's clips on the board (for tests and a first fit), board mm. */
export const recipeBounds = (items: readonly BoardItem[]) =>
  boundsOf(
    items.flatMap((item) =>
      item.kind === 'clip' ? [{ x: item.placement.x, y: item.placement.y }] : [],
    ),
  )
