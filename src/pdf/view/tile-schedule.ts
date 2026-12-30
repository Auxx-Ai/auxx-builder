/**
 * Which page images a page view asks for (PDF-1 brief, P1-i; plan): a low-resolution image of every
 * page near the visible area first, then square tiles of the visible pages at the current zoom,
 * nearest the pane's centre first. Pure: the keys and requests are handed to the tile cache
 * (`page-tile-cache.ts`), which renders, cancels and evicts.
 *
 * Tiles are drawn at a resolution level, a power of two of device pixels per mm at or above what
 * the zoom needs, so zooming between two levels reuses the tiles; at a zoom the low-resolution
 * image already covers, no tiles are drawn.
 *
 * While the tiles of a new level are drawn, those of the level shown before stay over the visible
 * pages (`fallbackLevel`, `fallback`), so a change of level never falls back to the low-resolution
 * image.
 *
 * While the view moves, new tiles are asked at device pixel ratio 1 (`nextTileLevel`); the tiles
 * drawn at the screen's ratio before the move are kept and shown over them (`keptTileLevel`,
 * `kept`), and no coarser tile is asked where they cover the page. The wanted tiles of one page and
 * level are drawn as few regions as possible and cut (`tileRegions`).
 *
 * Each page's images are drawn from its content (`PageContent`, project-sheets.md Seam 2): the reader
 * of the file the page is in and the page there. Keys carry the file (`fileKey`) and the page in it
 * (`sourceIndex`), never the page's place in the view, so one cache serves every view of every file
 * (`page-textures.ts`), and a page without content (no reader yet) asks for nothing.
 *
 * A page's form revision (`formRevision`, `src/pdf/forms/form-drawing.ts`) is part of its keys:
 * a changed form value makes only the images of the pages with that field's widgets stale. With an
 * owned form (form authoring, FA18) the part names the document page, whose fields are painted
 * into its images.
 *
 * A page's hidden drawing items (`hiddenOf`) are part of its keys the same way: a changed mask
 * makes only that page's images stale, and a page without one keeps the keys it always had.
 */
import {
  type PdfBox,
  type PdfHiddenMask,
  type PdfReader,
  type PdfRotation,
  pagePixelSize,
} from '../../integrations/pdf'
import { layerVisibilityKey } from '../../integrations/pdf/layers'
import { PDF_PAGE_VIEW, PDF_VIEW } from '../../config/pdf-policy'
import { MM_PER_POINT } from '../../units/paper'
import type { PageContent } from '../store/types'
import type { PdfCamera } from '../workspace/contracts'
import {
  cssPxPerMm,
  type PageSlot,
  type PageStack,
  pagesInRect,
  type ViewportSize,
  visibleRect,
} from './page-layout'

/** One page image to draw. */
export interface TileJob {
  /**
   * Unique for what is drawn: file, page in it, rotation, resolution, region, layer visibility,
   * the page's form revision and its hidden mask.
   */
  key: string
  kind: 'preview' | 'tile'
  pageId: string
  /** The file the page is in (`PageContent.fileKey`). */
  fileKey: string
  /** The page in that file, from 0 (`PageContent.sourceIndex`). */
  sourceIndex: number
  /** What draws the image: the reader of that file (not part of the key). */
  reader: PdfReader
  /** The rotation the page is drawn with (its own plus the view's). */
  rotation: PdfRotation
  /** Device pixels per mm of paper. */
  pxPerMm: number
  /** The tile's region of the whole page drawn at `pxPerMm`; absent for the whole page. */
  regionPx?: { x: number; y: number; width: number; height: number }
  /** Where the image lies, stack mm. */
  rect: PdfBox
  layerVisibility: Readonly<Record<string, boolean>>
  /** The page's form revision drawn (absent: the file's own values). */
  formRevision?: string
  /** The page's drawing items left out (absent: the whole page). */
  hidden?: PdfHiddenMask
}

