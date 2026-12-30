/**
 * Slab regions from callouts for the agent (`DI-13` design; `DI-14` naming): `detect_regions` reads
 * the regions pass's proposals (callouts with their region candidates, openings), or starts the
 * pass and returns its job; `take_off_regions` accepts proposals as Area markups of the open PDF
 * (one undo step, `../drawing-index/region-takeoff.ts`) and records rejections as exclusion
 * findings of the set. Positions in PDF points, as the other drawing tools give them.
 *
 * Proposal ids (`./proposals.ts`): `detect_regions` keeps the callouts it lists that have a region
 * (rejected ones left out) as a proposal of the PDF at its revision, each with its level, reasons
 * and the other candidates as alternatives; `take_off_regions { proposalId, accept?, exclude? }`
 * accepts them (default the proposed ones, not those accepted before) without the callouts again.
 * The inline `accept` objects stay.
 */
import { fullAppText } from '../../config/app-edition'
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { pdfEditResult } from './edit-envelope'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { Point2 } from '../../geometry/vec2'
import { HOLE_SUGGESTION_NAMES } from '../drawing/regions'
import { drawingIndexStore } from '../drawing-index/cache'
import { pageEntryKey } from '../drawing-index/passes'
import {
  groupKey,
  REGION_REVIEW_NAMES,
  type RegionProposal,
  regionChecks,
  regionProposals,
  rejectRegions,
  thicknessGroups,
  thicknessText,
} from '../drawing-index/region-review'
import { withFamilyRef } from './condition-refs'
import { familyField } from './schedule-conditions'
import { planRegionTakeoff, type RegionAccept } from '../drawing-index/region-takeoff'
import {
  annotationLayersOf,
  ignoresFor,
  regionEdgeInputFor,
  regionEdgesBasis,
  signatureLabel,
} from '../drawing-index/region-edges'
import type { DrawingIndexService } from '../drawing-index/service'
import { definePdfTool, mmToPt, round, withEndedTool } from './define'
import { needsIndexOf } from './index-needs'
import { confidenceLevel } from './review'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { drawingsFor } from './element-tools'
import { setIdField, setTool, type SetToolDeps } from './set-tools'
import { hostTarget, targetDocumentIdOf, targetIndexes } from './target-index'
import {
  appliedOut,
  keepProposal,
  markApplied,
  type Proposal,
  type ProposalEntry,
  proposalFields,
  proposalOut,
  selectEntries,
  takeProposal,
} from './proposals'
import { joinedIndex } from '../drawing-index/view-index'
import type { DocumentIndex } from '../drawing-index/index-view'
import { resolveTypeTags } from '../drawing-index/regions-pass'

const MM_PER_PT = 25.4 / 72
const ptAt = (p: Point2) => ({
  x: round(mmToPt(p.x), 2),
  y: round(mmToPt(p.y), 2),
})
const mmAt = (p: { x: number; y: number }): Point2 => ({
  x: p.x * MM_PER_PT,
  y: p.y * MM_PER_PT,
})
const ringAreaPt2 = (points: readonly Point2[]) => {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return round(Math.abs(sum / 2) / MM_PER_PT ** 2, 1)
}

const NO_STORE =
  'The drawing index is not available here (no derived store), so regions cannot be detected.'

const INCLUDE = ['callouts', 'openings', 'outlines', 'issues'] as const

const statusOf = (proposal: RegionProposal) =>
  proposal.markupId ? 'accepted' : proposal.rejected ? 'rejected' : 'proposed'

/**
 * RY9: the indexes with their slab type tags resolved from the project's slab schedules (the
 * tables of `project`, else of `indexes`: same sheet first, then the rest).
 */
function withTypeTags(
  indexes: readonly DocumentIndex[],
  project: readonly DocumentIndex[],
): DocumentIndex[] {
  const all = project.length ? project : indexes
  const tables = all.flatMap((index) => index.tables)
  const sheetOf = (pageId: string) =>
    all.flatMap((index) => index.sheets ?? []).find((sheet) => sheet.pageId === pageId)
      ?.sheetNumber ?? null
  return indexes.map((index) =>
    index.regions?.some((region) => region.typeTag && !region.typeTag.schedule)
      ? { ...index, regions: resolveTypeTags(index.regions, tables, sheetOf) }
      : index,
  )
}

