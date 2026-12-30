/**
 * Tabs from the tree (the brief's acceptance): the reader over a stand-in port, with what the port
 * and the template port answer, so the tabs, rows and "not started" are the real reader's.
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  AgentMarkupPart,
  AgentMarkupPartsRequest,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
  AgentTakeoffField,
  AgentTakeoffFolderInfo,
} from '../agent/core/quantities'
import { TAKEOFF_UNSORTED_ELEMENT, type TakeoffSummary, tradeHeadings } from './contract/reader'
import type { TakeoffBookTemplate, TakeoffTemplate } from './contract/template'
import { createTakeoffReader, type TakeoffReaderDeps } from './reader'
import { notStartedCount } from './summary-model'

const group = (
  id: string,
  name: string,
  families: TakeoffTemplate['groups'][number]['families'] = [],
) => ({
  id,
  name,
  columns: { order: [], hidden: [] },
  summaryBlock: {},
  families,
})

const family = (id: string, name: string) => ({ id, name, families: [] })

const walls: TakeoffTemplate = {
  groups: [
    group('g-walls', 'Walls', [family('f-cip', 'CIP walls'), family('f-shot', 'Shotcrete')]),
    group('g-decks', 'Decks', [family('f-deck', 'PT deck')]),
    group('g-misc', 'Misc'),
  ],
  tables: [
    {
      id: 't1',
      label: 'By height',
      value: { kind: 'measure', measure: 'Area' },
      rows: { kind: 'condition' },
    },
  ],
  summary: {},
}

const book = (bookId: string, template: TakeoffTemplate, trade?: string): TakeoffBookTemplate => ({
  bookId,
  bookName: `Book ${bookId}`,
  ...(trade ? { trade } : {}),
  revision: 'r1',
  template,
})

const folder = (
  id: string,
  name: string,
  parentId: string | null,
  extra: Partial<AgentTakeoffFolderInfo> = {},
): AgentTakeoffFolderInfo => ({ id, name, parentId, ...extra })

const linked = (bookId: string, templateId: string) => ({ templateLink: { bookId, templateId } })

const condition = (
  id: string,
  extra: Partial<AgentTakeoffConditionInfo> = {},
): AgentTakeoffConditionInfo => ({
  id,
  name: id,
  kind: 'area',
  folders: [],
  markupIds: [],
  ...extra,
})

type Answer = Pick<AgentTakeoffConditions, 'conditions' | 'zoneSets'> & {
  folders?: AgentTakeoffFolderInfo[]
  fields?: AgentTakeoffField[]
}

/**
 * WE23: a work item field reaching `usedBy` (none: every family), priced by an item of `bookId`, or
 * by nothing.
 */
const workItem = (
  id: string,
  usedBy: readonly string[],
  bookId: string | null,
): AgentTakeoffField => ({
  id,
  name: id,
  kind: 'number',
  order: 0,
  ...(usedBy.length ? { usedBy } : {}),
  workItem: bookId ? { pricedBy: { kind: 'item', bookId, recordId: `r-${id}`, name: id } } : {},
})

const part = (
  markupId: string,
  conditionId: string,
  zones: AgentMarkupPart['zones'],
): AgentMarkupPart => ({
  markupId,
  conditionId,
  pageId: 'p1',
  label: 'S-201 · Deck 1',
  zones,
  quantities: [],
})

