/**
 * The project's text search from the stored text pass: no reader opened when every page is stored,
 * the reader's hits all the same; a sheet file not stored yet read through its file and stored for
 * the next search; earlier revisions with `includeSuperseded`, each hit naming its revision;. The
 * speed budget is in `project-text.perf.test.ts`.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  type PdfPageText,
  type PdfReader,
  type PdfTextRun,
  searchText,
} from '../../integrations/pdf'
import {
  memoryDrawingIndexStore,
  MemoryDrawingIndexBackend,
} from '../../persistence/drawing-index-store'
import { configureDrawingIndex } from '../drawing-index/cache'
import {
  pagesWithoutText,
  pageTextOf,
  textEntryOf,
  writeTextEntries,
} from '../drawing-index/text-pass'
import { projectFixture, SHEETS, SPEC, sha, specSectionFixture } from './project-test-fixtures'
import type { SheetContentResolver } from './project-types'
import type { TextHit } from './types'

let release: (() => void) | null = null
afterEach(() => {
  release?.()
  release = null
})
const useStore = () => {
  const backend = new MemoryDrawingIndexBackend()
  release = configureDrawingIndex(memoryDrawingIndexStore(backend))
  return backend
}

const collect = async (hits: AsyncIterable<TextHit>): Promise<TextHit[]> => {
  const out: TextHit[] = []
  for await (const hit of hits) out.push(hit)
  return out
}

/** Stores every page of the sheet files `readers` hold, as intake would have. */
async function storeAll(readers: ReadonlyMap<string, PdfReader>) {
  for (const [sha256, reader] of readers) {
    const texts = await Promise.all(
      Array.from({ length: reader.pageCount }, (_, i) => reader.pageText(i)),
    )
    await writeTextEntries(sha256, reader.pageCount, texts)
  }
}

/** Content that fails if anything asks it for a reader. */
const noReaders = (): SheetContentResolver & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    readerOf(sha256) {
      asked.push(sha256)
      throw new Error('A reader was asked for.')
    },
    async load(sha256) {
      asked.push(sha256)
      throw new Error('A reader was asked for.')
    },
  }
}

describe('the text entry (SR-7)', () => {
  it('keeps the runs, their boxes and line ends, and the matcher finds what the reader would', () => {
    const runs: PdfTextRun[] = [
      {
        text: 'DOOR',
        startMm: { x: 10, y: 20 },
        endMm: { x: 18, y: 20 },
        upMm: { x: 0, y: -2.5 },
        boxMm: { minX: 10, minY: 18, maxX: 18, maxY: 20.5 },
        endsLine: false,
      },
      {
        text: 'FRAME',
        startMm: { x: 19.5, y: 20 },
        endMm: { x: 29.5, y: 20 },
        upMm: { x: 0, y: -2.5 },
        boxMm: { minX: 19.5, minY: 18, maxX: 29.5, maxY: 20.5 },
        endsLine: true,
      },
      // Turned text on the next line.
      {
        text: 'GRID A',
        startMm: { x: 40, y: 80 },
        endMm: { x: 40, y: 68 },
        upMm: { x: -2, y: 0 },
        boxMm: { minX: 38.4, minY: 68, maxX: 40.4, maxY: 80 },
        endsLine: true,
      },
    ]
    const entry = textEntryOf(runs, 3)
    expect(entry.pages).toBe(3)
    expect(entry.text).toBe('DOOR FRAME GRID A')
    expect(Array.from(entry.spans)).toEqual([0, 4, 5, 5, 11, 6])
    const page = pageTextOf(structuredClone(entry), 2)
    expect(page.pageIndex).toBe(2)
    expect(page.runs.map((run) => [run.text, run.endsLine])).toEqual([
      ['DOOR', false],
      ['FRAME', true],
      ['GRID A', true],
    ])
    expect(page.runs[2]!.startMm).toEqual({ x: 40, y: 80 })
    for (const query of ['door frame', 'grid', 'FRAME GRID', 'nothing'])
      expect(searchText([page], query)).toEqual(searchText([{ pageIndex: 2, runs }], query))
  })
})

