/**
 * `takeoff_beams`: the Take off beams step as a tool. The beam tags of the drawing index
 * (`query_elements { kind: "beam" }`) on pages of the open PDF are placed on their beams
 * (`../drawing-index/beams.ts`) and become Linear markups, one condition per mark
 * (`./beam-takeoff-plan.ts`), one undo step of the PDF; the tags it could not place are listed with
 * why. Registered app-wide with the set tools, for the open PDF (`documentKind: 'pdf'`; its
 * `documentId` must be the PDF on screen).
 *
 * Proposal ids (`./proposals.ts`): a dry run keeps the placed beams as a proposal of the PDF at its
 * revision (one entry per beam, by its first tag, with a level, reasons and the other mark of an
 * overlap as its alternative) and answers its `proposalId`; `takeoff_beams { proposalId, accept?,
 * exclude? }` takes off those beams with the dry run's set, pages, marks and family.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { NO_CHANGE, pdfEditResult } from './edit-envelope'
import { cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { sheetToSheetLinks } from '../../persistence/set-findings'
import { readBeamPages } from '../drawing-index/beams'
import { withFamilyRef } from './condition-refs'
import { definePdfTool, mmToPt, round } from './define'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { drawingsFor } from './element-tools'
import { documentOfIndex, targetDocumentIdOf } from './target-index'
import { indexOfPage, viewIndexes } from '../drawing-index/view-index'
import { BEAM_TAKEOFF_NAMES, planBeamTakeoff } from './beam-takeoff-plan'
import { createScheduleConditionTools, familyField } from './schedule-conditions'
import { setIdField, type SetToolDeps } from './set-tools'
import type { PlacedBeam } from '../drawing/beam-edges'
import {
  acceptIdsField,
  appliedOut,
  entryOut,
  keepProposal,
  markApplied,
  type Proposal,
  type ProposalConfidence,
  type ProposalEntry,
  proposalFields,
  proposalOut,
  selectEntries,
  takeProposal,
} from './proposals'

/** The entries, unplaced tags and markup ids an answer lists at most (C2: with `<name>Total`). */
const MAX_LISTED = 500
/** The updated, locked, linked-sheet and depth-needed items an answer lists at most. */
const MAX_REPORTED = 200

/** What a dry run keeps with its proposal: the set, pages, marks and family it read with. */
interface BeamProposalSettings {
  setId?: string
  pageIds?: string[]
  marks?: string[]
  family?: string
}

type BeamPages = Exclude<Awaited<ReturnType<typeof readBeamPages>>, { refusal: string }>

/** Each beam's entry id: its first tag, with its page when a tag id repeats across pages. */
function beamIds(pages: BeamPages): Map<PlacedBeam, string> {
  const seen = new Map<string, number>()
  for (const page of pages)
    for (const beam of page.beams) seen.set(beam.tagIds[0], (seen.get(beam.tagIds[0]) ?? 0) + 1)
  const out = new Map<PlacedBeam, string>()
  for (const page of pages)
    for (const beam of page.beams)
      out.set(
        beam,
        seen.get(beam.tagIds[0])! > 1 ? `${page.pageId}|${beam.tagIds[0]}` : beam.tagIds[0],
      )
  return out
}

/** A placed beam as a proposal entry (C3): why it is less than certain, and an overlap's mark. */
function beamEntry(
  beam: PlacedBeam,
  id: string,
  page: BeamPages[number],
  linked: ReadonlySet<string>,
): ProposalEntry<{ mark: string; pageId: string }> {
  const reasons: string[] = []
  if (beam.widthFrom === 'drawing') reasons.push('width-from-drawing')
  if (beam.depthMm === null) reasons.push(beam.depthVaries ? 'depth-varies' : 'depth-unknown')
  if (beam.lengthMm === null) reasons.push('no-scale')
  const overlaps = page.placed.overlaps.filter((item) =>
    item.tagIds.some((tagId) => beam.tagIds.includes(tagId)),
  )
  if (overlaps.length) reasons.push('overlaps-other-mark')
  if (linked.has(`${page.pageId}|${beam.tagIds[0]}`)) reasons.push('on-linked-sheet')
  const confidence: ProposalConfidence =
    overlaps.length || beam.lengthMm === null
      ? 'low'
      : beam.widthFrom === 'drawing' || beam.depthMm === null
        ? 'medium'
        : 'high'
  return {
    id,
    confidence,
    reasons,
    alternatives: overlaps.map((item) => {
      const other = item.tagIds[0] && beam.tagIds.includes(item.tagIds[0]) ? 1 : 0
      return { mark: item.marks[other], tagId: item.tagIds[other] }
    }),
    data: { mark: beam.mark, pageId: page.pageId },
  }
}

