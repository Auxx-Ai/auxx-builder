/**
 * Visual Search variants: near-misses (hits under the bands that share the template's anchor)
 * grouped by their own shape into **Similar, not the same** groups, and **Search these too**: a
 * template from a group's most common member. A near-miss whose own edge cluster stands free is
 * grouped by its `shapeHash`; one touching other linework (a wall, a leader) has no hash of its own
 * and is grouped by a coverage signature: its covered share of the template and where its extra ink
 * lies with the pose undone (a GFCI duplex's extra stroke sits in one place on every copy, however
 * turned). Groups merge across pages by signature. Pure.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { makeTemplate } from '../drawing/visual-match'
import type { VisualHit, VisualNearMiss, VisualSimilarGroup, VisualTemplate } from './model'

export type { VisualNearMiss }

/** A step index, -0 read as 0 (one place either side of zero). */
const step = (v: number, size: number) => Math.round(v / size) || 0

/** A near-miss's group signature: `hash:…` from its own shape, else `cover:…` (P9). */
export function nearMissSignature(miss: Omit<VisualNearMiss, 'hit'>): string {
  if (miss.hash) return `hash:${miss.hash}`
  const { coverageStep, extraInkStepMm } = PDF_VISUAL_SEARCH.tags
  const cover = step(miss.coverage, coverageStep)
  const ink = miss.extraInk
    ? `${step(miss.extraInk.x, extraInkStepMm)},${step(miss.extraInk.y, extraInkStepMm)}`
    : '-'
  return `cover:${cover}:${ink}`
}

/** Larger groups first, then by signature, so the order is stable between runs. */
const byCount = (a: VisualSimilarGroup, b: VisualSimilarGroup) =>
  b.hits.length - a.hits.length ||
  (a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : 0)

/**
 * The near-misses of a page (or several) as Similar, not the same groups (P9), largest first. A
 * group's id is `similar:` and its signature, so one variant has one id across pages and runs.
 */
export function groupNearMisses(misses: readonly VisualNearMiss[]): VisualSimilarGroup[] {
  const groups = new Map<string, VisualSimilarGroup>()
  for (const miss of misses) {
    const signature = nearMissSignature(miss)
    let group = groups.get(signature)
    if (!group) groups.set(signature, (group = { id: `similar:${signature}`, signature, hits: [] }))
    group.hits.push(miss.hit)
  }
  return [...groups.values()].sort(byCount)
}

/** The groups of several pages (in page order) merged by signature, largest first. */
export function mergeSimilarGroups(
  pages: readonly (readonly VisualSimilarGroup[])[],
): VisualSimilarGroup[] {
  const groups = new Map<string, VisualSimilarGroup>()
  for (const page of pages)
    for (const group of page) {
      const same = groups.get(group.signature)
      if (same) same.hits.push(...group.hits)
      else groups.set(group.signature, { ...group, hits: [...group.hits] })
    }
  return [...groups.values()].sort(byCount)
}

/** The sheets a group's hits lie on, in first-seen order (the group's "on 3 sheets"). */
export function groupSheets(
  group: Pick<VisualSimilarGroup, 'hits'>,
): { documentId: string; pageIndex: number; count: number }[] {
  const sheets = new Map<string, { documentId: string; pageIndex: number; count: number }>()
  for (const hit of group.hits) {
    const key = `${hit.documentId}:${hit.pageIndex}`
    const sheet = sheets.get(key)
    if (sheet) sheet.count += 1
    else sheets.set(key, { documentId: hit.documentId, pageIndex: hit.pageIndex, count: 1 })
  }
  return [...sheets.values()]
}

/**
 * The member Search these too starts from (P9): of the sheet holding most of the group, the
 * member with the best score (the most complete copy); the first on a tie.
 */
export function representativeOf(group: Pick<VisualSimilarGroup, 'hits'>): VisualHit | null {
  const [sheet] = [...groupSheets(group)].sort((a, b) => b.count - a.count)
  if (!sheet) return null
  let best: VisualHit | null = null
  for (const hit of group.hits)
    if (hit.documentId === sheet.documentId && hit.pageIndex === sheet.pageIndex)
      if (!best || hit.score > best.score) best = hit
  return best
}

/** A page to make a template on: its linework and text runs. */
export interface VisualTemplatePage {
  documentId: string
  pageIndex: number
  linework: PageLinework
  runs: readonly PdfTextRun[]
}

/** The box around a hit that Search these too boxes: its outline (or radius) grown by a margin. */
export function variantBoxOf(hit: Pick<VisualHit, 'outlineMm' | 'pose'>, radiusMm = 0): PdfBox {
  const m = PDF_VISUAL_SEARCH.tags.variantBoxMarginMm
  const points = hit.outlineMm.length ? hit.outlineMm : [{ x: hit.pose.x, y: hit.pose.y }]
  const r = hit.outlineMm.length ? 0 : radiusMm * hit.pose.scale
  return {
    minX: Math.min(...points.map((p) => p.x)) - m - r,
    minY: Math.min(...points.map((p) => p.y)) - m - r,
    maxX: Math.max(...points.map((p) => p.x)) + m + r,
    maxY: Math.max(...points.map((p) => p.y)) + m + r,
  }
}

/**
 * Search these too (P9): a template made from the group's representative on `page`, boxed as
 * `variantBoxOf` boxes it. Null when the representative is not on `page` or nothing is boxed.
 */
export function templateFromGroup(
  group: Pick<VisualSimilarGroup, 'hits'>,
  page: VisualTemplatePage,
): VisualTemplate | null {
  const member = representativeOf(group)
  if (!member || member.documentId !== page.documentId || member.pageIndex !== page.pageIndex)
    return null
  return makeTemplate(
    { linework: page.linework, text: { pageIndex: page.pageIndex, runs: [...page.runs] } },
    variantBoxOf(member),
    page.documentId,
    page.pageIndex,
  )
}
