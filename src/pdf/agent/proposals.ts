/**
 * Proposal ids for the detect and take-off pairs (agent speed `AS-6`): `detect_rooms`,
 * `detect_regions`, `read_slab_outline` and `takeoff_beams`' dry run keep what they found as a
 * **proposal** and answer its `proposalId`; `take_off_rooms`, `take_off_regions`,
 * `take_off_slab_outline` and `takeoff_beams` take `{ proposalId, accept?, exclude? }` instead of
 * the geometry and settings again.
 *
 * - **Where they live:** in this module's session store, beside the rooms tools' kept detections
 *   (`./room-tools.ts`): process memory of the tab (or the headless runner), never saved, never in
 *   the document. At most `PROPOSALS_KEPT` proposals; the oldest goes first.
 * - **Expiry:** a proposal is for one document at one revision. When the document's revision moves
 *   (any edit, an undo, another tab's save), the proposal is carried forward to the new revision
 *   only when the move did not touch it (the owner's answer 10), else it is stale and its take-off
 *   is refused with a note naming the detect tool to run again. An edit **touches** a proposal when
 *   it changes what its detect read, its `footprint` (`proposalFootprint`): the PDF's drawing
 *   source (`source`: the file, its drawing copy), or, on any of the proposal's pages (its
 *   `pageIds`, the pages the detect read), the page record (size, rotation, source page, label,
 *   scale regions…), a calibration on it (the page scale, a scale region) or a markup on it (added,
 *   changed, deleted, moved onto or off it), or removes the page. Edits elsewhere (another page's
 *   markups, another proposal's take-off on its own pages, conditions, folders, zone sets, the
 *   Summary) do not. A proposal kept with no `scope` holds at its revision only, as before. Its own
 *   take-off touches it (it writes on its pages), so a take-off carries the proposal on to the
 *   revision it made (`markApplied`, the footprint taken again), and a repeat apply finds it.
 * - **Entries:** each with `confidence` (`high | medium | low`, numeric scores mapped by
 *   `confidenceLevel`), `reasons` and `alternatives`. Low entries stay in the list, flagged
 *   (`needsReview` counts them); nothing is dropped by default. `selected` says whether the take-off
 *   applies the entry when `accept` is absent (an outline's other loops are alternatives, not
 *   additions).
 * - **Repeat apply:** the entries a take-off applied are kept per proposal; asked again they are
 *   listed as `alreadyApplied` and not written twice.
 * - **Reads run together:** the detect tools are reads, so two may overlap. Every change to the
 *   store is synchronous (no await between reading and writing it), a kept proposal is replaced,
 *   never changed in place, by a detect, and only the take-offs (edits, which run alone) change
 *   `applied` and `revisionId`.
 */
import { z } from 'zod'
import type { PdfDocument } from '../model/document'
import { type Confidence, confidenceLevel } from './review'

/** What of a PDF a proposal's footprint reads: its drawing source, pages and their records. */
export type ProposalDocument = Pick<
  PdfDocument,
  'documentId' | 'revisionId' | 'source' | 'pages'
> & {
  records: Pick<PdfDocument['records'], 'markups' | 'calibrations'>
}

/** How sure a reader is of an entry (C3; the one vocabulary of `./review.ts`). */
export type ProposalConfidence = Confidence

/** What a detect tool proposes, by the take-off that applies it. */
export type ProposalKind = 'rooms' | 'regions' | 'slab-outline' | 'beams'

/** The tool that makes each kind (named in a stale proposal's refusal). */
export const PROPOSAL_DETECT_TOOL: Readonly<Record<ProposalKind, string>> = Object.freeze({
  rooms: 'detect_rooms',
  regions: 'detect_regions',
  'slab-outline': 'read_slab_outline',
  beams: 'takeoff_beams { dryRun: true }',
})

/** How many proposals the session keeps (all kinds and documents together). */
export const PROPOSALS_KEPT = 24

