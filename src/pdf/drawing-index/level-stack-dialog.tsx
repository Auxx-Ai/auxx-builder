/**
 * Areas and the level stack, opened from the Drawing index's Levels tab (Level stack…): the
 * project's areas on the left, the stack of the chosen one on the right.
 *
 * - **Areas** (`./areas.ts`): the project's, each with its grid range and tags; New area by grids
 *   ("C–E / 4–6" with a margin), Draw on a plan (the dialog closes for the Clip tool's polygon on
 *   the open page; `onDrawArea`) or From a region (a slab region or opening of a fitted plan).
 *   Rename, tags and Delete edit the project, each one undo step; boards showing an area follow its
 *   edits (`onAreaChanged`).
 * - **Stack** (`./level-stack.ts`): rows by level (highest first), columns by discipline, each cell
 *   the area clipped from the level's covering view, drawn from the page tiles (`ClipTileLayer`,
 *   LG15) through its fit at one real scale with one shared camera (drag pans every cell, ⌘/Ctrl
 *   + wheel zooms them; Fit shows the area again), the gridlines and their bubbles at the cell's
 *   edges, the area's outline over the page with what lies outside it faded. A row's aspect is a
 *   choice where its views have several; a cell's other views are in its menu; a cell whose view
 *   is not fitted shows Pick fit… (`onPickFit`), the residual of each fit in its caption.
 * - **Scrub:** one cell, the area fixed on screen, ↑/↓ or the slider through the levels of one
 *   discipline; Ghost (the level below faded under it), Onion (several below, fading) and Flicker
 *   (the level and the one below in turn).
 * - **Save as board** (`../board/level-stack-board.ts`, `onSaveBoard`): a level-stack board of
 *   live clips naming the area.
 * - **Changes between levels** (`./use-area-changes.ts`): the area's timeline per discipline beside
 *   the stack (`AreaTimelineList`, each step going to its level's page, `onGoTo`), and on request
 *   the visual diff's clouds on the stack's cells (`AreaCloudsLayer`). Walls are not read here (no
 *   page linework is loaded); the agent's `area_changes` reads them.
 */
import { ChevronDown, Crosshair, Layers, Plus, Save, Trash2 } from 'lucide-react'
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { type Affine2, applyAffine, invertAffine, multiplyAffine } from '../../geometry/affine2'
import { boundsOf, type Point2 } from '../../geometry/vec2'
import { levelOfName, type ProjectArea } from '../../persistence/project-levels'
import { SET_DISCIPLINE_LABELS, type SetDiscipline } from '../../persistence/set-disciplines'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Input } from '../../ui/components/input'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { Slider } from '../../ui/components/slider'
import { cn } from '../../ui/lib/utils'
import type { BoardRecipe } from '../board/board-recipes'
import type { ClipTileLayer } from '../board/clip-tiles'
import { levelStackRecipe } from '../board/level-stack-board'
import { aspectListFor } from '../settings/drawing-tags'
import { useDrawingTags } from '../settings/use-drawing-tags'
import { type AreaCloud, type AreaGoTo, type AreaLevelClip, levelClipsOf } from './area-changes'
import { AreaCloudsLayer, AreaTimelineList } from './area-changes-view'
import { aspectName } from './aspects'
import {
  AREAS,
  areaFromGrids,
  areaFromRegion,
  areaGridRange,
  cleanTags,
  newAreaId,
  regionChoices,
  withArea,
  withoutArea,
} from './areas'
import { readLevelList } from './level-list'
import {
  type AreaClip,
  cellKey,
  fitStackCamera,
  gridBubbles,
  gridToScreen,
  LEVEL_STACK,
  type LevelStack,
  pageToScreen,
  panStackCamera,
  readLevelStack,
  scrubClips,
  scrubLayers,
  type StackCamera,
  zoomStackCamera,
} from './level-stack'
import type { GridLines } from './project-grid'
import type { PageFileOf } from './page-file'
import { useAreaChanges } from './use-area-changes'
import type { DrawingIndexControls, DrawingIndexData } from './use-drawing-index'
import { readViewFits, type ViewFitIndex, type ViewRef } from './view-fits'

/** Sizes of the stack's grid, CSS px. */
const LAYOUT = Object.freeze({
  rowHeaderPx: 112,
  columnHeaderPx: 26,
  gapPx: 8,
  minCellPx: 160,
  maxCellPx: 520,
  bubbleRadiusPx: 9,
})

const LOOK = Object.freeze({
  paper: '#ffffff',
  veil: 'rgba(255, 255, 255, 0.62)',
  outline: '#d9480f',
  gridline: 'rgba(37, 99, 235, 0.45)',
  bubble: '#2563eb',
  empty: 'rgba(127, 127, 127, 0.08)',
})