/** Device pixels per mm of the low-resolution page image. */
export const PREVIEW_PX_PER_MM = PDF_VIEW.lowResolutionScale / MM_PER_POINT

/**
 * Device pixels per mm of a project sheet's low-resolution image, its stored picture of
 * `storedEdgePx` on its longer side (0 or null: none stored, the usual image): at the power of two
 * at or below `shownPxPerMm` (what the screen shows of the page), so it is never drawn smaller than
 * it is (shrunk without mipmaps, its lines would wash out), between the usual resolution and the
 * picture's. The page view and the board's clips ask the same, so they share one image.
 */
export function sheetPreviewPxPerMm(
  pageSize: { widthMm: number; heightMm: number },
  storedEdgePx: number | null,
  shownPxPerMm: number,
): number {
  const longest = Math.max(pageSize.widthMm, pageSize.heightMm)
  if (!storedEdgePx || !(longest > 0)) return PREVIEW_PX_PER_MM
  const level = 2 ** Math.floor(Math.log2(Math.max(shownPxPerMm, 1e-6)))
  return Math.max(PREVIEW_PX_PER_MM, Math.min(storedEdgePx / longest, level))
}

/**
 * The tile resolution for `zoom` on a screen of pixel ratio `pixelRatio`: the smallest power of two of
 * device pixels per mm at or above the need, or null when the low-resolution image suffices.
 */
export function tileLevel(zoom: number, pixelRatio: number): number | null {
  const need = cssPxPerMm(zoom) * Math.max(1, pixelRatio)
  if (!(need > PREVIEW_PX_PER_MM)) return null
  return 2 ** Math.ceil(Math.log2(need) - 1e-9)
}

/**
 * The tile level after this render: at rest the level of the screen's pixel ratio, at once (the
 * view rests `PDF_PAGE_VIEW.tileLevelSettleMs` after its last camera change, so a zoom in does not
 * draw tiles for the zooms it passes). While the view moves, the level of pixel ratio 1 when it is
 * coarser than `current` (a zoom out, or the start of a pan on a high-density screen), else
 * `current`: a finer level waits for the rest.
 */
export function nextTileLevel(
  current: number | null,
  zoom: number,
  pixelRatio: number,
  moving: boolean,
): number | null {
  if (!moving) return tileLevel(zoom, pixelRatio)
  const wanted = tileLevel(zoom, 1)
  return (wanted ?? 0) < (current ?? 0) ? wanted : current
}

/**
 * The level whose drawn tiles are kept and shown over the tiles asked while the view moves: the
 * level of the last rest (`rested`), while it is finer than `level` and not finer than the zoom
 * needs at rest (`restLevel`, `tileLevel` at the screen's ratio; a zoom out lets them go, as their
 * tiles would only grow in number). Null at rest.
 */
export function keptTileLevel(
  rested: number | null,
  level: number | null,
  restLevel: number | null,
  moving: boolean,
): number | null {
  if (!moving || rested === null) return null
  return rested > (level ?? 0) && rested <= (restLevel ?? 0) ? rested : null
}

/** A page's form revision by its content and page id ('': the file's own values). */
export type FormRevisionOf = (content: PageContent, pageId: string) => string

const NO_FORM_REVISION: FormRevisionOf = () => ''

/** The key's form part: none without a revision, so pages without changed values keep their keys. */
const formPart = (revision: string) => (revision ? `:${revision}` : '')

/** A page's hidden drawing items by its content and page id (null: none). */
export type HiddenOf = (content: PageContent, pageId: string) => PdfHiddenMask | null

const NO_HIDDEN: HiddenOf = () => null

/** The key's hidden part: none without a mask, so pages with nothing hidden keep their keys. */
const hiddenPart = (mask: PdfHiddenMask | null) => (mask ? `:h${mask.key}` : '')

const hiddenKeyOf = (job: TileJob) => job.hidden?.key ?? ''

/**
 * A page's part of its keys: the file, the page in it and the page size its tiles are cut for. A
 * view that lays a page out at a size other than the file's (a project sheet's stand-in size before
 * its file is read) asks other images, so the regions it gets never stand in for the page's own.
 */
