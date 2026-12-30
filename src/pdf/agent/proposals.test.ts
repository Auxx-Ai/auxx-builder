/**
 * The session's proposals: kept per document and revision, the same detect again gives the same id,
 * a moved revision or another document or kind is refused naming the detect tool, the selection
 * keeps low entries and reports entries applied before, and the oldest are forgotten.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool } from '../../agent/core/define'
import { createAgentRegistry } from '../../agent/core/registry'
import {
  confidenceLevel,
  forgetProposals,
  keepProposal,
  markApplied,
  PROPOSALS_KEPT,
  proposalHolds,
  type ProposalDocument,
  type ProposalEntry,
  selectEntries,
  takeProposal,
} from './proposals'

const entries = (): ProposalEntry[] => [
  { id: 'a', confidence: 'high', reasons: [], alternatives: [] },
  { id: 'b', confidence: 'low', reasons: ['no-name'], alternatives: [] },
  { id: 'c', confidence: 'medium', reasons: [], alternatives: ['a'], selected: false },
]
/** A PDF at `revisionId` with nothing a footprint reads. */
const pdf = (revisionId: string, documentId = 'doc-1') =>
  ({
    documentId,
    revisionId,
    source: {},
    pages: [],
    records: { markups: [], calibrations: [] },
  }) as unknown as ProposalDocument
const doc = pdf('r1')
const keep = (key = 'k', revisionId = 'r1') =>
  keepProposal({
    kind: 'rooms',
    documentId: 'doc-1',
    revisionId,
    key,
    settings: {},
    entries: entries(),
  })

beforeEach(() => forgetProposals())

