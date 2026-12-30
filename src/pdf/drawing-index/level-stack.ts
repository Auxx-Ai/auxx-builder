/**
 * The level stack: an area of the project (`ProjectArea`, grid mm) clipped from each level's
 * covering view, rows by level (highest first, as a section reads), columns by discipline. Pure:
 * the dialog (`./level-stack-dialog.tsx`) draws it from page tiles, Save as board
 * (`../board/level-stack-board.ts`) keeps it, `level_stack` reports it, and the change diff inside
 * an area and areas as zones read `areaClips`.
 *
 * **The clip of an area on a level and discipline** (`AreaClip`, `areaClips`): of the level's plan
 * views of the discipline in the row's aspect (General by default, LG5; a view of no aspect is
 * General), the area mapped onto each through its fit (`gridToView`) and measured against its box:
 *
 * - the views covering the area (at least `LEVEL_STACK.coverShare` of it inside their box) first,
 *   the finest scale of them (LG5: an enlarged core plan over the overall plan), a good fit before
 *   a poor one; else the aligned view holding most of it (status `aligned`, `coverage` below 1);
 * - else a view of the level and discipline that is not fitted (status `unaligned`: a pick button,
 *   Pick fit…), the overall one first; else nothing (status `missing`).
 *
 * A cell may be given its view by hand (`choices`, "levelId|discipline" → "documentId|viewId"), as
 * the cell's menu of `others` does.
 *
 * **One real scale and a shared camera:** every cell is drawn in grid space (`gridToScreen` of one
 * `StackCamera`), each page through its fit (`pageToScreen`), so a wall at grid D sits at the same
 * place in every cell; grid bubbles are drawn where the gridlines cross the clip's edges
 * (`gridBubbles`).
 */