const createTakeoffBeams = (deps: SetToolDeps) =>
  definePdfTool({
    name: 'takeoff_beams',
    title: 'Take off beams',
    description: `Takes off beams from their tags (IL-86): each tag of a beam schedule (and grade beam schedule) found by the drawing index on pages of the open PDF is placed on its beam: the pair of parallel lines spaced at the schedule's width (at the view's scale; without a width any beam-like pair) nearest the tag, dashed or solid, at any angle, however long, split where a column (a filled shape or small closed outline) crosses it, the segment holding the tag kept; tags of one mark on one run make one beam. Each beam becomes a Linear markup along its center line, of a Linear condition per mark ("${BEAM_TAKEOFF_NAMES.condition('B12')}") drawn as a band of the beam's width with its depth as Height, in the family "family" names (a folder id, name or path; made at the top level when missing), else the family whose schedule kinds include beam (CF-5, set by the template), else the folder "${BEAM_TAKEOFF_NAMES.folder}"; new conditions in a family take its pricing and a color of their own; on the layer "${BEAM_TAKEOFF_NAMES.layer}"; the Markups List column "${BEAM_TAKEOFF_NAMES.tagColumn}" names the tag, so a run again updates moved beams instead of adding them. A beam already measured on a sheet linked to its page (link_sheets: the same condition at the same place) is left out (onLinkedSheet): counted once. "unplaced" lists the tags it could not place and why (no-edges: no parallel pair at the width near the tag; in-column; too-short). "pageIds" (default every page with beam tags) and "marks" filter. A mark whose schedule depth is a word ("48" x VARIES") or missing keeps its width and is listed in "depthNeeded" (depth "varies" with the text, or "unknown"): its condition has no Height until one is set. Needs the PDF indexed (analyze_document); a page with no scale gets its view's. One undo step of the PDF. A dry run answers a "proposalId" and "entries" (each beam by its first tag id, with its mark, a confidence high, medium or low and reasons: width-from-drawing, depth-varies, depth-unknown, no-scale, overlaps-other-mark, on-linked-sheet; "needsReview" counts the low ones): takeoff_beams { proposalId } then takes off those beams with the same set, pages, marks and family ("accept": entry ids, "exclude": ids to leave out; "alreadyApplied" lists those a take-off of it wrote before). The proposal holds while its pages are unchanged.`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      pageIds: z.array(drawingPageInput).min(1).max(500).optional(),
      marks: z.array(z.string().min(1).max(50)).min(1).max(500).optional(),
      family: familyField,
      ...proposalFields,
      accept: acceptIdsField,
      dryRun: dryRunField,
    }),
    async run(host, asked) {
      // C1: the family by id, prefix, name or path; a new one made only when none matches.
      const named = withFamilyRef(host.document(), asked)
      if ('refusal' in named) return agentRefusal(named.refusal)
      const input = named.input
      const document = host.document()
      let taken: Proposal<BeamProposalSettings, { mark: string; pageId: string }> | null = null
      if (input.proposalId) {
        if (input.pageIds || input.marks)
          return agentRefusal(
            'With proposalId, pick beams with "accept" and "exclude" (entry ids), not pageIds or marks.',
          )
        const found = takeProposal<BeamProposalSettings, { mark: string; pageId: string }>(
          input.proposalId,
          'beams',
          document,
        )
        if (typeof found === 'string') return agentRefusal(found)
        taken = found
      } else if (input.accept || input.exclude)
        return agentRefusal(
          '"accept" and "exclude" go with a proposalId (takeoff_beams { dryRun: true } gives one).',
        )
      const settings: BeamProposalSettings = taken?.settings ?? {
        ...(input.setId ? { setId: input.setId } : {}),
        ...(input.marks ? { marks: input.marks } : {}),
        ...(input.family ? { family: input.family } : {}),
      }
      const family = input.family ?? settings.family
      const drawings = await drawingsFor(deps, host, {
        setId: input.setId ?? settings.setId,
        documentId: document.documentId,
      })
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const target = await deps.reader.target(host, document.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      let pageIds: string[] | undefined = taken?.settings.pageIds
      if (input.pageIds) {
        pageIds = []
        for (const ref of input.pageIds) {
          const page = await pageOf(source, ref)
          if (typeof page === 'string') return agentRefusal(page)
          pageIds.push(page.id)
        }
      }
      // Per real document of the open PDF's pages (a Sheets tab's sheet files, each its own index);
      // a single PDF is its own one.
      const marks = input.marks ?? settings.marks
      const read: BeamPages = []
      let refusal: string | null = null
      for (const index of viewIndexes(drawings.indexes, target.store, target.document)) {
        const own = documentOfIndex(target, index)
        const wanted = pageIds?.filter((id) => own.pages.some((page) => page.id === id))
        if (wanted && !wanted.length) continue
        const each = await readBeamPages(
          own,
          drawings.indexes,
          drawings.findings,
          (pageId) => source.linework(pageId, true),
          {
            ...(wanted ? { pageIds: wanted } : {}),
            ...(marks ? { marks } : {}),
          },
        )
        if ('refusal' in each) refusal ??= each.refusal
        else read.push(...each)
      }
      if (!read.length)
        return agentRefusal(
          refusal ?? 'The PDF has no drawing index. Analyze it first (analyze_document).',
        )
      // W6: with a proposal, only its chosen beams not taken off from it before.
      const idOf = beamIds(read)
      let selection: Exclude<ReturnType<typeof selectEntries>, string> | null = null
      let pages = read
      if (taken) {
        const chosen = selectEntries(taken, {
          ...(input.accept ? { accept: input.accept } : {}),
          ...(input.exclude ? { exclude: input.exclude } : {}),
        })
        if (typeof chosen === 'string') return agentRefusal(chosen)
        selection = chosen
        const wanted = new Set(chosen.apply.map((entry) => entry.id))
        const missing = [...wanted].filter((id) => ![...idOf.values()].includes(id))
        if (missing.length)
          return agentRefusal(
            `The beams ${missing.slice(0, 5).join(', ')} of ${taken.proposalId} are not placed any more: run takeoff_beams { dryRun: true } again.`,
          )
        pages = read.map((page) => ({
          ...page,
          beams: page.beams.filter((beam) => wanted.has(idOf.get(beam)!)),
        }))
        if (!wanted.size)
          return agentOk<Record<string, unknown>>({
            setId: drawings.set?.documentId ?? null,
            changed: false,
            ...appliedOut(taken as Proposal, chosen),
            notes: ['Nothing new to take off from this proposal.'],
          })
      }
      // Planned on the document as it is now: nothing awaits between the plan and the edit.
      const plan = planBeamTakeoff(host.document(), pages, {
        author: host.author(),
        now: new Date().toISOString(),
        links: sheetToSheetLinks(drawings.set?.sheetLinks),
        documentOf: (pageId) => targetDocumentIdOf(target, pageId),
        ...(family ? { family } : {}),
      })
      if (typeof plan === 'string') return agentRefusal(plan)
      // A dry run without a proposal proposes every placed beam (C3: each with its review).
      let proposed: Proposal | null = null
      if (!taken && input.dryRun) {
        const linked = new Set(
          plan.report.onLinkedSheet.map((item) => `${item.pageId}|${item.tagId}`),
        )
        proposed = keepProposal({
          kind: 'beams',
          documentId: document.documentId,
          revisionId: document.revisionId,
          key: JSON.stringify([
            input.setId ?? null,
            pageIds ?? null,
            marks ?? null,
            family ?? null,
          ]),
          settings: { ...settings, ...(pageIds ? { pageIds } : {}) },
          // Carried forward over edits off the pages it read.
          scope: { document, pageIds: read.map((page) => page.pageId) },
          entries: read.flatMap((page) =>
            page.beams.map((beam) => beamEntry(beam, idOf.get(beam)!, page, linked)),
          ),
        }) as Proposal
      }
      const sheetOf = (pageId: string) =>
        indexOfPage(drawings.indexes, target.store, target.documentId, pageId)?.sheets?.find(
          (item) => item.pageId === pageId,
        )?.sheetNumber ??
        host.document().pages.find((item) => item.id === pageId)?.label ??
        pageId
      const tagText = new Map<string, { at: { x: number; y: number } }>()
      for (const page of pages)
        for (const tag of page.tags)
          tagText.set(tag.id, {
            at: {
              x: round(mmToPt((tag.boxMm.minX + tag.boxMm.maxX) / 2), 1),
              y: round(mmToPt((tag.boxMm.minY + tag.boxMm.maxY) / 2), 1),
            },
          })
      const { report } = plan
      const out = {
        setId: drawings.set?.documentId ?? null,
        ...(proposed
          ? {
              ...proposalOut(proposed, 'takeoff_beams'),
              ...cappedList('entries', proposed.entries, MAX_LISTED, (entry) => ({
                ...entryOut(entry),
                mark: (entry.data as { mark: string }).mark,
                pageId: (entry.data as { pageId: string }).pageId,
              })),
            }
          : {}),
        ...(taken && selection ? appliedOut(taken as Proposal, selection) : {}),
        pages: pages.map(({ pageId, tags, placed }) => ({
          pageId,
          sheet: sheetOf(pageId),
          tags: tags.length,
          beams: placed.beams.length,
          ...(placed.sameRun.length && { sameRun: placed.sameRun.length }),
          ...(placed.beams.some((beam) => beam.dashed) && {
            dashed: placed.beams.filter((beam) => beam.dashed).length,
          }),
          ...(placed.overlaps.length && { overlaps: placed.overlaps }),
        })),
        ...cappedList(
          'unplaced',
          pages.flatMap(({ pageId, placed }) =>
            placed.unplaced.map((item) => ({
              mark: item.mark,
              tagId: item.tagId,
              sheet: sheetOf(pageId),
              pageId,
              reason: item.reason,
              ...(tagText.get(item.tagId) ?? {}),
              ...(item.widthPaperMm !== null && {
                widthPt: round(mmToPt(item.widthPaperMm), 2),
              }),
            })),
          ),
          MAX_LISTED,
        ),
        conditions: report.conditions,
        createdCount: report.created.length,
        ...cappedList('updatedBeams', report.updated, MAX_REPORTED),
        unchanged: report.unchanged,
        ...(report.onLinkedSheet.length &&
          cappedList('onLinkedSheet', report.onLinkedSheet, MAX_REPORTED)),
        ...(report.locked.length && cappedList('locked', report.locked, MAX_REPORTED)),
        ...(report.calibrated.length && { calibrated: report.calibrated }),
        ...(report.depthNeeded.length && {
          ...cappedList('depthNeeded', report.depthNeeded, MAX_REPORTED),
          depthNote:
            'These conditions have no depth (Height): the schedule gives none or says it varies. Set it per beam or per condition (from sections or the slab steps) before reading side areas or volumes.',
        }),
        ...cappedList('markupIds', plan.markupIds, MAX_LISTED),
        ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
      }
      const applied = () => {
        if (taken && selection && !input.dryRun)
          markApplied(
            taken as Proposal,
            selection.apply.map((entry) => entry.id),
            host.document(),
          )
      }
      if (!plan.mutate) {
        applied()
        return pdfEditResult(host, NO_CHANGE, out, input.dryRun)
      }
      const outcome = host.edit('Take off beams', plan.mutate, input.dryRun ? { dryRun: true } : {})
      if (!outcome.ok) return agentRefusal(outcome.reason)
      applied()
      // C7: the edit envelope, as commitPlan's.
      return pdfEditResult(host, outcome, out, input.dryRun)
    },
  })

/** The beam takeoff tool over the set tools' `deps`, with `CF-5`'s schedule conditions. */
export function createBeamTakeoffTools(deps: SetToolDeps): AnyAgentTool[] {
  return [createTakeoffBeams(deps), ...createScheduleConditionTools(deps)] as AnyAgentTool[]
}
