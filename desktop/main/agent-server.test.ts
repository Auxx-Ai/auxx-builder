import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import type { DesktopAgentTool } from '../../src/platform/desktop/bridge-types.ts'
import {
  type AgentEndpointFile,
  AgentServer,
  clientDisplayName,
  originAllowed,
  serverInfo,
  parseResourceUri,
  toolResultContent,
} from './agent-server.ts'

const TOOLS: DesktopAgentTool[] = [
  {
    name: 'get_context',
    title: 'Context',
    description: 'The open document.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'render_view',
    title: 'Render',
    description: 'A PNG.',
    inputSchema: { type: 'object', properties: {} },
  },
]

/** A renderer that answers like `runAgentTool`, recording consent questions and calls. */
function fakeRenderer(consent = true, kind: 'design' | 'pdf' = 'design') {
  const calls: { name: string; input: unknown }[] = []
  const asked: string[] = []
  return {
    calls,
    asked,
    port: {
      listTools: async () => TOOLS,
      callTool: async (name: string, input: unknown) => {
        calls.push({ name, input })
        if (name === 'render_view')
          return {
            ok: true as const,
            value: { mimeType: 'image/png', data: 'iVBORw0KGgo=', width: 1, height: 1 },
          }
        if (name === 'get_context' && kind === 'pdf')
          return {
            ok: true as const,
            value: { documentKind: 'pdf', documentId: 'p1', name: 'A-101', pageCount: 2 },
          }
        if (name === 'get_context') return { ok: true as const, value: { kind: 'design' } }
        if (name === 'list_pages' && (input as { documentId?: string }).documentId === 'gone')
          return { ok: false as const, reason: 'There is no PDF "gone" in the library.' }
        if (name === 'list_pages')
          return {
            ok: true as const,
            value: {
              pages: [
                { id: 'pg-a', number: 1 },
                { id: 'pg-b', number: 2 },
              ],
            },
          }
        if (name === 'render_page')
          return {
            ok: true as const,
            value: {
              mimeType: 'image/png',
              data: Buffer.from((input as { page: string }).page).toString('base64'),
            },
          }
        return { ok: false as const, reason: `Unknown tool "${name}".` }
      },
      askConsent: async (request: { clientId: string; clientName: string }) => {
        asked.push(request.clientName)
        return consent
      },
    },
  }
}

async function started(consent = true, kind: 'design' | 'pdf' = 'design') {
  const folder = await mkdtemp(join(tmpdir(), 'auxx-agent-'))
  const endpointFile = join(folder, 'agent-endpoint.json')
  const renderer = fakeRenderer(consent, kind)
  const statuses: number[] = []
  const server = new AgentServer({
    renderer: renderer.port,
    endpointFile,
    appVersion: '0.0.0-test',
    onStatus: (status) => statuses.push(status.clients.length),
  })
  const endpoint = (await server.start())!
  const cleanup = async () => {
    await server.stop()
    await rm(folder, { recursive: true, force: true })
  }
  return { server, endpoint, endpointFile, renderer, statuses, cleanup }
}

async function connect(endpoint: AgentEndpointFile, name = 'claude-code', token = endpoint.token) {
  const client = new Client({ name, version: '1.0.0' })
  let streamOpened = () => {}
  /** Resolves when the standalone SSE stream (the GET after `initialized`) was answered. */
  const streamOpen = new Promise<void>((resolve) => {
    streamOpened = resolve
  })
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      const response = await fetch(url, init)
      if ((init?.method ?? 'GET') === 'GET' && response.ok) streamOpened()
      return response
    },
  })
  await client.connect(transport)
  return { client, transport, streamOpen }
}

