/**
 * Takeoff from the model: a design level's columns, slabs and walls (`AgentModelTakeoff`, read
 * through the port in `src/agent/core/model-takeoff.ts`) placed on the PDF page of a sheet link as
 * takeoff markups, so the PDF's conditions, zones, rules and Summary apply to them:
 *
 * - **Columns** become one-point counts of a sized-count condition per column type (Round with the
 *   diameter, Rectangular with width and length, turned as the column is), each with the column's
 *   real height: the condition takes the most common height of its columns and a column of another
 *   height its own Height (`overrides.quantities.heightMm`, SC4 and IL-74's path).
 * - **Slabs** become Area markups (outline and holes) of an area condition per floor type,
 *   Thickness the slab's thickness (Volume) and Height the clear height under it (ZR-1's Area
 *   Height).
 * - **Walls** become Linear markups along their centre line, of a Linear condition per wall type
 *   drawn as a band of the wall's thickness, Height the wall's (most common per type, else its own).
 *
 * Every markup carries its record in the text column **Model record** of the Markups List
 * ("Column 3 [design/record]"), the only saved field this needs (custom column values, saved since
 * PDF-3), so no saved format changes. A re-run on the same link updates the markups whose record
 * changed (geometry, condition, height, mark), leaves the others, and flags in the column **Model
 * check** the markups whose record is gone ("Record gone") or that repeat a record ("Duplicate");
 * a flag clears when its record is back. The conditions sit in a takeoff folder "Model takeoff"
 * and the markups on a layer of that name, found again by name. A page with no scale where the
 * markups go gets its page scale from the link's transform, in the design's units. Points off the
 * page are left out and counted. All of it is one mutation, one undo step.
 */
import { conditionSizes } from '../model/measurement-type'
import { conditionFieldDefault } from '../takeoff/field-values'
import { type SizeFieldKey, sizeFieldOf } from './field-refs'
import type { HistoryMutation } from '../../shell/history/document-history'
import type {
  AgentModelColumn,
  AgentModelElementBase,
  AgentModelPoint,
  AgentModelSlab,
  AgentModelTakeoff,
  AgentModelWall,
} from '../../agent/core/model-takeoff'
import type { SetSheetLink } from '../../persistence/set-findings'
import { setScaleMutation } from '../commands/calibrations'
import { addLayerMutation } from '../commands/layers'
import { addMarkupsMutation, setMarkupGeometriesMutation } from '../commands/markups'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  editConditionMutation,
  reassignConditionMutation,
} from '../commands/takeoff'
import { addCustomColumnMutation, editMarkupsListCustomCellMutation } from '../list/commands'
import { scaleAt } from '../measure/scale'
import { ratioScaleInput } from '../measure/scale-list'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { countGeometryKeepingItems } from '../model/count-geometry'
import { newPdfId, type PdfDocument, type PdfPage } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureCountGeometry, PdfMeasurementGeometryMap } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { MM_PER_POINT } from '../../units/paper'

/** The names the takeoff finds its own column, folder and layer by. */
export const MODEL_TAKEOFF_NAMES = Object.freeze({
  recordColumn: 'Model record',
  checkColumn: 'Model check',
  folder: 'Model takeoff',
  layer: 'Model takeoff',
  gone: 'Record gone',
  duplicate: 'Duplicate',
})

export const MODEL_TAKEOFF_KINDS = ['columns', 'slabs', 'walls'] as const
export type ModelTakeoffKind = (typeof MODEL_TAKEOFF_KINDS)[number]

const MARKUP_KIND = {
  columns: 'measure-count',
  slabs: 'measure-area',
  walls: 'measure-polylength',
} as const satisfies Record<ModelTakeoffKind, string>

type Kind = (typeof MARKUP_KIND)[ModelTakeoffKind]
type Geometry = PdfMeasurementGeometryMap[Kind]

/** What a run did, for the tool's result. */
export interface ModelTakeoffReport {
  conditions: { id: string; name: string; kind: ModelTakeoffKind; created: boolean }[]
  created: { markupId: string; recordId: string; name: string }[]
  updated: { markupId: string; recordId: string; name: string; changed: string[] }[]
  unchanged: number
  /** Markups whose record is no longer on the level (flagged "Record gone"). */
  gone: { markupId: string; record: string }[]
  /** Markups naming a record another markup already stands for (flagged "Duplicate"). */
  duplicates: { markupId: string; record: string }[]
  /** Locked markups that needed a change, left as they are. */
  locked: { markupId: string; record: string }[]
  /** Elements with a point off the page, left out. */
  offPage: { recordId: string; name: string }[]
  /** Columns whose height did not resolve: counted without a Height. */
  noHeight: { recordId: string; name: string }[]
  /** The page scale set from the link (the page had none where the markups go). */
  calibrated?: { ratio: number }
  notes: string[]
}

