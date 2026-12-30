import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { ChunkedWrites } from './chunked-write.ts'

const folders: string[] = []
const folder = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-chunked-'))
  folders.push(path)
  return path
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

const text = (value: string) => new TextEncoder().encode(value)

test('pieces are appended in order and renamed over the target at the end', async () => {
  const dir = await folder()
  const target = join(dir, 'Out.rvt')
  await writeFile(target, 'old')
  const writes = new ChunkedWrites()
  const token = await writes.begin(target, 1)
  await Promise.all([writes.write(token, text('one '), 1), writes.write(token, text('two '), 1)])
  await writes.write(token, text('three'), 1)
  assert.equal(await readFile(target, 'utf8'), 'old')
  await writes.end(token, 1)
  assert.equal(await readFile(target, 'utf8'), 'one two three')
  assert.deepEqual(await readdir(dir), ['Out.rvt'])
  assert.equal(writes.size, 0)
})

test('an abort removes the temporary file and leaves the target as it was', async () => {
  const dir = await folder()
  const target = join(dir, 'Out.rvt')
  await writeFile(target, 'old')
  const writes = new ChunkedWrites()
  const token = await writes.begin(target, 1)
  await writes.write(token, text('partial'), 1)
  await writes.abort(token, 1)
  assert.equal(await readFile(target, 'utf8'), 'old')
  assert.deepEqual(await readdir(dir), ['Out.rvt'])
  await assert.rejects(writes.write(token, text('more'), 1))
})

test('another window cannot continue or abort a write it did not begin', async () => {
  const dir = await folder()
  const writes = new ChunkedWrites()
  const token = await writes.begin(join(dir, 'Out.rvt'), 1)
  await assert.rejects(writes.write(token, text('x'), 2))
  await assert.rejects(writes.end(token, 2))
  await writes.abort(token, 2)
  assert.equal(writes.size, 1)
  await writes.end(token, 1)
  assert.equal(await readFile(join(dir, 'Out.rvt'), 'utf8'), '')
})

test('a window that goes away drops only its own unfinished writes', async () => {
  const dir = await folder()
  const writes = new ChunkedWrites()
  const gone = await writes.begin(join(dir, 'a.rvt'), 1)
  await writes.write(gone, text('a'), 1)
  const kept = await writes.begin(join(dir, 'b.rvt'), 2)
  await writes.abortOwner(1)
  assert.equal(writes.size, 1)
  await writes.end(kept, 2)
  assert.deepEqual(await readdir(dir), ['b.rvt'])
})

test('a failed finish removes the temporary file', async () => {
  const dir = await folder()
  // A folder in the target's place cannot be replaced: the rename fails after the bytes were written.
  const busy = join(dir, 'busy.rvt')
  await mkdir(busy)
  await writeFile(join(busy, 'inside'), 'x')
  const writes = new ChunkedWrites()
  const token = await writes.begin(busy, 1)
  await writes.write(token, text('bytes'), 1)
  await assert.rejects(writes.end(token, 1))
  assert.deepEqual(await readdir(dir), ['busy.rvt'])
  assert.equal(writes.size, 0)
})
