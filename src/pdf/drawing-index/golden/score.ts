/**
 * The golden-set scorer: the drawing index of a real set against its labels (`./labels.ts`). Pure:
 * the index as the panel reads it (sheets, tags, spots), its schedules, elements and checks in; the
 * scores and a printable report out.
 *
 * - **Sheets:** sheet number and title per page, precision over the pages the index named, recall
 *   over the labelled pages. Text is compared folded (case, spaces and punctuation aside).
 * - **Views, tags, spots:** only on the pages a label lists as complete for that pass. Views match
 *   by title (the index's title holding the label's), spots by value within 1 mm.
 * - **Tags:** the tags pass's texts against the labelled tag texts (every tag the pass reads that
 *   is no labelled element tag counts against its precision: grid labels, keynotes, room numbers).
 * - **Links:** an element's occurrences from tags against the labelled tags, per page and element,
 *   counted: F1 of tag-to-element links.
 * - **Schedules:** a labelled schedule is found when a schedule of its kind is read on its page
 *   (the one of its title first); precision counts the schedules read on pages with schedule
 *   labels (the labels list some schedule sheets, not all);
 *   its marks are scored as a set; sizes as the absolute error in mm per labelled side.
 * - **Issues:** checks that match no labelled issue (kind and mark) are false; per sheet over the
 *   set, and over the pages labelled complete for issues.
 * - **Regions**: on the pages labelled complete for regions. Callouts match by role and thickness
 *   (within 1 mm) on their page; a matched callout's first candidate against the labelled outline
 *   counts at IoU ≥ 0.9 (`regionOutlines`), with the mean IoU, the mean area error and the share
 *   closed. Openings match one to one at IoU ≥ 0.8, and their kinds are scored on the matches.
 * - **Calibration:** per pass and confidence, how many readings there were and how many were right.
 */
import { foldMark } from '../../drawing/schedule'
import type { DrawingElement, IndexCheck, IndexSchedule } from '../elements'
import type { DocumentIndex } from '../index-view'
import type { GoldenSetLabels } from './labels'

type Point = { x: number; y: number }

export interface ScoreInput {
  index: Pick<DocumentIndex, 'sheets' | 'tags' | 'spots' | 'regions' | 'openings'>
  schedules: readonly IndexSchedule[]
  elements: readonly DrawingElement[]
  checks: readonly IndexCheck[]
}

export interface PassScore {
  /** Right readings / readings made (null when none were made). */
  precision: number | null
  /** Right readings / labels (null when nothing is labelled). */
  recall: number | null
  f1: number | null
  truePositives: number
  predicted: number
  labelled: number
}

export interface CalibrationBucket {
  pass: string
  confidence: string
  count: number
  correct: number
}

export interface GoldenScore {
  name: string
  pages: number
  sheetNumbers: PassScore
  sheetTitles: PassScore
  views: PassScore & { pages: number }
  /** Precision over the pages with schedule labels; `unscored`: schedules read on other pages. */
  schedules: PassScore & { unscored: number }
  scheduleMarks: PassScore
  sizes: { labelled: number; read: number; meanErrorMm: number | null; maxErrorMm: number | null }
  tags: PassScore & { pages: number }
  links: PassScore & { pages: number }
  spots: PassScore & { pages: number }
  /** Region callouts by role and thickness on the pages complete for regions. */
  regionCallouts: PassScore & { pages: number }
  /** Matched callouts whose first candidate meets the labelled outline at IoU ≥ 0.9. */
  regionOutlines: PassScore & {
    meanIoU: number | null
    /** Mean of |area − labelled area| / labelled area. */
    meanAreaError: number | null
    /** Share of the matched callouts with a labelled outline whose candidate is closed. */
    closedRate: number | null
  }
  /** X'd openings at IoU ≥ 0.8; kinds scored on the matches. */
  openings: PassScore & { meanIoU: number | null; kindAccuracy: number | null }
  issues: {
    total: number
    falseIssues: number
    perSheet: number
    /** On the pages labelled complete for issues. */
    completePages: number
    falseOnComplete: number
    truePositives: number
    labelled: number
  }
  calibration: CalibrationBucket[]
  /** Labels the index missed or read wrong, for the report (the first few per kind). */
  misses: string[]
}

