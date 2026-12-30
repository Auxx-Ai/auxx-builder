/**
 * `check_takeoff`: the takeoff of the open PDF checked with the application's own rules, read only.
 * Each finding has a stable rule id (`CHECK_RULES`), a severity, the affected ids and their count,
 * an explanation and the tool that fixes it, so the agent audits in one call instead of listing
 * records and checking them by hand.
 *
 * Nothing here is a second validator: the objects, their quantities, `uncalibrated` flag and totals
 * are the sheet store's query (`objects`, `totals`, `split`, `sum`, the Summary's sums); a choice
 * field's values are its `fieldUse` (the one order of takeoff-fields.md F5, `fieldValue`); Default
 * conditions are `isDefaultMeasurementType` with the store's usage; overlaps use the scale-region
 * polygon tests (`polygonsOverlap`, `polygonInside`) and the zone split's clip (`splitByPolygon`).
 * The only numbers of its own are the tiny-measurement thresholds (`TINY_DEFAULTS`), overridable.
 *
 * Coverage per sheet (P4: a sheet without takeoff does not prove missing work) has five states:
 * `expected` (named in `expectedSheets`, nothing on it yet, nothing saying why), `reviewed-no-work`
 * (a project exclusion finding scoped to the whole page, `record_findings`), `complete` (takeoff
 * objects on it), `blocked` (an RFI of the takeoff checklist links a markup on it) and
 * `not-reviewed` (not expected, nothing on it, no exclusion). Where an input could not be read (no
 * project, the checklist owner refused, a project query covering only some sheets) the answer's
 * `inputs` says so.
 */
import { PDF_ONLY } from '../../config/app-edition'
import { isViewingField } from '../../project-records/fixed-fields'
import { countRecordOf } from '../model/count-geometry'
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { badCursorRefusal, capList, cursorOffset, listPage } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import type { ExclusionFinding } from '../../persistence/set-findings'
import type { ChecklistOwner } from '../checklist/owner'
import { ownerGuideState } from '../checklist/owner'
import { boxOfPoints } from '../drawing/frame'
import { measurementExtentPoints } from '../model/measurement'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { polygonInside, polygonsOverlap } from '../model/polygon'
import type { PdfDocument } from '../model/document'
import { PDF_TAKEOFF_QUANTITY_NUMBERS, type PdfTakeoffQuantityNumber } from '../model/takeoff'
import { conditionsOf, type PdfCondition } from '../model/takeoff-tree'
import type { Breakdown, SheetQuery, TakeoffObject } from '../store/types'
import type { PdfField } from '../model/field'
import { fieldReachesMarkup, fieldsInContext } from '../takeoff/field-list'
import { rowsBesideHosted, rowsBesideHostedWords } from '../takeoff/rows-beside-hosted'
import { perimeterFromOf } from '../takeoff/edge-lengths'
import { conditionTypeQuantityDef } from '../measure/condition-quantities'
import { flattenLoop, splitByPolygon, type PdfTakeoffMarkup } from '../takeoff/zone-split'
import { ownerFor, type ChecklistOwnerDeps } from './checklist-tools'
import { definePdfTool, round } from './define'
import type { PdfAgentHost } from './host'
import { pageInput, resolveQueryPages } from './page-resolver'
import { partialField } from './query-coverage'
import { isFieldRefRefusal, pdfFieldOf, projectFieldsOf } from './field-refs'
import { plural } from '../../agent/core/text'

/** The choice fields that reach condition `type`'s family and kind (U1, U3), in list order. */
function conditionChoiceFields(
  document: PdfDocument,
  type: Pick<PdfCondition, 'folderId' | 'kind'>,
): PdfField[] {
  return fieldsInContext(document, {
    familyIds: type.folderId ? [type.folderId] : [],
    kinds: [type.kind],
    target: 'objects',
  }).filter((field) => field.kind === 'choice' && !isViewingField(field))
}

// ── Rules ─────────────────────────────────────────────────────────────────────────────────────

export const CHECK_SEVERITIES = ['error', 'warning', 'info'] as const
export type CheckSeverity = (typeof CHECK_SEVERITIES)[number]