function readerOver(
  answers: Readonly<Record<string, Answer>>,
  templates: readonly TakeoffBookTemplate[],
  more: Partial<TakeoffReaderDeps> & {
    parts?: (request: AgentMarkupPartsRequest) => AgentMarkupPart[]
  } = {},
) {
  const { parts, ...deps } = more
  const markupParts = vi.fn(async (_: unknown, request: AgentMarkupPartsRequest) => ({
    documentId: request.documentId ?? '',
    revisionId: 'r',
    parts: parts?.(request) ?? [],
    missing: [],
  }))
  const reader = createTakeoffReader({
    quantities: () => ({
      conditions: async (_, request) => ({
        documentId: request.documentId ?? '',
        revisionId: `rev-${request.documentId}`,
        name: 'PDF',
        ...answers[request.documentId ?? ''],
      }),
      condition: async () => ({ refusal: 'not read here' }),
      markupParts,
    }),
    readProject: async () => ({
      documentId: 'project',
      members: Object.keys(answers).map((documentId) => ({ documentId })),
    }),
    hasLibraryCopy: async () => true,
    subscribe: () => () => {},
    workbook: {
      categoryTotals: async () => ({ refusal: 'none' }),
      templates: async () => templates,
    },
    ...deps,
  })
  return { reader, markupParts }
}

const read = async (reader: ReturnType<typeof readerOver>['reader']) => {
  const summary = await reader.summary('project')
  if ('refusal' in summary) throw new Error(summary.refusal)
  return summary
}

const labels = (summary: TakeoffSummary) => summary.elements.map((element) => element.label)
const byId = (summary: TakeoffSummary, id: string) =>
  summary.elements.find((element) => element.id === id)

const NO_SETS = { zoneSets: [] }

describe('a move before the save', () => {
  it('reads the rows again though no revision moved yet', async () => {
    const answer: Answer = { ...NO_SETS, conditions: [condition('a'), condition('b')], folders: [] }
    const { reader } = readerOver({ pdf: answer }, [])
    const request = { projectId: 'project', elementId: TAKEOFF_UNSORTED_ELEMENT }
    const first = await reader.elementRows(request)
    if ('refusal' in first) throw new Error(first.refusal)
    answer.conditions = [condition('a')]
    const again = await reader.elementRows({ ...request, knownRevision: first.revision })
    expect(again).toMatchObject({ status: 'rows' })
    expect(await reader.elementSetup('project', TAKEOFF_UNSORTED_ELEMENT)).toMatchObject({
      conditions: [expect.objectContaining({ id: 'a' })],
    })
  })

  it('still answers unchanged when nothing moved', async () => {
    const answer: Answer = { ...NO_SETS, conditions: [condition('a')], folders: [] }
    const { reader } = readerOver({ pdf: answer }, [])
    const request = { projectId: 'project', elementId: TAKEOFF_UNSORTED_ELEMENT }
    const first = await reader.elementRows(request)
    if ('refusal' in first) throw new Error(first.refusal)
    expect(await reader.elementRows({ ...request, knownRevision: first.revision })).toMatchObject({
      status: 'unchanged',
    })
  })
})

