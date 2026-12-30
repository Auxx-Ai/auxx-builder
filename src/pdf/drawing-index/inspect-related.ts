/** Cross-level inspection uses the same grid fits, area clips and readings as the level stack. */
import type { Point2 } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetFinding } from '../../persistence/set-findings'
import { applySheetTransform } from '../project/sheet-links'
import { areaLevelReading } from './area-readings'
import { levelClipsOf } from './area-changes'
import { drawingElements } from './elements'
import type { DocumentIndex } from './index-view'
import { inspectBoxOutline, inspectOutlineBox, inspectRegion, INSPECT } from './inspect'
import type {
  InspectAssumedMark,
  InspectItem,
  InspectResult,
  InspectUnreadPage,
} from './inspect-types'
import { readLevelList } from './level-list'
import { levelOfName } from '../../persistence/project-levels'
import { areaClipOf, areaClips, viewKey, type AreaClip } from './level-stack'
import { readViewFits } from './view-fits'

export interface InspectRelatedContext {
  indexes: readonly DocumentIndex[]
  set?: ProjectDocument | null
  findings?: readonly SetFinding[]
  /** Caller decides what pages are available; null is explicit, never interpreted as an empty wall. */
  linework?: (documentId: string, pageId: string) => Promise<PageLinework | null>
  /** Readies a page's two-line walls off this thread before they are read here. */
  prepareWalls?: (linework: PageLinework, ratio: number) => Promise<void>
  maxPages?: number
  formatLength?(mm: number): string
  roundDrawnLength?(realMm: number, gridPaperMm: number, ratio: number): number
  formatArea?(mm2: number): string
}
const centre = (ps: readonly Point2[]): Point2 => ({
  x: ps.reduce((s, p) => s + p.x, 0) / ps.length,
  y: ps.reduce((s, p) => s + p.y, 0) / ps.length,
})
/** The start of the notice for sheets to read; the card adds its action to this one. */
export const INSPECT_UNREAD_NOTICE = 'Columns are not read on'

const markOf = (item: InspectItem) => item.values.find((v) => v.id === 'mark')?.value
/** What is drawn, on one line of the card's rail: `Width 24"`, or `15 1/16" × 19 1/2"` for several. */
export const drawnSizeText = (item: Pick<InspectItem, 'values'>) => {
  const drawn = item.values.filter((v) => v.numberMm != null && v.source === 'drawn')
  return drawn.length === 1
    ? `${drawn[0].label} ${drawn[0].value}`
    : drawn.map((v) => v.value).join(' × ')
}

/** The inspected view and what places an item of it on the other levels. */
function stackOf(result: InspectResult, context: InspectRelatedContext) {
  const { indexes, set } = context,
    findings = context.findings ?? []
  const index = indexes.find((i) => i.documentId === result.place.documentId)
  const sheet = index?.sheets?.find((s) => s.pageId === result.place.pageId)
  const at = centre(inspectBoxOutline(result.boxMm))
  const views = (sheet?.views ?? [])
    .filter(
      (v) =>
        at.x >= v.boxMm.minX &&
        at.x <= v.boxMm.maxX &&
        at.y >= v.boxMm.minY &&
        at.y <= v.boxMm.maxY,
    )
    .sort(
      (a, b) =>
        (a.boxMm.maxX - a.boxMm.minX) * (a.boxMm.maxY - a.boxMm.minY) -
        (b.boxMm.maxX - b.boxMm.minX) * (b.boxMm.maxY - b.boxMm.minY),
    )
  const view = views.find((v) => v.title === result.place.view) ?? views[0]
  const fits = readViewFits(indexes, {
    findings,
    ...(set ? { grid: set.grid, register: set.sheets } : {}),
  })
  const fit = view ? fits.fit(result.place.documentId, view.entryId) : undefined
  const list = () =>
    readLevelList(indexes, {
      findings,
      ...(set
        ? {
            register: set.sheets,
            members: set.members,
            levels: set.levels,
            rejectedLevels: set.rejectedLevels,
            levelShifts: set.levelShifts,
          }
        : {}),
    })
  const placeOf = (item: InspectItem) => {
    const box = item.evidence.boxMm
    // A column may sit off its place above (and be drawn larger): half its side round it.
    const pad = item.kind === 'column' ? Math.max(box.maxX - box.minX, box.maxY - box.minY) / 2 : 0
    return {
      id: 'inspect',
      name: item.label,
      polygon: inspectBoxOutline({
        minX: box.minX - pad,
        minY: box.minY - pad,
        maxX: box.maxX + pad,
        maxY: box.maxY + pad,
      }).map((p) => applySheetTransform(fit!.transform!, p)),
    }
  }
  /** An item's clips on every level, or none while the view is not fitted to the grid. */
  const clipsOf = (item: InspectItem, levels: ReturnType<typeof list>) =>
    fit?.transform
      ? areaClips(placeOf(item), {
          list: levels,
          fits,
          ...(sheet?.discipline ? { disciplines: [sheet.discipline] } : {}),
        })
      : []
  /**
   * The aligned views of a clip's level showing the place. A floor split into wings has one sheet
   * per wing and their view boxes overlap, so the clip's own view may be the wrong wing's.
   */
  const viewsOf = (item: InspectItem, clip: AreaClip, levels: ReturnType<typeof list>) => {
    const level = levels.levels.find((each) => each.id === clip.level.id)
    if (!level) return [clip]
    return [
      clip,
      ...clip.others.flatMap((other) => {
        const view = areaClipOf(
          placeOf(item),
          level,
          clip.discipline,
          clip.aspect,
          fits,
          viewKey(other),
        )
        return view.status === 'aligned' && view.coverage > 0 ? [view] : []
      }),
    ].filter((each) => each.status === 'aligned')
  }
  return { index, sheet, at, fit, fits, list, clipsOf, viewsOf }
}