/** A numeric score 0–1 as a level (`./review.ts`): high ≥ 0.8, medium ≥ 0.5. */
export { confidenceLevel }

export interface ProposalEntry<D = unknown> {
  id: string
  confidence: ProposalConfidence
  reasons: string[]
  /** Other readings of the same thing (a mat's other candidate, an outline's other loop). */
  alternatives: unknown[]
  /** Applied when the take-off names no `accept` (default true). */
  selected?: boolean
  /** What the take-off needs of the entry (kept, never shown). */
  data?: D
}

export interface Proposal<S = unknown, D = unknown> {
  proposalId: string
  kind: ProposalKind
  documentId: string
  /** The document's revision it was made at, or carried on to by its own take-off. */
  revisionId: string
  /** The detect's settings the take-off reuses (pages, options). */
  settings: S
  entries: ProposalEntry<D>[]
  /** Entry ids (or entry and output keys) a take-off of this proposal applied. */
  applied: Set<string>
  /** The pages the detect read; absent: the proposal holds at `revisionId` only. */
  pageIds?: readonly string[]
  /** `proposalFootprint` over `pageIds` at `revisionId`. */
  footprint?: string
}

/**
 * What an edit must change to touch a proposal on `pageIds`: the PDF's drawing source and, per page
 * in order, its record, its calibrations and its markups (by id); a page no longer in the PDF reads
 * as missing. Equal footprints: nothing the detect read has moved.
 */
export function proposalFootprint(document: ProposalDocument, pageIds: readonly string[]): string {
  const ids = [...new Set(pageIds)].sort()
  const on = new Set(ids)
  const byPage = new Map<string, { calibrations: unknown[]; markups: { id: string }[] }>(
    ids.map((id) => [id, { calibrations: [], markups: [] }]),
  )
  for (const calibration of document.records.calibrations)
    if (on.has(calibration.pageId)) byPage.get(calibration.pageId)!.calibrations.push(calibration)
  for (const markup of document.records.markups)
    if (on.has(markup.pageId)) byPage.get(markup.pageId)!.markups.push(markup)
  return JSON.stringify([
    document.source,
    ids.map((id) => {
      const page = byPage.get(id)!
      return [
        id,
        document.pages.find((each) => each.id === id) ?? null,
        page.calibrations,
        page.markups.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      ]
    }),
  ])
}

const kept = new Map<string, Proposal>()
const byKey = new Map<string, string>()
let made = 0

/**
 * RY5: a random prefix of this renderer's proposals, so an id never names a proposal of another
 * window or an earlier session (each keeps its own counter from 1).
 */
const SESSION = Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) =>
  byte.toString(36).padStart(2, '0'),
).join('')

/** Forgets every proposal (tests). */
export function forgetProposals(): void {
  kept.clear()
  byKey.clear()
  made = 0
}

/**
 * Keeps a proposal of `kind` for `documentId` at `revisionId` and returns it. The same detect again
 * (the same document, revision and `key`: a later page of its list) gives the same proposal, with
 * what was applied of it.
 */
