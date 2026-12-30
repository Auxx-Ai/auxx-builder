/**
 * The `count` recipe of Take off from schedules…: columns, footings, piles, doors, windows,
 * fixtures and equipment, a count at each tag. Nothing is read but the index, so `readPage` only
 * marks a sheet as loaded and the proposals are there at once.
 *
 * - **Conditions.** Columns, footings and piles: one sized condition per mark and size
 *   (`conditionsOfSize`, `scheduleSizesOf`), in the family whose schedule kinds take the kind. A
 *   column that changes size up the building takes the size of the tag's level; a tag whose level
 *   picks no size is listed and not counted. Doors, windows, fixtures and equipment: one Symbol
 *   condition per mark (TFI14). A Symbol count can save no size of its own (`countShapeErrors`), so
 *   the row's width and height go in as defaults of two length fields, "Schedule width" and
 *   "Schedule height", made when first needed.
 * - **Which tags count.** The element's occurrences as the Elements tab reads them (`./elements.ts`).
 *   An element in views of different scales counts once: the tags of its scale with the most, as
 *   `countedTags` counts, the finer scale on a tie. The others are listed.
 * - **Linked sheets** count once, as beams do: a tag with a point of its mark at the same place on a
 *   linked sheet is left out and listed, the finer sheet going first.
 * - **Re-runs (TFI11).** Each point saves its schedule mark in `geometry.marks`, and that with the
 *   tag's place is how a run finds its own points (`matchPoints`); no tag id is saved. Tags with a
 *   point are unchanged, tags without one add a point to the sheet's count of that condition, and
 *   marked points with no tag are listed, never deleted. An existing condition is never edited:
 *   a size that differs from the schedule is listed, as `CF-5` leaves the old size for a person.
 *
 * One mutation, one undo step; no schema step. No text here names an agent tool (TFI13).
 */
import { distance } from '../../geometry/vec2'
import type { SetFinding, SetSheetToSheetLink } from '../../persistence/set-findings'
import { levelOfName } from '../../persistence/project-levels'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { UnitFamily } from '../../units/length'
import { groupFolderOf } from '../checklist/condition-groups'
import { setScaleMutation } from '../commands/calibrations'
import {
  conditionsOfSize,
  SCHEDULE_CONDITION_NAMES,
  sizeNameText,
} from '../commands/condition-size'
import { addFieldMutation } from '../commands/field-list'
import { familySizeValues } from '../commands/family-sizes'
import { addLayerMutation } from '../commands/layers'
import { addMarkupsMutation, setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { foldMark } from '../drawing/schedule'
import { type ScheduleKind, SCHEDULE_KIND_DEFS } from '../drawing/schedule-kinds'
import { scaleOfText } from '../drawing/title-block'
import { scaleAt } from '../measure/scale'
import { ratioScaleInput } from '../measure/scale-list'
import { folderNamedBy } from '../model/condition-family'
import { countGeometry, countPointValues } from '../model/count-geometry'
import { newPdfId, type PdfDocument } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfScheduleTarget } from '../model/takeoff'
import { nextConditionSwatch } from '../takeoff/swatches'
import { indexFamilyAt, indexRatioAt } from './beams'
import { countedTags, type DrawingElement, type DrawingOccurrence, viewAt } from './elements'
import type { DocumentIndex } from './index-view'
import { scheduleSizeText } from './linear-takeoff-recipe'
import { LINKED_SHEETS, linkMapMm, linksOnto } from './linked-sheets'
import { readLevelList } from './level-list'
import { type ScheduleSize, scheduleSizesOf, segmentSizeOf } from './schedule-size'
import {
  choiceTakes,
  kindOfElement,
  type RecipePlan,
  type RecipeSurvey,
  type TakeoffChoice,
  type TakeoffMarkSurvey,
  type TakeoffProblem,
  type TakeoffProblemCode,
  type TakeoffProposal,
  type TakeoffProposalStatus,
  type TakeoffRecipePlanner,
} from './schedule-takeoff'

const RECIPE = 'count' as const
const KIND = 'measure-count' as const

interface CountKindNames {
  folder: string
  condition(mark: string): string
  /** A sized condition with a footprint; else a Symbol count per mark. */
  sized: boolean
  /** Its schedule target, so a family template can take the kind. */
  target?: PdfScheduleTarget
  /** A mark with no readable size is a problem; fixtures and equipment often list none. */
  sizeExpected: boolean
  /** A size's other-size naming: a column always carries it (`scheduleConditionName`). */
  alwaysSized?: boolean
}

const named = (word: string) => (mark: string) => `${word} ${mark}`

/** The kinds of the `count` recipe, with what their conditions are called. */
export const COUNT_KINDS: Readonly<Partial<Record<ScheduleKind, CountKindNames>>> = {
  column: {
    ...SCHEDULE_CONDITION_NAMES.column,
    sized: true,
    target: 'column',
    sizeExpected: true,
    alwaysSized: true,
  },
  footing: {
    ...SCHEDULE_CONDITION_NAMES.footing,
    sized: true,
    target: 'footing',
    sizeExpected: true,
  },
  pile: { folder: 'Piles', condition: named('Pile'), sized: true, sizeExpected: true },
  door: { folder: 'Doors', condition: named('Door'), sized: false, sizeExpected: true },
  window: { folder: 'Windows', condition: named('Window'), sized: false, sizeExpected: true },
  fixture: { folder: 'Fixtures', condition: named('Fixture'), sized: false, sizeExpected: false },
  equipment: {
    folder: 'Equipment',
    condition: named('Equipment'),
    sized: false,
    sizeExpected: false,
  },
}

