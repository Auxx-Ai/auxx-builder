import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeBindings,
  applyScan,
  classifyFolder,
  emptyListing,
  type FolderListing,
  fileState,
  folderCounts,
  hintLocalPaths,
  folderFiles,
  isOfferablePath,
  isSafeRelativePath,
  isTemporaryName,
  type ListedFile,
  LOCAL_INTERVAL_MS,
  markAllSeen,
  mayStartScan,
  NETWORK_INTERVAL_MS,
  parseDropboxInfo,
  parseListing,
  pathsToProbe,
  providerPathOf,
  providerRoots,
  resolveInside,
  SETTLE_MS,
  STILL_COPYING_AFTER_MS,
  scanIntervalMs,
  serverOf,
  toRelativePath,
  UNREACHABLE_INTERVAL_MS,
  unreachableReason,
  watchesEvents,
  withIgnored,
  withKnownSources,
} from './project-folders-policy.ts'

const file = (relativePath: string, size = 100, mtimeMs = 1_000, extra = {}): ListedFile => ({
  relativePath,
  size,
  mtimeMs,
  ...extra,
})

/** Scans `files` at each time in turn, from an empty listing. */
function scanned(times: number[], files: (at: number) => ListedFile[], start?: FolderListing) {
  let listing = start ?? emptyListing('f1')
  for (const at of times) listing = applyScan(listing, files(at), { now: at })
  return listing
}

const states = (listing: FolderListing, now = 10 ** 9) =>
  Object.fromEntries(
    folderFiles(listing, { now, stillCopyingAfterMs: 0 }).map((f) => [f.relativePath, f.state]),
  )

test('temporary, lock and hidden names are never offered; only PDFs are', () => {
  for (const name of [
    '~$A2.1.pdf',
    '.~lock.A2.1.pdf#',
    '.DS_Store',
    '.hidden.pdf',
    'A2.1.pdf.tmp',
    'A2.1.TMP',
    'A2.1.pdf.partial',
    'A2.1.pdf.crdownload',
    'A2.1.pdf.download',
    'Thumbs.db',
  ])
    assert.equal(isTemporaryName(name), true, name)
  assert.equal(isTemporaryName('A2.1.pdf'), false)
  assert.equal(isOfferablePath('A2.1.pdf'), true)
  assert.equal(isOfferablePath('Addendum 2/A2.1.PDF'), true)
  assert.equal(isOfferablePath('Addendum 2/A2.1.dwg'), false)
  assert.equal(isOfferablePath('.Trash/A2.1.pdf'), false)
  assert.equal(isOfferablePath('Addendum 2/~$A2.1.pdf'), false)
  assert.equal(isOfferablePath('A2.1.pdf.partial'), false)
})

test('PF5: a file settles after the same stamp in two scans at least 10 s apart', () => {
  const at = [0, 5_000, 5_000 + SETTLE_MS]
  const listing = scanned(at, () => [file('A.pdf')])
  assert.equal(states(listing)['A.pdf'], 'arrived')
  // Two scans less than 10 s apart: still copying.
  assert.equal(states(scanned([0, SETTLE_MS - 1], () => [file('A.pdf')]))['A.pdf'], 'copying')
  // Network: two polls (2 minutes apart) settle it.
  assert.equal(states(scanned([0, NETWORK_INTERVAL_MS], () => [file('A.pdf')]))['A.pdf'], 'arrived')
})

test('PF5: a file still growing does not settle; a locked file does not either', () => {
  const growing = scanned([0, 20_000, 40_000], (at) => [file('A.pdf', 100 + at)])
  assert.equal(states(growing)['A.pdf'], 'copying')
  const locked = scanned([0, 20_000], () => [file('A.pdf', 100, 1_000, { locked: true })])
  assert.equal(states(locked)['A.pdf'], 'copying')
  // Once it opens, it settles on the next scan.
  const opened = applyScan(locked, [file('A.pdf')], { now: 30_000 })
  assert.equal(states(opened)['A.pdf'], 'arrived')
})

test('PF5: online-only files arrive at once and are marked so', () => {
  const listing = scanned([0], () => [file('A.pdf', 100, 1_000, { onlineOnly: true })])
  const [only] = folderFiles(listing, { now: 0 })
  assert.equal(only?.state, 'arrived')
  assert.equal(only?.onlineOnly, true)
  assert.deepEqual(pathsToProbe(listing), [])
})

