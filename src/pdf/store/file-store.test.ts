/**
 * The file store: the view is the document, `applyView` today's commit, content the one reader
 * keyed by the drawing asset, references and revisions the file's pages, cascades today's commands.
 */
import { describe, expect, it } from 'vitest'
import { builtInSizeFields } from '../model/built-in-fields'
import type { PdfReader } from '../../integrations/pdf'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { pdfDrawingKey } from '../import/drawing-copy'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import { sheetStoreFor } from './factory'
import { fileSheetQuery } from './file-query'
import {
  cascadeRefusal,
  createFileSheetStore,
  FILE_STORE_CAPABILITIES,
  fileKeyOf,
  filePageContentOf,
  NO_PAGE_CONTENT,
  STALE_VIEW_MESSAGE,
} from './file-store'
import { storeFixture, textReader } from './test-fixtures'

function fileStore(document: PdfDocument, reader: PdfReader | null = textReader(['a', 'b'])) {
  const history = new PdfHistory(document)
  const store = createFileSheetStore({
    document: () => history.currentDocument,
    reader: () => reader,
    run: (mutate, options) => runPdfCommand(history, mutate, options),
  })
  return { history, store, reader }
}

describe('the file store: the view', () => {
  it('is the document itself, whatever pages are asked', () => {
    const { document } = storeFixture()
    const { store, history } = fileStore(document)
    expect(store.mode).toBe('file')
    expect(store.capabilities).toBe(FILE_STORE_CAPABILITIES)
    expect(store.viewOf()).toBe(history.currentDocument)
    expect(store.viewOf([{ documentId: document.documentId, pageId: 'page-2' }])).toBe(
      history.currentDocument,
    )
  })

  it('applyView commits the edited view as one undo step', () => {
    const { document } = storeFixture()
    const { store, history } = fileStore(document)
    const before = store.viewOf()
    const after = clonePdfDocument(before)
    after.records.markups = after.records.markups.filter((markup) => markup.kind !== 'zone')
    after.name = 'Renamed'
    const result = store.applyView(before, after)
    expect(result.status).toBe('committed')
    expect(history.currentDocument.records.markups.some((markup) => markup.kind === 'zone')).toBe(
      false,
    )
    expect(history.currentDocument.name).toBe('Renamed')
    expect(history.currentDocument.revisionId).not.toBe(before.revisionId)
    expect(history.undo()).not.toBeNull()
    expect(history.currentDocument.records.markups).toHaveLength(before.records.markups.length)
  })

  it('applyView refuses a view of an earlier revision', () => {
    const { document } = storeFixture()
    const { store } = fileStore(document)
    const before = store.viewOf()
    const renamed = clonePdfDocument(before)
    renamed.name = 'First'
    expect(store.applyView(before, renamed).status).toBe('committed')
    const late = clonePdfDocument(before)
    late.name = 'Second'
    const result = store.applyView(before, late)
    expect(result).toEqual({ status: 'rejected', errors: [STALE_VIEW_MESSAGE] })
  })

  it('checkView refuses only an invalid document (SG-13)', () => {
    const { document } = storeFixture()
    const { store } = fileStore(document)
    const before = store.viewOf()
    const relabel = clonePdfDocument(before)
    relabel.pages[0].label = 'X'
    expect(store.checkView?.(before, relabel)).toBeNull()
    const broken = clonePdfDocument(before)
    broken.records.markups.push({ ...broken.records.markups[0]!, pageId: 'nowhere' })
    expect(store.checkView?.(before, broken)).toEqual(expect.any(String))
    expect(store.viewOf()).toBe(before)
  })

  it('has no register of its own (SG-14)', () => {
    const { document } = storeFixture()
    expect(fileStore(document).store.register?.()).toBeNull()
  })

  it('has nothing to load and nothing out of reach (SG-16)', async () => {
    const { document } = storeFixture()
    const { store } = fileStore(document)
    await expect(
      store.ensureLoaded([{ documentId: document.documentId, pageId: 'page-2' }]),
    ).resolves.toBeUndefined()
    expect(store.unloadedReach((candidate) => void (candidate.name = 'Run'))).toEqual([])
    const kinds = store.query.indexRecords({ pageIds: ['page-2'] })
    expect(kinds.map((markup) => markup.id)).toEqual(
      document.records.markups.filter((markup) => markup.pageId === 'page-2').map((m) => m.id),
    )
  })

  it('runs commands and answers queries at the current revision', () => {
    const { document } = storeFixture()
    const { store, history, reader } = fileStore(document)
    const query = store.query
    expect(query).toBe(fileSheetQuery(history.currentDocument, reader))
    expect(store.run((candidate) => void (candidate.name = 'Run')).status).toBe('committed')
    expect(store.query).not.toBe(query)
    expect(store.query.revision).not.toBe(query.revision)
  })
})