/** The names the takeoff finds its own layer and value fields by. */
export const COUNT_TAKEOFF_NAMES = Object.freeze({
  layer: 'Count takeoff',
  widthField: 'Schedule width',
  heightField: 'Schedule height',
})

const FIXTURE_SYMBOLS = 'Fixtures may be shown by symbols from a legend rather than tags.'

/** What the count planner reads from. */
export interface CountRecipeContext {
  /** The document as `run` edits it, read anew each time. */
  view(): PdfDocument
  /** The indexes of the tab's own pages (`viewIndexes`). */
  own(): readonly DocumentIndex[]
  indexes: readonly DocumentIndex[]
  findings: readonly SetFinding[]
  elements: readonly DrawingElement[]
  /** The scope's pages. */
  pageIds: readonly string[]
  /** The scope is narrower than the tab, so marks with no tag here are left out. */
  partial: boolean
  links: readonly SetSheetToSheetLink[]
  documentOf(pageId: string): string
}

// ── Finding a run's own points ──────────────────────────────────────────────────────────────────

type Point = { x: number; y: number }

/** A saved point of a count markup. */
export interface CountPoint {
  markupId: string
  pageId: string
  index: number
  at: Point
  /** Its saved mark; '' for a point counted by hand. */
  mark: string
  typeId: string
}

/** Pairs nearest first; each of `tags` and `points` once. */
function pairNearest<T extends { at: Point }>(
  tags: readonly T[],
  points: readonly CountPoint[],
  within: number,
): { tag: T; point: CountPoint }[] {
  const pairs = tags
    .flatMap((tag) => points.map((point) => ({ tag, point, gap: distance(tag.at, point.at) })))
    .filter((pair) => pair.gap <= within)
    .sort((a, b) => a.gap - b.gap)
  const usedTags = new Set<T>()
  const usedPoints = new Set<CountPoint>()
  const out: { tag: T; point: CountPoint }[] = []
  for (const { tag, point } of pairs) {
    if (usedTags.has(tag) || usedPoints.has(point)) continue
    usedTags.add(tag)
    usedPoints.add(point)
    out.push({ tag, point })
  }
  return out
}

/**
 * One sheet's tags of a mark against the points of its conditions there. A point at a tag's place is
 * that tag's, whatever it is marked (a count made by hand on it included). Of the rest, a point
 * saved with the mark takes the nearest tag left, so one moved by hand stays where it is. Tags left
 * are new; points saved with the mark and left have lost their tag. Hand points elsewhere are not
 * this run's.
 */
export function matchPoints<T extends { at: Point }>(
  tags: readonly T[],
  points: readonly CountPoint[],
  mark: string,
): { matched: Map<T, CountPoint>; fresh: T[]; gone: CountPoint[] } {
  const matched = new Map<T, CountPoint>()
  const used = new Set<CountPoint>()
  const take = (pairs: readonly { tag: T; point: CountPoint }[]) => {
    for (const { tag, point } of pairs) {
      matched.set(tag, point)
      used.add(point)
    }
  }
  take(pairNearest(tags, points, LINKED_SHEETS.samePlaceMm))
  const folded = foldMark(mark)
  const own = points.filter((point) => !used.has(point) && foldMark(point.mark) === folded)
  take(
    pairNearest(
      tags.filter((tag) => !matched.has(tag)),
      own,
      Number.POSITIVE_INFINITY,
    ),
  )
  return {
    matched,
    fresh: tags.filter((tag) => !matched.has(tag)),
    gone: own.filter((point) => !used.has(point)),
  }
}

// ── Which tags and sizes ────────────────────────────────────────────────────────────────────────

/**
 * The occurrences of `own` an element counts (see the file comment): those saved in its finding,
 * and the tags of its scale with the most, the finer scale on a tie. `dropped`: the others.
 */
export function countedOccurrences(
  occurrences: readonly DrawingOccurrence[],
  ratioOf: (scale: string) => number | null,
): { kept: DrawingOccurrence[]; dropped: DrawingOccurrence[] } {
  const saved = occurrences.filter((item) => item.from !== 'tag')
  const byScale = new Map<string, DrawingOccurrence[]>()
  for (const item of occurrences) {
    if (item.from !== 'tag') continue
    const scale = item.scale ?? ''
    byScale.set(scale, [...(byScale.get(scale) ?? []), item])
  }
  const order = [...byScale].sort(
    ([scaleA, a], [scaleB, b]) =>
      b.length - a.length || (ratioOf(scaleA) ?? Infinity) - (ratioOf(scaleB) ?? Infinity),
  )
  return {
    kept: [...saved, ...(order[0]?.[1] ?? [])],
    dropped: order.slice(1).flatMap(([, items]) => items),
  }
}

type LevelOrder = (name: string) => number | null

const sidesKey = (size: Pick<ScheduleSize, 'sides'>) => size.sides.join('×')

