import assert from 'node:assert/strict'
import { appendFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DesktopWorkingIndex } from '../../src/platform/desktop/bridge-types.ts'
import { writeFileAtomic } from './atomic-write.ts'
import { type ApplyDesignChanges, journalLine, readJournal } from './design-journal.ts'
import { WorkingCopyStore, type WorkingCopyStoreOptions } from './working-copies.ts'

/**
 * A stand-in for `applyDesignRecordChanges` that is not idempotent (each entry adds to a count),
 * so an entry applied twice or out of order shows. The store never looks inside an entry.
 */
const apply: ApplyDesignChanges = (document, changes) => {
  const { revisionId, add } = changes as unknown as {
    revisionId: string
    add: number
  }
  return { ...document, revisionId, count: (document.count as number) + add }
}
const entry = (revisionId: string, add: number) => JSON.stringify({ revisionId, add })

const folders: string[] = []
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

async function storeWithDesign(options: WorkingCopyStoreOptions = {}) {
  const path = await mkdtemp(join(tmpdir(), 'auxx-journal-'))
  folders.push(path)
  const root = join(path, 'working')
  const store = new WorkingCopyStore(root, { applyChanges: apply, ...options })
  await store.writeIndex(
    JSON.stringify({
      format: 1,
      collection: {},
      documents: {
        d: { kind: 'design', name: 'D', revisionId: 'r0', trashed: false },
      },
    } satisfies DesktopWorkingIndex),
  )
  await store.writeDesign('d', JSON.stringify({ designId: 'd', revisionId: 'r0', count: 0 }))
  const reopen = (more: WorkingCopyStoreOptions = {}) =>
    new WorkingCopyStore(root, { applyChanges: apply, ...more })
  return {
    store,
    root,
    reopen,
    journal: join(root, 'd', 'design.changes.jsonl'),
  }
}

const designOf = async (store: WorkingCopyStore) =>
  JSON.parse((await store.load()).designs.d ?? 'null') as Record<string, unknown>
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

test('a line reads back; a torn or altered line ends the journal', () => {
  const first = journalLine({
    base: 'r0',
    revision: 'r1',
    json: entry('r1', 1),
  })
  const second = journalLine({
    base: 'r1',
    revision: 'r2',
    json: entry('r2', 2),
  })
  const whole = Buffer.concat([first, second])
  assert.deepEqual(readJournal(whole), {
    entries: [
      { base: 'r0', revision: 'r1', json: entry('r1', 1) },
      { base: 'r1', revision: 'r2', json: entry('r2', 2) },
    ],
    validBytes: whole.length,
  })
  const torn = whole.subarray(0, whole.length - 3)
  assert.deepEqual(readJournal(torn).entries.length, 1)
  assert.equal(readJournal(torn).validBytes, first.length)
  const altered = Buffer.from(whole)
  altered[whole.length - 4] ^= 1
  assert.equal(readJournal(altered).entries.length, 1)
})

test('appended saves are durable, and replayed and compacted at start', async () => {
  const { store, reopen, journal } = await storeWithDesign()
  assert.equal(await store.appendChanges('d', 'r0', 'r1', entry('r1', 1)), true)
  assert.equal(await store.appendChanges('d', 'r1', 'r2', entry('r2', 10)), true)
  assert.deepEqual(JSON.parse((await store.readDesign('d'))!), {
    designId: 'd',
    revisionId: 'r2',
    count: 11,
  })
  // A restart: the journal goes into design.json, then away.
  const restarted = reopen()
  assert.deepEqual(await designOf(restarted), {
    designId: 'd',
    revisionId: 'r2',
    count: 11,
  })
  assert.equal(await exists(journal), false)
  assert.deepEqual(await designOf(reopen()), {
    designId: 'd',
    revisionId: 'r2',
    count: 11,
  })
})