test('PF5: copying files show as Still copying only after 10 minutes', () => {
  const listing = scanned([0, 20_000], (at) => [file('A.pdf', 100 + at)])
  assert.equal(folderFiles(listing, { now: 60_000 }).length, 0)
  const later = folderFiles(listing, { now: STILL_COPYING_AFTER_MS + 1 })
  assert.equal(later[0]?.state, 'copying')
  assert.equal(folderCounts(later).copying, 1)
  assert.deepEqual(pathsToProbe(listing), ['A.pdf'])
})

test('PF12: "Only files added from now" marks what is there seen; new files still arrive', () => {
  const first = scanned([0], () => [file('Old.pdf')])
  const seen = markAllSeen(first)
  const listing = scanned([20_000, 40_000], () => [file('Old.pdf'), file('New.pdf')], seen)
  assert.deepEqual(states(listing), { 'New.pdf': 'arrived', 'Old.pdf': 'seen' })
  // A seen file that is replaced is a new arrival.
  const replaced = scanned([60_000, 80_000], () => [file('Old.pdf', 200), file('New.pdf')], listing)
  assert.equal(states(replaced)['Old.pdf'], 'arrived')
})

test('PF6: Ignore is remembered per path and can be taken back', () => {
  let listing = scanned([0, 20_000], () => [file('A.pdf'), file('B.pdf')])
  listing = withIgnored(listing, ['A.pdf'], true)
  assert.deepEqual(states(listing), { 'A.pdf': 'ignored', 'B.pdf': 'arrived' })
  listing = scanned([40_000], () => [file('A.pdf'), file('B.pdf')], listing)
  assert.equal(states(listing)['A.pdf'], 'ignored')
  assert.equal(states(withIgnored(listing, ['A.pdf'], false))['A.pdf'], 'arrived')
})

test('PF7, PF8: known sources are recorded; another stamp is changed once settled', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000.7 },
  ])
  listing = applyScan(listing, [file('A.pdf')], { now: 0 })
  assert.equal(states(listing)['A.pdf'], 'recorded')
  listing = applyScan(listing, [file('A.pdf', 120, 2_000)], { now: 20_000 })
  assert.equal(states(listing)['A.pdf'], 'copying')
  listing = applyScan(listing, [file('A.pdf', 120, 2_000)], { now: 40_000 })
  assert.equal(states(listing)['A.pdf'], 'changed')
  assert.equal(folderCounts(folderFiles(listing, { now: 40_000 })).changed, 1)
})

test('PF9: a recorded file missing from two complete scans in a row is removed', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000 },
  ])
  listing = applyScan(listing, [file('A.pdf')], { now: 0 })
  listing = applyScan(listing, [], { now: 10_000 })
  assert.equal(states(listing)['A.pdf'], undefined, 'one miss is not removed')
  // Back in between: the count starts again.
  listing = applyScan(listing, [file('A.pdf')], { now: 20_000 })
  listing = applyScan(listing, [], { now: 30_000 })
  assert.equal(states(listing)['A.pdf'], undefined)
  listing = applyScan(listing, [], { now: 40_000 })
  assert.equal(states(listing)['A.pdf'], 'removed')
  const [removed] = folderFiles(listing, { now: 40_000 })
  assert.equal(removed?.size, 100)
  assert.equal(removed?.firstSeenAt, 30_000)
  // The record taken away by the renderer: nothing is removed any more.
  assert.deepEqual(states(withKnownSources(listing, [])), {})
})

test('PF9: a recorded file at a new path with the same size and time in one scan has moved', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000 },
  ])
  listing = applyScan(listing, [file('A.pdf')], { now: 0 })
  listing = applyScan(listing, [file('Old/A.pdf')], { now: 10_000 })
  const [moved] = folderFiles(listing, { now: 10_000 })
  assert.equal(moved?.state, 'recorded')
  assert.equal(moved?.movedFrom, 'A.pdf')
  // Still moved on the next scans: never removed.
  listing = applyScan(listing, [file('Old/A.pdf')], { now: 20_000 })
  listing = applyScan(listing, [file('Old/A.pdf')], { now: 30_000 })
  assert.deepEqual(states(listing), { 'Old/A.pdf': 'recorded' })
  // The renderer moved the record: a plain recorded file.
  listing = withKnownSources(listing, [{ relativePath: 'Old/A.pdf', size: 100, mtimeMs: 1_000 }])
  assert.equal(folderFiles(listing, { now: 30_000 })[0]?.movedFrom, undefined)
  assert.deepEqual(states(listing), { 'Old/A.pdf': 'recorded' })
})

