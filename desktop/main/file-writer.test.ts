import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DesktopWriteRequest } from '../../src/platform/desktop/bridge-types.ts'
import {
  copyPathFor,
  FileWriter,
  type FileWriterHost,
  fileNameFor,
  formatOfPath,
  freeFileName,
  withAuxxExtension,
  withExtension,
} from './file-writer.ts'
import { WorkingCopyStore } from './working-copies.ts'

const folders: string[] = []
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

async function setup(answers: {
  location?: (suggested: string) => string | null
  changed?: 'copy' | 'overwrite' | 'cancel'
}) {
  const dir = await mkdtemp(join(tmpdir(), 'auxx-writer-'))
  folders.push(dir)
  const asked: string[] = []
  const written: string[] = []
  const host: FileWriterHost = {
    askLocation: async (suggested) => {
      asked.push(`location ${suggested}`)
      return answers.location ? answers.location(suggested) : null
    },
    askChangedOnDisk: async (path) => {
      asked.push(`changed ${path}`)
      return answers.changed ?? 'cancel'
    },
    documentsFolder: () => dir,
    written: (path) => void written.push(path),
    now: () => new Date('2026-10-12T14:32:00Z'),
  }
  const store = new WorkingCopyStore(join(dir, 'working'))
  return { dir, store, writer: new FileWriter(store, host), asked, written }
}

const request = (overrides: Partial<DesktopWriteRequest> = {}): DesktopWriteRequest => ({
  documentId: 'doc1',
  kind: 'design',
  name: 'Smith garage',
  revisionId: 'r1',
  bytes: new TextEncoder().encode('v1'),
  format: 'auxx',
  reason: 'save',
  ...overrides,
})

test('names become file names and copies sit beside the original', () => {
  assert.equal(fileNameFor('Smith: garage/2'), 'Smith- garage-2.auxx')
  assert.equal(fileNameFor('  '), 'Untitled.auxx')
  assert.equal(copyPathFor('/a/Plan.auxx'), '/a/Plan (copy).auxx')
  assert.equal(withAuxxExtension('/a/Plan'), '/a/Plan.auxx')
  assert.equal(withAuxxExtension('/a/Plan.AUXX'), '/a/Plan.AUXX')
  assert.equal(fileNameFor('A-101', 'pdf'), 'A-101.pdf')
  assert.equal(withExtension('/a/Plan', 'pdf'), '/a/Plan.pdf')
  assert.equal(formatOfPath('/a/Plan.PDF'), 'pdf')
  assert.equal(formatOfPath('/a/Plan.auxx'), 'auxx')
})

test('a document with no file asks where to save, then writes and links the file', async () => {
  const { dir, store, writer, asked, written } = await setup({ location: (s) => s })
  const result = await writer.write(request())
  const path = join(dir, 'Smith garage.auxx')
  assert.equal(result.status, 'written')
  assert.deepEqual(asked, [`location ${path}`])
  assert.deepEqual(written, [path])
  assert.equal(await readFile(path, 'utf8'), 'v1')
  const link = await store.readLink('doc1')
  assert.equal(link?.path, path)
  assert.equal(link?.fileRevisionId, 'r1')
  assert.equal(link?.writtenAt, '2026-10-12T14:32:00.000Z')
  assert.equal(link?.stamp?.size, 2)
})

test('a cancelled location writes nothing; interval, close and quit never ask (D8)', async () => {
  const { writer, store, asked } = await setup({ location: () => null })
  assert.deepEqual(await writer.write(request()), { status: 'cancelled' })
  assert.equal(asked.length, 1)
  for (const reason of ['interval', 'close', 'quit'] as const)
    assert.deepEqual(await writer.write(request({ reason })), { status: 'skipped' })
  assert.equal(asked.length, 1)
  assert.equal(await store.readLink('doc1'), null)
  // Save still asks.
  await writer.write(request())
  assert.equal(asked.length, 2)
})

test('a PDF document linked to its .pdf is written in place on every reason (D7)', async () => {
  const { dir, writer, store, asked } = await setup({})
  const path = join(dir, 'A-101 Floor plans.pdf')
  await writeFile(path, '%PDF-original')
  const link = await writer.link('doc1', path, 'r1')
  assert.equal(link.kind, 'pdf')
  for (const [n, reason] of (['save', 'interval', 'close', 'quit'] as const).entries()) {
    const result = await writer.write(
      request({
        kind: 'pdf',
        format: 'pdf',
        reason,
        revisionId: `r${n + 2}`,
        bytes: new TextEncoder().encode(`%PDF-${reason}`),
      }),
    )
    assert.equal(result.status, 'written')
    assert.equal(await readFile(path, 'utf8'), `%PDF-${reason}`)
  }
  assert.deepEqual(asked, [])
  assert.equal((await store.readLink('doc1'))?.kind, 'pdf')
})