export interface ModelTakeoffPlan {
  /** Null when nothing changes. */
  mutate: HistoryMutation<PdfDocument> | null
  report: ModelTakeoffReport
  /** The ids of the markups that stand for the model's elements after the run. */
  markupIds: string[]
}

// ── Geometry ────────────────────────────────────────────────────────────────────────────────

const GRID = 0.01
const snap = (value: number) => Math.round(value / GRID) * GRID
const snapped = (p: AgentModelPoint) => ({ x: snap(p.x), y: snap(p.y) })

/** The map from design mm to page mm: the inverse of the link's transform, then points to mm. */
export function designToPage(transform: SetSheetLink['transform']) {
  const [a, b, c, d, e, f] = transform
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  const turnDeg = (Math.atan2(b, a) * 180) / Math.PI
  return {
    point: (p: AgentModelPoint): AgentModelPoint => {
      const x = p.x - e
      const y = p.y - f
      return {
        x: ((d * x - c * y) / det) * MM_PER_POINT,
        y: ((-b * x + a * y) / det) * MM_PER_POINT,
      }
    },
    /** A design turn (degrees counterclockwise) as a page turn. */
    turnDeg: (deg: number) => deg - turnDeg,
    /** Real mm per paper mm. */
    ratio: Math.hypot(a, b) / MM_PER_POINT,
  }
}

const sameNumber = (a: number | null | undefined, b: number | null | undefined) =>
  (a ?? null) === null || (b ?? null) === null
    ? (a ?? null) === (b ?? null)
    : Math.abs((a as number) - (b as number)) < 0.5

/** The most common value of `values` (to 1 mm), the first of a tie; null with none. */
function commonest(values: readonly (number | null)[]): number | null {
  const counts = new Map<number, { value: number; n: number }>()
  for (const value of values) {
    if (value === null) continue
    const key = Math.round(value)
    const entry = counts.get(key)
    if (entry) entry.n++
    else counts.set(key, { value, n: 1 })
  }
  let best: { value: number; n: number } | null = null
  for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry
  return best ? best.value : null
}

// ── Desired markups ─────────────────────────────────────────────────────────────────────────

interface Wanted {
  kind: ModelTakeoffKind
  element: AgentModelElementBase
  geometry: Geometry
  /** The element's Height (column height, clear height, wall height), mm; null with none. */
  heightMm: number | null
  /** The key of its condition (one per type and size). */
  conditionKey: string
  conditionName: string
  conditionValues: PdfMeasurementValuesPatch
}

const recordValue = (designId: string, element: AgentModelElementBase) =>
  `${element.mark ? `${element.mark} · ` : ''}${element.name} [${designId}/${element.id}]`

/** The design and record a Model record value names, or null. */
export function parseRecordValue(value: unknown): { designId: string; recordId: string } | null {
  if (typeof value !== 'string') return null
  const match = /\[([^[\]/]+)\/([^[\]]+)\]\s*$/.exec(value)
  return match ? { designId: match[1], recordId: match[2] } : null
}

function columnWanted(
  column: AgentModelColumn,
  map: NonNullable<ReturnType<typeof designToPage>>,
): Wanted {
  const at = snapped(map.point(column.at))
  const round = column.shape === 'round'
  const turn = ((((map.turnDeg(column.rotationDeg) % 360) + 360) % 360) * Math.PI) / 180
  const geometry = {
    points: [at],
    ...(round ? {} : { rotations: [turn >= 2 * Math.PI ? 0 : Number(turn.toFixed(9))] }),
    ...(column.mark ? { marks: [column.mark] } : {}),
  }
  const size = round
    ? `Ø${Math.round(column.widthMm)}`
    : `${Math.round(column.widthMm)}×${Math.round(column.depthMm)}`
  return {
    kind: 'columns',
    element: column,
    geometry,
    heightMm: column.heightMm,
    conditionKey: `columns:${column.typeId}:${column.shape}:${size}`,
    conditionName: column.typeName,
    conditionValues: round
      ? { countShape: 'round', countDiameterMm: column.widthMm }
      : { countShape: 'rectangular', countWidthMm: column.widthMm, countLengthMm: column.depthMm },
  }
}

