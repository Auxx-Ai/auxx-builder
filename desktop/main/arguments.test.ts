import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  launchArgument,
  launchRequestFromArgv,
  NEW_WINDOW_ARGUMENT,
  type LaunchRequest,
} from './arguments.ts'
import { filePathsFromArgv } from './open-requests.ts'

const exe = 'C:\\Program Files\\Auxx Builder\\Auxx Builder.exe'

test('Jump List arguments name a launch request', () => {
  assert.deepEqual(launchRequestFromArgv([exe, '--new-window']), { kind: 'new-window' })
  assert.deepEqual(launchRequestFromArgv([exe, '--new=pdf']), {
    kind: 'new-document',
    documentKind: 'pdf',
  })
  assert.deepEqual(launchRequestFromArgv([exe, '--allow-file-access', '--open-project=p-1']), {
    kind: 'open-project',
    projectId: 'p-1',
  })
  // A development run: electron, the app folder, then the request.
  assert.deepEqual(launchRequestFromArgv(['electron', '/repo/dist-desktop', '--new=estimate']), {
    kind: 'new-document',
    documentKind: 'estimate',
  })
})

test('unknown or empty values and the executable are no request', () => {
  assert.equal(launchRequestFromArgv([exe]), null)
  assert.equal(launchRequestFromArgv([exe, '--new=board']), null)
  assert.equal(launchRequestFromArgv([exe, '--new=']), null)
  assert.equal(launchRequestFromArgv([exe, '--open-project=']), null)
  assert.equal(launchRequestFromArgv([exe, '--background']), null)
  assert.equal(launchRequestFromArgv(['--new-window']), null)
  assert.equal(launchRequestFromArgv([exe, 'Plan.auxx']), null)
})

test('launch arguments read back as their request', () => {
  const requests: LaunchRequest[] = [
    { kind: 'new-window' },
    { kind: 'new-document', documentKind: 'design' },
    { kind: 'new-document', documentKind: 'pdf' },
    { kind: 'new-document', documentKind: 'estimate' },
    { kind: 'open-project', projectId: 'abc-123' },
  ]
  for (const request of requests)
    assert.deepEqual(launchRequestFromArgv([exe, launchArgument(request)]), request)
  assert.equal(launchArgument({ kind: 'new-window' }), NEW_WINDOW_ARGUMENT)
})

test('launch arguments are never taken for files to open', () => {
  assert.deepEqual(
    filePathsFromArgv(
      [exe, '--new-window', '--new=pdf', '--open-project=x.auxx', '--open-project=y.pdf'],
      'C:\\',
    ),
    [],
  )
  assert.deepEqual(filePathsFromArgv([exe, '--new=design', '/a/Plan.auxx'], '/'), ['/a/Plan.auxx'])
})
