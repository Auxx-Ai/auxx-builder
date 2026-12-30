import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  documentWindowStartPath,
  documentWindowWorkspace,
} from '../../src/app-windows/document-window-host.ts'
import {
  EMPTY_WINDOWS_FILE,
  parseWindowsFile,
  RESTORE_BY_DEFAULT,
  type RestoreEntry,
  restorableTarget,
  restoredBounds,
  restoreTargetOf,
  serializeWindowsFile,
  shouldRestore,
  WINDOWS_FILE_VERSION,
  windowsFileOf,
  MAX_RESTORED_WINDOWS,
  windowsToRestore,
} from './window-restore-policy.ts'

const entry = (id: string, overrides: Partial<RestoreEntry> = {}): RestoreEntry => ({
  id,
  target: { kind: 'file', path: `/x/${id}.pdf` },
  bounds: { x: 100, y: 80, width: 1200, height: 800 },
  displayId: '1',
  fullScreen: false,
  maximized: false,
  ...overrides,
})

const displays = [
  {
    id: '1',
    primary: true,
    workArea: { x: 0, y: 25, width: 1920, height: 1055 },
  },
  {
    id: '2',
    primary: false,
    workArea: { x: 1920, y: 0, width: 2560, height: 1440 },
  },
]

test('the window list is written and read back; versions and malformed windows are dropped', () => {
  const windows = [
    entry('w1', { workspaceId: 'org-1', fullScreen: true }),
    entry('w2', { target: { kind: 'project', projectId: 'p1' }, maximized: true }),
    entry('w3', { target: { kind: 'home' } }),
  ]
  const file = windowsFileOf(windows, false)
  const read = parseWindowsFile(serializeWindowsFile(file))
  assert.deepEqual(read, { version: WINDOWS_FILE_VERSION, restore: false, windows })

  assert.deepEqual(parseWindowsFile(null), EMPTY_WINDOWS_FILE)
  assert.deepEqual(parseWindowsFile('not json'), EMPTY_WINDOWS_FILE)
  assert.deepEqual(parseWindowsFile(JSON.stringify({ version: 99, windows })), EMPTY_WINDOWS_FILE)
  const mixed = parseWindowsFile(
    JSON.stringify({
      version: 1,
      windows: [
        windows[0],
        { id: 'bad', target: { kind: 'file' }, bounds: windows[0].bounds },
        { id: 'w9', target: { kind: 'home' }, bounds: { x: 0, y: 0, width: -1, height: 10 } },
      ],
    }),
  )
  assert.deepEqual(mixed.windows, [windows[0]])
  assert.equal(mixed.restore, undefined)
})

test('the gate: "Open the last document at startup" as last reported, on by default; never in the background', () => {
  assert.equal(RESTORE_BY_DEFAULT, true)
  const windows = [entry('w1')]
  assert.equal(shouldRestore(windowsFileOf(windows, undefined), { background: false }), true)
  assert.equal(shouldRestore(windowsFileOf(windows, true), { background: false }), true)
  assert.equal(shouldRestore(windowsFileOf(windows, false), { background: false }), false)
  assert.equal(shouldRestore(windowsFileOf(windows, true), { background: true }), false)
})

test('what a window reopens on: its project, its focused or first document’s file, the document, its start, Home', () => {
  const pdf = (libraryId: string, filePath?: string) => ({
    kind: 'pdf',
    libraryId,
    ...(filePath ? { filePath } : {}),
  })
  assert.deepEqual(
    restoreTargetOf({ projectId: 'p', documents: [pdf('p'), pdf('a', '/x/a.pdf')] }),
    { kind: 'project', projectId: 'p' },
  )
  assert.deepEqual(restoreTargetOf({ documents: [pdf('a', '/x/a.pdf'), pdf('b', '/x/b.pdf')] }), {
    kind: 'file',
    path: '/x/a.pdf',
  })
  assert.deepEqual(
    restoreTargetOf({
      documents: [pdf('a', '/x/a.pdf'), pdf('b', '/x/b.pdf')],
      activeDocumentId: 'b',
    }),
    { kind: 'file', path: '/x/b.pdf' },
  )
  assert.deepEqual(restoreTargetOf({ documents: [{ kind: 'estimate', libraryId: 'e1' }] }), {
    kind: 'document',
    libraryId: 'e1',
    documentKind: 'estimate',
  })
  assert.deepEqual(
    restoreTargetOf({
      documents: [],
      pending: { target: { kind: 'file', path: '/x/loading.pdf' }, at: 0 },
    }),
    { kind: 'file', path: '/x/loading.pdf' },
  )
  assert.deepEqual(restoreTargetOf({ documents: [] }), { kind: 'home' })
})

test('a file gone since the last session opens its window on Home, naming it', () => {
  const exists = (path: string) => path === '/x/here.pdf'
  assert.deepEqual(restorableTarget({ kind: 'file', path: '/x/gone.pdf' }, exists), {
    kind: 'home',
    missing: '/x/gone.pdf',
  })
  // A Home window reopens on plain Home: no new document, no old notice.
  assert.deepEqual(restorableTarget({ kind: 'home', create: 'pdf', missing: '/y' }, exists), {
    kind: 'home',
  })
  assert.deepEqual(restorableTarget({ kind: 'file', path: '/x/here.pdf' }, exists), {
    kind: 'file',
    path: '/x/here.pdf',
  })
  assert.deepEqual(restorableTarget({ kind: 'project', projectId: 'p' }, exists), {
    kind: 'project',
    projectId: 'p',
  })
})