function slabWanted(slab: AgentModelSlab, map: NonNullable<ReturnType<typeof designToPage>>) {
  return {
    kind: 'slabs' as const,
    element: slab,
    geometry: { loops: slab.loops.map((ring) => ring.map((p) => snapped(map.point(p)))) },
    heightMm: slab.clearHeightMm,
    conditionKey: `slabs:${slab.typeId}`,
    conditionName: slab.typeName,
    conditionValues: { quantities: { depthMm: slab.thicknessMm } },
  }
}

function wallWanted(wall: AgentModelWall, map: NonNullable<ReturnType<typeof designToPage>>) {
  return {
    kind: 'walls' as const,
    element: wall,
    geometry: { points: [snapped(map.point(wall.start)), snapped(map.point(wall.end))] },
    heightMm: wall.heightMm,
    conditionKey: `walls:${wall.typeId}`,
    conditionName: wall.typeName,
    conditionValues: {
      drawAs: 'band' as const,
      thicknessMm: wall.thicknessMm,
      justification: 'center' as const,
    },
  }
}

const geometryPoints = (geometry: Geometry): AgentModelPoint[] =>
  'loops' in geometry ? geometry.loops.flat() : geometry.points

const onPage = (page: PdfPage, points: readonly AgentModelPoint[]) =>
  points.every((p) => p.x >= 0 && p.y >= 0 && p.x <= page.widthMm && p.y <= page.heightMm)

/** What the model places of a saved geometry: an item's own values are not the model's. */
const placedGeometry = (geometry: object): object => {
  const {
    itemGroupIds: _ids,
    itemGroups: _groups,
    ...placed
  } = geometry as Partial<Pick<PdfMeasureCountGeometry, 'itemGroupIds' | 'itemGroups'>>
  return placed
}

/**
 * What a change writes over `current`: a count's items keep their groups while the points are still
 * one per item; a count hand-edited to another number of points loses them, as it loses its points.
 */
const writtenGeometry = (current: PdfMarkup, geometry: Geometry) =>
  current.kind === 'measure-count'
    ? countGeometryKeepingItems(geometry as PdfMeasureCountGeometry, current.geometry)
    : structuredClone(geometry)

/** A geometry as compared: points on the grid, absent fields left out. */
const geometryKey = (geometry: unknown): string =>
  JSON.stringify(geometry, (key, value) =>
    typeof value === 'number' && key !== 'rotations'
      ? Math.round(value / GRID)
      : key === 'bulge' && !value
        ? undefined
        : value,
  )

// ── The plan ────────────────────────────────────────────────────────────────────────────────

/** A condition of `kind` in `folderId` named `name`, if any. */
const conditionNamed = (
  document: PdfDocument,
  kind: Kind,
  name: string,
  folderId: string | null,
): PdfMeasurementType | undefined =>
  document.records.measurementTypes.find(
    (type) =>
      type.kind === kind &&
      (type.folderId ?? null) === folderId &&
      type.name.trim().toLowerCase() === name.trim().toLowerCase(),
  )

/**
 * A condition's size `key` (real mm; Waste in percent): its default of the field the fixed size
 * became (a constant), else what its `quantities` still hold; null: none.
 */
function conditionSize(
  document: PdfDocument,
  type: PdfMeasurementType,
  key: string,
): number | null {
  const field = key in SIZE_KEYS ? sizeFieldOf(document, key as SizeFieldKey) : undefined
  const given = field && conditionFieldDefault(document, type.id, field.id)
  if (given?.default.kind === 'constant' && typeof given.default.value === 'number')
    return given.default.value
  // Before the upgrade (no field list) a size is the condition's input default or quantity.
  const held = (conditionSizes(type) as Record<string, unknown>)[key]
  return typeof held === 'number' ? held : null
}

const SIZE_KEYS: Readonly<Record<SizeFieldKey, true>> = {
  depthMm: true,
  heightMm: true,
  deductMm: true,
  wastePercent: true,
}

/** Whether condition `type` already has every value of `values`. */
function hasValues(
  document: PdfDocument,
  type: PdfMeasurementType,
  values: PdfMeasurementValuesPatch,
): boolean {
  for (const [key, value] of Object.entries(values)) {
    if (key === 'quantities') {
      for (const [q, v] of Object.entries(value as Record<string, number>))
        if (!sameNumber(conditionSize(document, type, q), v)) return false
    } else {
      const own = (type as unknown as Record<string, unknown>)[key]
      if (typeof value === 'number' ? !sameNumber(own as number, value) : own !== value)
        return false
    }
  }
  return true
}

