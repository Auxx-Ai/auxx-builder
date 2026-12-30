import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assignFlush,
  CLAIM_TTL_MS,
  DocumentWindowRegistry,
  PENDING_TTL_MS,
  pathKey,
} from './document-windows-policy.ts'
import {
  documentWindowRoute,
  documentWindowStart,
  documentWindowStartPath,
} from '../../src/app-windows/document-window-host.ts'

function registry(platform: NodeJS.Platform = 'darwin') {
  let now = 1000
  const windows = new DocumentWindowRegistry({ platform, now: () => now })
  return { windows, advance: (ms: number) => void (now += ms) }
}

const pdf = (libraryId: string, filePath?: string) => ({
  kind: 'pdf',
  libraryId,
  ...(filePath ? { filePath } : {}),
})

test('paths compare normalized, case-folded on macOS and Windows only', () => {
  assert.equal(pathKey('/Users/Me/Docs/../Plans/A.PDF', 'darwin'), '/users/me/plans/a.pdf')
  assert.equal(pathKey('/Users/Me//Plans/./A.pdf/', 'darwin'), '/users/me/plans/a.pdf')
  assert.equal(pathKey('/home/me/A.pdf', 'linux'), '/home/me/A.pdf')
  assert.equal(pathKey('C:\\Users\\Me\\Plans\\A.PDF', 'win32'), 'c:\\users\\me\\plans\\a.pdf')
  assert.equal(pathKey('c:/users/me/plans/a.pdf', 'win32'), 'c:\\users\\me\\plans\\a.pdf')
  // Decomposed and composed accents are one name on macOS.
  assert.equal(pathKey('/x/Cafe\u0301.pdf', 'darwin'), pathKey('/x/Caf\u00e9.pdf', 'darwin'))
})

test('an open goes to the window that has it, else the focused empty window, else a new one (DW1, DW2)', () => {
  const { windows } = registry()
  windows.add('w1')
  // The launch window on Home is empty: the first open reuses it.
  assert.deepEqual(windows.placeOpen({ kind: 'file', path: '/a.pdf' }, 'w1'), {
    kind: 'reuse',
    windowId: 'w1',
  })
  windows.update('w1', { projectId: 'p1', documents: [pdf('p1')], empty: false })
  // A project shows: a loose PDF gets a new window.
  assert.deepEqual(windows.placeOpen({ kind: 'file', path: '/a.pdf' }, 'w1'), { kind: 'new' })
  // The project itself, or one of its members, goes to its window.
  assert.deepEqual(windows.placeOpen({ kind: 'project', projectId: 'p1' }, undefined), {
    kind: 'existing',
    windowId: 'w1',
  })
  assert.deepEqual(
    windows.placeOpen(
      { kind: 'document', libraryId: 'd9', documentKind: 'design', projectId: 'p1' },
      undefined,
    ),
    { kind: 'existing', windowId: 'w1' },
  )
  // An empty window that is not focused is not reused.
  windows.add('w2')
  assert.deepEqual(windows.placeOpen({ kind: 'file', path: '/b.pdf' }, 'w1'), { kind: 'new' })
  assert.deepEqual(windows.placeOpen({ kind: 'file', path: '/b.pdf' }, 'w2'), {
    kind: 'reuse',
    windowId: 'w2',
  })
  // New window always makes one.
  assert.deepEqual(windows.placeOpen({ kind: 'home' }, 'w2'), { kind: 'new' })
})

test('a window made for a file holds it while it loads: a second open of it goes there', () => {
  const { windows, advance } = registry()
  windows.add('w1')
  windows.update('w1', { projectId: 'p1', documents: [], empty: false })
  windows.add('w2', { kind: 'file', path: '/Plans/A.pdf' })
  assert.equal(windows.get('w2')?.empty, false)
  // Spelled differently, same file on macOS.
  assert.deepEqual(windows.placeOpen({ kind: 'file', path: '/plans/a.PDF' }, 'w1'), {
    kind: 'existing',
    windowId: 'w2',
  })
  // Its renderer reports Home before the PDF is read: still not empty, still pending.
  windows.update('w2', { documents: [], empty: true })
  assert.equal(windows.get('w2')?.empty, false)
  assert.equal(windows.windowFor({ kind: 'file', path: '/Plans/A.pdf' }), 'w2')
  // Reported open: the documents hold it from then on.
  windows.update('w2', { documents: [pdf('d1', '/Plans/A.pdf')], empty: false })
  assert.equal(windows.get('w2')?.pending, undefined)
  advance(CLAIM_TTL_MS + 1)
  assert.equal(windows.windowFor({ kind: 'file', path: '/Plans/A.pdf' }), 'w2')
  assert.equal(windows.windowFor({ kind: 'document', libraryId: 'd1', documentKind: 'pdf' }), 'w2')
})

test('a pending target that never arrives lapses', () => {
  const { windows, advance } = registry()
  windows.add('w1', { kind: 'project', projectId: 'p1' })
  assert.equal(windows.windowFor({ kind: 'project', projectId: 'p1' }), 'w1')
  advance(PENDING_TTL_MS + 1)
  windows.update('w1', { documents: [], empty: true })
  assert.equal(windows.windowFor({ kind: 'project', projectId: 'p1' }), undefined)
  assert.equal(windows.get('w1')?.empty, true)
})

