import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  connectTarget,
  localPathOf,
  longPath,
  mappedDriveUnc,
  networkNameOf,
  parseMountOutput,
  parseNetUse,
  parseRegNetwork,
  parseRegRemotePath,
  readMappedDrives,
  smbOfUnc,
  smbUrlOfDevice,
  uncOf,
  uncOfSmb,
} from './network-paths.ts'

// Outputs as Windows 11 and macOS print them (I1: the Windows ones written from the documented
// formats, not captured on real Windows).
const REG_ALL = [
  '',
  'HKEY_CURRENT_USER\\Network\\S',
  '    RemotePath    REG_SZ    \\\\fs01\\Jobs',
  '',
  'HKEY_CURRENT_USER\\Network\\T',
  '    RemotePath    REG_SZ    \\\\company.local\\dfs\\Archive',
  '',
  'End of search: 2 match(es) found.',
  '',
].join('\r\n')

const NET_USE = [
  'New connections will be remembered.',
  '',
  '',
  'Status       Local     Remote                    Network',
  '',
  '-------------------------------------------------------------------------------',
  'OK           S:        \\\\fs01\\Jobs               Microsoft Windows Network',
  'Disconnected U:        \\\\fs02\\Plans and Specs     Microsoft Windows Network',
  '             V:        \\\\fs03\\a very long share name that wraps',
  '                                                Microsoft Windows Network',
  'OK                     \\\\fs01\\IPC$               Microsoft Windows Network',
  'The command completed successfully.',
  '',
].join('\r\n')

const MOUNT = [
  '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
  'devfs on /dev (devfs, local, nobrowse)',
  '//me@fs01._smb._tcp.local/Jobs on /Volumes/Jobs (smbfs, nodev, nosuid, mounted by me)',
  '//me;CONTOSO@fs02/Plans%20and%20Specs on /Volumes/Plans and Specs (smbfs, nodev, nosuid, mounted by me)',
  'map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)',
].join('\n')

test('PF3: the registry maps letters to UNC roots', () => {
  assert.deepEqual(
    [...parseRegNetwork(REG_ALL)],
    [
      ['S', '\\\\fs01\\Jobs'],
      ['T', '\\\\company.local\\dfs\\Archive'],
    ],
  )
  assert.equal(
    parseRegRemotePath(
      '\r\nHKEY_CURRENT_USER\\Network\\S\r\n    RemotePath    REG_SZ    \\\\fs01\\Jobs\r\n',
    ),
    '\\\\fs01\\Jobs',
  )
  assert.equal(parseRegRemotePath('ERROR: The system was unable to find the specified key.'), null)
})

test('PF3: net use lists connected and disconnected letters, names with spaces, wrapped lines', () => {
  assert.deepEqual(
    [...parseNetUse(NET_USE)],
    [
      ['S', '\\\\fs01\\Jobs'],
      ['U', '\\\\fs02\\Plans and Specs'],
      ['V', '\\\\fs03\\a very long share name that wraps'],
    ],
  )
})

test('PF3: the registry first, net use for letters it lacks; nothing off Windows', async () => {
  const run = async (file: string) => (file === 'reg' ? REG_ALL : NET_USE)
  const drives = await readMappedDrives('win32', run)
  assert.equal(drives.get('S'), '\\\\fs01\\Jobs')
  assert.equal(drives.get('T'), '\\\\company.local\\dfs\\Archive')
  assert.equal(drives.get('U'), '\\\\fs02\\Plans and Specs')
  assert.equal((await readMappedDrives('darwin', run)).size, 0)
  const failing = async () => {
    throw new Error('no reg')
  }
  assert.equal((await readMappedDrives('win32', failing)).size, 0)
  // One letter: the registry, failing that net use.
  assert.equal(
    await mappedDriveUnc('u', async (file) => {
      if (file === 'reg') throw new Error('not found')
      return NET_USE
    }),
    '\\\\fs02\\Plans and Specs',
  )
})

test('PF3: the macOS mount table gives SMB devices and mount points with spaces', () => {
  const mounts = parseMountOutput(MOUNT)
  assert.equal(mounts.length, 5)
  assert.deepEqual(mounts[2], {
    device: '//me@fs01._smb._tcp.local/Jobs',
    mountPoint: '/Volumes/Jobs',
    type: 'smbfs',
  })
  assert.equal(mounts[3]?.mountPoint, '/Volumes/Plans and Specs')
  assert.equal(smbUrlOfDevice(mounts[2]?.device ?? ''), 'smb://fs01/Jobs')
  assert.equal(smbUrlOfDevice(mounts[3]?.device ?? ''), 'smb://fs02/Plans%20and%20Specs')
  assert.deepEqual(parseMountOutput('//fs01/Jobs on /mnt/jobs type cifs (rw,relatime)'), [
    { device: '//fs01/Jobs', mountPoint: '/mnt/jobs', type: 'cifs' },
  ])
})

test('UNC forms: plain, long and device paths', () => {
  assert.equal(uncOf('\\\\fs01\\Jobs\\A'), '\\\\fs01\\Jobs\\A')
  assert.equal(uncOf('//fs01/Jobs/A'), '\\\\fs01\\Jobs\\A')
  assert.equal(uncOf('\\\\?\\UNC\\fs01\\Jobs\\A'), '\\\\fs01\\Jobs\\A')
  assert.equal(uncOf('\\\\?\\C:\\Jobs'), null)
  assert.equal(uncOf('\\\\.\\pipe\\x'), null)
  assert.equal(uncOf('\\\\fs01'), null)
  assert.equal(uncOf('C:\\Jobs'), null)
})

