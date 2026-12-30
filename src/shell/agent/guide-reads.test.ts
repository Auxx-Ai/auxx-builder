import { describe, expect, it } from 'vitest'
import { agentGuideHref, agentGuideReadRequest } from './guide-open'
import {
  agentGuidesFollowed,
  agentGuidesUsed,
  guideBlockLine,
  guideChipLabel,
  guideReadOf,
  guidesFollowedLine,
  guidesFollowedOf,
} from './guide-reads'
import { toolSummary } from './tool-summary'
import type { AgentGuideRead, AgentMessage, AgentPart } from './types'
import { detailText, looksLikeJson, toolFailure, toolLabel } from './tool-summary'

const json = (value: unknown) => JSON.stringify(value)

const INDEX = {
  takeoff: null,
  phase: 'CD100',
  phaseUnknown: false,
  guides: [
    {
      label: 'Concrete',
      guideId: 'guide-hr',
      projectChanges: 3,
      discipline: 'concrete',
      name: 'Concrete – high-rise',
      versions: { starter: 4, company: 12 },
      entries: [{ id: 'CON-1', kind: 'procedure', title: 'Slab edges', summary: 's' }],
    },
  ],
}
const ENTRIES = {
  entries: [
    { id: 'CON-4', title: 'Slab edges', discipline: 'concrete', body: '…' },
    { id: 'CON-8', title: 'Embeds allowance', discipline: 'concrete', body: '…' },
    { id: 'CON-9', title: 'Pour strips', discipline: 'concrete', body: '…' },
    { id: 'CON-11', title: 'Depressions', discipline: 'concrete', body: '…' },
  ],
}
const RESOLVED = {
  value: {
    changed: true,
    where: 'set',
    item: { id: 'concrete:CON-6', discipline: 'concrete', title: 'Curbs', status: 'assumed' },
    open: 3,
  },
  undoLabel: 'Agent: Checklist: Curbs assumed',
}

const tool = (id: string, name: string, guide?: AgentGuideRead): AgentPart => ({
  type: 'tool',
  id,
  tool: name,
  state: 'done',
  ...(guide && { guide }),
})
const assistant = (id: string, parts: AgentPart[]): AgentMessage => ({
  id,
  role: 'assistant',
  parts,
})
const user = (id: string): AgentMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text: 'Take off' }],
})

