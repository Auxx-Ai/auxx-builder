import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DOCUMENT_TABBING_IDENTIFIER,
  documentWindowChrome,
  nativeWindowTitle,
  newlyOpenedFiles,
  representedFileOf,
  windowEdited,
  windowTabKey,
} from './document-window-native-policy.ts'
import { DocumentWindowRegistry } from './document-windows-policy.ts'
import type { KeyInput } from './reload-keys.ts'

const doc = (kind: string, libraryId: string, filePath?: string) => ({
  kind,
  libraryId,
  ...(filePath ? { filePath } : {}),
})

test('the title is the renderer’s followed by the app’s name, the app’s name alone without one', () => {
  const clean = { platform: 'darwin' as const, edited: false }
  assert.equal(nativeWindowTitle('100 Main St', clean), '100 Main St — Auxx Builder')
  assert.equal(nativeWindowTitle(undefined, clean), 'Auxx Builder')
  assert.equal(nativeWindowTitle('  ', clean), 'Auxx Builder')
  assert.equal(nativeWindowTitle('Auxx Builder', clean), 'Auxx Builder')
  // Already suffixed by the renderer: kept, not doubled.
  assert.equal(nativeWindowTitle('A-101 — Auxx Builder', clean), 'A-101 — Auxx Builder')
})

test('the edited mark goes before the title on Windows and Linux only (DW6)', () => {
  assert.equal(
    nativeWindowTitle('100 Main St', { platform: 'win32', edited: true }),
    '• 100 Main St — Auxx Builder',
  )
  assert.equal(nativeWindowTitle(undefined, { platform: 'linux', edited: true }), '• Auxx Builder')
  assert.equal(
    nativeWindowTitle('100 Main St', { platform: 'win32', edited: false }),
    '100 Main St — Auxx Builder',
  )
  // macOS shows the dot in the close button (`setDocumentEdited`), not in the title.
  assert.equal(
    nativeWindowTitle('100 Main St', { platform: 'darwin', edited: true }),
    '100 Main St — Auxx Builder',
  )
})

test('a window is edited while one of its files has unwritten changes (DW6)', () => {
  assert.equal(windowEdited(undefined), false)
  assert.equal(windowEdited([]), false)
  assert.equal(windowEdited(['/a.pdf']), true)
  // The registry maps unwritten files to the windows holding them; a file no window holds counts
  // for none, a cloud document has no file.
  const registry = new DocumentWindowRegistry({ platform: 'darwin' })
  registry.add('w1')
  registry.add('w2')
  registry.update('w1', { documents: [doc('pdf', 'a', '/x/A.pdf')], empty: false })
  registry.update('w2', { documents: [doc('pdf', 'cloud')], empty: false })
  const byWindow = registry.windowsForFiles(['/x/a.pdf', '/x/elsewhere.pdf'])
  assert.equal(windowEdited(byWindow.get('w1')), true)
  assert.equal(windowEdited(byWindow.get('w2')), false)
})

test('the represented file: the project’s, else the focused tab’s, else the first; none clears (DW7)', () => {
  // A loose window: its file.
  assert.equal(representedFileOf({ documents: [doc('pdf', 'a', '/x/a.pdf')] }), '/x/a.pdf')
  // Several tabs: the focused one's, else the first with a file.
  const tabs = [doc('pdf', 'a'), doc('pdf', 'b', '/x/b.pdf'), doc('design', 'c', '/x/c.auxx')]
  assert.equal(representedFileOf({ documents: tabs }), '/x/b.pdf')
  assert.equal(representedFileOf({ documents: tabs, activeDocumentId: 'c' }), '/x/c.auxx')
  // A focused tab without a file in a loose window: another of its files.
  assert.equal(representedFileOf({ documents: tabs, activeDocumentId: 'a' }), '/x/b.pdf')
  // The focused tab is another window's file (a kept tab): this window's own file instead.
  assert.equal(
    representedFileOf({ documents: tabs, activeDocumentId: 'c' }, (path) => path === '/x/b.pdf'),
    '/x/b.pdf',
  )
  // A project window: the project's own file or folder, whatever tab is focused.
  const project = [doc('project', 'p', '/x/100 Main St'), doc('pdf', 'b', '/x/b.pdf')]
  assert.equal(
    representedFileOf({ projectId: 'p', documents: project, activeDocumentId: 'b' }),
    '/x/100 Main St',
  )
  // A project without a file: the focused tab's file, else none.
  const loose = [doc('project', 'p'), doc('pdf', 'b', '/x/b.pdf'), doc('pdf', 'c')]
  assert.equal(
    representedFileOf({ projectId: 'p', documents: loose, activeDocumentId: 'b' }),
    '/x/b.pdf',
  )
  assert.equal(representedFileOf({ projectId: 'p', documents: loose, activeDocumentId: 'c' }), null)
  assert.equal(representedFileOf({ projectId: 'p', documents: loose }), null)
  // Nothing with a file (Home, cloud documents): cleared.
  assert.equal(representedFileOf({ documents: [] }), null)
  assert.equal(representedFileOf({ documents: [doc('pdf', 'cloud')] }), null)
})