export const fold = (text: string | null | undefined) =>
  (text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

const ratio = (a: number, b: number) => (b ? a / b : null)

export function passScore(truePositives: number, predicted: number, labelled: number): PassScore {
  const precision = ratio(truePositives, predicted)
  const recall = ratio(truePositives, labelled)
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null
  return { precision, recall, f1, truePositives, predicted, labelled }
}

/** The size of a multiset intersection of two count maps. */
function overlap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) {
  let n = 0
  for (const [key, count] of a) n += Math.min(count, b.get(key) ?? 0)
  return n
}
const sum = (map: ReadonlyMap<string, number>) => [...map.values()].reduce((x, y) => x + y, 0)
const add = (map: Map<string, number>, key: string, n = 1) => map.set(key, (map.get(key) ?? 0) + n)
const pageNumber = (id: string) => Number(id.replace(/^p/, ''))

/** The element key folded the index's way (`column|C1`). */
const elementKey = (key: string) => {
  const [kind, ...mark] = key.split('|')
  return `${kind}|${foldMark(mark.join('|'))}`
}

/** A level name without its word ("LEVEL 47" is "47"), folded. */
const levelName = (name: string) => fold(name.replace(/\bLEVELS?\b/gi, ''))

/**
 * A level's height order from its name ("LEVEL 47" 47, "B4" -4, "P1" -1, FDN lowest, ROOF
 * highest), or null for a name of no order.
 */
function levelRank(name: string): number | null {
  const level = levelName(name)
  if (/^\d+$/.test(level)) return Number(level)
  const below = /^[BP](\d+)$/.exec(level)
  if (below) return -Number(below[1])
  if (/^(FDN|FOUNDATION|FTG)/.test(level)) return -1000
  if (/^ROOF/.test(level)) return 10000
  return null
}

/**
 * The segment whose level range holds a label's range written as one ("LEVEL 45-46" in the segment
 * LEVEL 39 to LEVEL 56), by the levels' height order; or null.
 */
function segmentCovering<T extends { fromLevel: string; toLevel: string }>(
  segments: readonly T[],
  levels: string | undefined,
): T | null {
  const range = /^(?:LEVELS?\s*)?(\S+?)\s*[-–]\s*(?:LEVELS?\s*)?(\S+)$/i.exec((levels ?? '').trim())
  if (!range) return null
  const [from, to] = [levelRank(range[1]), levelRank(range[2])]
  if (from === null || to === null) return null
  return (
    segments.find((entry) => {
      const [bottom, top] = [levelRank(entry.fromLevel), levelRank(entry.toLevel)]
      return bottom !== null && top !== null && bottom <= from && to <= top
    }) ?? null
  )
}

