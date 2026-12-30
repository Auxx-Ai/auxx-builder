/**
 * The checklist's pure edits: guides of a takeoff, building with the phase, resolving (status
 * transitions, notes, inputs, allowance), the project layer's allowance condition, and the TG5
 * merge of a PDF's state into the Set's.
 */
import { describe, expect, it } from 'vitest'
import { checklistScopeNotes, createGuideDocument, type TakeoffGuideState } from '../../guides'
import {
  checklistRows,
  checklistSummary,
  lowerGuide,
  mergeGuideStates,
  resolveChecklistItem,
  setAllowanceCondition,
  syncChecklist,
  takeoffGuides,
  type ChecklistRow,
} from './checklist'
import {
  addGuideCategorySetsMutation,
  missingGuideCategorySets,
  writePdfChecklistMutation,
} from './owner'
import { checklistTakeoff } from './test-fixtures'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '../../ui/components/tooltip'
import { ChecklistItemInspector } from './checklist-inspector'
import type { PdfChecklistModel } from './use-checklist'

const NOW = new Date('2026-10-16T12:00:00Z')
const guides = takeoffGuides({ company: [] })
const built = (phase?: 'DD' | 'CD50' | 'CD100') => syncChecklist(undefined, guides, phase, NOW)
const resolve = (
  state: TakeoffGuideState | undefined,
  change: Partial<Parameters<typeof resolveChecklistItem>[3]> & { itemId: string },
) =>
  resolveChecklistItem(state, guides, undefined, {
    status: 'found',
    resolvedBy: { person: true },
    now: NOW,
    ...change,
  })

describe('building', () => {
  it('builds the starter’s items for a phase; CON-6 up to 50% CD, CON-27 up to DD', () => {
    const cd50 = built('CD50').checklist!.items.map((item) => item.entryId)
    expect(cd50).toContain('CON-6')
    expect(cd50).not.toContain('CON-27')
    expect(new Set(cd50).size).toBe(cd50.length)
    expect(built('DD').checklist!.items.map((item) => item.entryId)).toContain('CON-27')
    expect(built('CD100').checklist!.items.map((item) => item.entryId)).not.toContain('CON-6')
    expect(checklistSummary(built()).open).toBe(built().checklist!.items.length)
  })

  it('names rows by their entries and picks the qualification variant', () => {
    const rows = checklistRows(built(), guides, ['architectural', 'structural'])
    expect(rows[0]).toMatchObject({
      title: 'Window-system embeds not shown',
      kindLabel: 'Assumption',
    })
    expect(rows[0].qualification).not.toContain('structural drawings only')
    expect(rows[2].kindLabel).toBe('Checklist item')
  })
})

describe('resolving', () => {
  it('sets status, note and markups; Open drops who resolved it', () => {
    const found = resolve(undefined, {
      itemId: 'concrete:CON-8',
      note: ' On M-101 ',
      markups: [
        { documentId: 'd', markupId: 'm' },
        { documentId: 'd', markupId: 'm' },
      ],
    }) as TakeoffGuideState
    const item = found.checklist!.items.find((i) => i.entryId === 'CON-8')!
    expect(item).toMatchObject({
      status: 'found',
      note: 'On M-101',
      markups: [{ documentId: 'd', markupId: 'm' }],
      resolvedBy: { person: true },
      resolvedAt: NOW.toISOString(),
    })
    const reopened = resolve(found, { itemId: 'concrete:CON-8', status: 'open', note: null })
    const back = (reopened as TakeoffGuideState).checklist!.items.find(
      (i) => i.entryId === 'CON-8',
    )!
    expect(back).toEqual({
      id: 'concrete:CON-8',
      discipline: 'concrete',
      entryId: 'CON-8',
      status: 'open',
      markups: [{ documentId: 'd', markupId: 'm' }],
    })
  })

  it('keeps inputs, drops an allowance when leaving Assumed, refuses unknown ids', () => {
    const allowance = {
      quantity: 3,
      formula: 'x',
      inputs: [],
      evaluatedAt: NOW.toISOString(),
    }
    const assumed = resolve(undefined, {
      itemId: 'concrete:CON-6',
      status: 'assumed',
      inputs: { embedsPerLF: 2 },
      allowance,
    }) as TakeoffGuideState
    const item = () => assumed.checklist!.items.find((i) => i.entryId === 'CON-6')!
    expect(item()).toMatchObject({ inputs: { embedsPerLF: 2 }, allowance })
    const excluded = resolve(assumed, {
      itemId: 'concrete:CON-6',
      status: 'excluded',
      inputs: { embedsPerLF: null },
    }) as TakeoffGuideState
    const after = excluded.checklist!.items.find((i) => i.entryId === 'CON-6')!
    expect(after.allowance).toBeUndefined()
    expect(after.inputs).toBeUndefined()
    expect(resolve(undefined, { itemId: 'nope:X' })).toContain('no checklist item')
  })
})

