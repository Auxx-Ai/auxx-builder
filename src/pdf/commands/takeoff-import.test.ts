import { conditionSizes } from '../model/measurement-type'
import { describe, expect, it } from 'vitest'
import { conditionSetErrors, conditionSetOf, hasOwnConditions } from '../model/takeoff-set'
import { takeoffTreeRows } from '../model/takeoff-tree'
import {
  readToolsFile,
  TOOLS_FILE_REFUSALS,
  PDF_TOOLS_FILE_VERSION,
  writeToolsFile,
} from '../tool-chest/file'
import { emptyToolChest, parseToolChest, PDF_TOOL_CHEST_VERSION } from '../tool-chest/model'
import { type PdfHistory, runPdfCommand } from './history'
import { addConditionMutation, addTakeoffFolderMutation } from './takeoff'
import {
  conditionImportClashes,
  conditionImportSummary,
  type ConditionImportResult,
  importConditionsMutation,
  TAKEOFF_IMPORT_MESSAGES,
} from './takeoff-import'
import { markupHistory, T0, testId } from './test-fixtures'

const opts = { newId: testId, now: T0 }
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  return result.status === 'committed'
    ? null
    : result.status === 'rejected'
      ? result.errors[0]
      : result.status
}
const tree = (history: PdfHistory) =>
  takeoffTreeRows(history.document.records)
    .filter((row) => row.kind === 'folder' || !row.type.id.startsWith('default-'))
    .map((row) => `${'  '.repeat(row.depth)}${row.name}`)

/** A source PDF: Concrete › Slabs › 4″ slab, Concrete › Footing; top-level Doors (count). */
function source(): PdfHistory {
  const history = markupHistory()
  let concrete = ''
  let slabs = ''
  run(
    history,
    addTakeoffFolderMutation('Concrete', null, { ...opts, onAdded: (id) => (concrete = id) }),
  )
  run(
    history,
    addTakeoffFolderMutation('Slabs', concrete, { ...opts, onAdded: (id) => (slabs = id) }),
  )
  run(
    history,
    addConditionMutation(
      {
        kind: 'measure-area',
        name: '4″ slab',
        folderId: slabs,
        values: { quantities: { depthMm: 101.6 } },
      },
      opts,
    ),
  )
  run(
    history,
    addConditionMutation({ kind: 'measure-polylength', name: 'Footing', folderId: concrete }, opts),
  )
  run(history, addConditionMutation({ kind: 'measure-count', name: 'Doors', folderId: null }, opts))
  return history
}

describe('condition sets', () => {
  it('takes all folders and conditions, or one folder with what it holds, without Defaults', () => {
    const records = source().document.records
    const all = conditionSetOf(records)
    expect(all.folders.map((f) => f.name)).toEqual(['Concrete', 'Slabs'])
    expect(all.conditions.map((c) => c.name)).toEqual(['4″ slab', 'Footing', 'Doors'])
    expect(conditionSetErrors(all)).toEqual([])
    const concrete = records.takeoffFolders.find((f) => f.name === 'Concrete')!
    const slabs = records.takeoffFolders.find((f) => f.name === 'Slabs')!
    const one = conditionSetOf(records, slabs.id)
    expect(one.folders).toEqual([{ ...slabs, parentId: null, order: 0 }])
    expect(one.conditions.map((c) => c.name)).toEqual(['4″ slab'])
    expect(conditionSetOf(records, concrete.id).conditions.map((c) => c.name)).toEqual([
      '4″ slab',
      'Footing',
    ])
    expect(hasOwnConditions(records)).toBe(true)
    expect(hasOwnConditions(markupHistory().document.records)).toBe(false)
  })

  it('refuses a set with a Default condition or a folder it does not hold', () => {
    const records = source().document.records
    const set = conditionSetOf(records)
    const defaults = records.measurementTypes.filter((t) => t.id === 'default-measure-area')
    expect(
      conditionSetErrors({ ...set, conditions: [...set.conditions, ...defaults] }),
    ).not.toEqual([])
    expect(conditionSetErrors({ ...set, folders: [] })).not.toEqual([])
  })
})