const pagePart = (slot: PageSlot, content: PageContent) =>
  `${content.fileKey}:${content.sourceIndex}:${slot.pageSize.widthMm.toFixed(2)}x${slot.pageSize.heightMm.toFixed(2)}`

const previewKey = (
  slot: PageSlot,
  content: PageContent,
  layers: string,
  form: string,
  pxPerMm: number,
) =>
  `p:${pagePart(slot, content)}:${slot.rotation}:${layers}${form}${pxPerMm === PREVIEW_PX_PER_MM ? '' : `:${pxPerMm.toFixed(4)}`}`

const tileKey = (
  slot: PageSlot,
  content: PageContent,
  level: number,
  tx: number,
  ty: number,
  layers: string,
  form: string,
) => `t:${pagePart(slot, content)}:${slot.rotation}:${level}:${tx}:${ty}:${layers}${form}`

/** Whether `content` is a project's sheet file (keyed by its SHA-256), which has a stored picture. */
export const isSheetFile = (content: Pick<PageContent, 'fileKey'>) =>
  /^[0-9a-f]{64}$/.test(content.fileKey)

/** The low-resolution image of a page, drawn from its `content`. */
export function previewJob(
  slot: PageSlot,
  content: PageContent,
  layerVisibility: Readonly<Record<string, boolean>>,
  formRevision: FormRevisionOf = NO_FORM_REVISION,
  pxPerMm: number = PREVIEW_PX_PER_MM,
  hiddenOf: HiddenOf = NO_HIDDEN,
): TileJob {
  const revision = formRevision(content, slot.pageId)
  const hidden = hiddenOf(content, slot.pageId)
  return {
    key: previewKey(
      slot,
      content,
      layerVisibilityKey(layerVisibility),
      `${formPart(revision)}${hiddenPart(hidden)}`,
      pxPerMm,
    ),
    kind: 'preview',
    pageId: slot.pageId,
    fileKey: content.fileKey,
    sourceIndex: content.sourceIndex,
    reader: content.reader,
    rotation: slot.rotation,
    pxPerMm,
    rect: { minX: slot.left, maxX: slot.right, minY: slot.bottom, maxY: slot.top },
    layerVisibility,
    ...(revision ? { formRevision: revision } : {}),
    ...(hidden ? { hidden } : {}),
  }
}

/** The tiles of `slot` (drawn from `content`) at `level` that overlap `rect` (stack mm), row by row. */
export function pageTiles(
  slot: PageSlot,
  content: PageContent,
  rect: PdfBox,
  level: number,
  layerVisibility: Readonly<Record<string, boolean>>,
  tileSizePx: number = PDF_VIEW.tileSizePx,
  formRevision: FormRevisionOf = NO_FORM_REVISION,
  hiddenOf: HiddenOf = NO_HIDDEN,
): TileJob[] {
  const size = pagePixelSize(slot.pageSize, slot.rotation, level)
  const columns = Math.ceil(size.width / tileSizePx)
  const rows = Math.ceil(size.height / tileSizePx)
  const toTile = (mm: number) => Math.floor((mm * level) / tileSizePx)
  const x0 = Math.max(0, toTile(rect.minX - slot.left))
  const x1 = Math.min(columns - 1, toTile(rect.maxX - slot.left))
  const y0 = Math.max(0, toTile(slot.top - rect.maxY))
  const y1 = Math.min(rows - 1, toTile(slot.top - rect.minY))
  const layers = layerVisibilityKey(layerVisibility)
  const revision = formRevision(content, slot.pageId)
  const hidden = hiddenOf(content, slot.pageId)
  const parts = `${formPart(revision)}${hiddenPart(hidden)}`
  const jobs: TileJob[] = []
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const x = tx * tileSizePx
      const y = ty * tileSizePx
      const width = Math.min(tileSizePx, size.width - x)
      const height = Math.min(tileSizePx, size.height - y)
      jobs.push({
        key: tileKey(slot, content, level, tx, ty, layers, parts),
        kind: 'tile',
        pageId: slot.pageId,
        fileKey: content.fileKey,
        sourceIndex: content.sourceIndex,
        reader: content.reader,
        rotation: slot.rotation,
        pxPerMm: level,
        regionPx: { x, y, width, height },
        rect: {
          minX: slot.left + x / level,
          maxX: slot.left + (x + width) / level,
          maxY: slot.top - y / level,
          minY: slot.top - (y + height) / level,
        },
        layerVisibility,
        ...(revision ? { formRevision: revision } : {}),
        ...(hidden ? { hidden } : {}),
      })
    }
  return jobs
}