describe('the allowance condition (project layer)', () => {
  it('sets it as an override and takes the guide’s back', () => {
    const lower = lowerGuide('concrete')!
    const set = setAllowanceCondition(undefined, lower, 'CON-6', 'Embeds') as TakeoffGuideState
    expect(set.projectLayers![0].overrides[0].fields!.allowance!.condition).toBe('Embeds')
    const merged = takeoffGuides({ company: [], state: set })[0].entries.find(
      (entry) => entry.entry.id === 'CON-6',
    )!
    expect(merged.entry.allowance!.condition).toBe('Embeds')
    const back = setAllowanceCondition(set, lower, 'CON-6', null) as TakeoffGuideState
    expect(back.projectLayers).toBeUndefined()
    expect(setAllowanceCondition(undefined, lower, 'CON-8', 'x')).toBe(
      'This entry has no allowance.',
    )
  })
})

describe('TG5: a PDF’s state merged into the Set’s', () => {
  it('keeps the Set’s resolved items, takes the PDF’s where the Set’s are open', () => {
    const set = resolve(built(), {
      itemId: 'concrete:CON-8',
      status: 'excluded',
    }) as TakeoffGuideState
    let pdf = resolve(built(), { itemId: 'concrete:CON-8', status: 'found' }) as TakeoffGuideState
    pdf = resolve(pdf, { itemId: 'concrete:CON-9', status: 'rfi' }) as TakeoffGuideState
    const merged = mergeGuideStates(set, pdf)!
    const status = (id: string) => merged.checklist!.items.find((i) => i.entryId === id)?.status
    expect(status('CON-8')).toBe('excluded')
    expect(status('CON-9')).toBe('rfi')
    expect(merged.checklist!.guideVersions).toHaveLength(1)
    expect(mergeGuideStates(undefined, pdf)).toEqual(pdf)
    expect(mergeGuideStates(undefined, undefined)).toBeUndefined()
  })
})

describe('scope notes for the estimate', () => {
  it('offers Assumed qualifications and Excluded exclusions', () => {
    let state = resolve(built(), {
      itemId: 'concrete:CON-6',
      status: 'assumed',
    }) as TakeoffGuideState
    state = resolve(state, {
      itemId: 'concrete:CON-8',
      status: 'excluded',
      note: 'By MEP',
    }) as TakeoffGuideState
    expect(checklistScopeNotes(state, guides, ['structural'])).toEqual([
      {
        itemId: 'concrete:CON-6',
        kind: 'qualification',
        text: expect.stringContaining('structural drawings only'),
      },
      { itemId: 'concrete:CON-8', kind: 'exclusion', text: expect.stringMatching(/: By MEP$/) },
    ])
  })
})