/** The coverage states of a sheet (P4). */
export const COVERAGE_STATES = [
  'expected',
  'reviewed-no-work',
  'complete',
  'blocked',
  'not-reviewed',
] as const
export type CoverageState = (typeof COVERAGE_STATES)[number]

/** Every rule, its severity and the tool that fixes what it finds. Ids are stable. */
export const CHECK_RULES = {
  'unscaled-object': {
    severity: 'error',
    fix: 'set_page_scales',
    explain:
      'takeoff objects on a page or region without a scale: their lengths and areas add nothing to the totals',
  },
  'duplicate-object': {
    severity: 'error',
    fix: 'delete_markups',
    explain:
      'the same source item taken off twice: objects of one condition on one page with the same geometry',
  },
  'duplicate-count-point': {
    severity: 'error',
    fix: 'delete_markups',
    explain:
      'count points of one condition at the same place on one page: one item counted more than once',
  },
  'totals-mismatch': {
    severity: 'error',
    fix: 'get_takeoff',
    explain: 'a condition’s total differs from the sum of its parts',
  },
  'sheet-expected-missing': {
    severity: 'error',
    fix: 'create_measurement',
    explain:
      'expected sheets with no takeoff and nothing saying why (take them off, or record an exclusion with record_findings)',
  },
  'default-condition': {
    severity: 'warning',
    fix: 'assign_condition',
    explain: 'objects on a kind’s Default condition rather than a named one',
  },
  'tiny-measurement': {
    severity: 'warning',
    fix: 'delete_markups',
    explain: 'measurements below the tiny thresholds, usually stray clicks',
  },
  'overlapping-areas': {
    severity: 'warning',
    fix: 'delete_markups',
    explain: 'Area objects of one condition overlapping on one page: the overlap is counted twice',
  },
  'rows-beside-hosted': {
    severity: 'warning',
    fix: 'set_takeoff_field',
    explain:
      'objects holding rows on a condition that also hosts other conditions’ objects: both count, so one item entered both ways counts twice',
  },
  'unset-field': {
    severity: 'warning',
    fix: 'set_takeoff_field',
    explain: `takeoff objects with no value in a choice field the takeoff uses${PDF_ONLY ? '' : ' ((No value) is never priced)'}: set the field by hand, by a condition default or with a zone (set_takeoff_field)`,
  },
  'sheet-blocked': {
    severity: 'warning',
    fix: 'resolve_checklist_item',
    explain: 'sheets with no takeoff and an RFI of the takeoff checklist on them',
  },
  'empty-condition': {
    severity: 'info',
    fix: 'delete_condition',
    explain: 'a condition with no objects (take it off, or delete it if it is not in scope)',
  },
  'sheet-not-reviewed': {
    severity: 'info',
    fix: 'record_findings',
    explain: 'sheets with no takeoff that are not expected and not excluded',
  },
} as const satisfies Record<string, { severity: CheckSeverity; fix: string; explain: string }>

export type CheckRuleId = keyof typeof CHECK_RULES
export const CHECK_RULE_IDS = Object.keys(CHECK_RULES) as CheckRuleId[]

/** Below these a measurement is tiny (real values): 150 mm (about 6″), 0.1 m² (about 1 ft²). */
export const TINY_DEFAULTS = Object.freeze({ lengthMm: 150, areaMm2: 100_000 })

/** Count points closer than this (page mm) are the same place. */
const SAME_POINT_MM = 0.5
/** Geometry is compared rounded to this grid (page mm). */
const GEOMETRY_GRID_MM = 0.5
/** Overlaps below this share of the smaller Area are touching, not overlapping. */
const MIN_OVERLAP_SHARE = 0.001
/** Most ids one finding lists (`count` is every one). */
const MAX_FINDING_IDS = AGENT_LIMITS.maxReadIds

export interface CheckFinding {
  rule: CheckRuleId
  severity: CheckSeverity
  count: number
  ids: string[]
  idsTruncated?: true
  explanation: string
  fix: string
  conditionId?: string
  pageId?: string
  /** The field a finding is about (never `setId`, which is a project). */
  fieldId?: string
  details?: Record<string, unknown>
}