import type { Affine2 } from '../../geometry/affine2'
import { multiplyAffine } from '../../geometry/affine2'
import { boundsOf, type Point2, signedArea } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import type { ProjectArea } from '../../persistence/project-levels'
import {
  isSetDiscipline,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../../persistence/set-disciplines'
import { GENERAL_ASPECT } from './aspects'
import type { LevelList, LevelView, ListedLevel } from './level-list'
import type { GridLines } from './project-grid'
import { type FitTransform, gridToView, type ViewFit, type ViewFitIndex } from './view-fits'

/** Adjustable values of the level stack. */
export const LEVEL_STACK = Object.freeze({
  /** A view covers the area when this share of it lies inside the view's box. */
  coverShare: 0.95,
  /** Scrub: the levels below drawn faded by the onion skin. */
  onionLayers: 3,
  /** Scrub: the ghost's (and the onion skin's nearest layer's) opacity. */
  ghostAlpha: 0.35,
  /** Scrub: flicker swaps the two levels every this many ms. */
  flickerMs: 600,
  /** Room round the area in a cell, as a share of the area's size. */
  marginShare: 0.06,
})

/** The view a cell shows (or could show). */
export interface AreaClipView {
  documentId: string
  pageId: string
  /** The view's entry id (`view:…`), as `ViewRef.viewId`. */
  viewId: string
  sheetNumber: string | null
  title: string | null
  aspect: string
  coverage: string | null
  /** The view's box, page mm. */
  boxMm: PdfBox
  /** Real mm per paper mm (the fit's, else the scale label's), or null. */
  scale: number | null
  /** Its fit to the project grid, or null when the fits do not list it. */
  fit: ViewFit | null
}

export type AreaClipStatus = 'aligned' | 'unaligned' | 'missing'

/**
 * The area's clip on one level and discipline: the stable public shape `LG-7` (the change diff
 * inside an area) and `LG-8` (areas as zones) read.
 */
export interface AreaClip {
  areaId: string
  level: { id: string; name: string; order: number }
  discipline: SetDiscipline
  /** The aspect the cell shows (General by default). */
  aspect: string
  status: AreaClipStatus
  /** The view shown: aligned, or the unaligned one to pick a fit for; null when `missing`. */
  view: AreaClipView | null
  /** The area on the view's page, page mm (unrotated, Y up); null unless aligned. */
  regionMm: Point2[] | null
  /** Page mm of the view to grid mm (its fit's); null unless aligned. */
  transform: FitTransform | null
  fitQuality: ViewFit['quality']
  residualMm: number | null
  /** The share of the area inside the view's box (0 to 1); 0 unless aligned. */
  coverage: number
  /** The level's other views of the discipline and aspect, as a cell's menu offers them. */
  others: AreaClipView[]
  /** Why the cell shows what it shows, in words. */
  reason: string
}

/** A row of the stack: one level, a cell per discipline, the aspects its views have. */
export interface LevelStackRow {
  level: AreaClip['level']
  aspect: string
  /** The aspects of the level's views in the stack's disciplines (General first). */
  aspects: string[]
  cells: Partial<Record<SetDiscipline, AreaClip>>
}

/** A gridline's bubble on the clip's edge, grid mm. */
export interface GridBubble {
  name: string
  at: Point2
  side: 'left' | 'right' | 'bottom' | 'top'
}

export interface LevelStack {
  area: ProjectArea
  /** The columns, in the discipline list's order. */
  disciplines: SetDiscipline[]
  /** Highest first. */
  rows: LevelStackRow[]
  /** What a cell shows, grid mm: the area's bounds with a margin. */
  boundsMm: { x: number; y: number; width: number; height: number }
  bubbles: GridBubble[]
}

/** What the stack is read with besides the area. */
export interface LevelStackInput {
  list: LevelList
  fits: ViewFitIndex
  /** The columns (default: every discipline with a plan view at a level). */
  disciplines?: readonly SetDiscipline[]
  /** The aspect of every row (default General). */
  aspect?: string
  /** A row's own aspect, by level id. */
  rowAspects?: Readonly<Record<string, string>>
  /** A cell's view chosen by hand: "levelId|discipline" → "documentId|viewId". */
  choices?: Readonly<Record<string, string>>
}

const aspectOf = (view: LevelView) => view.aspect ?? GENERAL_ASPECT
const disciplineOf = (view: LevelView): SetDiscipline =>
  isSetDiscipline(view.discipline) ? view.discipline : 'other'

/** The key of a cell's view choice. */
export const cellKey = (levelId: string, discipline: string) => `${levelId}|${discipline}`
export const viewKey = (view: { documentId: string; viewId: string }) =>
  `${view.documentId}|${view.viewId}`

/** `polygon` clipped to `box` (Sutherland–Hodgman, one edge at a time). */
export function clipToBox(polygon: readonly Point2[], box: PdfBox): Point2[] {
  const edges: [(p: Point2) => number, number][] = [
    [(p) => p.x - box.minX, 0],
    [(p) => box.maxX - p.x, 0],
    [(p) => p.y - box.minY, 0],
    [(p) => box.maxY - p.y, 0],
  ]
  let out = [...polygon]
  for (const [inside] of edges) {
    if (!out.length) break
    const input = out
    out = []
    for (let i = 0; i < input.length; i++) {
      const a = input[i]
      const b = input[(i + 1) % input.length]
      const da = inside(a)
      const db = inside(b)
      if (da >= 0) out.push(a)
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db)
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      }
    }
  }
  return out
}

/** The share of `polygon` (page mm) inside `box`, 0 to 1. */
export function shareInside(polygon: readonly Point2[], box: PdfBox): number {
  const whole = Math.abs(signedArea(polygon))
  if (!(whole > 0)) return 0
  return Math.min(1, Math.abs(signedArea(clipToBox(polygon, box))) / whole)
}

/** The area on a view's page, page mm, through its fit; null while the view is unaligned. */
export function areaOnView(
  area: Pick<ProjectArea, 'polygon'>,
  fit: Pick<ViewFit, 'transform'>,
): Point2[] | null {
  const map = gridToView(fit)
  return map ? area.polygon.map(map) : null
}

function clipView(view: LevelView, fit: ViewFit | null): AreaClipView {
  return {
    documentId: view.documentId,
    pageId: view.pageId,
    viewId: view.view.entryId,
    sheetNumber: view.sheetNumber,
    title: view.view.title,
    aspect: aspectOf(view),
    coverage: view.coverage,
    boxMm: view.view.boxMm,
    scale: fit?.scale ?? fit?.expectedScale ?? null,
    fit,
  }
}