describe('project text search from the stored text (SR-7)', () => {
  it('opens no reader when every page is stored, with the reader’s hits', async () => {
    const fixture = await projectFixture()
    // The reader's answer, before any text is stored (no store: through the files).
    const before = await collect(fixture.open().query.searchText('door'))
    expect(before.map((hit) => hit.pageId)).toEqual(['page-1', 'page-2', 'page-2'])
    useStore()
    await storeAll(fixture.readers)
    const content = noReaders()
    const store = fixture.open({ content })
    await store.ready
    expect(await collect(store.query.searchText('door'))).toEqual(before)
    expect(content.asked).toEqual([])
    // Only the pages asked for, and the limit.
    expect(
      (await collect(store.query.searchText('door', { pageIds: ['page-2'], limit: 1 }))).map(
        (hit) => [hit.pageId, hit.ref.sheetId],
      ),
    ).toEqual([['page-2', SHEETS.s]])
    expect(content.asked).toEqual([])
  })

  it('reads a sheet file not stored yet through its file, and stores it for the next search', async () => {
    const fixture = await projectFixture()
    useStore()
    // A-101 stored; S-201 and M-301 taken in before the pass.
    await storeAll(new Map([[sha(1), fixture.readers.get(sha(1))!]]))
    expect(await pagesWithoutText(sha(2), 1)).toEqual([0])
    const opened: string[] = []
    const store = fixture.open({
      content: {
        readerOf: (id) => {
          opened.push(id)
          return fixture.readers.get(id) ?? null
        },
      },
    })
    await store.ready
    const hits = await collect(store.query.searchText('door'))
    expect(hits.map((hit) => hit.pageId)).toEqual(['page-1', 'page-2', 'page-2'])
    expect(opened).toEqual([sha(2), sha(3)])
    expect(await pagesWithoutText(sha(2), 1)).toEqual([])
    // The next search opens nothing.
    const content = noReaders()
    const again = fixture.open({ content })
    await again.ready
    expect(await collect(again.query.searchText('door'))).toEqual(hits)
    expect(content.asked).toEqual([])
  })

  it('stored only: skips a sheet file not stored yet, opens none, and names it (agent find_text)', async () => {
    const fixture = await projectFixture()
    useStore()
    // A-101 stored; S-201 and M-301 taken in before the pass.
    await storeAll(new Map([[sha(1), fixture.readers.get(sha(1))!]]))
    const content = noReaders()
    const store = fixture.open({ content })
    await store.ready
    let notStored: readonly string[] = []
    const hits = await collect(
      store.query.searchText('door', {
        storedOnly: true,
        withMatch: true,
        onNotStored: (ids) => {
          notStored = ids
        },
      }),
    )
    expect(content.asked).toEqual([])
    expect(hits.map((hit) => hit.pageId)).toEqual(['page-1'])
    expect(hits[0]?.match).toEqual({ text: expect.stringMatching(/^door$/i), wholeWord: true })
    expect(notStored).toEqual(['page-2', 'page-3'])
  })

  it('ignores case and keeps whole words only on request, the limit counting those (find_text)', async () => {
    const fixture = await projectFixture()
    useStore()
    await storeAll(fixture.readers)
    const store = fixture.open({ content: noReaders() })
    await store.ready
    const upper = await collect(store.query.searchText('DOOR', { withMatch: true }))
    expect(upper.map((hit) => hit.match?.text)).toEqual(['door', 'door', 'DOOR'])
    expect(await collect(store.query.searchText('a-10'))).toHaveLength(1)
    expect(await collect(store.query.searchText('a-10', { wholeWord: true }))).toEqual([])
    const words = await collect(store.query.searchText('door', { wholeWord: true, limit: 2 }))
    expect(words.map((hit) => hit.pageId)).toEqual(['page-1', 'page-2'])
    const cased = await collect(
      store.query.searchText('DOOR', { matchCase: true, withMatch: true }),
    )
    expect(cased.map((hit) => [hit.pageId, hit.match?.text])).toEqual([['page-2', 'DOOR']])
  })

  it('searches every page of a stored spec section without opening its file', async () => {
    const fixture = await specSectionFixture()
    useStore()
    await storeAll(fixture.readers)
    const store = fixture.open()
    await store.ready
    expect(
      (await collect(store.query.searchText('gasket'))).map((hit) => [hit.pageId, hit.ref]),
    ).toEqual([
      [
        SPEC.pageIds[1],
        { sheetId: SHEETS.m, documentId: `sf-${SPEC.sha}`, pageId: SPEC.pageIds[1] },
      ],
    ])
    expect((await collect(store.query.searchText('section'))).map((hit) => hit.pageId)).toEqual([
      SPEC.pageIds[0],
      SPEC.pageIds[2],
    ])
    expect(
      await collect(store.query.searchText('gasket', { pageIds: [SPEC.pageIds[0]!] })),
    ).toEqual([])
    expect(fixture.opened.size).toBe(0)
  })

  it('includes earlier revisions on request, each hit naming its revision', async () => {
    const fixture = await projectFixture()
    useStore()
    await storeAll(fixture.readers)
    const store = fixture.open({ content: noReaders() })
    await store.ready
    // By default the current revisions only.
    expect((await collect(store.query.searchText('old'))).length).toBe(0)
    const hits = await collect(store.query.searchText('door', { includeSuperseded: true }))
    expect(hits.map((hit) => [hit.pageId, hit.revision])).toEqual([
      ['page-1', { pageId: 'page-1', issue: 'Issue 1', current: true }],
      ['page-2', { pageId: 'page-2', label: '1', issue: 'Bulletin 1', current: true }],
      ['page-2', { pageId: 'page-2', label: '1', issue: 'Bulletin 1', current: true }],
      ['page-2-old', { pageId: 'page-2-old', issue: 'Issue 1', current: false }],
    ])
    expect(hits[3]!.ref).toEqual({ sheetId: SHEETS.s, documentId: 'vol-1', pageId: 'page-2-old' })
    expect(hits[3]!.context).toContain('old S-201')
    // With pages: the earlier revisions of those pages' sheets.
    expect(
      (
        await collect(
          store.query.searchText('door', { includeSuperseded: true, pageIds: ['page-2'] }),
        )
      ).map((hit) => hit.pageId),
    ).toEqual(['page-2', 'page-2', 'page-2-old'])
  })
})

