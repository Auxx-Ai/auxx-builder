import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DesktopAgentTool } from '../../src/platform/desktop/bridge-types.ts'
import { DocumentWindowRegistry } from './document-windows-policy.ts'
import {
  type AgentWindowView,
  agentCallToClaim,
  agentHolderOf,
  agentDocumentIdOf,
  defaultAgentRoute,
  electUserRoomHost,
  mergeAgentTools,
  othersOpenDocuments,
  projectIdOfAgentDocument,
  routeAgentCall,
  sendToWindows,
  toolListOrder,
} from './agent-windows.ts'

/** Two document windows: w1 shows the design, w2 the PDF; `focused` and `serving` as given. */
const view = (
  overrides: Partial<Omit<AgentWindowView, 'holderOf'>> = {},
  held: Record<string, string> = { 'design-1': 'w1', 'pdf-2': 'w2' },
): AgentWindowView => ({
  serving: ['w1', 'w2'],
  focused: 'w1',
  recent: ['w1', 'w2'],
  holderOf: (documentId) => held[documentId],
  ...overrides,
})

const tool = (name: string, description = name): DesktopAgentTool => ({
  name,
  title: name,
  description,
  inputSchema: { type: 'object', properties: {} },
})

test('a call naming a document goes to the window holding it, whichever is focused', () => {
  assert.deepEqual(routeAgentCall(view(), { documentId: 'pdf-2', page: 1 }), {
    windowId: 'w2',
    wait: false,
    held: true,
  })
  assert.deepEqual(routeAgentCall(view({ focused: 'w2' }), { documentId: 'design-1' }), {
    windowId: 'w1',
    wait: false,
    held: true,
  })
  // Still loading: wait for it rather than run it on the wrong window.
  assert.deepEqual(routeAgentCall(view({ serving: ['w1'] }), { documentId: 'pdf-2' }), {
    windowId: 'w2',
    wait: true,
    held: true,
  })
})

test('a call naming no document, or one no window holds, goes to the focused window', () => {
  assert.deepEqual(routeAgentCall(view({ focused: 'w2' }), {}), { windowId: 'w2', wait: false })
  assert.deepEqual(routeAgentCall(view(), { documentId: 'closed-pdf' }), {
    windowId: 'w1',
    wait: false,
  })
  assert.equal(agentDocumentIdOf({ documentId: '' }), undefined)
  assert.equal(agentDocumentIdOf(['x']), undefined)
  assert.equal(agentDocumentIdOf(null), undefined)
})

test('an id no window reported is asked of the windows; the one holding it takes the call', () => {
  // w1 (focused) shows 100 Main; w2's Sheets tab is 755 Fig, named by its tab id.
  assert.equal(agentCallToClaim(view(), { documentId: 'sheets.p-755' }), 'sheets.p-755')
  assert.deepEqual(routeAgentCall(view(), { documentId: 'sheets.p-755' }, ['w2']), {
    windowId: 'w2',
    wait: false,
    held: true,
  })
  // Both answer to it (one cloud document in two windows): the focused one.
  assert.deepEqual(routeAgentCall(view(), { documentId: 'cloud-1' }, ['w2', 'w1']), {
    windowId: 'w1',
    wait: false,
    held: true,
  })
  // None does (a closed library document): the focused window, as before.
  assert.deepEqual(routeAgentCall(view(), { documentId: 'closed-pdf' }, []), {
    windowId: 'w1',
    wait: false,
  })
  // A claimant that stopped serving is passed over.
  assert.deepEqual(
    routeAgentCall(view({ serving: ['w1'] }), { documentId: 'sheets.p-755' }, ['w2']),
    { windowId: 'w1', wait: false },
  )
  // Nothing to ask: no id, a reported id, or one window serving.
  assert.equal(agentCallToClaim(view(), {}), undefined)
  assert.equal(agentCallToClaim(view(), { documentId: 'pdf-2' }), undefined)
  assert.equal(
    agentCallToClaim(view({ serving: ['w1'] }), { documentId: 'sheets.p-755' }),
    undefined,
  )
})