/** The size a column schedule gives the tag's level, or null when the level picks none. */
export function sizeAtLevel(
  element: DrawingElement,
  level: string | null | undefined,
  levelOrder: LevelOrder,
): ScheduleSize | null {
  const segments = element.schedule?.segments ?? []
  const order = level ? levelOrder(level) : null
  if (order === null) return null
  const ends = (segment: (typeof segments)[number]) => {
    const [a, b] = [levelOrder(segment.fromLevel), levelOrder(segment.toLevel)]
    return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)]
  }
  const covering = segments.filter((segment) => {
    const range = ends(segment)
    return !!range && order >= range[0] && order <= range[1]
  })
  // A splice level ends one segment and starts the next: a plan cuts the column going up.
  const starting = covering.filter((segment) => ends(segment)?.[0] === order)
  const found = covering.length > 1 && starting.length === 1 ? starting : covering
  const sizes = new Map(
    found
      .map((segment) => segmentSizeOf(element, segment))
      .filter((size) => size.sides.length)
      .map((size) => [sidesKey(size), size]),
  )
  return sizes.size === 1 ? [...sizes.values()][0] : null
}

/** The conditions of a mark, at any size, by name (`conditionsOfSize`'s rule). */
const conditionsOfMark = (types: readonly PdfMeasurementType[], base: string) => {
  const wanted = base.trim().toLowerCase()
  return types.filter((type) => {
    if (type.kind !== KIND) return false
    const name = type.name.trim().toLowerCase()
    return name === wanted || name.startsWith(`${wanted} `)
  })
}

// ── The planner ─────────────────────────────────────────────────────────────────────────────────

interface CountTag {
  id: string
  /** The proposal's id; null when its level picks no size, so nothing is proposed. */
  proposal: TakeoffProposal | null
  pageId: string
  at: Point
  index: DocumentIndex
  size: ScheduleSize | null
}

interface CountedMark {
  key: string
  kind: ScheduleKind
  names: CountKindNames
  element: DrawingElement
  tags: CountTag[]
  /** Tags here counted once at another scale. */
  dropped: DrawingOccurrence[]
  /** Occurrences on other PDFs of the project. */
  elsewhere: number
}

const tenth = (mm: number) => Math.round(mm * 10) / 10
const fieldKey = (name: string) => name.trim().toLowerCase()
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