export interface TileScheduleInput {
  stack: PageStack
  camera: PdfCamera
  viewport: ViewportSize
  /** The settled tile resolution (`tileLevel`), or null for previews only. */
  level: number | null
  /**
   * The level shown before `level` while its tiles are drawn, or null. Its tiles are listed in
   * `fallback`, never in `jobs`.
   */
  fallbackLevel?: number | null
  /** What each page is drawn from, by page id; a page without content asks for nothing. */
  contentOf(pageId: string): PageContent | null
  layerVisibility: Readonly<Record<string, boolean>>
  /** The pages' form revisions (`usePdfFormRevisions`); 0 for every page when absent. */
  formRevision?: FormRevisionOf
  /** The pages' hidden drawing items (`HiddenOf`); none when absent. */
  hiddenOf?: HiddenOf
  /**
   * A finer level whose ready tiles are kept over the wanted ones while the view moves
   * (`keptTileLevel`), or null. Its ready tiles are listed in `kept`, never in `jobs`.
   */
  keepLevel?: number | null
  /** Whether an image is drawn (the tile cache's state); needed with `keepLevel`. */
  isReady?: (key: string) => boolean
  around?: number
  tileSizePx?: number
  /** The visible pages whose tiles at `level` are asked (by page id); absent: every one. */
  tilesFor?: (pageId: string) => boolean
  /**
   * While the view moves, the device pixels per mm it shows at pixel ratio 1: a page whose
   * low-resolution image has half as many or more (a sheet file's stored picture) and is drawn
   * (`isReady`) asks no tiles it has not drawn yet then.
   */
  movingNeedPxPerMm?: number
  /**
   * Device pixels per mm of a page's low-resolution image (perf/sheet-parse-once: a project
   * sheet's stored picture at its own size); default `PREVIEW_PX_PER_MM`.
   */
  previewPxPerMm?: (slot: PageSlot, content: PageContent) => number
}

export interface TileSchedule {
  /** Indices of the pages drawn (visible and around), in page order. */
  pages: number[]
  /** Every image wanted, in priority order. */
  jobs: TileJob[]
  /**
   * The tiles of the visible pages at `fallbackLevel`: drawn under the wanted tiles where they are
   * still in the cache, never asked for. Empty without a fallback level or when it is `level`
   * or `keepLevel`.
   */
  fallback: TileJob[]
  /**
   * The drawn tiles of the visible pages at `keepLevel`: drawn over the wanted tiles and held,
   * never asked for. `jobs` leaves out the tiles they cover whole.
   */
  kept: TileJob[]
}

const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })

/**
 * The images a view wants now, most urgent first: the previews of the visible pages (nearest the
 * centre first), the tiles of the visible pages (nearest the centre first), then the previews of
 * the pages around them.
 */
