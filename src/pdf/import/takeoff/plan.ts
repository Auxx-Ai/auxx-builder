/**
 * The takeoff builder's plan: a takeoff package and the user's page matches turned into PDF
 * documents with calibrated pages, the shared takeoff setup (as a template, OI5) and the markups,
 * without any file bytes. `assembleTakeoffImport` (`assemble.ts`) then writes the PDF files and
 * finishes the documents.
 *
 * - **One document per matched drawing file**, holding only the pages OST uses of it, in OST's page
 *   order, labelled with OST's page names; **one "Unmatched pages" document** of blank pages of
 *   OST's paper size when some pages have no match (OI4). A page with no match and nothing on it
 *   (no takeoff, annotation or stated total) is left out and reported.
 * - **The shared setup** (`conditions.ts`) goes into a template (`createPdfTemplate`) applied to
 *   every new document with `applyTemplateToNewPdf`, so each document has the same conditions,
 *   folders, category sets and layers with the same ids; the template is returned for the library.
 * - **Geometry** through `transform.ts`; one page calibration per page from `realPerPaper`.
 * - **Markups**: a linear as a Linear (`measure-polylength`), an area as an Area, the count points
 *   of one condition, page, category values and layer as one Count markup (a point per OST row, the
 *   row's count times). Category values by hand (`categories`). Texts as text boxes and dimensions
 *   as Length dimensions on the "OST annotations" layer (OI9). A markup the PDF model refuses is
 *   left out and listed (`report.dropped`); an area whose loops touch is repaired first.
 * - **Provenance**: `PdfMarkup.imported` is a PDF annotation's (it needs an annotation reference),
 *   so the package keys of each markup are kept in the plan (`markupKeys`) instead.
 */
import { APP_NAME, PDF_ONLY } from '../../../config/app-edition'
import type { Point2 } from '../../../geometry/vec2'
import type {
  PkgAnnotation,
  PkgMarkup,
  PkgPage,
  PkgWarning,
  TakeoffPackage,
} from '../../../import/takeoff-package'
import type { UnitFamily } from '../../../units/length'
import { MM_PER_INCH } from '../../../units/length'
import { MM_PER_POINT } from '../../../units/paper'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../../model/factory'
import { newPdfId, type PdfDocument } from '../../model/document'
import {
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  GUEST_MARKUP_AUTHOR,
  type PdfMarkup,
  type PdfMeasurementMarkup,
  plainTextFrame,
  roundMarkupPoints,
} from '../../model/markup'
import type { PdfMarkupReferences } from '../../model/markup-validation'
import { pdfMarkupErrors } from '../../model/markup-validation'
import { measurementTypeKinds } from '../../model/measure-validation'
import type { PdfMeasurementGeometryMap, PdfMeasureVertex } from '../../model/measurement'
import { defaultMeasurementTypeId } from '../../model/measurement-type'
import { repairRegionLoops } from '../../model/region-repair'
import { applyTemplateToNewPdf } from '../../template/apply'
import { createPdfTemplate, type PdfTemplateDocument } from '../../template/model'
import {
  categoryValueKey,
  markupLayerId,
  type TakeoffConditionNote,
  type TakeoffConditionPrices,
  type TakeoffSetup,
  type TakeoffSetupIds,
  takeoffSetup,
} from './conditions'
import { calibrationRatio, type TakeoffPageGeometry, takeoffPageTransform } from './transform'

/** Where an OST page is in the files the user added (OI4); null or absent: no match. */
export interface TakeoffPageMatch extends TakeoffPageGeometry {
  /** The caller's id of the drawing file (its bytes go to `assembleTakeoffImport` by this id). */
  fileId: string
  /** The page in that file, from 0. */
  pageIndex: number
}

/** Page key → its match. */
export type TakeoffMatches = ReadonlyMap<string, TakeoffPageMatch | null>

export interface TakeoffImportOptions {
  /** The bid's name for documents and the template; default the package project's name. */
  name?: string
  /** The file name of each drawing file by `fileId` (documents are named after it). */
  fileNames?: ReadonlyMap<string, string>
  /** Markup author; default "Guest". */
  author?: string
  /** ISO 8601 for every markup's times; default now. */
  now?: string
  newId?: () => string
  /** The unit family of the page scales' formats; default imperial (OST works in feet and inches). */
  unitFamily?: UnitFamily
}