test('RY5: a project id or its Sheets tab id goes to the window that has the project', () => {
  // w1 (the first window, still focused on macOS) shows 100 Main; w2 has project p-755, which
  // open_document { sheets: true } brought forward and opened its Sheets tab in.
  const registry = new DocumentWindowRegistry({ platform: 'darwin' })
  registry.add('w1')
  registry.add('w2')
  registry.update('w1', { projectId: 'p-960', documents: [], empty: false })
  registry.update('w2', {
    projectId: 'p-755',
    documents: [{ kind: 'pdf', libraryId: 'pdf-s101' }],
    empty: false,
  })
  const current: AgentWindowView = {
    serving: ['w1', 'w2'],
    focused: 'w1',
    recent: ['w1', 'w2'],
    holderOf: (libraryId) => registry.windowFor({ kind: 'document', libraryId, documentKind: '' }),
    projectHolderOf: (projectId) => registry.windowFor({ kind: 'project', projectId }),
  }
  for (const documentId of ['p-755', 'sheets.p-755', 'sheets.p-755~k3']) {
    assert.equal(agentHolderOf(current, documentId), 'w2', documentId)
    assert.deepEqual(routeAgentCall(current, { documentId }), {
      windowId: 'w2',
      wait: false,
      held: true,
    })
    // Known: nothing to ask the windows.
    assert.equal(agentCallToClaim(current, { documentId }), undefined)
  }
  // A member PDF still goes by the document; a closed document to the focused window, not held.
  assert.deepEqual(routeAgentCall(current, { documentId: 'pdf-s101' }), {
    windowId: 'w2',
    wait: false,
    held: true,
  })
  assert.deepEqual(routeAgentCall(current, { documentId: 'closed-pdf' }), {
    windowId: 'w1',
    wait: false,
  })
  assert.equal(projectIdOfAgentDocument('sheets.p-1~abc'), 'p-1')
  assert.equal(projectIdOfAgentDocument('sheets.'), 'sheets.')
  assert.equal(projectIdOfAgentDocument('pdf-1'), 'pdf-1')
  // The window that has the project, as a Finder open of it would place it (existing).
  assert.deepEqual(registry.placeOpen({ kind: 'project', projectId: 'p-755' }, 'w1'), {
    kind: 'existing',
    windowId: 'w2',
  })
})

test('fallback order: focused, then focused last that serves, then the latest serving (hidden)', () => {
  assert.deepEqual(defaultAgentRoute(view({ focused: undefined, recent: ['w2', 'w1'] })), {
    windowId: 'w2',
    wait: false,
  })
  assert.deepEqual(
    defaultAgentRoute(view({ focused: undefined, recent: ['w3'], serving: ['w1', 'w2'] })),
    { windowId: 'w2', wait: false },
  )
  // Every document window closed: the hidden window serves.
  assert.deepEqual(
    defaultAgentRoute(view({ focused: undefined, recent: [], serving: ['hidden'] })),
    { windowId: 'hidden', wait: false },
  )
  assert.equal(defaultAgentRoute(view({ focused: undefined, recent: [], serving: [] })), undefined)
  // A focused window still loading is waited for.
  assert.deepEqual(defaultAgentRoute(view({ focused: 'w3' })), { windowId: 'w3', wait: true })
})

test('the tool list is the union of every window, the focused window first for a shared name', () => {
  const current = view({ focused: 'w2', serving: ['w1', 'w2', 'w3'] })
  assert.deepEqual(toolListOrder(current), ['w2', 'w3', 'w1'])
  const merged = mergeAgentTools([
    [tool('get_context', 'pdf'), tool('create_markup')],
    undefined,
    [tool('get_context', 'design'), tool('create_wall')],
  ])
  assert.deepEqual(
    merged.map((item) => `${item.name}:${item.description}`),
    ['get_context:pdf', 'create_markup:create_markup', 'create_wall:create_wall'],
  )
})

test('the user room host: the first visible window, kept while it lives, handed over on close', () => {
  const w1 = { windowId: 'w1', visible: true }
  const w2 = { windowId: 'w2', visible: true }
  const hidden = { windowId: 'w0', visible: false }
  assert.equal(electUserRoomHost(undefined, [w1, w2]), 'w1')
  // A newer window does not take over.
  assert.equal(electUserRoomHost('w2', [w1, w2]), 'w2')
  // w1 closed (or crashed): w2.
  assert.equal(electUserRoomHost('w1', [w2]), 'w2')
  // Every visible window closed: the hidden one.
  assert.equal(electUserRoomHost('w2', [hidden]), 'w0')
  // A hidden host gives way to a visible window.
  assert.equal(electUserRoomHost('w0', [hidden, w1]), 'w1')
  assert.equal(electUserRoomHost('w1', []), undefined)
})

test('the host hears the documents of every other window, each once', () => {
  assert.deepEqual(
    othersOpenDocuments(
      [
        { windowId: 'w1', documents: [{ kind: 'design', libraryId: 'design-1' }] },
        {
          windowId: 'w2',
          documents: [
            { kind: 'pdf', libraryId: 'pdf-2', filePath: '/x/A-101.pdf' },
            { kind: 'design', libraryId: 'design-1' },
          ],
        },
        { windowId: 'w3', documents: [{ kind: 'pdf', libraryId: 'pdf-2' }] },
      ],
      'w1',
    ),
    [{ kind: 'pdf', libraryId: 'pdf-2', filePath: '/x/A-101.pdf' }],
  )
})

test('a broadcast reaches every live window but the one left out', () => {
  const sent: string[] = []
  const window = (id: string, destroyed = false) => ({
    isDestroyed: () => destroyed,
    webContents: {
      id,
      isDestroyed: () => destroyed,
      send: (channel: string, value: unknown) => void sent.push(`${id} ${channel} ${value}`),
    },
  })
  const w1 = window('w1')
  const w2 = window('w2')
  assert.equal(sendToWindows([w1, w2, window('w3', true)], 'status', 'on'), 2)
  assert.deepEqual(sent, ['w1 status on', 'w2 status on'])
  sent.length = 0
  sendToWindows([w1, w2], 'clients', 'x', w1.webContents)
  assert.deepEqual(sent, ['w2 clients x'])
})