describe('the file store: content, references and revisions', () => {
  it('gives every page the one reader, keyed by the drawing asset', () => {
    const { document } = storeFixture()
    const { store, reader } = fileStore(document)
    const ref = { documentId: document.documentId, pageId: 'page-2' }
    expect(store.contentOf(ref)).toEqual({
      reader,
      sourceIndex: 1,
      fileKey: document.source.assetId,
    })
    const drawn = clonePdfDocument(document)
    drawn.source.drawingAssetId = 'd'.repeat(64)
    expect(fileStore(drawn).store.contentOf(ref)?.fileKey).toBe('d'.repeat(64))
    expect(store.contentOf({ documentId: 'other', pageId: 'page-2' })).toBeNull()
    expect(store.contentOf({ documentId: document.documentId, pageId: 'gone' })).toBeNull()
    expect(fileStore(document, null).store.contentOf(ref)).toBeNull()
  })

  it('gives every page’s file as the source bytes at its own index (SG-2)', async () => {
    const { document } = storeFixture()
    const bytes = new Uint8Array([7, 8])
    const history = new PdfHistory(document)
    const store = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      fileBytes: async () => bytes,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    const file = store.pageFileOf({ documentId: document.documentId, pageId: 'page-2' })
    expect(file).toMatchObject({ assetId: document.source.assetId, sourceIndex: 1 })
    expect(await file!.bytes()).toBe(bytes)
    expect(store.pageFileOf({ documentId: 'other', pageId: 'page-2' })).toBeNull()
    // Without bytes lent: none.
    const ref = { documentId: document.documentId, pageId: 'page-1' }
    expect(fileStore(document).store.pageFileOf(ref)).toBeNull()
    // The content comes with the reader: never told later.
    let told = 0
    store.onContent(() => told++)()
    expect(told).toBe(0)
  })

  it('keys the file as the session opens its reader, and by the reader’s own key when given', () => {
    const { document } = storeFixture()
    const owned = clonePdfDocument(document)
    owned.records.form = {} as NonNullable<PdfDocument['records']['form']>
    for (const doc of [document, owned]) expect(fileKeyOf(doc)).toBe(pdfDrawingKey(doc))
    expect(fileKeyOf(owned)).not.toBe(fileKeyOf(document))
    const reader = textReader(['a', 'b'])
    const history = new PdfHistory(document)
    const store = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => reader,
      fileKey: () => 'opened-for',
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    const ref = { documentId: document.documentId, pageId: 'page-1' }
    expect(store.contentOf(ref)?.fileKey).toBe('opened-for')
  })

  it('gives a view each page’s content: one object per page, none without a reader', () => {
    const { document } = storeFixture()
    const reader = textReader(['a', 'b'])
    const contentOf = filePageContentOf(document, reader)
    expect(contentOf('page-2')).toEqual({ reader, sourceIndex: 1, fileKey: fileKeyOf(document) })
    expect(contentOf('page-2')).toBe(contentOf('page-2'))
    expect(contentOf('gone')).toBeNull()
    expect(filePageContentOf(document, reader, 'k')('page-1')?.fileKey).toBe('k')
    expect(filePageContentOf(document, null)).toBe(NO_PAGE_CONTENT)
  })

  it('resolves references to the file and gives its own', () => {
    const { document } = storeFixture()
    const { store } = fileStore(document)
    const ref = { documentId: document.documentId, pageId: 'page-1' }
    expect(store.refOf('page-1')).toEqual(ref)
    expect(store.refOf('gone')).toBeNull()
    expect(store.resolve({ ...ref, sheetId: 'sheet-1' })).toEqual({
      ref,
      documentId: document.documentId,
      pageId: 'page-1',
      current: true,
      currentPageId: 'page-1',
    })
    expect(store.resolve({ documentId: 'other', pageId: 'page-1' })).toBeNull()
  })

  it('lists a slip-sheeted page with its earlier version, oldest first', () => {
    const { document } = storeFixture()
    const earlier = {
      ...structuredClone(document.pages[1]),
      id: 'page-2-old',
      sourceIndex: 2,
      supersededBy: 'page-2',
    }
    document.source.pageCount = 3
    document.pages[1].previousVersionId = 'page-2-old'
    document.pages[1].issue = { name: 'Bulletin 3', date: '2026-10-21' }
    document.pageVersions = [earlier]
    const { store } = fileStore(document)
    const ref = (pageId: string) => ({ documentId: document.documentId, pageId })
    const revisions = store.revisionsOf(ref('page-2-old'))
    expect(revisions.map((r) => [r.pageId, r.current])).toEqual([
      ['page-2-old', false],
      ['page-2', true],
    ])
    expect(revisions[1].issue?.name).toBe('Bulletin 3')
    expect(store.revisionsOf(ref('page-2'))).toEqual(revisions)
    expect(store.revisionsOf(ref('page-1')).map((r) => r.pageId)).toEqual(['page-1'])
    expect(store.resolve(ref('page-2-old'))).toMatchObject({
      current: false,
      currentPageId: 'page-2',
    })
  })
})