/** Scores `input` against `labels` (see the file comment). */
export function scoreGoldenSet(labels: GoldenSetLabels, input: ScoreInput): GoldenScore {
  const misses: string[] = []
  const miss = (text: string) => {
    if (misses.length < 60) misses.push(text)
  }
  const calibration = new Map<string, CalibrationBucket>()
  const calibrate = (pass: string, confidence: string, correct: boolean) => {
    const key = `${pass}|${confidence}`
    const bucket = calibration.get(key) ?? { pass, confidence, count: 0, correct: 0 }
    bucket.count++
    if (correct) bucket.correct++
    calibration.set(key, bucket)
  }
  const sheets = input.index.sheets ?? []
  const complete = labels.complete ?? {}

  // Sheets.
  let numberTp = 0
  let titleTp = 0
  const sheetByPage = new Map(sheets.map((sheet) => [sheet.pageNumber, sheet]))
  for (const label of labels.sheets) {
    const sheet = sheetByPage.get(label.page)
    const numberOk = !!sheet?.sheetNumber && fold(sheet.sheetNumber) === fold(label.number)
    const titleOk = !!sheet?.title && fold(sheet.title) === fold(label.title)
    if (numberOk) numberTp++
    else miss(`sheet p${label.page}: number "${sheet?.sheetNumber ?? '-'}" for "${label.number}"`)
    if (titleOk) titleTp++
    else miss(`sheet p${label.page}: title "${sheet?.title ?? '-'}" for "${label.title}"`)
    if (sheet) calibrate('sheet', sheet.confidence, numberOk)
  }
  const labelledPages = new Set(labels.sheets.map((label) => label.page))
  const onLabelled = sheets.filter((sheet) => labelledPages.has(sheet.pageNumber))
  const sheetNumbers = passScore(
    numberTp,
    onLabelled.filter((sheet) => sheet.sheetNumber).length,
    labels.sheets.length,
  )
  const sheetTitles = passScore(
    titleTp,
    onLabelled.filter((sheet) => sheet.title).length,
    labels.sheets.length,
  )

  // Views on complete pages.
  const viewPages = complete.views ?? []
  let viewTp = 0
  let viewPredicted = 0
  let viewLabelled = 0
  for (const page of viewPages) {
    const predicted = sheetByPage.get(page)?.views ?? []
    const wanted = (labels.views ?? []).filter((view) => view.page === page)
    viewPredicted += predicted.length
    viewLabelled += wanted.length
    const used = new Set<number>()
    for (const view of wanted) {
      const title = fold(view.title)
      const found = predicted.findIndex(
        (item, i) => !used.has(i) && !!title && fold(item.title).includes(title),
      )
      if (found >= 0) {
        used.add(found)
        viewTp++
      } else miss(`view p${page}: "${view.title}" not found`)
    }
    predicted.forEach((view, i) => calibrate('views', view.confidence, used.has(i)))
  }

  // Schedules, their marks and sizes.
  const scheduleLabels = labels.schedules ?? []
  const matchedSchedules = new Set<IndexSchedule>()
  let markTp = 0
  let markPredicted = 0
  let markLabelled = 0
  const errors: number[] = []
  let sidesLabelled = 0
  for (const label of scheduleLabels) {
    // Of the schedules of its kind on its page, the one of its title first (several door schedules
    // on one sheet were paired in reading order).
    const candidates = input.schedules.filter(
      (item) =>
        !matchedSchedules.has(item) &&
        pageNumber(item.table.pageId) === label.page &&
        item.reading.kind === label.kind,
    )
    const title = fold(label.title)
    const schedule =
      candidates.find((item) => fold(item.table.title) === title) ??
      candidates.find((item) => !!item.table.title && title.includes(fold(item.table.title))) ??
      candidates[0]
    const labelMarks = new Map<string, number>()
    for (const mark of label.marks) labelMarks.set(foldMark(mark), 1)
    markLabelled += labelMarks.size
    for (const row of label.rows ?? [])
      for (const side of ['widthMm', 'depthMm', 'heightMm'] as const)
        if (row[side] !== undefined) sidesLabelled++
    if (!schedule) {
      miss(`schedule p${label.page}: ${label.kind} "${label.title}" not read`)
      continue
    }
    matchedSchedules.add(schedule)
    const reading = schedule.reading
    const readMarks = new Map<string, number>()
    const marks = reading.columns
      ? reading.columns.map((entry) => entry.mark)
      : reading.rows.map((row) => row.mark)
    for (const mark of marks) if (mark) readMarks.set(foldMark(mark), 1)
    markPredicted += readMarks.size
    const tp = overlap(labelMarks, readMarks)
    markTp += tp
    if (tp < labelMarks.size)
      miss(
        `schedule p${label.page}: marks missed ${[...labelMarks.keys()].filter((m) => !readMarks.has(m)).join(' ')}`,
      )
    for (const row of label.rows ?? []) {
      const mark = foldMark(row.mark)
      let read:
        | { widthMm?: number | null; depthMm?: number | null; heightMm?: number | null }
        | undefined
      if (reading.columns) {
        const segments = reading.columns.filter((entry) => foldMark(entry.mark) === mark)
        const levels = fold(row.levels)
        read =
          segments.find(
            (entry) =>
              levels &&
              levels.includes(fold(entry.fromLevel)) &&
              levels.includes(fold(entry.toLevel)),
          ) ??
          segmentCovering(segments, row.levels) ??
          segments[0]
      } else read = reading.rows.find((item) => foldMark(item.mark) === mark)
      for (const side of ['widthMm', 'depthMm', 'heightMm'] as const) {
        const want = row[side]
        if (want === undefined) continue
        const got = read?.[side]
        if (typeof got === 'number') errors.push(Math.abs(got - want))
        else miss(`size p${label.page} ${row.mark} ${side}: unread (${want})`)
      }
    }
  }
  // Schedules are labelled per page, not for the whole set: those read on pages with no schedule
  // label are not scored (kinds added since the labels were drawn read schedules there).
  const schedulePages = new Set(scheduleLabels.map((label) => label.page))
  const scoredSchedules = input.schedules.filter((item) =>
    schedulePages.has(pageNumber(item.table.pageId)),
  )
  for (const schedule of scoredSchedules)
    calibrate('schedules', schedule.reading.confidence, matchedSchedules.has(schedule))

  // Tags and links on complete pages.
  const tagPages = new Set(complete.tags ?? [])
  const labelLinks = new Map<string, number>()
  const labelTexts = new Map<string, number>()
  for (const tag of labels.tags ?? []) {
    if (!tagPages.has(tag.page)) continue
    const count = tag.count ?? 1
    add(labelLinks, `${tag.page}|${elementKey(tag.element)}`, count)
    add(
      labelTexts,
      `${tag.page}|${fold(tag.text ?? tag.element.split('|').slice(1).join('|'))}`,
      count,
    )
  }
  const readLinks = new Map<string, number>()
  for (const element of input.elements)
    for (const occurrence of element.occurrences) {
      if (occurrence.from !== 'tag') continue
      const page = pageNumber(occurrence.pageId)
      if (tagPages.has(page)) add(readLinks, `${page}|${elementKey(element.key)}`)
    }
  const readTexts = new Map<string, number>()
  for (const tag of input.index.tags) {
    const page = pageNumber(tag.pageId)
    if (tagPages.has(page)) add(readTexts, `${page}|${fold(tag.text)}`)
  }
  const linkTp = overlap(labelLinks, readLinks)
  for (const [key, count] of labelLinks) {
    const got = readLinks.get(key) ?? 0
    if (got !== count) miss(`links ${key}: ${got} read, ${count} labelled`)
  }
  for (const [key, got] of readLinks)
    if (!labelLinks.has(key)) miss(`links ${key}: ${got} read, none labelled`)

  // Spots on complete pages.
  const spotPages = new Set(complete.spots ?? [])
  let spotTp = 0
  let spotPredicted = 0
  let spotLabelled = 0
  for (const page of spotPages) {
    const read = input.index.spots.filter((spot) => pageNumber(spot.pageId) === page)
    const wanted = (labels.spots ?? []).filter((spot) => spot.page === page)
    spotPredicted += read.length
    spotLabelled += wanted.length
    const used = new Set<number>()
    for (const spot of wanted) {
      const found = read.findIndex(
        (item, i) => !used.has(i) && Math.abs(item.valueMm - spot.valueMm) <= 1,
      )
      if (found >= 0) {
        used.add(found)
        spotTp++
      } else miss(`spot p${page}: "${spot.text}" not read`)
    }
    read.forEach((spot, i) => calibrate('spots', spot.confidence, used.has(i)))
  }

  // Regions and openings on complete pages.
  const regionPages = new Set(complete.regions ?? [])
  const regionLabels = (labels.regions ?? []).filter((label) => regionPages.has(label.page))
  const readRegions = (input.index.regions ?? []).filter(
    (region) => region.role !== 'ignore' && regionPages.has(pageNumber(region.pageId)),
  )
  const usedRegions = new Set<number>()
  let calloutTp = 0
  const ious: number[] = []
  const areaErrors: number[] = []
  let outlineTp = 0
  let outlinePredicted = 0
  let closed = 0
  let withOutline = 0
  const matchedRead = new Map<number, boolean>()
  for (const label of regionLabels) {
    const found = readRegions.findIndex(
      (region, i) =>
        !usedRegions.has(i) &&
        pageNumber(region.pageId) === label.page &&
        region.role === label.role &&
        region.thicknessMm !== null &&
        Math.abs(region.thicknessMm - label.thicknessMm) <= 1,
    )
    if (found < 0) {
      miss(`region p${label.page}: "${label.text}" not read`)
      continue
    }
    usedRegions.add(found)
    calloutTp++
    const region = readRegions[found]
    if (!label.outline) {
      matchedRead.set(found, true)
      continue
    }
    withOutline++
    const want = label.outline.map(([x, y]) => ({ x, y }))
    const candidate = region.candidates[0]
    if (!candidate) {
      matchedRead.set(found, false)
      miss(`region p${label.page}: "${label.text}" has no region`)
      continue
    }
    outlinePredicted++
    if (candidate.status === 'closed') closed++
    const iou = polygonIoU(candidate.outline, want)
    ious.push(iou)
    const area = Math.abs(ringArea(want))
    areaErrors.push(area ? Math.abs(Math.abs(ringArea(candidate.outline)) - area) / area : 0)
    const right = iou >= 0.9
    if (right) outlineTp++
    else miss(`region p${label.page}: "${label.text}" IoU ${iou.toFixed(2)}`)
    matchedRead.set(found, right)
  }
  readRegions.forEach((region, i) =>
    calibrate('regions', regionLevelOf(region.confidence), matchedRead.get(i) ?? false),
  )
  const openingLabels = (labels.openings ?? []).filter((label) => regionPages.has(label.page))
  const readOpenings = (input.index.openings ?? []).filter((opening) =>
    regionPages.has(pageNumber(opening.pageId)),
  )
  const usedOpenings = new Set<number>()
  const openingIous: number[] = []
  let openingTp = 0
  let kindRight = 0
  for (const label of openingLabels) {
    const want = label.outline.map(([x, y]) => ({ x, y }))
    let best = -1
    let bestIoU = 0
    readOpenings.forEach((opening, i) => {
      if (usedOpenings.has(i) || pageNumber(opening.pageId) !== label.page) return
      const iou = polygonIoU(opening.outline, want)
      if (iou > bestIoU) {
        bestIoU = iou
        best = i
      }
    })
    if (best < 0 || bestIoU < 0.8) {
      miss(
        `opening p${label.page}: ${label.kind} not read${best >= 0 ? ` (best IoU ${bestIoU.toFixed(2)})` : ''}`,
      )
      continue
    }
    usedOpenings.add(best)
    openingTp++
    openingIous.push(bestIoU)
    if (readOpenings[best].kind === label.kind) kindRight++
    else miss(`opening p${label.page}: read ${readOpenings[best].kind}, labelled ${label.kind}`)
  }
  readOpenings.forEach((opening, i) =>
    calibrate('openings', regionLevelOf(opening.confidence), usedOpenings.has(i)),
  )
  const mean = (values: readonly number[]) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : null

  // Issues.
  const issueLabels = labels.issues ?? []
  const issueComplete = new Set(complete.issues ?? [])
  let issueTp = 0
  let falseIssues = 0
  let falseOnComplete = 0
  const matchedIssues = new Set<number>()
  for (const check of input.checks) {
    const page = check.pageId ? pageNumber(check.pageId) : null
    const found = issueLabels.findIndex(
      (issue, i) =>
        !matchedIssues.has(i) &&
        issue.kind === check.kind &&
        (!issue.mark || foldMark(issue.mark) === foldMark(check.mark ?? '')) &&
        (issue.page === undefined || issue.page === page),
    )
    if (found >= 0) {
      matchedIssues.add(found)
      issueTp++
      continue
    }
    falseIssues++
    if (page !== null && issueComplete.has(page)) falseOnComplete++
  }

  const sheetCount = Math.max(1, labels.sheets.length)
  return {
    name: labels.name,
    pages: labels.pageCount,
    sheetNumbers,
    sheetTitles,
    views: { ...passScore(viewTp, viewPredicted, viewLabelled), pages: viewPages.length },
    schedules: {
      ...passScore(matchedSchedules.size, scoredSchedules.length, scheduleLabels.length),
      unscored: input.schedules.length - scoredSchedules.length,
    },
    scheduleMarks: passScore(markTp, markPredicted, markLabelled),
    sizes: {
      labelled: sidesLabelled,
      read: errors.length,
      meanErrorMm: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
      maxErrorMm: errors.length ? Math.max(...errors) : null,
    },
    tags: {
      ...passScore(overlap(labelTexts, readTexts), sum(readTexts), sum(labelTexts)),
      pages: tagPages.size,
    },
    links: { ...passScore(linkTp, sum(readLinks), sum(labelLinks)), pages: tagPages.size },
    spots: { ...passScore(spotTp, spotPredicted, spotLabelled), pages: spotPages.size },
    regionCallouts: {
      ...passScore(calloutTp, readRegions.length, regionLabels.length),
      pages: regionPages.size,
    },
    regionOutlines: {
      ...passScore(outlineTp, outlinePredicted, withOutline),
      meanIoU: mean(ious),
      meanAreaError: mean(areaErrors),
      closedRate: withOutline ? closed / withOutline : null,
    },
    openings: {
      ...passScore(openingTp, readOpenings.length, openingLabels.length),
      meanIoU: mean(openingIous),
      kindAccuracy: openingTp ? kindRight / openingTp : null,
    },
    issues: {
      total: input.checks.length,
      falseIssues,
      perSheet: falseIssues / sheetCount,
      completePages: issueComplete.size,
      falseOnComplete,
      truePositives: issueTp,
      labelled: issueLabels.length,
    },
    calibration: [...calibration.values()].sort(
      (a, b) => a.pass.localeCompare(b.pass) || a.confidence.localeCompare(b.confidence),
    ),
    misses,
  }
}

