import { describe, expect, it } from 'vitest'
import {
  GUIDE_SCHEMA_VERSION,
  addEntry,
  buildChecklist,
  CONCRETE_STARTER,
  checklistCounts,
  compactTakeoffGuideState,
  createGuideDocument,
  effectiveInputs,
  type GuideDocument,
  type GuideEntry,
  guideCategorySets,
  guideDocumentErrors,
  guideEntriesById,
  guideEntrySchema,
  guideForTakeoff,
  guideIndex,
  keepEntryFields,
  mergeGuide,
  nextEntryId,
  qualificationText,
  readGuideDocument,
  removeEntry,
  resetEntryFields,
  reviseGuideDocument,
  setEntryFields,
  setEntryOff,
  STARTER_GUIDES,
  type StarterGuide,
  starterGuide,
  takeoffGuideStateErrors,
} from '.'

const now = new Date('2026-10-16T12:00:00.000Z')

const starter = (version = 1, body = 'Starter body'): StarterGuide => ({
  id: 'auxx-test',
  discipline: 'concrete',
  name: 'Concrete',
  version,
  description: 'Test',
  entries: [
    { id: 'CON-1', kind: 'procedure', title: 'Order', summary: 'S', body },
    {
      id: 'CON-2',
      kind: 'checklist-item',
      title: 'Pads',
      summary: 'Pads?',
      body: 'B',
      appliesWhen: { elements: ['equipment pad'] },
    },
    {
      id: 'CON-3',
      kind: 'assumption',
      title: 'Embeds',
      summary: 'E',
      body: 'B',
      appliesWhen: { phases: ['CD50'], conditions: ['Slab edge'] },
      inputs: [{ name: 'perLF', value: 0.5 }],
      categorySets: [{ name: 'Edge type', values: ['Glazing system'] }],
    },
  ],
})

const company = (from = starter()): GuideDocument =>
  createGuideDocument({
    name: 'Acme Concrete',
    discipline: 'concrete',
    starter: { id: from.id, version: from.version },
    now,
  })

describe('guide documents (guideSchemaVersion 1)', () => {
  it('creates, validates, reads and revises a guide', () => {
    const guide = company()
    expect(guideDocumentErrors(guide)).toEqual([])
    expect(readGuideDocument(JSON.parse(JSON.stringify(guide)))).toEqual({
      status: 'read',
      document: guide,
    })
    const next = reviseGuideDocument(
      guide,
      (draft) => {
        draft.added.push({
          id: 'CON-100',
          kind: 'term',
          title: 'T',
          summary: '',
          body: '',
          images: [{ assetId: 'a'.repeat(64) }],
        })
      },
      now,
    )
    expect(next.version).toBe(2)
    expect(next.parentRevisionId).toBe(guide.revisionId)
    expect(next.assetIds).toEqual(['a'.repeat(64)])
    expect(guideDocumentErrors(next)).toEqual([])
  })

  it('refuses newer versions, unknown keys and assumption fields on other kinds', () => {
    expect(
      readGuideDocument({ ...company(), guideSchemaVersion: GUIDE_SCHEMA_VERSION + 1 }),
    ).toMatchObject({
      status: 'refused',
      code: 'unsupported',
    })
    expect(readGuideDocument({ ...company(), extra: 1 })).toMatchObject({
      status: 'refused',
      code: 'invalid',
    })
    const term = { id: 'X-1', kind: 'term', title: 'T', summary: '', body: '' }
    expect(guideEntrySchema.safeParse(term).success).toBe(true)
    expect(guideEntrySchema.safeParse({ ...term, allowance: { formula: '1' } }).success).toBe(false)
    const own = { ...createGuideDocument({ name: 'N', discipline: 'rebar', now }) }
    own.overrides = [{ id: 'CON-1', off: true }]
    expect(guideDocumentErrors(own)).not.toEqual([])
  })
})

