import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DesktopSheetFlushItem } from '../../src/platform/desktop/bridge-types.ts'
import {
  ProjectSheetFolders,
  sheetFileName,
  sheetFlushItems,
  sheetIdOfFileName,
} from './project-sheets.ts'

const folders: string[] = []
const working = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-sheets-'))
  folders.push(path)
  return join(path, 'working')
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

const records = (sheetId: string, revision: string, markups = 1) =>
  JSON.stringify({ sheetId, revision, markups: Array.from({ length: markups }, () => ({})) })
const item = (
  sheetId: string,
  baseRevision: string | null,
  revision: string | null,
  summary: string | null = null,
): DesktopSheetFlushItem => ({
  sheetId,
  baseRevision,
  revision,
  records: revision === null ? null : records(sheetId, revision),
  summary,
})
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

test('sheet ids map to file names and back, plain or encoded', () => {
  assert.equal(sheetFileName('s-1_A'), 's-1_A')
  for (const id of ['A-101 rev', '../x', 'ü', '.', 'a/b'])
    assert.equal(sheetIdOfFileName(sheetFileName(id)), id)
  assert.match(sheetFileName('../x'), /^~[A-Za-z0-9_-]+$/)
  assert.throws(() => sheetFileName(''))
  assert.throws(() => sheetFileName('é'.repeat(200)))
  assert.equal(sheetIdOfFileName('.hidden'), null)
})

test('a sheet file is written once under its SHA-256 and read back; a wrong SHA is refused', async () => {
  const store = new ProjectSheetFolders(await working())
  const bytes = new Uint8Array([37, 80, 68, 70, 9])
  const id = sha(bytes)
  assert.deepEqual(await store.missingFiles('p1', [id]), [id])
  await store.writeFile('p1', id, bytes)
  await store.writeFile('p1', id, bytes)
  assert.deepEqual([...((await store.readFile('p1', id)) ?? [])], [...bytes])
  assert.deepEqual(await readdir(join(store.root, 'p1', 'sheets')), [`${id}.pdf`])
  assert.equal(await store.readFile('p1', 'f'.repeat(64)), null)
  assert.deepEqual(await store.missingFiles('p1', [id]), [])
  await assert.rejects(store.writeFile('p1', 'e'.repeat(64), bytes))
  await assert.rejects(store.writeFile('p1', '../../x', bytes))
  await assert.rejects(store.writeFile('../p1', id, bytes))
})

test('clearing deletes only the files named, at once, and reads their sizes', async () => {
  const store = new ProjectSheetFolders(await working())
  const cleared = new Uint8Array([1, 2, 3])
  const other = new Uint8Array([4])
  await store.writeFile('p1', sha(cleared), cleared)
  await store.writeFile('p1', sha(other), other)
  const absent = 'f'.repeat(64)
  assert.deepEqual(await store.fileSizes('p1', [sha(cleared), absent]), { [sha(cleared)]: 3 })
  assert.deepEqual(await store.deleteFiles('p1', [sha(cleared), absent]), [sha(cleared)])
  assert.deepEqual(await store.missingFiles('p1', [sha(cleared), sha(other)]), [sha(cleared)])
  await assert.rejects(store.deleteFiles('p1', ['../../x']))
})

test('unreferenced sheet files go after the grace period, referenced ones stay', async () => {
  let now = Date.parse('2026-10-22T12:00:00Z')
  const store = new ProjectSheetFolders(await working(), { now: () => now })
  const kept = new Uint8Array([1])
  const orphan = new Uint8Array([2])
  await store.writeFile('p1', sha(kept), kept)
  await store.writeFile('p1', sha(orphan), orphan)
  const week = 7 * 24 * 60 * 60 * 1000
  for (const bytes of [kept, orphan]) {
    const path = join(store.root, 'p1', 'sheets', `${sha(bytes)}.pdf`)
    await utimes(path, new Date(now), new Date(now))
  }
  assert.deepEqual(await store.releaseFiles('p1', [sha(kept)], week), [])
  now += week + 1000
  assert.deepEqual(await store.releaseFiles('p1', [sha(kept)], week), [sha(orphan)])
  assert.deepEqual(await store.missingFiles('p1', [sha(kept), sha(orphan)]), [sha(orphan)])
})