export function keepProposal<S, D>(proposal: {
  kind: ProposalKind
  documentId: string
  revisionId: string
  /** What makes two detects the same (settings and pages). */
  key: string
  settings: S
  entries: ProposalEntry<D>[]
  /**
   * The document read and the pages the detect read: the proposal is carried forward over edits
   * that do not touch them. Absent: it holds at `revisionId` only.
   */
  scope?: { document: ProposalDocument; pageIds: readonly string[] }
}): Proposal<S, D> {
  const scoped = proposal.scope
    ? {
        pageIds: [...new Set(proposal.scope.pageIds)],
        footprint: proposalFootprint(proposal.scope.document, proposal.scope.pageIds),
      }
    : {}
  const key = `${proposal.kind}|${proposal.documentId}|${proposal.revisionId}|${proposal.key}`
  const known = byKey.get(key)
  const existing = known ? kept.get(known) : undefined
  if (existing) {
    // A new object, not the kept one changed in place: a read running beside this one keeps the
    // proposal it was given. What was applied (and the revision a take-off carried it to) stays.
    const fresh: Proposal = {
      ...existing,
      settings: proposal.settings,
      entries: proposal.entries as ProposalEntry[],
      ...scoped,
    }
    // Fresh again: kept last.
    kept.delete(existing.proposalId)
    kept.set(existing.proposalId, fresh)
    return fresh as Proposal<S, D>
  }
  const proposalId = `prop-${proposal.kind}-${SESSION}-${(++made).toString(36)}`
  const stored: Proposal<S, D> = {
    proposalId,
    kind: proposal.kind,
    documentId: proposal.documentId,
    revisionId: proposal.revisionId,
    settings: proposal.settings,
    entries: proposal.entries,
    applied: new Set(),
    ...scoped,
  }
  kept.set(proposalId, stored as Proposal)
  byKey.set(key, proposalId)
  while (kept.size > PROPOSALS_KEPT) {
    const oldest = kept.keys().next().value!
    kept.delete(oldest)
    for (const [k, id] of byKey) if (id === oldest) byKey.delete(k)
  }
  return stored
}

/**
 * Whether `proposal` holds at `document`'s revision: made or carried there, or kept with a scope
 * whose footprint the edits since have not touched.
 */
export function proposalHolds(proposal: Proposal, document: ProposalDocument): boolean {
  if (proposal.revisionId === document.revisionId) return true
  return (
    !!proposal.pageIds &&
    proposal.footprint !== undefined &&
    proposalFootprint(document, proposal.pageIds) === proposal.footprint
  )
}

/**
 * The proposal `proposalId` of `kind` for the document `document` at its current revision, or the
 * refusal naming what to do: unknown or expired, of another kind, another document, or stale (an
 * edit since touched its pages, `proposalHolds`). One the edits since did not touch is carried on
 * to the current revision.
 */
export function takeProposal<S, D>(
  proposalId: string,
  kind: ProposalKind,
  document: ProposalDocument,
): Proposal<S, D> | string {
  const detect = PROPOSAL_DETECT_TOOL[kind]
  const found = kept.get(proposalId)
  if (!found)
    return `No proposal ${proposalId} in this window (it may have expired, or belong to another window or an earlier session): run ${detect} again for a fresh proposalId.`
  if (found.kind !== kind)
    return `${proposalId} is a ${found.kind} proposal (from ${PROPOSAL_DETECT_TOOL[found.kind]}), not one this tool takes: run ${detect} for one.`
  if (found.documentId !== document.documentId)
    return `${proposalId} was made on another PDF (${found.documentId}): open it, or run ${detect} on this one.`
  if (!proposalHolds(found, document))
    return `The PDF changed since ${proposalId} was made, on its pages (their markups, scale or drawing), so its entries may be out of date: run ${detect} again with the same settings for a fresh proposalId.`
  // Synchronous from the check: a read running beside it sees it held or carried.
  found.revisionId = document.revisionId
  return found as Proposal<S, D>
}

/** What a take-off applies of a proposal. */
export interface ProposalSelection<D> {
  /** The entries to apply now, in the proposal's order. */
  apply: ProposalEntry<D>[]
  /** Asked for (or selected) but applied by an earlier take-off of this proposal. */
  alreadyApplied: string[]
  /** Low-confidence entries applied now (to review). */
  low: string[]
}

/**
 * The entries of `proposal` to apply: `accept` (ids; absent: the selected entries) less `exclude`
 * and less those applied before (`applied(entry)`, default by entry id), or the refusal naming the
 * ids the proposal does not have.
 */