describe('merging layers', () => {
  it('follows the starter, marks changed fields and their source', () => {
    const base = starter()
    const lower = mergeGuide({ starter: base })
    const guide = {
      ...company(base),
      ...setEntryFields(company(base), lower, 'CON-1', { body: 'Ours' }),
    }
    const merged = mergeGuide({ starter: base, company: guide })
    const first = merged.entries[0]
    expect(first.entry.body).toBe('Ours')
    expect(first.source).toBe('changed')
    expect(first.fieldSources).toEqual({ body: 'company' })
    expect(first.starterChanged).toBe(false)
    expect(merged.entries[1].source).toBe('starter')
    expect(guide.overrides).toEqual([
      { id: 'CON-1', fields: { body: 'Ours' }, seen: { body: 'Starter body' }, seenVersion: 1 },
    ])
  })

  it('flags a starter change since the edit (TG9) and resolves it both ways', () => {
    const v1 = starter(1, 'Old')
    const edited = setEntryFields(company(v1), mergeGuide({ starter: v1 }), 'CON-1', {
      body: 'Ours',
    })
    const v2 = starter(2, 'New')
    const merged = mergeGuide({ starter: v2, company: edited })
    expect(merged.entries[0].starterChanged).toBe(true)
    expect(merged.entries[0].stale).toEqual([
      { field: 'body', layer: 'company', seen: 'Old', current: 'New' },
    ])
    expect(merged.entries[0].entry.body).toBe('Ours')
    // Keep mine: no longer flagged.
    const kept = keepEntryFields(edited, mergeGuide({ starter: v2 }), 'CON-1')
    expect(mergeGuide({ starter: v2, company: kept }).entries[0]).toMatchObject({
      starterChanged: false,
      entry: { body: 'Ours' },
    })
    // Take the starter's text: follows the starter again.
    const taken = resetEntryFields(edited, 'CON-1')
    expect(taken.overrides).toEqual([])
    expect(mergeGuide({ starter: v2, company: taken }).entries[0]).toMatchObject({
      source: 'starter',
      entry: { body: 'New' },
    })
  })

  it('setting a field back to the lower value removes the override', () => {
    const base = starter()
    const lower = mergeGuide({ starter: base })
    const edited = setEntryFields(company(base), lower, 'CON-1', { title: 'X' })
    expect(setEntryFields(edited, lower, 'CON-1', { title: 'Order' }).overrides).toEqual([])
  })

  it('stacks company and project layers, switches entries off and reports orphans', () => {
    const base = starter()
    let guide = company(base)
    guide = { ...guide, ...setEntryOff(guide, 'CON-2', true) }
    guide = {
      ...guide,
      ...addEntry(guide, {
        id: 'CON-50',
        kind: 'checklist-item',
        title: 'Ours',
        summary: '',
        body: '',
      }),
    }
    guide.overrides.push({ id: 'CON-99', off: true })
    const companyMerged = mergeGuide({ starter: base, company: guide })
    const project = setEntryFields({ added: [], overrides: [] }, companyMerged, 'CON-50', {
      summary: 'For this GC',
    })
    const merged = mergeGuide({ starter: base, company: guide, project })
    expect(merged.entries.map((e) => [e.entry.id, e.source, e.off])).toEqual([
      ['CON-1', 'starter', undefined],
      ['CON-2', 'starter', 'company'],
      ['CON-3', 'starter', undefined],
      ['CON-50', 'company', undefined],
    ])
    expect(merged.entries[3].fieldSources).toEqual({ summary: 'project' })
    expect(merged.orphans).toEqual([{ id: 'CON-99', layer: 'company' }])
    expect(removeEntry(guide, 'CON-50').added).toEqual([])
    expect(() => setEntryOff(guide, 'CON-50', true)).toThrow()
    expect(nextEntryId('CON', ['CON-1', 'CON-50', 'X-90'])).toBe('CON-51')
  })
})