/** Where a page of a planned document comes from. */
export type TakeoffPageSource =
  | { kind: 'copy'; fileId: string; pageIndex: number }
  | { kind: 'blank'; widthMm: number; heightMm: number }

/** The document key of the blank-page document. */
export const UNMATCHED_DOCUMENT_KEY = 'unmatched'

export interface TakeoffPlannedDocument {
  /** The drawing file's `fileId`, or `UNMATCHED_DOCUMENT_KEY`. */
  key: string
  /** Null for the blank-page document. */
  fileId: string | null
  /** The new PDF's file name (`<bid> - <drawing>.pdf`). */
  fileName: string
  /**
   * The document: pages, calibrations, the shared setup and the markups. Its `source` is a
   * placeholder (`PENDING_ASSET_ID`, byte length 0) until `assembleTakeoffImport`.
   */
  document: PdfDocument
  /** Page `i` of the new file (source index `i`) and where it comes from. */
  pageSources: TakeoffPageSource[]
  /** The package page key of page `i`. */
  pageKeys: string[]
  /** Markup id → the package keys it stands for (a Count holds many rows). */
  markupKeys: Record<string, string[]>
}

/** Package keys to where they went. */
export interface TakeoffImportIds extends TakeoffSetupIds {
  /** Page key → the document key and page id. */
  pages: Map<string, { documentKey: string; pageId: string }>
}

/** A markup or annotation the PDF model refused. */
export interface TakeoffDroppedItem {
  /** Package keys. */
  keys: string[]
  pageKey: string
  /** The condition's name, or `text`/`dimension`. */
  what: string
  reason: string
}

/** What the plan made and left out, for the import report (OI6) besides the reconciliation. */
export interface TakeoffImportReport {
  counts: {
    documents: number
    pages: number
    matchedPages: number
    blankPages: number
    conditions: number
    folders: number
    categoryValues: number
    layers: number
    /** Markups by kind: linears, areas, counts (markups) and count points, texts, dimensions. */
    linears: number
    areas: number
    counts: number
    countPoints: number
    texts: number
    dimensions: number
  }
  /** The package's own list and the builder's (`PkgWarning` codes below). */
  notRecoverable: string[]
  /**
   * The package's warnings and the builder's: `page-scaled`, `page-aspect`, `page-uncalibrated`,
   * `pages-skipped`, `negative-takeoff`, `repaired-area`, `dropped-markups`, `prices-not-imported`.
   */
  warnings: PkgWarning[]
  dropped: TakeoffDroppedItem[]
  /** Names made unique. */
  renamed: TakeoffSetup['renamed']
  conditionNotes: TakeoffConditionNote[]
  /** Non-zero prices, not imported (OI11 needs a cost book to price conditions). */
  prices: TakeoffConditionPrices[]
  /** Condition notes the PDF has no field for. */
  droppedNotes: TakeoffSetup['droppedNotes']
}

export interface TakeoffImportPlan {
  name: string
  /** The shared setup as a template (conditions, category sets, layers), for the library (OI5). */
  template: PdfTemplateDocument
  /** Matched files first in the order of their first page, then the blank-page document. */
  documents: TakeoffPlannedDocument[]
  ids: TakeoffImportIds
  report: TakeoffImportReport
}

/** The placeholder asset id of a planned document's source (64 zeros). */
export const PENDING_ASSET_ID = '0'.repeat(64)

const stem = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '').trim() || fileName

/** A file name without characters file systems refuse. */
const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim()

/** The template of the shared setup. */
function setupTemplate(
  setup: TakeoffSetup,
  name: string,
  now: string | undefined,
): PdfTemplateDocument {
  return createPdfTemplate({
    name: `${name} (OST conditions)`,
    description: 'Conditions, condition types and areas of an On-Screen Takeoff bid.',
    sections: {
      conditions: { folders: setup.folders, conditions: setup.conditions },
      ...(setup.fields.length ? { fields: setup.fields } : {}),
      ...(setup.layers.length ? { layers: setup.layers } : {}),
    },
    ...(now ? { now: new Date(now) } : {}),
  })
}

/**
 * The template of a package without takeoff (OST's company template database; `OI-3a` step 4):
 * conditions, condition types as folders, areas as a category set, layers. Pages and stated totals
 * are ignored.
 */