/** Whether a clip's sheet is the inspected one: that level is the card itself. */
const onResultPage = (result: InspectResult, clip: AreaClip) =>
  clip.view?.documentId === result.place.documentId && clip.view.pageId === result.place.pageId

/**
 * Marks for the columns of `result` with no tag: engineers tag a column where it first appears, so
 * the same grid place on the levels around it names it. Below first, as a stack runs up from its
 * tag, then above; a level that read no column there ends the walk. Marks that are no column's on
 * the set, or several in one place, name nothing. Pure, from the index: no page is read.
 */
export function inheritedColumnMarks(
  result: InspectResult,
  context: InspectRelatedContext,
): Record<string, InspectAssumedMark> {
  const untagged = result.items.filter((item) => item.kind === 'column' && !markOf(item))
  const marks: Record<string, InspectAssumedMark> = {}
  if (!untagged.length) return marks
  const { indexes } = context
  const { fit, list: readList, clipsOf, viewsOf } = stackOf(result, context)
  if (!fit?.transform) return marks
  const list = readList()
  const elements = drawingElements(indexes, context.findings ?? [])
  const columnMarks = new Set(
    elements.filter((el) => el.elementKind === 'column').map((el) => el.mark.toUpperCase()),
  )
  const levelOrder = (name: string) => levelOfName(list.levels, name)?.order ?? null
  const here = result.place.level ? levelOrder(result.place.level) : null
  if (here === null) return marks
  for (const item of untagged) {
    const readings = clipsOf(item, list).flatMap((level) => {
      const views = viewsOf(item, level, list)
      if (!views.length || views.some((clip) => onResultPage(result, clip))) return []
      const read = views.map((clip) => ({
        clip,
        reading: areaLevelReading(
          levelClipsOf([clip])[0],
          indexes.find((i) => i.documentId === clip.view!.documentId),
          { elements, levelOrder },
        ),
      }))
      const order = level.level.order
      const standing = read.some(({ reading }) => reading.columns.length)
      // A level ends the walk only when every view of it was read and none shows a column.
      if (!standing && !read.every(({ reading }) => reading.read.columns)) return []
      // Over the level's sheets: a reinforcing plan's tags at the place are not the column's.
      const tags = read.flatMap(({ clip, reading }) =>
        reading.columns.flatMap((c) =>
          c.mark && columnMarks.has(c.mark.toUpperCase()) ? [{ mark: c.mark, clip }] : [],
        ),
      )
      return [{ order, standing, tags }]
    })
    const walk = (side: typeof readings) => {
      for (const { standing, tags } of side) {
        if (!standing) return null
        if (new Set(tags.map((tag) => tag.mark.toUpperCase())).size > 1) return null
        if (tags.length) {
          const { mark, clip } = tags[0]
          return {
            mark,
            place: `${clip.level.name} · ${clip.view!.sheetNumber ?? clip.view!.pageId}`,
            clip,
          }
        }
      }
      return null
    }
    const by = (a: (typeof readings)[number], b: (typeof readings)[number]) =>
      Math.abs(a.order - here) - Math.abs(b.order - here)
    const below = walk(readings.filter((r) => r.order < here).sort(by))
    const above = walk(readings.filter((r) => r.order > here).sort(by))
    const hit = below ?? above
    if (!hit) continue
    const disagreement =
      below && above && below.mark.toUpperCase() !== above.mark.toUpperCase()
        ? ` ${above.place} is tagged ${above.mark}.`
        : ''
    marks[item.id] = {
      mark: hit.mark,
      evidence: {
        documentId: hit.clip.view!.documentId,
        pageId: hit.clip.view!.pageId,
        boxMm: inspectOutlineBox(hit.clip.regionMm!),
        entryId: hit.clip.view!.viewId,
        label: `Tag on ${hit.place}`,
      },
      note: `No tag on this level; mark from the tag on ${hit.place}.${disagreement}`,
    }
  }
  return marks
}

