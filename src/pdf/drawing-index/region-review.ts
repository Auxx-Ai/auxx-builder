/**
 * The review of slab regions (`DI-13` design): the regions pass's callouts as proposals
 * (`regionProposals`), grouped by role and thickness with the condition each group maps to
 * (`thicknessGroups`), the rejections as `exclusion` findings over the callout (`rejectRegions`),
 * and "callout without region" as an Issue (`regionChecks`). Proposals stay an overlay until
 * accepted (R1): accepting is a takeoff (`./region-takeoff.ts`), one undo step of the PDF. Pure.
 *
 * - **Confidence:** high ≥ 0.8 (pre-checked, "Accept all high"), medium ≥ 0.5, low below. A face
 *   given its thickness across a step (`fromStep`) is medium at most, never pre-checked; so is a
 *   region with no thickness.
 * - **No thickness:** a callout that closes a region but gives no thickness (a slab type tag no
 *   schedule resolves, "ST 3") is still proposed, for the user to give it a condition. Its group is
 *   its tag (`groupKey`); left as it is, it takes an area condition of the tag's name, else a new
 *   one of that name with no Depth.
 * - **Rejected:** an exclusion finding whose reason names the callout's entry id, on the
 *   finding's page when it names one (R9: entry ids repeat across a project's sheet files); it is
 *   not proposed again (and its Issue is left out, as any exclusion over a check's place).
 * - **Accepted:** an Area markup of the page naming the entry in its "Region callout" column, or
 *   one naming an entry the index no longer has whose outline is the proposal's face.
 * - **One per face:** callouts closing the same face with the same role and thickness are one
 *   proposal (`sameFace`).
 * - **Conditions:** mats in **Slabs on grade**, slabs and infill in **Suspended decks**. A group
 *   takes an existing area condition of its depth (one in its folder first), else one of its name
 *   in its folder, else a new one ("14" Mild slab", "8'-0" Mat", "3" Conc on deck", R4).
 */
import { conditionSizeMm } from '../commands/condition-size'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { addFindings, type ExclusionFinding, type SetFinding } from '../../persistence/set-findings'
import type { PdfDocument } from '../model/document'
import { folderNamedBy, scheduleFamilyFolder } from '../model/condition-family'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfScheduleTarget, PdfTakeoffFolder } from '../model/takeoff'
import { type CalloutRole, slabModifier } from '../drawing/region-callouts'
import { foldMark } from '../drawing/schedule'
import { pointsBox, ringArea } from '../drawing/region-raster'
import type { IndexCheck } from './elements'
import type { DocumentIndex, IndexedPageOpening, IndexedPageRegion } from './index-view'
import { pageEntryKey } from './passes'

export const REGION_REVIEW_NAMES = Object.freeze({
  /** The Markups List text column naming the region callout an Area came from. */
  column: 'Region callout',
  /** Takeoff folders (found by name at the top level, else made). */
  matFolder: 'Slabs on grade',
  deckFolder: 'Suspended decks',
  /** The layer accepted regions go on. */
  layer: 'Slab regions',
})

export type RegionLevel = 'high' | 'medium' | 'low'

export const regionLevel = (confidence: number): RegionLevel =>
  confidence >= 0.8 ? 'high' : confidence >= 0.5 ? 'medium' : 'low'

export interface RegionProposal {
  entryId: string
  documentId: string
  pageId: string
  text: string
  role: Exclude<CalloutRole, 'ignore'>
  /** Null: the callout gives none (see the file comment). */
  thicknessMm: number | null
  confidence: number
  level: RegionLevel
  region: IndexedPageRegion
  /** Rejected by an exclusion finding. */
  rejected: boolean
  /** The Area markup it was accepted as, or null. */
  markupId: string | null
}

/**
 * A proposal's key in the review (`pageEntryKey`, R9): twin floors on two sheets share entry ids, so
 * the strip checks, selects, accepts and rejects a proposal by its page and entry.
 */
export const proposalKey = (proposal: Pick<RegionProposal, 'pageId' | 'entryId'>) =>
  pageEntryKey(proposal.pageId, proposal.entryId)