export interface CheckTakeoffOptions {
  pageIds?: readonly string[]
  conditionIds?: readonly string[]
  /** Page ids of the sheets expected to carry takeoff. */
  expectedPageIds?: readonly string[]
  /** Choice fields to check even if no object has a value in them (ids). */
  fieldIds?: readonly string[]
  tiny?: { lengthMm?: number; areaMm2?: number }
  rules?: readonly CheckRuleId[]
}

export interface CheckTakeoffResult {
  findings: CheckFinding[]
  coverage: {
    counts: Record<CoverageState, number>
    pages: Record<CoverageState, string[]>
  }
}

// ── The checks ────────────────────────────────────────────────────────────────────────────────

const finding = (
  rule: CheckRuleId,
  ids: readonly string[],
  explanation: string,
  more: Partial<Omit<CheckFinding, 'rule' | 'ids' | 'count' | 'explanation'>> = {},
): CheckFinding => ({
  rule,
  severity: CHECK_RULES[rule].severity,
  count: ids.length,
  ids: capList(ids, MAX_FINDING_IDS).rows,
  ...(ids.length > MAX_FINDING_IDS ? { idsTruncated: true as const } : {}),
  explanation,
  fix: CHECK_RULES[rule].fix,
  ...more,
})

const unique = (ids: Iterable<string>) => [...new Set(ids)]
/** The filled loops of an Area as signed rings: +1 bounds a filled part, -1 a hole (even-odd). */
function signedRings(markup: PdfTakeoffMarkup): { ring: Point2[]; sign: number }[] {
  const loops = 'loops' in markup.geometry ? markup.geometry.loops : []
  const rings = loops.map((loop) => flattenLoop(loop))
  return rings.map((ring, index) => {
    const depth = rings.filter(
      (other, at) => at !== index && other.length > 2 && polygonInside(ring, other),
    ).length
    return { ring, sign: depth % 2 === 0 ? 1 : -1 }
  })
}

/** The share of `a`'s area inside `b`'s filled region, 0 to 1 (the zone split's clip). */
function shareInside(document: PdfDocument, a: TakeoffObject, b: TakeoffObject): number {
  const markup = a.markup as PdfTakeoffMarkup
  const from = perimeterFromOf(document, a.markup)
  let share = 0
  for (const { ring, sign } of signedRings(b.markup as PdfTakeoffMarkup)) {
    if (ring.length < 3) continue
    const split = splitByPolygon(markup, ring, from)
    share +=
      sign * split.parts.filter((part) => part.zoneId === 'area').reduce((s, p) => s + p.share, 0)
  }
  return Math.max(0, Math.min(1, share))
}

/** Whether two boxes overlap with some area (touching edges do not count). */
const boxesMeet = (a: PdfBox, b: PdfBox) =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY

/** The geometry of an object, order-free and rounded: equal for the same item drawn twice. */
const geometryKey = (object: TakeoffObject): string =>
  measurementExtentPoints(countRecordOf(object.markup) as TakeoffObject['markup'])
    .map((p) => `${Math.round(p.x / GEOMETRY_GRID_MM)},${Math.round(p.y / GEOMETRY_GRID_MM)}`)
    .sort()
    .join(' ')

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-3, 1e-6 * Math.abs(a))

