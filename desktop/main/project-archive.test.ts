import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { unzipSync } from 'fflate'
import {
  archiveExportRequest,
  exportProjectArchive,
  auxxHeadOf,
  importProjectArchive,
  readArchiveProject,
  readAuxxHead,
} from './project-archive.ts'
import { ProjectSheetFolders } from './project-sheets.ts'

const folders: string[] = []
const temp = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-archive-'))
  folders.push(path)
  return path
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const pdf = (n: number) => new TextEncoder().encode(`%PDF-1.7 sheet ${n} ${'x'.repeat(n * 50)}`)

test('a project folder is exported to an .auxx archive and imported into another project', async () => {
  const root = await temp()
  const sheets = new ProjectSheetFolders(join(root, 'working'))
  const files = Array.from({ length: 5 }, (_, n) => pdf(n + 1))
  const ids = files.map(sha)
  for (const [n, bytes] of files.entries()) await sheets.writeFile('p1', ids[n], bytes)
  const absent = sha(new Uint8Array([9]))
  const image = new Uint8Array([1, 2, 3])
  const projectJson = JSON.stringify({ documentId: 'p1', projectSchemaVersion: 22 })
  const recordsJsonl = `${JSON.stringify({ sheetId: 's-1' })}\n`
  const path = join(root, 'Tower.auxx')
  const answer = await exportProjectArchive(
    sheets,
    'p1',
    {
      path,
      projectJson,
      recordsJsonl,
      sha256s: [...ids, absent, ids[0]],
      assets: [{ id: sha(image), mime: 'image/png', bytes: image }],
    },
    '0.1.38',
  )
  assert.deepEqual(answer.sheets, ids)
  assert.deepEqual(answer.missing, [absent])
  const zip = new Uint8Array(await readFile(path))
  assert.equal(answer.bytes, zip.length)
  // No temporary file is left beside it.
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.endsWith('.tmp')),
    [],
  )
  const entries = unzipSync(zip)
  const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']))
  assert.equal(manifest.formatVersion, 11)
  assert.equal(manifest.appVersion, '0.1.38')
  assert.deepEqual(manifest.missing, [absent])
  for (const [n, id] of ids.entries()) assert.deepEqual(entries[`sheets/${id}.pdf`], files[n])

  assert.equal(await readArchiveProject(path), projectJson)
  const imported = await importProjectArchive(sheets, 'p2', path)
  assert.equal(imported.projectJson, projectJson)
  assert.equal(imported.recordsJsonl, recordsJsonl)
  assert.deepEqual(imported.assets, [{ id: sha(image), mime: 'image/png', bytes: image }])
  assert.deepEqual(imported.sheets, ids)
  assert.deepEqual(imported.missing, [absent])
  assert.deepEqual(await sheets.missingFiles('p2', ids), [])
  for (const [n, id] of ids.entries()) assert.deepEqual(await sheets.readFile('p2', id), files[n])
})

test('the archive refuses bad requests, paths and damaged files', async () => {
  const root = await temp()
  const sheets = new ProjectSheetFolders(join(root, 'working'))
  const request = {
    path: join(root, 'A.auxx'),
    projectJson: '{}',
    recordsJsonl: null,
    sha256s: [],
    assets: [],
  }
  assert.deepEqual(archiveExportRequest(request), request)
  assert.throws(() => archiveExportRequest({ ...request, path: join(root, 'A.txt') }))
  assert.throws(() => archiveExportRequest({ ...request, sha256s: ['../x'] }))
  assert.throws(() => archiveExportRequest({ ...request, assets: [{ id: 'x' }] }))
  await assert.rejects(exportProjectArchive(sheets, '../up', request, '1'))
  await assert.rejects(readArchiveProject(join(root, 'A.pdf')), /Only an \.auxx/)
  await assert.rejects(importProjectArchive(sheets, 'p1', join(root, 'A.txt')))

  // A sheet file whose bytes are not its name: refused, nothing past it is written.
  const good = pdf(1)
  await sheets.writeFile('p1', sha(good), good)
  await exportProjectArchive(sheets, 'p1', { ...request, sha256s: [sha(good)] }, '1')
  const zip = new Uint8Array(await readFile(request.path))
  const name = Buffer.from(`sheets/${sha(good)}.pdf`)
  const at = Buffer.from(zip).indexOf(name) + name.length
  zip[at + 2] ^= 0xff
  const damaged = join(root, 'Damaged.auxx')
  await writeFile(damaged, zip)
  await assert.rejects(importProjectArchive(sheets, 'p3', damaged), /damaged/)
  assert.deepEqual(await sheets.missingFiles('p3', [sha(good)]), [sha(good)])
})

test('an .auxx file’s format and kind are read from its first bytes (Open, PS-12)', async () => {
  const root = await temp()
  const sheets = new ProjectSheetFolders(join(root, 'working'))
  const bytes = pdf(3)
  await sheets.writeFile('p1', sha(bytes), bytes)
  const path = join(root, 'Tower.auxx')
  const answer = await exportProjectArchive(
    sheets,
    'p1',
    {
      path,
      projectJson: JSON.stringify({ documentId: 'p1' }),
      recordsJsonl: null,
      sha256s: [sha(bytes)],
      assets: [],
    },
    '0.1.38',
  )
  assert.deepEqual(await readAuxxHead(path), {
    bytes: answer.bytes,
    formatVersion: 11,
    kind: 'project',
  })
  // Only the first bytes are needed: a cut file still says what it is.
  const zip = new Uint8Array(await readFile(path))
  assert.deepEqual(auxxHeadOf(zip.subarray(0, 200)), { formatVersion: 11, kind: 'project' })
  // A stored (not deflated) manifest, as fflate may write one.
  const manifest = new TextEncoder().encode('{"format":"auxx","formatVersion":2,"kind":"pdf"}')
  const name = new TextEncoder().encode('manifest.json')
  const stored = new Uint8Array(30 + name.length + manifest.length)
  stored.set([0x50, 0x4b, 0x03, 0x04])
  stored[26] = name.length
  stored.set(name, 30)
  stored.set(manifest, 30 + name.length)
  assert.deepEqual(auxxHeadOf(stored), { formatVersion: 2, kind: 'pdf' })
  // Not a zip, or another first entry: nothing said.
  assert.equal(auxxHeadOf(new TextEncoder().encode('%PDF-1.7')), null)
  const other = stored.slice()
  other.set(new TextEncoder().encode('project.json!'), 30)
  assert.equal(auxxHeadOf(other), null)
  await assert.rejects(readAuxxHead(join(root, 'A.pdf')), /Only an \.auxx/)
})