describe('selection', () => {
  const merged = mergeGuide({ starter: starter() })

  it('filters by phase, element and condition', () => {
    expect(guideIndex(merged).entries.map((e) => e.id)).toEqual(['CON-1', 'CON-2', 'CON-3'])
    const index = guideIndex(merged, { phase: 'CD100' })
    expect(index.entries.map((e) => e.id)).toEqual(['CON-1', 'CON-2'])
    expect(index.phaseUnknown).toBe(false)
    expect(guideIndex(merged).phaseUnknown).toBe(true)
    expect(guideIndex(merged, { element: 'Equipment pads' }).entries.map((e) => e.id)).toEqual([
      'CON-1',
      'CON-2',
    ])
    expect(
      guideIndex(merged, { condition: 'slab edge', includeGeneral: false }).entries.map(
        (e) => e.id,
      ),
    ).toEqual(['CON-3'])
    expect(
      guideIndex(merged, { linkedEntryIds: ['CON-2'], includeGeneral: false }).entries,
    ).toMatchObject([{ id: 'CON-2', kind: 'checklist-item', title: 'Pads', summary: 'Pads?' }])
  })

  it('returns full entries by id and the category sets assumptions need', () => {
    expect(guideEntriesById([merged], ['CON-3', 'NOPE'])).toMatchObject({
      entries: [{ id: 'CON-3', discipline: 'concrete', source: 'starter' }],
      missing: ['NOPE'],
    })
    expect(guideCategorySets([merged])).toEqual([{ name: 'Edge type', values: ['Glazing system'] }])
    expect(guideCategorySets([merged], { phase: 'SD' })).toEqual([])
  })

  it('builds a checklist that keeps resolved items and records versions', () => {
    const first = buildChecklist([merged], { phase: 'CD50', now })
    expect(first.items.map((item) => [item.id, item.status])).toEqual([
      ['concrete:CON-2', 'open'],
      ['concrete:CON-3', 'open'],
    ])
    expect(first.guideVersions).toEqual([
      {
        discipline: 'concrete',
        starterId: 'auxx-test',
        starterVersion: 1,
        recordedAt: now.toISOString(),
      },
    ])
    first.items[1].status = 'assumed'
    first.items[1].inputs = { perLF: 2 }
    const later = buildChecklist([merged], { phase: 'CD100', previous: first })
    expect(later.items.map((item) => [item.id, item.status])).toEqual([
      ['concrete:CON-2', 'open'],
      ['concrete:CON-3', 'assumed'],
    ])
    expect(later.guideVersions).toHaveLength(1)
    expect(checklistCounts(later)).toMatchObject({ open: 1, assumed: 1 })
    expect(effectiveInputs(merged.entries[2].entry, later.items[1])).toEqual({ perLF: 2 })
    expect(takeoffGuideStateErrors({ checklist: later })).toEqual([])
  })

  it('picks the qualification variant for the Set’s disciplines', () => {
    const q = {
      text: 'Base',
      variants: [{ when: { setLacks: ['architectural'] }, text: 'S only' }],
    }
    expect(qualificationText(q, ['structural'])).toBe('S only')
    expect(qualificationText(q, ['structural', 'architectural'])).toBe('Base')
  })
})

describe('project state', () => {
  it('refuses empty states and duplicate layers, compacts before a save', () => {
    expect(takeoffGuideStateErrors(undefined)).toEqual([])
    expect(takeoffGuideStateErrors({})).not.toEqual([])
    const layer = { discipline: 'concrete', added: [], overrides: [{ id: 'CON-1', off: true }] }
    expect(takeoffGuideStateErrors({ projectLayers: [layer] })).toEqual([])
    expect(takeoffGuideStateErrors({ projectLayers: [layer, layer] })).not.toEqual([])
    expect(
      takeoffGuideStateErrors({
        checklist: {
          items: [{ id: 'wrong', discipline: 'concrete', entryId: 'CON-1', status: 'open' }],
          guideVersions: [],
        },
      }),
    ).not.toEqual([])
    expect(
      compactTakeoffGuideState({
        projectLayers: [{ discipline: 'concrete', added: [], overrides: [] }],
        checklist: { items: [], guideVersions: [] },
      }),
    ).toBeUndefined()
  })
})