/** The findings and coverage of the takeoff of `query` (setup from `document`). */
export function checkTakeoff(
  query: SheetQuery,
  document: PdfDocument,
  owner: ChecklistOwner | null,
  options: CheckTakeoffOptions = {},
): CheckTakeoffResult {
  const wanted = (rule: CheckRuleId) => !options.rules || options.rules.includes(rule)
  const tiny = { ...TINY_DEFAULTS, ...options.tiny }
  const pages = query.pages(options.pageIds ? { ids: options.pageIds } : {})
  const pageIds = pages.map((page) => page.id)
  const pageFilter = options.pageIds ? { pageIds } : {}
  const out: CheckFinding[] = []

  const allConditions = conditionsOf(document.records)
  const conditions = options.conditionIds
    ? allConditions.filter((type) => options.conditionIds!.includes(type.id))
    : allConditions
  const objectsOf = new Map<string, TakeoffObject[]>(
    conditions.map((type) => [type.id, query.objects({ typeIds: [type.id], ...pageFilter })]),
  )
  const name = (type: PdfCondition) => `“${type.name}”`

  // OP17: the objects asked about and those that belong to them, wherever those are.
  if (wanted('rows-beside-hosted')) {
    const held = query.objects(pageFilter).map((object) => object.markup)
    for (const entry of rowsBesideHosted(document, held))
      if (conditions.some((type) => type.id === entry.condition.id))
        out.push(
          finding('rows-beside-hosted', entry.markupIds, rowsBesideHostedWords(entry), {
            conditionId: entry.condition.id,
            fieldId: entry.field.id,
          }),
        )
  }

  for (const type of conditions) {
    const objects = objectsOf.get(type.id)!
    const ids = unique(objects.map((object) => object.markup.id))
    const isDefault = isDefaultMeasurementType(type)

    // Default and empty conditions (an idle Default is no finding: the panel hides it).
    if (isDefault && ids.length && wanted('default-condition'))
      out.push(
        finding(
          'default-condition',
          ids,
          `${plural(ids.length, 'object')} on the Default ${type.kind.replace('measure-', '')} condition. Assign a named condition.`,
          { conditionId: type.id },
        ),
      )
    if (!isDefault && !query.usage({ kind: 'condition', id: type.id }).markupIds.length) {
      if (wanted('empty-condition'))
        out.push(
          finding('empty-condition', [type.id], `The condition ${name(type)} has no objects.`, {
            conditionId: type.id,
          }),
        )
    }
    if (!objects.length) continue

    // Objects without a scale, per page.
    if (wanted('unscaled-object')) {
      const byPage = new Map<string, string[]>()
      for (const object of objects)
        if (object.uncalibrated)
          byPage.set(object.markup.pageId, [
            ...(byPage.get(object.markup.pageId) ?? []),
            object.markup.id,
          ])
      for (const [pageId, onPage] of byPage) {
        const label = pages.find((page) => page.id === pageId)?.label ?? pageId
        out.push(
          finding(
            'unscaled-object',
            unique(onPage),
            `${plural(unique(onPage).length, 'object')} of ${name(type)} on page ${label} have no scale. Calibrate the page (or its region), or copy a scale with copy_scale.`,
            { conditionId: type.id, pageId },
          ),
        )
      }
    }

    // Tiny measurements: Quantity 1 when it is a length or an area.
    if (wanted('tiny-measurement')) {
      const def = conditionTypeQuantityDef(type, 1)
      const limit =
        def?.quantity === 'length' ? tiny.lengthMm : def?.quantity === 'area' ? tiny.areaMm2 : null
      if (def && limit !== null) {
        const small = objects.filter((object) => {
          const value = object.values[1]
          return !object.uncalibrated && value !== undefined && value < limit
        })
        if (small.length)
          out.push(
            finding(
              'tiny-measurement',
              unique(small.map((object) => object.markup.id)),
              `${plural(small.length, 'object')} of ${name(type)} with ${def.label.toLowerCase()} under ${limit} ${def.quantity === 'area' ? 'mm²' : 'mm'}.`,
              {
                conditionId: type.id,
                details: { quantity: def.label, belowValue: limit },
              },
            ),
          )
      }
    }

    // The same item twice: equal geometry on one page.
    const duplicated = new Set<string>()
    if (wanted('duplicate-object')) {
      const byKey = new Map<string, string[]>()
      for (const object of objects) {
        const key = `${object.markup.pageId}|${geometryKey(object)}`
        byKey.set(key, [...(byKey.get(key) ?? []), object.markup.id])
      }
      for (const group of byKey.values()) {
        const ids = unique(group)
        if (ids.length < 2) continue
        for (const id of ids) duplicated.add(id)
        out.push(
          finding(
            'duplicate-object',
            ids,
            `${plural(ids.length, 'object')} of ${name(type)} with the same geometry: keep ${ids[0]}, delete the others.`,
            {
              conditionId: type.id,
              pageId: objects.find((o) => o.markup.id === ids[0])!.markup.pageId,
            },
          ),
        )
      }
    }
    if (type.kind === 'measure-count' && wanted('duplicate-count-point')) {
      const byPage = new Map<string, { id: string; at: Point2 }[]>()
      for (const object of objects)
        if (!duplicated.has(object.markup.id) && 'points' in object.markup.geometry)
          for (const at of object.markup.geometry.points)
            byPage.set(object.markup.pageId, [
              ...(byPage.get(object.markup.pageId) ?? []),
              { id: object.markup.id, at },
            ])
      for (const [pageId, points] of byPage) {
        const hit = new Set<string>()
        let repeats = 0
        for (let i = 0; i < points.length; i++)
          for (let j = i + 1; j < points.length; j++)
            if (
              Math.hypot(points[i].at.x - points[j].at.x, points[i].at.y - points[j].at.y) <
              SAME_POINT_MM
            ) {
              hit.add(points[i].id).add(points[j].id)
              repeats++
            }
        if (repeats)
          out.push(
            finding(
              'duplicate-count-point',
              [...hit],
              `${plural(repeats, 'count point')} of ${name(type)} repeat another at the same place.`,
              {
                conditionId: type.id,
                pageId,
                details: { repeatedPoints: repeats },
              },
            ),
          )
      }
    }

    // Overlapping Areas of the condition (not the exact duplicates: they are reported above).
    if (type.kind === 'measure-area' && wanted('overlapping-areas')) {
      const areas = objects
        .filter((object) => !duplicated.has(object.markup.id))
        .map((object) => ({
          object,
          box: boxOfPoints(measurementExtentPoints(object.markup)),
        }))
      for (let i = 0; i < areas.length; i++)
        for (let j = i + 1; j < areas.length; j++) {
          const a = areas[i]
          const b = areas[j]
          if (
            a.object.markup.pageId !== b.object.markup.pageId ||
            !a.box ||
            !b.box ||
            !boxesMeet(a.box, b.box)
          )
            continue
          const outerA = signedRings(a.object.markup as PdfTakeoffMarkup).filter((r) => r.sign > 0)
          const outerB = signedRings(b.object.markup as PdfTakeoffMarkup).filter((r) => r.sign > 0)
          if (!outerA.some((ra) => outerB.some((rb) => polygonsOverlap(ra.ring, rb.ring)))) continue
          const share = Math.max(
            shareInside(document, a.object, b.object),
            shareInside(document, b.object, a.object),
          )
          if (share < MIN_OVERLAP_SHARE) continue
          out.push(
            finding(
              'overlapping-areas',
              [a.object.markup.id, b.object.markup.id],
              `Two Areas of ${name(type)} overlap (${round(share * 100, 1)}% of the smaller one).`,
              {
                conditionId: type.id,
                pageId: a.object.markup.pageId,
                details: { overlapShare: round(share, 4) },
              },
            ),
          )
        }
    }

    // The total against the sum of its parts: by page (every quantity), by choice field (Quantity 1).
    if (wanted('totals-mismatch')) {
      const total = query.totals(type.id, pageFilter)
      const levels: {
        level: Breakdown
        label: string
        numbers: readonly PdfTakeoffQuantityNumber[]
      }[] = [
        {
          level: { kind: 'page' },
          label: 'page',
          numbers: PDF_TAKEOFF_QUANTITY_NUMBERS,
        },
        // A field that does not reach this condition's family has no parts of it to add up (U1).
        ...conditionChoiceFields(document, type).map((field) => ({
          level: { kind: 'field' as const, fieldId: field.id },
          label: `field “${field.name}”`,
          numbers: [1] as const,
        })),
      ]
      if (total)
        for (const { level, label, numbers } of levels) {
          const lines = query.split(level, objects)
          const sums = lines.map((line) => query.sum(type.id, line.objects))
          for (const number of numbers) {
            const whole = total.quantities[number]?.value
            if (whole === null || whole === undefined) continue
            const parts = sums.reduce(
              (sum, line) => sum + (line?.quantities[number]?.value ?? 0),
              0,
            )
            if (close(whole, parts)) continue
            out.push(
              finding(
                'totals-mismatch',
                [type.id],
                `${name(type)}: ${total.quantities[number]!.def.label} total ${round(whole, 3)} but its parts by ${label} add to ${round(parts, 3)}.`,
                {
                  conditionId: type.id,
                  details: {
                    quantity: number,
                    by: label,
                    total: round(whole, 3),
                    parts: round(parts, 3),
                  },
                },
              ),
            )
          }
        }
    }
  }

  // Objects with no value in a choice field the takeoff uses (or one asked for).
  if (wanted('unset-field')) {
    const inScope = new Set(pageIds)
    const objectIds = new Set([...objectsOf.values()].flat().map((object) => object.markup.id))
    const markupOf = new Map(
      [...objectsOf.values()].flat().map((object) => [object.markup.id, object.markup] as const),
    )
    for (const field of projectFieldsOf(document).filter((item) => item.kind === 'choice')) {
      const use = query.fieldUse(field.id)
      const none = use.find((value) => value.name === null)
      const used = use.some((value) => value.name !== null && value.objects.length)
      if (!none || (!used && !options.fieldIds?.includes(field.id))) continue
      const ids = unique(
        none.objects
          .filter(
            (object) =>
              inScope.has(object.pageId) &&
              objectIds.has(object.id) &&
              // An object the field does not reach is not missing a value (U1, U5).
              fieldReachesMarkup(document, markupOf.get(object.id)!, field.id),
          )
          .map((object) => object.id),
      )
      if (!ids.length) continue
      out.push(
        finding(
          'unset-field',
          ids,
          `${plural(ids.length, 'object')} have no value in the field “${field.name}”.`,
          { fieldId: field.id },
        ),
      )
    }
  }

  // Coverage per sheet.
  const objectPages = new Set([...objectsOf.values()].flat().map((object) => object.markup.pageId))
  const excluded = new Map<string, string>()
  for (const item of owner?.set?.findings ?? [])
    if (item.kind === 'exclusion') {
      const scope = (item as ExclusionFinding).scope
      if (scope.pageId && !scope.viewId && !scope.region)
        excluded.set(scope.pageId, (item as ExclusionFinding).reason)
    }
  const blocked = new Map<string, string[]>()
  const state = owner ? ownerGuideState(owner) : document.records.guides
  for (const item of state?.checklist?.items ?? [])
    if (item.status === 'rfi' && item.markups?.length) {
      const own = item.markups
        .filter((ref) => ref.documentId === document.documentId)
        .map((ref) => ref.markupId)
      for (const row of own.length ? query.recordRefs({ ids: own }) : [])
        blocked.set(row.pageId, [...(blocked.get(row.pageId) ?? []), item.id])
    }
  const expected = new Set(options.expectedPageIds ?? [])
  const byState = Object.fromEntries(COVERAGE_STATES.map((s) => [s, [] as string[]])) as Record<
    CoverageState,
    string[]
  >
  for (const page of pages) {
    const sheet: CoverageState = objectPages.has(page.id)
      ? 'complete'
      : excluded.has(page.id)
        ? 'reviewed-no-work'
        : blocked.has(page.id)
          ? 'blocked'
          : expected.has(page.id)
            ? 'expected'
            : 'not-reviewed'
    byState[sheet].push(page.id)
  }
  const labels = (ids: readonly string[]) =>
    ids.map((id) => pages.find((page) => page.id === id)?.label ?? id)
  const coverageFinding = (rule: CheckRuleId, ids: string[], text: string, details = {}) => {
    if (ids.length && wanted(rule))
      out.push(
        finding(rule, ids, text, {
          details: {
            labels: capList(labels(ids), MAX_FINDING_IDS).rows,
            ...details,
          },
        }),
      )
  }
  coverageFinding(
    'sheet-expected-missing',
    byState.expected,
    `${plural(byState.expected.length, 'expected sheet')} with no takeoff: ${labels(byState.expected).slice(0, 20).join(', ')}.`,
  )
  coverageFinding(
    'sheet-blocked',
    byState.blocked,
    `${plural(byState.blocked.length, 'sheet')} with no takeoff and an open RFI.`,
    {
      rfis: Object.fromEntries(
        capList(byState.blocked, MAX_FINDING_IDS).rows.map((id) => [id, blocked.get(id)]),
      ),
    },
  )
  coverageFinding(
    'sheet-not-reviewed',
    byState['not-reviewed'],
    `${plural(byState['not-reviewed'].length, 'sheet')} with no takeoff, not expected and not excluded.`,
  )

  const rank = (severity: CheckSeverity) => CHECK_SEVERITIES.indexOf(severity)
  const order = (rule: CheckRuleId) => CHECK_RULE_IDS.indexOf(rule)
  out.sort((a, b) => rank(a.severity) - rank(b.severity) || order(a.rule) - order(b.rule))
  return {
    findings: out,
    coverage: {
      counts: Object.fromEntries(COVERAGE_STATES.map((s) => [s, byState[s].length])) as Record<
        CoverageState,
        number
      >,
      pages: Object.fromEntries(
        COVERAGE_STATES.map((s) => [s, capList(byState[s], AGENT_LIMITS.maxListedRecords).rows]),
      ) as Record<CoverageState, string[]>,
    },
  }
}