test('PF9: another size or time at the new path is not a move', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000 },
  ])
  listing = applyScan(listing, [file('A.pdf')], { now: 0 })
  listing = applyScan(listing, [file('B.pdf', 100, 1_001)], { now: 10_000 })
  listing = applyScan(listing, [file('B.pdf', 100, 1_001)], { now: 20_000 })
  assert.deepEqual(states(listing), { 'A.pdf': 'removed', 'B.pdf': 'arrived' })
})

test('PF9: two records with one stamp follow two files, one each', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000 },
    { relativePath: 'B.pdf', size: 100, mtimeMs: 1_000 },
  ])
  listing = applyScan(listing, [file('A.pdf'), file('B.pdf')], { now: 0 })
  listing = applyScan(listing, [file('X/A.pdf')], { now: 10_000 })
  listing = applyScan(listing, [file('X/A.pdf')], { now: 20_000 })
  const files = folderFiles(listing, { now: 20_000 })
  assert.deepEqual(
    files.map((f) => [f.relativePath, f.state, f.movedFrom]),
    [
      ['B.pdf', 'removed', undefined],
      ['X/A.pdf', 'recorded', 'A.pdf'],
    ],
  )
})

test('file state order: recorded wins over ignored, ignored over changed', () => {
  let listing = withKnownSources(emptyListing('f1'), [
    { relativePath: 'A.pdf', size: 100, mtimeMs: 1_000 },
  ])
  listing = scanned([0, 20_000], () => [file('A.pdf')], listing)
  listing = withIgnored(listing, ['A.pdf'], true)
  const entry = listing.files['A.pdf']
  assert.ok(entry)
  assert.equal(fileState(listing, 'A.pdf', entry), 'recorded')
  listing = scanned([30_000, 50_000], () => [file('A.pdf', 7)], listing)
  assert.equal(states(listing)['A.pdf'], 'ignored')
})

test('listings read from disk are checked', () => {
  assert.deepEqual(parseListing('f1', null), emptyListing('f1'))
  assert.deepEqual(parseListing('f1', { format: 2 }), emptyListing('f1'))
  const listing = scanned([0], () => [file('A.pdf')])
  assert.deepEqual(parseListing('f1', JSON.parse(JSON.stringify(listing))), listing)
})

test('relative paths are / separated; the read guard refuses leaving the folder', () => {
  assert.equal(toRelativePath('C:\\Jobs', 'C:\\Jobs\\Add 2\\A.pdf', 'win32'), 'Add 2/A.pdf')
  assert.equal(
    toRelativePath('/Volumes/Jobs', '/Volumes/Jobs/Add 2/A.pdf', 'darwin'),
    'Add 2/A.pdf',
  )
  assert.equal(toRelativePath('/Volumes/Jobs', '/Volumes/Other/A.pdf', 'darwin'), null)
  for (const bad of ['', '/etc/passwd', '../A.pdf', 'a/../../A.pdf', 'a//b.pdf', './a.pdf', 'C:/x'])
    assert.equal(isSafeRelativePath(bad, 'darwin'), false, bad)
  assert.equal(isSafeRelativePath('a\\..\\..\\b.pdf', 'win32'), false)
  assert.equal(isSafeRelativePath('a:b.pdf', 'win32'), false)
  assert.equal(isSafeRelativePath('Add 2/A.pdf', 'win32'), true)
  assert.equal(resolveInside('/Volumes/Jobs', 'Add 2/A.pdf', 'darwin'), '/Volumes/Jobs/Add 2/A.pdf')
  assert.equal(resolveInside('/Volumes/Jobs', '../x.pdf', 'darwin'), null)
  assert.equal(resolveInside('S:\\Jobs', 'Add 2/A.pdf', 'win32'), 'S:\\Jobs\\Add 2\\A.pdf')
  assert.equal(
    resolveInside('\\\\?\\UNC\\fs01\\Jobs', 'A.pdf', 'win32'),
    '\\\\?\\UNC\\fs01\\Jobs\\A.pdf',
  )
})

