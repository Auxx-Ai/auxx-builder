/**
 * The import of a PDF's annotations as markups (brief decisions 2 to 6, `P4-c`): the reader's raw
 * annotations (`readPdfAnnotations`, run in a worker) turned into the document's new records. Pure
 * and in three steps, so the app can run the asset step where the bytes are:
 *
 * 1. `planPdfImport(document, raw)`: every supported annotation as a markup (`markups.ts`), its
 *    replies as comments and status (`replies.ts`), its unmodeled keys in `imported.extra`
 *    (`extra.ts`), groups (`groups.ts`), custom columns and values (`columns.ts`), markup layers
 *    from `/OC`, and the calibrations of B4 (`calibrations.ts`). Stamps, images and kept
 *    appearances name the bytes they need (`assetNeeds`).
 * 2. `extractImportAssets(bytes, plan.assetNeeds)` (`assets.ts`, pdf-lib): those bytes.
 * 3. `finishPdfImport(plan, assets)` fills in the asset ids (a stamp or image whose bytes could not
 *    be read stays drawn), and `applyPdfImport(document, result)` gives the document with the
 *    records added and `importedAt` set: one replacement, not an undo step (decision 2).
 *
 * Links (`links.ts`): `/Link` annotations become link markups on the Links layer, and an import
 * sets `linksImportedAt` with `importedAt`. A document imported before PDF-5 (with `importedAt` but
 * no `linksImportedAt`) imports its links once: `planPdfImport` with `linksOnly` plans the links
 * alone (no other markup, calibration, group or column), and `applyPdfLinkImport` adds them and
 * sets `linksImportedAt`.
 *
 * Conditions: a measurement whose annotation names its condition (`/AuxxCondition`, or
 * `conditionOf`) takes it; one the document does not hold is kept by id with a placeholder
 * condition (`missing-conditions.ts`), counted in `summary.missingConditions`, never rewritten to
 * the kind's Default.
 *
 * `importPdfAnnotations` runs the three. Annotations not imported stay drawn as part of the page;
 * the summary says how many and why.
 */