export interface LevelStackDialogProps {
  data: DrawingIndexData
  controls: DrawingIndexControls
  /** The page tiles the cells are drawn from (`useBoardSources`). */
  tiles: ClipTileLayer
  /** Changes when a tile or a PDF arrived (draw again). */
  drawVersion: number
  /** A page's /Rotate (Save as board turns its clips by it). */
  rotationOf(documentId: string, pageId: string): number
  /** The area shown first. */
  areaId: string | null
  onAreaId(id: string | null): void
  onClose(): void
  /** Draw on a plan: the dialog closes and the open page takes a polygon, saved as `name`. */
  onDrawArea(name: string, tags: string[]): void
  onPickFit(view: ViewRef): void
  /** After an area's edit: the boards showing it follow (`withAreaRegions`). */
  onAreaChanged(area: ProjectArea, fits: ViewFitIndex): void
  /** Save as board: the board made and opened, or the refusal. */
  onSaveBoard(recipe: BoardRecipe): Promise<string | null>
  onMessage(message: string): void
  onNotice(message: string): void
  /** A timeline step's place: the dialog closes and the page is shown. Absent: no going. */
  onGoTo?(goTo: AreaGoTo): void
  /**
   * The file a page is drawn from (`pageFileOf`), for the visual diff; absent: no clouds.
   */
  pageFile?: PageFileOf | null
}

type Mode = 'stack' | 'scrub'
type Overlay = 'plain' | 'ghost' | 'onion' | 'flicker'

/** A cell as the canvas paints it: where (CSS px of the content) and what, back to front. */
interface CellPaint {
  id: string
  x: number
  y: number
  w: number
  h: number
  layers: { clip: AreaClip; alpha: number; markups: boolean }[]
}

const tagText = (tags: readonly string[] | undefined) => (tags ?? []).join(', ')