describe('tabs from the template (WB20, WB26)', () => {
  const applied: AgentTakeoffFolderInfo[] = [
    folder('w', 'Walls (Drywall)', null, linked('a', 'g-walls')),
    folder('cip', 'CIP walls', 'w', { family: true, ...linked('a', 'f-cip') }),
  ]

  it('an element with no rows stays and counts as not started', async () => {
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [], folders: applied } }, [
      book('a', walls),
    ])
    const summary = await read(reader)
    expect(labels(summary)).toEqual(['Walls', 'Decks', 'Misc'])
    expect(summary.elements.map((element) => element.rowCount)).toEqual([0, 0, 0])
    expect(notStartedCount(summary.elements)).toBe(3)
    const rows = await reader.elementRows({ projectId: 'project', elementId: 'g-misc' })
    expect(rows).toMatchObject({ status: 'rows', rows: [] })
    expect(await reader.elementSetup('project', 'g-misc')).toMatchObject({ conditions: [] })
  })

  it('an empty tab names its families, nested under each other, and none of another tab', async () => {
    const tree: AgentTakeoffFolderInfo[] = [
      ...applied,
      folder('in', 'Tall', 'cip', { family: true }),
      folder('own', 'Extra', 'w', { family: true }),
      folder('d', 'Decks', null, linked('a', 'g-decks')),
      folder('pt', 'PT deck', 'd', { family: true, ...linked('a', 'f-deck') }),
    ]
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [], folders: tree } }, [
      book('a', walls),
    ])
    const setup = await reader.elementSetup('project', 'g-walls')
    if ('refusal' in setup) throw new Error(setup.refusal)
    expect(setup.families).toEqual([
      { id: 'cip', name: 'CIP walls', depth: 0 },
      { id: 'in', name: 'Tall', depth: 1 },
      { id: 'own', name: 'Extra', depth: 0 },
    ])
    const misc = await reader.elementSetup('project', 'g-misc')
    if ('refusal' in misc) throw new Error(misc.refusal)
    expect(misc.families).toBeUndefined()
  })

  it('a group with no assembly is a tab, by the group’s id and the book’s name', async () => {
    const wall = condition('8in', {
      folderId: 'cip',
      family: { id: 'cip', name: 'Walls › CIP walls' },
      topFamily: { id: 'cip', name: 'Walls › CIP walls' },
      markupIds: ['m1', 'm2'],
    })
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [wall], folders: applied } }, [
      book('a', walls, 'Concrete'),
    ])
    const summary = await read(reader)
    expect(byId(summary, 'g-walls')).toMatchObject({
      label: 'Walls',
      template: { bookId: 'a', trade: 'Concrete' },
      rowCount: 2,
      selector: { conditions: [{ scopeId: 'pdf', conditionId: '8in' }] },
    })
    expect(notStartedCount(summary.elements)).toBe(2)
  })

  it('a family gives its group’s tab even when it gives no values of its own', async () => {
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          conditions: [condition('s', { folderId: 'shot' })],
          folders: [...applied, folder('shot', 'Shotcrete', 'w', linked('a', 'f-shot'))],
        },
      },
      [book('a', walls)],
    )
    expect(byId(await read(reader), 'g-walls')?.selector.conditions).toHaveLength(1)
  })

  it('a project’s own family in a template’s group reads on the group’s tab', async () => {
    const own = condition('oneoff', {
      folderId: 'own',
      family: { id: 'own', name: 'Walls › One-off' },
      topFamily: { id: 'own', name: 'Walls › One-off' },
    })
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          conditions: [own],
          folders: [...applied, folder('own', 'One-off', 'w', { family: true })],
        },
      },
      [book('a', walls)],
    )
    const summary = await read(reader)
    expect(labels(summary)).toEqual(['Walls', 'Decks', 'Misc'])
    expect(byId(summary, 'g-walls')?.selector.conditions).toHaveLength(1)
  })

  it('a condition with no family goes to Unsorted, in a group’s folder or at the top level, priced by its work items or not', async () => {
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          conditions: [
            condition('in-group', { folderId: 'w', markupIds: ['m1'] }),
            condition('loose', { markupIds: ['m2'] }),
          ],
          folders: applied,
          // WE23: a work item with Priced by reaching the group's folder prices `in-group` only.
          fields: [workItem('Concrete', ['w'], 'a')],
        },
      },
      [book('a', walls)],
    )
    const summary = await read(reader)
    expect(summary.elements.at(-1)).toMatchObject({
      id: TAKEOFF_UNSORTED_ELEMENT,
      label: 'Unsorted',
      rowCount: 2,
      standing: [
        { conditionId: 'in-group', rows: 1, priced: true },
        { conditionId: 'loose', rows: 1, priced: false },
      ],
    })
  })

  it('Unsorted shows only with something in it', async () => {
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [] } }, [book('a', walls)])
    expect(byId(await read(reader), TAKEOFF_UNSORTED_ELEMENT)).toBeUndefined()
  })

  it('a PDF’s seeded Defaults open no Unsorted until they are used', async () => {
    const seeded = condition('default-measure-area', { seeded: true })
    const drawn = { ...seeded, id: 'default-measure-count', markupIds: ['m'] }
    const idle = readerOver({ pdf: { ...NO_SETS, conditions: [seeded] } }, [book('a', walls)])
    expect(byId(await read(idle.reader), TAKEOFF_UNSORTED_ELEMENT)).toBeUndefined()
    const used = readerOver({ pdf: { ...NO_SETS, conditions: [seeded, drawn] } }, [
      book('a', walls),
    ])
    expect(byId(await read(used.reader), TAKEOFF_UNSORTED_ELEMENT)?.selector.conditions).toEqual([
      { scopeId: 'pdf', conditionId: 'default-measure-count' },
    ])
  })

  it('a folder linked to something the book no longer holds falls to its family', async () => {
    const family = { id: 'old', name: 'Old' }
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          conditions: [condition('c', { folderId: 'old', family, topFamily: family })],
          folders: [folder('old', 'Old', null, { family: true, ...linked('a', 'gone') })],
        },
      },
      [book('a', walls)],
    )
    expect(labels(await read(reader))).toEqual(['Walls', 'Decks', 'Misc', 'Old'])
  })

  it('answers a saved route’s old key as a tab that is gone, which opens the Summary', async () => {
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [] } }, [book('a', walls)])
    for (const elementId of ['family:walls', 'assembly:a.1', 'category:zone:typical'])
      expect(await reader.elementRows({ projectId: 'project', elementId })).toEqual({
        refusal: 'That tab is no longer in the takeoff.',
      })
    const summary = await read(reader)
    expect(summary.elements.some((element) => element.id.startsWith('family:'))).toBe(false)
  })

  it('lists the templates’ saved tables by id', async () => {
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [] } }, [book('a', walls)])
    expect((await read(reader)).tables).toEqual([{ id: 't1', label: 'By height' }])
  })
})