describe('project page text from the stored text (export_rows)', () => {
  const ids = ['page-1', 'page-2', 'page-3', 'missing']
  const joined = (texts: readonly (PdfPageText | null)[]) =>
    texts.map((text) => text?.runs.map((run) => run.text).join(' ') ?? null)

  it('reads stored pages with no reader, the rest through their files (then stored)', async () => {
    const fixture = await projectFixture()
    // The reader's text, before any is stored.
    const expected = joined((await fixture.open().query.pageTexts!(ids)) ?? [])
    expect(expected.slice(0, 3).every((text) => text !== null)).toBe(true)
    expect(expected[3]).toBeNull()
    useStore()
    // A-101 stored; S-201 and M-301 taken in before the pass.
    await storeAll(new Map([[sha(1), fixture.readers.get(sha(1))!]]))
    const opened: string[] = []
    const store = fixture.open({
      content: {
        readerOf: (id) => {
          opened.push(id)
          return fixture.readers.get(id) ?? null
        },
      },
    })
    await store.ready
    expect(joined(await store.query.pageTexts!(ids))).toEqual(expected)
    expect(opened).toEqual([sha(2), sha(3)])
    // Every page stored now: the next read opens nothing.
    const content = noReaders()
    const again = fixture.open({ content })
    await again.ready
    expect(joined(await again.query.pageTexts!(ids))).toEqual(expected)
    expect(content.asked).toEqual([])
  })
})