test('bounds: kept on a display; on the saved display or the primary one when theirs is gone (TW9)', () => {
  // On the second display: kept.
  const onSecond = { x: 2100, y: 100, width: 1400, height: 900 }
  assert.deepEqual(restoredBounds({ bounds: onSecond, displayId: '2' }, displays), onSecond)
  // The second display is gone: centered on the primary one at its size.
  assert.deepEqual(restoredBounds({ bounds: onSecond, displayId: '2' }, [displays[0]]), {
    x: 260,
    y: 103,
    width: 1400,
    height: 900,
  })
  // Larger than what is left: fitted into the work area.
  const huge = { x: 2000, y: 0, width: 2500, height: 1400 }
  assert.deepEqual(restoredBounds({ bounds: huge, displayId: '2' }, [displays[0]]), {
    x: 0,
    y: 25,
    width: 1920,
    height: 1055,
  })
  // Off every display, its display still there (a resolution change): centered on it.
  const off = { x: 9000, y: 9000, width: 1000, height: 700 }
  assert.deepEqual(restoredBounds({ bounds: off, displayId: '2' }, displays), {
    x: 2700,
    y: 370,
    width: 1000,
    height: 700,
  })
  // Partly off the edge but on the display: moved inside its work area.
  assert.deepEqual(
    restoredBounds(
      { bounds: { x: -200, y: 0, width: 800, height: 600 }, displayId: '1' },
      displays,
    ),
    { x: 0, y: 25, width: 800, height: 600 },
  )
})

test('a restored window’s start URL carries its workspace (DW11)', () => {
  const path = documentWindowStartPath(
    'w2',
    { kind: 'project', projectId: 'p1' },
    {
      workspaceId: 'org-1',
    },
  )
  assert.equal(path, '/project/p1?auxxWindow=w2&auxxWorkspace=org-1')
  assert.equal(documentWindowWorkspace(path.slice(path.indexOf('?'))), 'org-1')
  assert.equal(documentWindowWorkspace('?auxxWindow=w2'), null)
  assert.equal(documentWindowStartPath('w1', null), '/?auxxWindow=w1')
})

test('a window listing another window’s file as a kept tab reopens on the file it holds', () => {
  const documents = [
    { kind: 'pdf', libraryId: 'a', filePath: '/x/a.pdf' },
    { kind: 'pdf', libraryId: 'b', filePath: '/x/b.pdf' },
  ]
  assert.deepEqual(
    restoreTargetOf({ documents }, (path) => path === '/x/b.pdf'),
    { kind: 'file', path: '/x/b.pdf' },
  )
})

// The integration's flood: the window list of the e2e run held two windows on one file (the second
// window's focused tab was the first window's PDF), and nothing bounded what a launch reopens.
test('a window whose focused tab is another window’s file reopens on its own file', () => {
  const documents = [
    { kind: 'pdf', libraryId: 'a', filePath: '/x/a.pdf' },
    { kind: 'pdf', libraryId: 'b', filePath: '/x/b.pdf' },
  ]
  assert.deepEqual(
    restoreTargetOf({ documents, activeDocumentId: 'a' }, (path) => path === '/x/b.pdf'),
    { kind: 'file', path: '/x/b.pdf' },
  )
  // Its own focused file wins as before.
  assert.deepEqual(
    restoreTargetOf({ documents, activeDocumentId: 'b' }, () => true),
    { kind: 'file', path: '/x/b.pdf' },
  )
})

test('a launch reopens one window per target and never more than the cap', () => {
  const entry = (id: string, target: RestoreEntry['target']): RestoreEntry => ({
    id,
    target,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    displayId: '',
    fullScreen: false,
    maximized: false,
  })
  const exists = () => true
  const twice = windowsToRestore(
    [
      entry('w1', { kind: 'file', path: '/x/a.pdf' }),
      entry('w2', { kind: 'file', path: '/x/a.pdf' }),
      entry('w3', { kind: 'project', projectId: 'p' }),
      entry('w4', { kind: 'project', projectId: 'p' }),
      entry('w5', { kind: 'home' }),
      entry('w6', { kind: 'home' }),
    ],
    exists,
  )
  assert.deepEqual(
    twice.map((window) => window.id),
    ['w1', 'w3', 'w5', 'w6'],
  )
  // Hundreds of entries (a list grown by a loop) reopen at most the cap.
  const many = Array.from({ length: 300 }, (_, index) =>
    entry(`w${index}`, { kind: 'file', path: `/x/${index}.pdf` }),
  )
  assert.equal(windowsToRestore(many, exists).length, MAX_RESTORED_WINDOWS)
  // A gone file is Home with its notice, kept.
  assert.deepEqual(
    windowsToRestore([entry('w1', { kind: 'file', path: '/gone.pdf' })], () => false)[0]!.target,
    { kind: 'home', missing: '/gone.pdf' },
  )
})