describe('two trades (WB44)', () => {
  const concrete = walls
  const drywall: TakeoffTemplate = {
    groups: [group('g-partitions', 'Walls', [family('f-stud', 'Stud walls')])],
    tables: [],
    summary: {},
  }
  const own: TakeoffTemplate = {
    ...concrete,
    groups: [group('g-walls', 'Walls', [family('f-cip', 'CIP walls')])],
  }
  const templates = [book('a', own, 'Concrete'), book('b', drywall, 'Drywall')]
  const sets = [
    { id: 'zs1', name: 'Production', templateId: 't-prod-c', properties: [], values: [] },
    { id: 'zs2', name: 'Production (Drywall)', templateId: 't-prod', properties: [], values: [] },
    { id: 'zs3', name: 'Phase', properties: [], values: [] },
  ]
  const answer: Answer = {
    zoneSets: sets,
    conditions: [
      condition('stud', {
        folderId: 'studs',
        family: { id: 'studs', name: 'x' },
        topFamily: { id: 'studs', name: 'x' },
      }),
      condition('loose'),
    ],
    folders: [
      folder('d', 'Walls (Drywall)', null, linked('b', 'g-partitions')),
      folder('studs', 'Stud walls', 'd', { family: true, ...linked('b', 'f-stud') }),
    ],
  }

  it('keeps two tabs of one name apart, by id, with their trades', async () => {
    const { reader } = readerOver({ pdf: answer }, templates)
    const summary = await read(reader)
    expect(summary.elements.slice(0, 2).map(({ id, label }) => [id, label])).toEqual([
      ['g-walls', 'Walls'],
      ['g-partitions', 'Walls'],
    ])
    expect(byId(summary, 'g-partitions')?.selector.conditions).toHaveLength(1)
    expect(byId(summary, 'g-walls')?.selector.conditions).toHaveLength(0)
    expect([...tradeHeadings(summary.elements)]).toEqual([
      [0, 'Concrete'],
      [1, 'Drywall'],
    ])
  })

  it('a tab of no template keeps the names that tell two trades’ sets apart', async () => {
    const { reader } = readerOver({ pdf: answer }, templates)
    const setup = await reader.elementSetup('project', TAKEOFF_UNSORTED_ELEMENT)
    if ('refusal' in setup) throw new Error(setup.refusal)
    expect(setup.sets.map((set) => set.name)).toEqual([
      'Production',
      'Production (Drywall)',
      'Phase',
    ])
  })

  it('needs no heading for one trade', () => {
    expect(tradeHeadings([{ template: { bookId: 'a', trade: 'Concrete' } }]).size).toBe(0)
  })
})