export function scheduleTiles(input: TileScheduleInput): TileSchedule {
  const { stack, camera, viewport, level, layerVisibility } = input
  const formRevision = input.formRevision ?? NO_FORM_REVISION
  const hiddenOf = input.hiddenOf ?? NO_HIDDEN
  const rect = visibleRect(camera, viewport)
  const visible = new Set(pagesInRect(stack, rect))
  const pages = pagesInRect(stack, rect, input.around ?? PDF_VIEW.pagesAroundVisible)
  const distance = (box: PdfBox) => {
    const c = centre(box)
    return Math.hypot(c.x - camera.pan.x, c.y - camera.pan.y)
  }
  const byDistance = (a: TileJob, b: TileJob) => distance(a.rect) - distance(b.rect)
  const { contentOf } = input
  const previewPx = input.previewPxPerMm ?? (() => PREVIEW_PX_PER_MM)
  const previewOf = (slot: PageSlot, content: PageContent) =>
    previewJob(slot, content, layerVisibility, formRevision, previewPx(slot, content), hiddenOf)
  const previews = pages.flatMap((index) => {
    const slot = stack.slots[index]
    const content = contentOf(slot.pageId)
    return content ? [previewOf(slot, content)] : []
  })
  // By page id: `slot.index` is the page's place in the document, not in `stack.slots` (a paged
  // window holds only the shown row).
  const visibleIds = new Set([...visible].map((index) => stack.slots[index].pageId))
  const near = previews.filter((job) => visibleIds.has(job.pageId))
  const far = previews.filter((job) => !visibleIds.has(job.pageId))
  const tileSizePx = input.tileSizePx ?? PDF_VIEW.tileSizePx
  const tilesIn = (slot: PageSlot, box: PdfBox, at: number) => {
    const content = contentOf(slot.pageId)
    return content
      ? pageTiles(slot, content, box, at, layerVisibility, tileSizePx, formRevision, hiddenOf)
      : []
  }
  const tilesAt = (at: number | null | undefined) =>
    at === null || at === undefined
      ? []
      : [...visible].flatMap((index) => tilesIn(stack.slots[index], rect, at))
  const keepLevel = input.keepLevel ?? null
  const isReady = input.isReady ?? (() => false)
  const kept =
    keepLevel === null || keepLevel === level
      ? []
      : tilesAt(keepLevel).filter((job) => isReady(job.key))
  const keptKeys = new Set(kept.map((job) => job.key))
  /** Whether the kept tiles cover `job` whole (inset, so neighbouring tiles do not count). */
  const covered = (job: TileJob) => {
    const slot = stack.byId.get(job.pageId)
    if (!slot || keepLevel === null) return false
    const inset = Math.min(job.rect.maxX - job.rect.minX, job.rect.maxY - job.rect.minY) * 1e-6
    const box = {
      minX: job.rect.minX + inset,
      maxX: job.rect.maxX - inset,
      minY: job.rect.minY + inset,
      maxY: job.rect.maxY - inset,
    }
    return tilesIn(slot, box, keepLevel).every((tile) => keptKeys.has(tile.key))
  }
  const tilesFor = input.tilesFor
  const need = input.movingNeedPxPerMm
  // Only once that image is drawn (a page whose image is still on its way keeps its tiles), and
  // tiles drawn already stay (shown and held: the page does not turn softer under the move).
  const previewCovers = (job: TileJob) => {
    const slot = stack.byId.get(job.pageId)
    const content = slot ? contentOf(slot.pageId) : null
    // Within twice what the view shows: a little soft while it moves, sharp at rest.
    if (!need || !slot || !content || previewPx(slot, content) * 2 < need) return false
    return isReady(previewOf(slot, content).key)
  }
  const wanted = tilesAt(level).filter(
    (job) => isReady(job.key) || ((!tilesFor || tilesFor(job.pageId)) && !previewCovers(job)),
  )
  const tiles = keptKeys.size > 0 ? wanted.filter((job) => !covered(job)) : wanted
  const fallbackLevel = input.fallbackLevel
  return {
    pages,
    jobs: [...near.sort(byDistance), ...tiles.sort(byDistance), ...far.sort(byDistance)],
    fallback:
      fallbackLevel === level || (keepLevel !== null && fallbackLevel === keepLevel)
        ? []
        : tilesAt(fallbackLevel),
    kept,
  }
}