export async function enrichInspection(
  result: InspectResult,
  context: InspectRelatedContext,
): Promise<InspectResult> {
  const { indexes } = context,
    findings = context.findings ?? []
  const { index, at, fit, fits, list: readList, clipsOf, viewsOf } = stackOf(result, context)
  const interested = result.items.filter((item) => ['column', 'wall', 'slab'].includes(item.kind))
  const items = result.items.map((item) => ({
    ...item,
    related: [...item.related],
    warnings: [...item.warnings],
  }))
  const out = { ...result, place: { ...result.place }, items, notices: [...result.notices] }
  if (fit?.transform && fits.grid) {
    const location = applySheetTransform(fit.transform, at)
    out.place.grid = fits.grid.families
      .map((family) => {
        const angle = (family.angleDeg * Math.PI) / 180,
          offset = -Math.sin(angle) * location.x + Math.cos(angle) * location.y
        const lines = [...family.lines].sort((a, b) => a.offsetMm - b.offsetMm)
        const exact = lines.find((l) => Math.abs(l.offsetMm - offset) <= 10)
        if (exact) return exact.name
        const lower = lines.filter((l) => l.offsetMm < offset).at(-1),
          upper = lines.find((l) => l.offsetMm > offset)
        return lower && upper
          ? `${lower.name}–${upper.name}`
          : lower
            ? `beyond ${lower.name}`
            : upper
              ? `before ${upper.name}`
              : 'unknown'
      })
      .join(' / ')
  }
  if (!interested.length) return out
  if (!fit?.transform) {
    out.notices.push(
      'Cross-level location is unaligned: fit this view to the project grid to inspect the same place on other levels.',
    )
    return out
  }
  const list = readList()
  const elements = drawingElements(indexes, findings)
  const levelOrder = (name: string) => levelOfName(list.levels, name)?.order ?? null
  const reads = new Map<string, Promise<PageLinework | null>>()
  let requested = 0
  const getLinework = (doc: string, page: string) => {
    const key = `${doc}|${page}`
    let read = reads.get(key)
    if (!read) {
      read =
        context.linework && requested++ < (context.maxPages ?? 8)
          ? context.linework(doc, page).catch(() => null)
          : Promise.resolve(null)
      reads.set(key, read)
    }
    return read
  }
  const here = result.place.level ? levelOrder(result.place.level) : null
  const nearest = (order: number) => (here === null ? 0 : Math.abs(order - here))
  const unread = new Map<string, InspectUnreadPage>()
  const unreadPage = (documentId: string, pageId: string) =>
    unread.set(`${documentId}|${pageId}`, { documentId, pageId })
  // Bounded items and pages keep a broad window from multiplying an entire building's geometry.
  for (const item of items.filter((i) => interested.some((j) => i.id === j.id)).slice(0, 20)) {
    if (item.kind === 'column' && index && !index.shapePages.includes(result.place.pageId))
      unreadPage(result.place.documentId, result.place.pageId)
    // The levels next to this one first: they are the ones a page limit should leave read.
    const clips = clipsOf(item, list).sort(
      (a, b) => nearest(a.level.order) - nearest(b.level.order),
    )
    for (const best of clips) {
      const views = viewsOf(item, best, list)
      if (!best.view || views.some((view) => onResultPage(result, view))) continue
      const mark = markOf(item)
      const read = new Map(
        (item.kind === 'column' ? views : []).map((view) => [
          view,
          areaLevelReading(
            levelClipsOf([view])[0],
            indexes.find((i) => i.documentId === view.view!.documentId),
            { elements, levelOrder },
          ),
        ]),
      )
      const readOf = (view: AreaClip) => read.get(view)!
      const unreadViews = [...read.keys()].filter((view) => !readOf(view).read.columns)
      for (const view of unreadViews) unreadPage(view.view!.documentId, view.view!.pageId)
      // This mark's view, else an untagged column's, else any column's or one still to read.
      const clip =
        [...read.keys()].find((v) => mark && readOf(v).columns.some((c) => c.mark === mark)) ??
        [...read.keys()].find((v) => readOf(v).columns.some((c) => !c.mark)) ??
        [...read.keys()].find((v) => readOf(v).columns.length) ??
        unreadViews[0] ??
        best
      if (!clip.view) continue
      const label = `${clip.level.name} · ${clip.view.sheetNumber ?? clip.view.pageId}`
      const where = {
        level: clip.level.name,
        levelOrder: levelOrder(clip.level.name),
        sheet: clip.view.sheetNumber ?? clip.view.pageId,
      }
      const id = `level:${clip.level.id}:${clip.view.documentId}:${clip.view.viewId}`
      if (clip.status !== 'aligned' || !clip.regionMm || !clip.transform) {
        item.related.push({
          id,
          label,
          value: 'Unaligned',
          warning: clip.reason,
          ...where,
        })
        continue
      }
      const region = clip.regionMm,
        b = inspectOutlineBox(region),
        otherIndex = indexes.find((i) => i.documentId === clip.view!.documentId)
      const evidence = {
        documentId: clip.view.documentId,
        pageId: clip.view.pageId,
        boxMm: b,
        outline: region,
        entryId: clip.view.viewId,
        label,
      }
      // A column is the index's (the shapes pass, offered through `unreadPages`): no page is opened.
      const linework =
        item.kind === 'column' ? null : await getLinework(clip.view.documentId, clip.view.pageId)
      const ratio = Math.sqrt(
        Math.abs(clip.transform[0] * clip.transform[3] - clip.transform[1] * clip.transform[2]),
      )
      if (linework) await context.prepareWalls?.(linework, ratio)
      const other = inspectRegion({
        documentId: clip.view.documentId,
        pageId: clip.view.pageId,
        box: b,
        crossing: true,
        index: otherIndex,
        indexes,
        elements,
        linework,
        realMmPerPaperMm: ratio,
        levelOrder,
        maxItems: 50,
        ...(context.formatLength ? { formatLength: context.formatLength } : {}),
        ...(context.roundDrawnLength ? { roundDrawnLength: context.roundDrawnLength } : {}),
        ...(context.formatArea ? { formatArea: context.formatArea } : {}),
      })
      const matches = other.items.filter((o) => o.kind === item.kind)
      const marked = mark ? matches.filter((o) => markOf(o) === mark) : matches
      // The tag is on one level: an untagged column at the same place is the same column.
      const matching = marked.length ? marked : matches.filter((o) => !markOf(o))
      const target = matching.length === 1 ? matching[0] : undefined
      // Use LG-7's completeness contract before saying an item is absent.
      const reading = areaLevelReading(levelClipsOf([clip])[0], otherIndex, {
        elements,
        levelOrder,
        linework,
      })
      // One view of several says nothing of the rest: a wing's wall is not on the other wing.
      const complete =
        item.kind === 'column'
          ? reading.read.columns
          : item.kind === 'slab'
            ? reading.read.regions
            : reading.read.walls && views.length <= 1
      let text = target
        ? drawnSizeText(target) || target.label
        : matching.length > 1
          ? `${matching.length} possible matches`
          : complete
            ? `No ${mark ?? item.kind} read here`
            : item.kind === 'column'
              ? 'Not read yet'
              : 'Not read'
      let warning: string | undefined
      if (target) {
        // A schedule's segments say where the size changes: only a drawing off its schedule warns.
        const differences = (item.related.some((row) => row.segment) ? [] : item.values)
          .filter((v) => v.source === 'drawn' && v.numberMm != null)
          .flatMap((v) => {
            const other = target.values.find(
              (o) => o.source === 'drawn' && o.label === v.label && o.numberMm != null,
            )
            return other && Math.abs(other.numberMm! - v.numberMm!) > INSPECT.toleranceMm
              ? [`${v.label}: ${v.value} here, ${other.value} there`]
              : []
          })
        const mismatches = target.values.flatMap((v) => (v.warning ? [v.warning] : []))
        const reasons = [...new Set([...differences, ...mismatches])]
        if (reasons.length) warning = reasons.join('; ')
        if (target.warnings.length) text += ` · ${target.warnings.join(' ')}`
      } else if (complete && matching.length === 0)
        warning = `${item.label} does not continue at this aligned location; review the source drawings.`
      item.related.push({
        id,
        label,
        value: text,
        evidence: target?.evidence ?? evidence,
        ...where,
        ...(target && drawnSizeText(target) ? { drawn: drawnSizeText(target) } : {}),
        ...(warning ? { warning } : {}),
      })
    }
  }
  if (unread.size) {
    out.unreadPages = [...unread.values()]
    out.notices.push(
      `${INSPECT_UNREAD_NOTICE} ${unread.size} ${unread.size === 1 ? 'sheet' : 'sheets'} of this stack.`,
    )
  }
  if (interested.length > 20)
    out.notices.push(
      'Cross-level comparisons limited to the first 20 structural items; narrow the inspection for the rest.',
    )
  if (requested > (context.maxPages ?? 8))
    out.notices.push(
      'Cross-level linework page limit reached; remaining levels show indexed facts only.',
    )
  return out
}