// ── The tool ──────────────────────────────────────────────────────────────────────────────────

const ruleId = z.enum(CHECK_RULE_IDS as [CheckRuleId, ...CheckRuleId[]])

const RULE_LIST = CHECK_RULE_IDS.map((id) => `${id} (${CHECK_RULES[id].severity})`).join(', ')

const checkTakeoffTool = (deps: ChecklistOwnerDeps | null) =>
  definePdfTool({
    name: 'check_takeoff',
    title: 'Check the takeoff',
    // takeoff-fields.md: `categorySetIds` (and its older `categorySets`) are the old names of
    // `fieldIds`, for one release.
    aliases: { categorySets: 'fieldIds', categorySetIds: 'fieldIds' },
    description: `Audits the open PDF's takeoff with the app's own rules before quantities are reported; changes nothing. Findings, errors first, each { rule, severity, count, ids (up to ${MAX_FINDING_IDS}; idsTruncated when more), explanation, fix (the tool that fixes it: the markup and condition tools edit a PDF, so on a project they need the Sheets tab of the project), conditionId/pageId/fieldId, details }. Rules: ${RULE_LIST}. Coverage per sheet in five states: expected (in expectedSheets, no takeoff), reviewed-no-work (a project exclusion finding on the whole page, record_findings), complete (has takeoff objects), blocked (a checklist RFI links a markup on it), not-reviewed. expectedSheets: page ids or labels of the sheets that should carry takeoff (absent: none expected). Narrow with pageIds, conditionIds, rules, severity (the lowest to list). tiny: thresholds in real mm/mm² (default ${TINY_DEFAULTS.lengthMm} mm, ${TINY_DEFAULTS.areaMm2} mm²). fieldIds: choice fields (id, name or id prefix) to check even when nothing has a value in them yet (default: fields in use). Paged: limit, cursor → total, truncated, nextCursor. inputs says what could not be read (no project, a partial project query).`,
    effect: 'read',
    input: z.strictObject({
      setId: z
        .string()
        .min(1)
        .optional()
        .describe('The project whose findings and checklist to read (as get_takeoff_checklist).'),
      expectedSheets: z.array(pageInput).max(AGENT_LIMITS.maxListedRecords).optional(),
      pageIds: z.array(pageInput).max(AGENT_LIMITS.maxListedRecords).optional(),
      conditionIds: z.array(z.string()).max(AGENT_LIMITS.maxListedRecords).optional(),
      rules: z.array(ruleId).min(1).optional(),
      severity: z.enum(CHECK_SEVERITIES).optional(),
      fieldIds: z.array(z.string().min(1)).max(50).optional(),
      tiny: z
        .strictObject({
          lengthMm: z.number().positive().optional(),
          areaMm2: z.number().positive().optional(),
        })
        .optional(),
      limit: z.number().int().min(1).max(AGENT_LIMITS.maxListedRecords).default(100),
      cursor: z.string().min(1).optional(),
    }),
    async run(host: PdfAgentHost, input) {
      const document = host.document()
      const query = host.query()
      // C1: pages by id, number, sheet number (label) or id prefix, as every tool takes them.
      const resolvePages = (refs: readonly (string | number)[] | undefined) =>
        refs === undefined ? undefined : refs.length ? resolveQueryPages(query, refs) : []
      const scopeIds = resolvePages(input.pageIds)
      if (scopeIds && !Array.isArray(scopeIds)) return agentRefusal(scopeIds.refusal)
      const expectedIds = resolvePages(input.expectedSheets)
      if (expectedIds && !Array.isArray(expectedIds)) return agentRefusal(expectedIds.refusal)
      const scope = { ids: scopeIds }
      const expected = { ids: expectedIds }
      const missingCondition = input.conditionIds?.find(
        (id) => !conditionsOf(document.records).some((type) => type.id === id),
      )
      if (missingCondition)
        return agentRefusal(`There is no takeoff condition "${missingCondition}".`, [
          missingCondition,
        ])
      const fieldIds: string[] = []
      for (const ref of input.fieldIds ?? []) {
        const field = pdfFieldOf(document, ref)
        if (isFieldRefRefusal(field)) return agentRefusal(field.refusal)
        if (!fieldIds.includes(field.id)) fieldIds.push(field.id)
      }
      if (cursorOffset(input.cursor) === null)
        return agentRefusal(badCursorRefusal('check_takeoff'))

      // What the checks read beyond the PDF: the project's findings and the checklist's RFIs.
      const notes: string[] = []
      let owner: ChecklistOwner | null = null
      if (deps) {
        const chosen = await ownerFor(deps, host, input.setId)
        if (typeof chosen === 'string')
          notes.push(
            `The project could not be chosen (${chosen}): exclusions and RFIs were not read.`,
          )
        else {
          owner = chosen
          if (!chosen.set)
            notes.push(
              'The PDF is in no project: no exclusion findings (reviewed-no-work needs a project); RFIs from the PDF’s own checklist.',
            )
        }
      } else if (input.setId)
        return agentRefusal('Projects cannot be read here: check_takeoff reads the PDF alone.')
      else
        notes.push(
          'Projects are not read here: exclusions were not read; RFIs from the PDF’s own checklist.',
        )
      if (!input.expectedSheets)
        notes.push(
          'No expectedSheets: no sheet is expected, so a sheet without takeoff is not-reviewed, not missing.',
        )

      const result = checkTakeoff(query, document, owner, {
        ...(scope.ids ? { pageIds: scope.ids } : {}),
        ...(input.conditionIds ? { conditionIds: input.conditionIds } : {}),
        ...(expected.ids ? { expectedPageIds: expected.ids } : {}),
        ...(fieldIds.length ? { fieldIds } : {}),
        ...(input.tiny ? { tiny: input.tiny } : {}),
        ...(input.rules ? { rules: input.rules } : {}),
      })
      const lowest = CHECK_SEVERITIES.indexOf(input.severity ?? 'info')
      const listed = result.findings.filter(
        (item) => CHECK_SEVERITIES.indexOf(item.severity) <= lowest,
      )
      const paged = listPage(listed, input, 'check_takeoff')
      if (typeof paged === 'string') return agentRefusal(paged)
      const count = (key: 'severity' | 'rule') => {
        const counts: Record<string, number> = {}
        for (const item of listed) counts[item[key]] = (counts[item[key]] ?? 0) + 1
        return counts
      }
      return agentOk({
        total: listed.length,
        bySeverity: count('severity'),
        byRule: count('rule'),
        coverage: result.coverage,
        findings: paged.rows,
        truncated: paged.page.truncated,
        ...(paged.page.nextCursor ? { nextCursor: paged.page.nextCursor } : {}),
        inputs: {
          project: owner?.set ? { setId: owner.set.documentId, name: owner.set.name } : null,
          expectedSheets: expected.ids?.length ?? 0,
          ...(notes.length ? { notes } : {}),
        },
        ...partialField(query, 'These findings', 'takeoff'),
      })
    },
  })

/**
 * The check tools: `check_takeoff`, reading the project (exclusion findings, the checklist's RFIs)
 * through `deps` when given (the app's read tools), the PDF alone without (headless runners).
 */
export function createCheckTools(deps: ChecklistOwnerDeps | null = null): AnyAgentTool[] {
  return [checkTakeoffTool(deps)] as AnyAgentTool[]
}