test('a file the register stops naming is held for the grace period from then, however old (IO19)', async () => {
  let now = Date.parse('2026-10-22T12:00:00Z')
  const store = new ProjectSheetFolders(await working(), { now: () => now })
  const old = new Uint8Array([3])
  const other = new Uint8Array([4])
  await store.writeFile('p1', sha(old), old)
  await store.writeFile('p1', sha(other), other)
  const week = 7 * 24 * 60 * 60 * 1000
  // Written a month ago and referenced since.
  for (const bytes of [old, other]) {
    const path = join(store.root, 'p1', 'sheets', `${sha(bytes)}.pdf`)
    await utimes(path, new Date(now - 4 * week), new Date(now - 4 * week))
  }
  assert.deepEqual(await store.releaseFiles('p1', [sha(old), sha(other)], week), [])
  // Its issue is deleted: the next scan finds it unreferenced and keeps it.
  now += 1000
  assert.deepEqual(await store.releaseFiles('p1', [sha(other)], week), [])
  now += week - 2000
  assert.deepEqual(await store.releaseFiles('p1', [sha(other)], week), [])
  // An undo names it again: off the list; deleted again later, the grace starts over.
  assert.deepEqual(await store.releaseFiles('p1', [sha(old), sha(other)], week), [])
  now += week
  assert.deepEqual(await store.releaseFiles('p1', [sha(other)], week), [])
  assert.deepEqual(await store.missingFiles('p1', [sha(old)]), [])
  now += week
  assert.deepEqual(await store.releaseFiles('p1', [sha(other)], week), [sha(old)])
  assert.deepEqual(await readdir(join(store.root, 'p1', 'sheets')), [`${sha(other)}.pdf`])
})

test('a flush writes only matching sheets, answers each, and keeps summaries beside the records', async () => {
  const store = new ProjectSheetFolders(await working())
  assert.deepEqual(
    await store.saveRecords('p1', [item('s1', null, 'r1', '{"n":1}'), item('A 2', null, 'r2')]),
    [
      { sheetId: 's1', status: 'saved', revision: 'r1' },
      { sheetId: 'A 2', status: 'saved', revision: 'r2' },
    ],
  )
  assert.deepEqual(await store.sheetIds('p1'), ['A 2', 's1'])
  assert.deepEqual(await store.summaries('p1'), ['{"n":1}'])
  assert.deepEqual(
    await store.saveRecords('p1', [item('s1', 'r1', 'r3'), item('A 2', 'old', 'r4')]),
    [
      { sheetId: 's1', status: 'saved', revision: 'r3' },
      { sheetId: 'A 2', status: 'conflict', revision: 'r2' },
    ],
  )
  const read = await store.readRecords('p1', ['s1', 'A 2', 'none'])
  assert.deepEqual(Object.keys(read).sort(), ['A 2', 's1'])
  assert.equal(JSON.parse(read.s1).revision, 'r3')
  assert.equal(JSON.parse(read['A 2']).revision, 'r2')
  // s1 written without a summary: its summary is removed. A deletion removes both.
  assert.deepEqual(await store.summaries('p1'), [])
  await store.saveRecords('p1', [item('A 2', 'r2', null)])
  assert.deepEqual(await store.sheetIds('p1'), ['s1'])
  assert.equal(
    await readFile(join(store.root, 'p1', 'pending.json'), 'utf8').catch(() => null),
    null,
  )
  // A second store (the next start) reads revisions from the files.
  const again = new ProjectSheetFolders(store.root)
  assert.deepEqual(await again.saveRecords('p1', [item('s1', 'r1', 'r9')]), [
    { sheetId: 's1', status: 'conflict', revision: 'r3' },
  ])
})

test('the sheets of every flush are listed as unwritten until marked written', async () => {
  const store = new ProjectSheetFolders(await working())
  await store.saveRecords('p1', [item('s1', null, 'r1'), item('s2', null, 'r2')])
  await store.saveRecords('p1', [item('s3', null, 'r3'), item('s9', 'x', 'r4')])
  assert.deepEqual((await store.unwritten('p1')).sort(), ['s1', 's2', 's3'])
  await store.markWritten('p1', ['s1', 's3'])
  assert.deepEqual(await store.unwritten('p1'), ['s2'])
  await store.markWritten('p1', ['s2'])
  assert.deepEqual(await store.unwritten('p1'), [])
})