test('PF3, PF4: network folders on Windows: UNC, long UNC and mapped letters', () => {
  const drives = new Map([['S', '\\\\fs01\\Jobs']])
  const environment = { platform: 'win32' as const, home: 'C:\\Users\\me', drives }
  assert.deepEqual(classifyFolder('\\\\fs01\\Jobs\\100 Main St', environment), {
    kind: 'network',
    network: { unc: '\\\\fs01\\Jobs\\100 Main St' },
  })
  assert.deepEqual(classifyFolder('\\\\?\\UNC\\fs01\\Jobs\\A', environment), {
    kind: 'network',
    network: { unc: '\\\\fs01\\Jobs\\A' },
  })
  assert.deepEqual(classifyFolder('S:\\100 Main St\\Received', environment), {
    kind: 'network',
    network: { unc: '\\\\fs01\\Jobs\\100 Main St\\Received' },
  })
  assert.deepEqual(classifyFolder('s:\\', environment), {
    kind: 'network',
    network: { unc: '\\\\fs01\\Jobs' },
  })
  assert.deepEqual(classifyFolder('C:\\Jobs', environment), { kind: 'local' })
})

test('PF4: synced folders on Windows: OneDrive, Dropbox info.json, iCloud Drive', () => {
  const environment = {
    platform: 'win32' as const,
    home: 'C:\\Users\\me',
    env: {
      OneDrive: 'C:\\Users\\me\\OneDrive',
      OneDriveCommercial: 'C:\\Users\\me\\OneDrive - Contoso',
      USERPROFILE: 'C:\\Users\\me',
    },
    dropboxPaths: ['D:\\Dropbox (Contoso)'],
  }
  assert.deepEqual(classifyFolder('C:\\Users\\me\\onedrive\\Jobs', environment), {
    kind: 'synced',
    provider: 'onedrive',
    providerPath: 'Jobs',
  })
  assert.equal(
    classifyFolder('C:\\Users\\me\\OneDrive - Contoso\\Jobs', environment).provider,
    'onedrive',
  )
  assert.equal(classifyFolder('D:\\Dropbox (Contoso)\\Jobs', environment).provider, 'dropbox')
  assert.equal(classifyFolder('C:\\Users\\me\\iCloudDrive\\Jobs', environment).provider, 'icloud')
  assert.deepEqual(classifyFolder('C:\\Users\\me\\OneDriveX', environment), { kind: 'local' })
})

test('PF3, PF4: macOS: SMB mounts, cloud storage folders, iCloud Drive', () => {
  const environment = {
    platform: 'darwin' as const,
    home: '/Users/me',
    mounts: [
      { device: '/dev/disk3s1', mountPoint: '/', type: 'apfs' },
      { device: '//me@fs01._smb._tcp.local/Jobs', mountPoint: '/Volumes/Jobs', type: 'smbfs' },
      { device: 'nas:/export', mountPoint: '/Volumes/NFS', type: 'nfs' },
    ],
    dropboxPaths: ['/Users/me/Dropbox'],
  }
  assert.deepEqual(classifyFolder('/Volumes/Jobs/100 Main St/Received', environment), {
    kind: 'network',
    network: { smbUrl: 'smb://fs01/Jobs', inside: '100 Main St/Received' },
  })
  assert.deepEqual(classifyFolder('/Volumes/NFS/x', environment), { kind: 'network' })
  const cloud = (path: string) => classifyFolder(path, environment).provider
  assert.equal(cloud('/Users/me/Library/CloudStorage/OneDrive-Contoso/Jobs'), 'onedrive')
  assert.equal(cloud('/Users/me/Library/CloudStorage/Dropbox/Jobs'), 'dropbox')
  assert.equal(
    cloud('/Users/me/Library/CloudStorage/GoogleDrive-me@x.com/My Drive'),
    'google-drive',
  )
  assert.equal(cloud('/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Jobs'), 'icloud')
  assert.equal(cloud('/Users/me/Dropbox/Jobs'), 'dropbox')
  assert.deepEqual(classifyFolder('/Users/me/Documents/Jobs', environment), { kind: 'local' })
})