describe('starters', () => {
  it('ships a valid Concrete starter with its texts written', () => {
    expect(STARTER_GUIDES).toContain(CONCRETE_STARTER)
    expect(starterGuide('auxx-concrete')).toBe(CONCRETE_STARTER)
    const ids = CONCRETE_STARTER.entries.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of CONCRETE_STARTER.entries as GuideEntry[]) {
      expect(guideEntrySchema.safeParse(entry).error).toBeUndefined()
      expect(entry.needsOwner).toBeUndefined()
      expect(entry.body).not.toMatch(/placeholder|owner to/i)
      for (const linked of entry.links?.entries ?? []) expect(ids).toContain(linked)
    }
    const embeds = CONCRETE_STARTER.entries.find((entry) => entry.id === 'CON-6')!
    // The decks' edges tagged Glazing system; Edge type applies to edges. RY3: every deck of the
    // group, not the template's names.
    expect(embeds.allowance?.formula).toContain(
      'edgeLength(group("Suspended decks"), EdgeType = "Glazing system", Level != "Below grade")',
    )
    // RY3: no allowance names a condition of the Concrete template.
    for (const entry of CONCRETE_STARTER.entries)
      expect(entry.allowance?.formula ?? '').not.toMatch(/"(4|6|8|10|12) (SOG|PT Deck|Mild deck)"/)
    expect(embeds.categorySets).toEqual([
      {
        name: 'Edge type',
        values: [
          'Glazing system',
          'Exterior other',
          'Interior',
          'Stair or opening',
          'Elevator shaft',
        ],
        appliesTo: 'edges',
      },
      { name: 'Level', values: ['Below grade'] },
    ])
    expect(
      guideEntrySchema.safeParse({
        ...embeds,
        categorySets: [{ name: 'X', values: [], appliesTo: 'walls' }],
      }).success,
    ).toBe(false)
  })

  it('joins the Applies to of two declarations of one set (ET-5)', () => {
    const declare = (id: string, appliesTo?: 'edges' | 'objects'): GuideEntry => ({
      id,
      kind: 'assumption',
      title: id,
      summary: id,
      body: '',
      categorySets: [{ name: 'Edge type', values: [id], ...(appliesTo && { appliesTo }) }],
    })
    const guide = (...entries: GuideEntry[]) =>
      guideForTakeoff({
        discipline: 'concrete',
        state: {
          projectLayers: [{ discipline: 'concrete', added: entries, overrides: [] }],
        },
      })!
    const edges = guideCategorySets([guide(declare('A1', 'edges'), declare('A2', 'edges'))])
    expect(edges.find((set) => set.name === 'Edge type')).toEqual({
      name: 'Edge type',
      values: expect.arrayContaining(['A1', 'A2']),
      appliesTo: 'edges',
    })
    const both = guideCategorySets([guide(declare('A1', 'edges'), declare('A2'))])
    expect(both.find((set) => set.name === 'Edge type')?.appliesTo).toBe('both')
  })

  it('merges for a takeoff from the company guide, its starter and the project layer', () => {
    const guide = createGuideDocument({
      name: 'Acme',
      discipline: 'concrete',
      starter: { id: 'auxx-concrete', version: 1 },
      now,
    })
    const merged = guideForTakeoff({
      discipline: 'concrete',
      company: guide,
      state: {
        projectLayers: [
          { discipline: 'concrete', added: [], overrides: [{ id: 'CON-8', off: true }] },
        ],
      },
    })!
    expect(merged.entries.find((e) => e.entry.id === 'CON-8')?.off).toBe('project')
    expect(guideForTakeoff({ discipline: 'concrete' })?.starter?.id).toBe('auxx-concrete')
    expect(guideForTakeoff({ discipline: 'masonry' })).toBeUndefined()
    expect(compactTakeoffGuideState(undefined)).toBeUndefined()
  })
})
