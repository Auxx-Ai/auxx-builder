import { beforeEach, describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { insertPagesMutation } from '../commands/pages'
import { addFieldMutation } from '../commands/field-list'
import { markupHistory, T1, testLine, testZone } from '../commands/test-fixtures'
import { builtInSizeFields } from '../model/built-in-fields'
import { isZoneMarkup } from '../model/zone'
import type { ClipboardStorage } from './clipboard'
import {
  PDF_PAGE_CLIPBOARD_KEY,
  pageClipboard,
  parsePageClipboard,
  pastedPagesRequest,
  readPageClipboard,
  resetPageClipboardMemory,
  writePageClipboard,
} from './page-clipboard'

const memoryStorage = (): ClipboardStorage & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
}

beforeEach(() => resetPageClipboardMemory())

describe('page clipboard', () => {
  it('copies pages in page order with their source file, labels and markups', () => {
    const line = { ...testLine('a'), pageId: 'page-2' }
    const document = markupHistory([testLine('b'), line]).document
    const clipboard = pageClipboard(document, ['page-2'])!
    expect(clipboard.assetId).toBe(document.source.assetId)
    expect(clipboard.pages).toEqual([{ id: 'page-2', sourceIndex: 1, label: '2' }])
    expect(clipboard.markups.map((markup) => markup.id)).toEqual(['a'])
    expect(pageClipboard(document, ['nope'])).toBeNull()
  })

  it('writes to storage and reads it back, else memory; refuses other shapes', () => {
    const storage = memoryStorage()
    const clipboard = pageClipboard(markupHistory().document, ['page-1', 'page-2'])!
    writePageClipboard(clipboard, storage)
    expect(JSON.parse(storage.map.get(PDF_PAGE_CLIPBOARD_KEY)!)).toEqual(clipboard)
    expect(readPageClipboard(storage)).toEqual(clipboard)
    expect(readPageClipboard(null)).toEqual(clipboard)
    expect(parsePageClipboard({ ...clipboard, pages: [] })).toBeNull()
    expect(parsePageClipboard({ ...clipboard, version: 4 })).toBeNull()
  })

  it('pastes copies with the labels kept and the markups moved to the new pages', () => {
    const source = markupHistory([{ ...testLine('a'), pageId: 'page-2' }]).document
    const clipboard = pageClipboard(source, ['page-2'])!
    // Copied from a document with a status and layer the target does not have.
    Object.assign(clipboard.markups[0], { statusId: 'gone', layerId: 'gone' })
    const target = markupHistory().document
    const request = pastedPagesRequest(target, clipboard, 'self', { now: T1, newId: () => 'm2' })
    expect(request.additions).toEqual([{ kind: 'copy', from: 'self', sourceIndex: 1 }])
    expect(request.labels).toEqual(['2'])
    const markups = request.markups(['new-page'])
    expect(markups).toHaveLength(1)
    expect(markups[0]).toMatchObject({
      id: 'm2',
      pageId: 'new-page',
      statusId: 'none',
      layerId: 'markups',
    })
  })

  it("carries the pages' zone markups into the field of the same name, else a copy (A7, F12)", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]
    const source = structuredClone(markupHistory().document)
    source.records.markups = [
      testZone({ id: 'z1', setId: 'phases', pageId: 'page-2', name: 'Bay 1', outline: square }),
      testZone({ id: 'z2', setId: 'floors', pageId: 'page-2', name: 'L1', outline: square }),
      testZone({ id: 'z3', setId: 'phases', pageId: 'page-1', name: 'Bay 2', outline: square }),
    ]
    source.records.fields = [
      {
        id: 'phases',
        name: 'Phases',
        kind: 'choice',
        order: 0,
        choices: [
          { id: 'b1', name: 'Bay 1' },
          { id: 'b2', name: 'Bay 2' },
        ],
      },
      {
        id: 'floors',
        name: 'Floors',
        kind: 'choice',
        order: 1,
        choices: [{ id: 'l1', name: 'L1' }],
      },
    ]
    const clipboard = pageClipboard(source, ['page-2'])!
    expect(clipboard.markups.map((markup) => markup.id)).toEqual(['z1', 'z2'])
    expect(clipboard.fields?.map((field) => field.id)).toEqual(['phases', 'floors'])
    expect(pageClipboard(markupHistory().document, ['page-2'])).not.toHaveProperty('fields')
    // Another document with a "phases" field of its own (another id) and no Floors.
    const history = markupHistory()
    runPdfCommand(
      history,
      addFieldMutation({ id: 'mine', name: 'PHASES', kind: 'choice', choices: [] }),
    )
    const target = history.document
    let n = 0
    const request = pastedPagesRequest(target, clipboard, 'self', { newId: () => `id-${++n}` })
    const result = runPdfCommand(
      history,
      insertPagesMutation({
        previousAssetId: target.source.assetId,
        source: { ...target.source, pageCount: 3 },
        index: 2,
        pages: [{ ...target.pages[1], id: 'new-page', label: '3', sourceIndex: 2 }],
        markups: request.markups(['new-page']),
        fields: request.fields,
      }),
    )
    expect(result.status).toBe('committed')
    const after = history.document
    // Beside the built-in size fields a new document starts with (`builtInSizeFields`).
    const builtIn = new Set(builtInSizeFields().map((field) => field.id))
    expect(
      (after.records.fields ?? []).filter((field) => !builtIn.has(field.id)).map((f) => f.name),
    ).toEqual(['PHASES', 'Floors'])
    const zones = after.records.markups.filter(isZoneMarkup)
    expect(zones.map((zone) => [zone.pageId, zone.zoneFields, zone.layerId])).toEqual([
      ['new-page', { mine: 'Bay 1' }, 'markups'],
      ['new-page', { floors: 'L1' }, 'markups'],
    ])
  })
})
