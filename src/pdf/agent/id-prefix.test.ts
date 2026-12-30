import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory, testRectangle } from '../commands/test-fixtures'
import { createPdfAgentHost } from './host'
import { ambiguousIdPrefix, resolveIdPrefixes } from './id-prefix'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'

/*
 * Unique id prefixes in the PDF edit tools: an exact id as before, a unique prefix of 8 characters
 * or more as its full id, an ambiguous prefix refused with its candidates, a shorter or unknown one
 * refused by the tool as before; also inside `apply_batch`.
 */

const A = '39016bac-0000-4000-8000-000000000001'
const B = '7a1e55c2-0000-4000-8000-000000000002'
const C1 = 'c0ffee00-1111-4000-8000-000000000003'
const C2 = 'c0ffee00-2222-4000-8000-000000000004'
const ids = [A, B, C1, C2]

const document = () => markupHistory(ids.map((id) => testRectangle(id))).document

describe('resolveIdPrefixes', () => {
  it('keeps exact ids, and the input itself when nothing changes', () => {
    const input = { ids: [A, B], markupId: C1, strokeColor: '#00ff00' }
    expect(resolveIdPrefixes(document(), input)).toEqual({ input })
    expect((resolveIdPrefixes(document(), input) as { input: unknown }).input).toBe(input)
  })

  it('makes a unique prefix of 8 characters or more the full id, at any depth', () => {
    const input = {
      ids: ['39016bac', B],
      targets: [{ markupId: '7A1E55C2-0000' }],
      note: '39016bac',
    }
    expect(resolveIdPrefixes(document(), input)).toEqual({
      input: { ids: [A, B], targets: [{ markupId: B }], note: '39016bac' },
    })
    expect(input.ids[0]).toBe('39016bac')
  })

  it('refuses an ambiguous prefix with its candidates', () => {
    const result = resolveIdPrefixes(document(), { ids: [A, 'c0ffee00'] })
    expect(result).toEqual({ refusal: ambiguousIdPrefix('c0ffee00', [C1, C2]) })
    expect((result as { refusal: string }).refusal).toBe(
      `The id prefix "c0ffee00" matches 2 records: "${C1}", "${C2}". Give more characters or the full id.`,
    )
  })

  it('lists at most 5 candidates', () => {
    const many = Array.from({ length: 7 }, (_, i) => `abcdef12-0000-4000-8000-00000000000${i}`)
    expect(ambiguousIdPrefix('abcdef12', many)).toMatch(
      /matches 7 records: ("abcdef12[^"]+", ){4}"abcdef12[^"]+" and 2 more\./,
    )
  })

  it('leaves short, unknown and document ids as they are', () => {
    const input = { ids: ['39016ba', 'deadbeef'], documentId: '39016bac', layerIds: ['zzzzzzzz'] }
    expect(resolveIdPrefixes(document(), input)).toEqual({ input })
  })

  it('resolves other record kinds too (layers, pages)', () => {
    const doc = document()
    doc.layers.push({ id: 'aa11bb22-0000-4000-8000-000000000009', name: 'Trade', visible: true })
    expect(resolveIdPrefixes(doc, { layerId: 'aa11bb22' })).toEqual({
      input: { layerId: 'aa11bb22-0000-4000-8000-000000000009' },
    })
  })
})

describe('PDF edit tools with id prefixes', () => {
  let history: PdfHistory
  const cleanups: (() => void)[] = []

  beforeEach(() => {
    history = new PdfHistory(document())
    const host = createPdfAgentHost({
      document: () => history.document,
      history: () => history,
      busy: () => null,
      activeTool: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
      undo: () => !!history.undo(),
      redo: () => !!history.redo(),
      selection: () => [],
      select: () => {},
      activePageId: () => 'page-1',
      author: () => 'Agent Ann',
      pageText: async () => ({ pageIndex: 0, runs: [] }),
      renderPage: async () => ({ png: new Uint8Array(), width: 1, height: 1 }),
    })
    cleanups.push(registerAgentTools(PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS))
    cleanups.push(registerAgentHost(host))
  })
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  const subjectOf = (id: string) =>
    history.document.records.markups.find((markup) => markup.id === id)?.subject

  it('takes an exact id and a unique prefix', async () => {
    const exact = await runAgentTool('set_markup_properties', { ids: [A], subject: 'Exact' })
    expect(exact.ok).toBe(true)
    const prefixed = await runAgentTool('set_markup_properties', {
      ids: ['7a1e55c2'],
      subject: 'Prefixed',
    })
    expect(prefixed.ok).toBe(true)
    expect(subjectOf(A)).toBe('Exact')
    expect(subjectOf(B)).toBe('Prefixed')
  })

  it('refuses an ambiguous prefix, a short one and an unknown id', async () => {
    const ambiguous = await runAgentTool('set_markup_properties', {
      ids: ['c0ffee00'],
      subject: 'X',
    })
    expect(ambiguous).toMatchObject({ ok: false })
    expect(!ambiguous.ok && ambiguous.reason).toContain(`"${C1}", "${C2}"`)
    const short = await runAgentTool('set_markup_properties', { ids: ['39016ba'], subject: 'X' })
    expect(!short.ok && short.reason).toMatch(/no markup "39016ba"/)
    const unknown = await runAgentTool('set_markup_properties', { ids: ['deadbeef'], subject: 'X' })
    expect(!unknown.ok && unknown.reason).toMatch(/no markup "deadbeef"/)
    expect(history.document.records.markups.every((markup) => markup.subject !== 'X')).toBe(true)
  })

  it('runs a batch of full ids and prefixes, and names the operation of an ambiguous one', async () => {
    const batch = await runAgentTool('apply_batch', {
      operations: [
        { tool: 'set_markup_properties', input: { ids: [A, '7a1e55c2'], subject: 'Both' } },
        { tool: 'set_markup_properties', input: { ids: ['c0ffee00-1111'], subject: 'One' } },
      ],
    })
    expect(batch.ok).toBe(true)
    expect([subjectOf(A), subjectOf(B), subjectOf(C1), subjectOf(C2)]).toEqual([
      'Both',
      'Both',
      'One',
      'Rectangle',
    ])
    const refused = await runAgentTool('apply_batch', {
      operations: [
        { tool: 'set_markup_properties', input: { ids: [A], subject: 'Never' } },
        { tool: 'set_markup_properties', input: { ids: ['c0ffee00'], subject: 'Never' } },
      ],
    })
    expect(!refused.ok && refused.reason).toMatch(
      /^Operation 1 \(set_markup_properties\): The id prefix "c0ffee00" matches 2 records/,
    )
    expect(subjectOf(A)).toBe('Both')
  })
})
