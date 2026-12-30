import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  filePathsFromArgv,
  isDocumentPath,
  isOpenablePath,
  OpenRequestQueue,
} from './open-requests.ts'

test('documents and PDFs are openable, other files are not', () => {
  assert.equal(isOpenablePath('/a/Plan.AUXX'), true)
  assert.equal(isOpenablePath('C:\\x\\set.pdf'), true)
  assert.equal(isOpenablePath('/a/notes.txt'), false)
  assert.equal(isOpenablePath('dist-desktop'), false)
})

test('Revit projects and families are openable but are not documents (RVED6, RVED10)', () => {
  assert.equal(isOpenablePath('/a/Tower.RVT'), true)
  assert.equal(isOpenablePath('/a/Door.RFA'), true)
  assert.equal(isDocumentPath('/a/Tower.rvt'), false)
  assert.equal(isDocumentPath('/a/Door.rfa'), false)
  assert.equal(isDocumentPath('/a/Plan.auxx'), true)
  // A family on the command line or from a second launch reaches the renderer, made absolute.
  assert.deepEqual(filePathsFromArgv(['app', 'Tower.rvt', '--x', 'Door.rfa', 'n.txt'], '/w'), [
    '/w/Tower.rvt',
    '/w/Door.rfa',
  ])
})

test('AutoCAD drawings are openable but are not documents (DWED3)', () => {
  assert.equal(isOpenablePath('/a/Site.DWG'), true)
  assert.equal(isDocumentPath('/a/Site.dwg'), false)
  assert.deepEqual(filePathsFromArgv(['app', '--flag', 'Site.dwg', 'notes.txt'], '/w'), [
    '/w/Site.dwg',
  ])
})

test('file paths come from the arguments after the executable, made absolute', () => {
  assert.deepEqual(
    filePathsFromArgv(
      [
        '/Applications/Auxx Builder',
        '--flag',
        'Plan.auxx',
        '/abs/set.pdf',
        'dist-desktop',
        'x.txt',
      ],
      '/home/u',
    ),
    ['/home/u/Plan.auxx', '/abs/set.pdf'],
  )
  assert.deepEqual(filePathsFromArgv(['electron'], '/'), [])
})

test('requests wait for a listener and then arrive as they come', () => {
  const queue = new OpenRequestQueue()
  queue.push(['/a.auxx'])
  queue.push([])
  queue.push(['/b.pdf'])
  const received: string[][] = []
  queue.listen((paths) => received.push(paths))
  assert.deepEqual(received, [['/a.auxx', '/b.pdf']])
  queue.push(['/c.auxx'])
  assert.deepEqual(received, [['/a.auxx', '/b.pdf'], ['/c.auxx']])
  queue.listen(null)
  queue.push(['/d.auxx'])
  assert.equal(received.length, 2)
  queue.listen((paths) => received.push(paths))
  assert.deepEqual(received[2], ['/d.auxx'])
})