test('Dropbox info.json lists personal and business folders', () => {
  assert.deepEqual(
    parseDropboxInfo('{"personal":{"path":"/Users/me/Dropbox"},"business":{"path":"/B"}}'),
    ['/Users/me/Dropbox', '/B'],
  )
  assert.deepEqual(parseDropboxInfo('not json'), [])
})

test('I3: intervals, events on local and synced only', () => {
  assert.equal(scanIntervalMs('network', true), NETWORK_INTERVAL_MS)
  assert.equal(scanIntervalMs('local', true), LOCAL_INTERVAL_MS)
  assert.equal(scanIntervalMs('synced', true), LOCAL_INTERVAL_MS)
  assert.equal(scanIntervalMs('network', false), UNREACHABLE_INTERVAL_MS)
  assert.equal(watchesEvents('network'), false)
  assert.equal(watchesEvents('synced'), true)
})

test('PF4: one scan per folder, two per server; local folders are not limited', () => {
  assert.equal(serverOf({ kind: 'network', network: { unc: '\\\\FS01\\Jobs\\A' } }), 'fs01')
  assert.equal(
    serverOf({ kind: 'network', network: { smbUrl: 'smb://fs01/Jobs', inside: '' } }),
    'fs01',
  )
  assert.equal(serverOf({ kind: 'local' }), null)
  const running = [
    { folderId: 'a', server: 'fs01' },
    { folderId: 'b', server: 'fs01' },
  ]
  assert.equal(mayStartScan('a', 'fs01', []), true)
  assert.equal(mayStartScan('a', 'fs01', running), false)
  assert.equal(mayStartScan('c', 'fs01', running), false)
  assert.equal(mayStartScan('c', 'fs02', running), true)
  assert.equal(mayStartScan('c', null, running), true)
})

test('PF4: folders of open projects and background folders are active', () => {
  const bindings = [
    { projectId: 'p1', background: false },
    { projectId: 'p2', background: true },
    { projectId: 'p3', background: false },
  ]
  assert.deepEqual(
    activeBindings(bindings, new Set(['p1'])).map((b) => b.projectId),
    ['p1', 'p2'],
  )
})

test('PF10: reasons in words', () => {
  assert.match(unreachableReason('ENOENT'), /not there/)
  assert.match(unreachableReason('NOT_MOUNTED'), /not connected/)
  assert.match(unreachableReason('ETIMEDOUT'), /VPN/)
  assert.match(unreachableReason('EWHAT'), /EWHAT/)
})

test('PF2 (PF-5): a synced folder saves its path inside the provider folder', () => {
  const mac = {
    platform: 'darwin' as const,
    home: '/Users/me',
    dropboxPaths: ['/Users/me/Dropbox (Contoso)'],
  }
  assert.equal(
    classifyFolder('/Users/me/Library/CloudStorage/OneDrive-Contoso/Jobs/100 Main St', mac)
      .providerPath,
    'Jobs/100 Main St',
  )
  assert.equal(
    classifyFolder('/Users/me/Library/CloudStorage/GoogleDrive-me@x.com/Shared drives/Jobs', mac)
      .providerPath,
    'Shared drives/Jobs',
  )
  assert.equal(classifyFolder('/Users/me/Dropbox (Contoso)/Jobs/A', mac).providerPath, 'Jobs/A')
  assert.equal(
    classifyFolder('/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Jobs', mac).providerPath,
    'Jobs',
  )
  // The provider's folder itself has no path inside.
  assert.equal(
    classifyFolder('/Users/me/Library/CloudStorage/OneDrive-Contoso', mac).providerPath,
    undefined,
  )
  const win = {
    platform: 'win32' as const,
    home: 'C:\\Users\\me',
    env: {
      OneDrive: 'C:\\Users\\me\\OneDrive',
      OneDriveCommercial: 'C:\\Users\\me\\OneDrive - Contoso',
      USERPROFILE: 'C:\\Users\\me',
    },
  }
  assert.equal(
    providerPathOf('C:\\Users\\me\\OneDrive - Contoso\\Jobs\\Received', 'onedrive', win),
    'Jobs/Received',
  )
  assert.equal(providerPathOf('C:\\Jobs', 'onedrive', win), undefined)
})