describe('folders are families (WB75)', () => {
  /** The Trade field 755 Fig's book held, as a landing wrote it onto the saved name. */
  const TRADE = 'Cast-in-place concrete (self-performed, with rebar and PT subcontracted)'
  const beams: TakeoffTemplate = {
    ...walls,
    groups: [
      group('g-beams', 'Beams', [family('f-beams', 'Beams')]),
      group('g-decks', 'Decks', [family('f-pt', 'PT decks')]),
    ],
  }
  const fig = {
    ...NO_SETS,
    folders: [
      folder('plain', 'Beams', null),
      folder('tab', `Beams (${TRADE})`, null, linked('a', 'g-beams')),
      folder('fam', 'Beams', 'tab', { family: true, ...linked('a', 'f-beams') }),
      folder('tab-d', 'Decks', null, linked('a', 'g-decks')),
      folder('fam-d', 'PT decks', 'tab-d', { family: true, ...linked('a', 'f-pt') }),
      folder('temp', 'Temporary work', null),
    ],
    conditions: [
      condition('Beam B5', { folderId: 'fam', family: { id: 'fam', name: 'x' } }),
      condition('Shoring', { folderId: 'temp' }),
      condition('In the tab', { folderId: 'tab' }),
    ],
  }
  const choices = async (reader: ReturnType<typeof readerOver>['reader']) => {
    const answer = await reader.familyChoices('project')
    if ('refusal' in answer) throw new Error(answer.refusal)
    return answer
  }

  it('offers every family by its label, once, with no tab and no trade', async () => {
    const { reader } = readerOver({ pdf: fig }, [book('a', beams, TRADE)])
    expect(await choices(reader)).toEqual([
      { id: 'fam', name: 'Beams' },
      { id: 'fam-d', name: 'Decks > PT decks' },
      { id: 'temp', name: 'Temporary work' },
    ])
  })

  it('says the trade only with two templates', async () => {
    const { reader } = readerOver({ pdf: fig }, [
      book('a', beams, TRADE),
      book('b', walls, 'Drywall'),
    ])
    expect((await choices(reader)).map((choice) => choice.name)).toEqual([
      'Beams (Cast-in-place concrete)',
      'Decks > PT decks (Cast-in-place concrete)',
      'Temporary work',
    ])
  })

  it('keeps a condition in a folder holding no family on Unsorted, reading that folder', async () => {
    const { reader } = readerOver({ pdf: fig }, [book('a', beams, TRADE)])
    const summary = await read(reader)
    expect(byId(summary, TAKEOFF_UNSORTED_ELEMENT)?.selector.conditions).toEqual([
      { scopeId: 'pdf', conditionId: 'Shoring' },
      { scopeId: 'pdf', conditionId: 'In the tab' },
    ])
    const setup = await reader.elementSetup('project', TAKEOFF_UNSORTED_ELEMENT)
    if ('refusal' in setup) throw new Error(setup.refusal)
    expect(setup.conditions.map(({ id, family: home }) => [id, home?.name])).toEqual([
      ['Shoring', 'Temporary work'],
      ['In the tab', undefined],
    ])
    const facts = await reader.conditionFacts('project', 'pdf', 'Shoring')
    expect(facts).toMatchObject({ family: { id: 'temp', name: 'Temporary work' } })
    const facts2 = await reader.familyFacts('project', 'temp')
    expect(facts2).toMatchObject({ name: 'Temporary work', setUp: false, conditions: 1 })
    expect(facts2).not.toHaveProperty('notPriced')
    expect(facts2).not.toHaveProperty('pricedBy')
  })

  it('puts a condition in an empty family on that family’s tab, not on Unsorted (WE23)', async () => {
    const empty = { id: 'temp', name: 'Temporary work' }
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          folders: [folder('temp', 'Temporary work', null, { family: true })],
          conditions: [condition('Shoring', { folderId: 'temp', family: empty, topFamily: empty })],
        },
      },
      [],
    )
    const summary = await read(reader)
    expect(labels(summary)).toEqual(['Temporary work'])
    expect(byId(summary, TAKEOFF_UNSORTED_ELEMENT)).toBeUndefined()
  })

  it('reads Beams on a row, in a chip and in the Inspector, not the saved bracket', async () => {
    const { reader } = readerOver(
      {
        pdf: {
          ...fig,
          conditions: [
            condition('Beam B5', {
              folderId: 'fam',
              family: { id: 'fam', name: `Beams (${TRADE}) › Beams` },
              topFamily: { id: 'fam', name: `Beams (${TRADE}) › Beams` },
              markupIds: ['m1'],
            }),
          ],
        },
      },
      [book('a', beams, TRADE)],
      { parts: () => [part('m1', 'Beam B5', [])] },
    )
    const rows = await reader.elementRows({ projectId: 'project', elementId: 'g-beams' })
    if ('refusal' in rows || rows.status !== 'rows') throw new Error('no rows')
    expect(rows.rows[0]?.family).toEqual({ id: 'fam', name: 'Beams' })
    expect(await reader.familyFacts('project', 'fam')).toMatchObject({ name: 'Beams' })
    expect(await reader.familyFacts('project', 'tab')).toMatchObject({ tab: true })
  })

  it('keeps a tab’s key across the change of its label', async () => {
    const answer = {
      ...NO_SETS,
      folders: [
        folder('decks', 'Decks', null, { family: true }),
        folder('pt', 'PT', 'decks', { family: true }),
      ],
      conditions: [
        condition('Slab', { folderId: 'pt', topFamily: { id: 'decks', name: 'Decks' } }),
      ],
    }
    const { reader } = readerOver({ pdf: answer }, [])
    expect(labels(await read(reader))).toEqual(['Decks'])
    expect(byId(await read(reader), 'family:decks')?.selector.conditions).toHaveLength(1)
    expect((await choices(reader)).map((choice) => choice.name)).toEqual(['Decks', 'Decks > PT'])
  })

  it('leaves out a family a match emptied, beside the one that took its conditions', async () => {
    const { reader } = readerOver({ pdf: fig }, [book('a', beams, TRADE)])
    expect((await choices(reader)).some((choice) => choice.id === 'plain')).toBe(false)
  })
})