describe('importConditionsMutation', () => {
  it('merges folders by name, adds conditions with new ids, and is one undo step', () => {
    const set = conditionSetOf(source().document.records)
    const target = markupHistory()
    run(target, addTakeoffFolderMutation('Concrete', null, opts))
    let result: ConditionImportResult | null = null
    expect(
      run(
        target,
        importConditionsMutation(set, {}, 'skip', { ...opts, onResult: (r) => (result = r) }),
      ),
    ).toBeNull()
    expect(tree(target)).toEqual(['Concrete', '  Slabs', '    4″ slab', '  Footing', 'Doors'])
    expect(result).toEqual({ conditions: 3, folders: 1, skipped: 0, renamed: 0 })
    const slab = target.document.records.measurementTypes.find((t) => t.name === '4″ slab')!
    expect(set.conditions.some((c) => c.id === slab.id)).toBe(false)
    expect(conditionSizes(slab).depthMm).toBe(101.6)
    expect(conditionImportSummary(result!)).toBe('Imported 3 conditions in 1 new family.')
    target.undo()
    expect(tree(target)).toEqual(['Concrete'])
  })

  it('skips or renames a condition whose name the PDF uses', () => {
    const set = conditionSetOf(source().document.records)
    const skip = markupHistory()
    run(skip, addConditionMutation({ kind: 'measure-count', name: 'doors', folderId: null }, opts))
    expect(conditionImportClashes(skip.document.records, set)).toBe(1)
    let result: ConditionImportResult | null = null
    run(skip, importConditionsMutation(set, {}, 'skip', { ...opts, onResult: (r) => (result = r) }))
    expect(result).toMatchObject({ conditions: 2, skipped: 1 })
    expect(tree(skip)).toContain('doors')
    expect(tree(skip)).not.toContain('Doors')

    const rename = markupHistory()
    run(
      rename,
      addConditionMutation({ kind: 'measure-count', name: 'Doors', folderId: null }, opts),
    )
    run(rename, importConditionsMutation(set, {}, 'rename', opts))
    expect(tree(rename)).toContain('Doors (2)')
    // Importing everything again: every name renamed once more.
    run(rename, importConditionsMutation(set, {}, 'rename', opts))
    expect(tree(rename)).toContain('Doors (3)')
    expect(tree(rename)).toContain('    4″ slab (2)')
  })

  it('takes only what is chosen, with the folders above it', () => {
    const set = conditionSetOf(source().document.records)
    const slab = set.conditions.find((c) => c.name === '4″ slab')!
    const target = markupHistory()
    run(
      target,
      importConditionsMutation(
        set,
        { conditionIds: new Set([slab.id]), folderIds: new Set() },
        'skip',
        opts,
      ),
    )
    expect(tree(target)).toEqual(['Concrete', '  Slabs', '    4″ slab'])
    expect(
      run(
        target,
        importConditionsMutation(
          set,
          { conditionIds: new Set(), folderIds: new Set() },
          'skip',
          opts,
        ),
      ),
    ).toBe(TAKEOFF_IMPORT_MESSAGES.nothingChosen)
    expect(
      run(
        target,
        importConditionsMutation(
          set,
          { conditionIds: new Set([slab.id]), folderIds: new Set() },
          'skip',
          opts,
        ),
      ),
    ).toBe(TAKEOFF_IMPORT_MESSAGES.nothingNew)
  })
})

describe('condition templates after the move to the library (TPL-1)', () => {
  it('reads a chest without its condition templates; they no longer refuse it', () => {
    expect(parseToolChest({ version: PDF_TOOL_CHEST_VERSION, sets: [] })).toEqual(emptyToolChest())
    expect(
      parseToolChest({
        version: PDF_TOOL_CHEST_VERSION,
        sets: [],
        conditionTemplates: [
          { id: 't', name: 'x', folders: [], conditions: [{ kind: 'measure-angle' }] },
        ],
      }),
    ).toEqual(emptyToolChest())
  })

  it('writes and reads .auxxtools at the current version only', async () => {
    const sets = [{ id: 's', name: 'S', tools: [] }]
    const text = await writeToolsFile(sets, async () => null)
    const file = JSON.parse(text)
    expect(file).toEqual({
      format: 'auxx-pdf-tools',
      version: PDF_TOOLS_FILE_VERSION,
      sets,
      assets: [],
    })
    expect(await readToolsFile(text)).toEqual({ sets, assets: [] })
    expect(await readToolsFile(JSON.stringify({ ...file, sets: [] }))).toEqual({
      refusal: TOOLS_FILE_REFUSALS.empty,
    })
    expect(
      await readToolsFile(JSON.stringify({ ...file, version: PDF_TOOLS_FILE_VERSION + 1 })),
    ).toEqual({ refusal: TOOLS_FILE_REFUSALS.version })
    expect(
      await readToolsFile(JSON.stringify({ ...file, version: PDF_TOOLS_FILE_VERSION - 1 })),
    ).toEqual({ refusal: TOOLS_FILE_REFUSALS.older })
    expect(
      await readToolsFile(
        JSON.stringify({ ...file, sets: [{ id: 's', name: 'S', tools: 'none' }] }),
      ),
    ).toEqual({ refusal: TOOLS_FILE_REFUSALS.invalid })
  })
})