/** Why a callout's region is less than certain (C3), from what the pass read. */
function regionReasons(region: RegionProposal['region']): string[] {
  const reasons: string[] = []
  if (region.typeTag) reasons.push(region.typeTag.schedule ? 'type-tag' : 'type-tag-not-scheduled')
  const first = region.candidates[0]
  if (first?.status === 'open') reasons.push('open-region')
  if (first?.gaps.length) reasons.push('leaks')
  if (first?.chords.length) reasons.push('bridged-gaps')
  if (first?.continues?.length) reasons.push('continues-on-other-sheet')
  if (region.candidates.length > 1) reasons.push('several-candidates')
  if (!region.dot) reasons.push('no-leader-dot')
  if (region.fromStep) reasons.push('from-step')
  if (region.fromStep?.disagree) reasons.push('step-disagrees')
  return reasons
}

/** A callout's region proposal as a proposal entry: the other candidates are its alternatives. */
function regionEntry(
  proposals: readonly RegionProposal[],
  proposal: RegionProposal,
): ProposalEntry {
  return {
    id: proposalId(proposals, proposal),
    confidence: proposal.level,
    reasons: regionReasons(proposal.region),
    alternatives: proposal.region.candidates.slice(1).map((candidate, i) => ({
      candidate: i + 1,
      status: candidate.status,
      areaPt2: ringAreaPt2(candidate.outline),
    })),
    // Accepted before: taking it again updates its Area; not by default.
    ...(proposal.markupId ? { selected: false } : {}),
  }
}

/** What `detect_regions` keeps with its proposal. */
interface RegionProposalSettings {
  setId?: string
  pageIds: string[]
}

// ── detect_regions ───────────────────────────────────────────────────────────────────────────

/**
 * A callout's id as the tools give it: its entry id, or with its page (`pageEntryKey`) when a twin
 * on another page has the same one (twin floors of a project's sheet files).
 */
function proposalId(
  proposals: readonly Pick<RegionProposal, 'entryId' | 'pageId'>[],
  region: { id?: string; entryId?: string; pageId: string },
): string {
  const entryId = region.entryId ?? region.id!
  return proposals.some((other) => other.entryId === entryId && other.pageId !== region.pageId)
    ? pageEntryKey(region.pageId, entryId)
    : entryId
}

/** `items` grouped by `key`, in their order. */
function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const item of items) {
    const list = out.get(key(item))
    if (list) list.push(item)
    else out.set(key(item), [item])
  }
  return out
}