describe('a project with no template (WB39)', () => {
  const decks = { id: 'd', name: 'Decks' }

  it('has tabs by family, one across PDFs, Unsorted for the rest', async () => {
    const { reader } = readerOver(
      {
        one: {
          ...NO_SETS,
          conditions: [
            condition('c1', { folderId: 'd', family: decks, topFamily: decks, markupIds: ['a'] }),
            condition('c2'),
          ],
          folders: [folder('d', 'Decks', null, { family: true })],
        },
        two: {
          ...NO_SETS,
          conditions: [
            condition('c3', {
              folderId: 'other',
              family: { id: 'other', name: 'decks' },
              topFamily: { id: 'other', name: 'decks' },
              markupIds: ['b'],
            }),
          ],
          folders: [folder('other', 'decks', null, { family: true })],
        },
      },
      [],
    )
    const summary = await read(reader)
    expect(summary.elements.map(({ id, label, rowCount }) => [id, label, rowCount])).toEqual([
      ['family:decks', 'Decks', 2],
      [TAKEOFF_UNSORTED_ELEMENT, 'Unsorted', 0],
    ])
    expect(summary.tables).toEqual([])
  })

  it('a family with no condition yet has a tab, and Extras read on the outermost family', async () => {
    const extras = { id: 'x', name: 'Decks › Extras' }
    const { reader } = readerOver(
      {
        pdf: {
          ...NO_SETS,
          conditions: [condition('e', { folderId: 'x', family: extras, topFamily: decks })],
          folders: [
            folder('d', 'Decks', null, { family: true }),
            folder('x', 'Extras', 'd', { family: true }),
            folder('walls', 'Walls', null),
            folder('cip', 'CIP', 'walls', { family: true }),
          ],
        },
      },
      [],
    )
    const summary = await read(reader)
    expect(labels(summary)).toEqual(['Decks', 'Walls > CIP'])
    expect(byId(summary, 'family:decks')?.selector.conditions).toHaveLength(1)
  })

  it('has no tabs with nothing in it', async () => {
    const { reader } = readerOver({ pdf: { ...NO_SETS, conditions: [] } }, [])
    expect((await read(reader)).elements).toEqual([])
  })
})