/** The proposals of `keys` (`proposalKey`), in the proposals' order. */
export function proposalsOfKeys<P extends Pick<RegionProposal, 'pageId' | 'entryId'>>(
  proposals: readonly P[],
  keys: readonly string[],
): P[] {
  const wanted = new Set(keys)
  return proposals.filter((proposal) => wanted.has(proposalKey(proposal)))
}

const PT_PER_MM = 72 / 25.4

/** The text of a "Region callout" cell: the callout's words and its entry id. */
export const regionCellValue = (text: string, entryId: string) => `${text} [${entryId}]`

/** The entry id a "Region callout" cell names, or null. */
export function parseRegionCell(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return /\[(region:[^[\]]+)\]\s*$/.exec(value)?.[1] ?? null
}

/** The id of the document's "Region callout" text column, or null. */
export const regionColumnId = (document: PdfDocument): string | null =>
  document.records.markupsList.customColumns.find(
    (column) =>
      column.kind === 'text' &&
      column.name.trim().toLowerCase() === REGION_REVIEW_NAMES.column.toLowerCase(),
  )?.id ?? null

/**
 * The Area markups of `document` by the region entry they name, keyed by their page and the entry
 * (`pageEntryKey`, R9): a project's view holds every sheet's Areas, and twin sheets' entries share
 * ids.
 */
export function acceptedRegionsByPage(document: PdfDocument | null): Map<string, string> {
  const out = new Map<string, string>()
  for (const area of regionAreas(document)) {
    const key = pageEntryKey(area.pageId, area.entryId)
    if (!out.has(key)) out.set(key, area.markupId)
  }
  return out
}

/**
 * The Area markups of `document` by the region entry they name (one file's entries: across a
 * project's sheets, `acceptedRegionsByPage`).
 */
export function acceptedRegions(document: PdfDocument | null): Map<string, string> {
  const out = new Map<string, string>()
  if (!document) return out
  const column = regionColumnId(document)
  if (!column) return out
  for (const markup of document.records.markups) {
    if (markup.kind !== 'measure-area') continue
    const entryId = parseRegionCell(markup.customValues?.[column])
    if (entryId && !out.has(entryId)) out.set(entryId, markup.id)
  }
  return out
}

/**
 * Whether two outlines are one face: boxes within half a millimetre and areas within 1 %. Two
 * callouts leadered into one slab close the same face, and a page read again gives its callouts
 * new entry ids; either way it is one Area.
 */
export function sameFace(a: readonly Point2[], b: readonly Point2[]): boolean {
  if (a.length < 3 || b.length < 3) return false
  const p = pointsBox(a)
  const q = pointsBox(b)
  if (
    Math.abs(p.minX - q.minX) > 0.5 ||
    Math.abs(p.minY - q.minY) > 0.5 ||
    Math.abs(p.maxX - q.maxX) > 0.5 ||
    Math.abs(p.maxY - q.maxY) > 0.5
  )
    return false
  const x = Math.abs(ringArea(a))
  const y = Math.abs(ringArea(b))
  return Math.abs(x - y) <= 0.01 * Math.max(x, y)
}

/** The Area markups of `document` that name a region entry, with their page and outer outline. */
export function regionAreas(
  document: PdfDocument | null,
): { markupId: string; entryId: string; pageId: string; outline: Point2[] }[] {
  if (!document) return []
  const column = regionColumnId(document)
  if (!column) return []
  const out: { markupId: string; entryId: string; pageId: string; outline: Point2[] }[] = []
  for (const markup of document.records.markups) {
    if (markup.kind !== 'measure-area') continue
    const entryId = parseRegionCell(markup.customValues?.[column])
    const outline = (markup.geometry as { loops?: Point2[][] }).loops?.[0]
    if (entryId && outline)
      out.push({ markupId: markup.id, entryId, pageId: markup.pageId, outline })
  }
  return out
}

/** The region entries rejected by exclusion findings (`rejectedRegions`). */
export interface RejectedRegions {
  /** Whether the callout `region` (its entry on its page) is rejected. */
  has(region: Pick<IndexedPageRegion, 'id' | 'pageId'>): boolean
}