test('PF3: the network name of a picked folder', () => {
  const drives = new Map([['S', '\\\\fs01\\Jobs']])
  assert.deepEqual(networkNameOf('S:\\100 Main St\\Received', 'win32', { drives }), {
    unc: '\\\\fs01\\Jobs\\100 Main St\\Received',
  })
  assert.deepEqual(networkNameOf('\\\\?\\UNC\\fs01\\Jobs\\A\\', 'win32', {}), {
    unc: '\\\\fs01\\Jobs\\A',
  })
  assert.equal(networkNameOf('C:\\Jobs', 'win32', { drives }), undefined)
  const mounts = parseMountOutput(MOUNT)
  assert.deepEqual(networkNameOf('/Volumes/Jobs/100 Main St/Received', 'darwin', { mounts }), {
    smbUrl: 'smb://fs01/Jobs',
    inside: '100 Main St/Received',
  })
  assert.deepEqual(networkNameOf('/volumes/jobs', 'darwin', { mounts }), {
    smbUrl: 'smb://fs01/Jobs',
    inside: '',
  })
  assert.equal(networkNameOf('/Users/me/Jobs', 'darwin', { mounts }), undefined)
})

test('PF2, PF3: a network name back to a path on this computer', () => {
  const drives = new Map([['S', '\\\\fs01\\Jobs']])
  // Windows: a mapped letter whose UNC root is the prefix, else the UNC path.
  assert.equal(
    localPathOf({ unc: '\\\\FS01\\Jobs\\100 Main St' }, 'win32', { drives }),
    'S:\\100 Main St',
  )
  assert.equal(localPathOf({ unc: '\\\\fs01\\Jobs' }, 'win32', { drives }), 'S:\\')
  assert.equal(
    localPathOf({ unc: '\\\\fs01\\JobsOld\\A' }, 'win32', { drives }),
    '\\\\fs01\\JobsOld\\A',
  )
  // A Mac's name on Windows.
  assert.equal(
    localPathOf({ smbUrl: 'smb://fs02/Plans%20and%20Specs', inside: 'A/B' }, 'win32', {}),
    '\\\\fs02\\Plans and Specs\\A\\B',
  )
  // macOS: the mounted share, wherever it is mounted now; null when not mounted.
  const mounts = parseMountOutput(MOUNT)
  assert.equal(
    localPathOf({ smbUrl: 'smb://FS01/Jobs', inside: '100 Main St' }, 'darwin', { mounts }),
    '/Volumes/Jobs/100 Main St',
  )
  assert.equal(
    localPathOf({ unc: '\\\\fs02\\Plans and Specs\\A' }, 'darwin', { mounts }),
    '/Volumes/Plans and Specs/A',
  )
  assert.equal(localPathOf({ smbUrl: 'smb://fs09/Jobs', inside: '' }, 'darwin', { mounts }), null)
})

test('UNC and smb:// convert both ways', () => {
  assert.deepEqual(smbOfUnc('\\\\FS01\\Plans and Specs\\A\\B'), {
    smbUrl: 'smb://fs01/Plans%20and%20Specs',
    inside: 'A/B',
  })
  assert.equal(uncOfSmb('smb://me@fs01/Jobs/Sub', 'A'), '\\\\fs01\\Jobs\\Sub\\A')
  assert.equal(smbOfUnc('C:\\x'), null)
})

test('PF3, PF10: Connect opens the UNC path on Windows and the smb:// URL on macOS', () => {
  assert.equal(connectTarget({ unc: '\\\\fs01\\Jobs\\A' }, 'win32'), '\\\\fs01\\Jobs\\A')
  assert.equal(
    connectTarget({ smbUrl: 'smb://fs01/Jobs', inside: 'A' }, 'darwin'),
    'smb://fs01/Jobs',
  )
  assert.equal(connectTarget({ unc: '\\\\fs01\\Jobs\\A' }, 'darwin'), 'smb://fs01/Jobs')
  assert.equal(
    connectTarget({ smbUrl: 'smb://fs01/Jobs', inside: 'A' }, 'win32'),
    '\\\\fs01\\Jobs\\A',
  )
})

test('PF3: long Windows paths get the \\\\?\\ prefix', () => {
  const long = `C:\\Jobs\\${'x'.repeat(260)}`
  assert.equal(longPath(long, 'win32'), `\\\\?\\${long}`)
  assert.equal(longPath('C:\\Jobs', 'win32'), 'C:\\Jobs')
  assert.equal(longPath('C:\\Jobs', 'win32', true), '\\\\?\\C:\\Jobs')
  assert.equal(longPath('\\\\fs01\\Jobs\\A', 'win32', true), '\\\\?\\UNC\\fs01\\Jobs\\A')
  assert.equal(longPath('\\\\?\\C:\\Jobs', 'win32', true), '\\\\?\\C:\\Jobs')
  assert.equal(longPath('/Volumes/Jobs', 'darwin', true), '/Volumes/Jobs')
})