export function LevelStackDialog(props: LevelStackDialogProps) {
  const { data, controls } = props
  const userAspects = useDrawingTags()
  const aspects = aspectListFor(userAspects)
  const set = data.set
  const list = useMemo(
    () =>
      readLevelList(data.documents, {
        findings: data.findings,
        register: set?.sheets,
        members: set?.members,
        aspects,
        levels: set?.levels,
        rejectedLevels: set?.rejectedLevels,
        levelShifts: set?.levelShifts,
      }),
    [
      data.documents,
      data.findings,
      set?.sheets,
      set?.members,
      aspects,
      set?.levels,
      set?.rejectedLevels,
      set?.levelShifts,
    ],
  )
  const fits = useMemo(
    () =>
      readViewFits(data.documents, {
        findings: data.findings,
        grid: set?.grid,
        register: set?.sheets,
      }),
    [data.documents, data.findings, set?.grid, set?.sheets],
  )
  const areas = set?.areas ?? []
  const area = areas.find((each) => each.id === props.areaId) ?? areas[0] ?? null
  const [aspect, setAspect] = useState<string>('general')
  const [rowAspects, setRowAspects] = useState<Record<string, string>>({})
  const [choices, setChoices] = useState<Record<string, string>>({})
  const stack = useMemo(
    () => (area ? readLevelStack(area, { list, fits, aspect, rowAspects, choices }) : null),
    [area, list, fits, aspect, rowAspects, choices],
  )
  // The changes inside the area between the stack's levels.
  const levelClips = useMemo(
    () => (stack ? levelClipsOf(stack.rows.flatMap((row) => Object.values(row.cells))) : []),
    [stack],
  )
  const levelOrder = useMemo(
    () => (name: string) => levelOfName(list.levels, name)?.order ?? null,
    [list],
  )
  const changes = useAreaChanges({
    area: area && { name: area.name, polygon: area.polygon },
    clips: levelClips,
    indexes: data.documents,
    findings: data.findings,
    grid: fits.grid,
    levelOrder,
    ...(props.pageFile && { pageFile: props.pageFile }),
  })
  const allAspects = useMemo(
    () => [...new Set(stack?.rows.flatMap((row) => row.aspects) ?? [])],
    [stack],
  )
  const [mode, setMode] = useState<Mode>('stack')
  const [busy, setBusy] = useState(false)

  const editAreas = async (
    label: string,
    change: Parameters<DrawingIndexControls['editAreas']>[1],
    after?: (areas: readonly ProjectArea[]) => void,
  ): Promise<boolean> => {
    setBusy(true)
    let next: readonly ProjectArea[] = []
    const outcome = await controls.editAreas(label, (project) => {
      const result = change(project)
      if (!('refusal' in result)) next = result.areas
      return result
    })
    setBusy(false)
    if (!outcome.ok) {
      props.onMessage(
        'reason' in outcome
          ? outcome.reason
          : 'Areas are kept in a project: add the PDF to one first.',
      )
      return false
    }
    after?.(next)
    return true
  }

  const changeArea = (label: string, changed: ProjectArea) =>
    void editAreas(
      label,
      (project) => withArea(project.areas, changed),
      (next) => {
        const saved = next.find((each) => each.id === changed.id)
        if (saved) props.onAreaChanged(saved, fits)
      },
    )

  const addArea = (name: string, tags: string[], polygon: Point2[]) => {
    let id = ''
    void editAreas(
      'New area',
      (project) => {
        id = newAreaId(project.areas)
        return withArea(project.areas, { id, name, ...(tags.length ? { tags } : {}), polygon })
      },
      () => {
        props.onAreaId(id)
        props.onNotice(`${name} saved in the project.`)
      },
    )
  }

  const saveBoard = async () => {
    if (!stack || !set) return
    const recipe = levelStackRecipe(stack, {
      projectId: set.documentId,
      rotationOf: props.rotationOf,
    })
    if (typeof recipe === 'string') {
      props.onMessage(recipe)
      return
    }
    setBusy(true)
    const refusal = await props.onSaveBoard(recipe)
    setBusy(false)
    if (refusal) props.onMessage(refusal)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        size="content"
        position="tc"
        className="h-[88vh] w-[min(96vw,1440px)]"
        innerClassName="h-full p-0"
      >
        <DialogNav
          title="Level stack"
          description="An area of the project followed through the levels and disciplines."
          crumbs={[{ label: 'Level stack' }, ...(area ? [{ label: area.name }] : [])]}
        />
        <div className="flex min-h-0 flex-1" data-testid="level-stack">
          <AreasPane
            areas={areas}
            area={area}
            grid={fits.grid}
            fits={fits}
            data={data}
            busy={busy}
            inProject={!!set}
            onSelect={(id) => props.onAreaId(id)}
            onAdd={addArea}
            onDraw={props.onDrawArea}
            onChange={changeArea}
            onRemove={(removed) =>
              void editAreas(
                'Delete area',
                (project) => withoutArea(project.areas, removed.id),
                () => props.onAreaId(null),
              )
            }
            onMessage={props.onMessage}
          />
          <div className="flex min-w-0 flex-1 flex-col border-l">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
              <RadioTab
                size="sm"
                value={mode}
                onValueChange={(value) => setMode(value as Mode)}
                aria-label="Stack or scrub"
              >
                <RadioTabItem value="stack">Stack</RadioTabItem>
                <RadioTabItem value="scrub">Scrub</RadioTabItem>
              </RadioTab>
              {allAspects.length > 1 && (
                <Select
                  value={aspect}
                  onValueChange={(value) => {
                    setAspect(value)
                    setRowAspects({})
                  }}
                >
                  <SelectTrigger size="xs" aria-label="Aspect" className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {allAspects.map((id) => (
                      <SelectItem key={id} value={id}>
                        {aspectName(id, aspects)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <div className="flex-1" />
              {stack && (
                <span className="muted text-xs">
                  {areaGridRange(fits.grid, stack.area.polygon) ?? ''}
                </span>
              )}
              <Button
                size="xs"
                disabled={!stack || busy || !set}
                data-testid="level-stack-save-board"
                onClick={() => void saveBoard()}
              >
                <Save />
                Save as board
              </Button>
            </div>
            {!stack ? (
              <div className="muted flex flex-1 items-center justify-center p-6 text-center text-sm">
                {list.levels.length
                  ? 'Make an area on the left: by grids, drawn on a fitted plan or from a detected region.'
                  : 'No levels yet: the plans’ titles name none. Analyze the PDFs of the project first.'}
              </div>
            ) : mode === 'stack' ? (
              <StackGrid
                stack={stack}
                grid={fits.grid}
                tiles={props.tiles}
                drawVersion={props.drawVersion}
                aspects={aspects}
                onRowAspect={(levelId, value) =>
                  setRowAspects((last) => ({ ...last, [levelId]: value }))
                }
                onChoose={(key, view) => setChoices((last) => ({ ...last, [key]: view }))}
                onPickFit={props.onPickFit}
                cloudsOf={changes.cloudsOf}
              />
            ) : (
              <Scrub
                stack={stack}
                grid={fits.grid}
                tiles={props.tiles}
                drawVersion={props.drawVersion}
              />
            )}
          </div>
          {stack && (
            <aside
              className="w-72 shrink-0 overflow-auto border-l p-3"
              data-testid="level-stack-changes"
            >
              <AreaTimelineList
                timelines={changes.timelines}
                onGoTo={(goTo) => props.onGoTo?.(goTo)}
                visual={changes.visual}
                visualNote={changes.visualNote}
                {...(props.pageFile && { onRunVisual: changes.runVisual })}
              />
            </aside>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Areas ────────────────────────────────────────────────────────────────────────────────────

function AreasPane(props: {
  areas: readonly ProjectArea[]
  area: ProjectArea | null
  grid: GridLines | null
  fits: ViewFitIndex
  data: DrawingIndexData
  busy: boolean
  inProject: boolean
  onSelect(id: string): void
  onAdd(name: string, tags: string[], polygon: Point2[]): void
  onDraw(name: string, tags: string[]): void
  onChange(label: string, area: ProjectArea): void
  onRemove(area: ProjectArea): void
  onMessage(message: string): void
}) {
  const { area } = props
  const [name, setName] = useState('')
  const [tags, setTags] = useState('')
  const [grids, setGrids] = useState('')
  const [margin, setMargin] = useState(String(AREAS.gridMarginMm))
  const [region, setRegion] = useState<string>('')
  const regions = useMemo(
    () => regionChoices(props.data.documents, props.fits),
    [props.data.documents, props.fits],
  )
  const typed = grids.trim()
    ? areaFromGrids(props.grid, grids, Math.max(0, Number(margin) || 0))
    : null
  const newName = () => name.trim() || `Area ${props.areas.length + 1}`
  const newTags = () => cleanTags(tags.split(','))
  const [rename, setRename] = useState(area?.name ?? '')
  const [retag, setRetag] = useState(tagText(area?.tags))
  useEffect(() => {
    setRename(area?.name ?? '')
    setRetag(tagText(area?.tags))
  }, [area?.id, area?.name, area?.tags])
  const disabled = props.busy || !props.inProject
  return (
    <div className="flex w-72 shrink-0 flex-col overflow-y-auto text-sm" data-testid="level-areas">
      <div className="px-3 pt-2 pb-1 font-medium">Areas</div>
      {!props.areas.length && <p className="muted px-3 pb-2 text-xs">No areas in the project.</p>}
      <ul>
        {props.areas.map((each) => (
          <li key={each.id}>
            <button
              type="button"
              className={cn(
                'flex w-full flex-col items-start px-3 py-1 text-left hover:bg-primary-100',
                each.id === area?.id && 'bg-primary-100',
              )}
              onClick={() => props.onSelect(each.id)}
            >
              <span>{each.name}</span>
              <span className="muted text-xs">
                {[areaGridRange(props.grid, each.polygon), tagText(each.tags)]
                  .filter(Boolean)
                  .join(' · ') || 'Grid space'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {area && (
        <div className="flex flex-col gap-1 border-t px-3 py-2">
          <label className="muted text-xs" htmlFor="level-area-name">
            Name
          </label>
          <Input
            id="level-area-name"
            size="sm"
            value={rename}
            disabled={disabled}
            onChange={(event) => setRename(event.target.value)}
            onBlur={() => {
              if (rename.trim() && rename.trim() !== area.name)
                props.onChange('Rename area', { ...area, name: rename.trim() })
              else setRename(area.name)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          <label className="muted text-xs" htmlFor="level-area-tags">
            Tags (core, slab, shaft, transfer)
          </label>
          <Input
            id="level-area-tags"
            size="sm"
            value={retag}
            disabled={disabled}
            onChange={(event) => setRetag(event.target.value)}
            onBlur={() => {
              const next = cleanTags(retag.split(','))
              if (next.join(',') !== (area.tags ?? []).join(','))
                props.onChange('Area tags', { ...area, tags: next })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          {typed && !('refusal' in typed) && (
            <Button
              size="xs"
              disabled={disabled}
              onClick={() => props.onChange('Area by grids', { ...area, polygon: typed.polygon })}
            >
              Set to {typed.source}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => props.onRemove(area)}
          >
            <Trash2 />
            Delete area
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-1 border-t px-3 py-2">
        <div className="font-medium">New area</div>
        <Input
          size="sm"
          aria-label="New area name"
          placeholder={`Area ${props.areas.length + 1}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          size="sm"
          aria-label="New area tags"
          placeholder="Tags: core, slab"
          value={tags}
          onChange={(event) => setTags(event.target.value)}
        />
        <div className="muted pt-1 text-xs">By grids</div>
        <div className="flex gap-1">
          <Input
            size="sm"
            aria-label="Grid range"
            placeholder="C–E / 4–6"
            value={grids}
            onChange={(event) => setGrids(event.target.value)}
          />
          <Input
            size="sm"
            className="w-20"
            aria-label="Margin (mm)"
            title="Margin round the gridlines, real mm"
            inputMode="numeric"
            value={margin}
            onChange={(event) => setMargin(event.target.value)}
          />
        </div>
        {typed && 'refusal' in typed && <p className="text-destructive text-xs">{typed.refusal}</p>}
        <Button
          size="xs"
          disabled={disabled || !typed || 'refusal' in typed}
          data-testid="level-area-by-grids"
          onClick={() => {
            if (typed && !('refusal' in typed)) props.onAdd(newName(), newTags(), typed.polygon)
          }}
        >
          <Plus />
          Add by grids
        </Button>
        <div className="muted pt-1 text-xs">On a plan</div>
        <Button size="xs" disabled={disabled} onClick={() => props.onDraw(newName(), newTags())}>
          <Crosshair />
          Draw on a plan…
        </Button>
        {regions.length > 0 && (
          <>
            <div className="muted pt-1 text-xs">From a detected region</div>
            <Select value={region} onValueChange={setRegion}>
              <SelectTrigger size="xs" aria-label="Detected region">
                <SelectValue placeholder="Choose a region" />
              </SelectTrigger>
              <SelectContent>
                {regions.map((choice) => (
                  <SelectItem key={choice.key} value={choice.key}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="xs"
              disabled={disabled || !region}
              onClick={() => {
                const choice = regions.find((each) => each.key === region)
                if (!choice) return
                const made = areaFromRegion(props.fits, choice)
                if ('refusal' in made) props.onMessage(made.refusal)
                else props.onAdd(name.trim() || choice.label, newTags(), made.polygon)
              }}
            >
              <Layers />
              Add region
            </Button>
          </>
        )}
        {!props.inProject && (
          <p className="muted text-xs">Areas are kept in a project: add the PDF to one first.</p>
        )}
      </div>
    </div>
  )
}

// ── Painting ─────────────────────────────────────────────────────────────────────────────────

const boxOf = (box: { minX: number; minY: number; maxX: number; maxY: number }) => ({
  x: box.minX,
  y: box.minY,
  width: box.maxX - box.minX,
  height: box.maxY - box.minY,
})

/** Paints `cells` (content px, less `offset`) onto `canvas` under one camera (see the file comment). */
function paintCells(
  canvas: HTMLCanvasElement,
  cells: readonly CellPaint[],
  camera: (cell: CellPaint) => StackCamera,
  stack: LevelStack,
  grid: GridLines | null,
  tiles: ClipTileLayer,
  offset: Point2,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = ownerWindow(canvas).devicePixelRatio || 1
  const width = canvas.width
  const height = canvas.height
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  tiles.beginFrame()
  for (const cell of cells) {
    const ox = (cell.x - offset.x) * dpr
    const oy = (cell.y - offset.y) * dpr
    const w = cell.w * dpr
    const h = cell.h * dpr
    if (ox > width || oy > height || ox + w < 0 || oy + h < 0) continue
    const cam = camera(cell)
    const toDevice: Affine2 = multiplyAffine(
      [dpr, 0, 0, dpr, ox, oy],
      gridToScreen(cam, cell.w, cell.h),
    )
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.beginPath()
    ctx.rect(ox, oy, w, h)
    ctx.clip()
    ctx.fillStyle = cell.layers.length ? LOOK.paper : LOOK.empty
    ctx.fillRect(ox, oy, w, h)
    const corners = [
      { x: ox, y: oy },
      { x: ox + w, y: oy },
      { x: ox + w, y: oy + h },
      { x: ox, y: oy + h },
    ]
    for (const [i, layer] of cell.layers.entries()) {
      const view = layer.clip.view
      const pageToDevice = pageToScreen(layer.clip, toDevice)
      if (!view || !pageToDevice) continue
      const back = invertAffine(pageToDevice)
      const visible = boundsOf(corners.map((p) => applyAffine(back, p)))
      const t = layer.clip.transform!
      ctx.save()
      ctx.globalAlpha = layer.alpha
      // The view's box only: the rest of its sheet is not the view.
      ctx.setTransform(...pageToDevice)
      ctx.beginPath()
      ctx.rect(
        view.boxMm.minX,
        view.boxMm.minY,
        view.boxMm.maxX - view.boxMm.minX,
        view.boxMm.maxY - view.boxMm.minY,
      )
      ctx.clip()
      tiles.drawClip(ctx, {
        clipId: `${cell.id}|${i}|${view.documentId}|${view.viewId}`,
        documentId: view.documentId,
        pageId: view.pageId,
        bounds: boxOf(view.boxMm),
        visible,
        toDevice: pageToDevice,
        devicePxPerMm: cam.pxPerMm * Math.hypot(t[0], t[1]) * dpr,
        markups: layer.markups,
      })
      ctx.restore()
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const polygon = stack.area.polygon.map((p) => applyAffine(toDevice, p))
    if (cell.layers.length) {
      // Outside the area faded; its outline over the page.
      ctx.beginPath()
      ctx.rect(ox, oy, w, h)
      ctx.moveTo(polygon[0].x, polygon[0].y)
      for (const p of polygon.slice(1)) ctx.lineTo(p.x, p.y)
      ctx.closePath()
      ctx.fillStyle = LOOK.veil
      ctx.fill('evenodd')
    }
    ctx.beginPath()
    ctx.moveTo(polygon[0].x, polygon[0].y)
    for (const p of polygon.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.strokeStyle = LOOK.outline
    ctx.lineWidth = 1.5 * dpr
    ctx.stroke()
    // The gridlines, and their bubbles where they leave the cell.
    const toGrid = invertAffine(toDevice)
    const seen = boundsOf(corners.map((p) => applyAffine(toGrid, p)))
    const r = LAYOUT.bubbleRadiusPx * dpr
    const inner = {
      x: seen.x + r / (cam.pxPerMm * dpr),
      y: seen.y + r / (cam.pxPerMm * dpr),
      width: Math.max(0, seen.width - (2 * r) / (cam.pxPerMm * dpr)),
      height: Math.max(0, seen.height - (2 * r) / (cam.pxPerMm * dpr)),
    }
    const bubbles = gridBubbles(grid, inner)
    ctx.setLineDash([4 * dpr, 4 * dpr])
    ctx.strokeStyle = LOOK.gridline
    ctx.lineWidth = dpr
    for (let i = 0; i + 1 < bubbles.length; i += 2) {
      const a = applyAffine(toDevice, bubbles[i].at)
      const b = applyAffine(toDevice, bubbles[i + 1].at)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.font = `${10 * dpr}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const bubble of bubbles) {
      const at = applyAffine(toDevice, bubble.at)
      ctx.beginPath()
      ctx.arc(at.x, at.y, r, 0, Math.PI * 2)
      ctx.fillStyle = LOOK.paper
      ctx.fill()
      ctx.strokeStyle = LOOK.bubble
      ctx.stroke()
      ctx.fillStyle = LOOK.bubble
      ctx.fillText(bubble.name, at.x, at.y)
    }
    ctx.restore()
  }
  tiles.endFrame()
}

/**
 * A canvas the size of its scrolling `host`'s viewport painting `cells` (content px), again when
 * the tiles arrive, the host scrolls or `deps` change; drags pan and ⌘/Ctrl + wheel zooms the
 * camera of the cell under the pointer (`onCamera`).
 */
function useCellCanvas(input: {
  host: React.RefObject<HTMLDivElement | null>
  canvas: React.RefObject<HTMLCanvasElement | null>
  cells: readonly CellPaint[]
  camera: (cell: CellPaint) => StackCamera
  onCamera: (cell: CellPaint, next: StackCamera) => void
  stack: LevelStack
  grid: GridLines | null
  tiles: ClipTileLayer
  drawVersion: number
}) {
  const latest = useRef(input)
  latest.current = input
  const frame = useRef(0)
  const tile = useTileWindow()
  const paint = () => {
    const win = tile.window
    win.cancelAnimationFrame(frame.current)
    frame.current = win.requestAnimationFrame(() => {
      const { host, canvas, cells, camera, stack, grid, tiles } = latest.current
      if (!host.current || !canvas.current) return
      const dpr = win.devicePixelRatio || 1
      const w = Math.max(1, Math.round(host.current.clientWidth * dpr))
      const h = Math.max(1, Math.round(host.current.clientHeight * dpr))
      if (canvas.current.width !== w) canvas.current.width = w
      if (canvas.current.height !== h) canvas.current.height = h
      paintCells(canvas.current, cells, camera, stack, grid, tiles, {
        x: host.current.scrollLeft,
        y: host.current.scrollTop,
      })
    })
  }
  useEffect(() => input.tiles.subscribe(paint), [input.tiles])
  useEffect(() => () => tile.window.cancelAnimationFrame(frame.current), [tile])
  useLayoutEffect(paint)
  useEffect(() => {
    const host = input.host.current
    if (!host) return
    const resize = new (ownerWindow(host).ResizeObserver)(paint)
    resize.observe(host)
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const hit = cellAt(event)
      if (!hit) return
      event.preventDefault()
      const { camera, onCamera } = latest.current
      onCamera(
        hit.cell,
        zoomStackCamera(
          camera(hit.cell),
          Math.exp(-event.deltaY * 0.002),
          hit.at,
          hit.cell.w,
          hit.cell.h,
        ),
      )
    }
    host.addEventListener('scroll', paint)
    host.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      host.removeEventListener('scroll', paint)
      host.removeEventListener('wheel', wheel)
    }
  }, [input.host])
  /** The cell under a pointer and the point in it, cell px. */
  const cellAt = (event: { clientX: number; clientY: number }) => {
    const host = latest.current.host.current
    if (!host) return null
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left + host.scrollLeft
    const y = event.clientY - rect.top + host.scrollTop
    const cell = latest.current.cells.find(
      (each) => x >= each.x && x <= each.x + each.w && y >= each.y && y <= each.y + each.h,
    )
    return cell ? { cell, at: { x: x - cell.x, y: y - cell.y } } : null
  }
  const drag = useRef<{ cell: CellPaint; x: number; y: number; id: number } | null>(null)
  return {
    onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
      const hit = cellAt(event)
      if (!hit || event.button !== 0) return
      drag.current = { cell: hit.cell, x: event.clientX, y: event.clientY, id: event.pointerId }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
      const held = drag.current
      if (!held || held.id !== event.pointerId) return
      const { camera, onCamera } = latest.current
      onCamera(
        held.cell,
        panStackCamera(camera(held.cell), event.clientX - held.x, event.clientY - held.y),
      )
      held.x = event.clientX
      held.y = event.clientY
    },
    onPointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
      if (drag.current?.id === event.pointerId) drag.current = null
    },
  }
}

/** Measures `ref`'s width and height (CSS px), again on resize. */
function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () =>
      setSize((last) =>
        last.width === element.clientWidth && last.height === element.clientHeight
          ? last
          : { width: element.clientWidth, height: element.clientHeight },
      )
    read()
    const observer = new (ownerWindow(element).ResizeObserver)(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

const residualText = (clip: AreaClip) =>
  clip.residualMm === null ? '' : ` · ${Math.round(clip.residualMm)} mm`

const clipCaption = (clip: AreaClip) =>
  clip.view
    ? `${clip.view.sheetNumber ?? clip.view.title ?? 'View'}${residualText(clip)}${clip.status === 'aligned' && clip.coverage < LEVEL_STACK.coverShare ? ` · ${Math.round(clip.coverage * 100)} %` : ''}`
    : ''

// ── The stack ────────────────────────────────────────────────────────────────────────────────

function StackGrid(props: {
  stack: LevelStack
  grid: GridLines | null
  tiles: ClipTileLayer
  drawVersion: number
  aspects: ReturnType<typeof aspectListFor>
  onRowAspect(levelId: string, aspect: string): void
  onChoose(key: string, view: string): void
  onPickFit(view: ViewRef): void
  /** The visual diff's clouds on a cell. */
  cloudsOf?(clip: AreaLevelClip): AreaCloud[]
}) {
  const { stack } = props
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const size = useSize(host)
  const columns = Math.max(1, stack.disciplines.length)
  const ratio = stack.boundsMm.height / Math.max(1, stack.boundsMm.width)
  const free = size.width - LAYOUT.rowHeaderPx - LAYOUT.gapPx * (columns + 1)
  const cellW = Math.round(Math.min(LAYOUT.maxCellPx, Math.max(LAYOUT.minCellPx, free / columns)))
  const cellH = Math.round(
    Math.min(LAYOUT.maxCellPx, Math.max(LAYOUT.minCellPx * 0.6, cellW * ratio)),
  )
  // One camera for every cell; Fit (and a new area or cell size) shows the area whole.
  const fitted = useMemo(
    () => fitStackCamera(stack.boundsMm, cellW, cellH),
    [stack.boundsMm, cellW, cellH],
  )
  const [camera, setCamera] = useState<StackCamera | null>(null)
  useEffect(() => setCamera(null), [stack.area.id, stack.area.polygon, cellW, cellH])
  const cells: CellPaint[] = useMemo(
    () =>
      stack.rows.flatMap((row, r) =>
        stack.disciplines.map((discipline, c) => {
          const clip = row.cells[discipline]
          return {
            id: `${row.level.id}|${discipline}`,
            x: LAYOUT.rowHeaderPx + LAYOUT.gapPx + c * (cellW + LAYOUT.gapPx),
            y: LAYOUT.columnHeaderPx + LAYOUT.gapPx + r * (cellH + LAYOUT.gapPx),
            w: cellW,
            h: cellH,
            layers:
              clip?.status === 'aligned' && clip.regionMm
                ? [{ clip, alpha: 1, markups: true }]
                : [],
          }
        }),
      ),
    [stack, cellW, cellH],
  )
  const handlers = useCellCanvas({
    host,
    canvas,
    cells,
    camera: () => camera ?? fitted,
    onCamera: (_, next) => setCamera(next),
    stack,
    grid: props.grid,
    tiles: props.tiles,
    drawVersion: props.drawVersion,
  })
  const contentHeight =
    LAYOUT.columnHeaderPx + LAYOUT.gapPx + stack.rows.length * (cellH + LAYOUT.gapPx)
  const contentWidth = LAYOUT.rowHeaderPx + LAYOUT.gapPx + columns * (cellW + LAYOUT.gapPx)
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={host} className="absolute inset-0 overflow-auto" data-testid="level-stack-grid">
        <div className="relative" style={{ width: contentWidth, height: contentHeight }}>
          <canvas
            ref={canvas}
            className="sticky top-0 left-0 block touch-none"
            style={{ width: size.width, height: size.height, marginBottom: -size.height }}
            {...handlers}
          />
          {stack.disciplines.map((discipline, c) => (
            <div
              key={discipline}
              className="pointer-events-none absolute text-xs font-medium"
              style={{
                left: LAYOUT.rowHeaderPx + LAYOUT.gapPx + c * (cellW + LAYOUT.gapPx),
                top: 4,
                width: cellW,
              }}
            >
              {SET_DISCIPLINE_LABELS[discipline]}
            </div>
          ))}
          {stack.rows.map((row, r) => {
            const top = LAYOUT.columnHeaderPx + LAYOUT.gapPx + r * (cellH + LAYOUT.gapPx)
            return (
              <div key={row.level.id}>
                <div
                  className="absolute flex flex-col gap-1 px-2 text-xs"
                  style={{ left: 0, top, width: LAYOUT.rowHeaderPx }}
                >
                  <span className="font-medium">{row.level.name}</span>
                  {row.aspects.length > 1 && (
                    <Select
                      value={row.aspect}
                      onValueChange={(value) => props.onRowAspect(row.level.id, value)}
                    >
                      <SelectTrigger size="xs" aria-label={`Aspect of ${row.level.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {row.aspects.map((id) => (
                          <SelectItem key={id} value={id}>
                            {aspectName(id, props.aspects)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
                {stack.disciplines.map((discipline, c) => {
                  const clip = row.cells[discipline]
                  if (!clip) return null
                  const [levelClip] = levelClipsOf([clip])
                  const clouds = levelClip && props.cloudsOf ? props.cloudsOf(levelClip) : []
                  const toScreen =
                    clouds.length > 0
                      ? pageToScreen(clip, gridToScreen(camera ?? fitted, cellW, cellH))
                      : null
                  return (
                    <CellOverlay
                      key={discipline}
                      clip={clip}
                      left={LAYOUT.rowHeaderPx + LAYOUT.gapPx + c * (cellW + LAYOUT.gapPx)}
                      top={top}
                      width={cellW}
                      height={cellH}
                      onChoose={(view) =>
                        props.onChoose(cellKey(clip.level.id, clip.discipline), view)
                      }
                      onPickFit={props.onPickFit}
                      clouds={
                        toScreen && (
                          <AreaCloudsLayer
                            clouds={clouds}
                            toScreen={(p) => applyAffine(toScreen, p)}
                            width={cellW}
                            height={cellH}
                          />
                        )
                      }
                    />
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      <Button
        size="xs"
        className="absolute right-3 bottom-3"
        onClick={() => setCamera(null)}
        title="Show the whole area in every cell"
      >
        Fit
      </Button>
    </div>
  )
}

/** A cell's caption, its other views, and Pick fit… or why it is empty. */
function CellOverlay(props: {
  clip: AreaClip
  left: number
  top: number
  width: number
  height: number
  onChoose(view: string): void
  onPickFit(view: ViewRef): void
  /** The cell's clouds, drawn under its caption. */
  clouds?: ReactNode
}) {
  const { clip } = props
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: props.left, top: props.top, width: props.width, height: props.height }}
      data-testid="level-stack-cell"
      data-status={clip.status}
      title={clip.reason}
    >
      {props.clouds}
      <div className="pointer-events-auto absolute top-1 left-1 flex items-center gap-1">
        {clip.view && (
          <span
            className={cn(
              'rounded bg-background/85 px-1 text-[11px]',
              clip.fitQuality === 'poor' && 'text-destructive',
            )}
          >
            {clipCaption(clip)}
          </span>
        )}
        {clip.others.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label="Other views">
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {clip.others.map((other) => (
                <DropdownMenuItem
                  key={`${other.documentId}|${other.viewId}`}
                  onSelect={() => props.onChoose(`${other.documentId}|${other.viewId}`)}
                >
                  {[other.sheetNumber, other.title].filter(Boolean).join(' · ') || other.viewId}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {clip.status !== 'aligned' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-xs">
          <span className="muted">
            {clip.status === 'unaligned'
              ? `${clip.view?.sheetNumber ?? 'Its plan'} is not fitted.`
              : clip.reason}
          </span>
          {clip.status === 'unaligned' && clip.view && (
            <Button
              size="xs"
              className="pointer-events-auto"
              data-testid="level-stack-pick-fit"
              onClick={() =>
                props.onPickFit({ documentId: clip.view!.documentId, viewId: clip.view!.viewId })
              }
            >
              Pick fit…
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ── Scrub ────────────────────────────────────────────────────────────────────────────────────

function Scrub(props: {
  stack: LevelStack
  grid: GridLines | null
  tiles: ClipTileLayer
  drawVersion: number
}) {
  const { stack } = props
  const [discipline, setDiscipline] = useState<SetDiscipline>(
    () =>
      stack.disciplines.find((each) => scrubClips(stack, each).length > 0) ??
      stack.disciplines[0] ??
      'other',
  )
  const clips = useMemo(() => scrubClips(stack, discipline), [stack, discipline])
  const [index, setIndex] = useState(0)
  const [overlay, setOverlay] = useState<Overlay>('plain')
  const [flip, setFlip] = useState(false)
  useEffect(() => setIndex((last) => Math.min(last, Math.max(0, clips.length - 1))), [clips])
  useEffect(() => {
    if (overlay !== 'flicker') return
    const timer = setInterval(() => setFlip((last) => !last), LEVEL_STACK.flickerMs)
    return () => clearInterval(timer)
  }, [overlay])
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const size = useSize(host)
  const fitted = useMemo(
    () => fitStackCamera(stack.boundsMm, size.width, size.height),
    [stack.boundsMm, size.width, size.height],
  )
  const [camera, setCamera] = useState<StackCamera | null>(null)
  useEffect(() => setCamera(null), [stack.area.id, stack.area.polygon, size.width, size.height])
  const at = Math.min(index, clips.length - 1)
  const layers =
    at < 0
      ? []
      : overlay === 'flicker'
        ? [{ clip: clips[flip && at > 0 ? at - 1 : at], alpha: 1 }]
        : scrubLayers(clips, at, overlay)
  const cells: CellPaint[] = [
    {
      id: 'scrub',
      x: 0,
      y: 0,
      w: size.width,
      h: size.height,
      layers: layers.map((layer, i) => ({ ...layer, markups: i === layers.length - 1 })),
    },
  ]
  const handlers = useCellCanvas({
    host,
    canvas,
    cells,
    camera: () => camera ?? fitted,
    onCamera: (_, next) => setCamera(next),
    stack,
    grid: props.grid,
    tiles: props.tiles,
    drawVersion: props.drawVersion,
  })
  const step = (by: number) =>
    setIndex((last) => Math.min(clips.length - 1, Math.max(0, last + by)))
  const shown = at >= 0 ? clips[overlay === 'flicker' && flip && at > 0 ? at - 1 : at] : null
  return (
    <div
      className="flex min-h-0 flex-1 flex-col outline-none"
      // ↑/↓ step through the levels with the area fixed on screen.
      tabIndex={0}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          step(1)
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          step(-1)
        }
      }}
      data-testid="level-stack-scrub"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3">
        <Select value={discipline} onValueChange={(value) => setDiscipline(value as SetDiscipline)}>
          <SelectTrigger size="xs" aria-label="Discipline" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {stack.disciplines.map((each) => (
              <SelectItem key={each} value={each}>
                {SET_DISCIPLINE_LABELS[each]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <RadioTab
          size="sm"
          value={overlay}
          onValueChange={(value) => setOverlay(value as Overlay)}
          aria-label="Compare with the level below"
        >
          <RadioTabItem value="plain">Plain</RadioTabItem>
          <RadioTabItem value="ghost" tooltip="The level below, faded under it">
            Ghost
          </RadioTabItem>
          <RadioTabItem value="onion" tooltip="Several levels below, fading">
            Onion
          </RadioTabItem>
          <RadioTabItem value="flicker" tooltip="The level and the one below in turn">
            Flicker
          </RadioTabItem>
        </RadioTab>
        <Slider
          aria-label="Level"
          min={0}
          max={Math.max(0, clips.length - 1)}
          step={1}
          value={Math.max(0, at)}
          disabled={clips.length < 2}
          fraction={clips.length > 1 ? Math.max(0, at) / (clips.length - 1) : 0}
          bubble={shown?.level.name}
          onChange={(event) => setIndex(Number(event.target.value))}
        />
        <span className="w-40 truncate text-xs font-medium" data-testid="level-stack-scrub-level">
          {shown ? `${shown.level.name} · ${clipCaption(shown)}` : 'No fitted plan'}
        </span>
        <Button size="xs" onClick={() => setCamera(null)}>
          Fit
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0 overflow-hidden">
          <canvas
            ref={canvas}
            className="block touch-none"
            style={{ width: size.width, height: size.height }}
            {...handlers}
          />
        </div>
        {!clips.length && (
          <div className="muted absolute inset-0 flex items-center justify-center text-sm">
            No level of this discipline shows the area on a fitted plan.
          </div>
        )}
        <span className="muted absolute bottom-2 left-3 text-xs">
          ↑/↓ step through the levels · drag pans · ⌘/Ctrl + wheel zooms
        </span>
      </div>
    </div>
  )
}