test('writes the endpoint file with mode 0600 and removes it on stop', async () => {
  const { endpoint, endpointFile, cleanup, server } = await started()
  try {
    const saved = JSON.parse(await readFile(endpointFile, 'utf8')) as AgentEndpointFile
    assert.equal(saved.url, endpoint.url)
    assert.match(saved.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    assert.ok(saved.token.length >= 32)
    if (process.platform !== 'win32') assert.equal((await stat(endpointFile)).mode & 0o777, 0o600)
    await server.stop()
    await assert.rejects(stat(endpointFile))
  } finally {
    await cleanup()
  }
})

test('refuses a missing or wrong bearer token', async () => {
  const { endpoint, cleanup } = await started()
  try {
    const plain = await fetch(endpoint.url, { method: 'POST', body: '{}' })
    assert.equal(plain.status, 401)
    await assert.rejects(connect(endpoint, 'claude-code', 'wrong'))
  } finally {
    await cleanup()
  }
})

test('refuses a request from a web page origin', async () => {
  const { endpoint, cleanup } = await started()
  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${endpoint.token}`,
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
    assert.equal(response.status, 403)
    assert.equal(originAllowed(undefined), true)
    assert.equal(originAllowed('http://localhost:5173'), true)
    assert.equal(originAllowed('https://evil.example'), false)
    assert.equal(originAllowed('null'), false)
  } finally {
    await cleanup()
  }
})

test('lists and calls tools through the renderer, asking consent once per client', async () => {
  const { endpoint, renderer, server, cleanup } = await started()
  try {
    const { client } = await connect(endpoint)
    const listed = await client.listTools()
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      ['get_context', 'render_view'],
    )
    assert.equal(server.status().clients[0]?.clientName, 'Claude Code')
    const context = await client.callTool({ name: 'get_context', arguments: { a: 1 } })
    assert.deepEqual(context.content, [{ type: 'text', text: '{"kind":"design"}' }])
    const image = await client.callTool({ name: 'render_view', arguments: {} })
    assert.deepEqual(
      (image.content as { type: string }[]).map((part) => part.type),
      ['image', 'text'],
    )
    assert.deepEqual(renderer.asked, ['Claude Code'])
    assert.deepEqual(renderer.calls[0], { name: 'get_context', input: { a: 1 } })
    assert.equal(server.status().clients[0]?.allowed, true)

    // A second session of the same client is not asked again.
    const second = await connect(endpoint)
    await second.client.callTool({ name: 'get_context', arguments: {} })
    assert.deepEqual(renderer.asked, ['Claude Code'])
    await second.client.close()
    await client.close()
  } finally {
    await cleanup()
  }
})

test('a refused client gets an error and no call reaches the renderer', async () => {
  const { endpoint, renderer, cleanup } = await started(false)
  try {
    const { client } = await connect(endpoint, 'claude-ai')
    const result = await client.callTool({ name: 'get_context', arguments: {} })
    assert.equal(result.isError, true)
    assert.match(JSON.stringify(result.content), /did not allow Claude Desktop/)
    await client.callTool({ name: 'get_context', arguments: {} })
    assert.deepEqual(renderer.asked, ['Claude Desktop'])
    assert.equal(renderer.calls.length, 0)
    await client.close()
  } finally {
    await cleanup()
  }
})

test('status reports a refused session, and allow lets its client in (IL-11)', async () => {
  const { endpoint, renderer, server, cleanup } = await started(false)
  try {
    const { client } = await connect(endpoint, 'claude-ai')
    assert.equal(server.status().clients[0]?.denied, false)
    await client.callTool({ name: 'get_context', arguments: {} })
    const [refused] = server.status().clients
    assert.deepEqual(
      { allowed: refused.allowed, denied: refused.denied },
      { allowed: false, denied: true },
    )
    server.allow('no-such-session')
    server.allow(refused.id)
    assert.deepEqual(
      { allowed: server.status().clients[0].allowed, denied: server.status().clients[0].denied },
      { allowed: true, denied: false },
    )
    const result = await client.callTool({ name: 'get_context', arguments: {} })
    assert.equal(result.isError, undefined)
    // Not asked again: the user's Allow is the answer.
    assert.deepEqual(renderer.asked, ['Claude Desktop'])
    assert.equal(renderer.calls.length, 1)
    await client.close()
  } finally {
    await cleanup()
  }
})

test("allow lets in the client's other refused sessions too (IL-11)", async () => {
  const { endpoint, renderer, server, cleanup } = await started(false)
  try {
    const first = await connect(endpoint, 'claude-ai')
    const second = await connect(endpoint, 'claude-ai')
    await first.client.callTool({ name: 'get_context', arguments: {} })
    await second.client.callTool({ name: 'get_context', arguments: {} })
    assert.deepEqual(
      server.status().clients.map((client) => client.denied),
      [true, true],
    )
    server.allow(server.status().clients[0].id)
    assert.deepEqual(
      server.status().clients.map((client) => [client.allowed, client.denied]),
      [
        [true, false],
        [true, false],
      ],
    )
    const result = await second.client.callTool({ name: 'get_context', arguments: {} })
    assert.equal(result.isError, undefined)
    assert.equal(renderer.calls.length, 1)
    await first.client.close()
    await second.client.close()
  } finally {
    await cleanup()
  }
})

test('status tells a session not asked yet from an allowed and a refused one', async () => {
  const { endpoint, server, cleanup } = await started()
  try {
    const { client } = await connect(endpoint)
    // Connected, no call yet: neither allowed nor refused.
    assert.deepEqual(
      { allowed: server.status().clients[0].allowed, denied: server.status().clients[0].denied },
      { allowed: false, denied: false },
    )
    await client.callTool({ name: 'get_context', arguments: {} })
    assert.equal(server.status().clients[0].allowed, true)
    await client.close()
  } finally {
    await cleanup()
  }
})

test('sends tools/list_changed and ends sessions on disconnect', async () => {
  const { endpoint, server, cleanup } = await started()
  try {
    const { client, streamOpen } = await connect(endpoint)
    const changed = new Promise<void>((resolve) =>
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve()),
    )
    // The standalone SSE stream opens after `initialized`; the notification goes over it.
    await streamOpen
    server.toolsChanged()
    await changed
    assert.equal(server.status().clients.length, 1)
    await server.disconnect()
    assert.equal(server.status().clients.length, 0)
    await assert.rejects(client.listTools())
    await client.close().catch(() => {})
  } finally {
    await cleanup()
  }
})

test('turns results into MCP content', () => {
  assert.deepEqual(toolResultContent({ ok: false, reason: 'Locked.', refusedIds: ['w1'] }), {
    isError: true,
    content: [{ type: 'text', text: 'Locked. (refused: w1)' }],
  })
  assert.deepEqual(toolResultContent({ ok: true, value: { id: 'w1' }, undoLabel: 'Agent: wall' }), {
    content: [{ type: 'text', text: '{"value":{"id":"w1"},"undoLabel":"Agent: wall"}' }],
  })
  assert.equal(clientDisplayName({ name: 'cursor', title: 'Cursor' }), 'Cursor')
})

test('names the server and its version, dev runs apart from the installed app', () => {
  assert.deepEqual(serverInfo(undefined, '0.1.27'), {
    name: 'auxx-desktop',
    title: 'Auxx Builder 0.1.27',
    version: '0.1.27',
  })
  assert.equal(serverInfo('auxx-desktop-dev', '0.1.27').title, 'Auxx Builder 0.1.27 (dev)')
})

test('offers the open PDF’s pages as resources and the two prompts (AG2-X)', async () => {
  const { endpoint, renderer, cleanup } = await started(true, 'pdf')
  try {
    const { client } = await connect(endpoint)
    const templates = await client.listResourceTemplates()
    assert.deepEqual(
      templates.resourceTemplates.map((template) => template.uriTemplate),
      ['auxx://design/{id}/context', 'auxx://pdf/{id}/pages/{n}.png'],
    )
    const listed = await client.listResources()
    assert.deepEqual(
      listed.resources.map((resource) => resource.uri),
      ['auxx://pdf/p1/pages/1.png', 'auxx://pdf/p1/pages/2.png'],
    )
    const page = await client.readResource({ uri: 'auxx://pdf/p1/pages/2.png' })
    assert.deepEqual(page.contents, [
      {
        uri: 'auxx://pdf/p1/pages/2.png',
        mimeType: 'image/png',
        blob: Buffer.from('pg-b').toString('base64'),
      },
    ])
    // A PDF that is not open is read in the background, by its id.
    const other = await client.readResource({ uri: 'auxx://pdf/other/pages/1.png' })
    assert.equal(
      (other.contents[0] as { blob: string }).blob,
      Buffer.from('pg-a').toString('base64'),
    )
    assert.deepEqual(renderer.calls.filter((call) => call.name === 'render_page').at(-1)?.input, {
      documentId: 'other',
      page: 'pg-a',
    })
    await assert.rejects(
      client.readResource({ uri: 'auxx://pdf/gone/pages/1.png' }),
      /no PDF "gone"/,
    )
    await assert.rejects(client.readResource({ uri: 'auxx://pdf/p1/pages/3.png' }), /no page 3/)
    assert.deepEqual(renderer.asked, ['Claude Code'])

    const prompts = await client.listPrompts()
    assert.deepEqual(
      prompts.prompts.map((prompt) => prompt.title),
      ['Review this garage', 'Take off this sheet'],
    )
    const takeoff = await client.getPrompt({ name: 'takeoff-sheet', arguments: { page: '3' } })
    assert.match(JSON.stringify(takeoff.messages), /page 3/)
    await client.close()
  } finally {
    await cleanup()
  }
})

test('reads the design context resource, refused without consent', async () => {
  const allowed = await started()
  try {
    const { client } = await connect(allowed.endpoint)
    // The fake design context has no designId, so the open design is unknown here.
    assert.deepEqual((await client.listResources()).resources, [])
    await client.close()
  } finally {
    await allowed.cleanup()
  }
  const refused = await started(false)
  try {
    const { client } = await connect(refused.endpoint)
    await assert.rejects(client.readResource({ uri: 'auxx://design/d1/context' }), /did not allow/)
    assert.equal(refused.renderer.calls.length, 0)
    await client.close()
  } finally {
    await refused.cleanup()
  }
  assert.deepEqual(parseResourceUri('auxx://design/d%201/context'), { kind: 'design', id: 'd 1' })
  assert.deepEqual(parseResourceUri('auxx://pdf/p1/pages/12.png'), {
    kind: 'pdf',
    id: 'p1',
    page: 12,
  })
  assert.equal(parseResourceUri('auxx://pdf/p1/pages/0.png'), null)
})