export function selectEntries<D>(
  proposal: Proposal<unknown, D>,
  choice: {
    accept?: readonly string[] | undefined
    exclude?: readonly string[] | undefined
  },
  applied: (entry: ProposalEntry<D>) => boolean = (entry) => proposal.applied.has(entry.id),
): ProposalSelection<D> | string {
  const ids = new Set(proposal.entries.map((entry) => entry.id))
  const unknown = [...(choice.accept ?? []), ...(choice.exclude ?? [])].filter((id) => !ids.has(id))
  if (unknown.length)
    return `${proposal.proposalId} has no entry ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''} (its entries are the ids ${PROPOSAL_DETECT_TOOL[proposal.kind]} listed).`
  const accept = choice.accept ? new Set(choice.accept) : null
  const exclude = new Set(choice.exclude ?? [])
  const out: ProposalSelection<D> = { apply: [], alreadyApplied: [], low: [] }
  for (const entry of proposal.entries) {
    if (exclude.has(entry.id)) continue
    if (accept ? !accept.has(entry.id) : entry.selected === false) continue
    if (applied(entry)) {
      out.alreadyApplied.push(entry.id)
      continue
    }
    out.apply.push(entry)
    if (entry.confidence === 'low') out.low.push(entry.id)
  }
  return out
}

/**
 * Records `keys` as applied by a take-off of `proposal` and carries it on to `document`, the
 * revision that take-off made (its own edit does not make it stale): its footprint is taken again.
 */
export function markApplied(
  proposal: Proposal<unknown, unknown>,
  keys: Iterable<string>,
  document: ProposalDocument,
): void {
  for (const key of keys) proposal.applied.add(key)
  proposal.revisionId = document.revisionId
  if (proposal.pageIds) proposal.footprint = proposalFootprint(document, proposal.pageIds)
}

/** An entry as a detect tool lists it: id, confidence, reasons and alternatives (C3). */
export const entryOut = (entry: ProposalEntry): Record<string, unknown> => ({
  id: entry.id,
  confidence: entry.confidence,
  reasons: entry.reasons,
  ...(entry.alternatives.length ? { alternatives: entry.alternatives } : {}),
  ...(entry.selected === false ? { selected: false } : {}),
})

/** The fields a detect answer adds: the id, the count needing review, and how to apply it. */
export function proposalOut(proposal: Proposal, takeOff: string): Record<string, unknown> {
  const needsReview = proposal.entries.filter((entry) => entry.confidence === 'low').length
  return {
    proposalId: proposal.proposalId,
    needsReview,
    proposalNote: `${takeOff} { proposalId: "${proposal.proposalId}" } applies ${proposal.entries.some((entry) => entry.selected === false) ? 'the selected entries' : 'every entry'}; "accept" (entry ids) picks, "exclude" leaves out. Low-confidence entries are listed and applied unless excluded: review them. The proposal holds while its pages are unchanged.`,
  }
}

/** The take-off fields that name a proposal. */
export const proposalFields = {
  proposalId: z
    .string()
    .min(1)
    .optional()
    .describe('A proposalId from the detect tool: its entries and settings, not repeated here'),
  exclude: z
    .array(z.string().min(1))
    .max(2000)
    .optional()
    .describe('With proposalId: entry ids to leave out (low-confidence ones you reject)'),
}

/** `accept` as entry ids, with `proposalId` (default the proposal's selected entries). */
export const acceptIdsField = z
  .array(z.string().min(1))
  .max(2000)
  .optional()
  .describe('With proposalId: the entry ids to apply (default every selected entry)')

/** A take-off answer's proposal fields. */
export function appliedOut(
  proposal: Proposal,
  selection: ProposalSelection<unknown>,
): Record<string, unknown> {
  return {
    proposalId: proposal.proposalId,
    applied: selection.apply.map((entry) => entry.id),
    ...(selection.alreadyApplied.length ? { alreadyApplied: selection.alreadyApplied } : {}),
    ...(selection.low.length
      ? {
          lowConfidence: selection.low,
          reviewNote: `${selection.low.length} low-confidence entr${selection.low.length === 1 ? 'y was' : 'ies were'} applied: check them (exclude them next time to leave them out).`,
        }
      : {}),
  }
}
