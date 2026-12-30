import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import {
  parseOnlineOnlyList,
  parseStatFlags,
  SF_DATALESS,
  scanFolder,
  windowsOnlineOnlyCommand,
} from './scan.ts'

let root = ''

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'auxx-scan-'))
  await mkdir(join(root, 'Addendum 2', 'Deep'), { recursive: true })
  await mkdir(join(root, '.Trash'))
  await writeFile(join(root, 'A1.pdf'), 'a1')
  await writeFile(join(root, 'Notes.txt'), 'x')
  await writeFile(join(root, '~$A1.pdf'), 'lock')
  await writeFile(join(root, 'A3.pdf.partial'), 'x')
  await writeFile(join(root, 'Addendum 2', 'A2.1.PDF'), 'a21')
  await writeFile(join(root, 'Addendum 2', 'Deep', 'S1.pdf'), 's1')
  await writeFile(join(root, '.Trash', 'Old.pdf'), 'old')
  await mkdir(join(root, 'Elsewhere'))
  await writeFile(join(root, 'Elsewhere', 'Linked.pdf'), 'l')
  // Links are never followed: neither a linked file nor a linked folder.
  await symlink(join(root, 'Elsewhere', 'Linked.pdf'), join(root, 'Link.pdf'))
  await symlink(join(root, 'Elsewhere'), join(root, 'LinkedFolder'))
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

const paths = (result: Awaited<ReturnType<typeof scanFolder>>) =>
  result.status === 'complete' ? result.files.map((file) => file.relativePath) : result.status

test('lists PDFs recursively with / paths; no links, hidden folders or temporary names', async () => {
  const result = await scanFolder({ root, includeSubfolders: true })
  assert.deepEqual(paths(result), [
    'A1.pdf',
    'Addendum 2/A2.1.PDF',
    'Addendum 2/Deep/S1.pdf',
    'Elsewhere/Linked.pdf',
  ])
  assert.equal(result.status === 'complete' && result.files[0]?.size, 2)
  assert.equal(result.status === 'complete' && Number.isInteger(result.files[0]?.mtimeMs), true)
})

test('PF1: without subfolders only the folder itself', async () => {
  assert.deepEqual(paths(await scanFolder({ root, includeSubfolders: false })), ['A1.pdf'])
})

test('PF10: a root that cannot be listed is unreachable, an empty one is complete', async () => {
  const missing = await scanFolder({ root: join(root, 'Gone'), includeSubfolders: true })
  assert.deepEqual(
    [missing.status, missing.status !== 'complete' && missing.code],
    ['unreachable', 'ENOENT'],
  )
  const notFolder = await scanFolder({ root: join(root, 'A1.pdf'), includeSubfolders: true })
  assert.equal(notFolder.status, 'unreachable')
  const empty = join(root, 'Empty')
  await mkdir(empty)
  assert.deepEqual(paths(await scanFolder({ root: empty, includeSubfolders: true })), [])
})

test('PF5: probed files are opened (not read); an openable file is not locked', async () => {
  const result = await scanFolder({ root, includeSubfolders: false, probe: ['A1.pdf'] })
  assert.equal(result.status === 'complete' && result.files[0]?.locked, undefined)
})

test('progress is reported while listing', async () => {
  let reported = 0
  await scanFolder({ root, includeSubfolders: true }, { onProgress: (n) => (reported = n) })
  assert.ok(reported > 0)
})

test('macOS: a file with a size and no blocks is checked for SF_DATALESS in one batch', async () => {
  const folder = join(root, 'Cloud')
  await mkdir(folder)
  await writeFile(join(folder, 'Local.pdf'), 'local')
  // A sparse file: a size, no blocks (as a dataless file has).
  await writeFile(join(folder, 'Online.pdf'), '')
  await truncate(join(folder, 'Online.pdf'), 1_000_000)
  const calls: string[][] = []
  const result = await scanFolder(
    { root: folder, includeSubfolders: false, probe: ['Online.pdf', 'Local.pdf'] },
    {
      platform: 'darwin',
      run: async (file, args) => {
        calls.push([file, ...args])
        return `${SF_DATALESS.toString(16)}\n`
      },
    },
  )
  assert.equal(result.status, 'complete')
  if (result.status !== 'complete') return
  const online = result.files.find((file) => file.relativePath === 'Online.pdf')
  const local = result.files.find((file) => file.relativePath === 'Local.pdf')
  // Only on file systems that keep sparse files without blocks (APFS does).
  if (calls.length) {
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.at(-1), join(folder, 'Online.pdf'))
    assert.equal(online?.onlineOnly, true)
  }
  assert.equal(local?.onlineOnly, undefined)
})

test('stat -f %Xf output is parsed as hexadecimal flags', () => {
  assert.deepEqual(parseStatFlags('0\n40000000\n20\n'), [0, SF_DATALESS, 0x20])
})

test('Windows: one PowerShell listing of online-only PDFs, parsed to relative paths', () => {
  const [file, args] = windowsOnlineOnlyCommand("\\\\?\\UNC\\fs01\\Bob's Jobs", true)
  assert.equal(file, 'powershell.exe')
  const script = args.at(-1) ?? ''
  assert.match(script, /-LiteralPath '\\\\\?\\UNC\\fs01\\Bob''s Jobs'/)
  assert.match(script, / -Recurse /)
  assert.match(script, /-band 4460544/)
  assert.doesNotMatch(windowsOnlineOnlyCommand('C:\\x', false)[1].at(-1) ?? '', /-Recurse/)
  assert.deepEqual(
    parseOnlineOnlyList(
      [
        '\\\\?\\C:\\Users\\me\\OneDrive\\Jobs\\A.pdf',
        'C:\\Users\\me\\OneDrive\\Jobs\\Add 2\\B.pdf',
        'C:\\Users\\me\\OneDrive\\Other\\C.pdf',
        '',
      ].join('\r\n'),
      '\\\\?\\C:\\Users\\me\\OneDrive\\Jobs',
    ),
    ['A.pdf', 'Add 2/B.pdf'],
  )
})