export function createCountRecipePlanner(context: CountRecipeContext): TakeoffRecipePlanner {
  const scope = new Set(context.pageIds)
  const counted = context.elements.flatMap((element) => {
    const kind = kindOfElement(element)
    const names = kind ? COUNT_KINDS[kind] : undefined
    return kind && names && SCHEDULE_KIND_DEFS[kind].takeoff.recipe === RECIPE
      ? [{ element, kind, names }]
      : []
  })
  const allKeys = new Set(counted.map(({ element, kind }) => `${kind}|${foldMark(element.mark)}`))

  let levelOrder: LevelOrder | null = null
  const levelOrderOf = (): LevelOrder => {
    if (levelOrder) return levelOrder
    const { levels } = readLevelList(context.indexes, { findings: context.findings })
    levelOrder = (name) => levelOfName(levels, name)?.order ?? null
    return levelOrder
  }

  function buildMarks(): CountedMark[] {
    const own = new Map(
      context
        .own()
        .filter((index) => index.state !== 'none')
        .map((index) => [index.documentId, index]),
    )
    return counted.map(({ element, kind, names }) => {
      const key = `${kind}|${foldMark(element.mark)}`
      const usable = element.occurrences.filter(
        (item) => own.has(item.documentId) && !item.markupId,
      )
      const { kept, dropped } = countedOccurrences(
        usable,
        (scale) => scaleOfText(scale)?.ratio ?? null,
      )
      const sizes = names.sized ? scheduleSizesOf(element) : []
      const seen = new Set<string>()
      const tags: CountTag[] = []
      for (const occurrence of kept) {
        if (!scope.has(occurrence.pageId)) continue
        const id =
          occurrence.tagId ??
          `${occurrence.pageId}@${occurrence.atMm.x.toFixed(2)},${occurrence.atMm.y.toFixed(2)}`
        const tagKey = `${occurrence.pageId}|${id}`
        if (seen.has(tagKey)) continue
        seen.add(tagKey)
        const index = own.get(occurrence.documentId) as DocumentIndex
        const size =
          sizes.length > 1
            ? sizeAtLevel(
                element,
                viewAt(
                  index.sheets?.find((sheet) => sheet.pageId === occurrence.pageId)?.views,
                  occurrence.atMm,
                )?.level,
                levelOrderOf(),
              )
            : (sizes[0] ?? null)
        const proposal: TakeoffProposal | null =
          sizes.length > 1 && !size
            ? null
            : {
                // With the kind: a tag can read as a door and a window (`shared-tags`).
                id: `${occurrence.pageId}|${id}|${kind}`,
                recipe: RECIPE,
                kind,
                markKey: key,
                mark: element.mark,
                label: names.condition(element.mark),
                documentId: occurrence.documentId,
                pageId: occurrence.pageId,
                tagIds: occurrence.tagId ? [occurrence.tagId] : [],
                geometry: {
                  shape: 'point',
                  at: { x: occurrence.atMm.x, y: occurrence.atMm.y },
                },
              }
        tags.push({
          id,
          proposal,
          pageId: occurrence.pageId,
          at: occurrence.atMm,
          index,
          size,
        })
      }
      return {
        key,
        kind,
        names,
        element,
        tags,
        dropped: dropped.filter((item) => scope.has(item.pageId)),
        elsewhere: element.occurrences.filter((item) => !own.has(item.documentId)).length,
      }
    })
  }

  let marks = buildMarks()

  const sheetName = (pageId: string) => {
    for (const index of context.own())
      for (const sheet of index.sheets ?? [])
        if (sheet.pageId === pageId && sheet.sheetNumber) return sheet.sheetNumber
    const view = context.view()
    const at = view.pages.findIndex((page) => page.id === pageId)
    return view.pages[at]?.label ?? (at >= 0 ? `page ${at + 1}` : pageId)
  }
  const placeAt = (pageId: string, atMm: Point | null = null) => ({
    documentId: context.documentOf(pageId),
    pageId,
    atMm,
  })

  const placeOfSchedule = ({ schedule }: DrawingElement) =>
    schedule ? { documentId: schedule.documentId, pageId: schedule.pageId, atMm: null } : null

  /** The unit family a mark's schedule size is written in. */
  const familyOf = (mark: CountedMark): UnitFamily => {
    const tag = mark.tags[0]
    return (tag && indexFamilyAt(tag.index, tag.pageId, tag.at)) ?? 'imperial'
  }
  const sizeWords = (mark: CountedMark): string | null => {
    const segments = mark.element.schedule?.segments
    if (segments?.length)
      return (
        [...new Set(segments.map((segment) => segment.size).filter(Boolean))].join(', ') || null
      )
    return scheduleSizeText(mark.element, familyOf(mark))
  }

  /** The tag problems of a mark, which the index alone says. */
  function markProblems(mark: CountedMark): TakeoffProblem[] {
    const { element, kind, key, names } = mark
    const problems: TakeoffProblem[] = []
    const schedule = element.schedule
    const atSchedule = placeOfSchedule(element)
    const problem = (
      code: TakeoffProblemCode,
      text: string,
      place: TakeoffProblem['place'] = atSchedule,
    ) => problems.push({ code, text, kind, markKey: key, place })
    if (!mark.tags.length) {
      const first = element.occurrences[0]
      const on = first
        ? { documentId: first.documentId, pageId: first.pageId, atMm: first.atMm }
        : atSchedule
      const says = element.quantity === undefined ? '' : ` The schedule says ${element.quantity}.`
      if (!element.occurrences.length)
        problem(
          'no-tags',
          `No tags on the plans.${says}${kind === 'fixture' ? ` ${FIXTURE_SYMBOLS}` : ''}`,
        )
      else if (mark.elsewhere === element.occurrences.length)
        problem('no-tags', `Its tags are on another PDF of this project.${says}`, on)
      else problem('no-tags', `Its tags are on sheets this tab does not show.${says}`, on)
    } else if (mark.elsewhere)
      problem(
        'on-other-pdf',
        `${plural(mark.elsewhere, 'more tag')} ${mark.elsewhere === 1 ? 'is' : 'are'} on another PDF of this project and ${mark.elsewhere === 1 ? 'counts' : 'count'} there.`,
      )
    if (!context.partial && element.quantity !== undefined && mark.tags.length) {
      const tagged = countedTags(element)
      if (tagged !== element.quantity)
        problem('count-differs', `Schedule says ${element.quantity}, ${tagged} tagged.`)
    }
    const row = schedule?.row
    const hasSize = names.sized
      ? scheduleSizesOf(element).length > 0
      : !!(row?.widthMm || row?.heightMm)
    if (row?.sizeUnread)
      problem(
        'no-size',
        `The size cell “${row.sizeUnread.column}” reads “${row.sizeUnread.text}”, which could not be read as a size.${names.sized ? ' Its condition has no footprint until one is set.' : ''}`,
      )
    else if (!hasSize && names.sizeExpected && schedule)
      problem(
        'no-size',
        names.sized
          ? 'The schedule gives no readable size, so its condition has no footprint until one is set.'
          : 'The schedule gives no readable size, so its condition holds no width or height.',
      )
    for (const tag of mark.tags)
      if (!tag.proposal)
        problem(
          'unplaced',
          `${sheetName(tag.pageId)}: the schedule gives ${names.condition(element.mark)} several sizes, and this tag’s level does not pick one, so it is not counted.`,
          placeAt(tag.pageId, tag.at),
        )
    if (mark.dropped.length) {
      const scales = [...new Set(mark.dropped.map((item) => item.scale).filter(Boolean))]
      problem(
        'other-scale',
        `${plural(mark.dropped.length, 'more tag')} at ${scales.join(', ') || 'another scale'} ${mark.dropped.length === 1 ? 'is' : 'are'} taken as the same elements in another view and not counted again.`,
        placeAt(mark.dropped[0].pageId, mark.dropped[0].atMm),
      )
    }
    return problems
  }

  /** A tag that reads as marks of two counted kinds, so both would count it. */
  function sharedTagProblems(listed: readonly CountedMark[]): TakeoffProblem[] {
    const byTag = new Map<string, CountedMark[]>()
    for (const mark of listed)
      for (const tag of mark.tags) {
        const key = `${tag.pageId}|${tag.id}`
        byTag.set(key, [...(byTag.get(key) ?? []), mark])
      }
    const seen = new Set<string>()
    const problems: TakeoffProblem[] = []
    for (const holders of byTag.values()) {
      if (holders.length < 2) continue
      for (const mark of holders) {
        if (seen.has(mark.key)) continue
        seen.add(mark.key)
        const others = holders
          .filter((other) => other !== mark)
          .map((other) => other.names.condition(other.element.mark))
        problems.push({
          code: 'shared-tags',
          text: `Its tags also read as ${others.join(' and ')}, so both count them. Untick the one they are not.`,
          kind: mark.kind,
          markKey: mark.key,
          place: null,
        })
      }
    }
    return problems
  }

  /** Whole-kind problems: the schedule's total, and few fixture tags. */
  function kindProblems(listed: readonly CountedMark[]): TakeoffProblem[] {
    if (context.partial) return []
    const problems: TakeoffProblem[] = []
    for (const kind of new Set(listed.map((mark) => mark.kind))) {
      const own = listed.filter((mark) => mark.kind === kind)
      const quantities = own.map((mark) => mark.element.quantity)
      if (quantities.every((quantity) => quantity !== undefined)) {
        const says = quantities.reduce<number>((sum, quantity) => sum + (quantity ?? 0), 0)
        const tagged = own.reduce((sum, mark) => sum + countedTags(mark.element), 0)
        if (says !== tagged)
          problems.push({
            code: 'count-differs',
            text: `Schedule says ${says}, ${tagged} tagged.`,
            short: `Schedule says ${says}`,
            kind,
            markKey: null,
            place: null,
          })
      }
      if (kind === 'fixture') {
        const tags = own.reduce((sum, mark) => sum + mark.tags.length, 0)
        const without = own.filter((mark) => !mark.tags.length).length
        if (tags < own.length || without * 2 > own.length)
          problems.push({
            code: 'symbols-likely',
            text: `${tags ? `Only ${plural(tags, 'tag')}` : 'No tags'} for ${plural(own.length, 'fixture mark')}. ${FIXTURE_SYMBOLS} This count may be low, or none at all.`,
            short: 'May be shown by symbols',
            kind,
            markKey: null,
            place: null,
          })
      }
    }
    return problems
  }

  function survey(): RecipeSurvey {
    marks = buildMarks()
    const listed: CountedMark[] = []
    const noTagsHere: Partial<Record<ScheduleKind, number>> = {}
    for (const mark of marks) {
      if (!mark.tags.length && context.partial) {
        noTagsHere[mark.kind] = (noTagsHere[mark.kind] ?? 0) + 1
        continue
      }
      listed.push(mark)
    }
    const known = new Set(
      context.own().flatMap((index) => (index.sheets ?? []).map((item) => item.pageId)),
    )
    const missing = context.pageIds.filter((pageId) => !known.has(pageId)).length
    const problems: TakeoffProblem[] = [
      ...listed.flatMap(markProblems),
      ...sharedTagProblems(listed),
      ...kindProblems(listed),
      ...(missing
        ? [
            {
              code: 'not-indexed' as const,
              text: `${missing} ${missing === 1 ? 'sheet is' : 'sheets are'} not indexed yet, so ${missing === 1 ? 'its' : 'their'} tags are not counted.`,
              kind: null,
              markKey: null,
              place: null,
            },
          ]
        : []),
    ]
    const surveyed: TakeoffMarkSurvey[] = listed.map((mark) => ({
      key: mark.key,
      kind: mark.kind,
      mark: mark.element.mark,
      size: sizeWords(mark),
      tags: mark.tags.length,
      selectable: mark.tags.length > 0,
      placedNoun: { one: 'point', many: 'points' },
    }))
    return {
      recipe: RECIPE,
      kinds: [...new Set(marks.map((mark) => mark.kind))].sort(),
      marks: surveyed,
      noTagsHere,
      problems,
      pageIds: [...new Set(listed.flatMap((mark) => mark.tags.map((tag) => tag.pageId)))],
    }
  }

  /** Marks whose saved points name a mark no schedule lists now. */
  function unlistedPoints(view: PdfDocument): TakeoffProblem[] {
    const prefix = Object.entries(COUNT_KINDS).map(
      ([kind, names]) => [kind as ScheduleKind, names.condition('').trim().toLowerCase()] as const,
    )
    const typeName = new Map(view.records.measurementTypes.map((type) => [type.id, type.name]))
    const problems: TakeoffProblem[] = []
    for (const markup of view.records.markups) {
      if (markup.kind !== KIND || !scope.has(markup.pageId)) continue
      const name = (typeName.get(markup.typeId ?? '') ?? '').trim().toLowerCase()
      const kind = prefix.find(([, word]) => name.startsWith(`${word} `))?.[0]
      if (!kind) continue
      const gone = (markup.geometry.marks ?? []).filter(
        (mark) => mark && !allKeys.has(`${kind}|${foldMark(mark)}`),
      )
      if (!gone.length) continue
      problems.push({
        code: 'tag-gone',
        text: `${sheetName(markup.pageId)}: ${plural(gone.length, 'counted point')} of ${[...new Set(gone)].join(', ')} ${gone.length === 1 ? 'has' : 'have'} no schedule row now. Kept.`,
        kind,
        markKey: null,
        place: placeAt(markup.pageId, markup.geometry.points[0] ?? null),
      })
    }
    return problems
  }

  function plan(
    choice: TakeoffChoice | null,
    stamp: { author: string; now: string } = { author: '', now: new Date().toISOString() },
  ): RecipePlan | string {
    const view = context.view()
    const { records } = view
    const statuses = new Map<string, TakeoffProposalStatus>()
    const problems: TakeoffProblem[] = choice ? [] : unlistedPoints(view)
    const steps: HistoryMutation<PdfDocument>[] = []
    const types = new Map(records.measurementTypes.map((type) => [type.id, type]))

    const pointsOfType = new Map<string, CountPoint[]>()
    const markedMarkups = new Map<string, Extract<PdfMarkup, { kind: typeof KIND }>>()
    for (const markup of records.markups) {
      if (markup.kind !== KIND || !markup.typeId) continue
      const { geometry, typeId } = markup
      const list = pointsOfType.get(typeId) ?? []
      geometry.points.forEach((at, index) =>
        list.push({
          markupId: markup.id,
          pageId: markup.pageId,
          index,
          at,
          mark: geometry.marks?.[index] ?? '',
          typeId,
        }),
      )
      pointsOfType.set(typeId, list)
      // New points join the sheet's count of the condition this takeoff made.
      const key = `${markup.pageId}|${typeId}`
      if (!markup.locked && geometry.marks?.some(Boolean) && !markedMarkups.has(key))
        markedMarkups.set(key, markup)
    }

    // New folders, fields and conditions, made only for points that need them.
    const folders = new Map<string, string>()
    const folderOf = (names: CountKindNames) => {
      const known = folders.get(names.folder)
      if (known) return known
      const all = records.takeoffFolders
      const found =
        (names.target ? groupFolderOf(all, names.target) : undefined) ??
        folderNamedBy(all, names.folder)
      const id = found?.id ?? newPdfId()
      if (!found) steps.push(addTakeoffFolderMutation(names.folder, null, { newId: () => id }))
      folders.set(names.folder, id)
      return id
    }
    const fields = new Map<string, string | null>()
    const lengthField = (name: string): string | null => {
      const known = fields.get(name)
      if (known !== undefined) return known
      const held = (records.fields ?? []).find((field) => fieldKey(field.name) === fieldKey(name))
      if (held) {
        fields.set(name, held.kind === 'length' ? held.id : null)
        return fields.get(name) as string | null
      }
      const id = newPdfId()
      steps.push(addFieldMutation({ id, name, kind: 'length' }))
      fields.set(name, id)
      return id
    }
    const addCondition = (
      name: string,
      names: CountKindNames,
      values: PdfMeasurementValuesPatch | undefined,
    ) => {
      const folderId = folderOf(names)
      const id = newPdfId()
      steps.push((candidate, base) =>
        addConditionMutation(
          {
            kind: KIND,
            name,
            folderId,
            ...(values ? { values } : {}),
            // A mark's color of its own, or a sheet of counts reads as one thing.
            swatch: nextConditionSwatch(candidate),
          },
          { newId: () => id, onAdded: () => {} },
        )(candidate, base),
      )
      return id
    }

    /** The row's width and height as field defaults of a Symbol condition. */
    const rowValues = (mark: CountedMark): PdfMeasurementValuesPatch | undefined => {
      const row = mark.element.schedule?.row
      const defaults: NonNullable<PdfMeasurementValuesPatch['fieldDefaults']> = {}
      for (const [mm, name] of [
        [row?.widthMm, COUNT_TAKEOFF_NAMES.widthField],
        [row?.heightMm, COUNT_TAKEOFF_NAMES.heightField],
      ] as const) {
        if (!mm) continue
        const id = lengthField(name)
        if (id) defaults[id] = { kind: 'constant', value: tenth(mm) }
      }
      return Object.keys(defaults).length ? { fieldDefaults: defaults } : undefined
    }

    /** Where a row's value differs from what a Symbol condition already holds, a problem. */
    const heldDiffers = (mark: CountedMark, type: PdfMeasurementType): string | null => {
      const row = mark.element.schedule?.row
      for (const [mm, name, word] of [
        [row?.widthMm, COUNT_TAKEOFF_NAMES.widthField, 'width'],
        [row?.heightMm, COUNT_TAKEOFF_NAMES.heightField, 'height'],
      ] as const) {
        const field = (records.fields ?? []).find((item) => fieldKey(item.name) === fieldKey(name))
        const held = field && type.fieldDefaults?.[field.id]
        if (
          mm &&
          held?.kind === 'constant' &&
          typeof held.value === 'number' &&
          Math.abs(held.value - mm) > 1
        )
          return word
      }
      return null
    }

    /** The condition already at a mark's size, once per size: a tick plans again. */
    const atSize = new Map<string, string | undefined>()
    const sameOfSize = (mark: CountedMark, base: string, size: ScheduleSize) => {
      const key = `${mark.key}|${sidesKey(size)}`
      if (!atSize.has(key))
        atSize.set(key, conditionsOfSize(view, { kind: KIND, base, sides: size.sides }).same?.id)
      return atSize.get(key)
    }

    const conditionIds = new Map<string, string>()
    const conditionFor = (mark: CountedMark, size: ScheduleSize | null): string => {
      const key = `${mark.key}|${size ? sidesKey(size) : ''}`
      const known = conditionIds.get(key)
      if (known) return known
      const base = mark.names.condition(mark.element.mark)
      const exact = conditionsOfMark(records.measurementTypes, base).find(
        (type) => type.name.trim().toLowerCase() === base.trim().toLowerCase(),
      )
      let id: string
      if (!mark.names.sized) id = exact?.id ?? addCondition(base, mark.names, rowValues(mark))
      else if (!size) {
        const { same } = conditionsOfSize(view, { kind: KIND, base, sides: [] })
        id = same?.id ?? exact?.id ?? addCondition(base, mark.names, undefined)
      } else {
        const { same, others } = conditionsOfSize(view, {
          kind: KIND,
          base,
          sides: size.sides,
          ...(size.heightMm ? { heightMm: size.heightMm } : {}),
        })
        const text = sizeNameText(size.sides)
        const name =
          text && (mark.names.alwaysSized || others.length > 0 || exact) ? `${base} ${text}` : base
        id =
          same?.id ??
          addCondition(name, mark.names, {
            ...familySizeValues(KIND, size.sides),
            ...(size.heightMm ? { quantities: { heightMm: tenth(size.heightMm) } } : {}),
          })
      }
      conditionIds.set(key, id)
      return id
    }

    // A sheet at the coarse end of a link goes after its fine end, which then counts the tag.
    const coarse = new Set(context.links.map((link) => link.to.pageId))
    const pageOrder = (a: string, b: string) => Number(coarse.has(a)) - Number(coarse.has(b))

    const newPoints = new Map<
      string,
      { pageId: string; typeId: string; points: Point[]; marks: string[] }
    >()
    const scaled = new Set<string>()
    const scales: HistoryMutation<PdfDocument>[] = []
    const unscaled = new Set<string>()

    /** A point of the mark on a sheet linked to this page, at this tag's place (counted once). */
    const onLinkedSheet = (mark: CountedMark, tag: CountTag, planned: Map<string, Point[]>) => {
      if (!context.links.length) return false
      const base = mark.names.condition(mark.element.mark)
      const held = conditionsOfMark(records.measurementTypes, base).flatMap(
        (type) => pointsOfType.get(type.id) ?? [],
      )
      for (const { link, from } of linksOnto(
        context.links,
        context.documentOf(tag.pageId),
        tag.pageId,
      )) {
        const other = from === 'pdf' ? link.pdf : link.to
        if (
          !view.pages.some((page) => page.id === other.pageId) ||
          other.documentId !== context.documentOf(other.pageId)
        )
          continue
        const map = linkMapMm(link, from === 'pdf' ? 'to' : 'pdf')
        if (!map) continue
        const at = map(tag.at)
        const near = (point: Point) => distance(point, at) <= LINKED_SHEETS.samePlaceMm
        if (
          held.some((point) => point.pageId === other.pageId && near(point.at)) ||
          (planned.get(other.pageId) ?? []).some(near)
        )
          return true
      }
      return false
    }

    for (const mark of marks) {
      const taken = !choice || choice.marks.has(mark.key)
      if (!taken) continue
      const base = mark.names.condition(mark.element.mark)
      const ofMark = conditionsOfMark(records.measurementTypes, base)
      const points = ofMark.flatMap((type) => pointsOfType.get(type.id) ?? [])
      const pointsOn = (pageId: string) => points.filter((point) => point.pageId === pageId)
      const pages = [
        ...new Set([
          ...mark.tags.map((tag) => tag.pageId),
          ...points.map((point) => point.pageId).filter((pageId) => scope.has(pageId)),
        ]),
      ].sort(pageOrder)
      const planned = new Map<string, Point[]>()
      const stayOnOther = new Map<string, number>()
      for (const pageId of pages) {
        const tags = mark.tags.filter((tag) => tag.pageId === pageId)
        const { matched, fresh, gone } = matchPoints(tags, pointsOn(pageId), mark.element.mark)
        for (const [tag, point] of matched) {
          if (!tag.proposal || !choiceTakes(choice, tag.proposal)) continue
          statuses.set(tag.proposal.id, 'unchanged')
          if (!mark.names.sized || !tag.size) continue
          if (sameOfSize(mark, base, tag.size) !== point.typeId)
            stayOnOther.set(point.typeId, (stayOnOther.get(point.typeId) ?? 0) + 1)
        }
        for (const tag of fresh) {
          if (!tag.proposal || !choiceTakes(choice, tag.proposal)) continue
          if (onLinkedSheet(mark, tag, planned)) {
            statuses.set(tag.proposal.id, 'on-linked-sheet')
            problems.push({
              code: 'on-linked-sheet',
              text: `${sheetName(pageId)}: already counted on a linked sheet, so it is counted there and left out here.`,
              kind: mark.kind,
              markKey: mark.key,
              place: placeAt(pageId, tag.at),
            })
            continue
          }
          statuses.set(tag.proposal.id, 'new')
          const typeId = conditionFor(mark, tag.size)
          const groupKey = `${pageId}|${typeId}`
          const group = newPoints.get(groupKey) ?? { pageId, typeId, points: [], marks: [] }
          group.points.push(tag.at)
          group.marks.push(mark.element.mark)
          newPoints.set(groupKey, group)
          planned.set(pageId, [...(planned.get(pageId) ?? []), tag.at])
          // A footprint is drawn at scale, so a sheet with none needs one; a symbol does not.
          if (!mark.names.sized || !tag.size || scaled.has(pageId) || unscaled.has(pageId)) continue
          if (scaleAt(view, pageId, tag.at)) continue
          const ratio = indexRatioAt(tag.index, pageId, tag.at)
          if (!ratio) {
            unscaled.add(pageId)
            problems.push({
              code: 'no-scale',
              text: `${sheetName(pageId)} has no scale, so footprints counted there have no size on the sheet until it is calibrated. The count stands.`,
              kind: mark.kind,
              markKey: null,
              place: placeAt(pageId),
            })
            continue
          }
          const family = indexFamilyAt(tag.index, pageId, tag.at) ?? 'imperial'
          const input = ratioScaleInput(ratio, family, defaultMeasureFormat(family))
          scales.push(setScaleMutation({ kind: 'page' }, [pageId], input))
          scaled.add(pageId)
          problems.push({
            code: 'scale-given',
            text: `${sheetName(pageId)} has no scale here and will be given its view’s, 1:${Number(input.ratio.toPrecision(6))}.`,
            kind: mark.kind,
            markKey: null,
            place: placeAt(pageId),
          })
        }
        if (gone.length)
          problems.push({
            code: 'tag-gone',
            text: `${sheetName(pageId)}: ${plural(gone.length, 'counted point')} ${gone.length === 1 ? 'has' : 'have'} no tag now. ${gone.length === 1 ? 'It stays' : 'They stay'}; remove ${gone.length === 1 ? 'it' : 'them'} by hand if the ${gone.length === 1 ? 'element is' : 'elements are'} gone.`,
            kind: mark.kind,
            markKey: mark.key,
            place: placeAt(pageId, gone[0].at),
          })
      }
      for (const [typeId, count] of stayOnOther) {
        const sizes = [...new Set(mark.tags.flatMap((tag) => (tag.size ? [tag.size] : [])))]
        problems.push({
          code: 'old-size',
          text: `${plural(count, 'counted point')} ${count === 1 ? 'stays' : 'stay'} on ${types.get(typeId)?.name ?? 'another condition'}, while the schedule reads ${[...new Set(sizes.map((size) => sizeNameText(size.sides)))].join(', ')}. Move ${count === 1 ? 'it' : 'them'} by hand if the size changed.`,
          kind: mark.kind,
          markKey: mark.key,
          place: placeOfSchedule(mark.element),
        })
      }
      if (!mark.names.sized) {
        const exact = ofMark.find((type) => type.name.trim().toLowerCase() === base.toLowerCase())
        const word = exact && heldDiffers(mark, exact)
        if (word)
          problems.push({
            code: 'old-size',
            text: `${exact.name} holds another ${word} than the schedule now gives. It is left as it is.`,
            kind: mark.kind,
            markKey: mark.key,
            place: placeOfSchedule(mark.element),
          })
      }
    }

    if (!steps.length && !newPoints.size && !scales.length)
      return {
        mutate: null,
        statuses,
        problems,
        markupIds: [],
        scalesGiven: 0,
        scalePageIds: [],
        depthsNeeded: 0,
      }

    const layer = view.layers.find(
      (entry) => fieldKey(entry.name) === fieldKey(COUNT_TAKEOFF_NAMES.layer),
    )
    const layerId = layer?.id ?? newPdfId()
    const markupIds: string[] = []
    const appended: { id: string; group: { points: Point[]; marks: string[] } }[] = []
    const created: {
      id: string
      pageId: string
      typeId: string
      points: Point[]
      marks: string[]
    }[] = []
    for (const [key, group] of newPoints) {
      const held = markedMarkups.get(key)
      const id = held?.id ?? newPdfId()
      markupIds.push(id)
      if (held) appended.push({ id, group })
      else created.push({ id, ...group })
    }
    const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
      if (created.length && !layer)
        addLayerMutation(COUNT_TAKEOFF_NAMES.layer, { newId: () => layerId })(candidate, base)
      for (const step of scales) step(candidate, base)
      for (const step of steps) step(candidate, base)
      if (appended.length)
        setMarkupGeometriesMutation(
          appended.map(({ id, group }) => {
            const markup = records.markups.find((item) => item.id === id) as Extract<
              PdfMarkup,
              { kind: typeof KIND }
            >
            const values = countPointValues(markup.geometry)
            return {
              id,
              geometry: countGeometry([...markup.geometry.points, ...group.points], {
                ...values,
                marks: [...values.marks, ...group.marks],
              }) as never,
            }
          }),
          { now: stamp.now },
        )(candidate, base)
      if (created.length)
        addMarkupsMutation(
          created.map(
            ({ id, pageId, typeId, points, marks: pointMarks }) =>
              ({
                ...(createMeasurementMarkup(
                  candidate,
                  {
                    kind: KIND,
                    pageId,
                    geometry: countGeometry(points, { marks: pointMarks }),
                    author: stamp.author,
                    at: stamp.now,
                    typeId,
                  },
                  () => id,
                ) as PdfMarkup),
                layerId,
              }) as PdfMarkup,
          ),
          { now: stamp.now },
        )(candidate, base)
    }
    return {
      mutate,
      statuses,
      problems,
      markupIds,
      scalesGiven: scaled.size,
      scalePageIds: [...scaled],
      depthsNeeded: 0,
    }
  }

  return {
    recipe: RECIPE,
    noun: { one: 'count', many: 'counts' },
    survey,
    // Nothing to read: the sheets are loaded by the host, the tags are in the index.
    readPage: async () => {},
    proposals: () =>
      marks.flatMap((mark) => mark.tags.flatMap((tag) => (tag.proposal ? [tag.proposal] : []))),
    readProblems: () => [],
    plan,
  }
}