const detectRegions = (deps: SetToolDeps, service: DrawingIndexService) =>
  setTool({
    name: 'detect_regions',
    title: 'Detect slab regions',
    description: `Slab regions from thickness callouts ("14" CONC SLAB", "16" MILD" / "SLAB", "8'-0" THK MAT", "3" CONC ON 3" STL DECK"; DI-13) and slab type tags (ST1, MAT 1, SOG 2: the thickness of that row of a slab schedule, same sheet first, then the project's; medium confidence at most, "typeTag" names the schedule row; a tag no schedule lists has no thickness but keeps its region: it is proposed with thickness null and medium confidence at most, its group named by the tag; accept it with a conditionId, or a condition of the tag's name is used, made with no depth); text inside tables is never a callout: per callout its role (slab, mat, infill), thickness, the leader's dot, the double-headed arrows through it, and region candidates (the face of walls, lines, break and step lines around the dot, gaps up to about 1.5 m bridged by chords; status "closed", or "open" with the rectangle the arrows span), with a confidence (high: score ≥ 0.8, medium ≥ 0.5, low); mats have up to three candidates. Slab steps (SYM-3: a line with hatch on its low side, or a step profile drawn across a slab edge, with its depth text "2"") are hard edges ("step" in closedBy) and listed under "steps" (where, the low side, the depth); a face with no callout of its own next to a face whose callout gives its thickness gets a proposal "fromStep" (that thickness minus the depth on the low side, plus on the high side; medium confidence at most, named with its own thickness): check it before accepting. Also X'd openings of any outline with kind void, infill or unknown and a suggested hole kind ("opening"). Reads the regions pass of the drawing index (per sheet; pageIds: ids, numbers or sheet numbers, default the page on screen); pages not read yet are named in "needsIndex" (per PDF, a project's sheet files apart: documentId, the run going's jobId or null, pageIds, passes) and nothing is started: run analyze_document for those without a jobId, follow get_index_status { jobIds }, then call again. Each callout is "proposed", "rejected" (an exclusion finding of the project) or "accepted" (an Area markup naming it in the column "${REGION_REVIEW_NAMES.column}"). "groups": the thicknesses with the condition each maps to. "include" limits the lists (default callouts, openings, issues; "outlines" adds the candidates' points). Per page "edgeClasses" counts its lines by class as the Edges overlay colors them (line, wall, step, match, dashed, structuralDashed: edges; annotation, symbol, hatch, door, ignored: not; a swing door's arc and leaf are "door", and its jamb line across the opening closes the face instead), and "edgeRules" lists the project's ignored lines (Not an edge on one page's lines, Ignore similar on a page or the whole project) and its annotation layer names; a page read with other rules than the project's now is read again. Accept or reject with take_off_regions: the answer's "proposalId" names the callouts listed with a region (each callout's "confidence" high, medium or low with its "score" 0–1 and "reasons"; "needsReview" counts the low ones, which stay listed), and take_off_regions { proposalId } accepts the proposed ones ("accept": callout ids, "exclude": ids to leave out) without listing them again. The proposal holds while its pages are unchanged.`,
    effect: 'read',
    input: z.strictObject({
      documentId: z.string().min(1).optional().describe('A PDF (default the one on screen).'),
      setId: setIdField,
      pageIds: z.array(drawingPageInput).min(1).max(AGENT_LIMITS.maxReadIds).optional(),
      include: z.array(z.enum(INCLUDE)).min(1).optional(),
    }),
    async run(host, input) {
      const store = (deps.store ?? drawingIndexStore)()
      if (!store) return agentRefusal(NO_STORE)
      const target = await deps.reader.target(host, input.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      const pageIds: string[] = []
      for (const ref of input.pageIds ?? [undefined]) {
        const page = await pageOf(source, ref)
        if (typeof page === 'string') return agentRefusal(page)
        if (!pageIds.includes(page.id)) pageIds.push(page.id)
      }
      const drawings = await drawingsFor(deps, host, {
        documentId: target.documentId,
        ...(input.setId ? { setId: input.setId } : {}),
      })
      const findings = 'refusal' in drawings ? [] : drawings.findings
      const rules = 'refusal' in drawings ? undefined : drawings.set?.regionEdges
      // Each page's index in its real document (a project's sheet files, never the view), its slab
      // type tags resolved from the project's schedules (RY9).
      const indexes = withTypeTags(
        await targetIndexes(target, store, pageIds),
        'refusal' in drawings ? [] : drawings.indexes,
      )
      const index = joinedIndex(target.documentId, target.document.name, indexes)
      const documentOf = (pageId: string) => targetDocumentIdOf(target, pageId)
      // Read, and with the set's edge rules as they are now.
      const read = new Set(
        (index.regionPages ?? []).filter(
          (pageId) =>
            (index.regionEdges?.[pageId]?.basis ?? '') ===
            regionEdgesBasis(regionEdgeInputFor(rules, documentOf(pageId), pageId)),
        ),
      )
      const missing = pageIds.filter((id) => !read.has(id))
      // C4: pages without the regions pass are named, never indexed here (analyze_document does).
      const pageNumberOf = (pageId: string) =>
        target.document.pages.findIndex((page) => page.id === pageId) + 1
      const needsIndex = needsIndexOf(
        service,
        [...groupBy(missing, documentOf)].map(([documentId, pages]) => ({
          documentId,
          pageIds: pages,
          passes: ['regions'],
        })),
      )
      const include = new Set(input.include ?? ['callouts', 'openings', 'issues'])
      const sheetOf = (pageId: string) =>
        index.sheets?.find((sheet) => sheet.pageId === pageId)?.sheetNumber ?? null
      const proposals = indexes.flatMap((each) =>
        regionProposals(each, findings, target.document, pageIds),
      )
      const groups = thicknessGroups(
        proposals.filter((proposal) => !proposal.rejected),
        target.document,
      )
      const pagesOut = new Set(pageIds)
      // W6: the callouts with a region, not rejected, as one proposal of the PDF.
      const entries = proposals
        .filter((proposal) => !proposal.rejected)
        .map((proposal) => regionEntry(proposals, proposal))
      const entryOf = new Map(entries.map((entry) => [entry.id, entry]))
      const proposal = entries.length
        ? keepProposal<RegionProposalSettings, unknown>({
            kind: 'regions',
            documentId: target.documentId,
            revisionId: target.document.revisionId,
            key: JSON.stringify([input.setId ?? null, pageIds]),
            settings: {
              ...(input.setId ? { setId: input.setId } : {}),
              pageIds,
            },
            entries,
            // Carried forward over edits off the pages it read.
            scope: { document: target.document, pageIds },
          })
        : null
      return agentOk<Record<string, unknown>>({
        documentId: target.documentId,
        ...(proposal ? proposalOut(proposal as Proposal, 'take_off_regions') : {}),
        pages: pageIds.map((pageId) => {
          const classes = index.regionEdges?.[pageId]?.classes
          const ignores = ignoresFor(rules, documentOf(pageId), pageId).length
          return {
            pageId,
            number: pageNumberOf(pageId),
            sheet: sheetOf(pageId),
            read: read.has(pageId),
            ...(classes ? { edgeClasses: classes } : {}),
            ...(ignores ? { ignores } : {}),
          }
        }),
        edgeRules: {
          ignores: (rules?.ignores ?? []).map((ignore) => ({
            id: ignore.id,
            scope: ignore.pageId ? 'page' : 'set',
            ...(ignore.pageId ? { pageId: ignore.pageId, documentId: ignore.documentId } : {}),
            what: ignore.segments ? 'lines' : 'similar',
            ...(ignore.segments ? { lines: ignore.segments.length } : {}),
            ...(ignore.signature ? { signature: ignore.signature } : {}),
            label: ignore.label ?? signatureLabel(ignore.signature ?? ''),
          })),
          annotationLayers: [...annotationLayersOf(rules)],
        },
        ...(needsIndex
          ? {
              needsIndex,
              note: `${missing.length} page(s) have no regions pass yet (needsIndex): their callouts are not listed.`,
            }
          : {}),
        groups: groups.map((group) => ({
          role: group.role,
          thickness: group.thicknessMm === null ? null : thicknessText(group.thicknessMm),
          thicknessMm: group.thicknessMm,
          callouts: group.proposals.map((proposal) => proposalId(proposals, proposal)),
          condition: group.condition,
          color: group.tint,
          folder:
            group.role === 'mat' ? REGION_REVIEW_NAMES.matFolder : REGION_REVIEW_NAMES.deckFolder,
        })),
        ...(include.has('callouts')
          ? {
              callouts: (index.regions ?? [])
                .filter((region) => pagesOut.has(region.pageId))
                .map((region) => {
                  const proposal = proposals.find(
                    (item) => item.entryId === region.id && item.pageId === region.pageId,
                  )
                  const id = proposalId(proposals, region)
                  const entry = entryOf.get(id)
                  return {
                    id,
                    pageId: region.pageId,
                    text: region.text,
                    role: region.role,
                    thicknessMm: region.thicknessMm,
                    // C3: the level (the proposal entry's when it has one), its score and why.
                    confidence: entry?.confidence ?? confidenceLevel(region.confidence),
                    score: region.confidence,
                    reasons: entry?.reasons ?? regionReasons(region),
                    status: proposal ? statusOf(proposal) : 'no region',
                    ...(proposal?.markupId ? { markupId: proposal.markupId } : {}),
                    ...(region.fromStep
                      ? {
                          fromStep: {
                            callout: region.fromStep.text,
                            calloutThicknessMm: region.fromStep.thicknessMm,
                            depthMm: region.fromStep.depthMm,
                            side: region.fromStep.side,
                            steps: region.fromStep.steps,
                            ...(region.fromStep.disagree
                              ? { disagree: region.fromStep.disagree }
                              : {}),
                          },
                        }
                      : {}),
                    // RY9: a slab type tag and the schedule row giving its thickness.
                    ...(region.typeTag
                      ? {
                          typeTag: {
                            tag: region.typeTag.tag,
                            schedule: region.typeTag.schedule
                              ? {
                                  title: region.typeTag.schedule.title,
                                  row: region.typeTag.schedule.row,
                                  mark: region.typeTag.schedule.tag,
                                  ...(region.typeTag.schedule.sheet !== undefined
                                    ? { sheet: region.typeTag.schedule.sheet }
                                    : {}),
                                }
                              : null,
                          },
                        }
                      : {}),
                    dot: region.dot ? ptAt(region.dot) : null,
                    arrows: region.arrows.length,
                    candidates: region.candidates.map((candidate, i) => ({
                      candidate: i,
                      status: candidate.status,
                      closedBy: candidate.closedBy,
                      chords: candidate.chords.length,
                      ...(candidate.gaps.length ? { gaps: candidate.gaps.map(ptAt) } : {}),
                      ...(candidate.continues?.length
                        ? {
                            continuesOn: candidate.continues.map((item) => item.sheet),
                          }
                        : {}),
                      areaPt2: ringAreaPt2(candidate.outline),
                      vertices: candidate.outline.length,
                      ...(include.has('outlines') ? { outline: candidate.outline.map(ptAt) } : {}),
                    })),
                  }
                }),
            }
          : {}),
        // Slab steps: the boundary, where the step is marked, the low side, the depth.
        steps: (index.steps ?? [])
          .filter((step) => pagesOut.has(step.pageId))
          .map((step) => ({
            pageId: step.pageId,
            a: ptAt(step.a),
            b: ptAt(step.b),
            at: ptAt(step.at),
            lowSide: step.lowSide,
            depthMm: step.depthMm,
            ...(step.depthText ? { depthText: step.depthText } : {}),
          })),
        // Match lines (region detection R2): where a plan continues on another sheet; a region
        // bounded by one lists the sheet in its candidate's "continuesOn".
        matchLines: (index.matchLines ?? [])
          .filter((line) => pagesOut.has(line.pageId))
          .map((line) => ({
            pageId: line.pageId,
            sheet: line.sheet,
            confidence: confidenceLevel(line.confidence),
            score: line.confidence,
            a: ptAt(line.a),
            b: ptAt(line.b),
          })),
        ...(include.has('openings')
          ? {
              openings: (index.openings ?? [])
                .filter((opening) => pagesOut.has(opening.pageId))
                .map((opening) => ({
                  id: opening.id,
                  pageId: opening.pageId,
                  kind: opening.kind,
                  ...(opening.holeKind
                    ? { suggestedHoleType: HOLE_SUGGESTION_NAMES[opening.holeKind] }
                    : {}),
                  ...(opening.text ? { text: opening.text } : {}),
                  confidence: confidenceLevel(opening.confidence),
                  score: opening.confidence,
                  areaPt2: ringAreaPt2(opening.outline),
                  ...(include.has('outlines') ? { outline: opening.outline.map(ptAt) } : {}),
                })),
            }
          : {}),
        ...(include.has('issues')
          ? {
              issues: regionChecks(indexes, findings)
                .filter((check) => check.pageId && pagesOut.has(check.pageId))
                .map((check) => ({
                  kind: check.kind,
                  text: check.text,
                  id: check.entryIds[0],
                })),
            }
          : {}),
      })
    },
  })

// ── take_off_regions ─────────────────────────────────────────────────────────────────────────

const pointInput = z.strictObject({ x: z.number(), y: z.number() })

const acceptItem = z.strictObject({
  id: z.string().min(1).describe('A callout id (region:…) from detect_regions.'),
  candidate: z.number().int().min(0).optional(),
  outline: z.array(pointInput).min(3).max(400).optional(),
  conditionId: z.string().min(1).optional(),
})

const takeOffInput = z.strictObject({
  setId: setIdField,
  ...proposalFields,
  accept: z
    .array(z.union([z.string().min(1), acceptItem]))
    .max(500)
    .optional()
    .describe(
      'Callouts to accept: ids (with proposalId), or objects with a candidate, outline or condition',
    ),
  reject: z.array(z.string().min(1)).max(500).default([]),
  family: familyField,
  dryRun: dryRunField,
})

const takeOffRegions = (deps: SetToolDeps) =>
  definePdfTool<typeof takeOffInput, Record<string, unknown>>({
    name: 'take_off_regions',
    title: 'Take off slab regions',
    description: `Accepts slab region proposals (detect_regions) as Area markups of the open PDF, one undo step. "proposalId" (detect_regions' answer) accepts its proposed callouts ("accept": ids or objects to pick, "exclude": ids to leave out); the answer lists "applied", "alreadyApplied" (accepted by a take-off of the same proposal before, not again) and "lowConfidence" ones applied. Each callout's candidate (default 0; "candidate" picks a mat's other one) or an "outline" of your own (PDF points, at least 3), of its thickness's condition: an existing area condition of that Thickness${fullAppText(' (a priced one first)')}, else one named as the callout ("14" Mild slab", "8'-0" Mat", "3" Conc on deck") with that Thickness, in the takeoff folder "${REGION_REVIEW_NAMES.matFolder}" (mats) or "${REGION_REVIEW_NAMES.deckFolder}" (slabs, infill), folders found by name or made; "family" (CF-5) puts new conditions in that family instead, and without it a family whose schedule kinds include slab-on-grade (mats) or deck (slabs, infill) takes them (set by the template)${fullAppText(', new conditions taking its pricing')}; "conditionId" uses another area condition. Areas go on the layer "${REGION_REVIEW_NAMES.layer}" and name their callout in the Markups List column "${REGION_REVIEW_NAMES.column}"; accepting a callout again updates its Area. Void openings inside an accepted Area become its holes, an accepted infill inside a slab is its own Area and a hole in the slab, and an accepted slab or mat inside another (a stepped part, SYM-3) is its own Area of its own thickness and a hole in the one around it (nothing counted twice). A hole suggested as "Other slab" (a stepped part) or as its opening's suggestedHoleType takes that choice in the first holes field of the condition's family that holds it, and otherwise stays plain; every hole comes out of the Area either way. "reject" (callout ids) records exclusion findings in the PDF's project (not proposed again; one undo step of the project). "dryRun" reports without changing anything.`,
    effect: 'edit',
    input: takeOffInput,
    async run(host, asked) {
      // C1: the family by id, prefix, name or path; a new one made only when none matches.
      const named = withFamilyRef(host.document(), asked)
      if ('refusal' in named) return agentRefusal(named.refusal)
      const input = named.input
      let taken: Proposal | null = null
      let selection: Exclude<ReturnType<typeof selectEntries>, string> | null = null
      let acceptItems = (input.accept ?? []).map((item) =>
        typeof item === 'string' ? { id: item } : item,
      )
      if (input.proposalId) {
        const found = takeProposal(input.proposalId, 'regions', host.document())
        if (typeof found === 'string') return agentRefusal(found)
        taken = found
        const chosen = selectEntries(found, {
          ...(input.accept ? { accept: acceptItems.map((item) => item.id) } : {}),
          ...(input.exclude ? { exclude: input.exclude } : {}),
        })
        if (typeof chosen === 'string') return agentRefusal(chosen)
        selection = chosen
        const asked = new Map(acceptItems.map((item) => [item.id, item]))
        acceptItems = chosen.apply.map((entry) => asked.get(entry.id) ?? { id: entry.id })
        if (!acceptItems.length && !input.reject.length)
          return agentOk({
            documentId: host.document().documentId,
            changed: false,
            ...appliedOut(found, chosen),
            notes: ['Nothing new to accept from this proposal.'],
          })
      } else if (input.exclude)
        return agentRefusal('"exclude" goes with a proposalId (detect_regions gives one).')
      if (!acceptItems.length && !input.reject.length)
        return agentRefusal('Name callouts to accept or reject (detect_regions lists them).')
      const setId = input.setId ?? (taken?.settings as RegionProposalSettings | undefined)?.setId
      const store = (deps.store ?? drawingIndexStore)()
      if (!store) return agentRefusal(NO_STORE)
      const document = host.document()
      // The open view's pages in their real documents (a project's sheet files).
      const target = hostTarget(host)
      const drawings = await drawingsFor(deps, host, {
        documentId: document.documentId,
        ...(setId ? { setId } : {}),
      })
      // RY9: slab type tags resolved as detect_regions resolved them.
      const indexes = withTypeTags(
        await targetIndexes(target, store),
        'refusal' in drawings ? [] : drawings.indexes,
      )
      const set = 'refusal' in drawings ? null : drawings.set
      const findings = 'refusal' in drawings ? [] : drawings.findings
      const proposals = indexes.flatMap((each) => regionProposals(each, findings, host.document()))
      // By the ids detect_regions gives: the entry id, with its page when a twin shares it (R9).
      const byId = new Map(
        proposals.flatMap((proposal) => [
          [proposalId(proposals, proposal), proposal] as const,
          [pageEntryKey(proposal.pageId, proposal.entryId), proposal] as const,
        ]),
      )
      const unknown = [...acceptItems.map((item) => item.id), ...input.reject].filter(
        (id) => !byId.has(id),
      )
      if (unknown.length)
        return agentRefusal(
          `No region proposal ${unknown.slice(0, 5).join(', ')} on this PDF (detect_regions lists them; a callout without a region has none).`,
        )
      const out: Record<string, unknown> = {
        documentId: document.documentId,
        ...(taken && selection ? appliedOut(taken, selection) : {}),
      }
      /** The proposal's accepted entries, once written (not on a dry run). */
      const applied = () => {
        if (taken && selection && !input.dryRun)
          markApplied(
            taken,
            selection.apply.map((entry) => entry.id),
            host.document(),
          )
      }

      // Rejections: exclusion findings of the set.
      if (input.reject.length) {
        if (!set)
          return agentRefusal(
            'Rejections are kept in the PDF’s project, and it is in none: make one (add_to_project with createSet) or only accept.',
          )
        // Each rejection names its page's real document, never the view.
        const byDocument = groupBy(
          input.reject.map((id) => byId.get(id)!),
          (proposal) => proposal.documentId,
        )
        const outcome = await deps.editor.edit(
          set.documentId,
          'Reject slab regions',
          (current) => {
            let next = current.findings ?? []
            for (const [documentId, rejected] of byDocument) {
              const change = rejectRegions(
                next,
                rejected.map((proposal) => proposal.region),
                documentId,
                { source: 'agent', confirmed: false },
              )
              if ('refusal' in change && change.refusal) throw new Error(change.refusal)
              next = (change as { findings: typeof findings }).findings as typeof next
            }
            return next.length ? { ...current, findings: [...next] } : current
          },
          { dryRun: input.dryRun },
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        out.rejected = input.reject
        out.setId = set.documentId
      }

      // Acceptances: one edit of the PDF.
      if (acceptItems.length) {
        // detect_regions' group tints, so a new condition keeps the colour it was listed with.
        const tintOf = new Map(
          thicknessGroups(
            proposals.filter((proposal) => !proposal.rejected),
            document,
          ).map((group) => [group.key, group.tint]),
        )
        const accepts: RegionAccept[] = acceptItems.map((item) => {
          const proposal = byId.get(item.id)!
          const tint = tintOf.get(groupKey(proposal.role, proposal.thicknessMm, proposal.text))
          return {
            proposal,
            ...(tint ? { tint } : {}),
            ...(item.candidate !== undefined ? { candidate: item.candidate } : {}),
            ...(item.outline ? { outline: item.outline.map(mmAt) } : {}),
            ...(item.conditionId ? { conditionId: item.conditionId } : {}),
          }
        })
        const openings = indexes.flatMap((each) => each.openings ?? [])
        const plan = planRegionTakeoff(host.document(), accepts, openings, {
          author: host.author(),
          now: new Date().toISOString(),
          ...(input.family ? { family: input.family } : {}),
        })
        const { report } = plan
        Object.assign(out, {
          conditions: report.conditions,
          ...(report.folders.some((folder) => folder.created) ? { folders: report.folders } : {}),
          // C7: the envelope's created/updated are ids per kind; these are the regions.
          createdRegions: report.created,
          ...(report.updated.length ? { updatedRegions: report.updated } : {}),
          unchanged: report.unchanged,
          ...(report.skipped.length ? { skipped: report.skipped } : {}),
          ...(report.holesLeftOut.length ? { holesLeftOut: report.holesLeftOut } : {}),
          ...(report.notes.length ? { notes: report.notes } : {}),
          markupIds: plan.markupIds,
        })
        if (plan.mutate) {
          const outcome = host.edit(
            `Take off slab regions (${accepts.length})`,
            plan.mutate,
            input.dryRun ? { dryRun: true } : {},
          )
          if (!outcome.ok) return agentRefusal(outcome.reason)
          applied()
          // C7: the edit envelope, as commitPlan's.
          return pdfEditResult(
            host,
            outcome,
            withEndedTool(out, outcome.endedTool, input.dryRun),
            input.dryRun,
          )
        }
      }
      applied()
      return agentOk({ ...out, ...(input.dryRun ? { dryRun: true } : {}) })
    },
  })

/** The slab region tools over the set tools' `deps` and the index service. */
export function createRegionTools(deps: SetToolDeps, service: DrawingIndexService): AnyAgentTool[] {
  return [detectRegions(deps, service), takeOffRegions(deps)] as AnyAgentTool[]
}
