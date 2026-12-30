import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { changedOnDisk, fileStamp, temporaryPathFor, writeFileAtomic } from './atomic-write.ts'

const folders: string[] = []
const folder = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-atomic-'))
  folders.push(path)
  return path
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

test('a write replaces the file and leaves no temporary file behind', async () => {
  const dir = await folder()
  const target = join(dir, 'Smith garage.auxx')
  await writeFile(target, 'old')
  await writeFileAtomic(target, new TextEncoder().encode('new contents'))
  assert.equal(await readFile(target, 'utf8'), 'new contents')
  assert.deepEqual(await readdir(dir), ['Smith garage.auxx'])
})

test('a failed write leaves the target as it was and removes the temporary file', async () => {
  const dir = await folder()
  await assert.rejects(writeFileAtomic(join(dir, 'missing', 'file.auxx'), new Uint8Array([1])))
  assert.deepEqual(await readdir(dir), [])
  // A folder in the target's place cannot be replaced: the rename fails after the bytes were written.
  const busy = join(dir, 'busy.auxx')
  await mkdir(busy)
  await writeFile(join(busy, 'inside'), 'x')
  await assert.rejects(writeFileAtomic(busy, new Uint8Array([1])))
  assert.deepEqual(await readdir(dir), ['busy.auxx'])
  assert.deepEqual(await readdir(busy), ['inside'])
})

test('the temporary file is hidden beside the target', () => {
  assert.match(temporaryPathFor('/a/b/Plan.auxx'), /^\/a\/b\/\.Plan\.auxx\.[0-9a-f]{8}\.tmp$/)
})

test('a change of size or modification time is a change on disk; a missing file is not', async () => {
  const dir = await folder()
  const target = join(dir, 'f.auxx')
  await writeFile(target, 'abc')
  const known = await fileStamp(target)
  assert.ok(known)
  assert.equal(changedOnDisk(known, await fileStamp(target)), false)
  await writeFile(target, 'abcd')
  assert.equal(changedOnDisk(known, await fileStamp(target)), true)
  const same = await fileStamp(target)
  await utimes(target, new Date(), new Date(Date.now() + 60_000))
  assert.equal(changedOnDisk(same, await fileStamp(target)), true)
  assert.equal(changedOnDisk(known, await fileStamp(join(dir, 'gone.auxx'))), false)
  assert.equal(changedOnDisk(null, known), false)
})
