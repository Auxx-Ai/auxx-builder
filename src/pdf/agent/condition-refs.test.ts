/*
 * Conditions, takeoff folders and families named by id, id prefix, name or path in every PDF agent
 * tool (B1 conditions part): the resolvers of `./condition-refs.ts`, the whole-input pass
 * `define.ts` runs before reads and edits, the old `typeId` of create_measurement (AT2), `move`'s
 * conditionIds and folderIds, and validator refusals in tool terms.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import {
  conditionMessageInToolTerms,
  conditionRefOrNew,
  matchCondition,
  matchFolder,
  resolveFamilyRef,
  resolveFolderRef,
  resolveTakeoffRefs,
  type TakeoffRefRecords,
  unknownConditionRefusal,
  withFamilyRef,
} from './condition-refs'
import { createPdfAgentHost } from './host'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'

const SLAB_AREA = 'aaaa1111-0000-4000-8000-000000000001'
const SLAB_LINEAR = 'aaaa1111-0000-4000-8000-000000000002'
const WALL = 'bbbb2222-0000-4000-8000-000000000003'
const DECKS = 'cccc3333-0000-4000-8000-000000000004'
const PT = 'cccc3333-0000-4000-8000-000000000005'
const PT_TOP = 'dddd4444-0000-4000-8000-000000000006'

const type = (id: string, kind: string, name: string, folderId?: string) =>
  ({ id, kind, name, ...(folderId ? { folderId } : {}) }) as unknown as PdfMeasurementType
const folder = (id: string, name: string, parentId: string | null, family = false) =>
  ({
    id,
    name,
    parentId,
    order: 0,
    ...(family ? { family: { shadeBySize: { color: '#336699' } } } : {}),
  }) as unknown as PdfTakeoffFolder

const RECORDS = {
  records: {
    measurementTypes: [
      type(SLAB_AREA, 'measure-area', 'Slab', PT),
      type(SLAB_LINEAR, 'measure-polylength', 'Slab'),
      type(WALL, 'measure-polylength', '8" Wall', DECKS),
    ],
    takeoffFolders: [
      folder(DECKS, 'Decks', null),
      folder(PT, 'PT', DECKS, true),
      folder(PT_TOP, 'PT', null),
    ],
  },
} as unknown as TakeoffRefRecords

describe('matchCondition', () => {
  it('takes an id, a name, a folder path and name, or a unique id prefix', () => {
    expect(matchCondition(RECORDS, WALL)).toEqual({ id: WALL })
    expect(matchCondition(RECORDS, '8" wall')).toEqual({ id: WALL })
    expect(matchCondition(RECORDS, 'Decks › PT › Slab')).toEqual({ id: SLAB_AREA })
    expect(matchCondition(RECORDS, 'decks > 8" wall')).toEqual({ id: WALL })
    expect(matchCondition(RECORDS, 'bbbb2222')).toEqual({ id: WALL })
    expect(matchCondition(RECORDS, 'Roof')).toBeNull()
  })

  it('answers the candidates of a name two kinds share, unless the kind picks one', () => {
    const ambiguous = matchCondition(RECORDS, 'slab')
    expect(ambiguous).toMatchObject({ refusal: expect.stringContaining('2 conditions are named') })
    const reason = (ambiguous as { refusal: string }).refusal
    expect(reason).toContain(`"Decks › PT › Slab" (Area, ${SLAB_AREA})`)
    expect(reason).toContain(`"Slab" (Linear, ${SLAB_LINEAR})`)
    expect(matchCondition(RECORDS, 'slab', { kind: 'measure-area' })).toEqual({ id: SLAB_AREA })
    expect(matchCondition(RECORDS, 'aaaa1111')).toMatchObject({
      refusal: expect.stringContaining('have ids starting with "aaaa1111"'),
    })
  })

  it('keeps a name nothing matches for a tool that makes one (conditionRefOrNew)', () => {
    expect(conditionRefOrNew(RECORDS, 'New slab')).toEqual({ value: 'New slab' })
    expect(conditionRefOrNew(RECORDS, true)).toEqual({ value: true })
    expect(conditionRefOrNew(RECORDS, 'Slab', { kind: 'measure-area' })).toEqual({
      value: SLAB_AREA,
    })
    expect(conditionRefOrNew(RECORDS, 'Slab')).toHaveProperty('refusal')
  })

  it('refuses a filter naming a condition that is not there', () => {
    expect(unknownConditionRefusal(RECORDS, [WALL])).toBeNull()
    expect(unknownConditionRefusal(RECORDS, [WALL, 'nope'])).toMatch(
      /^There is no condition "nope"/,
    )
  })
})

describe('matchFolder, resolveFolderRef and resolveFamilyRef', () => {
  it('takes a path first, then a name (a family first), then a prefix', () => {
    expect(matchFolder(RECORDS, 'Decks › PT')).toEqual({ id: PT })
    expect(matchFolder(RECORDS, 'PT')).toEqual({ id: PT_TOP })
    expect(matchFolder(RECORDS, 'decks')).toEqual({ id: DECKS })
    expect(matchFolder(RECORDS, 'dddd4444')).toEqual({ id: PT_TOP })
    expect(matchFolder(RECORDS, 'cccc3333')).toMatchObject({
      refusal: expect.stringContaining('have ids starting with'),
    })
    expect(resolveFolderRef(RECORDS, 'Nope')).toEqual({
      refusal: 'No family is named “Nope”.',
    })
  })

  it('resolves a family among families only, and says when a folder is no family', () => {
    expect(resolveFamilyRef(RECORDS, 'PT')).toEqual({ folderId: PT })
    expect(resolveFamilyRef(RECORDS, 'Decks')).toMatchObject({
      refusal: expect.stringContaining('gives its conditions no values yet'),
    })
    expect(resolveFamilyRef(RECORDS, 'Nope')).toMatchObject({
      refusal: expect.stringContaining('No family is named'),
    })
  })

  it('keeps a family name nothing matches for the take-off tools to make (withFamilyRef)', () => {
    expect(withFamilyRef(RECORDS, { family: 'Decks › PT' })).toEqual({ input: { family: PT } })
    const input = { family: 'Footings' }
    expect(withFamilyRef(RECORDS, input)).toEqual({ input })
  })
})

describe('resolveTakeoffRefs', () => {
  it('makes every condition, folder and family field an id, at any depth', () => {
    const input = {
      kind: 'area',
      conditionId: 'slab',
      where: { folderId: 'decks', conditionId: '8" wall' },
      filter: { conditionIds: ['bbbb2222', 'Decks › PT › Slab'], folderIds: ['Decks › PT'] },
      familyId: 'Decks › PT',
      name: 'Slab',
    }
    expect(resolveTakeoffRefs(RECORDS, input)).toEqual({
      input: {
        kind: 'area',
        conditionId: SLAB_AREA,
        where: { folderId: DECKS, conditionId: WALL },
        filter: { conditionIds: [WALL, SLAB_AREA], folderIds: [PT] },
        familyId: PT,
        name: 'Slab',
      },
    })
  })

  it('leaves unknown values and $names to the tool, and the input itself when nothing changed', () => {
    const input = { conditionId: 'Nope', folderId: null, ids: ['slab'], typeId: '$slab' }
    const resolved = resolveTakeoffRefs(RECORDS, input)
    expect('input' in resolved && resolved.input).toBe(input)
  })

  it('refuses an ambiguous reference with its candidates', () => {
    expect(resolveTakeoffRefs(RECORDS, { conditionIds: ['slab'] })).toMatchObject({
      refusal: expect.stringContaining('2 conditions are named "slab"'),
    })
  })
})

describe('conditionMessageInToolTerms', () => {
  it('names a measurement type and folder of a validator message as the tools do', () => {
    expect(
      conditionMessageInToolTerms(
        RECORDS,
        'Measurement type 3 of kind measure-polylength saves no depthMm.',
      ),
    ).toBe('The Linear condition "8" Wall" takes no depthMm; leave it out.')
    expect(
      conditionMessageInToolTerms(
        RECORDS,
        'Measurement type 9 repeats the measure-area type name "Slab".',
      ),
    ).toBe('The new condition repeats the Area condition name "Slab".')
    expect(conditionMessageInToolTerms(RECORDS, 'Takeoff family 2 needs a name.')).toBe(
      'The family "Decks › PT" needs a name.',
    )
    expect(conditionMessageInToolTerms(RECORDS, 'Only measure-area takes holes.')).toBe(
      'Only measure-area takes holes.',
    )
  })
})

// ── Through the tools ────────────────────────────────────────────────────────────────────────

let history: PdfHistory
const cleanups: (() => void)[] = []

beforeEach(() => {
  history = new PdfHistory(markupHistory().document)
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

type Answer = Record<string, any>

async function call(name: string, input?: unknown): Promise<Answer> {
  const result = await runAgentTool(name, input)
  if (!result.ok) throw new Error(`${name} refused: ${result.reason}`)
  return result.value as Answer
}

async function refusal(name: string, input?: unknown): Promise<string> {
  const result = await runAgentTool(name, input)
  if (result.ok) throw new Error(`${name} was not refused`)
  return result.reason
}

const square = (x: number) => [
  { x, y: 100 },
  { x: x + 50, y: 100 },
  { x: x + 50, y: 150 },
  { x, y: 150 },
]

const typeOf = (markupId: string) =>
  (history.document.records.markups.find((markup) => markup.id === markupId) as { typeId?: string })
    ?.typeId

describe('the PDF tools take conditions, folders and families by name', () => {
  it('draws, assigns and filters on a condition named, by its old typeId too', async () => {
    const { folderId } = await call('manage_takeoff_folders', { action: 'create', name: 'Decks' })
    const slab = (await call('create_condition', { kind: 'area', name: 'Slab', folderId: 'decks' }))
      .condition
    expect(slab.folder).toMatchObject({ id: folderId })
    const other = (await call('create_condition', { kind: 'area', name: 'Topping' })).condition.id

    const drawn = await call('create_measurement', {
      kind: 'measure-area',
      pageId: 'page-1',
      conditionId: 'Decks › Slab',
      points: square(0),
    })
    expect(typeOf(drawn.id)).toBe(slab.id)
    // AT2: the old name for one release.
    const old = await call('create_measurement', {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId: 'slab',
      points: square(100),
    })
    expect(typeOf(old.id)).toBe(slab.id)

    await call('assign_condition', { ids: [old.id], conditionId: 'topping' })
    expect(typeOf(old.id)).toBe(other)

    const listed = await call('get_measurements', { where: { folderId: 'Decks' } })
    expect(JSON.stringify(listed)).toContain(drawn.id)
    expect(await refusal('list_conditions', { folderId: 'Nope' })).toMatch(
      /^There is no family "Nope"/,
    )
  })

  it('creates a condition and draws on it by name in one batch', async () => {
    const batch = await call('apply_batch', {
      operations: [
        { tool: 'create_condition', input: { kind: 'area', name: 'Mat' } },
        {
          tool: 'create_measurement',
          input: { kind: 'measure-area', pageId: 'page-1', conditionId: 'Mat', points: square(0) },
        },
      ],
    })
    const mat = history.document.records.measurementTypes.find((type) => type.name === 'Mat')!
    expect(typeOf(batch.results[1].id)).toBe(mat.id)
  })

  it('refuses a condition named twice with the candidates, and an unknown one in tool terms', async () => {
    await call('create_condition', { kind: 'area', name: 'Slab' })
    await call('create_condition', { kind: 'linear', name: 'Slab' })
    expect(await refusal('edit_condition', { conditionId: 'Slab', name: 'Slab 2' })).toMatch(
      /^2 conditions are named "Slab": "Slab" \(Area, .*\), "Slab" \(Linear, .*\)\./,
    )
    // create_measurement's kind picks one.
    const drawn = await call('create_measurement', {
      kind: 'measure-polylength',
      pageId: 'page-1',
      conditionId: 'Slab',
      points: square(0).slice(0, 2),
    })
    const linear = history.document.records.measurementTypes.find(
      (type) => type.name === 'Slab' && type.kind === 'measure-polylength',
    )!
    expect(typeOf(drawn.id)).toBe(linear.id)
    expect(await refusal('delete_condition', { conditionId: 'Nope' })).toMatch(
      /^There is no condition "Nope"/,
    )
  })

  it('moves conditions and folders by conditionIds and folderIds, the old mixed ids too', async () => {
    const { folderId: decks } = await call('manage_takeoff_folders', {
      action: 'create',
      name: 'Decks',
    })
    const { folderId: pt } = await call('manage_takeoff_folders', { action: 'create', name: 'PT' })
    const slab = (await call('create_condition', { kind: 'area', name: 'Slab' })).condition.id
    await call('manage_takeoff_folders', {
      action: 'move',
      conditionIds: ['Slab'],
      folderIds: ['PT'],
      parentId: 'Decks',
    })
    const records = () => history.document.records
    expect(records().measurementTypes.find((type) => type.id === slab)?.folderId).toBe(decks)
    expect(records().takeoffFolders.find((entry) => entry.id === pt)?.parentId).toBe(decks)
    // AT2: `ids` still moves both kinds for one release.
    await call('manage_takeoff_folders', { action: 'move', ids: ['Decks › PT', 'slab'] })
    expect(records().takeoffFolders.find((entry) => entry.id === pt)?.parentId ?? null).toBeNull()
    expect(
      await refusal('manage_takeoff_folders', { action: 'rename', folderId: 'Nope', name: 'X' }),
    ).toMatch(/^There is no family "Nope"/)
  })

  it('adds family sizes to a family named by its path', async () => {
    const { folderId } = await call('manage_takeoff_folders', {
      action: 'create',
      name: 'Footings',
    })
    const sizes = await call('add_family_sizes', {
      familyId: 'footings',
      kind: 'count',
      sizes: [{ name: 'F1', sidesMm: [600, 600] }],
    })
    expect(sizes.conditions).toHaveLength(1)
    const f1 = history.document.records.measurementTypes.find((type) => type.name === 'F1')
    expect(f1?.folderId).toBe(folderId)
  })
})
