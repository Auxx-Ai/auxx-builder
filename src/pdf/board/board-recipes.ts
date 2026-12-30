/**
 * Board types and their starting recipes. A type is what a new board starts with; nothing it adds
 * restricts what can be added later.
 *
 * - **Floor**: a level's plan sheet, the whole page without its title block (`floorRecipe`).
 * - **Pour**: a zone of a zone set; the plan clipped to the zone grown by a margin, as Clip plan
 *   does (`pourRecipe`); New boards from zone set makes one per zone (`pourRecipesOfZoneSet`).
 * - **Element**: a drawing-index element by its mark: a plan clip around its first occurrence
 *   (the view holding it, cut to a context window) and its schedule row as a clip where a schedule
 *   lists it (`elementRecipe`); or a region drawn on a plan (`regionElementRecipe`).
 * - **Free**: empty.
 *
 * Pure: the caller reads the PDFs and the drawing index. Page mm; the first clip is centred on the
 * board's origin, the schedule row's clips right of it.
 */
import { zoneChoiceIn, zoneFirstChoice, zoneGivesChoice } from '../takeoff/zone-choices'
import { pageRegionWithoutTitleBlock, regionBounds } from '../../board/geometry'
import type {
  BoardBox,
  BoardClipSource,
  BoardItem,
  BoardRegion,
  BoardSubject,
  BoardType,
} from '../../board/model'
import type { PdfBox } from '../../integrations/pdf'
import type { DocumentIndex, IndexedSheet, IndexedView } from '../drawing-index/index-view'
import type { DrawingElement } from '../drawing-index/elements'
import type { PdfDocument, PdfPage } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import { CLIP_PLAN, zoneClipRegion } from './clip-plan'
import { BOARD_DROP_SPACING_MM, clipOf } from './edits'

/** The types as the New board dialog and the board's header name them. */
export const BOARD_TYPE_LABELS: Readonly<Record<BoardType, string>> = Object.freeze({
  floor: 'Floor',
  pour: 'Pour',
  element: 'Element',
  free: 'Free',
  'level-stack': 'Level stack',
})

export const BOARD_TYPE_DESCRIPTIONS: Readonly<Record<BoardType, string>> = Object.freeze({
  floor: "A level's plan sheet, without its title block.",
  pour: 'A zone of a zone set (a pour): the plan clipped to the zone with a margin.',
  element:
    'A hard item (a core wall, a ramp, a column): picked by its mark, or drawn as a region on a plan.',
  free: 'An empty board.',
  'level-stack':
    'A project area clipped from each level and discipline at one scale (the level stack’s Save as board).',
})

/** Adjustable constants of the recipes. */
export const BOARD_RECIPES = Object.freeze({
  /** Pour: the margin around the zone, page mm (Clip plan's). */
  pourMarginMm: CLIP_PLAN.defaultMarginMm,
  /** Element: half the side of the window around its occurrence, page mm (at least). */
  elementContextMm: 60,
  /** Element: the margin around the tagged shape, page mm. */
  elementMarginMm: 15,
  /** Element: a schedule row's band grows by this share of a row's height above and below. */
  scheduleRowSlack: 0.1,
})

/** A new board's content: its name, type, subject and first items. */
export interface BoardRecipe {
  name: string
  type: BoardType
  subject?: BoardSubject
  items: BoardItem[]
}

/** What a board is about, in a few words, or null. */
export function boardSubjectLabel(subject: BoardSubject | undefined): string | null {
  if (!subject) return null
  switch (subject.kind) {
    case 'level':
      return subject.name || null
    case 'zone':
      return subject.name || null
    case 'element':
      return subject.mark
    case 'region':
      return subject.name ?? 'Region'
    case 'area':
      return subject.name || null
  }
}

/** A subject renamed (level, zone and region names; an element's mark stays). */
export function renamedSubject(subject: BoardSubject, name: string): BoardSubject {
  const trimmed = name.trim()
  if (!trimmed) return subject
  if (subject.kind === 'element') return subject
  return { ...subject, name: trimmed }
}

const boxOf = (box: PdfBox): BoardBox => ({
  x: box.minX,
  y: box.minY,
  width: box.maxX - box.minX,
  height: box.maxY - box.minY,
})