/** Wanted tiles drawn as one image and cut (`tileRegions`). */
export interface TileRegion {
  /** The region of the page drawn, device pixels at the jobs' `pxPerMm`; absent for a preview. */
  regionPx?: { x: number; y: number; width: number; height: number }
  /** The images cut from it; a preview alone. */
  jobs: TileJob[]
}

/** What a region shares: file, page, rotation, level, layer visibility, form and hidden mask. */
const regionGroup = (job: TileJob) =>
  [
    job.fileKey,
    job.sourceIndex,
    job.pageId,
    job.rotation,
    job.pxPerMm,
    layerVisibilityKey(job.layerVisibility),
    job.formRevision ?? '',
    hiddenKeyOf(job),
  ].join(':')

type Px = NonNullable<TileJob['regionPx']>

/** A row of side-by-side tiles of one height. */
interface TileRun {
  x: number
  y: number
  width: number
  height: number
  jobs: TileJob[]
}

const boundsOf = (runs: readonly TileRun[]): Px => {
  const x = Math.min(...runs.map((run) => run.x))
  const y = Math.min(...runs.map((run) => run.y))
  return {
    x,
    y,
    width: Math.max(...runs.map((run) => run.x + run.width)) - x,
    height: Math.max(...runs.map((run) => run.y + run.height)) - y,
  }
}

/** The tiles of one page and level as rectangles: runs per row, stacked where their columns match. */
function groupRegions(group: readonly TileJob[], maxPixels: number): TileRegion[] {
  const rows = new Map<number, TileJob[]>()
  for (const job of group) {
    const y = (job.regionPx as Px).y
    const row = rows.get(y)
    if (row) row.push(job)
    else rows.set(y, [job])
  }
  const runs: TileRun[] = []
  for (const row of rows.values()) {
    row.sort((a, b) => (a.regionPx as Px).x - (b.regionPx as Px).x)
    let run: TileRun | null = null
    for (const job of row) {
      const px = job.regionPx as Px
      if (run && px.x === run.x + run.width && px.height === run.height) {
        run.width += px.width
        run.jobs.push(job)
      } else {
        run = { x: px.x, y: px.y, width: px.width, height: px.height, jobs: [job] }
        runs.push(run)
      }
    }
  }
  // Runs over the same columns, one under the other, make one rectangle.
  runs.sort((a, b) => a.x - b.x || a.width - b.width || a.y - b.y)
  const rectangles: TileRun[][] = []
  for (const run of runs) {
    const last = rectangles.at(-1)
    const above = last?.at(-1)
    if (last && above && above.x === run.x && above.width === run.width) {
      if (above.y + above.height === run.y) {
        last.push(run)
        continue
      }
    }
    rectangles.push([run])
  }
  // Within the size limit: strips of whole rows, a row too wide for one in pieces.
  const regions: TileRegion[] = []
  const add = (parts: readonly TileRun[]) =>
    regions.push({ regionPx: boundsOf(parts), jobs: parts.flatMap((part) => part.jobs) })
  for (const rectangle of rectangles) {
    let strip: TileRun[] = []
    let height = 0
    for (const run of rectangle) {
      if (run.width * run.height > maxPixels) {
        if (strip.length) add(strip)
        strip = []
        height = 0
        let piece: TileJob[] = []
        let width = 0
        for (const job of run.jobs) {
          const px = job.regionPx as Px
          if (piece.length && (width + px.width) * run.height > maxPixels) {
            add([{ ...boundsOf(piece.map(pxRun)), jobs: piece }])
            piece = []
            width = 0
          }
          piece.push(job)
          width += px.width
        }
        if (piece.length) add([{ ...boundsOf(piece.map(pxRun)), jobs: piece }])
        continue
      }
      if (strip.length && run.width * (height + run.height) > maxPixels) {
        add(strip)
        strip = []
        height = 0
      }
      strip.push(run)
      height += run.height
    }
    if (strip.length) add(strip)
  }
  return regions
}

const pxRun = (job: TileJob): TileRun => ({ ...(job.regionPx as Px), jobs: [job] })

