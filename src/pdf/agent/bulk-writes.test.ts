/**
 * Bulk writes of the PDF agent, through the registry as every transport calls them: named
 * references in `apply_batch` (`as`, `"$name"`, `named`), `items` on `create_measurement`, `where`
 * filters on the markup reads and edits with the dry run's key, the batch's bounds, and
 * `operationsFile` refused outside the in-app agent.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import { MAX_BATCH_MEASUREMENT_ITEMS, OPERATIONS_FILE_REFUSAL } from './batch'
import { createPdfAgentHost } from './host'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'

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

/** A square Area outline of `size` points at (x, y). */
const square = (x: number, y = 100, size = 50) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

const slab = { kind: 'area', name: 'Slab on grade' }
const markups = () => history.document.records.markups

describe('apply_batch named references (AS-4)', () => {
  it('creates a condition and its measurements in one step, naming both', async () => {
    const done = await call('apply_batch', {
      label: 'Slab takeoff',
      operations: [
        { tool: 'create_condition', as: 'slabType', input: slab },
        {
          tool: 'create_measurement',
          as: 'slabs',
          input: {
            kind: 'measure-area',
            typeId: '$slabType',
            pageId: 'page-1',
            items: [{ points: square(0) }, { points: square(100) }, { points: square(200) }],
          },
        },
        { tool: 'assign_condition', input: { ids: ['$slabs'], conditionId: '$slabType' } },
      ],
    })
    const typeId = done.named.slabType
    expect(typeof typeId).toBe('string')
    expect(done.named.slabs).toHaveLength(3)
    expect(done.results[1].ids).toEqual(done.named.slabs)
    expect(done.results[2].measurements).toHaveLength(3)
    expect(markups().every((markup) => 'typeId' in markup && markup.typeId === typeId)).toBe(true)
    expect(history.undoLabel).toMatch(/^Agent: .*Slab takeoff/)
    await call('undo')
    expect(markups()).toHaveLength(0)
    expect(history.document.records.measurementTypes.some((type) => type.id === typeId)).toBe(false)
  })

  it('names every id of a list, and resolves names in a dry run without committing', async () => {
    const before = history.document
    const dry = await call('apply_batch', {
      dryRun: true,
      operations: [
        { tool: 'create_condition', as: 'slabType', input: slab },
        {
          tool: 'create_measurement',
          as: 'slab',
          input: { kind: 'measure-area', typeId: '$slabType', pageId: 'page-1', points: square(0) },
        },
      ],
    })
    expect(dry.dryRun).toBe(true)
    expect(typeof dry.named.slab).toBe('string')
    expect(history.document.revisionId).toBe(before.revisionId)
    expect(markups()).toHaveLength(0)
    expect(history.canUndo).toBe(false)
  })

  it('refuses a name used before it is given, never given, or given twice; nothing changes', async () => {
    const measure = (typeId: string) => ({
      tool: 'create_measurement',
      input: { kind: 'measure-area', typeId, pageId: 'page-1', points: square(0) },
    })
    expect(
      await refusal('apply_batch', {
        operations: [
          measure('$slabType'),
          { tool: 'create_condition', as: 'slabType', input: slab },
        ],
      }),
    ).toMatch(
      /^Operation 0 \(create_measurement\): "\$slabType" is named by operation 1, which runs after it/,
    )
    expect(await refusal('apply_batch', { operations: [measure('$nothing')] })).toMatch(
      /"\$nothing" names no operation/,
    )
    expect(
      await refusal('apply_batch', {
        operations: [
          { tool: 'create_condition', as: 'a', input: slab },
          { tool: 'create_condition', as: 'a', input: { kind: 'area', name: 'Other' } },
        ],
      }),
    ).toMatch(/^Operation 1 \(create_condition\): as "a" is operation 0's already/)
    expect(markups()).toHaveLength(0)
  })

  it('leaves the PDF unchanged when an operation after a named one is refused', async () => {
    const types = history.document.records.measurementTypes.length
    const reason = await refusal('apply_batch', {
      operations: [
        { tool: 'create_condition', as: 'slabType', input: slab },
        {
          tool: 'create_measurement',
          input: { kind: 'measure-area', typeId: '$slabType', pageId: 'page-9', points: square(0) },
        },
      ],
    })
    expect(reason).toMatch(
      /^Operation 1 \(create_measurement\): There is no page or sheet "page-9"/,
    )
    expect(history.document.records.measurementTypes).toHaveLength(types)
    expect(markups()).toHaveLength(0)
  })

  it('refuses a name of several records in a field of one id', async () => {
    const reason = await refusal('apply_batch', {
      operations: [
        {
          tool: 'create_measurement',
          as: 'two',
          input: {
            kind: 'measure-area',
            pageId: 'page-1',
            items: [{ points: square(0) }, { points: square(100) }],
          },
        },
        { tool: 'set_markup_properties', input: { ids: ['$two'], subject: 'Pour 1' } },
        { tool: 'create_condition', as: 'c', input: slab },
        { tool: 'assign_condition', input: { ids: ['$two'], conditionId: '$two' } },
      ],
    })
    expect(reason).toMatch(/^Operation 3 \(assign_condition\): "\$two" names 2 records/)
    expect(markups()).toHaveLength(0)
  })

  it('refuses an operation that creates nothing to name', async () => {
    const reason = await refusal('apply_batch', {
      operations: [
        {
          tool: 'create_measurement',
          as: 'slab',
          input: { kind: 'measure-area', pageId: 'page-1', points: square(0) },
        },
        {
          tool: 'set_markup_properties',
          as: 'edited',
          input: { ids: ['$slab'], subject: 'Pour 1' },
        },
      ],
    })
    expect(reason).toMatch(
      /^Operation 1 \(set_markup_properties\): It creates nothing for as "edited"/,
    )
    expect(markups()).toHaveLength(0)
  })

  it('bounds a batch by measurement items', async () => {
    const per = 500
    const operations = Array.from(
      { length: Math.ceil((MAX_BATCH_MEASUREMENT_ITEMS + 1) / per) },
      () => ({
        tool: 'create_measurement',
        input: {
          kind: 'measure-count',
          pageId: 'page-1',
          items: Array.from({ length: per }, () => ({ points: [{ x: 10, y: 10 }] })),
        },
      }),
    )
    expect(await refusal('apply_batch', { operations })).toMatch(/more than one batch makes/)
  })

  it('refuses operationsFile here: the in-app agent serves it', async () => {
    expect(await refusal('apply_batch', { operationsFile: '/tmp/ops.jsonl' })).toBe(
      OPERATIONS_FILE_REFUSAL,
    )
    expect(
      await refusal('apply_batch', {
        operationsFile: '/tmp/ops.jsonl',
        operations: [{ tool: 'create_condition', input: slab }],
      }),
    ).toMatch(/not both/)
  })
})

describe('create_measurement items (AS-4)', () => {
  it('makes one measurement per item in one step, with the call’s defaults', async () => {
    const done = await call('create_measurement', {
      kind: 'measure-area',
      pageId: 'page-1',
      heightMm: 3000,
      items: [
        { points: square(0) },
        { points: square(100), pageId: 'page-2', heightMm: 2500 },
        { points: square(200), label: 'Pour 3' },
      ],
    })
    expect(done.ids).toHaveLength(3)
    expect(done.measurements.map((item: Answer) => item.id)).toEqual(done.ids)
    const made = done.ids.map((id: string) => markups().find((markup) => markup.id === id)!)
    expect(made.map((markup: Answer) => markup.pageId)).toEqual(['page-1', 'page-2', 'page-1'])
    expect(history.undoLabel).toMatch(/^Agent: .*\b3\b/)
  })

  it('refuses points with items, a field that is per item, and names a bad item', async () => {
    expect(
      await refusal('create_measurement', {
        kind: 'measure-area',
        pageId: 'page-1',
        points: square(0),
        items: [{ points: square(0) }],
      }),
    ).toMatch(/not both/)
    expect(
      await refusal('create_measurement', {
        kind: 'measure-area',
        pageId: 'page-1',
        holes: [square(10, 110, 5)],
        items: [{ points: square(0) }],
      }),
    ).toMatch(/give holes per item/)
    expect(
      await refusal('create_measurement', {
        kind: 'measure-length',
        pageId: 'page-1',
        items: [
          {
            points: [
              { x: 0, y: 0 },
              { x: 9, y: 0 },
            ],
          },
          { points: [{ x: 0, y: 0 }] },
        ],
      }),
    ).toMatch(/^Item 1: A length needs exactly two points/)
    expect(markups()).toHaveLength(0)
  })

  it('keeps the single form as it was', async () => {
    const done = await call('create_measurement', {
      kind: 'measure-area',
      pageId: 'page-1',
      points: square(0),
    })
    expect(typeof done.id).toBe('string')
    expect(done.ids).toBeUndefined()
  })
})

describe('where filters (AS-4)', () => {
  /** Two slab Areas on page 1, one on page 2, one Area on the kind's Default, one line. */
  async function takeoff() {
    const { condition } = await call('create_condition', slab)
    const { condition: other } = await call('create_condition', { kind: 'area', name: 'Topping' })
    const { ids: slabs } = await call('create_measurement', {
      kind: 'measure-area',
      typeId: condition.id,
      pageId: 'page-1',
      items: [
        { points: square(0) },
        { points: square(100) },
        { points: square(0), pageId: 'page-2' },
      ],
    })
    const { id: loose } = await call('create_measurement', {
      kind: 'measure-area',
      pageId: 'page-1',
      points: square(200),
    })
    await call('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 400, y: 400, width: 20, height: 20 },
    })
    return { slabType: condition.id as string, other: other.id as string, slabs, loose }
  }

  it('narrows list_markups and get_measurements', async () => {
    const { slabs, loose } = await takeoff()
    const byCondition = await call('list_markups', { where: { conditionId: 'slab on grade' } })
    expect(byCondition.total).toBe(3)
    const onPage = await call('get_measurements', {
      where: { conditionId: 'Slab on grade', pageIds: ['page-1'] },
    })
    expect(onPage.measurements.map((row: Answer) => row.id)).toEqual(slabs.slice(0, 2))
    const unassigned = await call('get_measurements', { where: { noCondition: true } })
    expect(unassigned.measurements.map((row: Answer) => row.id)).toEqual([loose])
    expect(await refusal('list_markups', { where: { conditionId: 'Nope' } })).toMatch(
      /There is no condition "Nope"/,
    )
    expect(await refusal('list_markups', { where: {} })).toMatch(/at least one where field/)
  })

  it('assigns, edits and deletes by filter, answering the matched count', async () => {
    const { slabType, other, slabs, loose } = await takeoff()
    const assigned = await call('assign_condition', {
      where: { noCondition: true },
      conditionId: slabType,
    })
    expect(assigned.where.matched).toBe(1)
    expect(assigned.measurements[0].id).toBe(loose)
    const moved = await call('assign_condition', {
      where: { conditionId: slabType, pageIds: ['page-2'] },
      conditionId: other,
    })
    expect(moved.where.matched).toBe(1)
    expect(moved.measurements[0].typeId).toBe(other)
    const edited = await call('set_markup_properties', {
      where: { conditionId: slabType },
      subject: 'Pour 1',
    })
    expect(edited.where.matched).toBe(3)
    const deleted = await call('delete_markups', { where: { conditionId: slabType } })
    expect(deleted.where.matched).toBe(3)
    expect(markups().map((markup) => markup.id)).not.toContain(slabs[0])
    const none = await call('delete_markups', { where: { conditionId: slabType } })
    expect(none).toMatchObject({ changed: false, where: { matched: 0 } })
    expect(
      await refusal('delete_markups', { ids: [slabs[1]], where: { noCondition: true } }),
    ).toMatch(/ids or where, not both/)
    expect(await refusal('delete_markups', {})).toMatch(/Give ids, or a where filter/)
  })

  it('applies a dry run’s set by its key, and refuses as stale once the set changed', async () => {
    const { slabType } = await takeoff()
    const dry = await call('delete_markups', { where: { conditionId: slabType }, dryRun: true })
    expect(dry.where.matched).toBe(3)
    expect(markups()).toHaveLength(5)
    // Another slab is drawn between the dry run and the apply.
    await call('create_measurement', {
      kind: 'measure-area',
      typeId: slabType,
      pageId: 'page-1',
      points: square(300),
    })
    expect(
      await refusal('delete_markups', {
        where: { conditionId: slabType },
        whereKey: dry.where.key,
      }),
    ).toMatch(/now matches a different set \(4 markups/)
    expect(markups()).toHaveLength(6)
    const again = await call('delete_markups', { where: { conditionId: slabType }, dryRun: true })
    const done = await call('delete_markups', {
      where: { conditionId: slabType },
      whereKey: again.where.key,
    })
    expect(done.where).toEqual(again.where)
    expect(markups()).toHaveLength(2)
  })

  it('filters by field value and zone', async () => {
    const { slabs } = await takeoff()
    await call('manage_takeoff_fields', { action: 'add_field', name: 'Pour', kind: 'choice' })
    await call('edit_zones', {
      action: 'create_zone',
      pageId: 'page-1',
      fields: { Pour: 'P1' },
      outline: square(-10, 90, 70),
      color: '#1971c2',
    })
    const inZone = await call('list_markups', { where: { zone: 'P1' } })
    expect(inZone.markups.map((row: Answer) => row.id)).toEqual([slabs[0]])
    const inValue = await call('get_measurements', {
      where: { field: { fieldId: 'Pour', value: 'P1' } },
    })
    expect(inValue.measurements.map((row: Answer) => row.id)).toEqual([slabs[0]])
    expect(await refusal('list_markups', { where: { zone: 'P9' } })).toMatch(/no zone "P9"/)
  })

  it('filters inside a batch against what the operations before made', async () => {
    const done = await call('apply_batch', {
      operations: [
        { tool: 'create_condition', as: 'slabType', input: slab },
        {
          tool: 'create_measurement',
          input: {
            kind: 'measure-area',
            pageId: 'page-1',
            items: [{ points: square(0) }, { points: square(100) }],
          },
        },
        {
          tool: 'assign_condition',
          input: { where: { noCondition: true }, conditionId: '$slabType' },
        },
      ],
    })
    expect(done.results[2].where.matched).toBe(2)
    expect(
      markups().every((markup) => 'typeId' in markup && markup.typeId === done.named.slabType),
    ).toBe(true)
  })
})