describe('the file store: cascades', () => {
  it('runs a cascade as one command over the whole file', () => {
    const { document, slab } = storeFixture()
    const { store, history } = fileStore(document)
    expect(store.cascades.deleteField('phases')).toEqual({ status: 'done' })
    expect(history.currentDocument.records.fields).toEqual(builtInSizeFields())
    expect(history.currentDocument.records.markups.some((markup) => markup.kind === 'zone')).toBe(
      false,
    )
    expect(store.cascades.deleteCondition(slab, false).status).toBe('refused')
    expect(store.cascades.deleteCondition(slab, true)).toEqual({ status: 'done' })
    expect(store.query.objects({ typeIds: [slab] })).toEqual([])
  })

  it('deletes choices of a field in one step, refused as a whole by a locked zone (F2, decision 5)', () => {
    const { document } = storeFixture()
    const { store, history } = fileStore(document)
    const before = history.currentDocument
    const field = before.records.fields!.find((entry) => entry.id === 'phases')!
    // "Phase 1" is a locked zone's on page 2: removing it with East is refused, nothing changes.
    expect(store.cascades.editField('phases', { choices: [] })).toEqual({
      status: 'refused',
      message: LOCKED_MARKUP_MESSAGE,
    })
    const renamed = field.choices!.map((choice) =>
      choice.name === 'Phase 1' ? { ...choice, name: 'Phase 9' } : choice,
    )
    expect(store.cascades.editField('phases', { choices: renamed }).status).toBe('refused')
    expect(history.currentDocument).toBe(before)
    const choices = field.choices!.filter((choice) => choice.name !== 'East')
    expect(store.cascades.editField('phases', { choices })).toEqual({ status: 'done' })
    expect(store.query.usage({ kind: 'categoryValue', setId: 'phases', name: 'East' })).toEqual({
      markupIds: [],
      byPage: {},
      locked: 0,
      conditionIds: [],
    })
    expect(history.undo()).not.toBeNull()
    expect(history.currentDocument.records.markups).toEqual(before.records.markups)
  })

  it('reports a refusal with the command message', () => {
    const { document } = storeFixture()
    const { store } = fileStore(document)
    const outcome = store.cascades.editField('gone', { name: 'B' })
    expect(outcome.status).toBe('refused')
  })
})

describe('cascadeRefusal', () => {
  it('reads the store cascades as a panel refusal text', () => {
    const { document, slab } = storeFixture()
    const { store, history } = fileStore(document)
    const cascades = store.cascades
    expect(cascades.deleteField('phases')).toEqual({ status: 'done' })
    expect(history.currentDocument.records.fields).toEqual(builtInSizeFields())
    const refused = cascades.deleteCondition(slab, false)
    expect(refused.status).toBe('refused')
    expect(cascadeRefusal(refused)).toMatch(/./)
    expect(cascadeRefusal(cascades.deleteCondition(slab, true))).toBeNull()
    expect(history.currentDocument.records.measurementTypes.some((t) => t.id === slab)).toBe(false)
  })

  it('reads a running job as no refusal', () => {
    const job = { id: 'j', progress: () => ({ done: 0, total: 1 }), finished: Promise.resolve() }
    expect(cascadeRefusal({ status: 'running', job })).toBeNull()
    expect(cascadeRefusal({ status: 'no-change' })).toBeNull()
  })
})

describe('sheetStoreFor', () => {
  it('gives the file store for a file (the project store: project-store.test.ts)', () => {
    const { document } = storeFixture()
    const history = new PdfHistory(document)
    const store = sheetStoreFor({
      kind: 'file',
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate) => runPdfCommand(history, mutate),
    })
    expect(store.mode).toBe('file')
  })
})