/**
 * The plan of a model takeoff of `model` onto the page of `link` in `document`: what to create,
 * update and flag, as one mutation, and its report. `author` and `now` stamp new markups.
 */
export function planModelTakeoff(
  document: PdfDocument,
  link: SetSheetLink,
  model: AgentModelTakeoff,
  options: { kinds: readonly ModelTakeoffKind[]; author: string; now: string },
): ModelTakeoffPlan | string {
  const page = document.pages.find((entry) => entry.id === link.pdf.pageId)
  if (!page)
    return 'The linked page is not a current page of the PDF (a slip sheet superseded it?). Register the sheet again (register_sheet).'
  const map = designToPage(link.transform)
  if (!map) return 'The sheet link’s transform cannot be inverted. Register the sheet again.'
  const kinds = new Set(options.kinds)
  const report: ModelTakeoffReport = {
    conditions: [],
    created: [],
    updated: [],
    unchanged: 0,
    gone: [],
    duplicates: [],
    locked: [],
    offPage: [],
    noHeight: [],
    notes: [],
  }

  // What the model asks for, on the page.
  const wanted: Wanted[] = []
  const all: Wanted[] = [
    ...(kinds.has('columns') ? model.columns.map((c) => columnWanted(c, map)) : []),
    ...(kinds.has('slabs') ? model.slabs.map((s) => slabWanted(s, map)) : []),
    ...(kinds.has('walls') ? model.walls.map((w) => wallWanted(w, map)) : []),
  ]
  for (const item of all) {
    if (!onPage(page, geometryPoints(item.geometry)))
      report.offPage.push({ recordId: item.element.id, name: item.element.name })
    else wanted.push(item)
    if (item.kind === 'columns' && item.heightMm === null)
      report.noHeight.push({ recordId: item.element.id, name: item.element.name })
  }

  // The column, folder and layer the takeoff uses, found by name.
  const textColumn = (name: string) =>
    document.records.markupsList.customColumns.find(
      (column) => column.kind === 'text' && column.name.trim().toLowerCase() === name.toLowerCase(),
    )
  const recordColumnId = textColumn(MODEL_TAKEOFF_NAMES.recordColumn)?.id ?? newPdfId()
  const checkColumnId = textColumn(MODEL_TAKEOFF_NAMES.checkColumn)?.id ?? newPdfId()
  const needRecordColumn = !textColumn(MODEL_TAKEOFF_NAMES.recordColumn)
  const needCheckColumn = !textColumn(MODEL_TAKEOFF_NAMES.checkColumn)
  const folder = document.records.takeoffFolders.find(
    (entry) =>
      entry.parentId === null &&
      entry.name.trim().toLowerCase() === MODEL_TAKEOFF_NAMES.folder.toLowerCase(),
  )
  const folderId = folder?.id ?? newPdfId()
  const layer = document.layers.find(
    (entry) => entry.name.trim().toLowerCase() === MODEL_TAKEOFF_NAMES.layer.toLowerCase(),
  )
  const layerId = layer?.id ?? newPdfId()

  // The markups of the page that stand for this design's records.
  const existing = new Map<string, PdfMeasurementMarkup[]>()
  for (const markup of document.records.markups) {
    if (markup.pageId !== page.id || !('typeId' in markup)) continue
    const named = parseRecordValue(markup.customValues?.[recordColumnId])
    if (!named || named.designId !== model.documentId) continue
    const list = existing.get(named.recordId) ?? []
    list.push(markup as PdfMeasurementMarkup)
    existing.set(named.recordId, list)
  }

  const steps: HistoryMutation<PdfDocument>[] = []
  const flagSteps: { ids: string[]; value: string }[] = []
  if (needRecordColumn)
    steps.push(
      addCustomColumnMutation(
        { name: MODEL_TAKEOFF_NAMES.recordColumn, kind: 'text' },
        { newId: () => recordColumnId },
      ),
    )
  if (needCheckColumn)
    steps.push(
      addCustomColumnMutation(
        { name: MODEL_TAKEOFF_NAMES.checkColumn, kind: 'text' },
        { newId: () => checkColumnId },
      ),
    )

  // Conditions: one per key, found by name in the folder, made when missing.
  const conditionOf = new Map<string, string>()
  const byKey = new Map<string, Wanted[]>()
  for (const item of wanted) {
    const list = byKey.get(item.conditionKey) ?? []
    list.push(item)
    byKey.set(item.conditionKey, list)
  }
  const conditionHeight = new Map<string, number | null>()
  const takenNames = new Map<string, string>()
  let needFolder = false
  for (const [key, items] of byKey) {
    const first = items[0]
    const kind = MARKUP_KIND[first.kind]
    // Two keys of one type name (a type whose size changed is still one key): a size suffix.
    let name = first.conditionName
    const taken = takenNames.get(`${kind}:${name.toLowerCase()}`)
    if (taken && taken !== key) name = `${name} (${key.split(':').at(-1)})`
    takenNames.set(`${kind}:${name.toLowerCase()}`, key)
    const found = folder ? conditionNamed(document, kind, name, folder.id) : undefined
    const common = commonest(items.map((item) => item.heightMm))
    if (found) {
      conditionOf.set(key, found.id)
      conditionHeight.set(key, conditionSize(document, found, 'heightMm'))
      if (!hasValues(document, found, first.conditionValues))
        steps.push(editConditionMutation(found.id, { values: first.conditionValues }))
      report.conditions.push({ id: found.id, name: found.name, kind: first.kind, created: false })
    } else {
      needFolder ||= !folder
      const id = newPdfId()
      conditionOf.set(key, id)
      conditionHeight.set(key, common)
      const values: PdfMeasurementValuesPatch = {
        ...first.conditionValues,
        quantities: {
          ...first.conditionValues.quantities,
          ...(common !== null ? { heightMm: common } : {}),
        },
      }
      steps.push(
        addConditionMutation(
          { kind, name, folderId, values },
          { newId: () => id, onAdded: () => {} },
        ),
      )
      report.conditions.push({ id, name, kind: first.kind, created: true })
    }
  }
  if (needFolder)
    steps.unshift(
      addTakeoffFolderMutation(MODEL_TAKEOFF_NAMES.folder, null, { newId: () => folderId }),
    )

  // Markups: create, update or leave.
  const markupIds: string[] = []
  const newMarkups: { id: string; item: Wanted; typeId: string; value: string }[] = []
  const afterAdd: HistoryMutation<PdfDocument>[] = []
  let needLayer = false
  const wantedIds = new Set(wanted.map((item) => item.element.id))
  for (const item of wanted) {
    const typeId = conditionOf.get(item.conditionKey)!
    const own = sameNumber(item.heightMm, conditionHeight.get(item.conditionKey))
      ? null
      : item.heightMm
    const value = recordValue(model.documentId, item.element)
    const [current, ...repeats] = existing.get(item.element.id) ?? []
    for (const repeat of repeats) {
      if (repeat.customValues?.[checkColumnId] === MODEL_TAKEOFF_NAMES.duplicate) continue
      if (repeat.locked) report.locked.push({ markupId: repeat.id, record: value })
      else flagSteps.push({ ids: [repeat.id], value: MODEL_TAKEOFF_NAMES.duplicate })
      report.duplicates.push({ markupId: repeat.id, record: value })
    }
    if (!current) {
      needLayer ||= !layer
      const id = newPdfId()
      newMarkups.push({ id, item, typeId, value })
      if (own !== null)
        afterAdd.push(setMeasurementOverridesMutation([id], { quantities: { heightMm: own } }))
      report.created.push({ markupId: id, recordId: item.element.id, name: item.element.name })
      markupIds.push(id)
      continue
    }
    markupIds.push(current.id)
    const changed: string[] = []
    if (current.typeId !== typeId) changed.push('condition')
    if (geometryKey(placedGeometry(current.geometry)) !== geometryKey(item.geometry))
      changed.push('geometry')
    // M5: the object's own Height is its value by hand of the field the fixed Height became.
    const heightField = sizeFieldOf(document, 'heightMm')
    const held = heightField ? (current.fields?.[heightField.id] as number | undefined) : undefined
    if (!sameNumber(held ?? current.overrides.quantities?.heightMm, own)) changed.push('height')
    if (current.customValues?.[recordColumnId] !== value) changed.push('record')
    const flagged = current.customValues?.[checkColumnId] !== undefined
    if (!changed.length && !flagged) {
      report.unchanged++
      continue
    }
    if (current.locked) {
      report.locked.push({ markupId: current.id, record: value })
      continue
    }
    if (changed.includes('condition')) steps.push(reassignConditionMutation([current.id], typeId))
    if (changed.includes('geometry'))
      steps.push(
        setMarkupGeometriesMutation([
          { id: current.id, geometry: writtenGeometry(current, item.geometry) as never },
        ]),
      )
    if (changed.includes('height') || changed.includes('condition'))
      steps.push(setMeasurementOverridesMutation([current.id], { quantities: { heightMm: own } }))
    if (changed.includes('record'))
      steps.push(editMarkupsListCustomCellMutation([current.id], recordColumnId, value))
    if (flagged) flagSteps.push({ ids: [current.id], value: '' })
    if (changed.length)
      report.updated.push({
        markupId: current.id,
        recordId: item.element.id,
        name: item.element.name,
        changed,
      })
  }

  // Records gone from the level (of the kinds taken off): flagged, never deleted.
  const kindOf = (markup: PdfMeasurementMarkup): ModelTakeoffKind | null =>
    (Object.keys(MARKUP_KIND) as ModelTakeoffKind[]).find((k) => MARKUP_KIND[k] === markup.kind) ??
    null
  const present = new Set([
    ...model.columns.map((c) => c.id),
    ...model.slabs.map((s) => s.id),
    ...model.walls.map((w) => w.id),
  ])
  for (const [recordId, markups] of existing) {
    if (wantedIds.has(recordId)) continue
    for (const markup of markups) {
      const kind = kindOf(markup)
      if (!kind || !kinds.has(kind)) continue
      // Still in the model but off the page now: left alone, reported with the off-page ones.
      if (present.has(recordId)) continue
      const record = String(markup.customValues?.[recordColumnId] ?? recordId)
      if (markup.customValues?.[checkColumnId] === MODEL_TAKEOFF_NAMES.gone) {
        report.gone.push({ markupId: markup.id, record })
        continue
      }
      if (markup.locked) report.locked.push({ markupId: markup.id, record })
      else flagSteps.push({ ids: [markup.id], value: MODEL_TAKEOFF_NAMES.gone })
      report.gone.push({ markupId: markup.id, record })
    }
  }

  // A page with no scale where the markups go: the link's.
  let calibrate: HistoryMutation<PdfDocument> | null = null
  const firstPoint = wanted.length ? geometryPoints(wanted[0].geometry)[0] : null
  const scale = firstPoint ? scaleAt(document, page.id, firstPoint) : null
  if (firstPoint && !scale) {
    const format = defaultMeasureFormat(model.units)
    const input = ratioScaleInput(map.ratio, model.units, format)
    calibrate = setScaleMutation({ kind: 'page' }, [page.id], input)
    report.calibrated = { ratio: Number(input.ratio.toPrecision(6)) }
  } else if (scale && Math.abs(scale.ratio - map.ratio) / map.ratio > 0.01)
    report.notes.push(
      `The page’s scale (1:${Number(scale.ratio.toPrecision(4))}) differs from the sheet link’s (1:${Number(map.ratio.toPrecision(4))}); lengths and areas follow the page’s scale.`,
    )

  const any = steps.length || newMarkups.length || afterAdd.length || flagSteps.length || calibrate
  if (!any) return { mutate: null, report, markupIds }
  const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (needLayer)
      addLayerMutation(MODEL_TAKEOFF_NAMES.layer, { newId: () => layerId })(candidate, base)
    if (calibrate) calibrate(candidate, base)
    for (const step of steps) step(candidate, base)
    // Built against the candidate: their conditions may be made in this same step.
    if (newMarkups.length)
      addMarkupsMutation(
        newMarkups.map(
          ({ id, item, typeId, value }) =>
            ({
              ...(createMeasurementMarkup(
                candidate,
                {
                  kind: MARKUP_KIND[item.kind],
                  pageId: page.id,
                  geometry: structuredClone(item.geometry) as never,
                  author: options.author,
                  at: options.now,
                  typeId,
                },
                () => id,
              ) as PdfMarkup),
              layerId,
              customValues: { [recordColumnId]: value },
            }) as PdfMarkup,
        ),
        { now: options.now },
      )(candidate, base)
    for (const step of afterAdd) step(candidate, base)
    for (const flag of flagSteps)
      editMarkupsListCustomCellMutation(flag.ids, checkColumnId, flag.value)(candidate, base)
  }
  return { mutate, report, markupIds }
}
