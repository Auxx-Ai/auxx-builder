/**
 * The `linear` recipe of Take off from schedules…: beams and grade beams, over the same placement
 * and plan as `takeoff_beams` (`./beams.ts`, `../agent/beam-takeoff-plan.ts`), neither rewritten.
 * It adds what the toast hid (TFI13), each with its place: marks with no depth, unplaced tags with
 * why, sheets to be given a scale, locked markups, beams on linked sheets, and a re-run's new,
 * changed and unchanged (TFI11). A mark that places nothing says why (the plan's steel risk).
 */
import type { PageLinework } from '../../integrations/pdf/linework'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { formatLength, type UnitFamily } from '../../units/length'
import {
  type BeamTakeoffPage,
  BEAM_TAKEOFF_NAMES,
  planBeamTakeoff,
} from '../agent/beam-takeoff-plan'
import type { BeamTag, PlacedBeam, UnplacedBeamTag } from '../drawing/beam-edges'
import { foldMark } from '../drawing/schedule'
import { scaleAt } from '../measure/scale'
import type { ScheduleKind } from '../drawing/schedule-kinds'
import type { PdfDocument } from '../model/document'
import {
  type BeamPage,
  beamTagPages,
  type BeamTagPage,
  indexFamilyAt,
  inPlanView,
  isBeamElement,
  placeBeamPage,
} from './beams'
import type { DrawingElement } from './elements'
import type { DocumentIndex } from './index-view'
import {
  choiceTakes,
  kindOfElement,
  type RecipePlan,
  type RecipeSurvey,
  type TakeoffChoice,
  type TakeoffMarkSurvey,
  type TakeoffPlace,
  type TakeoffProblem,
  type TakeoffProposal,
  type TakeoffProposalStatus,
  type TakeoffRecipePlanner,
} from './schedule-takeoff'

/** What the linear planner reads from. */
export interface LinearRecipeContext {
  /** The document as `run` edits it, read anew each time. */
  view(): PdfDocument
  /** The indexes of the tab's own pages (`viewIndexes`). */
  own(): readonly DocumentIndex[]
  elements: readonly DrawingElement[]
  /** The scope's pages. */
  pageIds: readonly string[]
  /** The scope is narrower than the tab, so marks with no tag here are left out. */
  partial: boolean
  /** A page's linework, with paths. */
  linework(pageId: string): Promise<PageLinework>
  links: readonly SetSheetToSheetLink[]
  documentOf(pageId: string): string
  /** What was placed before, by page: a dialog reopened does not read again. */
  cache: Map<string, { signature: string; page: BeamPage }>
}

const RECIPE = 'linear' as const
const markKeyOf = (kind: ScheduleKind, mark: string) => `${kind}|${foldMark(mark)}`
const centre = (box: BeamTag['boxMm']) => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})

/** What is read depends on the tags' places, widths and scales, not on the markups. */
const signatureOf = (tags: readonly BeamTag[]) =>
  JSON.stringify(tags.map((tag) => [tag.id, tag.ratio, tag.widthMm, tag.depthMm, tag.depthVaries]))

/** Why a tag could not be placed, in a person's words. */
export function unplacedWhy(item: UnplacedBeamTag): string {
  if (item.reason === 'in-column') return 'The tag’s strip is all columns.'
  if (item.reason === 'too-short')
    return 'The piece holding the tag is shorter than the beam is wide.'
  return item.widthPaperMm === null
    ? 'No pair of parallel lines that looks like a beam near the tag.'
    : 'No two parallel lines at the schedule’s width near the tag.'
}

/**
 * Why a mark placed nothing, rather than a low number. Steel usually lands in the first case: a
 * schedule size with no width, and beams drawn as one line.
 */
export function placesNothingWhy(
  tags: number,
  unplaced: readonly UnplacedBeamTag[],
  hasWidth: boolean,
  hasScale: boolean,
): string {
  const on = tags === 1 ? 'its tag' : `its ${tags} tags`
  if (unplaced.length && unplaced.every((item) => item.reason === 'in-column'))
    return `Places nothing: ${on} sit on columns, with no beam left to follow.`
  if (unplaced.length && unplaced.every((item) => item.reason === 'too-short'))
    return `Places nothing: the pieces near ${on} are shorter than the beam is wide.`
  if (!hasWidth)
    return `Places nothing: the schedule gives no width, and nothing near ${on} is a pair of parallel lines. A beam drawn as one line cannot be placed.`
  if (!hasScale)
    return `Places nothing: the sheet has no scale to turn the schedule’s width into a distance on paper, and no likely pair of lines is near ${on}.`
  return `Places nothing: no two parallel lines at the schedule’s width are near ${on}. A beam drawn as one line, or at another width, cannot be placed.`
}