/**
 * The wanted images grouped into what is drawn at once: the tiles of one page and level as
 * rectangles of whole tiles (side-by-side tiles of a row, and rows over the same columns), each
 * within `maxPixels` (split into strips of rows, a too wide row into pieces); a preview, or a tile
 * without a region, alone. Regions in the order of their first job.
 */
export function tileRegions(
  jobs: readonly TileJob[],
  maxPixels: number = PDF_PAGE_VIEW.tileRegionMaxPixels,
): TileRegion[] {
  const groups = new Map<string, TileJob[]>()
  const order: (TileRegion | TileJob[])[] = []
  const seen = new Set<string>()
  for (const job of jobs) {
    if (seen.has(job.key)) continue
    seen.add(job.key)
    if (job.kind !== 'tile' || !job.regionPx) {
      order.push({ ...(job.regionPx ? { regionPx: job.regionPx } : {}), jobs: [job] })
      continue
    }
    const id = regionGroup(job)
    const group = groups.get(id)
    if (group) group.push(job)
    else {
      const created = [job]
      groups.set(id, created)
      order.push(created)
    }
  }
  return order.flatMap((entry) => (Array.isArray(entry) ? groupRegions(entry, maxPixels) : [entry]))
}

/**
 * The images of `previous` (earlier jobs) to keep showing while their pages' new form revision or
 * hidden mask is drawn: those whose page is still wanted in `jobs` (same page and rotation) at
 * another revision or mask. The page view draws the ready ones as a fallback, so a changed value
 * or a hide never flashes the page white or blurred.
 */
export function formFallback(previous: readonly TileJob[], jobs: readonly TileJob[]): TileJob[] {
  const wanted = new Set(jobs.map((job) => job.key))
  const current = new Map(jobs.map((job) => [job.pageId, job]))
  return previous.filter((job) => {
    if (wanted.has(job.key)) return false
    const now = current.get(job.pageId)
    return (
      !!now &&
      now.rotation === job.rotation &&
      ((now.formRevision ?? '') !== (job.formRevision ?? '') ||
        hiddenKeyOf(now) !== hiddenKeyOf(job))
    )
  })
}

/**
 * The low-resolution images of `previous` (earlier jobs) to keep showing while their pages' image
 * at another resolution is drawn: a project sheet's stored picture is asked at the zoom's power of
 * two, which halves while the view moves, so each start and end of a scroll changes it (same page,
 * file page, rotation, form revision and hidden mask). The page view draws the ready ones as a fallback until
 * the new image is drawn, so a fast scroll never flashes the page white.
 */
export function previewFallback(previous: readonly TileJob[], jobs: readonly TileJob[]): TileJob[] {
  const wanted = new Set(jobs.map((job) => job.key))
  const current = new Map(
    jobs.flatMap((job) => (job.kind === 'preview' ? [[job.pageId, job] as const] : [])),
  )
  return previous.filter((job) => {
    if (job.kind !== 'preview' || wanted.has(job.key)) return false
    const now = current.get(job.pageId)
    return (
      !!now &&
      now.fileKey === job.fileKey &&
      now.sourceIndex === job.sourceIndex &&
      now.rotation === job.rotation &&
      (now.formRevision ?? '') === (job.formRevision ?? '') &&
      hiddenKeyOf(now) === hiddenKeyOf(job) &&
      now.pxPerMm !== job.pxPerMm
    )
  })
}

/** Keys held before and no longer wanted: their drawing is cancelled and their hold released. */
export function staleKeys(held: Iterable<string>, wanted: Iterable<string>): string[] {
  const keep = new Set(wanted)
  return [...held].filter((key) => !keep.has(key))
}

/** Tiles the cache keeps for a budget of RGBA bytes (at least one). */
export function tileCapacity(
  budgetBytes: number = PDF_VIEW.tileCacheBytes,
  tileSizePx: number = PDF_VIEW.tileSizePx,
): number {
  return Math.max(1, Math.floor(budgetBytes / (tileSizePx * tileSizePx * 4)))
}