const qualityRank = (fit: ViewFit | null) =>
  fit?.quality === 'good' ? 0 : fit?.quality === null ? 1 : 2

/**
 * The area's clip on `level` in `discipline` and `aspect` (see the file comment), from the level's
 * plan views; `chosen` ("documentId|viewId") a view picked by hand.
 */
export function areaClipOf(
  area: ProjectArea,
  level: Pick<ListedLevel, 'id' | 'name' | 'order' | 'views'>,
  discipline: SetDiscipline,
  aspect: string,
  fits: ViewFitIndex,
  chosen?: string,
): AreaClip {
  const views = level.views.filter(
    (view) => disciplineOf(view) === discipline && aspectOf(view) === aspect,
  )
  const measured = views.map((view) => {
    const fit = fits.fit(view.documentId, view.view.entryId) ?? null
    const region = fit?.transform ? areaOnView(area, fit) : null
    return {
      view,
      fit,
      region,
      share: region ? shareInside(region, view.view.boxMm) : 0,
      clip: clipView(view, fit),
    }
  })
  const head = {
    areaId: area.id,
    level: { id: level.id, name: level.name, order: level.order },
    discipline,
    aspect,
  }
  const aligned = measured.filter((each) => each.region && each.share > 0)
  const finer = (a: (typeof measured)[number], b: (typeof measured)[number]) =>
    (a.clip.scale ?? Infinity) - (b.clip.scale ?? Infinity) ||
    qualityRank(a.fit) - qualityRank(b.fit)
  const covering = aligned.filter((each) => each.share >= LEVEL_STACK.coverShare).sort(finer)
  const picked = chosen ? measured.find((each) => viewKey(each.clip) === chosen) : undefined
  const best =
    picked ??
    covering[0] ??
    [...aligned].sort((a, b) => b.share - a.share || finer(a, b))[0] ??
    // Not fitted: the overall one first, to pick a fit for.
    [...measured]
      .filter((each) => !each.fit?.transform)
      .sort(
        (a, b) => (a.view.coverage === 'overall' ? 0 : 1) - (b.view.coverage === 'overall' ? 0 : 1),
      )[0]
  const others = measured.filter((each) => each !== best).map((each) => each.clip)
  if (!best)
    return {
      ...head,
      status: 'missing',
      view: null,
      regionMm: null,
      transform: null,
      fitQuality: null,
      residualMm: null,
      coverage: 0,
      others,
      reason: views.length
        ? 'Its views do not show the area.'
        : `No ${aspect === GENERAL_ASPECT ? '' : 'such '}plan at this level.`,
    }
  if (!best.region || !best.fit?.transform)
    return {
      ...head,
      status: 'unaligned',
      view: best.clip,
      regionMm: null,
      transform: null,
      fitQuality: null,
      residualMm: null,
      coverage: 0,
      others,
      reason: best.fit ? `Not fitted to the project grid (${best.fit.reason}).` : 'Not fitted.',
    }
  const name = best.clip.sheetNumber ?? best.clip.title ?? 'the view'
  return {
    ...head,
    status: 'aligned',
    view: best.clip,
    regionMm: best.region,
    transform: best.fit.transform,
    fitQuality: best.fit.quality,
    residualMm: best.fit.residualMm,
    coverage: best.share,
    others,
    reason:
      best.share >= LEVEL_STACK.coverShare
        ? `${name} covers the area.`
        : `${name} shows ${Math.round(best.share * 100)} % of the area.`,
  }
}

/** The disciplines with a plan view at a level of `list`, in the discipline list's order. */
export function stackDisciplines(list: LevelList): SetDiscipline[] {
  const used = new Set(list.levels.flatMap((level) => level.views.map(disciplineOf)))
  return SET_DISCIPLINES.filter((discipline) => used.has(discipline))
}

/**
 * Every clip of the area: one per level of `input.list` and discipline (`areaClipOf`), lowest
 * level first, disciplines in order. The public API of `LG-7` and `LG-8`.
 */