describe('proposals (AS-6)', () => {
  it('maps scores onto levels as the readers do', () => {
    expect([0.9, 0.8, 0.6, 0.5, 0.2].map(confidenceLevel)).toEqual([
      'high',
      'high',
      'medium',
      'medium',
      'low',
    ])
  })

  it('gives the same proposal for the same detect, and another for other settings', () => {
    const first = keep()
    expect(keep().proposalId).toBe(first.proposalId)
    expect(keep('other').proposalId).not.toBe(first.proposalId)
    expect(keep('k', 'r2').proposalId).not.toBe(first.proposalId)
  })

  it('refuses a stale, unknown, foreign or other-kind proposal, naming the detect tool', () => {
    const { proposalId } = keep()
    expect(takeProposal(proposalId, 'rooms', doc)).toMatchObject({ proposalId })
    expect(takeProposal(proposalId, 'rooms', pdf('r2'))).toMatch(
      /changed since .*run detect_rooms again/,
    )
    expect(takeProposal('prop-rooms-zz', 'rooms', doc)).toMatch(/run detect_rooms again/)
    expect(takeProposal(proposalId, 'regions', doc)).toMatch(/run detect_regions/)
    expect(takeProposal(proposalId, 'rooms', pdf('r1', 'doc-2'))).toMatch(/another PDF/)
  })

  it('selects the selected entries, low ones flagged, and reports repeats', () => {
    const proposal = keep()
    const all = selectEntries(proposal, {})
    expect(typeof all !== 'string' && all.apply.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(typeof all !== 'string' && all.low).toEqual(['b'])
    const picked = selectEntries(proposal, { accept: ['c', 'b'], exclude: ['b'] })
    expect(typeof picked !== 'string' && picked.apply.map((entry) => entry.id)).toEqual(['c'])
    expect(selectEntries(proposal, { accept: ['x'] })).toMatch(/no entry x/)

    markApplied(proposal, ['a'], pdf('r2'))
    // Its own take-off carried it on to the revision it made.
    expect(takeProposal(proposal.proposalId, 'rooms', pdf('r2'))).toBe(proposal)
    const again = selectEntries(proposal, {})
    expect(typeof again !== 'string' && again.alreadyApplied).toEqual(['a'])
    expect(typeof again !== 'string' && again.apply.map((entry) => entry.id)).toEqual(['b'])
  })

  it('is carried over edits off its pages, and expires on an edit that touches them (AS-F1)', () => {
    const page = (id: string) => ({ id, sourceIndex: 0, label: id, scaleRegions: [] })
    const at = (revisionId: string, change: (d: Record<string, any>) => void = () => {}) => {
      const d = {
        documentId: 'doc-1',
        revisionId,
        source: { assetId: 'a' },
        pages: [page('p1'), page('p2')],
        records: {
          markups: [{ id: 'm1', pageId: 'p1' }],
          calibrations: [{ id: 'c2', pageId: 'p2', region: null, ratio: 96 }],
        },
      }
      change(d)
      return d as unknown as ProposalDocument
    }
    const proposal = keepProposal({
      kind: 'slab-outline',
      documentId: 'doc-1',
      revisionId: 'r1',
      key: 'p2',
      settings: {},
      entries: entries(),
      scope: { document: at('r1'), pageIds: ['p2'] },
    })
    // Off its page: a markup on p1, a condition, a renamed document.
    expect(
      proposalHolds(
        proposal,
        at('r2', (d) => d.records.markups.push({ id: 'm2', pageId: 'p1' })),
      ),
    ).toBe(true)
    expect(
      proposalHolds(
        proposal,
        at('r2', (d) => (d.name = 'Renamed')),
      ),
    ).toBe(true)
    // On it: a markup moved onto p2, its scale, its page record, the drawing source, its page gone.
    for (const touch of [
      (d: Record<string, any>) => (d.records.markups[0].pageId = 'p2'),
      (d: Record<string, any>) => (d.records.calibrations[0].ratio = 48),
      (d: Record<string, any>) => (d.pages[1].rotation = 90),
      (d: Record<string, any>) => (d.source = { assetId: 'b' }),
      (d: Record<string, any>) => d.pages.pop(),
    ])
      expect(proposalHolds(proposal, at('r2', touch))).toBe(false)
    // Taken at a revision that did not touch it, it is carried there.
    expect(takeProposal(proposal.proposalId, 'slab-outline', at('r3'))).toBe(proposal)
    expect(proposal.revisionId).toBe('r3')
  })

  it(`keeps the last ${PROPOSALS_KEPT}`, () => {
    const first = keep('0')
    for (let i = 1; i <= PROPOSALS_KEPT; i++) keep(String(i))
    expect(takeProposal(first.proposalId, 'rooms', doc)).toMatch(/expired/)
    // Its key is forgotten too: the same detect makes a new one.
    expect(keep('0').proposalId).not.toBe(first.proposalId)
  })

  it('stays whole when detects run together (AS-2: reads overlap, take-offs run alone)', async () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const state = { revisionId: 'r1' }
    const log: string[] = []
    // A detect reads, awaits (the page's linework), then keeps what it found, as the real ones do.
    const detect = defineAgentTool({
      name: 'detect_things',
      title: 'Detect',
      description: 'Keeps a proposal after a wait.',
      documentKind: 'any',
      effect: 'read',
      input: z.strictObject({ key: z.string(), ms: z.number(), ids: z.array(z.string()) }),
      async run(_host, { key, ms, ids }) {
        const revisionId = state.revisionId
        log.push(`start ${key}/${ms}`)
        await wait(ms)
        const proposal = keepProposal({
          kind: 'rooms',
          documentId: 'doc-1',
          revisionId,
          key,
          settings: { ms },
          entries: ids.map((id) => ({ id, confidence: 'high', reasons: [], alternatives: [] })),
        })
        const entries = proposal.entries.map((entry) => entry.id)
        await wait(ms)
        // The proposal it was given did not change under it while another detect kept its own.
        expect(proposal.entries.map((entry) => entry.id)).toEqual(entries)
        log.push(`end ${key}/${ms}`)
        return agentOk({ proposalId: proposal.proposalId, entries })
      },
    })
    const takeOff = defineAgentTool({
      name: 'take_off_things',
      title: 'Take off',
      description: 'Applies a proposal once.',
      documentKind: 'any',
      effect: 'edit',
      input: z.strictObject({ proposalId: z.string() }),
      async run(_host, { proposalId }) {
        log.push('start take-off')
        const proposal = takeProposal(proposalId, 'rooms', pdf(state.revisionId))
        if (typeof proposal === 'string') return agentRefusal(proposal)
        const chosen = selectEntries(proposal, {})
        if (typeof chosen === 'string') return agentRefusal(chosen)
        await wait(2)
        state.revisionId = `${state.revisionId}+`
        markApplied(
          proposal,
          chosen.apply.map((entry) => entry.id),
          pdf(state.revisionId),
        )
        log.push('end take-off')
        return agentOk({
          applied: chosen.apply.map((entry) => entry.id),
          alreadyApplied: chosen.alreadyApplied,
        })
      },
    })
    const registry = createAgentRegistry()
    registry.registerTools('test', [detect, takeOff])
    registry.registerHost({ kind: 'pdf' })
    const [a, b, c] = await Promise.all([
      // The first keeps its proposal at 2 ms and reads it again at 4; the second keeps it at 3.
      registry.run('detect_things', { key: 'same', ms: 2, ids: ['x', 'y', 'w'] }),
      registry.run('detect_things', { key: 'same', ms: 3, ids: ['x', 'y'] }),
      registry.run('detect_things', { key: 'other', ms: 4, ids: ['z'] }),
    ])
    // They overlapped.
    expect(log.slice(0, 3)).toEqual(['start same/2', 'start same/3', 'start other/4'])
    expect(a).toMatchObject({ ok: true, value: { entries: ['x', 'y', 'w'] } })
    const id = (answer: typeof a) =>
      answer.ok ? (answer.value as { proposalId: string }).proposalId : null
    expect(id(a)).toBe(id(b))
    expect(id(c)).not.toBe(id(a))
    expect(new Set([id(a), id(c)]).size).toBe(2)

    // A take-off issued between two detects waits for the first and holds the second back.
    log.length = 0
    const [first, , again] = await Promise.all([
      registry.run('take_off_things', { proposalId: id(a)! }),
      registry.run('detect_things', { key: 'other', ms: 1, ids: ['z'] }),
      registry.run('take_off_things', { proposalId: id(a)! }),
    ])
    expect(first).toMatchObject({ ok: true, value: { applied: ['x', 'y'] } })
    // The take-off applied the entries kept last.
    // Carried to the revision its own take-off made, so the repeat writes nothing twice.
    expect(again).toMatchObject({ ok: true, value: { applied: [], alreadyApplied: ['x', 'y'] } })
    expect(log).toEqual([
      'start take-off',
      'end take-off',
      'start other/1',
      'end other/1',
      'start take-off',
      'end take-off',
    ])
  })
})

describe('proposal ids (RY5)', () => {
  it('carry a random prefix of the session, so another window or session never repeats one', async () => {
    const first = keep().proposalId
    expect(first).toMatch(/^prop-rooms-[0-9a-z]{8}-1$/)
    // After forgetting, the counter starts again but the prefix stays this session's.
    forgetProposals()
    expect(keep().proposalId).toBe(first)
    // Another renderer (a fresh module) counts from 1 too, under another prefix.
    vi.resetModules()
    const other = await import('./proposals')
    const id = other.keepProposal({
      kind: 'rooms',
      documentId: 'doc-1',
      revisionId: 'r1',
      key: 'k',
      settings: {},
      entries: entries(),
    }).proposalId
    expect(id).toMatch(/^prop-rooms-[0-9a-z]{8}-1$/)
    expect(id).not.toBe(first)
    // The other window's id is not one this one knows.
    expect(takeProposal(id, 'rooms', doc)).toMatch(
      /No proposal .* may have expired, or belong to another window/,
    )
  })
})