describe('guide reads in the Agent panel (PG15)', () => {
  it('reads the index, entries, a guide block and a resolved checklist item from answers', () => {
    expect(guideReadOf('get_takeoff_guide', json(INDEX))).toEqual({
      kind: 'index',
      guides: [
        {
          discipline: 'concrete',
          name: 'Concrete – high-rise',
          guideId: 'guide-hr',
          version: 12,
          projectChanges: 3,
        },
      ],
    })
    // A starter answer (the Worker's): no id, the starter's version.
    expect(
      guideReadOf(
        'get_takeoff_guide',
        json({ guides: [{ discipline: 'concrete', name: 'Concrete', versions: { starter: 4 } }] }),
      ),
    ).toEqual({ kind: 'index', guides: [{ discipline: 'concrete', name: 'Concrete', version: 4 }] })
    expect(guideReadOf('get_guide_entries', json(ENTRIES))).toMatchObject({
      kind: 'entries',
      entries: [{ id: 'CON-4', title: 'Slab edges', discipline: 'concrete' }, {}, {}, {}],
    })
    expect(
      guideReadOf(
        'create_measurement',
        json({
          value: {
            changed: true,
            guide: {
              entries: [{ id: 'CON-4', title: 'Slab edges', discipline: 'concrete' }],
              more: 2,
            },
          },
          undoLabel: 'Agent: Create',
        }),
      ),
    ).toEqual({
      kind: 'block',
      entries: [{ id: 'CON-4', title: 'Slab edges', discipline: 'concrete' }],
      more: 2,
    })
    expect(guideReadOf('resolve_checklist_item', json(RESOLVED))).toEqual({
      kind: 'checklist',
      item: { itemId: 'concrete:CON-6', title: 'Curbs', discipline: 'concrete', status: 'assumed' },
    })
    // A dry run resolves nothing; plain text and unrelated answers read nothing.
    expect(
      guideReadOf('resolve_checklist_item', json({ ...RESOLVED.value, dryRun: true })),
    ).toBeUndefined()
    expect(guideReadOf('get_takeoff_guide', 'There is no takeoff guide.')).toBeUndefined()
    expect(guideReadOf('find_text', json({ hits: [] }))).toBeUndefined()
  })

  it('says guide reads in plain words on the card', () => {
    expect(toolSummary({ tool: 'get_takeoff_guide', text: json(INDEX) })).toBe(
      'Read the Concrete guide index',
    )
    // No guide for the discipline asked is an answer, not a refusal.
    expect(
      toolSummary({
        tool: 'get_takeoff_guide',
        text: json({
          guides: [],
          projectList: true,
          noGuide: { discipline: 'rebar', label: 'Rebar' },
        }),
      }),
    ).toBe('No Rebar guide in this project')
    expect(guideReadOf('get_takeoff_guide', json({ guides: [], noGuide: {} }))).toBeUndefined()
    expect(
      toolSummary({
        tool: 'get_takeoff_guide',
        text: json({
          guides: [
            { label: 'Concrete', discipline: 'concrete' },
            { label: 'Rebar', discipline: 'rebar' },
          ],
        }),
      }),
    ).toBe('Read the Concrete and Rebar guide indexes')
    expect(toolSummary({ tool: 'get_guide_entries', text: json(ENTRIES) })).toBe(
      'Read 4 entries of Concrete: Slab edges, Embeds allowance, Pour strips, …',
    )
    expect(toolSummary({ tool: 'resolve_checklist_item', text: json(RESOLVED) })).toBe(
      'Resolved Curbs: Assumed',
    )
    expect(
      guideBlockLine({
        kind: 'block',
        entries: [{ id: 'CON-4', title: 'Slab edges', discipline: 'concrete' }],
        more: 1,
      }),
    ).toBe('Guide: 2 entries of Concrete')
  })

  it('names each guide once in the strip, sub-agents’ reads included', () => {
    const index = guideReadOf('get_takeoff_guide', json(INDEX))!
    const messages = [
      user('u1'),
      assistant('a1', [
        tool('c1', 'get_guide_entries', {
          kind: 'entries',
          entries: [{ id: 'RB-1', title: 'Laps', discipline: 'rebar' }],
        }),
        {
          type: 'subagent',
          id: 'h1',
          label: 'Concrete',
          state: 'done',
          parts: [tool('c2', 'get_takeoff_guide', index)],
        },
        tool('c3', 'get_takeoff_guide', index),
      ]),
    ]
    const used = agentGuidesUsed(messages)
    expect(used.map((guide) => guide.discipline)).toEqual(['rebar', 'concrete'])
    expect(used[0]).toEqual({ discipline: 'rebar', name: 'Rebar' })
    expect(guideChipLabel(used[1]!)).toBe('Concrete – high-rise · v12 · 3 project changes')
    expect(
      guideChipLabel({ discipline: 'rebar', name: 'Rebar', version: 1, projectChanges: 1 }),
    ).toBe('Rebar · v1 · 1 project change')
  })

  it('sums up what each finished run followed, a sub-agent’s under its hand-off', () => {
    const entries = guideReadOf('get_guide_entries', json(ENTRIES))!
    const resolved = guideReadOf('resolve_checklist_item', json(RESOLVED))!
    const messages = [
      user('u1'),
      assistant('a1', [
        tool('c1', 'get_guide_entries', entries),
        tool('c2', 'get_guide_entries', entries),
      ]),
      assistant('a2', [
        tool('c3', 'resolve_checklist_item', resolved),
        {
          type: 'subagent',
          id: 'h1',
          label: 'Rebar',
          state: 'done',
          parts: [
            tool('c4', 'get_guide_entries', {
              kind: 'entries',
              entries: [{ id: 'RB-1', title: 'Laps', discipline: 'rebar' }],
            }),
          ],
        },
      ]),
      user('u2'),
      assistant('a3', [{ type: 'text', text: 'No guides this time.' }]),
      user('u3'),
      assistant('a4', [tool('c5', 'get_guide_entries', entries)]),
    ]
    const idle = agentGuidesFollowed(messages, 'idle')
    expect([...idle.keys()]).toEqual(['a2', 'a4'])
    const first = idle.get('a2')!
    expect(first.entries.map((entry) => entry.id)).toEqual(['CON-4', 'CON-8', 'CON-9', 'CON-11'])
    expect(first.checklist).toEqual([resolved.kind === 'checklist' && resolved.item])
    expect(first.subagents).toEqual([
      {
        id: 'h1',
        label: 'Rebar',
        entries: [{ id: 'RB-1', title: 'Laps', discipline: 'rebar' }],
        checklist: [],
      },
    ])
    expect(guidesFollowedLine(first)).toBe('5 entries read · 1 checklist item resolved')
    // The last run has no summary while it goes.
    expect([...agentGuidesFollowed(messages, 'streaming').keys()]).toEqual(['a2'])
  })

  it('reads every item of resolve_checklist_item { items } (AS-5), on the card and in the summary', () => {
    const many = {
      value: {
        changed: true,
        where: 'set',
        items: [
          { id: 'concrete:CON-6', discipline: 'concrete', title: 'Curbs', status: 'assumed' },
          { id: 'concrete:CON-7', title: 'Embeds', status: 'found' },
          { id: 'concrete:CON-6', title: 'Curbs', status: 'excluded' },
        ],
        open: 1,
      },
      undoLabel: 'Agent: Checklist: 3 items',
    }
    const read = guideReadOf('resolve_checklist_item', json(many))!
    expect(read).toEqual({
      kind: 'checklist',
      item: { itemId: 'concrete:CON-6', title: 'Curbs', discipline: 'concrete', status: 'assumed' },
      others: [
        { itemId: 'concrete:CON-7', title: 'Embeds', discipline: 'concrete', status: 'found' },
        { itemId: 'concrete:CON-6', title: 'Curbs', discipline: 'concrete', status: 'excluded' },
      ],
    })
    expect(
      guideReadOf('resolve_checklist_item', json({ ...many.value, dryRun: true })),
    ).toBeUndefined()
    expect(toolSummary({ tool: 'resolve_checklist_item', text: json(many) })).toBe(
      'Resolved 3 checklist items: Curbs, Embeds, Curbs',
    )
    expect(
      toolSummary({
        tool: 'resolve_checklist_item',
        text: json({ ...RESOLVED, value: { changed: true, items: [RESOLVED.value.item] } }),
      }),
    ).toBe('Resolved Curbs: Assumed')
    expect(
      toolSummary({
        tool: 'resolve_checklist_item',
        text: json({ changed: false, dryRun: true, items: many.value.items.slice(0, 2) }),
      }),
    ).toBe('Would resolve 2 checklist items: Curbs, Embeds')
    const summary = guidesFollowedOf([
      assistant('a1', [tool('c1', 'resolve_checklist_item', read)]),
    ])!
    // Each item once, with its last status.
    expect(summary.checklist.map((item) => [item.itemId, item.status])).toEqual([
      ['concrete:CON-7', 'found'],
      ['concrete:CON-6', 'excluded'],
    ])
    expect(guidesFollowedLine(summary)).toBe('2 checklist items resolved')
  })

  it('opens a workspace guide read only on the entry; a starter opens nothing', () => {
    expect(agentGuideHref({ guideId: 'g 1', discipline: 'concrete', entryId: 'CON-4' })).toBe(
      '/guide/g%201?view=read&entry=CON-4',
    )
    expect(agentGuideHref({ discipline: 'concrete' })).toBeNull()
    expect(agentGuideReadRequest('?view=read&entry=CON-4')).toEqual({
      readOnly: true,
      entryId: 'CON-4',
    })
    expect(agentGuideReadRequest('')).toEqual({ readOnly: false })
  })
})