export function areaClips(area: ProjectArea, input: LevelStackInput): AreaClip[] {
  const disciplines = input.disciplines?.length
    ? SET_DISCIPLINES.filter((each) => input.disciplines!.includes(each))
    : stackDisciplines(input.list)
  return input.list.levels.flatMap((level) => {
    const aspect = input.rowAspects?.[level.id] ?? input.aspect ?? GENERAL_ASPECT
    return disciplines.map((discipline) =>
      areaClipOf(
        area,
        level,
        discipline,
        aspect,
        input.fits,
        input.choices?.[cellKey(level.id, discipline)],
      ),
    )
  })
}

/** The bounds a cell shows: the area's with `LEVEL_STACK.marginShare` round it, grid mm. */
export function stackBounds(polygon: readonly Point2[]): LevelStack['boundsMm'] {
  const box = boundsOf(polygon)
  const pad = Math.max(box.width, box.height) * LEVEL_STACK.marginShare
  return {
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + 2 * pad,
    height: box.height + 2 * pad,
  }
}

/**
 * The bubbles of the gridlines crossing `bounds` (grid mm): where each line meets the box's edge,
 * both ends, with the side it is on.
 */
export function gridBubbles(grid: GridLines | null, bounds: LevelStack['boundsMm']): GridBubble[] {
  if (!grid) return []
  const out: GridBubble[] = []
  const minX = bounds.x
  const minY = bounds.y
  const maxX = bounds.x + bounds.width
  const maxY = bounds.y + bounds.height
  for (const family of grid.families) {
    const rad = (family.angleDeg * Math.PI) / 180
    const d = { x: Math.cos(rad), y: Math.sin(rad) }
    const n = { x: -d.y, y: d.x }
    for (const line of family.lines) {
      // The line: p = n·offset + d·t.
      const base = { x: n.x * line.offsetMm, y: n.y * line.offsetMm }
      const hits: { t: number; p: Point2; side: GridBubble['side'] }[] = []
      const tryX = (x: number, side: GridBubble['side']) => {
        if (Math.abs(d.x) < 1e-9) return
        const t = (x - base.x) / d.x
        const y = base.y + d.y * t
        if (y >= minY - 1e-6 && y <= maxY + 1e-6) hits.push({ t, p: { x, y }, side })
      }
      const tryY = (y: number, side: GridBubble['side']) => {
        if (Math.abs(d.y) < 1e-9) return
        const t = (y - base.y) / d.y
        const x = base.x + d.x * t
        if (x >= minX - 1e-6 && x <= maxX + 1e-6) hits.push({ t, p: { x, y }, side })
      }
      tryX(minX, 'left')
      tryX(maxX, 'right')
      tryY(minY, 'bottom')
      tryY(maxY, 'top')
      if (hits.length < 2) continue
      hits.sort((a, b) => a.t - b.t)
      for (const hit of [hits[0], hits.at(-1)!])
        out.push({ name: line.name, at: hit.p, side: hit.side })
    }
  }
  return out
}

/** The level stack of `area` (see the file comment). */
export function readLevelStack(area: ProjectArea, input: LevelStackInput): LevelStack {
  const clips = areaClips(area, input)
  const disciplines = [...new Set(clips.map((clip) => clip.discipline))]
  const columns = disciplines.length
    ? disciplines
    : input.disciplines?.length
      ? [...input.disciplines]
      : stackDisciplines(input.list)
  const rows: LevelStackRow[] = [...input.list.levels].reverse().map((level) => {
    const aspect = input.rowAspects?.[level.id] ?? input.aspect ?? GENERAL_ASPECT
    const cells: LevelStackRow['cells'] = {}
    for (const clip of clips) if (clip.level.id === level.id) cells[clip.discipline] = clip
    const aspects = [
      ...new Set(level.views.filter((view) => columns.includes(disciplineOf(view))).map(aspectOf)),
    ].sort((a, b) => (a === GENERAL_ASPECT ? -1 : b === GENERAL_ASPECT ? 1 : a < b ? -1 : 1))
    return { level: { id: level.id, name: level.name, order: level.order }, aspect, aspects, cells }
  })
  const boundsMm = stackBounds(area.polygon)
  return {
    area,
    disciplines: columns,
    rows,
    boundsMm,
    bubbles: gridBubbles(input.fits.grid, boundsMm),
  }
}