describe('rows under one condition (WB31, WB41)', () => {
  const zone = (name: string, zoneId: string) => ({
    setId: 'height',
    zoneId,
    name,
    values: {},
  })
  const decks = { id: 'd', name: 'Decks' }
  const deck = condition('12in', {
    folderId: 'd',
    family: decks,
    topFamily: decks,
    markupIds: ['m1'],
  })
  const answer: Answer = {
    conditions: [deck],
    folders: [folder('d', 'Decks', null, { family: true })],
    zoneSets: [{ id: 'height', name: 'Clear height', properties: [] }],
  }
  const parts = ({ zoneSetIds }: AgentMarkupPartsRequest) =>
    zoneSetIds?.includes('height')
      ? [part('m1', '12in', [zone('Typical', 'z1')]), part('m1', '12in', [zone('High bay', 'z2')])]
      : [part('m1', '12in', [])]

  it('High bay and Typical read as rows under one condition, on a pass’s ids', async () => {
    const splitSets = vi.fn(async () => ['height'])
    const { reader, markupParts } = readerOver({ pdf: answer }, [], { parts, splitSets })
    const answered = await reader.elementRows({ projectId: 'project', elementId: 'family:decks' })
    if ('refusal' in answered || answered.status !== 'rows') throw new Error('no rows')
    expect(splitSets).toHaveBeenCalledWith(deck, answer.zoneSets)
    expect(markupParts.mock.calls[0][1]).toMatchObject({ zoneSetIds: ['height'] })
    expect(answered.rows.map((row) => [row.condition.id, row.label, row.id])).toEqual([
      ['12in', 'S-201 · Deck 1 · Typical', 'markup:pdf:m1:height=z1'],
      ['12in', 'S-201 · Deck 1 · High bay', 'markup:pdf:m1:height=z2'],
    ])
  })

  it('a condition stays one row when its book cannot say (`WE-5d`: no Lines by from a pricing)', async () => {
    const { reader } = readerOver({ pdf: answer }, [], {
      parts,
      splitSets: async () => {
        throw new Error('no book')
      },
    })
    const answered = await reader.elementRows({ projectId: 'project', elementId: 'family:decks' })
    expect(answered).toMatchObject({ status: 'rows', rows: [{}] })
  })

  it('stays one row with nothing to split by', async () => {
    const { reader } = readerOver({ pdf: answer }, [], { parts, splitSets: async () => [] })
    const answered = await reader.elementRows({ projectId: 'project', elementId: 'family:decks' })
    expect(answered).toMatchObject({
      status: 'rows',
      rows: [{ id: 'markup:pdf:m1', label: 'S-201 · Deck 1' }],
    })
  })
})