test('Save As of a PDF document asks for a .pdf and links it as a PDF', async () => {
  const { dir, writer, store, asked } = await setup({ location: (s) => s.replace('.pdf', '') })
  const result = await writer.write(
    request({ kind: 'pdf', format: 'pdf', name: 'Plans', reason: 'save-as' }),
  )
  assert.equal(result.status, 'written')
  assert.deepEqual(asked, [`location ${join(dir, 'Plans.pdf')}`])
  assert.deepEqual(await store.readLink('doc1'), {
    ...(result.status === 'written' ? result.link : {}),
    path: join(dir, 'Plans.pdf'),
    kind: 'pdf',
  })
})

test('a created document is written into its Save in folder under a free name (D9)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auxx-create-'))
  folders.push(dir)
  const allowed = new Set([dir])
  const store = new WorkingCopyStore(join(dir, 'working'))
  const asked: string[] = []
  const writer = new FileWriter(store, {
    askLocation: async (path) => {
      asked.push(path)
      return null
    },
    askChangedOnDisk: async () => 'cancel',
    documentsFolder: () => dir,
    mayCreateIn: (folder) => allowed.has(folder),
  })
  await writeFile(join(dir, 'A-101.pdf'), 'someone else')
  const created = await writer.write(
    request({
      kind: 'pdf',
      format: 'pdf',
      reason: 'create',
      location: { folder: dir, fileName: 'A-101.pdf' },
    }),
  )
  assert.equal(created.status, 'written')
  assert.equal(await readFile(join(dir, 'A-101.pdf'), 'utf8'), 'someone else')
  assert.equal(await readFile(join(dir, 'A-101 2.pdf'), 'utf8'), 'v1')
  assert.equal((await store.readLink('doc1'))?.path, join(dir, 'A-101 2.pdf'))
  // A folder the main process never handed out is refused.
  const refused = await writer.write(
    request({
      documentId: 'doc2',
      reason: 'create',
      location: { folder: '/etc', fileName: 'x.auxx' },
    }),
  )
  assert.equal(refused.status, 'failed')
  assert.deepEqual(asked, [])
})

test('free file names count up from 2', async () => {
  const taken = new Set(['/f/A.pdf', '/f/A 2.pdf'])
  const exists = async (path: string) => taken.has(path)
  assert.equal(await freeFileName('/f', 'B.pdf', exists), 'B.pdf')
  assert.equal(await freeFileName('/f', 'A.pdf', exists), 'A 3.pdf')
})

test('a linked file is written in place without a question', async () => {
  const { dir, writer, asked } = await setup({ location: (s) => s })
  await writer.write(request())
  const result = await writer.write(
    request({ revisionId: 'r2', bytes: new TextEncoder().encode('v2') }),
  )
  assert.equal(result.status, 'written')
  assert.equal(asked.length, 1)
  assert.equal(await readFile(join(dir, 'Smith garage.auxx'), 'utf8'), 'v2')
})

test('Save As asks for a new location and the document follows it', async () => {
  const { dir, writer, store } = await setup({
    location: (s) => s.replace('Smith garage', 'Other'),
  })
  await writer.write(request())
  const result = await writer.write(request({ reason: 'save-as', revisionId: 'r2' }))
  assert.equal(result.status, 'written')
  assert.equal((await store.readLink('doc1'))?.path, join(dir, 'Other.auxx'))
})

test('a file changed on disk asks first: cancel, overwrite, or a new copy', async () => {
  for (const answer of ['cancel', 'overwrite', 'copy'] as const) {
    const { dir, writer, store, asked } = await setup({ location: (s) => s, changed: answer })
    await writer.write(request())
    const path = join(dir, 'Smith garage.auxx')
    await writeFile(path, 'changed elsewhere')
    const result = await writer.write(
      request({ revisionId: 'r2', bytes: new TextEncoder().encode('v2') }),
    )
    assert.equal(asked[1], `changed ${path}`)
    if (answer === 'cancel') {
      assert.deepEqual(result, { status: 'cancelled' })
      assert.equal(await readFile(path, 'utf8'), 'changed elsewhere')
      assert.equal((await store.readLink('doc1'))?.fileRevisionId, 'r1')
    } else if (answer === 'overwrite') {
      assert.equal(result.status, 'written')
      assert.equal(await readFile(path, 'utf8'), 'v2')
    } else {
      const copy = join(dir, 'Smith garage (copy).auxx')
      assert.equal(asked[2], `location ${copy}`)
      assert.equal(await readFile(path, 'utf8'), 'changed elsewhere')
      assert.equal(await readFile(copy, 'utf8'), 'v2')
      assert.equal((await store.readLink('doc1'))?.path, copy)
    }
  }
})

test('opening a file links it with its stamp and revision', async () => {
  const { dir, writer, store } = await setup({})
  const path = join(dir, 'Opened.auxx')
  await writeFile(path, 'abc')
  const link = await writer.link('doc2', path, 'r7')
  assert.equal(link.fileRevisionId, 'r7')
  assert.equal(link.stamp?.size, 3)
  assert.ok(link.writtenAt)
  assert.deepEqual(await store.readLink('doc2'), link)
})