test('a torn last line is dropped at start, and cut off before the next append', async () => {
  const { store, reopen, journal } = await storeWithDesign()
  await store.appendChanges('d', 'r0', 'r1', entry('r1', 1))
  const torn = journalLine({
    base: 'r1',
    revision: 'r2',
    json: entry('r2', 10),
  })
  await appendFile(journal, torn.subarray(0, torn.length - 5))
  // Replay in memory drops it; a later append in a new run starts on a clean line.
  assert.equal(JSON.parse((await store.readDesign('d'))!).count, 1)
  const next = reopen({
    writeAtomic: () => Promise.reject(new Error('disk full')),
  })
  assert.equal(await next.appendChanges('d', 'r1', 'r2', entry('r2', 100)), true)
  assert.equal(readJournal(await readFile(journal)).entries.length, 2)
  assert.deepEqual(await designOf(reopen()), {
    designId: 'd',
    revisionId: 'r2',
    count: 101,
  })
})

test('past the limit the journal is compacted into design.json', async () => {
  const { root, journal } = await storeWithDesign()
  const small = new WorkingCopyStore(root, {
    applyChanges: apply,
    journalLimit: 1,
  })
  assert.equal(await small.appendChanges('d', 'r0', 'r1', entry('r1', 5)), true)
  assert.equal(await exists(journal), false)
  assert.deepEqual(JSON.parse(await readFile(join(root, 'd', 'design.json'), 'utf8')), {
    designId: 'd',
    revisionId: 'r1',
    count: 5,
  })
})

test('a crash between replacing design.json and emptying the journal applies nothing twice', async () => {
  const { store, reopen, journal } = await storeWithDesign()
  await store.appendChanges('d', 'r0', 'r1', entry('r1', 1))
  await store.appendChanges('d', 'r1', 'r2', entry('r2', 10))
  // design.json is replaced, then the process "dies" before the journal is removed.
  const crashing = reopen({
    writeAtomic: async (path, bytes) => {
      await writeFileAtomic(path, bytes)
      throw new Error('crash')
    },
  })
  assert.equal(await crashing.compact('d'), false)
  assert.equal(await exists(journal), true)
  assert.deepEqual(await designOf(reopen()), {
    designId: 'd',
    revisionId: 'r2',
    count: 11,
  })
})

test('a failed compaction keeps the journal; at the limit the save is refused, to be written whole', async () => {
  const { store, root, reopen, journal } = await storeWithDesign()
  const failing = new WorkingCopyStore(root, {
    applyChanges: apply,
    journalLimit: 1,
    writeAtomic: () => Promise.reject(new Error('disk full')),
  })
  // Appended, and the compaction after it fails: kept, and replayed from it.
  assert.equal(await failing.appendChanges('d', 'r0', 'r1', entry('r1', 1)), true)
  assert.equal(await exists(journal), true)
  assert.equal(JSON.parse((await failing.readDesign('d'))!).count, 1)
  // At the limit and still failing: the next save goes whole.
  assert.equal(await failing.appendChanges('d', 'r1', 'r2', entry('r2', 10)), false)
  await store.writeDesign('d', JSON.stringify({ designId: 'd', revisionId: 'r2', count: 11 }))
  assert.equal(await exists(journal), false)
  assert.deepEqual(await designOf(reopen()), {
    designId: 'd',
    revisionId: 'r2',
    count: 11,
  })
})

test('a whole write makes older entries stale; an entry that does not follow is refused', async () => {
  const { store, reopen, journal } = await storeWithDesign()
  await store.appendChanges('d', 'r0', 'r1', entry('r1', 1))
  assert.equal(await store.appendChanges('d', 'r0', 'rX', entry('rX', 1)), false)
  // A stale journal beside a newer whole design.json (as after a crash in a whole write).
  const stale = await readFile(journal)
  await store.writeDesign('d', JSON.stringify({ designId: 'd', revisionId: 'r5', count: 50 }))
  await appendFile(journal, stale)
  assert.deepEqual(await designOf(reopen()), {
    designId: 'd',
    revisionId: 'r5',
    count: 50,
  })
  assert.equal(await exists(journal), false)
})

test('closing compacts; no journal without an apply or a design.json', async () => {
  const { store, root, journal } = await storeWithDesign()
  await store.appendChanges('d', 'r0', 'r1', entry('r1', 3))
  assert.equal(await store.compact('d'), true)
  assert.equal(await exists(journal), false)
  assert.equal(JSON.parse(await readFile(join(root, 'd', 'design.json'), 'utf8')).count, 3)
  assert.equal(await new WorkingCopyStore(root).appendChanges('d', 'r1', 'r2', '{}'), false)
  assert.equal(await store.appendChanges('none', 'r0', 'r1', '{}'), false)
})