/** A level's name as a sheet suggests it: a view's level, else the sheet's title. */
export function levelNameOfSheet(
  sheet: { title: string | null; views: readonly { level: string | null }[] | null } | null,
): string {
  const level = sheet?.views?.find((view) => view.level)?.level
  return (level ?? sheet?.title ?? '').trim()
}

/** Floor (DB15): the whole plan page without its title block. */
export function floorRecipe(input: {
  documentId: string
  page: Pick<PdfPage, 'id' | 'label' | 'widthMm' | 'heightMm'>
  titleBlock: BoardBox | null
  level: string
}): BoardRecipe {
  const level = input.level.trim() || input.page.label
  const source: BoardClipSource = {
    documentId: input.documentId,
    pageId: input.page.id,
    region: pageRegionWithoutTitleBlock(input.page, input.titleBlock),
  }
  return {
    name: level,
    type: 'floor',
    subject: { kind: 'level', name: level, documentId: input.documentId, pageId: input.page.id },
    items: [clipOf({ source, name: `${level} plan`, at: { x: 0, y: 0 } })],
  }
}

/**
 * Pour (DB15): the plan clipped to a zone grown by `marginMm`; or why it cannot be made. The clip
 * and the subject name the zone's page by `documentOf` (a project's sheet file), else by
 * `documentId`.
 */
export function pourRecipe(input: {
  documentId: string
  document: Pick<PdfDocument, 'pages' | 'pageVersions' | 'records'>
  zoneId: string
  /**
   * The choice field the board follows the zone by (its value names the board, saved as
   * `zoneSetId`); absent: the zone's first choice field in list order.
   */
  zoneSetId?: string
  marginMm?: number
  documentOf?: (pageId: string) => string
}): BoardRecipe | string {
  const zone = input.document.records.markups.find(
    (markup) => markup.id === input.zoneId && markup.kind === 'zone',
  )
  if (!zone || zone.kind !== 'zone') return 'The zone is no longer in this PDF.'
  // A zone gives several fields' values (F12): the board follows it by one choice field.
  const first = zoneFirstChoice(input.document, zone)
  const setId = input.zoneSetId ?? first?.fieldId ?? ''
  const name = zoneChoiceIn(zone, setId) ?? first?.value ?? zone.subject
  const page = findPdfPage(input.document as PdfDocument, zone.pageId)
  if (!page) return `The page of ${name} is gone.`
  const region = zoneClipRegion(zone, input.marginMm ?? BOARD_RECIPES.pourMarginMm, page)
  if (!region) return `${name} is not on its page.`
  const documentId = input.documentOf?.(page.id) ?? input.documentId
  const source: BoardClipSource = { documentId, pageId: page.id, region }
  return {
    name,
    type: 'pour',
    subject: {
      kind: 'zone',
      documentId,
      zoneSetId: setId,
      zoneId: zone.id,
      name,
    },
    items: [clipOf({ source, name: `${name} plan`, at: { x: 0, y: 0 } })],
  }
}

/**
 * New boards from zones: one Pour recipe per zone giving choice field `zoneSetId` (F12), and the
 * zones skipped.
 */
export function pourRecipesOfZoneSet(input: {
  documentId: string
  document: Pick<PdfDocument, 'pages' | 'pageVersions' | 'records'>
  zoneSetId: string
  marginMm?: number
  documentOf?: (pageId: string) => string
}): { recipes: BoardRecipe[]; skipped: string[] } {
  const recipes: BoardRecipe[] = []
  const skipped: string[] = []
  for (const markup of input.document.records.markups) {
    if (markup.kind !== 'zone' || !zoneGivesChoice(markup, input.zoneSetId)) continue
    const recipe = pourRecipe({ ...input, zoneId: markup.id })
    if (typeof recipe === 'string') skipped.push(recipe)
    else recipes.push(recipe)
  }
  return { recipes, skipped }
}

/** The smallest view of `sheet` holding `p`, the whole-sheet view last. */
function viewHolding(
  sheet: IndexedSheet | undefined,
  p: { x: number; y: number },
): IndexedView | null {
  let best: IndexedView | null = null
  let bestArea = Infinity
  for (const view of sheet?.views ?? []) {
    const box = view.boxMm
    if (p.x < box.minX || p.x > box.maxX || p.y < box.minY || p.y > box.maxY) continue
    const area = (box.maxX - box.minX) * (box.maxY - box.minY)
    if (area < bestArea) {
      best = view
      bestArea = area
    }
  }
  return best
}

