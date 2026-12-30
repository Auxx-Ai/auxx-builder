import { describe, expect, it } from 'vitest'
import { guideBlock } from './block'
import { createGuideDocument } from './document'
import { mergeGuide } from './merge'
import type { GuideEntry } from './model'
import { takeoffGuides } from './source'
import { CONCRETE_STARTER } from './starters'

const LIMITS = { inlineBodyMaxChars: 700, maxBlockEntries: 12 }

const entry = (id: string, fields: Partial<GuideEntry>): GuideEntry => ({
  id,
  kind: 'measurement-rule',
  title: id,
  summary: `${id} summary`,
  body: `${id} body`,
  ...fields,
})

describe('the guide block (TG-3)', () => {
  it('lists linked and naming entries of a condition at the phase, with short rule bodies', () => {
    const guides = [mergeGuide({ starter: CONCRETE_STARTER })]
    const unknown = guideBlock(guides, { conditions: [{ id: 'c1', name: 'Slab edge' }] }, LIMITS)!
    const ids = unknown.entries.map((item) => item.id)
    expect(ids).toEqual(expect.arrayContaining(['CON-4', 'CON-5', 'CON-6', 'CON-10']))
    expect(unknown.links).toEqual([{ condition: 'c1', entryIds: ids }])
    expect(unknown.entries.find((item) => item.id === 'CON-4')?.body).toBeDefined()
    expect(unknown.entries.find((item) => item.id === 'CON-5')).not.toHaveProperty('body')
    // CON-6 applies at SD, DD and 50% CD only.
    const cd100 = guideBlock(
      guides,
      { conditions: [{ id: 'c1', name: 'Slab edge' }], phase: 'CD100' },
      LIMITS,
    )!
    expect(cd100.entries.map((item) => item.id)).not.toContain('CON-6')
    // Linked by id, whatever the name.
    const linked = guideBlock(
      guides,
      { conditions: [{ id: 'c2', name: 'Topping', guideEntryIds: ['CON-11'] }] },
      LIMITS,
    )!
    expect(linked.entries.map((item) => item.id)).toEqual(['CON-11'])
    expect(guideBlock(guides, { conditions: [{ id: 'c3', name: 'Topping' }] }, LIMITS)).toBeNull()
  })

  it('leaves out long bodies, switched-off entries and entries past the limit', () => {
    const company = createGuideDocument({
      name: 'Concrete guide',
      discipline: 'concrete',
      added: [
        entry('CO-1', { body: 'x'.repeat(800), appliesWhen: { conditions: ['Pad'] } }),
        entry('CO-2', { appliesWhen: { conditions: ['Pad'] } }),
        entry('CO-3', { appliesWhen: { conditions: ['Pad'] } }),
      ],
    })
    const guides = takeoffGuides({ company: [company], discipline: 'concrete' })
    const block = guideBlock(
      guides,
      { conditions: [{ id: 'c', name: 'Pad' }] },
      {
        inlineBodyMaxChars: 700,
        maxBlockEntries: 2,
      },
    )!
    expect(block.entries.map((item) => item.id)).toEqual(['CO-1', 'CO-2'])
    expect(block.entries[0]).not.toHaveProperty('body')
    expect(block.more).toBe(1)
    const off = mergeGuide({ company })
    off.entries.find((item) => item.entry.id === 'CO-2')!.off = 'company'
    expect(
      guideBlock([off], { conditions: [{ id: 'c', name: 'Pad' }] }, LIMITS)!.entries.map(
        (item) => item.id,
      ),
    ).not.toContain('CO-2')
  })

  it('lists the entries that link an assembly by code and book', () => {
    const company = createGuideDocument({
      name: 'Concrete guide',
      discipline: 'concrete',
      added: [
        entry('CO-1', { links: { assemblies: [{ assemblyCode: 'DECK' }] } }),
        entry('CO-2', { links: { assemblies: [{ assemblyCode: 'DECK', costBookId: 'book-a' }] } }),
        entry('CO-3', { links: { assemblies: [{ assemblyCode: 'DECK', costBookId: 'book-b' }] } }),
      ],
    })
    const guides = takeoffGuides({ company: [company] })
    const block = guideBlock(
      guides,
      { assemblies: [{ code: 'DECK', costBookId: 'book-a' }] },
      LIMITS,
    )!
    expect(block.links).toEqual([{ assembly: 'DECK', entryIds: ['CO-1', 'CO-2'] }])
    expect(guideBlock(guides, { assemblies: [{ code: 'CURB' }] }, LIMITS)).toBeNull()
  })
})

describe('takeoffGuides', () => {
  it('merges each company guide over its starter, and the starters no company guide follows', () => {
    expect(takeoffGuides({ company: [] }).map((guide) => guide.discipline)).toEqual(['concrete'])
    const rebar = createGuideDocument({
      name: 'Rebar guide',
      discipline: 'rebar',
      added: [entry('RB-1', {})],
    })
    const concrete = createGuideDocument({
      name: 'Our concrete',
      discipline: 'concrete',
      starter: { id: CONCRETE_STARTER.id, version: CONCRETE_STARTER.version },
    })
    const guides = takeoffGuides({ company: [rebar, concrete] })
    expect(guides.map((guide) => [guide.discipline, guide.name])).toEqual([
      ['rebar', 'Rebar guide'],
      ['concrete', 'Our concrete'],
    ])
    expect(takeoffGuides({ company: [rebar, concrete], discipline: 'rebar' })).toHaveLength(1)
  })
})