test('recent documents: the files a window shows now and did not before (DW7)', () => {
  const before = [doc('pdf', 'a', '/x/A.pdf')]
  const next = [
    doc('pdf', 'a', '/x/a.pdf'),
    doc('pdf', 'b', '/x/b.pdf'),
    doc('pdf', 'cloud'),
    doc('design', 'c', '/x/b.pdf'),
  ]
  // Case-folded on macOS: A.pdf is a.pdf; b.pdf once.
  assert.deepEqual(newlyOpenedFiles(before, next, 'darwin'), ['/x/b.pdf'])
  assert.deepEqual(newlyOpenedFiles(before, next, 'linux'), ['/x/a.pdf', '/x/b.pdf'])
  assert.deepEqual(newlyOpenedFiles(next, next, 'darwin'), [])
})

test('native tabs on every keeper window on macOS only (DW4)', () => {
  // Every keeper window on macOS, the hidden one too: revealed, it is a document window that tabs.
  assert.deepEqual(documentWindowChrome('darwin'), {
    tabbingIdentifier: DOCUMENT_TABBING_IDENTIFIER,
  })
  assert.equal(DOCUMENT_TABBING_IDENTIFIER, 'auxx-document')
  assert.deepEqual(documentWindowChrome('win32'), {})
  assert.deepEqual(documentWindowChrome('linux'), {})
})

test('⌃⇥ and ⌃⇧⇥ switch macOS window tabs; nothing else does (DW4)', () => {
  const key = (input: Partial<KeyInput>): KeyInput => ({
    type: 'keyDown',
    key: 'Tab',
    control: true,
    meta: false,
    alt: false,
    shift: false,
    ...input,
  })
  assert.equal(windowTabKey('darwin', key({})), 'next')
  assert.equal(windowTabKey('darwin', key({ shift: true })), 'previous')
  assert.equal(windowTabKey('darwin', key({ type: 'keyUp' })), null)
  assert.equal(windowTabKey('darwin', key({ control: false })), null)
  assert.equal(windowTabKey('darwin', key({ meta: true })), null)
  assert.equal(windowTabKey('darwin', key({ alt: true })), null)
  assert.equal(windowTabKey('darwin', key({ key: 'a' })), null)
  // Windows and Linux have no native window tabs: Ctrl+Tab stays the renderer's.
  assert.equal(windowTabKey('win32', key({})), null)
  assert.equal(windowTabKey('linux', key({})), null)
})

test('a report without a title keeps the one setTitle gave', () => {
  const registry = new DocumentWindowRegistry({ platform: 'darwin' })
  registry.add('w1')
  registry.update('w1', { documents: [], empty: true, title: 'Plans' })
  registry.update('w1', { documents: [doc('pdf', 'a')], empty: false, activeDocumentId: 'a' })
  assert.equal(registry.get('w1')?.title, 'Plans')
  assert.equal(registry.get('w1')?.activeDocumentId, 'a')
})

test('the represented file prefers a file the window holds over one another window holds', () => {
  const documents = [doc('pdf', 'a', '/x/a.pdf'), doc('pdf', 'b', '/x/b.pdf')]
  assert.equal(
    representedFileOf({ documents }, (path) => path === '/x/b.pdf'),
    '/x/b.pdf',
  )
})