export function planTakeoffTemplate(
  pkg: TakeoffPackage,
  options: Pick<TakeoffImportOptions, 'name' | 'now' | 'newId'> = {},
): { template: PdfTemplateDocument; setup: TakeoffSetup } {
  const name = options.name?.trim() || pkg.project.name.trim() || 'On-Screen Takeoff'
  const setup = takeoffSetup({ ...pkg, markups: [], annotations: [] }, options.newId ?? newPdfId)
  return { template: setupTemplate(setup, name, options.now), setup }
}

const vertex = (point: Point2): PdfMeasureVertex => ({ x: point.x, y: point.y })

/**
 * Consecutive repeats (on the saved 0.01 mm grid), a repeated closing point and spikes removed: a
 * vertex where the outline runs straight back the way it came (OST closes some areas past their
 * first point) adds no area, and the region rule refuses the overlapping segments.
 */
export function cleanLoop(loop: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const same = (a: PdfMeasureVertex, b: PdfMeasureVertex) =>
    Math.abs(a.x - b.x) < 0.005 && Math.abs(a.y - b.y) < 0.005
  let out: PdfMeasureVertex[] = []
  for (const point of loop)
    if (!out.length || !same(out.at(-1) as PdfMeasureVertex, point)) out.push(point)
  while (out.length > 1 && same(out[0] as PdfMeasureVertex, out.at(-1) as PdfMeasureVertex))
    out.pop()
  for (let changed = true; changed && out.length > 3; ) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const p = out[(i + out.length - 1) % out.length] as PdfMeasureVertex
      const v = out[i] as PdfMeasureVertex
      const n = out[(i + 1) % out.length] as PdfMeasureVertex
      const ax = v.x - p.x
      const ay = v.y - p.y
      const bx = n.x - v.x
      const by = n.y - v.y
      const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by)
      const backtracks = ax * bx + ay * by < 0 && Math.abs(ax * by - ay * bx) <= 1e-6 * lengths
      if (backtracks || same(v, n)) {
        // A spike's tip goes; a repeat left behind goes on the next pass.
        out = out.filter((_, j) => j !== (backtracks ? i : (i + 1) % out.length))
        changed = true
        break
      }
    }
  }
  return out
}

const keyOfCategories = (categories: Record<string, string>) =>
  Object.entries(categories)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([set, value]) => `${set}=${value}`)
    .join('&')