describe('the guides’ category sets join the takeoff as choice fields (TG8, ET-5)', () => {
  const values = (document: ReturnType<typeof checklistTakeoff>['document'], name: string) =>
    document.records.fields
      ?.find((field) => field.name === name)
      ?.choices?.map((choice) => choice.name)

  it('adds the declared sets the PDF lacks as fields with their values and Applies to', () => {
    const { document } = checklistTakeoff({ levels: false })
    document.records.fields = []
    // CON-6 applies at 50% CD: its Edge type (edges) and Level sets.
    const missing = missingGuideCategorySets(document, guides, 'CD50')
    expect(missing.map((set) => [set.name, set.appliesTo])).toEqual([
      ['Edge type', 'edges'],
      ['Level', undefined],
    ])
    const state = syncChecklist(undefined, guides, 'CD50', NOW)
    writePdfChecklistMutation(state, missing)(document, document)
    expect(document.records.fields).toEqual([
      expect.objectContaining({
        name: 'Edge type',
        kind: 'choice',
        appliesTo: 'edges',
        several: 'tags',
      }),
      expect.objectContaining({ name: 'Level', kind: 'choice' }),
    ])
    expect(document.records.fields![1]).not.toHaveProperty('appliesTo')
    expect(values(document, 'Edge type')).toEqual([
      'Glazing system',
      'Exterior other',
      'Interior',
      'Stair or opening',
      'Elevator shaft',
    ])
    expect(values(document, 'Level')).toEqual(['Below grade'])
    expect(document.records.guides).toBeDefined()
    expect(missingGuideCategorySets(document, guides, 'CD50')).toEqual([])
    // At a phase where no assumption declares sets, nothing is added.
    expect(
      missingGuideCategorySets(checklistTakeoff({ levels: false }).document, guides, 'IFC'),
    ).toEqual([])
  })

  it('adds only the declared values a choice field the PDF has lacks, names compared loosely', () => {
    const { document } = checklistTakeoff()
    const edge = document.records.fields!.find((field) => field.id === 'edge')!
    edge.name = 'EdgeType'
    edge.choices = [...edge.choices!, { id: 'mine', name: 'Stair-or-opening', color: '#123456' }]
    // Edge type has Glazing system and Interior; Level has Below grade.
    const missing = missingGuideCategorySets(document, guides, 'CD50')
    expect(missing).toEqual([{ name: 'EdgeType', values: ['Exterior other', 'Elevator shaft'] }])
    const before = structuredClone(document.records.fields!)
    // A command's candidate: a new records object, as a committed edit gives.
    document.records = structuredClone(document.records)
    writePdfChecklistMutation(undefined, missing)(document, document)
    const after = document.records.fields!.find((field) => field.id === 'edge')!
    // Its name, Applies to and own choices are left as they are.
    expect(after).toMatchObject({ name: 'EdgeType', appliesTo: 'both' })
    expect(after.choices).toEqual([
      ...before.find((field) => field.id === 'edge')!.choices!,
      expect.objectContaining({ name: 'Exterior other' }),
      expect.objectContaining({ name: 'Elevator shaft' }),
    ])
    expect(document.records.fields!.find((field) => field.id === 'level')).toEqual(
      before.find((field) => field.id === 'level'),
    )
    expect(missingGuideCategorySets(document, guides, 'CD50')).toEqual([])
    // Applying the same sets again changes nothing.
    const again = structuredClone(document.records.fields)
    addGuideCategorySetsMutation(missing)(document, document)
    expect(document.records.fields).toEqual(again)
  })
})

describe('a project’s list of guides in the checklist (PG-1)', () => {
  const guide = createGuideDocument({
    name: 'Tower concrete',
    discipline: 'concrete',
    added: [{ id: 'TOW-1', kind: 'checklist-item', title: 'Pads', summary: 'S', body: 'B' }],
  })
  const used = [{ guideId: guide.documentId, discipline: 'concrete', addedAt: 'x' }]

  it('reads the listed guide as the lower guide, and none for an unlisted discipline', () => {
    expect(lowerGuide('concrete', [guide], { used })?.company?.documentId).toBe(guide.documentId)
    expect(lowerGuide('concrete', [], { used: [] })).toBeUndefined()
    // Outside a list the starter is still read.
    expect(lowerGuide('concrete', [])?.starter).toBeDefined()
  })

  it('keeps the list and names its guide on a PDF’s layer joining the project (TG5)', () => {
    const layer = {
      discipline: 'concrete',
      added: [],
      overrides: [{ id: 'TOW-1', off: true as const }],
    }
    const other = { ...layer, discipline: 'rebar' }
    expect(mergeGuideStates({ used }, { projectLayers: [layer, other] })).toEqual({
      used,
      projectLayers: [{ ...layer, guideId: guide.documentId }],
    })
  })
})

describe('checklist-inspector', () => {
  const row = {
    item: { id: 'item-1', discipline: 'concrete', entryId: 'e-1', status: 'open' },
    entry: {
      id: 'e-1',
      kind: 'checklist',
      title: 'Curbs',
      summary: 'Count curbs.',
      allowance: { formula: '10' },
    },
    guideName: 'Concrete',
    title: 'Curbs',
    kindLabel: 'Checklist item',
    needsOwner: false,
  } as unknown as ChecklistRow

  const render = (allowancesPartial: string | null) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ChecklistItemInspector, {
          checklist: {
            owner: { pdf: { records: { measurementTypes: [], fields: [] } } },
            evaluate: () => ({ quantity: 10, warnings: [], untagged: [] }),
            reevaluate: async () => null,
            onView: () => false,
            resolve: async () => null,
            setAllowance: async () => null,
            allowancesPartial,
          } as unknown as PdfChecklistModel,
          row,
          onSelectMarkups: () => {},
        }),
      ),
    )

  describe('the checklist’s partial note', () => {
    it('shows the shared wording under the allowance while partial', () => {
      expect(render('Partial: 2 sheets not indexed yet')).toContain(
        'Partial: 2 sheets not indexed yet',
      )
    })

    it('shows nothing when the takeoff covers every sheet', () => {
      expect(render(null)).not.toContain('Partial:')
    })
  })
})