import type { PdfRawAnnotation, PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import { pageMmToUserSpace } from '../../integrations/pdf/page-geometry'
import type { PdfCalibration } from '../model/calibration'
import {
  newPdfId,
  type PdfDocument,
  type PdfMarkupLayer,
  type PdfMarkupStatus,
} from '../model/document'
import { measurementSubjectAndStyle } from '../model/factory'
import type { PdfMarkupGroup } from '../model/group'
import { customColumnsById, measurementTypeKinds } from '../model/measure-validation'
import { pdfMarkupErrors } from '../model/markup-validation'
import { markupGroupPages } from '../model/group-validation'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  GUEST_MARKUP_AUTHOR,
  type PdfMarkup,
  type PdfMarkupKind,
  type PdfQuad,
  roundMarkupPoints,
} from '../model/markup'
import { customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import { isSafeId } from '../../model/validation'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { PDF_DIMENSION_MEASUREMENT_KINDS } from '../model/measurement'
import { labelTextWithPrefix } from '../model/label-text'
import { applyImportedDimensionText } from './dimension-text'
import {
  fallbackMeasurementType,
  MEASUREMENT_SYSTEM_DEFAULTS,
  type PdfMeasurementOverrides,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { pdfDocumentErrors } from '../model/validation'
import { ensureLinksLayer } from '../commands/layers'
import { MEASUREMENT_STYLE_FIELDS } from '../measure/chain'
import { pageCalibrations, type PageMeasurement } from './calibrations'
import { customValuesOf, importColumns } from './columns'
import { splitExtraKeys } from './extra'
import { pageGroups } from './groups'
import { type LinkDocumentQuery, type LinkImportContext, mapLink } from './links'
import {
  type ImportAssetNeed,
  type ImportKeptReason,
  isMappedMeasurement,
  type MappedAnnotation,
  type MapContext,
  type MappedMeasurement,
  mapAnnotation,
  plainFallback,
} from './markups'
import {
  missingConditionPlaceholder,
  missingConditionsFolder,
  type MissingConditionsCount,
} from './missing-conditions'
import { repliesOf } from './replies'

export interface PdfImportOptions {
  /** The import time (`importedAt`, and the date of markups and comments without one). */
  now?: Date
  newId?: () => string
  /**
   * Plan the `/Link` annotations alone (a document imported before PDF-5 importing its links
   * once, `applyPdfLinkImport`); every other annotation is left as it is, uncounted.
   */
  linksOnly?: boolean
  /** The library document a `/GoToR` names (matched by file name), or null: kept unresolved. */
  resolveDocument?: (query: LinkDocumentQuery) => string | null
  /**
   * The condition (id, and name when known) of a measurement annotation that has no
   * `/AuxxCondition` (an earlier file's markup, by its `/AuxxId` in the Auxx data); absent or null:
   * the kind's fallback.
   */
  conditionOf?: (annotation: PdfRawAnnotation) => { id: string; name?: string } | null
  /**
   * The page text under a text markup's quads on the source page `pageIndex` (from 0), or null when
   * not known (a `/Contents` that differs is the markup's note). Absent: the annotation reader has
   * no page text, so only `/RC` makes a text markup's note.
   */
  coveredText?: (pageIndex: number, quads: readonly PdfQuad[]) => string | null
}

/** One asset an imported markup needs from the source file. */
export interface PdfImportAssetNeed {
  markupId: string
  /** The source page, from 0. */
  pageIndex: number
  need: ImportAssetNeed
}

/** Bytes read for an asset need (`extractImportAssets`). */
export interface PdfImportAsset {
  /** SHA-256 hex of `bytes`. */
  assetId: string
  bytes: Uint8Array
  mediaType: 'application/pdf' | 'image/jpeg'
  /** An image's pixel size. */
  pixelWidth?: number
  pixelHeight?: number
}

/** How many annotations stayed drawn, by reason and subtype. */
export interface PdfImportKept {
  reason: ImportKeptReason
  subtype: string
  count: number
}

export interface PdfImportSummary {
  /** Annotation dictionaries read. */
  annotations: number
  /** Markups made. */
  markups: number
  byKind: Partial<Record<PdfMarkupKind, number>>
  comments: number
  statuses: number
  groups: number
  calibrations: number
  /** Measurements that keep their file's scale as their own (B4). */
  ownScales: number
  /** Custom columns added. */
  customColumns: number
  /** Annotations that stay drawn as part of the page (popups and replies of imported markups are not counted). */
  kept: PdfImportKept[]
  /** Unmodeled keys that could not be kept (`extra.ts`), by key. */
  droppedKeys: Record<string, number>
  /**
   * Conditions the measurements name that the document did not hold (placeholders added) and the
   * measurements naming them; absent when none.
   */
  missingConditions?: MissingConditionsCount
}

/** What `planPdfImport` gives: the new records before the assets are read. */
export interface PdfImportPlan {
  importedAt: string
  /** The imported markups; stamps and images still name `PENDING_ASSET_ID`. */
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
  /** The document's custom columns after the import (existing first). */
  customColumns: PdfCustomColumn[]
  /** The document's statuses after the import (review states the file names added). */
  markupStatuses: PdfMarkupStatus[]
  /** The document's layers after the import (`/OC` groups of imported markups added). */
  layers: PdfMarkupLayer[]
  /**
   * Placeholders of the missing conditions the markups name (`missing-conditions.ts`), and the
   * Missing conditions folder when the document needs it; empty when none.
   */
  missingConditions: PdfMeasurementType[]
  missingConditionsFolder: PdfTakeoffFolder | null
  assetNeeds: PdfImportAssetNeed[]
  summary: PdfImportSummary
}

/** What `finishPdfImport` gives: the records to add, and the asset bytes to store. */
export interface PdfImportResult extends Omit<PdfImportPlan, 'assetNeeds'> {
  /** Bytes for the asset store (`markup.imported.appearanceAssetId`, stamp and image assets). */
  assets: PdfImportAsset[]
}

const isReplyOfR = (raw: PdfRawAnnotation) => raw.replyType === 'R'

/** Planning state of one import. */
class Planner {
  readonly summary: PdfImportSummary
  readonly markups: PdfMarkup[] = []
  readonly groups: PdfMarkupGroup[] = []
  readonly calibrations: PdfCalibration[] = []
  readonly assetNeeds: PdfImportAssetNeed[] = []
  readonly statuses: PdfMarkupStatus[]
  readonly layers: PdfMarkupLayer[]
  readonly columns: ReturnType<typeof importColumns>
  private readonly layerByKey = new Map<string, string>()
  /** Markup ids in use: the document's and the planned ones (an `/AuxxId` is kept when free). */
  private readonly takenIds: Set<string>
  private readonly keptCounts = new Map<string, PdfImportKept>()
  /** The document's conditions and the placeholders planned (`conditionFor`). */
  readonly types: PdfMeasurementType[]
  readonly placeholders = new Map<string, PdfMeasurementType>()

  constructor(
    readonly document: PdfDocument,
    readonly raw: PdfRawAnnotationFile,
    readonly importedAt: string,
    readonly newId: () => string,
    readonly links: LinkImportContext,
    readonly conditionOf?: PdfImportOptions['conditionOf'],
  ) {
    this.types = [...document.records.measurementTypes]
    this.takenIds = new Set(document.records.markups.map((markup) => markup.id))
    this.statuses = document.markupStatuses.map((status) => ({ ...status }))
    this.layers = document.layers.map((layer) => ({ ...layer }))
    this.columns = importColumns(raw.columns, document.records.markupsList.customColumns, newId)
    this.summary = {
      annotations: raw.annotationCount,
      markups: 0,
      byKind: {},
      comments: 0,
      statuses: 0,
      groups: 0,
      calibrations: 0,
      ownScales: 0,
      customColumns:
        this.columns.columns.length - document.records.markupsList.customColumns.length,
      kept: [],
      droppedKeys: {},
    }
  }

  /**
   * The id of a new markup: the annotation's `/AuxxId` when no markup has it yet (a file saved by
   * Auxx PDF whose Auxx data another app dropped keeps its markup ids), else new.
   */
  markupId(raw: PdfRawAnnotation): string {
    const id = raw.auxxId && !this.takenIds.has(raw.auxxId) ? raw.auxxId : this.newId()
    this.takenIds.add(id)
    return id
  }

  /**
   * The condition a measurement annotation names: the document's of that id and kind, else a
   * placeholder with the id (made on first use); null when it names none (or one of another kind,
   * or an id that is not valid): the kind's fallback.
   */
  conditionFor(raw: PdfRawAnnotation, mapped: MappedMeasurement): PdfMeasurementType | null {
    const named = raw.auxxCondition
      ? { id: raw.auxxCondition, name: raw.auxxConditionName }
      : this.conditionOf?.(raw)
    if (!named || !isSafeId(named.id)) return null
    const type = this.types.find((own) => own.id === named.id)
    if (type) return type.kind === mapped.kind ? type : null
    const placeholder = missingConditionPlaceholder({
      id: named.id,
      kind: mapped.kind,
      name: named.name,
      types: this.types,
      look: { subject: mapped.subject, style: mapped.style },
    })
    this.types.push(placeholder)
    this.placeholders.set(placeholder.id, placeholder)
    return placeholder
  }

  keep(reason: ImportKeptReason, raw: PdfRawAnnotation) {
    const key = `${reason}|${raw.subtype}`
    const entry = this.keptCounts.get(key) ?? { reason, subtype: raw.subtype || '(none)', count: 0 }
    entry.count++
    this.keptCounts.set(key, entry)
  }

  keptList(): PdfImportKept[] {
    return [...this.keptCounts.values()]
  }

  /**
   * The markup layer of an annotation's `/OC`, made on first use; the default layer without. A
   * link goes on the Links layer (L1), seeded on first use.
   */
  layerOf(raw: PdfRawAnnotation): string {
    if (raw.subtype === 'Link') return ensureLinksLayer({ layers: this.layers })
    const oc = raw.optionalContent
    if (!oc) return DEFAULT_MARKUP_LAYER_ID
    const key = oc.ref ?? `name:${oc.name ?? ''}`
    const known = this.layerByKey.get(key)
    if (known) return known
    const name = oc.name?.trim() || 'Imported layer'
    const existing = this.layers.find((l) => l.name.trim().toLowerCase() === name.toLowerCase())
    const id = existing?.id ?? this.newId()
    if (!existing) this.layers.push({ id, name, visible: true })
    this.layerByKey.set(key, id)
    return id
  }

  references(pageIds: ReadonlySet<string>) {
    return {
      pageIds,
      statusIds: new Set(this.statuses.map((s) => s.id)),
      layerIds: new Set(this.layers.map((l) => l.id)),
      measurementTypeKinds: measurementTypeKinds(this.types),
      groupPages: markupGroupPages([]),
      customColumns: customColumnsById({ customColumns: this.columns.columns }),
    }
  }
}

/**
 * The fields a measurement markup adds, against its condition (`named`) or the kind's fallback
 * type of the document.
 */
function measurementFields(
  document: PdfDocument,
  mapped: MappedMeasurement,
  named: PdfMeasurementType | null,
): {
  typeId: string
  overrides: PdfMeasurementOverrides
  subject: string
  style: PdfMarkup['style']
  labelText?: string
} {
  const type = named ?? fallbackMeasurementType(document.records.measurementTypes, mapped.kind)
  if (!type) throw new Error(`The document has no ${mapped.kind} type.`)
  const typeId = type.id
  const overrides: PdfMeasurementOverrides = {}
  if (mapped.subject !== type.subject) overrides.subject = mapped.subject
  const style: Record<string, unknown> = {}
  for (const field of MEASUREMENT_STYLE_FIELDS)
    if (field === 'fillPattern') {
      // Schema 45: none over a type's pattern is an own null.
      if (JSON.stringify(mapped.style.fillPattern) !== JSON.stringify(type.style.fillPattern))
        style.fillPattern = mapped.style.fillPattern ?? null
    } else if (mapped.style[field] !== type.style[field]) style[field] = mapped.style[field]
  if (Object.keys(style).length) overrides.style = style
  const dimension = (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(mapped.kind)
  if (
    dimension &&
    mapped.lineEnds &&
    mapped.lineEnds !== (type.lineEnds ?? MEASUREMENT_SYSTEM_DEFAULTS.lineEnds)
  )
    overrides.lineEnds = mapped.lineEnds
  if (mapped.quantities && Object.keys(mapped.quantities).length)
    overrides.quantities = { ...mapped.quantities }
  // The file's /Label is the text before the value, as a label prefix wrote it (`LB-6` revisits the
  // import).
  return {
    typeId,
    overrides,
    ...measurementSubjectAndStyle(type, overrides),
    ...(mapped.label ? { labelText: labelTextWithPrefix(mapped.kind, mapped.label) } : {}),
  }
}

/** Plans the import of `raw` (the reader's output for the document's source file). */
export function planPdfImport(
  document: PdfDocument,
  raw: PdfRawAnnotationFile,
  options: PdfImportOptions = {},
): PdfImportPlan {
  const importedAt = (options.now ?? new Date()).toISOString()
  const newId = options.newId ?? newPdfId
  const linksOnly = options.linksOnly === true
  const pageBySource = new Map(document.pages.map((p) => [p.sourceIndex, p]))
  // Links alone take no custom column: the document's are as the first import left them.
  const source = linksOnly ? { ...raw, columns: [] } : raw
  const planner = new Planner(
    document,
    source,
    importedAt,
    newId,
    {
      pageOf: (sourceIndex) => pageBySource.get(sourceIndex) ?? null,
      resolveDocument: options.resolveDocument,
    },
    options.conditionOf,
  )
  const pageIds = new Set(document.pages.map((p) => p.id))
  const hasColumns = source.columns.length > 0

  for (const rawPage of raw.pages) {
    const page = pageBySource.get(rawPage.pageIndex)
    if (!page) continue
    const userUnit = rawPage.frame.userUnit
    const byIndex = new Map(rawPage.annotations.map((a) => [a.index, a]))
    // Replies of `/RT /R` by the annotation they answer.
    const replies = new Map<number, PdfRawAnnotation[]>()
    for (const annotation of rawPage.annotations)
      if (
        isReplyOfR(annotation) &&
        annotation.inReplyTo !== null &&
        byIndex.has(annotation.inReplyTo)
      )
        replies.set(annotation.inReplyTo, [
          ...(replies.get(annotation.inReplyTo) ?? []),
          annotation,
        ])

    const markupIdOf = new Map<number, string>()
    const pageMarkups: PdfMarkup[] = []
    const pageMeasurements: { markup: PdfMarkup; mapped: MappedMeasurement }[] = []
    const references = () => planner.references(pageIds)

    for (const annotation of rawPage.annotations) {
      if (annotation.subtype === 'Popup') continue
      if (isReplyOfR(annotation)) continue
      if (linksOnly && annotation.subtype !== 'Link') continue
      if (annotation.ref === null) {
        planner.keep('direct', annotation)
        continue
      }
      const coveredText = options.coveredText
      const built = buildMarkup(planner, page.id, annotation, {
        userUnit,
        hasColumns,
        replies: replies.get(annotation.index) ?? [],
        references,
        map: {
          popup: annotation.popup === null ? null : byIndex.get(annotation.popup),
          page: { widthMm: page.widthMm, heightMm: page.heightMm },
          ...(coveredText ? { coveredText: (quads) => coveredText(rawPage.pageIndex, quads) } : {}),
        },
      })
      if ('kept' in built) {
        planner.keep(built.kept, annotation)
        continue
      }
      const { markup, mapped } = built
      markupIdOf.set(annotation.index, markup.id)
      pageMarkups.push(markup)
      if (isMappedMeasurement(mapped)) pageMeasurements.push({ markup, mapped })
      if (mapped.asset)
        planner.assetNeeds.push({
          markupId: markup.id,
          pageIndex: rawPage.pageIndex,
          need: mapped.asset,
        })
      else if (
        built.keepsAppearance &&
        annotation.rect &&
        annotation.appearance?.normal &&
        annotation.appearance.normal !== 'direct'
      ) {
        const a = pageMmToUserSpace(rawPage.frame, {
          x: annotation.rect.minX,
          y: annotation.rect.minY,
        })
        const b = pageMmToUserSpace(rawPage.frame, {
          x: annotation.rect.maxX,
          y: annotation.rect.maxY,
        })
        const [v0, v1, v2, v3] = rawPage.frame.view
        planner.assetNeeds.push({
          markupId: markup.id,
          pageIndex: rawPage.pageIndex,
          need: {
            kind: 'appearance-pdf',
            appearanceRef: annotation.appearance.normal,
            rect: [a.x, a.y, b.x, b.y],
            view: [v0, v1, v2, v3],
            userUnit,
          },
        })
      }
    }

    if (linksOnly) {
      planner.markups.push(...pageMarkups)
      continue
    }

    // Replies to annotations that stay drawn stay drawn with them.
    for (const [parent, list] of replies)
      if (!markupIdOf.has(parent)) for (const reply of list) planner.keep('reply', reply)

    // Calibrations (B4).
    const existing = [...document.records.calibrations, ...planner.calibrations].filter(
      (c) => c.pageId === page.id,
    )
    const { calibrations, ownScales } = pageCalibrations({
      pageId: page.id,
      frame: rawPage.frame,
      widthMm: rawPage.widthMm,
      heightMm: rawPage.heightMm,
      viewports: rawPage.viewports,
      existing,
      measurements: pageMeasurements.map(
        ({ mapped }): PageMeasurement => ({
          kind: mapped.kind,
          geometry: mapped.geometry,
          scale: mapped.scale,
        }),
      ),
      newId,
    })
    planner.calibrations.push(...calibrations)
    ownScales.forEach((ownScale, i) => {
      if (!ownScale) return
      const markup = pageMeasurements[i].markup
      if ('typeId' in markup) {
        markup.ownScale = ownScale
        planner.summary.ownScales++
      }
    })
    // A dimension whose contents are not its value takes them as its text (DE14), against the
    // scales as planned.
    const planned: PdfDocument = {
      ...document,
      records: {
        ...document.records,
        calibrations: [...document.records.calibrations, ...planner.calibrations],
        measurementTypes: planner.types,
      },
    }
    for (const { markup } of pageMeasurements) applyImportedDimensionText(planned, markup)

    // Groups (B5).
    const grouped = pageGroups(page.id, rawPage.groups, (index) => markupIdOf.get(index), newId)
    planner.groups.push(...grouped.groups)
    const kept = new Set(grouped.groups.map((g) => g.id))
    const markupById = new Map(pageMarkups.map((m) => [m.id, m]))
    for (const [index, groupId] of grouped.groupOf) {
      const markup = markupById.get(markupIdOf.get(index) as string)
      if (markup && kept.has(groupId)) markup.groupId = groupId
    }
    planner.markups.push(...pageMarkups)
  }

  const { summary } = planner
  summary.markups = planner.markups.length
  for (const markup of planner.markups) {
    summary.byKind[markup.kind] = (summary.byKind[markup.kind] ?? 0) + 1
    summary.comments += markup.comments.length
    if (markup.statusId !== DEFAULT_MARKUP_STATUS_ID) summary.statuses++
  }
  summary.groups = planner.groups.length
  summary.calibrations = planner.calibrations.length
  summary.kept = planner.keptList()
  // The placeholders a planned measurement names (one whose markup fell back to a plain kind goes).
  const naming = new Map<string, number>()
  for (const markup of planner.markups)
    if ('typeId' in markup && planner.placeholders.has(markup.typeId))
      naming.set(markup.typeId, (naming.get(markup.typeId) ?? 0) + 1)
  const missingConditions = [...planner.placeholders.values()].filter((type) => naming.has(type.id))
  if (missingConditions.length)
    summary.missingConditions = {
      conditions: missingConditions.length,
      measurements: [...naming.values()].reduce((sum, count) => sum + count, 0),
    }
  return {
    importedAt,
    markups: planner.markups,
    groups: planner.groups,
    calibrations: planner.calibrations,
    customColumns: planner.columns.columns,
    markupStatuses: planner.statuses,
    layers: planner.layers,
    missingConditions,
    missingConditionsFolder: missingConditions.some((type) => type.folderId)
      ? missingConditionsFolder(document.records)
      : null,
    assetNeeds: planner.assetNeeds,
    summary,
  }
}

type Built =
  | { markup: PdfMarkup; mapped: MappedAnnotation; keepsAppearance: boolean }
  | { kept: ImportKeptReason }

/** One annotation as a valid markup (a measurement that is not valid falls back to its plain kind). */
function buildMarkup(
  planner: Planner,
  pageId: string,
  raw: PdfRawAnnotation,
  context: {
    userUnit: number
    hasColumns: boolean
    /** Its replies of `/RT /R`. */
    replies: readonly PdfRawAnnotation[]
    references: () => ReturnType<Planner['references']>
    /** What a note or text markup reads beside the annotation (`MapContext`). */
    map: MapContext
  },
): Built {
  const { userUnit, hasColumns, replies, references, map } = context
  const first =
    raw.subtype === 'Link' ? mapLink(raw, planner.links) : mapAnnotation(raw, userUnit, map)
  if ('kept' in first) return first
  const attempts: MappedAnnotation[] = [first.mapped]
  if (isMappedMeasurement(first.mapped)) {
    const fallback = plainFallback(raw, userUnit)
    if ('mapped' in fallback) attempts.push(fallback.mapped)
  }
  const id = planner.markupId(raw)
  const createdAt = raw.createdAt ?? raw.modifiedAt ?? planner.importedAt
  const modifiedAt = raw.modifiedAt ?? createdAt
  const { comments, statusId } = repliesOf(replies, planner.statuses, createdAt, planner.newId)
  const customValues = customValuesOf(raw.bluebeam.columnData, planner.columns.byPosition)
  const layerId = planner.layerOf(raw)
  for (const mapped of attempts) {
    const split = splitExtraKeys(raw, mapped.kind, {
      customColumns: hasColumns,
      hatchModeled: mapped.style.fillPattern !== undefined,
    })
    const base = {
      id,
      pageId,
      kind: mapped.kind,
      geometry: mapped.geometry,
      subject: mapped.subject,
      author: raw.author?.trim() || GUEST_MARKUP_AUTHOR,
      statusId: statusId ?? DEFAULT_MARKUP_STATUS_ID,
      layerId,
      comments,
      createdAt,
      modifiedAt,
      locked: false,
      style: mapped.style,
      imported: {
        annotationRef: raw.ref as string,
        nm: raw.nm,
        extra: split.extra,
        editedSinceImport: false,
        ...(isMappedMeasurement(mapped) && raw.contents !== null
          ? { valueText: raw.contents }
          : {}),
      },
      ...(customValues ? { customValues } : {}),
    }
    const markup = roundMarkupPoints(
      (isMappedMeasurement(mapped)
        ? {
            ...base,
            ...measurementFields(planner.document, mapped, planner.conditionFor(raw, mapped)),
          }
        : base) as PdfMarkup,
    )
    if (pdfMarkupErrors(markup, references()).length) continue
    for (const key of split.dropped)
      planner.summary.droppedKeys[key] = (planner.summary.droppedKeys[key] ?? 0) + 1
    return { markup, mapped, keepsAppearance: split.keepsAppearance }
  }
  return { kept: 'invalid' }
}

/**
 * The plan with its assets read (`extractImportAssets`, by markup id): stamps and images name their
 * asset (an image read as a PDF appearance becomes a custom stamp named "Image"), kept appearances
 * set `imported.appearanceAssetId`. A stamp or image without its asset stays drawn (`asset`).
 */
export function finishPdfImport(
  plan: PdfImportPlan,
  assets: ReadonlyMap<string, PdfImportAsset>,
): PdfImportResult {
  const { assetNeeds, ...rest } = plan
  const needOf = new Map(assetNeeds.map((n) => [n.markupId, n.need]))
  const used = new Map<string, PdfImportAsset>()
  const summary = structuredClone(plan.summary)
  const dropped = new Set<string>()
  const markups = plan.markups.flatMap((markup): PdfMarkup[] => {
    const need = needOf.get(markup.id)
    if (!need) return [markup]
    const asset = assets.get(markup.id)
    if (need.kind === 'appearance-pdf') {
      if (!asset || !markup.imported) return [markup]
      used.set(asset.assetId, asset)
      return [{ ...markup, imported: { ...markup.imported, appearanceAssetId: asset.assetId } }]
    }
    if (!asset) {
      dropped.add(markup.id)
      summary.kept.push({
        reason: 'asset',
        subtype: markup.kind === 'image' ? 'Square' : 'Stamp',
        count: 1,
      })
      return []
    }
    used.set(asset.assetId, asset)
    if (markup.kind === 'stamp') {
      const source = markup.geometry.source
      // Only a custom stamp and a snapshot wait for a file (the import makes no other source).
      if (source.kind !== 'custom' && source.kind !== 'snapshot') return [markup]
      return [
        {
          ...markup,
          geometry: { ...markup.geometry, source: { ...source, assetId: asset.assetId } },
        },
      ]
    }
    if (markup.kind !== 'image') return [markup]
    if (asset.mediaType === 'image/jpeg' && asset.pixelWidth && asset.pixelHeight)
      return [
        {
          ...markup,
          geometry: {
            ...markup.geometry,
            assetId: asset.assetId,
            mediaType: 'image/jpeg',
            pixelWidth: asset.pixelWidth,
            pixelHeight: asset.pixelHeight,
          },
        },
      ]
    // The image's appearance: a custom stamp named "Image" keeps its look.
    const { geometry, ...others } = markup
    return [
      {
        ...others,
        kind: 'stamp',
        geometry: {
          box: geometry.box,
          source: {
            kind: 'custom',
            name: 'Image',
            assetId: asset.assetId,
            mediaType: 'application/pdf',
          },
        },
        style: { ...markup.style },
      } as PdfMarkup,
    ]
  })
  // Merge the kept counts added above by reason and subtype.
  const merged = new Map<string, PdfImportKept>()
  for (const entry of summary.kept) {
    const key = `${entry.reason}|${entry.subtype}`
    const known = merged.get(key)
    if (known) known.count += entry.count
    else merged.set(key, { ...entry })
  }
  summary.kept = [...merged.values()]
  summary.markups = markups.length
  summary.byKind = {}
  for (const markup of markups) summary.byKind[markup.kind] = (summary.byKind[markup.kind] ?? 0) + 1
  // Groups that lost every markup with the dropped ones go too.
  const groups = dropped.size ? pruneGroups(plan.groups, markups) : plan.groups
  summary.groups = groups.length
  return { ...rest, markups, groups, summary, assets: [...used.values()] }
}

function pruneGroups(
  groups: readonly PdfMarkupGroup[],
  markups: readonly PdfMarkup[],
): PdfMarkupGroup[] {
  const filled = new Set<string>()
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const markup of markups) {
    let id = markup.groupId
    while (id && !filled.has(id)) {
      filled.add(id)
      id = byId.get(id)?.parentGroupId
    }
  }
  return groups.filter((g) => filled.has(g.id))
}

/**
 * The document with the import applied (decision 2: one replacement, not an undo step): the
 * imported markups, groups and calibrations after the existing ones, the custom columns, statuses
 * and layers as the import left them, and `importedAt`. Throws when the result is not a valid
 * document (an import bug; the document is not changed then).
 */
export function applyPdfImport(document: PdfDocument, result: PdfImportResult): PdfDocument {
  // The file's columns show in the list, after the shown ones, as Bluebeam shows them.
  const setup = document.records.markupsList
  const known = new Set(setup.customColumns.map((column) => column.id))
  const shownColumns = [
    ...setup.columns,
    ...result.customColumns
      .filter((column) => !known.has(column.id))
      .map((column) => ({ id: customColumnKey(column.id), widthPx: null })),
  ]
  const next: PdfDocument = {
    ...document,
    importedAt: result.importedAt,
    linksImportedAt: result.importedAt,
    records: {
      ...document.records,
      markups: [...document.records.markups, ...result.markups],
      groups: [...document.records.groups, ...result.groups],
      calibrations: [...document.records.calibrations, ...result.calibrations],
      markupsList: {
        ...setup,
        columns: shownColumns,
        customColumns: result.customColumns,
      },
      ...(result.missingConditions.length
        ? {
            measurementTypes: [...document.records.measurementTypes, ...result.missingConditions],
            takeoffFolders: result.missingConditionsFolder
              ? [...document.records.takeoffFolders, result.missingConditionsFolder]
              : document.records.takeoffFolders,
          }
        : {}),
    },
    markupStatuses: result.markupStatuses,
    layers: result.layers,
  }
  const errors = pdfDocumentErrors(next)
  if (errors.length)
    throw new Error(`The import did not make a valid document: ${errors.slice(0, 3).join(' ')}`)
  return next
}

/**
 * The document with a links-only import applied (`planPdfImport` with `linksOnly`: a document
 * imported before PDF-5 imports its links once): the link markups after the existing markups, the
 * layers (the Links layer seeded) and statuses as the import left them, and `linksImportedAt`. Like
 * `applyPdfImport` a replacement, not an undo step; throws when the result is not valid.
 */
export function applyPdfLinkImport(document: PdfDocument, result: PdfImportResult): PdfDocument {
  const next: PdfDocument = {
    ...document,
    linksImportedAt: result.importedAt,
    records: { ...document.records, markups: [...document.records.markups, ...result.markups] },
    markupStatuses: result.markupStatuses,
    layers: result.layers,
  }
  const errors = pdfDocumentErrors(next)
  if (errors.length)
    throw new Error(
      `The link import did not make a valid document: ${errors.slice(0, 3).join(' ')}`,
    )
  return next
}