/**
 * The region entries rejected by exclusion findings (their reason names the id): on the finding's
 * page when its scope names one (R9: the same id on another sheet file is another callout), else
 * on any page (a finding without a page).
 */
export function rejectedRegions(findings: readonly SetFinding[]): RejectedRegions {
  const onPage = new Set<string>()
  const anywhere = new Set<string>()
  for (const finding of findings) {
    if (finding.kind !== 'exclusion') continue
    const pageId = finding.scope.pageId
    for (const match of finding.reason.matchAll(/\b(region:\d+:[0-9a-f]+)\b/g))
      if (pageId) onPage.add(pageEntryKey(pageId, match[1]))
      else anywhere.add(match[1])
  }
  return {
    has: (region) => anywhere.has(region.id) || onPage.has(pageEntryKey(region.pageId, region.id)),
  }
}

/** The proposals of `index` (every page with a current regions entry, or `pageIds`). */
export function regionProposals(
  index: DocumentIndex,
  findings: readonly SetFinding[],
  document: PdfDocument | null,
  pageIds?: readonly string[],
): RegionProposal[] {
  const rejected = rejectedRegions(findings)
  const accepted = acceptedRegionsByPage(document)
  const pages = pageIds ? new Set(pageIds) : null
  // Areas naming an entry the index no longer has (the page was read again): found by their face.
  const current = new Set((index.regions ?? []).map((region) => region.id))
  const stale = regionAreas(document).filter((area) => !current.has(area.entryId))
  const all: RegionProposal[] = []
  for (const region of index.regions ?? []) {
    if (pages && !pages.has(region.pageId)) continue
    if (region.role === 'ignore' || !region.candidates.length) continue
    const face = region.candidates[0].outline
    const level = regionLevel(region.confidence)
    all.push({
      entryId: region.id,
      documentId: index.documentId,
      pageId: region.pageId,
      text:
        region.fromStep && region.thicknessMm !== null
          ? stepRegionText(region.text, region.thicknessMm)
          : region.text,
      role: region.role,
      thicknessMm: region.thicknessMm,
      confidence: region.confidence,
      level: region.thicknessMm === null && level === 'high' ? 'medium' : level,
      region,
      rejected: rejected.has(region),
      markupId:
        accepted.get(pageEntryKey(region.pageId, region.id)) ??
        stale.find((area) => area.pageId === region.pageId && sameFace(area.outline, face))
          ?.markupId ??
        null,
    })
  }
  // One proposal per face and thickness: the accepted one, else one not rejected, else the most
  // confident. Callouts that give one face different thicknesses all stay, for the user to choose,
  // as do different tags of no thickness.
  const rank = (p: RegionProposal) => (p.markupId ? 4 : 0) + (p.rejected ? 0 : 2) + p.confidence
  const out: RegionProposal[] = []
  for (const proposal of all) {
    const face = proposal.region.candidates[0].outline
    const twin = out.findIndex(
      (other) =>
        other.pageId === proposal.pageId &&
        other.role === proposal.role &&
        sameThickness(other, proposal) &&
        sameFace(other.region.candidates[0].outline, face),
    )
    if (twin < 0) out.push(proposal)
    else if (rank(proposal) > rank(out[twin])) out[twin] = proposal
  }
  return out
}

const sameThickness = (a: RegionProposal, b: RegionProposal) =>
  a.thicknessMm === null || b.thicknessMm === null
    ? groupKey(a.role, a.thicknessMm, a.text) === groupKey(b.role, b.thicknessMm, b.text)
    : Math.abs(a.thicknessMm - b.thicknessMm) <= 1

/** The openings of `index` on `pageId`. */
/**
 * A face given its thickness across a step is named by its callout's words with its own thickness
 * ("8" SLAB" across a 2" step: "10" SLAB"), so its row, cell and condition read right.
 */