test('a journal left by a crash between record files is replayed on the next use and at start', async () => {
  const root = await working()
  const folder = join(root, 'p1')
  await mkdir(join(folder, 'records'), { recursive: true })
  // s1 was written before the crash, s2 not: the journal holds both final contents.
  await writeFile(join(folder, 'records', 's1.json'), records('s1', 'r2'))
  await writeFile(
    join(folder, 'pending.json'),
    JSON.stringify({
      format: 1,
      items: [
        { sheetId: 's1', records: records('s1', 'r2'), summary: null },
        { sheetId: 's2', records: records('s2', 'r3'), summary: '{"n":2}' },
      ],
    }),
  )
  const store = new ProjectSheetFolders(root)
  const read = await store.readRecords('p1', ['s1', 's2'])
  assert.equal(JSON.parse(read.s2).revision, 'r3')
  assert.deepEqual(await store.summaries('p1'), ['{"n":2}'])
  assert.deepEqual((await store.unwritten('p1')).sort(), ['s1', 's2'])
  assert.deepEqual(await readdir(folder).then((names) => names.includes('pending.json')), false)
  assert.deepEqual(await store.recover(), [
    { projectId: 'p1', status: 'replayed', sheetIds: ['s1', 's2'] },
  ])
  // At start: recover settles every folder without waiting for a use.
  await writeFile(
    join(root, 'p1', 'pending.json'),
    JSON.stringify({
      format: 1,
      items: [{ sheetId: 's3', records: records('s3', 'r1'), summary: null }],
    }),
  )
  assert.deepEqual(await new ProjectSheetFolders(root).recover(), [
    { projectId: 'p1', status: 'replayed', sheetIds: ['s3'] },
  ])
  assert.deepEqual(await new ProjectSheetFolders(root).sheetIds('p1'), ['s1', 's2', 's3'])
})

test('an unreadable journal is set aside and reported, not applied', async () => {
  const root = await working()
  await mkdir(join(root, 'p1'), { recursive: true })
  await writeFile(join(root, 'p1', 'pending.json'), '{"format":1,"items":[{')
  const store = new ProjectSheetFolders(root, { now: () => 42 })
  assert.deepEqual(await store.recover(), [{ projectId: 'p1', status: 'unreadable', sheetIds: [] }])
  assert.deepEqual((await readdir(join(root, 'p1'))).sort(), ['pending.unreadable-42.json'])
  assert.deepEqual(await store.sheetIds('p1'), [])
})

test('projects with sheets are listed; deleting one keeps its project.json', async () => {
  const store = new ProjectSheetFolders(await working())
  await store.saveRecords('p1', [item('s1', null, 'r1')])
  const bytes = new Uint8Array([7])
  await store.writeFile('p2', sha(bytes), bytes)
  await mkdir(join(store.root, 'design-1'), { recursive: true })
  await writeFile(join(store.root, 'p1', 'project.json'), '{}')
  assert.deepEqual(await store.projectIds(), ['p1', 'p2'])
  await store.deleteProject('p1')
  assert.deepEqual(await readdir(join(store.root, 'p1')), ['project.json'])
  assert.deepEqual(await store.projectIds(), ['p2'])
  assert.deepEqual(await store.saveRecords('p1', [item('s1', null, 'r5')]), [
    { sheetId: 's1', status: 'saved', revision: 'r5' },
  ])
})

test('flush items from the renderer are checked for shape', () => {
  const ok = item('s1', null, 'r1', '{}')
  assert.deepEqual(sheetFlushItems([{ ...ok, extra: 1 }]), [ok])
  for (const bad of [
    null,
    {},
    [{ ...ok, sheetId: 1 }],
    [{ ...ok, records: null }],
    [{ ...ok, summary: 3 }],
  ])
    assert.throws(() => sheetFlushItems(bad))
})

test('the projects with unwritten sheets: the project-sheets unwritten-changes source (PS-12)', async () => {
  const store = new ProjectSheetFolders(await working())
  await store.saveRecords('p1', [item('s1', null, 'r1')])
  await store.saveRecords('p2', [item('s1', null, 'r1')])
  assert.deepEqual(await store.unwrittenProjects(['p1', 'p2', 'p3', '../bad']), ['p1', 'p2'])
  await store.markWritten('p2', ['s1'])
  assert.deepEqual(await store.unwrittenProjects(['p1', 'p2']), ['p1'])
  assert.deepEqual(await store.unwrittenProjects([]), [])
  assert.match(store.sheetFilePath('p1', 'a'.repeat(64)), /p1[\\/]sheets[\\/]a{64}\.pdf$/)
  assert.throws(() => store.sheetFilePath('p1', 'nope'))
})

