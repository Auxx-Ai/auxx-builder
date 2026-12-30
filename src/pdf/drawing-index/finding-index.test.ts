/**
 * Findings against the derived store (DI-1 acceptance: "a re-run with a changed pass version
 * detaches and re-attaches as designed"): a finding on a view and one on a tag are attached at
 * pass version 1; after the views pass moves to version 2 (its re-run reads the view a little
 * larger, so its id changes), the page has no current entry until it is indexed again (unknown),
 * then the finding is detached with the one near view to re-attach to, and attached after.
 */
import { describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import {
  findingAttachment,
  reattachedFinding,
  type SetFinding,
  withReattached,
} from '../../persistence/set-findings'
import { relocatedPages, replaceSetMember } from '../project/model'
import { createPdfDocument } from '../model/factory'
import { storeFindingIndex } from './finding-index'
import { PASS_VERSIONS, sheetContext, viewEntryId, viewsBasis } from './passes'

const ASSET = 'f'.repeat(64)
const document = createPdfDocument({
  documentId: 'pdf-s',
  name: 'Structural',
  assetId: ASSET,
  fileName: 'S.pdf',
  byteLength: 1,
  pageCount: 1,
  pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
})
const pageId = document.pages[0].id
const MM = 25.4 / 72

const view = (grow: number) => ({
  number: '1',
  title: 'LEVEL 1 FRAMING PLAN',
  scale: null,
  boxMm: { minX: 100, minY: 100, maxX: 400 + grow, maxY: 300 + grow },
})

describe('findings against the drawing index store (DI-1)', () => {
  it('detaches on a re-run with a changed pass version and re-attaches by position', async () => {
    const store = memoryDrawingIndexStore()
    const v1 = view(0)
    const id1 = viewEntryId(0, v1 as never)
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'views', passVersion: 1 },
      {
        basis: 'b',
        views: [v1],
      },
    )
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'tags', passVersion: 1 },
      {
        pattern: 'p',
        tags: [{ id: 'tag:0:t1', text: 'C3', boxMm: { minX: 10, minY: 10, maxX: 14, maxY: 13 } }],
      },
    )
    const finding: SetFinding = {
      id: 'c-1',
      kind: 'classification',
      source: 'agent',
      confidence: 1,
      entry: {
        documentId: 'pdf-s',
        pageId,
        entryId: id1,
        box: { x: 100 / MM, y: 100 / MM, width: 300 / MM, height: 200 / MM },
      },
      field: 'level',
      value: 'LEVEL 1',
    }
    const versions = { ...PASS_VERSIONS, views: 1, tags: 1 }
    const read = async (id: string) => (id === 'pdf-s' ? document : null)
    const at = (v: typeof versions) => storeFindingIndex(store, read, v)
    expect(await findingAttachment(finding, at(versions))).toEqual({ status: 'attached' })
    const index = at(versions)
    const tags = (await index.entries('pdf-s', pageId, 'tag')) as readonly { id: string }[]
    expect(tags.map((entry) => entry.id)).toEqual(['tag:0:t1'])
    expect(await index.entries('pdf-s', pageId, 'shape')).toBeNull()
    expect(await index.entries('other', pageId, 'view')).toBeNull()

    // The views pass is bumped: the page's view entries are stale until the re-run.
    const bumped = { ...versions, views: 2 }
    expect(await findingAttachment(finding, at(bumped))).toEqual({ status: 'unknown' })
    // The re-run reads the view 2 mm larger: a new id at version 2 (the old version is dropped).
    const v2 = view(2)
    const id2 = viewEntryId(0, v2 as never)
    expect(id2).not.toBe(id1)
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'views', passVersion: 2 },
      {
        basis: 'b',
        views: [v2],
      },
    )
    const detached = await findingAttachment(finding, at(bumped))
    const box2 = { x: 100 / MM, y: 100 / MM, width: 302 / MM, height: 202 / MM }
    expect(detached).toMatchObject({
      status: 'detached',
      missing: ['entry'],
      reattach: { entry: id2 },
    })
    // The re-attach writes the entry's new box in.
    const boxes = (detached as Extract<typeof detached, { status: 'detached' }>).boxes
    expect(boxes.entry.width).toBeCloseTo(box2.width, 6)
    const reattached = (await reattachedFinding(finding, at(bumped)))!
    expect(reattached).toMatchObject({ entry: { entryId: id2 } })
    expect((reattached as typeof finding).entry.box!.height).toBeCloseTo(box2.height, 6)
    expect(await findingAttachment(reattached, at(bumped))).toEqual({ status: 'attached' })
    expect(withReattached(finding, { entry: id2 })).toMatchObject({
      entry: { entryId: id2, box: finding.entry.box },
    })
  })
})