test('PF2 (PF-5): the provider folders on this computer', () => {
  const mac = {
    platform: 'darwin' as const,
    home: '/Users/you',
    cloudStorage: ['OneDrive-Contoso', 'GoogleDrive-you@x.com', 'Dropbox', '.DS_Store'],
    dropboxPaths: ['/Users/you/Dropbox'],
  }
  assert.deepEqual(providerRoots('onedrive', mac), [
    '/Users/you/Library/CloudStorage/OneDrive-Contoso',
  ])
  assert.deepEqual(providerRoots('dropbox', mac), [
    '/Users/you/Dropbox',
    '/Users/you/Library/CloudStorage/Dropbox',
  ])
  assert.deepEqual(providerRoots('icloud', mac), [
    '/Users/you/Library/Mobile Documents/com~apple~CloudDocs',
  ])
  const win = {
    platform: 'win32' as const,
    home: 'C:\\Users\\you',
    env: { OneDriveCommercial: 'C:\\Users\\you\\OneDrive - Contoso' },
  }
  assert.deepEqual(providerRoots('onedrive', win), ['C:\\Users\\you\\OneDrive - Contoso'])
  assert.deepEqual(providerRoots('google-drive', win), [])
})

test('PF2 (PF-5): a hint translated to this computer, per platform', () => {
  const unc = { network: { unc: '\\\\fs01\\Jobs\\100 Main St\\Received' } }
  const smb = { network: { smbUrl: 'smb://fs01/Jobs', inside: '100 Main St/Received' } }
  // Windows: a mapped letter whose UNC root is the hint's prefix, else the UNC path itself.
  const mapped = {
    platform: 'win32' as const,
    home: 'C:\\Users\\you',
    drives: new Map([['S', '\\\\FS01\\Jobs']]),
  }
  assert.deepEqual(hintLocalPaths(unc, mapped), ['S:\\100 Main St\\Received'])
  assert.deepEqual(hintLocalPaths(smb, mapped), ['S:\\100 Main St\\Received'])
  const unmapped = { platform: 'win32' as const, home: 'C:\\Users\\you', drives: new Map() }
  assert.deepEqual(hintLocalPaths(unc, unmapped), ['\\\\fs01\\Jobs\\100 Main St\\Received'])
  // macOS: the share mounted with that URL (here as /Volumes/Jobs-1), else nothing (Connect).
  const mounted = {
    platform: 'darwin' as const,
    home: '/Users/you',
    mounts: [
      { device: '/dev/disk3s1', mountPoint: '/', type: 'apfs' },
      { device: '//you@FS01._smb._tcp.local/Jobs', mountPoint: '/Volumes/Jobs-1', type: 'smbfs' },
    ],
  }
  assert.deepEqual(hintLocalPaths(unc, mounted), ['/Volumes/Jobs-1/100 Main St/Received'])
  assert.deepEqual(hintLocalPaths(smb, mounted), ['/Volumes/Jobs-1/100 Main St/Received'])
  assert.deepEqual(hintLocalPaths(smb, { platform: 'darwin', home: '/Users/you', mounts: [] }), [])
  // Synced: each provider folder here with the path inside.
  const synced = { provider: 'onedrive' as const, providerPath: 'Jobs/100 Main St' }
  assert.deepEqual(
    hintLocalPaths(synced, {
      platform: 'darwin',
      home: '/Users/you',
      cloudStorage: ['OneDrive-Contoso', 'OneDrive-Personal'],
    }),
    [
      '/Users/you/Library/CloudStorage/OneDrive-Contoso/Jobs/100 Main St',
      '/Users/you/Library/CloudStorage/OneDrive-Personal/Jobs/100 Main St',
    ],
  )
  assert.deepEqual(
    hintLocalPaths(synced, {
      platform: 'win32',
      home: 'C:\\Users\\you',
      env: { OneDrive: 'C:\\Users\\you\\OneDrive' },
    }),
    ['C:\\Users\\you\\OneDrive\\Jobs\\100 Main St'],
  )
  // A path that would leave the provider folder, or no place at all: nothing.
  assert.deepEqual(
    hintLocalPaths(
      { provider: 'dropbox', providerPath: '../x' },
      { platform: 'darwin', home: '/h' },
    ),
    [],
  )
  assert.deepEqual(hintLocalPaths({}, { platform: 'darwin', home: '/h' }), [])
})