test('the intake journal: one file per entry, compare-and-swap on its revision (IR-7)', async () => {
  const root = await working()
  const store = new ProjectSheetFolders(root)
  const entry = (revision: number) => JSON.stringify({ id: 'drop1', projectId: 'p1', revision })
  assert.deepEqual(await store.putIntakeJournal('p1', 'drop1', 2, entry(2)), {
    status: 'stale',
    stored: null,
  })
  assert.deepEqual(await store.putIntakeJournal('p1', 'drop1', 1, entry(1)), { status: 'written' })
  assert.deepEqual(await store.putIntakeJournal('p1', 'drop1', 2, entry(2)), { status: 'written' })
  assert.deepEqual(await store.putIntakeJournal('p1', 'drop1', 2, entry(2)), {
    status: 'stale',
    stored: entry(2),
  })
  await assert.rejects(store.putIntakeJournal('p1', 'drop1', 3, entry(4)))
  await assert.rejects(store.putIntakeJournal('p1', '../x', 1, entry(1)))
  assert.deepEqual(await readdir(join(root, 'p1', 'intake')), ['drop1.json'])
  await store.putIntakeJournal('p2', 'drop2', 1, entry(1))
  assert.deepEqual(await store.intakeJournals('p1'), [entry(2)])
  assert.equal((await store.intakeJournals(null)).length, 2)
  assert.deepEqual(await store.projectIds(), ['p1', 'p2'])

  await store.deleteIntakeJournal('p1', 'drop1')
  assert.deepEqual(await store.intakeJournals('p1'), [])
  await store.deleteProject('p2')
  assert.deepEqual(await store.projectIds(), [])
})

const syncOf = async (store: ProjectSheetFolders, projectId = 'p1') =>
  JSON.parse((await store.readSync(projectId)) ?? 'null')
const seen = (cloudRevision: number, pushedRevision: string | null) => ({
  cloudRevision,
  pushedRevision,
})

test('readSummaries reads only the sheets asked for, leaving out those with none', async () => {
  const store = new ProjectSheetFolders(await working())
  await store.saveRecords('p1', [
    item('s1', null, 'r1', '{"n":1}'),
    item('s2', null, 'r2', '{"n":2}'),
    item('s3', null, 'r3'),
  ])
  assert.deepEqual(await store.readSummaries('p1', ['s2', 's3', 'gone']), ['{"n":2}'])
})

test('sync.json holds what was applied and removes the journal', async () => {
  const store = new ProjectSheetFolders(await working())
  assert.equal(await store.readSync('p1'), null)
  await store.applySync(
    'p1',
    JSON.stringify({
      files: [['a', { status: 'held' }]],
      sheets: [
        ['s1', seen(1, 'r1')],
        ['s2', seen(2, 'r2')],
      ],
    }),
  )
  await store.applySync(
    'p1',
    JSON.stringify({
      sheets: [
        ['s1', seen(3, 'r3')],
        ['s2', null],
      ],
    }),
  )
  assert.deepEqual(await syncOf(store), {
    format: 1,
    files: [['a', { status: 'held' }]],
    sheets: [['s1', seen(3, 'r3')]],
  })
  const names = await readdir(join(store.root, 'p1'))
  assert.deepEqual(names, ['sync.json'])
  // A new run reads the same.
  assert.deepEqual(await syncOf(new ProjectSheetFolders(store.root)), await syncOf(store))
})

test('an interrupted sync write is replayed by the next use, keeping what was there', async () => {
  const root = await working()
  const folder = join(root, 'p1')
  await mkdir(folder, { recursive: true })
  // The crash came after the journal and before `sync.json`.
  await writeFile(
    join(folder, 'sync.json'),
    JSON.stringify({
      format: 1,
      files: [],
      sheets: [
        ['s1', seen(1, 'r1')],
        ['s2', seen(1, 'r2')],
      ],
    }),
  )
  await writeFile(
    join(folder, 'sync.pending.json'),
    JSON.stringify({
      sheets: [
        ['s1', seen(2, 'r3')],
        ['s2', null],
      ],
      files: [['a', { status: 'held' }]],
    }),
  )
  const store = new ProjectSheetFolders(root)
  assert.deepEqual(await syncOf(store), {
    format: 1,
    files: [['a', { status: 'held' }]],
    sheets: [['s1', seen(2, 'r3')]],
  })
  assert.deepEqual(await readdir(folder), ['sync.json'])
})