test('one file, one window: the first claim wins, the second hands over (race)', () => {
  const { windows, advance } = registry('win32')
  windows.add('w1')
  windows.add('w2')
  assert.deepEqual(windows.claim('w1', 'C:\\Plans\\A.pdf'), { granted: true })
  // Claimed again by the same window: still granted.
  assert.deepEqual(windows.claim('w1', 'c:/plans/a.pdf'), { granted: true })
  assert.deepEqual(windows.claim('w2', 'C:\\PLANS\\A.PDF'), { granted: false, windowId: 'w1' })
  // A failed open releases it; the other may then.
  windows.release('w1', 'C:\\Plans\\A.pdf')
  assert.deepEqual(windows.claim('w2', 'C:\\Plans\\A.pdf'), { granted: true })
  assert.deepEqual(windows.claim('w1', 'C:\\Plans\\A.pdf'), { granted: false, windowId: 'w2' })
  // A claim never confirmed lapses.
  advance(CLAIM_TTL_MS + 1)
  assert.deepEqual(windows.claim('w1', 'C:\\Plans\\A.pdf'), { granted: true })
  // A closed window's claims go with it.
  windows.remove('w1')
  assert.deepEqual(windows.claim('w2', 'C:\\Plans\\A.pdf'), { granted: true })
})

test('files map to the windows holding them; others’ documents are skipped by a flush', () => {
  const { windows } = registry()
  windows.add('w1')
  windows.add('w2')
  windows.update('w1', { documents: [pdf('a', '/a.pdf'), pdf('b')], empty: false })
  windows.update('w2', { documents: [pdf('c', '/c.pdf')], empty: false })
  assert.deepEqual(
    [...windows.windowsForFiles(['/a.pdf', '/c.pdf', '/elsewhere.pdf'])],
    [
      ['w1', ['/a.pdf']],
      ['w2', ['/c.pdf']],
    ],
  )
  assert.deepEqual(windows.documentsOfOthers('w1'), ['c'])
  // Quit: the first window writes everything but w2's; w2 writes its own.
  assert.deepEqual(assignFlush(windows, ['w2', 'w1']), [
    { windowId: 'w1', scope: 'all', skip: ['c'] },
    { windowId: 'w2', scope: 'own', skip: [] },
  ])
  // Closing one of two: only its own. Closing the last: everything.
  assert.deepEqual(assignFlush(windows, ['w1', 'w2'], 'w2'), [
    { windowId: 'w2', scope: 'own', skip: [] },
  ])
  assert.deepEqual(assignFlush(windows, ['w2'], 'w2'), [{ windowId: 'w2', scope: 'all', skip: [] }])
  assert.deepEqual(assignFlush(windows, ['w1'], 'w2'), [])
})

test('start URLs: a library target starts on its route, a file and Home on / with the query', () => {
  assert.equal(documentWindowRoute({ kind: 'project', projectId: 'p 1' }), '/project/p%201')
  assert.equal(
    documentWindowRoute({ kind: 'document', libraryId: 'd1', documentKind: 'pdf' }),
    '/pdf/d1',
  )
  assert.equal(
    documentWindowRoute({
      kind: 'document',
      libraryId: 'd1',
      documentKind: 'design',
      projectId: 'p1',
    }),
    '/project/p1/design/d1',
  )
  assert.equal(
    documentWindowRoute({ kind: 'document', libraryId: 'x', documentKind: 'template' }),
    '/',
  )
  const file = documentWindowStartPath('w2', { kind: 'file', path: '/Plans/A 1.pdf' })
  assert.equal(file, '/?auxxWindow=w2&auxxOpen=%2FPlans%2FA+1.pdf')
  assert.deepEqual(documentWindowStart(file.slice(file.indexOf('?'))), {
    kind: 'file',
    path: '/Plans/A 1.pdf',
  })
  assert.deepEqual(documentWindowStart('?auxxWindow=w3&auxxStart=home'), { kind: 'home' })
  assert.equal(documentWindowStart('?auxxWindow=w1'), null)
  assert.equal(documentWindowStartPath('w1', null), '/?auxxWindow=w1')
  // New design, New PDF, New estimate from the Dock menu and the Jump List.
  for (const create of ['design', 'pdf', 'estimate'] as const) {
    const path = documentWindowStartPath('w4', { kind: 'home', create })
    assert.equal(path, `/?auxxWindow=w4&auxxStart=new-${create}`)
    assert.deepEqual(documentWindowStart(path.slice(1)), { kind: 'home', create })
  }
  assert.equal(documentWindowStart('?auxxStart=new-board'), null)
  // A restored window whose file is gone starts on Home naming it.
  const gone = documentWindowStartPath('w5', { kind: 'home', missing: '/Plans/A.pdf' })
  assert.equal(gone, '/?auxxWindow=w5&auxxStart=home&auxxMissing=%2FPlans%2FA.pdf')
  assert.deepEqual(documentWindowStart(gone.slice(1)), { kind: 'home', missing: '/Plans/A.pdf' })
})
