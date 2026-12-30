import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DesktopWorkingIndex } from '../../src/platform/desktop/bridge-types.ts'
import { indexDocuments, normalizeLink, WorkingCopyStore } from './working-copies.ts'

const folders: string[] = []
const store = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-working-'))
  folders.push(path)
  return new WorkingCopyStore(join(path, 'working'))
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

const index = (documents: DesktopWorkingIndex['documents']): string =>
  JSON.stringify({ format: 1, collection: {}, documents } satisfies DesktopWorkingIndex)

test('an empty store loads as nothing', async () => {
  const working = await store()
  assert.deepEqual(await working.load(), { index: null, designs: {} })
  assert.deepEqual(await working.links(), {})
  assert.deepEqual(await working.pdfBodyIds(), [])
})

test('the index and the designs it names load back; PDF bodies are read on demand', async () => {
  const working = await store()
  const text = index({
    a: { kind: 'design', name: 'A', revisionId: 'r1', trashed: false },
    p: { kind: 'pdf', name: 'P', revisionId: 'p1', trashed: false },
  })
  await working.writeIndex(text)
  await working.writeDesign('a', '{"designId":"a"}')
  await working.writeDesign('stale', '{"designId":"stale"}')
  await working.writePdfBody('p', '{"documentId":"p"}')
  assert.deepEqual(await working.load(), { index: text, designs: { a: '{"designId":"a"}' } })
  assert.equal(await working.readPdfBody('p'), '{"documentId":"p"}')
  assert.equal(await working.readPdfBody('a'), null)
  assert.deepEqual(await working.pdfBodyIds(), ['p'])
  assert.deepEqual(Object.keys(await working.documents()).sort(), ['a', 'p'])
})

test('a PDF keeps its history records beside its body, each under its own key', async () => {
  const working = await store()
  const keys = ['p', 'p\0history', 'p\0history:0', 'p\0history:12', 'p\0history:agent']
  for (const key of keys) await working.writePdfBody(key, JSON.stringify(key))
  for (const key of keys) assert.equal(await working.readPdfBody(key), JSON.stringify(key))
  assert.deepEqual((await working.pdfBodyIds()).sort(), [...keys].sort())
  await working.removePdfBody('p\0history:agent')
  assert.equal(await working.readPdfBody('p\0history:agent'), null)
  assert.equal(await working.readPdfBody('p'), '"p"')
  await working.removePdfBody('p')
  assert.deepEqual(await working.pdfBodyIds(), [])
  await assert.rejects(async () => working.readPdfBody('p\0../../x'))
  await assert.rejects(async () => working.readPdfBody('../x\0history'))
})

test('a project loads from its own project.json (PS-0b); its folder goes with it', async () => {
  const working = await store()
  const text = index({ s: { kind: 'project', name: 'S', revisionId: 's1', trashed: false } })
  await working.writeIndex(text)
  await working.writeProject('s', '{"documentId":"s"}')
  assert.deepEqual(await readdir(join(working.root, 's')), ['project.json'])
  assert.deepEqual(await working.load(), { index: text, designs: { s: '{"documentId":"s"}' } })
  await working.remove('s')
  assert.deepEqual(await working.load(), { index: text, designs: {} })
})

test('file links are kept per document and removed with the working copy', async () => {
  const working = await store()
  const link = {
    path: '/x/A.auxx',
    kind: 'auxx' as const,
    stamp: { size: 3, mtimeMs: 9 },
    fileRevisionId: 'r1',
    writtenAt: null,
  }
  await working.writeDesign('a', '{}')
  await working.writeLink('a', link)
  assert.deepEqual(await working.readLink('a'), link)
  assert.deepEqual(await working.links(), { a: link })
  await working.writePdfBody('a', '{}')
  await working.remove('a', 'pdf-body')
  assert.deepEqual(await working.links(), { a: link })
  await working.remove('a')
  assert.equal(await working.readLink('a'), null)
  assert.deepEqual(await readdir(working.root), [])
})

test('writes keep their order', async () => {
  const working = await store()
  await Promise.all(
    Array.from({ length: 20 }, (_, n) => working.writeDesign('a', JSON.stringify({ n }))),
  )
  await working.writeIndex(
    index({ a: { kind: 'design', name: 'A', revisionId: 'r', trashed: false } }),
  )
  assert.deepEqual((await working.load()).designs, { a: '{"n":19}' })
})

test('ids that could leave the folder are refused', async () => {
  const working = await store()
  await assert.rejects(working.writeDesign('../escape', '{}'), /Not a document id/)
  await assert.rejects(working.readLink('a/b'), /Not a document id/)
})

test('an unreadable index has no documents', () => {
  assert.deepEqual(indexDocuments('not json'), {})
  assert.deepEqual(indexDocuments(null), {})
  assert.deepEqual(indexDocuments('{"documents":null}'), {})
})

test('links saved before the file kind take it from the extension (pdf-as-file.md, FILE-3)', async () => {
  const old = { path: '/f/A-101.PDF', stamp: null, fileRevisionId: 'r1', writtenAt: null }
  assert.equal(normalizeLink(old)?.kind, 'pdf')
  assert.equal(normalizeLink({ ...old, path: '/f/Garage.auxx' })?.kind, 'auxx')
  assert.equal(normalizeLink({ ...old, path: '/f/Garage.auxx', kind: 'pdf' })?.kind, 'pdf')
  assert.equal(normalizeLink({ path: 3 }), null)
  const working = await store()
  await working.writeLink('p', old as never)
  assert.equal((await working.readLink('p'))?.kind, 'pdf')
  assert.equal((await working.links()).p?.kind, 'pdf')
})