test('a crash after sync.json was written and before the journal went replays to the same', async () => {
  const root = await working()
  const folder = join(root, 'p1')
  await mkdir(folder, { recursive: true })
  const patch = { sheets: [['s1', seen(2, 'r3')]] }
  await writeFile(
    join(folder, 'sync.json'),
    JSON.stringify({ format: 1, files: [], sheets: patch.sheets }),
  )
  await writeFile(join(folder, 'sync.pending.json'), JSON.stringify(patch))
  const store = new ProjectSheetFolders(root)
  assert.deepEqual((await syncOf(store)).sheets, patch.sheets)
  assert.deepEqual(await readdir(folder), ['sync.json'])
})

test('a sync write that fails rejects, and its journal is applied by the next use', async () => {
  const root = await working()
  const store = new ProjectSheetFolders(root)
  await store.applySync('p1', JSON.stringify({ sheets: [['s1', seen(1, 'r1')]] }))
  // `sync.json` cannot be replaced while a folder stands in its way.
  const path = join(root, 'p1', 'sync.json')
  const kept = await readFile(path, 'utf8')
  await rm(path)
  await mkdir(path)
  await assert.rejects(store.applySync('p1', JSON.stringify({ sheets: [['s2', seen(2, 'r2')]] })))
  await rm(path, { recursive: true })
  await writeFile(path, kept)
  assert.deepEqual((await syncOf(store)).sheets, [
    ['s1', seen(1, 'r1')],
    ['s2', seen(2, 'r2')],
  ])
})

test('a journal cut short leaves sync.json alone and is set aside', async () => {
  const root = await working()
  const folder = join(root, 'p1')
  await mkdir(folder, { recursive: true })
  const stored = { format: 1, files: [], sheets: [['s1', seen(1, 'r1')]] }
  await writeFile(join(folder, 'sync.json'), JSON.stringify(stored))
  await writeFile(join(folder, 'sync.pending.json'), '{"sheets":[[')
  const store = new ProjectSheetFolders(root, { now: () => 42 })
  assert.deepEqual(await syncOf(store), stored)
  assert.deepEqual((await readdir(folder)).sort(), ['sync.json', 'sync.pending.unreadable-42.json'])
})

test('an unreadable sync.json is set aside and reads as none', async () => {
  const root = await working()
  const folder = join(root, 'p1')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'sync.json'), '{"format":1,"fil')
  const store = new ProjectSheetFolders(root, { now: () => 42 })
  assert.equal(await store.readSync('p1'), null)
  assert.deepEqual(await readdir(folder), ['sync.unreadable-42.json'])
  await store.applySync('p1', JSON.stringify({ sheets: [['s1', seen(1, 'r1')]] }))
  assert.deepEqual((await syncOf(store)).sheets, [['s1', seen(1, 'r1')]])
})

test('heads.json is written whole, apart from sync.json, and goes with the project', async () => {
  const store = new ProjectSheetFolders(await working())
  assert.equal(await store.readHeads('p1'), null)
  await store.writeHeads('p1', '{"format":1,"heads":[]}')
  assert.equal(await store.readHeads('p1'), '{"format":1,"heads":[]}')
  assert.equal(await store.readSync('p1'), null)
  await assert.rejects(store.writeHeads('p1', 7))
  await store.deleteProject('p1')
  assert.equal(await store.readHeads('p1'), null)
})

test('a change that is not a patch is refused and writes nothing', async () => {
  const store = new ProjectSheetFolders(await working())
  for (const bad of [null, 7, '{', '[]', '{"sheets":[["s1"]]}', '{"files":"x"}'])
    await assert.rejects(store.applySync('p1', bad))
  assert.equal(await store.readSync('p1'), null)
  await assert.rejects(store.readSync('../p1'))
})

test('sync state goes with the project and lists none', async () => {
  const store = new ProjectSheetFolders(await working())
  await store.applySync('p1', JSON.stringify({ sheets: [['s1', seen(1, 'r1')]] }))
  assert.deepEqual(await store.projectIds(), [])
  await store.saveRecords('p1', [item('s1', null, 'r1')])
  assert.deepEqual(await store.projectIds(), ['p1'])
  // The sheet flush's own journal and the sync journal do not touch one another.
  assert.deepEqual((await syncOf(store)).sheets, [['s1', seen(1, 'r1')]])
  await store.deleteProject('p1')
  assert.equal(await store.readSync('p1'), null)
  assert.deepEqual(await readdir(join(store.root, 'p1')), [])
})