// ── The shared camera ────────────────────────────────────────────────────────────────────────

/** What every cell shows: the grid point at its centre and the screen px per real mm. */
export interface StackCamera {
  center: Point2
  pxPerMm: number
}

/** The camera showing `bounds` (grid mm) whole in a cell of `width` × `height` px. */
export function fitStackCamera(
  bounds: LevelStack['boundsMm'],
  width: number,
  height: number,
): StackCamera {
  const pxPerMm = Math.min(width / Math.max(bounds.width, 1), height / Math.max(bounds.height, 1))
  return {
    center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    pxPerMm: Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 1,
  }
}

/** Grid mm (Y up) → screen px (Y down) of a `width` × `height` cell under `camera`. */
export const gridToScreen = (camera: StackCamera, width: number, height: number): Affine2 => [
  camera.pxPerMm,
  0,
  0,
  -camera.pxPerMm,
  width / 2 - camera.pxPerMm * camera.center.x,
  height / 2 + camera.pxPerMm * camera.center.y,
]

/** Page mm of a clip's view → screen px (its fit, then the cell's grid map); null unless aligned. */
export const pageToScreen = (
  clip: Pick<AreaClip, 'transform'>,
  toScreen: Affine2,
): Affine2 | null => (clip.transform ? multiplyAffine(toScreen, clip.transform) : null)

/** `camera` zoomed by `factor` about screen point `at` of a `width` × `height` cell. */
export function zoomStackCamera(
  camera: StackCamera,
  factor: number,
  at: Point2,
  width: number,
  height: number,
): StackCamera {
  const pxPerMm = Math.min(1e3, Math.max(1e-4, camera.pxPerMm * factor))
  // The grid point under `at` stays under it.
  const gx = camera.center.x + (at.x - width / 2) / camera.pxPerMm
  const gy = camera.center.y - (at.y - height / 2) / camera.pxPerMm
  return {
    pxPerMm,
    center: { x: gx - (at.x - width / 2) / pxPerMm, y: gy + (at.y - height / 2) / pxPerMm },
  }
}

/** `camera` moved by a drag of `dx`, `dy` screen px. */
export const panStackCamera = (camera: StackCamera, dx: number, dy: number): StackCamera => ({
  pxPerMm: camera.pxPerMm,
  center: { x: camera.center.x - dx / camera.pxPerMm, y: camera.center.y + dy / camera.pxPerMm },
})

// ── Scrub ────────────────────────────────────────────────────────────────────────────────────

/** The clips of one discipline the scrub steps through, lowest level first (aligned ones only). */
export function scrubClips(stack: LevelStack, discipline: SetDiscipline): AreaClip[] {
  return [...stack.rows].reverse().flatMap((row) => {
    const clip = row.cells[discipline]
    return clip?.status === 'aligned' && clip.regionMm ? [clip] : []
  })
}

/**
 * What the scrub draws at `index` of `clips`: the level itself, and under it the ghost (the level
 * below) or the onion skin (`LEVEL_STACK.onionLayers` below, fading), each with its opacity.
 */
export function scrubLayers(
  clips: readonly AreaClip[],
  index: number,
  mode: 'plain' | 'ghost' | 'onion',
): { clip: AreaClip; alpha: number }[] {
  const at = Math.min(Math.max(0, index), clips.length - 1)
  if (at < 0) return []
  const below = mode === 'ghost' ? 1 : mode === 'onion' ? LEVEL_STACK.onionLayers : 0
  const layers: { clip: AreaClip; alpha: number }[] = []
  for (let k = below; k >= 1; k--) {
    const clip = clips[at - k]
    if (clip) layers.push({ clip, alpha: LEVEL_STACK.ghostAlpha / k })
  }
  layers.push({ clip: clips[at], alpha: 1 })
  return layers
}