export function stepRegionText(text: string, thicknessMm: number): string {
  const lead =
    /^\s*(?:\d+\s*'\s*-?\s*)?\d+(?:\s+\d+\/\d+|\/\d+)?\s*(?:"|''|”)|^\s*\d+(?:\.\d+)?\s*MM\b/i
  const thickness = thicknessText(thicknessMm)
  return lead.test(text) ? text.replace(lead, thickness) : `${thickness} (from ${text})`
}

/**
 * The "From step" chip's title: where a face's thickness came from, for the user to check ("10"
 * from “8" SLAB” across a 2" step, on its high side").
 */
export function fromStepText(from: NonNullable<IndexedPageRegion['fromStep']>): string {
  const depth = from.depthText ?? thicknessText(from.depthMm)
  const steps = from.steps > 1 ? ` (${from.steps} steps)` : ''
  const disagree = from.disagree?.length
    ? `; the steps disagree: ${from.disagree.map(thicknessText).join(', ')}`
    : ''
  return `From “${from.text}” (${thicknessText(from.thicknessMm)}) across a ${depth} step, on its ${from.side} side${steps}${disagree}. Check before accepting.`
}

export const pageOpenings = (index: DocumentIndex, pageId: string): IndexedPageOpening[] =>
  (index.openings ?? []).filter((opening) => opening.pageId === pageId)

// ── Thickness groups and conditions ──────────────────────────────────────────────────────────

/** A thickness as drawings write it: 14", 8'-0", 3 1/2"; metric as mm. */
export function thicknessText(mm: number): string {
  const inches = mm / 25.4
  const quarter = Math.round(inches * 4) / 4
  if (Math.abs(inches - quarter) > 0.02) return `${Math.round(mm)} mm`
  if (quarter >= 24 && Number.isInteger(quarter)) {
    const feet = Math.floor(quarter / 12)
    return `${feet}'-${quarter - feet * 12}"`
  }
  const whole = Math.floor(quarter)
  const part = quarter - whole
  const fraction = part === 0.25 ? '1/4' : part === 0.5 ? '1/2' : part === 0.75 ? '3/4' : ''
  return whole && fraction ? `${whole} ${fraction}"` : fraction ? `${fraction}"` : `${whole}"`
}

const ROLE_WORD: Readonly<Record<RegionProposal['role'], string>> = {
  slab: 'slab',
  mat: 'Mat',
  infill: 'Conc on deck',
}

/**
 * The name of a new condition for `role` and `thicknessMm`, from a callout's words; with no
 * thickness, those words ("ST 3").
 */
export function conditionName(
  role: RegionProposal['role'],
  thicknessMm: number | null,
  text?: string,
): string {
  if (thicknessMm === null) return text?.trim() || ROLE_WORD[role]
  const thickness = thicknessText(thicknessMm)
  if (role !== 'slab') return `${thickness} ${ROLE_WORD[role]}`
  // "14" MILD SLAB" → "14" Mild slab"; "14" SLAB" → "14" Slab"; "PT SLAB 9"" → "9" Pt slab".
  const words = slabModifier(text ?? '')
  const modifier = words ? words.charAt(0) + words.slice(1).toLowerCase() : ''
  return modifier ? `${thickness} ${modifier} slab` : `${thickness} Slab`
}

export const folderNameOf = (role: RegionProposal['role']) =>
  role === 'mat' ? REGION_REVIEW_NAMES.matFolder : REGION_REVIEW_NAMES.deckFolder

/** The folder of `name` at the top level, or null. */
export const folderNamed = (document: PdfDocument, name: string) =>
  document.records.takeoffFolders.find(
    (folder) => folder.parentId === null && folder.name.trim().toLowerCase() === name.toLowerCase(),
  ) ?? null

/** The schedule kind a role's conditions come from: mats on grade, else decks. */
export const scheduleTargetOf = (role: RegionProposal['role']): PdfScheduleTarget =>
  role === 'mat' ? 'slab-on-grade' : 'deck'

/**
 * The folder `role`'s new conditions land in: the family `family` names (id, name or path), else
 * the family the template names for the role, else the role's folder by name; null when none exists
 * yet (it is made, named `regionFolderName`).
 */
export function regionFolderOf(
  document: PdfDocument,
  role: RegionProposal['role'],
  family?: string,
): PdfTakeoffFolder | null {
  const folders = document.records.takeoffFolders
  if (family?.trim()) return folderNamedBy(folders, family.trim()) ?? null
  return (
    scheduleFamilyFolder(folders, scheduleTargetOf(role)) ??
    folderNamed(document, folderNameOf(role))
  )
}

/** The name of the folder `regionFolderOf` makes when there is none. */
export const regionFolderName = (role: RegionProposal['role'], family?: string) =>
  family?.trim() || folderNameOf(role)

const DEPTH_TOLERANCE_MM = 1

/**
 * The existing condition a thickness maps to (see the file comment), or null when a new one is
 * made: an area condition of that depth, in the role's folder first; else one named
 * as a new one would be, in the role's folder.
 */
export function conditionFor(
  document: PdfDocument,
  role: RegionProposal['role'],
  thicknessMm: number | null,
  text?: string,
  family?: string,
): PdfMeasurementType | null {
  const folder = regionFolderOf(document, role, family)
  const areas = document.records.measurementTypes.filter((type) => type.kind === 'measure-area')
  // Its Depth is the default of the Depth field, its own over its family's.
  const ofDepth = areas.filter((type) => {
    const depth = conditionSizeMm(document, type, 'depthMm')
    return (
      thicknessMm !== null &&
      depth !== undefined &&
      Math.abs(depth - thicknessMm) <= DEPTH_TOLERANCE_MM
    )
  })
  const rank = (type: PdfMeasurementType) => (folder && type.folderId === folder.id ? 0 : 1)
  const best = [...ofDepth].sort((a, b) => rank(a) - rank(b))[0]
  if (best) return best
  const name = conditionName(role, thicknessMm, text).toLowerCase()
  // Names are unique per kind: one moved into a family is still found.
  return areas.find((type) => type.name.trim().toLowerCase() === name) ?? null
}

export interface ThicknessGroup {
  key: string
  role: RegionProposal['role']
  thicknessMm: number | null
  label: string
  proposals: RegionProposal[]
  /** The condition it maps to: an existing one, or the name a new one gets. */
  condition: { id: string; name: string; existing: true } | { name: string; existing: false }
  /**
   * Its colour in the review: an existing condition's own, else a group tint, which a new
   * condition takes as its style when accepted (so an accepted Area keeps the colour proposed).
   */
  tint: string
}

/** Group tints: distinct on white paper, in group order. */
export const REGION_TINTS = Object.freeze([
  '#1c7ed6',
  '#e8590c',
  '#2f9e44',
  '#ae3ec9',
  '#f08c00',
  '#0c8599',
  '#c2255c',
  '#5c940d',
])

/** The colour an area condition shows in: its fill, else its stroke, else null. */
export const conditionTint = (type: Pick<PdfMeasurementType, 'style'>): string | null =>
  type.style.fillColor ?? type.style.strokeColor ?? null

/** A group's key: its role and thickness, or with no thickness the callout's words (`text`). */
export const groupKey = (role: RegionProposal['role'], thicknessMm: number | null, text = '') =>
  thicknessMm === null
    ? `${role}|tag:${foldMark(text)}`
    : `${role}|${Math.round(thicknessMm * 10) / 10}`

/**
 * The proposals grouped by role and thickness, thickest first within mats, then slabs, then
 * infill, those of no thickness last by tag; `mapping` remaps a group to a condition id (the review's choice).
 */
export function thicknessGroups(
  proposals: readonly RegionProposal[],
  document: PdfDocument | null,
  mapping: Readonly<Record<string, string>> = {},
): ThicknessGroup[] {
  const groups = new Map<string, RegionProposal[]>()
  for (const proposal of proposals) {
    const key = groupKey(proposal.role, proposal.thicknessMm, proposal.text)
    const list = groups.get(key)
    if (list) list.push(proposal)
    else groups.set(key, [proposal])
  }
  const order = { mat: 0, slab: 1, infill: 2 }
  return [...groups.entries()]
    .map(([key, list]): Omit<ThicknessGroup, 'tint'> => {
      const { role, thicknessMm } = list[0]
      const text = commonest(list.map((proposal) => proposal.text))
      const chosen = mapping[key]
        ? document?.records.measurementTypes.find((type) => type.id === mapping[key])
        : null
      const found = chosen ?? (document ? conditionFor(document, role, thicknessMm, text) : null)
      return {
        key,
        role,
        thicknessMm,
        label:
          thicknessMm === null
            ? `${text}, no thickness`
            : `${thicknessText(thicknessMm)} ${role === 'infill' ? 'infill' : role}`,
        proposals: list,
        condition: found
          ? { id: found.id, name: found.name, existing: true }
          : { name: conditionName(role, thicknessMm, text), existing: false },
      }
    })
    .sort(
      (a, b) =>
        order[a.role] - order[b.role] ||
        (b.thicknessMm ?? -1) - (a.thicknessMm ?? -1) ||
        a.label.localeCompare(b.label),
    )
    .map((group, i) => {
      const { condition } = group
      const existing = condition.existing
        ? document?.records.measurementTypes.find((type) => type.id === condition.id)
        : null
      return {
        ...group,
        tint: (existing && conditionTint(existing)) || REGION_TINTS[i % REGION_TINTS.length],
      }
    })
}

const commonest = (values: readonly string[]) => {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

// ── Rejections and checks ────────────────────────────────────────────────────────────────────

const ptBox = (box: PdfBox) => ({
  x: box.minX * PT_PER_MM,
  y: box.minY * PT_PER_MM,
  width: (box.maxX - box.minX) * PT_PER_MM,
  height: (box.maxY - box.minY) * PT_PER_MM,
})

/** Reasons name the entry id so the proposal is not offered again. */
export const rejectionReason = (text: string, entryId: string) =>
  `Not a slab region: “${text}” (${entryId})`

/**
 * `findings` with an exclusion over each callout of `regions` (the user's, confirmed): rejected
 * proposals are not proposed again, and no Issue is raised for them. `documentId` names the
 * document of a region's page (on a project tab, each page's own sheet file).
 */
export function rejectRegions(
  findings: readonly SetFinding[],
  regions: readonly Pick<IndexedPageRegion, 'id' | 'text' | 'boxMm' | 'pageId'>[],
  documentId: string | ((pageId: string) => string),
  source: { source: 'user' | 'agent'; confirmed: boolean } = { source: 'user', confirmed: true },
  newId?: () => string,
): { findings: SetFinding[]; refusal?: undefined } | { refusal: string } {
  const already = rejectedRegions(findings)
  const documentOf = typeof documentId === 'string' ? () => documentId : documentId
  const inputs = regions
    .filter((region) => !already.has(region))
    .map(
      (region): Omit<ExclusionFinding, 'id'> => ({
        kind: 'exclusion',
        reason: rejectionReason(region.text, region.id),
        scope: {
          documentId: documentOf(region.pageId),
          pageId: region.pageId,
          region: ptBox(region.boxMm),
        },
        source: source.source,
        confidence: 1,
        ...(source.confirmed ? { confirmed: true as const } : {}),
      }),
    )
  if (!inputs.length) return { findings: [...findings] }
  const result = addFindings(findings, inputs, newId)
  return result.errors.length ? { refusal: result.errors.slice(0, 3).join(' ') } : result
}

/**
 * R5: a callout (not `ignore`) on a page whose regions were read that closes no region and has no
 * proposal, as an Issue, so none is missed. Rejected callouts raise none.
 */
export function regionChecks(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
): IndexCheck[] {
  const rejected = rejectedRegions(findings)
  const out: IndexCheck[] = []
  for (const index of indexes)
    for (const region of index.regions ?? []) {
      if (region.role === 'ignore' || region.candidates.length || rejected.has(region)) continue
      // RY9: a type tag no slab schedule lists is no callout to miss.
      if (region.typeTag && region.thicknessMm === null) continue
      out.push({
        id: `callout-without-region:${index.documentId}:${region.id}`,
        kind: 'callout-without-region',
        text: `“${region.text}” has no region: ${region.dot ? 'its arrows close none' : 'no leader to a point was found'}`,
        documentId: index.documentId,
        pageId: region.pageId,
        atMm: region.dot ?? null,
        boxMm: region.boxMm,
        entryIds: [region.id],
      })
    }
  return out
}

/** The centre of a ring's box. */
export const ringCentre = (points: readonly Point2[]): Point2 => {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}