/** The plan of an import: documents, template and report (module comment). */
export function planTakeoffImport(
  pkg: TakeoffPackage,
  matches: TakeoffMatches,
  options: TakeoffImportOptions = {},
): TakeoffImportPlan {
  const newId = options.newId ?? newPdfId
  const now = options.now ?? new Date().toISOString()
  const author = options.author?.trim() || GUEST_MARKUP_AUTHOR
  const name = options.name?.trim() || pkg.project.name.trim() || 'On-Screen Takeoff'
  const format = defaultMeasureFormat(options.unitFamily ?? 'imperial')
  const warnings: PkgWarning[] = [...pkg.warnings]
  const notRecoverable = [...pkg.notRecoverable]
  const warn = (code: string, message: string, detail?: string) =>
    warnings.push({ code, message, ...(detail ? { detail } : {}) })

  const setup = takeoffSetup(pkg, newId)
  const template = setupTemplate(setup, name, options.now)
  const ids: TakeoffImportIds = { ...setup.ids, pages: new Map() }
  if (pkg.layers.some((layer) => layer.locked))
    notRecoverable.push('Layer locks (PDF layers can be hidden, not locked).')

  // Which pages have something on them.
  const busy = new Set<string>()
  for (const markup of pkg.markups) busy.add(markup.pageKey)
  for (const annotation of pkg.annotations) busy.add(annotation.pageKey)
  for (const total of pkg.statedTotals) busy.add(total.pageKey)

  // Pages into documents: matched files in the order of their first page, then the blanks.
  interface Group {
    key: string
    fileId: string | null
    pages: { pkgPage: PkgPage; geometry: TakeoffPageGeometry; source: TakeoffPageSource }[]
  }
  const groups = new Map<string, Group>()
  const skipped: string[] = []
  for (const pkgPage of pkg.pages) {
    const match = matches.get(pkgPage.key) ?? null
    if (!match && !busy.has(pkgPage.key)) {
      skipped.push(pkgPage.name)
      continue
    }
    const key = match ? match.fileId : UNMATCHED_DOCUMENT_KEY
    const group = groups.get(key) ?? { key, fileId: match?.fileId ?? null, pages: [] }
    groups.set(key, group)
    if (match)
      group.pages.push({
        pkgPage,
        geometry: { widthMm: match.widthMm, heightMm: match.heightMm, rotation: match.rotation },
        source: { kind: 'copy', fileId: match.fileId, pageIndex: match.pageIndex },
      })
    else {
      const widthMm = pkgPage.sizeIn.width * MM_PER_INCH
      const heightMm = pkgPage.sizeIn.height * MM_PER_INCH
      group.pages.push({
        pkgPage,
        geometry: { widthMm, heightMm, rotation: 0 },
        source: { kind: 'blank', widthMm, heightMm },
      })
    }
  }
  if (skipped.length)
    warn(
      'pages-skipped',
      `${skipped.length} OST pages with no drawing and nothing on them were left out.`,
      skipped.join(', '),
    )
  const unmatched = groups.get(UNMATCHED_DOCUMENT_KEY)
  if (unmatched) {
    groups.delete(UNMATCHED_DOCUMENT_KEY)
    groups.set(UNMATCHED_DOCUMENT_KEY, unmatched)
  }

  const markupsByPage = new Map<string, PkgMarkup[]>()
  for (const markup of pkg.markups)
    markupsByPage.set(markup.pageKey, [...(markupsByPage.get(markup.pageKey) ?? []), markup])
  const annotationsByPage = new Map<string, PkgAnnotation[]>()
  for (const annotation of pkg.annotations)
    annotationsByPage.set(annotation.pageKey, [
      ...(annotationsByPage.get(annotation.pageKey) ?? []),
      annotation,
    ])
  const conditions = new Map(pkg.conditions.map((condition) => [condition.key, condition]))

  const counts: TakeoffImportReport['counts'] = {
    documents: groups.size,
    pages: 0,
    matchedPages: 0,
    blankPages: 0,
    conditions: setup.conditions.length,
    folders: setup.folders.length,
    categoryValues: setup.fields.reduce((sum, field) => sum + (field.choices?.length ?? 0), 0),
    layers: setup.layers.length,
    linears: 0,
    areas: 0,
    counts: 0,
    countPoints: 0,
    texts: 0,
    dimensions: 0,
  }
  const dropped: TakeoffDroppedItem[] = []
  let negatives = 0
  let repaired = 0
  const scaledPages: string[] = []
  const aspectPages: string[] = []
  const uncalibrated: string[] = []

  const documents: TakeoffPlannedDocument[] = []
  for (const group of groups.values()) {
    const fileName =
      group.fileId === null
        ? 'Unmatched pages'
        : stem(options.fileNames?.get(group.fileId) ?? group.fileId)
    const documentName = `${name} - ${fileName}`
    const created = createPdfDocument(
      {
        assetId: PENDING_ASSET_ID,
        fileName: `${safeFileName(documentName)}.pdf`,
        byteLength: 0,
        pageCount: group.pages.length,
        name: documentName,
        pages: group.pages.map((page, index) => ({
          sourceIndex: index,
          widthMm: page.geometry.widthMm,
          heightMm: page.geometry.heightMm,
          rotation: page.geometry.rotation,
          label: page.pkgPage.name.trim() || `Page ${index + 1}`,
        })),
      },
      newId,
    )
    const applied = applyTemplateToNewPdf(created, template, { newId, now })
    if (!applied) throw new Error('The conditions of the takeoff could not be applied to a PDF.')
    const document = applied.document
    const records = document.records
    const references: PdfMarkupReferences = {
      pageIds: new Set(document.pages.map((page) => page.id)),
      statusIds: new Set(document.markupStatuses.map((status) => status.id)),
      layerIds: new Set(document.layers.map((layer) => layer.id)),
      measurementTypeKinds: measurementTypeKinds(records.measurementTypes),
    }
    const markupKeys: Record<string, string[]> = {}
    const add = (markup: PdfMarkup, keys: string[], pageKey: string, what: string): boolean => {
      const rounded = roundMarkupPoints(markup)
      const errors = pdfMarkupErrors(rounded, references)
      if (errors.length) {
        dropped.push({ keys, pageKey, what, reason: errors.join(' ') })
        return false
      }
      records.markups.push(rounded)
      markupKeys[rounded.id] = keys
      return true
    }

    group.pages.forEach(({ pkgPage, geometry }, index) => {
      const page = document.pages[index]
      if (!page) return
      counts.pages++
      if (group.fileId === null) counts.blankPages++
      else counts.matchedPages++
      ids.pages.set(pkgPage.key, { documentKey: group.key, pageId: page.id })
      const transform = takeoffPageTransform(pkgPage, geometry)
      if (transform.scale !== 1) scaledPages.push(pkgPage.name)
      if (transform.aspectOff) aspectPages.push(pkgPage.name)
      if (pkgPage.calibration)
        records.calibrations.push(
          createCalibration(
            {
              pageId: page.id,
              ratio: calibrationRatio(pkgPage.calibration.realPerPaper, transform.scale),
              source: { kind: 'file', text: pkgPage.calibration.scaleText || 'On-Screen Takeoff' },
              format: structuredClone(format),
            },
            newId,
          ),
        )
      else if (markupsByPage.has(pkgPage.key)) uncalibrated.push(pkgPage.name)

      const categoriesOf = (record: Record<string, string>): Record<string, string> => {
        const out: Record<string, string> = {}
        for (const [setKey, valueKey] of Object.entries(record)) {
          const setId = ids.sets.get(setKey)
          const value = ids.values.get(categoryValueKey(setKey, valueKey))
          if (setId && value) out[setId] = value
        }
        return out
      }
      const measurement = <K extends 'measure-polylength' | 'measure-area' | 'measure-count'>(
        kind: K,
        typeId: string,
        geometry: PdfMeasurementGeometryMap[K],
        layerId: string,
        categories: Record<string, string>,
      ): PdfMarkup => {
        const markup = createMeasurementMarkup(
          document,
          { kind, pageId: page.id, geometry, author, typeId, at: now },
          newId,
        )
        const out = markup as PdfMeasurementMarkup
        out.layerId = layerId
        // The values by hand: the sets are choice fields on the same ids (`TakeoffSetup.fields`),
        // their values the choices' names.
        if (Object.keys(categories).length) out.fields = { ...categories }
        return out
      }

      // Counts gather by condition, category values and layer.
      const countGroups = new Map<
        string,
        {
          markups: PkgMarkup[]
          typeId: string
          layerId: string
          categories: Record<string, string>
        }
      >()
      for (const markup of markupsByPage.get(pkgPage.key) ?? []) {
        const condition = conditions.get(markup.conditionKey)
        const typeId = ids.conditions.get(markup.conditionKey)
        if (!condition || !typeId) continue
        if (markup.negative) negatives++
        const layerId = markupLayerId(ids, markup.layerKey, condition.layerKey)
        const categories = categoriesOf(markup.categories)
        const shape = markup.geometry
        if (shape.kind === 'point') {
          const key = `${typeId}|${layerId}|${keyOfCategories(categories)}`
          const entry = countGroups.get(key) ?? { markups: [], typeId, layerId, categories }
          entry.markups.push(markup)
          countGroups.set(key, entry)
        } else if (shape.kind === 'polyline') {
          const points = shape.points.map((point) => vertex(transform.point(point)))
          if (
            add(
              measurement('measure-polylength', typeId, { points }, layerId, categories),
              [markup.key],
              pkgPage.key,
              condition.name,
            )
          )
            counts.linears++
        } else {
          let loops = shape.loops.map((loop) =>
            cleanLoop(
              loop.map((point) => {
                const at = transform.point(point)
                return { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 }
              }),
            ),
          )
          const repair = repairRegionLoops(loops)
          if (repair.status === 'repaired') {
            loops = repair.loops
            repaired++
          }
          if (
            add(
              measurement('measure-area', typeId, { loops }, layerId, categories),
              [markup.key],
              pkgPage.key,
              condition.name,
            )
          )
            counts.areas++
        }
      }
      for (const entry of countGroups.values()) {
        const points: Point2[] = []
        const rotations: number[] = []
        for (const markup of entry.markups) {
          if (markup.geometry.kind !== 'point') continue
          const at = transform.point(markup.geometry.at)
          const rotation = transform.angle(markup.geometry.rotation, markup.geometry.at)
          for (let n = 0; n < Math.max(1, Math.round(markup.geometry.count)); n++) {
            points.push(at)
            rotations.push(rotation)
          }
        }
        const geometry = rotations.some((rotation) => rotation !== 0)
          ? { points, rotations }
          : { points }
        const keys = entry.markups.map((markup) => markup.key)
        const what = conditions.get(entry.markups[0]?.conditionKey ?? '')?.name ?? 'Count'
        if (
          add(
            measurement('measure-count', entry.typeId, geometry, entry.layerId, entry.categories),
            keys,
            pkgPage.key,
            what,
          )
        ) {
          counts.counts++
          counts.countPoints += points.length
        }
      }

      // Texts and dimensions on "OST annotations" (OI9).
      const annotationLayer = ids.annotationsLayer
      for (const annotation of annotationsByPage.get(pkgPage.key) ?? []) {
        if (!annotationLayer) break
        if (annotation.kind === 'text') {
          const { x, y, width, height } = annotation.box
          const a = transform.point([x, y])
          const b = transform.point([x + width, y + height])
          const style = defaultMarkupStyle('text-box')
          style.strokeColor = null
          style.lineWidthMm = 0
          if (style.font) {
            style.font.sizePt = (annotation.fontSizePt ?? style.font.sizePt) * transform.scale
            if (annotation.color) style.font.color = annotation.color
            style.font.bold = annotation.bold
            style.font.italic = annotation.italic
            style.font.underline = annotation.underline
          }
          const markup: PdfMarkup = {
            id: newId(),
            pageId: page.id,
            kind: 'text-box',
            geometry: {
              box: {
                center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
                widthMm: Math.max(transform.length(width), MM_PER_POINT),
                heightMm: Math.max(transform.length(height), MM_PER_POINT),
                rotationDeg: geometry.rotation,
              },
              ...plainTextFrame(annotation.text),
              paddingMm: 0,
              leaders: [],
            },
            subject: 'Text Box',
            author,
            statusId: DEFAULT_MARKUP_STATUS_ID,
            layerId: annotationLayer,
            comments: [],
            createdAt: now,
            modifiedAt: now,
            locked: false,
            style,
          }
          if (add(markup, [annotation.key], pkgPage.key, 'text')) counts.texts++
        } else {
          const markup = createMeasurementMarkup(
            document,
            {
              kind: 'measure-length',
              pageId: page.id,
              geometry: {
                a: transform.point(annotation.from),
                b: transform.point(annotation.to),
                offsetMm: 0,
              },
              author,
              typeId: defaultMeasurementTypeId('measure-length'),
              at: now,
              overrides: {
                ...(annotation.color
                  ? { style: { strokeColor: annotation.color }, textColor: annotation.color }
                  : {}),
                ...(annotation.fontSizePt ? { textSizePt: annotation.fontSizePt } : {}),
              },
            },
            newId,
          )
          markup.layerId = annotationLayer
          if (add(markup as PdfMarkup, [annotation.key], pkgPage.key, 'dimension'))
            counts.dimensions++
        }
      }
    })

    documents.push({
      key: group.key,
      fileId: group.fileId,
      fileName: `${safeFileName(documentName)}.pdf`,
      document,
      pageSources: group.pages.map((page) => page.source),
      pageKeys: group.pages.map((page) => page.pkgPage.key),
      markupKeys,
    })
  }

  if (scaledPages.length)
    warn(
      'page-scaled',
      `${scaledPages.length} drawing pages are not OST’s paper size; the takeoff was scaled to fit and the scales adjusted.`,
      scaledPages.join(', '),
    )
  if (aspectPages.length)
    warn(
      'page-aspect',
      `${aspectPages.length} drawing pages have another shape than OST’s page; check that the takeoff lies on the drawing.`,
      aspectPages.join(', '),
    )
  if (uncalibrated.length)
    warn(
      'page-uncalibrated',
      `${uncalibrated.length} pages with takeoff have no scale in OST; their lengths and areas show no value until calibrated.`,
      uncalibrated.join(', '),
    )
  if (negatives)
    warn(
      'negative-takeoff',
      `${negatives} OST takeoff items subtract (negative); they are imported as ordinary takeoff.`,
    )
  if (repaired)
    warn('repaired-area', `${repaired} areas had touching outlines and holes and were repaired.`)
  if (dropped.length)
    warn(
      'dropped-markups',
      `${dropped.length} takeoff items or annotations could not be imported (listed in the report).`,
    )
  if (setup.prices.length)
    warn(
      'prices-not-imported',
      `${setup.prices.length} conditions have prices in OST; ${PDF_ONLY ? `${APP_NAME} has no pricing` : 'condition pricing needs a cost book'}, so they are listed, not imported.`,
    )

  return {
    name,
    template,
    documents,
    ids,
    report: {
      counts,
      notRecoverable,
      warnings,
      dropped,
      renamed: setup.renamed,
      conditionNotes: setup.notes,
      prices: setup.prices,
      droppedNotes: setup.droppedNotes,
    },
  }
}
