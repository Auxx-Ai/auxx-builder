import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  AppSettings,
  newDocumentFolder,
  normalizeSettings,
  RecentFiles,
  withRecent,
} from './recent-files.ts'

const folders: string[] = []
const folder = async () => {
  const path = await mkdtemp(join(tmpdir(), 'auxx-recent-'))
  folders.push(path)
  return path
}
after(() => Promise.all(folders.map((path) => rm(path, { recursive: true, force: true }))))

test('the newest file comes first, once, and the list is capped', () => {
  assert.deepEqual(withRecent(['/b', '/a'], '/a'), ['/a', '/b'])
  assert.deepEqual(withRecent(['/b', '/c'], '/a', 2), ['/a', '/b'])
})

test('recent files are kept in a file and missing ones are left out of the list', async () => {
  const dir = await folder()
  const existing = new Set(['/x/One.auxx', '/x/Two.auxx'])
  const recent = new RecentFiles(join(dir, 'recent.json'), async (path) => existing.has(path))
  await recent.add('/x/One.auxx')
  await recent.add('/x/Gone.auxx')
  await recent.add('/x/Two.auxx')
  assert.deepEqual(await recent.list(), [
    { path: '/x/Two.auxx', name: 'Two.auxx' },
    { path: '/x/One.auxx', name: 'One.auxx' },
  ])
  const again = new RecentFiles(join(dir, 'recent.json'), async () => true)
  assert.equal((await again.list()).length, 3)
  await again.remove('/x/One.auxx')
  const removed = new RecentFiles(join(dir, 'recent.json'), async () => true)
  assert.deepEqual(
    (await removed.list()).map((file) => file.path),
    ['/x/Two.auxx', '/x/Gone.auxx'],
  )
})

const base = { newDocumentFolder: null, lastFolders: {} }

test('settings default to a 5 minute interval and keep only valid values', async () => {
  assert.deepEqual(normalizeSettings(null), { fileWriteIntervalMinutes: 5, ...base })
  assert.deepEqual(normalizeSettings({ fileWriteIntervalMinutes: null, other: 1 }), {
    fileWriteIntervalMinutes: null,
    ...base,
  })
  assert.deepEqual(normalizeSettings({ fileWriteIntervalMinutes: 7 }), {
    fileWriteIntervalMinutes: 5,
    ...base,
  })
  assert.deepEqual(
    normalizeSettings({
      newDocumentFolder: 'relative',
      lastFolders: { pdf: '/Users/me/Plans', design: 4, other: '/x' },
    }),
    {
      fileWriteIntervalMinutes: 5,
      newDocumentFolder: null,
      lastFolders: { pdf: '/Users/me/Plans' },
    },
  )
  const dir = await folder()
  const file = join(dir, 'settings.json')
  await writeFile(file, 'not json')
  const settings = new AppSettings(file)
  assert.deepEqual(await settings.get(), { fileWriteIntervalMinutes: 5, ...base })
  await settings.set({ fileWriteIntervalMinutes: 15 })
  assert.equal(JSON.parse(await readFile(file, 'utf8')).fileWriteIntervalMinutes, 15)
  assert.deepEqual(await new AppSettings(file).get(), { fileWriteIntervalMinutes: 15, ...base })
})

test('a new document starts in the default folder, else the last used, else Documents (D9)', async () => {
  const exists = async (path: string) => path !== '/gone'
  const settings = { ...normalizeSettings(null), lastFolders: { pdf: '/last' } }
  assert.equal(await newDocumentFolder(settings, 'pdf', '/docs', exists), '/last')
  assert.equal(await newDocumentFolder(settings, 'design', '/docs', exists), '/docs')
  assert.equal(
    await newDocumentFolder({ ...settings, newDocumentFolder: '/chosen' }, 'pdf', '/docs', exists),
    '/chosen',
  )
  assert.equal(
    await newDocumentFolder({ ...settings, lastFolders: { pdf: '/gone' } }, 'pdf', '/docs', exists),
    '/docs',
  )
})

test('cost books and estimates keep their own last used folders (ES-S4)', async () => {
  const settings = normalizeSettings({
    lastFolders: { 'cost-book': '/Users/me/Books', estimate: '/Users/me/Bids', pdf: 'relative' },
  })
  assert.deepEqual(settings.lastFolders, {
    'cost-book': '/Users/me/Books',
    estimate: '/Users/me/Bids',
  })
  const exists = async () => true
  assert.equal(await newDocumentFolder(settings, 'cost-book', '/docs', exists), '/Users/me/Books')
  assert.equal(await newDocumentFolder(settings, 'estimate', '/docs', exists), '/Users/me/Bids')
  assert.equal(await newDocumentFolder(settings, 'design', '/docs', exists), '/docs')
})