/**
 * The plan window around an element's occurrence: a square of at least `elementContextMm` each side
 * of it (larger to take its tagged shape with a margin), cut to the view holding it and to the page
 * without its title block. Page mm.
 */
export function elementContextRegion(input: {
  at: { x: number; y: number }
  shape?: PdfBox | null
  view?: PdfBox | null
  page: { widthMm: number; heightMm: number }
  titleBlock?: PdfBox | null
}): BoardRegion {
  const half = BOARD_RECIPES.elementContextMm
  const margin = BOARD_RECIPES.elementMarginMm
  let minX = input.at.x - half
  let maxX = input.at.x + half
  let minY = input.at.y - half
  let maxY = input.at.y + half
  if (input.shape) {
    minX = Math.min(minX, input.shape.minX - margin)
    maxX = Math.max(maxX, input.shape.maxX + margin)
    minY = Math.min(minY, input.shape.minY - margin)
    maxY = Math.max(maxY, input.shape.maxY + margin)
  }
  const limits = [
    { minX: 0, minY: 0, maxX: input.page.widthMm, maxY: input.page.heightMm },
    ...(input.view ? [input.view] : []),
  ]
  for (const limit of limits) {
    minX = Math.max(minX, limit.minX)
    minY = Math.max(minY, limit.minY)
    maxX = Math.min(maxX, limit.maxX)
    maxY = Math.min(maxY, limit.maxY)
  }
  // Off the title block: the side away from it is kept.
  const block = input.titleBlock
  if (
    block &&
    minX < block.maxX &&
    maxX > block.minX &&
    minY < block.maxY &&
    maxY > block.minY &&
    !(
      input.at.x >= block.minX &&
      input.at.x <= block.maxX &&
      input.at.y >= block.minY &&
      input.at.y <= block.maxY
    )
  ) {
    if (input.at.x < block.minX) maxX = Math.min(maxX, block.minX)
    else if (input.at.x > block.maxX) minX = Math.max(minX, block.maxX)
    else if (input.at.y < block.minY) maxY = Math.min(maxY, block.minY)
    else minY = Math.max(minY, block.maxY)
  }
  if (maxX - minX < 1 || maxY - minY < 1) {
    minX = Math.max(0, input.at.x - 1)
    minY = Math.max(0, input.at.y - 1)
    maxX = minX + 2
    maxY = minY + 2
  }
  return { kind: 'box', box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } }
}

/**
 * The band of row `rowIndex` of a table (its rows counted from the top, header rows included),
 * and the header's band (row 0) when the row is not the header. The index reads no row lines, so
 * rows are taken as equally high; each band grows by `scheduleRowSlack` of a row.
 */
export function scheduleRowRegions(
  table: { boxMm: PdfBox; rows: readonly unknown[] },
  rowIndex: number,
): { row: BoardRegion; header: BoardRegion | null } | null {
  const count = table.rows.length
  if (!count || rowIndex < 0 || rowIndex >= count) return null
  const box = table.boxMm
  const height = (box.maxY - box.minY) / count
  const slack = height * BOARD_RECIPES.scheduleRowSlack
  const band = (index: number): BoardRegion => {
    const top = Math.min(box.maxY, box.maxY - index * height + slack)
    const bottom = Math.max(box.minY, box.maxY - (index + 1) * height - slack)
    return {
      kind: 'box',
      box: { x: box.minX, y: bottom, width: box.maxX - box.minX, height: top - bottom },
    }
  }
  return { row: band(rowIndex), header: rowIndex > 0 ? band(0) : null }
}

/** What the Element recipe reads: the PDFs and their stored drawing index. */
export interface ElementRecipeReading {
  document(documentId: string): Pick<PdfDocument, 'pages' | 'pageVersions'> | null
  index(documentId: string): Pick<DocumentIndex, 'sheets' | 'tables'> | null
}