describe('tool-summary', () => {
  const json = (value: unknown) => JSON.stringify(value)
  const line = (tool: string, result: unknown, input?: unknown) =>
    toolSummary({ tool, input, text: typeof result === 'string' ? result : json(result) })

  describe('tool card lines', () => {
    it("counts the library families, or one family's sizes, and the sizes a load added (+8 cases)", () => {
      // counts the library families, or one family's sizes, and the sizes a load added
      {
        expect(line('list_library_types', { families: [{}, {}, {}] })).toMatch(/3 famil/i)
        expect(line('list_library_types', { family: {}, sizes: [{}, {}] })).toMatch(/2 size/i)
        expect(
          line('load_library_types', { value: { loaded: [{}, {}] }, undoLabel: 'Agent: Load' }),
        ).toMatch(/2 size/i)
        expect(line('load_library_types', { loaded: [{}] }, { dryRun: true })).not.toEqual(
          line('load_library_types', { loaded: [{}] }),
        )
      }
      // humanizes tool names
      {
        expect(toolLabel('find_text')).toBe('Find text')
        expect(toolLabel('list_document_tools')).toBe('List document tools')
        expect(toolLabel('getTakeoffGuide')).toBe('Get takeoff guide')
        expect(toolLabel('')).toBe('Tool')
      }
      // summarizes the tools the in-app agent lists most
      {
        expect(
          line('get_index_status', {
            documentId: 'd034775e-1111',
            store: 'persistent',
            pageCount: 165,
            indexedPages: 165,
            job: { jobId: 'j1', state: 'done' },
          }),
        ).toBe('Indexed 165 of 165 pages')
        expect(
          line('analyze_document', { documentId: 'd', jobId: 'j', state: 'running', pages: 165 }),
        ).toBe('Indexing 165 pages')
        // An edit with an undo step: the value under `value`, its label "Agent: …".
        expect(
          line('create_measurement', {
            value: {
              changed: true,
              id: 'm1',
              changes: { created: { measurement: 14 }, changed: {}, deleted: {}, total: 14 },
            },
            undoLabel: 'Agent: Create area measurement',
          }),
        ).toBe('Created 14 measurements')
        // AS-4's items[]: ids and measurements in order; a dry run creates nothing.
        expect(
          line('create_measurement', {
            value: { changed: true, ids: ['m1', 'm2', 'm3'], measurements: [{}, {}, {}] },
            undoLabel: 'Agent: Create measurements',
          }),
        ).toBe('Created 3 measurements')
        expect(
          line('create_measurement', { changed: false, dryRun: true, ids: ['m1', 'm2'] }),
        ).toBe('Would create 2 measurements')
        expect(
          line('create_wall', {
            value: { changed: true, ids: ['w1'], records: [{}] },
            undoLabel: 'Agent: Create wall',
            ranHeadless: true,
            revision: 3,
          }),
        ).toBe('Created 1 wall')
        expect(
          toolSummary({
            tool: 'find_text',
            text: `${json({
              documentId: 'd',
              hits: [
                { pageId: 'p1', number: 3, label: 'S-201', text: 'slab' },
                { pageId: 'p1', number: 3, label: 'S-201', text: 'slab' },
                { pageId: 'p1', number: 3, label: 'S-201', text: 'slab' },
              ],
              count: 3,
              truncated: false,
            })}\nNotice: the document was added to the session.`,
          }),
        ).toBe('Found 3 matches on S-201')
        expect(line('find_text', { hits: [], count: 0, truncated: false })).toBe('No matches')
        expect(
          line('find_text', { hits: [{ label: 'S-201' }, { label: 'S-202' }], count: 2 }),
        ).toBe('Found 2 matches on 2 pages')
        expect(line('render_page', { width: 800, pageId: 'p', number: 4, label: 'A-101' })).toBe(
          'Looked at A-101',
        )
        expect(line('render_view', { width: 800, viewId: 'v', viewName: 'Level 2' })).toBe(
          'Looked at Level 2',
        )
        expect(
          line('list_document_tools', {
            document: { id: 'd', name: 'S-201', kind: 'pdf' },
            tools: [{ name: 'a' }, { name: 'b' }],
          }),
        ).toBe('2 tools for S-201')
        expect(line('list_document_tools', { kind: 'pdf', tools: [{ name: 'a' }] })).toBe(
          '1 tool for PDFs',
        )
        expect(line('list_pages', { documentId: 'd', name: 'S', pages: [{}, {}, {}] })).toBe(
          'Found 3 pages',
        )
        expect(
          line('get_context', {
            documentKind: 'pdf',
            name: 'Tower',
            pageCount: 165,
            selectionCount: 2,
          }),
        ).toBe('Tower, 165 pages, 2 items selected')
        expect(line('undo', { undone: 'Agent: Create wall' })).toBe('Undid create wall')
        expect(line('undo', { undone: null })).toBe('Nothing to undo')
        expect(
          line('delete_markups', {
            value: { changed: true, deleted: ['a', 'b'] },
            undoLabel: 'Agent: Delete 2 markups',
          }),
        ).toBe('Deleted 2 markups')
        expect(
          line('place_symbol_counts', { counted: 12, sheets: 3, alreadyCounted: 0, notes: [] }),
        ).toBe('Counted 12 symbols on 3 sheets')
        expect(line('get_totals', { totals: { total: 1234567.4 } })).toBe('Total 1,234,567')
        // W4 (D5): measure_shape and check_scale.
        expect(
          line('measure_shape', {
            shape: 'outline',
            text: { perimeter: '120\'-0"', area: '900 sf' },
            scale: { name: '1/8″ = 1′-0″' },
          }),
        ).toBe('Measured 900 sf, 120\'-0" at 1/8″ = 1′-0″')
        expect(line('measure_shape', { shape: 'polyline', lengthMm: null, scale: null })).toBe(
          'No scale: measured on paper',
        )
        expect(
          line('check_scale', {
            ratio: 96,
            name: '1/8″ = 1′-0″',
            source: 'calibration',
            alternatives: [{ ratio: 48 }],
            agree: false,
          }),
        ).toBe('Scale 1/8″ = 1′-0″ (calibration), sources disagree')
        expect(
          line('check_scale', { ratio: null, name: null, alternatives: [], agree: false }),
        ).toBe('No scale found')
      }
      // summarizes the concrete readers (D6)
      {
        expect(line('read_walls', { sheet: 'S-101', total: 12, needsReview: 3, walls: [] })).toBe(
          'Read 12 wall runs on S-101 (3 to review)',
        )
        expect(line('read_walls', { sheet: 'S-101', total: 0, walls: [] })).toBe(
          'No walls read on S-101',
        )
        expect(line('read_footings', { total: 8, matched: 6, footings: [] })).toBe(
          'Read 8 footings, 6 matched',
        )
      }
      // prefers a tool’s own undo label when it has no summarizer
      {
        expect(
          line('set_wall_elevation', {
            value: { changed: true },
            undoLabel: 'Agent: Set wall elevation',
          }),
        ).toBe('Set wall elevation')
      }
      // the generic fallback: a count-like phrase from obvious fields, else Done
      {
        expect(line('some_tool', { widgets: [1, 2, 3] })).toBe('3 widgets')
        expect(line('some_tool', { createdIds: ['a'] })).toBe('1 item')
        expect(line('some_tool', { id: 'abc' })).toBe('1 item')
        expect(line('some_tool', [1, 2])).toBe('2 items')
        expect(line('some_tool', { ok: true, nested: { a: 1 } })).toBe('Done')
        expect(
          line('some_tool', { documentId: 'd', store: 'persistent', job: { jobId: 'j' } }),
        ).toBe('Done')
        expect(line('some_tool', 'Read 12 entries of the guide.\nMore')).toBe(
          'Read 12 entries of the guide.',
        )
      }
      // never shows JSON in the one line
      {
        const samples: [string, unknown][] = [
          ['analyze_document', { documentId: 'x', store: 'persistent', job: { jobId: 'j' } }],
          ['get_index_status', { documentId: 'x', job: null }],
          ['list_document_tools', { tools: 'x' }],
          ['some_tool', { value: { a: 1 }, undoLabel: 'Agent: {"x":1}' }],
          ['get_context', {}],
          ['some_tool', { a: { b: [{ c: 1 }] } }],
          ['some_tool', '{"broken json'],
          ['some_tool', '"a string"'],
          ['find_text', { matches: 'not a list' }],
          ['set_wall_elevation', { undoLabel: '{"x":1}' }],
          ['create_measurement', {}],
        ]
        for (const [tool, result] of samples) {
          const text = line(tool, result)
          expect(looksLikeJson(text), `${tool}: ${text}`).toBe(false)
          expect(text.length).toBeLessThanOrEqual(120)
        }
      }
      // failures show the refusal in plain words
      {
        expect(toolFailure("This call needs the person's OK first, and they were not asked.")).toBe(
          "This call needs the person's OK first, and they were not asked.",
        )
        expect(toolFailure(json({ error: 'No page 400 in this document.' }))).toBe(
          'No page 400 in this document.',
        )
        expect(toolFailure(json({ error: { code: 4, message: 'Locked.' } }))).toBe('Locked.')
        expect(toolFailure(json({ code: 4 }))).toBe('Failed')
        expect(toolFailure(json({ ok: false, reason: 'Locked by Ana.' }))).toBe('Locked by Ana.')
        expect(toolFailure('Not found. (refused: m1, m2)')).toBe('Not found.')
        expect(toolFailure('Error: Unknown tool "x".')).toBe('Unknown tool "x".')
        expect(toolFailure(undefined)).toBe('Failed')
      }
      // details: pretty-printed and cut short
      {
        expect(detailText('{"a":1}')).toBe('{\n  "a": 1\n}')
        expect(detailText({ b: [1] })).toBe('{\n  "b": [\n    1\n  ]\n}')
        expect(detailText({})).toBeUndefined()
        expect(detailText(undefined)).toBeUndefined()
        const long = detailText('x'.repeat(5000))!
        expect(long.length).toBeLessThan(4100)
        expect(long).toContain('1000 more characters')
      }
    })
  })
})