describe('orphaned findings and Locate file (DI-7)', () => {
  const v1 = view(0)
  const id1 = viewEntryId(0, v1 as never)
  const finding: SetFinding = {
    id: 'c-1',
    kind: 'classification',
    source: 'agent',
    confidence: 1,
    entry: { documentId: 'pdf-s', pageId, entryId: id1 },
    field: 'level',
    value: 'LEVEL 1',
  }
  async function storeWithView() {
    const store = memoryDrawingIndexStore()
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: 'b', views: [v1] },
    )
    return store
  }

  it('reads a finding on a removed member or a page no longer there as orphaned', async () => {
    const store = await storeWithView()
    const index = storeFindingIndex(store, async (id) => (id === 'pdf-s' ? document : null))
    expect(await findingAttachment(finding, index, { members: ['pdf-s'] })).toEqual({
      status: 'attached',
    })
    expect(await findingAttachment(finding, index, { members: ['other'] })).toEqual({
      status: 'orphaned',
      reason: 'member',
      missing: ['entry'],
    })
    const moved = { ...finding, entry: { ...finding.entry, pageId: 'page-gone' } }
    expect(await findingAttachment(moved, index)).toEqual({
      status: 'orphaned',
      reason: 'page',
      missing: ['entry'],
    })
    expect(await index.entries('pdf-s', 'page-gone', 'view')).toBe('page-gone')
    // A document that cannot be read says nothing.
    expect(await index.entries('pdf-x', pageId, 'view')).toBeNull()
  })

  it('moves the findings to the document found, page by page of the same file', async () => {
    const store = await storeWithView()
    // The same file imported again: a new document id and new page ids.
    const found = createPdfDocument({
      documentId: 'pdf-s2',
      name: 'Structural',
      assetId: ASSET,
      fileName: 'S.pdf',
      byteLength: 1,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    })
    const set = reviseProjectDocument(
      createProjectDocument({ name: 'Project', documentId: 'set-1' }),
      (draft) => {
        draft.members = [{ documentId: 'pdf-s', fileName: 'S.pdf' }]
        draft.findings = [finding]
      },
    )
    // The old document is gone: its page's place in the file comes from the entry id.
    const pages = relocatedPages(set, 'pdf-s', null, {
      assetId: ASSET,
      pages: found.pages,
    })
    expect(pages).toEqual(new Map([[pageId, found.pages[0].id]]))
    const next = replaceSetMember(set, 'pdf-s', { documentId: 'pdf-s2', fileName: 'S.pdf' }, pages)
    expect(next.findings![0]).toMatchObject({
      entry: { documentId: 'pdf-s2', pageId: found.pages[0].id, entryId: id1 },
    })
    const index = storeFindingIndex(store, async (id) => (id === 'pdf-s2' ? found : null))
    expect(
      await findingAttachment(next.findings![0], index, {
        members: next.members.map((member) => member.documentId),
      }),
    ).toEqual({ status: 'attached' })
    // Another file (known from the old document) maps no page: the finding names the new
    // document and reads orphaned until edited.
    expect(
      relocatedPages(
        set,
        'pdf-s',
        { assetId: 'e'.repeat(64), pages: document.pages },
        { assetId: ASSET, pages: found.pages },
      ).size,
    ).toBe(0)
  })
})

describe('findings against entries of another reading of the file (DI-11)', () => {
  it('two documents of one file in another page order do not take each other’s entries', async () => {
    const store = memoryDrawingIndexStore()
    const pdfOf = (documentId: string, order: number[]) => {
      const pdf = createPdfDocument({
        documentId,
        name: documentId,
        assetId: ASSET,
        fileName: 'S.pdf',
        byteLength: 1,
        pageCount: 2,
        pages: order.map((sourceIndex) => ({
          sourceIndex,
          widthMm: 914.4,
          heightMm: 609.6,
          rotation: 0,
        })),
      })
      return pdf
    }
    const a = pdfOf('pdf-a', [0, 1])
    const b = pdfOf('pdf-b', [1, 0])
    const sheet = {
      sheetNumber: null,
      title: null,
      scale: null,
      confidence: 'none',
      titleBlockMm: null,
    }
    const v1 = view(0)
    const id1 = viewEntryId(0, v1 as never)
    // Document A's reading of the file: its sheet entries and views.
    const read = { pageId: '', number: 1, ...sheet } as never
    for (const sourceIndex of [0, 1])
      await store.put(
        { assetId: ASSET, sourceIndex, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
        { context: sheetContext(ASSET, a.pages), sheet, layout: null },
      )
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: viewsBasis(read), views: [v1] },
    )
    const documents = { 'pdf-a': a, 'pdf-b': b } as Record<string, typeof a>
    const index = storeFindingIndex(store, async (id) => documents[id] ?? null)
    expect(await index.entries('pdf-a', a.pages[0].id, 'view')).toEqual([
      expect.objectContaining({ id: id1 }),
    ])
    // B shows the same file in another order: the entries are A's reading, not B's.
    expect(await index.entries('pdf-b', b.pages[1].id, 'view')).toBeNull()
    expect(await index.entries('pdf-b', b.pages[1].id, 'sheet')).toBeNull()
    // A views entry of another sheet reading is not current either.
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: 'another reading', views: [v1] },
    )
    expect(
      await storeFindingIndex(store, async (id) => documents[id] ?? null).entries(
        'pdf-a',
        a.pages[0].id,
        'view',
      ),
    ).toBeNull()
  })
})