const pct = (value: number | null) =>
  value === null ? '   -  ' : `${(value * 100).toFixed(1).padStart(5)}%`
const line = (name: string, score: PassScore, extra = '') =>
  `  ${name.padEnd(16)} P ${pct(score.precision)}  R ${pct(score.recall)}  F1 ${pct(score.f1)}  (${score.truePositives}/${score.predicted} read, ${score.labelled} labelled)${extra}`

/** The score as text for the console. */
export function formatGoldenScore(
  score: GoldenScore,
  timings?: Record<string, number | null>,
): string {
  const out = [`Golden set ${score.name} (${score.pages} pages)`]
  out.push(line('sheet numbers', score.sheetNumbers))
  out.push(line('sheet titles', score.sheetTitles))
  out.push(line('views', score.views, ` on ${score.views.pages} pages`))
  out.push(line('schedules', score.schedules, `, ${score.schedules.unscored} on unlabelled pages`))
  out.push(line('schedule marks', score.scheduleMarks))
  out.push(
    `  ${'sizes'.padEnd(16)} ${score.sizes.read}/${score.sizes.labelled} sides read, mean error ${score.sizes.meanErrorMm?.toFixed(1) ?? '-'} mm, max ${score.sizes.maxErrorMm?.toFixed(1) ?? '-'} mm`,
  )
  out.push(line('tags', score.tags, ` on ${score.tags.pages} pages`))
  out.push(line('tag links', score.links, ` on ${score.links.pages} pages`))
  out.push(line('spots', score.spots, ` on ${score.spots.pages} pages`))
  out.push(line('region callouts', score.regionCallouts, ` on ${score.regionCallouts.pages} pages`))
  const ro = score.regionOutlines
  out.push(
    line(
      'region outlines',
      ro,
      `, mean IoU ${ro.meanIoU?.toFixed(2) ?? '-'}, area error ${ro.meanAreaError === null ? '-' : `${(ro.meanAreaError * 100).toFixed(1)}%`}, closed ${pct(ro.closedRate)}`,
    ),
  )
  out.push(
    line(
      'openings',
      score.openings,
      `, mean IoU ${score.openings.meanIoU?.toFixed(2) ?? '-'}, kind right ${pct(score.openings.kindAccuracy)}`,
    ),
  )
  const issues = score.issues
  out.push(
    `  ${'issues'.padEnd(16)} ${issues.total} raised, ${issues.falseIssues} false (${issues.perSheet.toFixed(2)} per sheet), ${issues.truePositives}/${issues.labelled} labelled found; ${issues.falseOnComplete} false on ${issues.completePages} pages labelled complete`,
  )
  out.push('  calibration (right / readings):')
  for (const bucket of score.calibration)
    out.push(
      `    ${bucket.pass.padEnd(10)} ${bucket.confidence.padEnd(7)} ${bucket.correct}/${bucket.count} ${pct(ratio(bucket.correct, bucket.count))}`,
    )
  if (timings) {
    out.push('  timings (ms):')
    for (const [name, ms] of Object.entries(timings))
      out.push(`    ${name.padEnd(18)} ${ms === null ? '-' : Math.round(ms)}`)
  }
  if (score.misses.length) {
    out.push('  misses (first 60):')
    for (const text of score.misses) out.push(`    ${text}`)
  }
  return out.join('\n')
}

const regionLevelOf = (confidence: number) =>
  confidence >= 0.8 ? 'high' : confidence >= 0.5 ? 'medium' : 'low'

/** The area of a ring (positive counterclockwise). */
function ringArea(points: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

function ringHolds(points: readonly Point[], p: Point): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}

/** Intersection over union of two simple polygons, sampled on a grid over both (page mm). */
export function polygonIoU(a: readonly Point[], b: readonly Point[]): number {
  if (a.length < 3 || b.length < 3) return 0
  const all = [...a, ...b]
  const minX = Math.min(...all.map((p) => p.x))
  const maxX = Math.max(...all.map((p) => p.x))
  const minY = Math.min(...all.map((p) => p.y))
  const maxY = Math.max(...all.map((p) => p.y))
  const step = Math.max((maxX - minX) / 300, (maxY - minY) / 300, 0.02)
  let both = 0
  let either = 0
  for (let x = minX + step / 2; x < maxX; x += step)
    for (let y = minY + step / 2; y < maxY; y += step) {
      const p = { x, y }
      const inA = ringHolds(a, p)
      const inB = ringHolds(b, p)
      if (inA && inB) both++
      if (inA || inB) either++
    }
  return either ? both / either : 0
}