/** Element (DB15) of a drawing-index element; or why it cannot be made. */
export function elementRecipe(input: {
  element: Pick<DrawingElement, 'key' | 'mark' | 'schedule' | 'occurrences'>
  reading: ElementRecipeReading
}): BoardRecipe | string {
  const { element, reading } = input
  const items: BoardItem[] = []
  let documentId: string | undefined
  let right = 0
  let top = 0
  // The plan around its first occurrence on a page still there.
  for (const occurrence of element.occurrences) {
    const document = reading.document(occurrence.documentId)
    const page = document ? findPdfPage(document as PdfDocument, occurrence.pageId) : null
    if (!page) continue
    const sheet = reading
      .index(occurrence.documentId)
      ?.sheets?.find((item) => item.pageId === page.id)
    const view = viewHolding(sheet, occurrence.atMm)
    const region = elementContextRegion({
      at: occurrence.atMm,
      shape: occurrence.shape?.boxMm ?? null,
      view: view?.boxMm ?? null,
      page,
      titleBlock: sheet?.titleBlockMm ?? null,
    })
    const label = sheet?.sheetNumber ?? page.label
    const clip = clipOf({
      source: { documentId: occurrence.documentId, pageId: page.id, region },
      name: `${element.mark} · ${label}`,
      at: { x: 0, y: 0 },
    })
    items.push(clip)
    documentId = occurrence.documentId
    const box = regionBounds(region)
    right = box.width / 2
    top = box.height / 2
    break
  }
  // Its schedule row (and the schedule's header above it), right of the plan.
  const schedule = element.schedule
  if (schedule?.row) {
    const table = reading
      .index(schedule.documentId)
      ?.tables.find((item) => item.entryId === schedule.tableEntryId)
    const document = reading.document(schedule.documentId)
    const page = document ? findPdfPage(document as PdfDocument, schedule.pageId) : null
    const bands = table && page ? scheduleRowRegions(table, schedule.row.index) : null
    if (bands) {
      const title = schedule.title?.trim() || 'Schedule'
      const rowBox = regionBounds(bands.row)
      const headerBox = bands.header ? regionBounds(bands.header) : null
      const x = (items.length ? right + BOARD_DROP_SPACING_MM : 0) + rowBox.width / 2
      const headerHeight = headerBox?.height ?? 0
      const anchorTop = items.length ? top : 0
      if (bands.header)
        items.push(
          clipOf({
            source: {
              documentId: schedule.documentId,
              pageId: schedule.pageId,
              region: bands.header,
            },
            name: title,
            at: { x, y: anchorTop - headerHeight / 2 },
          }),
        )
      items.push(
        clipOf({
          source: { documentId: schedule.documentId, pageId: schedule.pageId, region: bands.row },
          name: `${title} · ${element.mark}`,
          at: { x, y: anchorTop - headerHeight - rowBox.height / 2 },
        }),
      )
      documentId ??= schedule.documentId
    }
  }
  if (!items.length) return `${element.mark} has no occurrence or schedule row on a page.`
  return {
    name: element.mark,
    type: 'element',
    subject: {
      kind: 'element',
      mark: element.mark,
      elementId: element.key,
      ...(documentId ? { documentId } : {}),
    },
    items,
  }
}

/** Element (DB15) of a region drawn on a plan. */
export function regionElementRecipe(input: {
  documentId: string
  pageId: string
  region: BoardRegion
  name?: string
}): BoardRecipe {
  const name = input.name?.trim() || 'Element'
  return {
    name,
    type: 'element',
    subject: {
      kind: 'region',
      documentId: input.documentId,
      pageId: input.pageId,
      region: structuredClone(input.region),
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    },
    items: [
      clipOf({
        source: { documentId: input.documentId, pageId: input.pageId, region: input.region },
        name: `${name} plan`,
        at: { x: 0, y: 0 },
      }),
    ],
  }
}

/** Free (DB15): an empty board. */
export const freeRecipe = (name: string): BoardRecipe => ({ name, type: 'free', items: [] })

/** The title block box of a sheet as a board box, or null. */
export const titleBlockBoxOf = (sheet: Pick<IndexedSheet, 'titleBlockMm'> | null | undefined) =>
  sheet?.titleBlockMm ? boxOf(sheet.titleBlockMm) : null