describe('the book that prices a row (PO26; `WE-5d`: from its work items)', () => {
  const answers = {
    d: {
      zoneSets: [],
      folders: [
        folder('wf', 'Walls', null),
        folder('bf', 'Blockouts', null),
        folder('lf', 'Loose', null),
      ],
      fields: [workItem('Forms', ['wf'], 'book-b'), workItem('Bucks', ['bf'], 'book-a')],
      conditions: [
        condition('wall', { folderId: 'wf', markupIds: ['m-wall'] }),
        condition('blockout', {
          folderId: 'bf',
          hostConditionId: 'wall',
          markupIds: ['m-blockout'],
        }),
        condition('loose', { folderId: 'lf', markupIds: ['m-loose'] }),
      ],
    },
  }
  const parts = (request: AgentMarkupPartsRequest) =>
    (request.markupIds ?? []).map((id) => part(id, id.replace('m-', ''), []))

  it('is on each row and its condition’s standing; a condition that belongs to another reads its host’s', async () => {
    const { reader } = readerOver(answers, [], { parts })
    const summary = await read(reader)
    const unsorted = summary.elements.find((entry) => entry.id === TAKEOFF_UNSORTED_ELEMENT)!
    expect(
      Object.fromEntries(unsorted.standing.map((entry) => [entry.conditionId, entry.bookId])),
    ).toEqual({ wall: 'book-b', blockout: 'book-b', loose: undefined })
    const rows = await reader.elementRows({ projectId: 'project', elementId: unsorted.id })
    if ('refusal' in rows || rows.status !== 'rows') throw new Error('no rows')
    expect(Object.fromEntries(rows.rows.map((row) => [row.condition.id, row.bookId]))).toEqual({
      wall: 'book-b',
      blockout: 'book-b',
      loose: undefined,
    })
  })
})

describe('whether a row is priced (WE23, `WE-5d`)', () => {
  const cip = { id: 'cip', name: 'CIP walls' }
  const shot = { id: 'shot', name: 'Shotcrete' }
  const parts = (request: AgentMarkupPartsRequest) =>
    (request.markupIds ?? []).map((id) => part(id, id.replace('m-', ''), []))
  const answer = (fields: AgentTakeoffField[], extra: Partial<AgentTakeoffConditionInfo> = {}) => ({
    pdf: {
      ...NO_SETS,
      folders: [
        folder('cip', 'CIP walls', null, { family: true }),
        folder('shot', 'Shotcrete', null, { family: true }),
      ],
      fields,
      conditions: [
        condition('cast', { folderId: 'cip', family: cip, topFamily: cip, markupIds: ['m-cast'] }),
        condition('sprayed', {
          folderId: 'shot',
          family: shot,
          topFamily: shot,
          markupIds: ['m-sprayed'],
          ...extra,
        }),
      ],
    },
  })
  const rowsOf = async (reader: ReturnType<typeof readerOver>['reader'], elementId: string) => {
    const answered = await reader.elementRows({ projectId: 'project', elementId })
    if ('refusal' in answered || answered.status !== 'rows') throw new Error('no rows')
    return answered.rows.map((row) => [row.condition.id, row.status, row.priced])
  }

  it('is priced when a work item with Priced by reaches its family, unpriced when none does', async () => {
    const { reader } = readerOver(
      answer([workItem('Concrete', ['cip'], 'book'), workItem('Gunite', ['shot'], null)]),
      [],
      { parts },
    )
    expect(await rowsOf(reader, 'family:cip walls')).toEqual([['cast', 'priced', true]])
    expect(await rowsOf(reader, 'family:shotcrete')).toEqual([['sprayed', 'unpriced', false]])
    const setup = await reader.elementSetup('project', 'family:cip walls')
    if ('refusal' in setup) throw new Error(setup.refusal)
    expect(setup.conditions.map(({ id, priced }) => [id, priced])).toEqual([['cast', true]])
  })

  it('reads extra for a condition in a family marked Extras, priced or not', async () => {
    const { reader } = readerOver(answer([workItem('Concrete', [], 'book')], { extra: true }), [], {
      parts,
    })
    expect(await rowsOf(reader, 'family:shotcrete')).toEqual([['sprayed', 'extra', true]])
  })
})