/** The schedule's size: as written, else from its sides. */
export function scheduleSizeText(element: DrawingElement, family: UnitFamily): string | null {
  const row = element.schedule?.row
  if (!row) return null
  if (row.size) return row.size
  if (row.sizeUnread) return row.sizeUnread.text
  const side = (mm: number | undefined, word: string | undefined) =>
    mm != null
      ? formatLength(
          mm,
          family === 'metric' ? 'metric' : 'imperial',
          family === 'metric' ? {} : { notation: 'marks', imperialDenominator: 8 },
        )
      : (word ?? null)
  const sides = [side(row.widthMm, row.varies?.width), side(row.depthMm, row.varies?.depth)].filter(
    (text): text is string => !!text,
  )
  return sides.length ? sides.join(' × ') : null
}

/** The planner over `context`; one per scope of one dialog opening. */
export function createLinearRecipePlanner(context: LinearRecipeContext): TakeoffRecipePlanner {
  const beamElements = context.elements.filter(isBeamElement)
  /** The kind a mark is listed under; a mark in two schedules stays one condition, as it does. */
  const kindOfMark = new Map<string, ScheduleKind>()
  for (const element of beamElements) {
    const folded = foldMark(element.mark)
    if (!kindOfMark.has(folded)) kindOfMark.set(folded, kindOfElement(element) ?? 'beam')
  }
  const keyOfMark = (mark: string) => markKeyOf(kindOfMark.get(foldMark(mark)) ?? 'beam', mark)
  const kindOf = (mark: string) => kindOfMark.get(foldMark(mark)) ?? 'beam'

  const tagPagesOf = (view: PdfDocument): BeamTagPage[] =>
    context.pageIds.length
      ? beamTagPages(
          view,
          context.own().filter((index) => index.state !== 'none'),
          beamElements,
          { pageIds: context.pageIds },
        )
      : []

  let tagPages = tagPagesOf(context.view())
  const tagPageOf = () => new Map(tagPages.map((page) => [page.pageId, page]))
  let tagPageAt = tagPageOf()
  const reads = new Map<string, BeamPage>()
  const unread = new Map<string, string>()
  /** Asked for every proposal and problem; the lists are kept until another page is read. */
  let kept: { proposals: TakeoffProposal[]; problems: TakeoffProblem[] } | null = null
  const documentOfPage = (pageId: string) =>
    tagPageAt.get(pageId)?.index.documentId ?? context.documentOf(pageId)
  const sheetNumbers = new Map<string, string>()
  for (const index of context.own())
    for (const sheet of index.sheets ?? [])
      if (sheet.sheetNumber && !sheetNumbers.has(sheet.pageId))
        sheetNumbers.set(sheet.pageId, sheet.sheetNumber)
  const sheetName = (pageId: string) => {
    const number = sheetNumbers.get(pageId)
    if (number) return number
    const view = context.view()
    const at = view.pages.findIndex((page) => page.id === pageId)
    return view.pages[at]?.label ?? (at >= 0 ? `page ${at + 1}` : pageId)
  }
  const placeOf = (pageId: string, atMm: TakeoffPlace['atMm'] = null): TakeoffPlace => ({
    documentId: documentOfPage(pageId),
    pageId,
    atMm,
  })

  const elementOfKey = new Map<string, DrawingElement>()
  for (const element of beamElements) {
    const key = keyOfMark(element.mark)
    if (!elementOfKey.has(key)) elementOfKey.set(key, element)
  }

  function survey(): RecipeSurvey {
    const view = context.view()
    tagPages = tagPagesOf(view)
    tagPageAt = tagPageOf()
    kept = null
    const own = context.own()
    const ownDocuments = new Set(own.map((index) => index.documentId))
    const tagCount = new Map<string, number>()
    let family: UnitFamily | null = null
    for (const page of tagPages)
      for (const tag of page.tags) {
        const key = keyOfMark(tag.mark)
        tagCount.set(key, (tagCount.get(key) ?? 0) + 1)
        family ??= indexFamilyAt(page.index, page.pageId, centre(tag.boxMm))
      }
    const marks: TakeoffMarkSurvey[] = []
    const problems: TakeoffProblem[] = []
    const noTagsHere: Partial<Record<ScheduleKind, number>> = {}
    for (const [key, element] of elementOfKey) {
      const kind = kindOf(element.mark)
      const tags = tagCount.get(key) ?? 0
      if (!tags && context.partial) {
        noTagsHere[kind] = (noTagsHere[kind] ?? 0) + 1
        continue
      }
      marks.push({
        key,
        kind,
        mark: element.mark,
        size: scheduleSizeText(element, family ?? 'imperial'),
        tags,
        selectable: tags > 0,
      })
      if (tags) continue
      const first = element.occurrences[0]
      const inOwn = element.occurrences.filter((item) => ownDocuments.has(item.documentId))
      const problem = (text: string, at = first): TakeoffProblem => ({
        code: 'no-tags',
        text,
        kind,
        markKey: key,
        place: at ? { documentId: at.documentId, pageId: at.pageId, atMm: at.atMm } : null,
      })
      if (!element.occurrences.length) problems.push(problem('No tags on the plans.'))
      else if (!inOwn.length) problems.push(problem('Its tags are on another PDF of this project.'))
      else if (/^\d+$/.test(element.mark.trim()))
        problems.push(
          problem(
            'A bare number reads as a keynote or detail number on plans, so its tags are not taken off.',
            inOwn[0],
          ),
        )
      else {
        const index = own.find((item) => item.documentId === inOwn[0].documentId)
        const outside = index && inOwn.every((item) => !inPlanView(index, item.pageId, item.atMm))
        problems.push(
          problem(
            outside
              ? 'Its tags are only outside plan views (a section, a detail or a schedule).'
              : 'Its tags are on sheets this tab does not show.',
            inOwn[0],
          ),
        )
      }
    }
    // A sheet of the scope the index has not read: its tags are not in these numbers.
    const known = new Set(own.flatMap((index) => (index.sheets ?? []).map((item) => item.pageId)))
    const missing = context.pageIds.filter((pageId) => !known.has(pageId)).length
    if (missing)
      problems.push({
        code: 'not-indexed',
        text: `${missing} ${missing === 1 ? 'sheet is' : 'sheets are'} not indexed yet, so ${missing === 1 ? 'its' : 'their'} tags are not counted.`,
        kind: null,
        markKey: null,
        place: null,
      })
    const kinds = [...new Set(kindOfMark.values())].sort()
    return {
      recipe: RECIPE,
      kinds,
      marks,
      noTagsHere,
      problems,
      pageIds: tagPages.map((page) => page.pageId),
    }
  }

  async function readPage(pageId: string): Promise<void> {
    const entry = tagPageAt.get(pageId)
    if (!entry) return
    kept = null
    const signature = signatureOf(entry.tags)
    const before = context.cache.get(pageId)
    if (before?.signature === signature) {
      reads.set(pageId, before.page)
      return
    }
    try {
      const page = placeBeamPage(entry, await context.linework(pageId))
      context.cache.set(pageId, { signature, page })
      reads.set(pageId, page)
    } catch (error) {
      unread.set(pageId, error instanceof Error ? error.message : String(error))
    }
  }

  /** Each read page's scale as a review last saw it, at its first tag. */
  const scalesSeen = new Map<string, number>()
  function stale(): string | null {
    const view = context.view()
    const now = new Map(tagPagesOf(view).map((page) => [page.pageId, page]))
    const places = (tags: readonly BeamTag[]) =>
      JSON.stringify(tags.map((tag) => [tag.id, tag.widthMm, tag.depthMm, tag.depthVaries]))
    for (const [pageId, page] of reads) {
      const entry = now.get(pageId)
      if (!entry || places(entry.tags) !== places(page.tags))
        return `${sheetName(pageId)} changed, so the review ended. Open it again to see what differs.`
      // A scale given by an Accept, or taken away by its Undo, is no change of the reading: only one
      // scale becoming another moves what the proposals rest on.
      const first = page.tags[0]
      const ratio = first ? scaleAt(view, pageId, centre(first.boxMm))?.ratio : undefined
      if (!ratio) continue
      const seen = scalesSeen.get(pageId)
      if (seen && Math.abs(ratio - seen) > seen * 1e-3)
        return `The scale of ${sheetName(pageId)} changed, so the review ended. Open it again to see what differs.`
      scalesSeen.set(pageId, ratio)
    }
    return null
  }

  const proposalId = (pageId: string, beam: PlacedBeam) => `${pageId}|${beam.tagIds[0]}`
  const proposalOf = (page: BeamPage, beam: PlacedBeam): TakeoffProposal => ({
    id: proposalId(page.pageId, beam),
    recipe: RECIPE,
    kind: kindOf(beam.mark),
    markKey: keyOfMark(beam.mark),
    mark: beam.mark,
    label: BEAM_TAKEOFF_NAMES.condition(beam.mark),
    documentId: documentOfPage(page.pageId),
    pageId: page.pageId,
    tagIds: [...beam.tagIds],
    geometry: {
      shape: 'line',
      points: [
        { x: beam.from.x, y: beam.from.y },
        { x: beam.to.x, y: beam.to.y },
      ],
      widthPaperMm: beam.widthPaperMm,
    },
  })

  function findReadProblems(): TakeoffProblem[] {
    const problems: TakeoffProblem[] = []
    for (const [pageId, message] of unread)
      problems.push({
        code: 'page-unread',
        text: `${sheetName(pageId)} could not be read: ${message}`,
        kind: kindOf(tagPageAt.get(pageId)?.tags[0]?.mark ?? ''),
        markKey: null,
        place: placeOf(pageId),
      })
    const failed = new Map<string, UnplacedBeamTag[]>()
    const placedMarks = new Set<string>()
    const widthFromDrawing = new Set<string>()
    for (const page of reads.values()) {
      const tagAt = new Map(page.tags.map((tag) => [tag.id, centre(tag.boxMm)]))
      for (const item of page.placed.unplaced) {
        const key = keyOfMark(item.mark)
        failed.set(key, [...(failed.get(key) ?? []), item])
        problems.push({
          code: 'unplaced',
          text: `${sheetName(page.pageId)}: ${unplacedWhy(item)}`,
          kind: kindOf(item.mark),
          markKey: key,
          place: placeOf(page.pageId, tagAt.get(item.tagId) ?? null),
        })
      }
      for (const overlap of page.placed.overlaps)
        problems.push({
          code: 'overlap',
          text: `${sheetName(page.pageId)}: ${overlap.marks[0]} and ${overlap.marks[1]} tag one run. Both are kept, so that length counts twice.`,
          kind: kindOf(overlap.marks[1]),
          markKey: keyOfMark(overlap.marks[1]),
          place: placeOf(page.pageId, tagAt.get(overlap.tagIds[1]) ?? null),
        })
      const noLength = page.beams.filter((beam) => beam.lengthMm === null)
      if (noLength.length && !page.ratio)
        problems.push({
          code: 'no-scale',
          text: `${sheetName(page.pageId)} has no scale, so ${noLength.length === 1 ? 'the beam' : `${noLength.length} beams`} placed there will have no length until it is calibrated.`,
          kind: kindOf(noLength[0].mark),
          markKey: null,
          place: placeOf(page.pageId),
        })
      for (const beam of page.beams) {
        const key = keyOfMark(beam.mark)
        placedMarks.add(key)
        if (beam.widthFrom !== 'drawing' || widthFromDrawing.has(key)) continue
        widthFromDrawing.add(key)
        problems.push({
          code: 'width-from-drawing',
          text: 'The schedule gives no width, so the width was read from the drawing.',
          kind: kindOf(beam.mark),
          markKey: key,
          place: placeOf(page.pageId, beam.from),
        })
      }
    }
    // Only once every page holding the mark's tags is read: until then it may still place.
    const pending = new Set(
      tagPages
        .filter((page) => !reads.has(page.pageId) && !unread.has(page.pageId))
        .flatMap((page) => page.tags.map((tag) => keyOfMark(tag.mark))),
    )
    for (const [key, items] of failed) {
      if (placedMarks.has(key) || pending.has(key)) continue
      const tags = tagPages.flatMap((page) =>
        page.tags.filter((tag) => keyOfMark(tag.mark) === key),
      )
      problems.push({
        code: 'places-nothing',
        text: placesNothingWhy(
          tags.length,
          items,
          tags.some((tag) => tag.widthMm !== null),
          tags.some((tag) => tag.ratio !== null),
        ),
        kind: kindOf(items[0].mark),
        markKey: key,
        place: null,
      })
    }
    return problems
  }

  const keptLists = () =>
    (kept ??= {
      proposals: [...reads.values()].flatMap((page) =>
        page.beams.map((beam) => proposalOf(page, beam)),
      ),
      problems: findReadProblems(),
    })

  function plan(
    choice: TakeoffChoice | null,
    stamp: { author: string; now: string } = { author: '', now: new Date().toISOString() },
  ): RecipePlan | string {
    const view = context.view()
    const pages: BeamTakeoffPage[] = []
    for (const page of reads.values()) {
      const beams = page.beams.filter((beam) => choiceTakes(choice, proposalOf(page, beam)))
      if (beams.length)
        pages.push({ pageId: page.pageId, beams, ratio: page.ratio, family: page.family })
    }
    // With nothing to do the plan would still add its column.
    if (!pages.length)
      return {
        mutate: null,
        statuses: new Map(),
        problems: [],
        markupIds: [],
        scalesGiven: 0,
        scalePageIds: [],
        depthsNeeded: 0,
      }
    const planned = planBeamTakeoff(view, pages, {
      author: stamp.author,
      now: stamp.now,
      links: context.links,
      documentOf: context.documentOf,
    })
    if (typeof planned === 'string') return planned
    const { report } = planned
    const statuses = new Map<string, TakeoffProposalStatus>()
    const set = (list: readonly { pageId: string; tagId: string }[], to: TakeoffProposalStatus) => {
      for (const item of list) statuses.set(`${item.pageId}|${item.tagId}`, to)
    }
    set(report.created, 'new')
    set(report.updated, 'changed')
    set(report.unchangedBeams, 'unchanged')
    set(report.onLinkedSheet, 'on-linked-sheet')
    set(report.locked, 'locked')
    const beamAt = (pageId: string, tagId: string) =>
      reads.get(pageId)?.beams.find((beam) => beam.tagIds[0] === tagId)?.from ?? null
    const problems: TakeoffProblem[] = [
      ...report.depthNeeded.map((item): TakeoffProblem => {
        const schedule = elementOfKey.get(keyOfMark(item.mark))?.schedule
        return {
          code: 'no-depth',
          text:
            item.depth === 'varies'
              ? `The schedule’s depth reads “${item.text}”: its condition gets no Height, so side area and volume read nothing until one is set.`
              : 'The schedule gives no depth: its condition gets no Height, so side area and volume read nothing until one is set.',
          kind: kindOf(item.mark),
          markKey: keyOfMark(item.mark),
          place: schedule
            ? { documentId: schedule.documentId, pageId: schedule.pageId, atMm: null }
            : null,
        }
      }),
      ...report.calibrated.map(
        (item): TakeoffProblem => ({
          code: 'scale-given',
          text: `${sheetName(item.pageId)} has no scale here and will be given its view’s, 1:${item.ratio}.`,
          kind: kindOf(reads.get(item.pageId)?.beams[0]?.mark ?? ''),
          markKey: null,
          place: placeOf(item.pageId),
        }),
      ),
      ...report.locked.map(
        (item): TakeoffProblem => ({
          code: 'locked',
          text: `${sheetName(item.pageId)}: a locked markup needs a change and stays as it is.`,
          kind: kindOf(item.mark),
          markKey: keyOfMark(item.mark),
          place: placeOf(item.pageId, beamAt(item.pageId, item.tagId)),
        }),
      ),
      ...report.onLinkedSheet.map(
        (item): TakeoffProblem => ({
          code: 'on-linked-sheet',
          text: `${sheetName(item.pageId)}: already measured on a linked sheet, so it is counted there and left out here.`,
          kind: kindOf(item.mark),
          markKey: keyOfMark(item.mark),
          place: placeOf(item.pageId, beamAt(item.pageId, item.tagId)),
        }),
      ),
    ]
    return {
      mutate: planned.mutate,
      statuses,
      problems,
      markupIds: planned.markupIds,
      scalesGiven: report.calibrated.length,
      scalePageIds: report.calibrated.map((item) => item.pageId),
      depthsNeeded: report.depthNeeded.length,
    }
  }

  return {
    recipe: RECIPE,
    noun: { one: 'beam', many: 'beams' },
    survey,
    readPage,
    proposals: () => keptLists().proposals,
    readProblems: () => keptLists().problems,
    plan,
    stale,
  }
}
