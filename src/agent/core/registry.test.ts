import { afterEach, describe, expect, it } from 'vitest'
import { flushMacrotasks } from '../../test-support/async'
import { z } from 'zod'
import { AsyncLocalStorage } from 'node:async_hooks'
import { type AgentCallContext, asyncLocalAgentContextStore, setAgentContextStore } from './context'
import { agentOk, defineAgentTool } from './define'
import { toolsOfEdition } from './edition-tools'
import { agentQuantitySource, registerAgentQuantitySource } from './quantities'
import {
  agentCallScope,
  agentToolsFor,
  type AgentCallTiming,
  createAgentRegistry,
  currentAgentHost,
  describeAgentTools,
  registerAgentHost,
  registerAgentTools,
  runAgentTool,
  onAgentCall,
  subscribeAgentRegistry,
  viewOnlyRefusal,
} from './registry'
import type { AgentHostBase } from './types'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const keep = (cleanup: () => void) => cleanups.push(cleanup)

/**
 * Gates in place of timed waits, so an interleaving does not depend on timer luck: a gated call
 * waits for its id, and `together` runs calls while it opens one waiting call a round, after
 * everything that could start has started, preferring the ids listed first (the call that would
 * have waited less). A round with no listed call waiting means the calls are stuck.
 */
function gates() {
  const waiting = new Map<string, () => void>()
  return {
    wait: (id: string) =>
      new Promise<void>((resolve) => {
        waiting.set(id, resolve)
      }),
    async together<T>(preference: readonly string[], calls: Promise<T>[], round?: () => void) {
      const opened = (async () => {
        const left = [...preference]
        while (left.length) {
          await flushMacrotasks()
          round?.()
          const next = left.find((id) => waiting.has(id))
          if (next === undefined) throw new Error(`No gated call waits; left: ${left.join(', ')}`)
          waiting.get(next)!()
          waiting.delete(next)
          left.splice(left.indexOf(next), 1)
        }
      })()
      const [results] = await Promise.all([Promise.all(calls), opened])
      return results
    },
  }
}

const echo = defineAgentTool({
  name: 'echo',
  title: 'Echo',
  description: 'Returns its text.',
  documentKind: 'design',
  effect: 'read',
  input: z.strictObject({ text: z.string(), times: z.number().int().default(1) }),
  run: (_host: AgentHostBase, { text, times }) => agentOk(text.repeat(times)),
})
const boom = defineAgentTool({
  name: 'boom',
  title: 'Boom',
  description: 'Throws.',
  documentKind: 'any',
  effect: 'edit',
  input: z.strictObject({}),
  run: () => {
    throw new Error('It broke.')
  },
})
const pdfOnly = defineAgentTool({
  name: 'pdf_only',
  title: 'PDF only',
  description: 'A PDF tool.',
  documentKind: 'pdf',
  effect: 'read',
  input: z.strictObject({}),
  run: () => agentOk(null),
})

describe('agent tool registry', () => {
  it('generates the JSON Schema of the input from zod', () => {
    expect(echo.inputSchema).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' }, times: { type: 'integer', default: 1 } },
      required: ['text'],
      additionalProperties: false,
    })
  })

  it('runs a tool with parsed input against the current host', async () => {
    keep(registerAgentTools('test', [echo]))
    keep(registerAgentHost({ kind: 'design' }))
    expect(await runAgentTool('echo', { text: 'ab', times: 2 })).toEqual({
      ok: true,
      value: 'abab',
    })
  })

  it("awaits the host's beforeCall before each call (settled family geometry, FC5)", async () => {
    const order: string[] = []
    const tool = defineAgentTool({
      name: 'after_settle',
      title: 'After settle',
      description: 'Reads after the host settled.',
      documentKind: 'design',
      effect: 'read',
      input: z.strictObject({}),
      run: () => {
        order.push('run')
        return agentOk(null)
      },
    })
    keep(registerAgentTools('test', [tool]))
    keep(
      registerAgentHost({
        kind: 'design',
        beforeCall: async () => {
          await flushMacrotasks()
          order.push('settled')
        },
      }),
    )
    expect(await runAgentTool('after_settle', {})).toEqual({ ok: true, value: null })
    expect(order).toEqual(['settled', 'run'])
  })

  it('refuses every edit tool on a view-only document with its reason; read tools still run', async () => {
    let edits = 0
    const mark = defineAgentTool({
      name: 'mark',
      title: 'Mark',
      description: 'Edits.',
      documentKind: 'any',
      effect: 'edit',
      input: z.strictObject({}),
      run: () => {
        edits++
        return agentOk(null)
      },
    })
    keep(registerAgentTools('test', [echo, mark]))
    let reason: string | null = 'Your role is Viewer.'
    keep(registerAgentHost({ kind: 'design', viewOnly: () => reason }))
    expect(await runAgentTool('mark', {})).toEqual({
      ok: false,
      reason: viewOnlyRefusal('mark', 'Your role is Viewer.'),
    })
    expect(viewOnlyRefusal('mark', 'Your role is Viewer.')).toMatch(/view only.*mark/)
    expect(edits).toBe(0)
    expect(await runAgentTool('echo', { text: 'a' })).toEqual({ ok: true, value: 'a' })
    // Live: a member again.
    reason = null
    expect(await runAgentTool('mark', {})).toEqual({ ok: true, value: null })
    expect(edits).toBe(1)
  })

  it('refuses unknown tools, invalid input, no document and the wrong kind', async () => {
    keep(registerAgentTools('test', [echo, pdfOnly]))
    expect(await runAgentTool('nope', {})).toMatchObject({ ok: false, reason: /Unknown tool/ })
    expect(await runAgentTool('echo', { text: 'a' })).toMatchObject({
      ok: false,
      reason: 'No document is open.',
    })
    keep(registerAgentHost({ kind: 'design' }))
    const invalid = await runAgentTool('echo', { text: 3, extra: true })
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.reason).toMatch(/^Invalid input for echo: text: /)
    expect(await runAgentTool('pdf_only')).toEqual({
      ok: false,
      reason: 'pdf_only works on a pdf document; the open document is a design.',
    })
  })

  it('turns a thrown error into a refusal', async () => {
    keep(registerAgentTools('test', [boom]))
    keep(registerAgentHost({ kind: 'pdf' }))
    expect(await runAgentTool('boom', {})).toEqual({ ok: false, reason: 'It broke.' })
  })

  it('runs edits one at a time, in order', async () => {
    const log: string[] = []
    const g = gates()
    const slow = defineAgentTool({
      name: 'slow',
      title: 'Slow',
      description: 'Waits.',
      documentKind: 'any',
      effect: 'edit',
      input: z.strictObject({ id: z.string() }),
      async run(_host: AgentHostBase, { id }) {
        log.push(`start ${id}`)
        await g.wait(id)
        log.push(`end ${id}`)
        return agentOk(id)
      },
    })
    keep(registerAgentTools('test', [slow]))
    keep(registerAgentHost({ kind: 'design' }))
    // b would finish first if it ran at once.
    await g.together(
      ['b', 'a'],
      [runAgentTool('slow', { id: 'a' }), runAgentTool('slow', { id: 'b' })],
    )
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b'])
  })

  it('lists the tools of the open kind and tells subscribers of changes', () => {
    let changes = 0
    keep(subscribeAgentRegistry(() => changes++))
    keep(registerAgentTools('design', [echo, boom]))
    keep(registerAgentTools('pdf', [pdfOnly]))
    expect(describeAgentTools(null).map((tool) => tool.name)).toEqual(['echo', 'boom', 'pdf_only'])
    const unregister = registerAgentHost({ kind: 'pdf' })
    expect(describeAgentTools().map((tool) => tool.name)).toEqual(['boom', 'pdf_only'])
    expect(agentToolsFor('design').map((tool) => tool.name)).toEqual(['echo', 'boom'])
    unregister()
    expect(currentAgentHost()).toBeNull()
    expect(changes).toBe(4)
  })

  it('refuses a name another group registered and keeps a newer host on a stale unregister', () => {
    keep(registerAgentTools('a', [echo]))
    expect(() => registerAgentTools('b', [echo])).toThrow(/already registered by "a"/)
    const first = registerAgentHost({ kind: 'design' })
    const second: AgentHostBase = { kind: 'pdf' }
    keep(registerAgentHost(second))
    first()
    expect(currentAgentHost()).toBe(second)
  })

  it('lets a design tool and a PDF tool share a name and runs the one of the open kind', async () => {
    const pdfEcho = defineAgentTool({
      name: 'echo',
      title: 'Echo',
      description: 'The PDF echo.',
      documentKind: 'pdf',
      effect: 'read',
      input: z.strictObject({ text: z.string() }),
      run: (_host: AgentHostBase, { text }) => agentOk(`pdf ${text}`),
    })
    keep(registerAgentTools('design', [echo]))
    keep(registerAgentTools('pdf', [pdfEcho]))
    expect(() => registerAgentTools('other', [boom, { ...boom, name: 'echo' }])).toThrow(
      /already registered/,
    )
    const unregister = registerAgentHost({ kind: 'pdf' })
    expect(await runAgentTool('echo', { text: 'a' })).toEqual({ ok: true, value: 'pdf a' })
    unregister()
    keep(registerAgentHost({ kind: 'design' }))
    expect(await runAgentTool('echo', { text: 'a' })).toEqual({ ok: true, value: 'a' })
    expect(describeAgentTools().filter((tool) => tool.name === 'echo')).toHaveLength(1)
    expect(describeAgentTools(null).filter((tool) => tool.name === 'echo')).toHaveLength(1)
  })

  it('leaves the tools for designs and estimates out of Auxx PDF alone', () => {
    const tools = [{ name: 'model_takeoff' }, { name: 'get_context' }]
    expect(toolsOfEdition(tools, true)).toEqual([{ name: 'get_context' }])
    expect(toolsOfEdition(tools, false)).toEqual(tools)
  })
})

describe('registry instances (H3)', () => {
  const slowTool = (log: string[], g: ReturnType<typeof gates>) =>
    defineAgentTool({
      name: 'slow',
      title: 'Slow',
      description: 'Waits, then reads its scope.',
      documentKind: 'any',
      effect: 'read',
      input: z.strictObject({ id: z.string() }),
      async run(_host: AgentHostBase, { id }) {
        log.push(`start ${id}`)
        await g.wait(id)
        log.push(`end ${id}`)
        return agentOk([...(agentCallScope()?.cloudDocumentIds ?? [])])
      },
    })

  it('runs a project tool by its old set name (PJ-1, tool-aliases.ts)', async () => {
    const registry = createAgentRegistry()
    const getProject = defineAgentTool({
      name: 'get_project',
      title: 'Get project',
      description: 'Reads a project.',
      documentKind: 'any',
      requiresDocument: false,
      effect: 'read',
      input: z.strictObject({}),
      run: async () => agentOk('project'),
    })
    registry.registerTools('test', [getProject])
    expect(await registry.run('get_set', {})).toEqual({ ok: true, value: 'project' })
    expect(registry.describe(null).map((tool) => tool.name)).toEqual(['get_project'])
  })

  it('keeps its own tools and host apart from the app registry', async () => {
    const registry = createAgentRegistry()
    registry.registerTools('design', [echo])
    registry.registerHost({ kind: 'design' })
    expect(currentAgentHost()).toBeNull()
    expect(describeAgentTools(null)).toEqual([])
    expect(describeAgentTools(undefined, registry).map((tool) => tool.name)).toEqual(['echo'])
    expect(await runAgentTool('echo', { text: 'a' }, { registry })).toEqual({
      ok: true,
      value: 'a',
    })
    expect(await runAgentTool('echo', { text: 'a' })).toMatchObject({ ok: false })
  })

  it('runs the calls of every registry one at a time with the default store', async () => {
    const log: string[] = []
    const g = gates()
    const [a, b] = [createAgentRegistry(), createAgentRegistry()]
    for (const registry of [a, b]) {
      registry.registerTools('test', [slowTool(log, g)])
      registry.registerHost({ kind: 'design' })
    }
    const results = await g.together(
      ['b', 'a'],
      [
        a.run('slow', { id: 'a' }, { scope: { cloudDocumentIds: new Set(['A']) } }),
        b.run('slow', { id: 'b' }, { scope: { cloudDocumentIds: new Set(['B']) } }),
      ],
    )
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b'])
    expect(results).toEqual([
      { ok: true, value: ['A'] },
      { ok: true, value: ['B'] },
    ])
  })

  it('runs registries at once over AsyncLocalStorage, each call with its own scope', async () => {
    keep(
      setAgentContextStore(asyncLocalAgentContextStore(new AsyncLocalStorage<AgentCallContext>())),
    )
    const log: string[] = []
    const g = gates()
    const [a, b] = [createAgentRegistry(), createAgentRegistry()]
    for (const registry of [a, b]) {
      registry.registerTools('test', [slowTool(log, g)])
      registry.registerHost({ kind: 'design' })
    }
    const results = await g.together(
      ['b', 'a'],
      [
        a.run('slow', { id: 'a' }, { scope: { cloudDocumentIds: new Set(['A']) } }),
        b.run('slow', { id: 'b' }, { scope: { cloudDocumentIds: new Set(['B']) } }),
      ],
    )
    expect(log).toEqual(['start a', 'start b', 'end b', 'end a'])
    expect(results).toEqual([
      { ok: true, value: ['A'] },
      { ok: true, value: ['B'] },
    ])
  })

  it('lends its ports to its calls, hiding the app ports; isolated hides every app port', async () => {
    const answer = (name: string) => ({
      elements: async () => ({ refusal: name }),
    })
    keep(registerAgentQuantitySource(answer('app')))
    const ask = defineAgentTool({
      name: 'ask',
      title: 'Ask',
      description: 'Asks the quantity source.',
      documentKind: 'any',
      effect: 'read',
      input: z.strictObject({}),
      run: async (host: AgentHostBase) =>
        agentOk(await agentQuantitySource().elements(host, { setId: 's' } as never)),
    })
    const lent = createAgentRegistry({ ports: { quantities: answer('lent') } })
    const isolated = createAgentRegistry({ isolated: true })
    for (const registry of [lent, isolated, createAgentRegistry()]) {
      registry.registerTools('test', [ask])
      registry.registerHost({ kind: 'estimate' })
    }
    expect(await lent.run('ask')).toEqual({ ok: true, value: { refusal: 'lent' } })
    expect(await isolated.run('ask')).toMatchObject({
      ok: true,
      value: { refusal: expect.stringMatching(/not available here/) },
    })
    keep(registerAgentTools('test', [ask]))
    keep(registerAgentHost({ kind: 'estimate' }))
    expect(await runAgentTool('ask')).toEqual({ ok: true, value: { refusal: 'app' } })
  })

  it('runs an explicitContext registry beside the app without the store (HL-6)', async () => {
    const log: string[] = []
    const g = gates()
    const scoped = (host: AgentHostBase) => [...(agentCallScope(host)?.cloudDocumentIds ?? [])]
    const slowHost = defineAgentTool({
      name: 'slow',
      title: 'Slow',
      description: 'Waits, then reads its scope by its host and by the store.',
      documentKind: 'any',
      effect: 'read',
      input: z.strictObject({ id: z.string() }),
      async run(host: AgentHostBase, { id }) {
        log.push(`start ${id}`)
        await g.wait(id)
        log.push(`end ${id}`)
        const port = await agentQuantitySource(host).elements(null, { setId: 's' } as never)
        return agentOk({ byHost: scoped(host), store: scoped(null as never), port })
      },
    })
    const answer = (name: string) => ({ elements: async () => ({ refusal: name }) })
    keep(registerAgentQuantitySource(answer('app')))
    const headless = createAgentRegistry({
      explicitContext: true,
      isolated: true,
      ports: { quantities: answer('headless') },
    })
    headless.registerTools('test', [slowHost])
    headless.registerHost({ kind: 'estimate' })
    keep(registerAgentTools('test', [slowHost]))
    keep(registerAgentHost({ kind: 'design' }))
    const outside: (readonly string[])[] = []
    const results = await g.together(
      ['h', 'app'],
      [
        runAgentTool('slow', { id: 'app' }, { scope: { cloudDocumentIds: new Set(['A']) } }),
        headless.run('slow', { id: 'h' }, { scope: { cloudDocumentIds: new Set(['H']) } }),
      ],
      // Read the store between the calls' steps, as code outside both would.
      () => outside.push(scoped(null as never)),
    )
    expect(outside).not.toEqual([])
    // The headless call did not wait for the app's, and saw its own scope and port only.
    expect(log).toEqual(['start app', 'start h', 'end h', 'end app'])
    expect(results[1]).toEqual({
      ok: true,
      value: { byHost: ['H'], store: ['A'], port: { refusal: 'headless' } },
    })
    expect(results[0]).toEqual({
      ok: true,
      value: { byHost: ['A'], store: ['A'], port: { refusal: 'app' } },
    })
    // Code outside both calls never saw the headless call's scope.
    expect(outside.some((ids) => ids.includes('H'))).toBe(false)
  })

  it('refuses a tool whose needs the runner does not provide (H2)', async () => {
    const picture = defineAgentTool({
      name: 'picture',
      title: 'Picture',
      description: 'Needs a rendered view.',
      documentKind: 'design',
      effect: 'read',
      needs: ['render', 'kernel'],
      input: z.strictObject({}),
      run: () => agentOk('drawn'),
    })
    const registry = createAgentRegistry({ provides: new Set(['kernel']) })
    registry.registerTools('design', [picture, echo])
    registry.registerHost({ kind: 'design' })
    const refused = await registry.run('picture')
    expect(refused).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^picture needs a rendered view \(needs: render\)/),
    })
    expect(await registry.run('echo', { text: 'b' })).toEqual({ ok: true, value: 'b' })
    expect(registry.describe().find((tool) => tool.name === 'picture')?.needs).toEqual([
      'render',
      'kernel',
    ])
  })
})

describe('call timing hooks (AS-0)', () => {
  it('reports each call once settled: queue wait, duration, outcome, effect and kind', async () => {
    let clock = 0
    const registry = createAgentRegistry({ now: () => clock })
    const slow = defineAgentTool({
      name: 'slow',
      title: 'Slow',
      description: 'Takes 30 ms of the clock.',
      documentKind: 'design',
      effect: 'read',
      input: z.strictObject({}),
      run: async () => {
        await Promise.resolve()
        clock += 30
        return agentOk('done')
      },
    })
    registry.registerTools('design', [slow, echo, boom])
    registry.registerHost({ kind: 'design' })
    const heard: AgentCallTiming[] = []
    const stop = registry.onCall((call) => heard.push(call))
    const answers = await Promise.all([
      registry.run('slow'),
      registry.run('echo', { text: 'a' }),
      registry.run('boom'),
      registry.run('echo', { text: 1 }),
      registry.run('nothing'),
    ])
    // The answers are the ones the registry gives without listeners.
    expect(answers.map((answer) => answer.ok)).toEqual([true, true, false, false, false])
    expect(heard).toEqual([
      // A read beside slow: no wait, and it settled first (its duration is the shared clock's,
      // which slow moved meanwhile).
      expect.objectContaining({ name: 'echo', ok: true, queueWaitMs: 0 }),
      {
        name: 'slow',
        effect: 'read',
        documentKind: 'design',
        ok: true,
        queueWaitMs: 0,
        durationMs: 30,
      },
      // An edit, queued behind both reads, which took 30 ms.
      expect.objectContaining({
        name: 'boom',
        effect: 'edit',
        ok: false,
        error: 'failed',
        queueWaitMs: 30,
      }),
      expect.objectContaining({ name: 'echo', ok: false, error: 'refused' }),
      expect.objectContaining({ name: 'nothing', effect: null, ok: false, error: 'refused' }),
    ])
    stop()
    await registry.run('echo', { text: 'b' })
    expect(heard).toHaveLength(5)
  })

  it('ignores a listener that throws and hears the app registry through onAgentCall', async () => {
    keep(registerAgentTools('design', [echo]))
    keep(registerAgentHost({ kind: 'design' }))
    const heard: string[] = []
    keep(
      onAgentCall(() => {
        throw new Error('listener broke')
      }),
    )
    keep(onAgentCall((call) => heard.push(`${call.name}:${call.ok}`)))
    expect(await runAgentTool('echo', { text: 'x' })).toEqual({ ok: true, value: 'x' })
    expect(heard).toEqual(['echo:true'])
  })

  it('times the calls of an explicitContext registry', async () => {
    const registry = createAgentRegistry({ explicitContext: true, now: () => 5 })
    registry.registerTools('design', [echo])
    registry.registerHost({ kind: 'design' })
    const heard: AgentCallTiming[] = []
    registry.onCall((call) => heard.push(call))
    await registry.run('echo', { text: 'y' })
    expect(heard).toEqual([expect.objectContaining({ name: 'echo', ok: true, durationMs: 0 })])
  })
})

describe('reads together, edits alone (AS-2)', () => {
  /** A document of two counters an edit changes with a wait between them, and its tools. */
  function counters(log: string[], g: ReturnType<typeof gates>) {
    const doc = { a: 0, b: 0 }
    const bump = defineAgentTool({
      name: 'bump',
      title: 'Bump',
      description: 'Changes a, waits, then changes b.',
      documentKind: 'any',
      effect: 'edit',
      input: z.strictObject({ id: z.string() }),
      async run(_host: AgentHostBase, { id }) {
        log.push(`start ${id}`)
        doc.a++
        await g.wait(id)
        doc.b++
        log.push(`end ${id}`)
        return agentOk(null)
      },
    })
    const readPage = defineAgentTool({
      name: 'read_page',
      title: 'Read page',
      description: 'Reads the counters twice, a wait apart, and its scope.',
      documentKind: 'any',
      effect: 'read',
      input: z.strictObject({ page: z.string() }),
      async run(host: AgentHostBase, { page }) {
        log.push(`start ${page}`)
        const first = { ...doc }
        await g.wait(page)
        const second = { ...doc }
        log.push(`end ${page}`)
        return agentOk({
          first,
          second,
          scope: [...(agentCallScope(host)?.cloudDocumentIds ?? [])],
        })
      },
    })
    return { doc, tools: [bump, readPage] }
  }

  it('never lets a read observe a half-applied edit', async () => {
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const registry = createAgentRegistry()
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    const answers = await g.together(
      ['p2', 'p3', 'p1', 'e1', 'e2'],
      [
        registry.run('read_page', { page: 'p1' }),
        registry.run('bump', { id: 'e1' }),
        registry.run('read_page', { page: 'p2' }),
        registry.run('bump', { id: 'e2' }),
        registry.run('read_page', { page: 'p3' }),
      ],
    )
    for (const answer of answers) {
      if (!answer.ok || !answer.value) continue
      const { first, second } = answer.value as { first: object; second: object }
      // Each read sees one whole state, unchanged while it runs.
      expect(first).toEqual(second)
    }
    expect(
      answers.map((answer) =>
        answer.ok ? ((answer.value as { first: unknown } | null)?.first ?? null) : 0,
      ),
    ).toEqual([{ a: 0, b: 0 }, null, { a: 1, b: 1 }, null, { a: 2, b: 2 }])
  })

  it('runs two reads on different pages at once', async () => {
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const registry = createAgentRegistry()
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    const scope = { cloudDocumentIds: new Set(['D']) }
    const answers = await g.together(
      ['p2', 'p1'],
      [
        registry.run('read_page', { page: 'p1' }, { scope }),
        registry.run('read_page', { page: 'p2' }, { scope }),
      ],
    )
    expect(log).toEqual(['start p1', 'start p2', 'end p2', 'end p1'])
    // The longer read still saw its scope after the shorter one settled (the default store).
    expect(
      answers.map((answer) => answer.ok && (answer.value as { scope: string[] }).scope),
    ).toEqual([['D'], ['D']])
  })

  it('keeps the order of an edit issued between reads', async () => {
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const registry = createAgentRegistry()
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    await g.together(
      ['p3', 'p1', 'e', 'p2'],
      [
        registry.run('read_page', { page: 'p1' }),
        registry.run('read_page', { page: 'p2' }),
        registry.run('bump', { id: 'e' }),
        registry.run('read_page', { page: 'p3' }),
      ],
    )
    expect(log).toEqual([
      'start p1',
      'start p2',
      'end p1',
      'end p2',
      // The edit waits for both reads; the read after it waits for the edit.
      'start e',
      'end e',
      'start p3',
      'end p3',
    ])
  })

  it('does not overlap reads of different scopes or registries on the default store', async () => {
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const [a, b] = [createAgentRegistry(), createAgentRegistry()]
    for (const registry of [a, b]) {
      registry.registerTools('test', tools)
      registry.registerHost({ kind: 'pdf' })
    }
    const answers = await g.together(
      ['a2', 'b1', 'a1'],
      [
        a.run('read_page', { page: 'a1' }, { scope: { cloudDocumentIds: new Set(['A']) } }),
        a.run('read_page', { page: 'a2' }, { scope: { cloudDocumentIds: new Set(['B']) } }),
        b.run('read_page', { page: 'b1' }, { scope: { cloudDocumentIds: new Set(['B']) } }),
      ],
    )
    expect(log).toEqual(['start a1', 'end a1', 'start a2', 'end a2', 'start b1', 'end b1'])
    expect(
      answers.map((answer) => answer.ok && (answer.value as { scope: string[] }).scope),
    ).toEqual([['A'], ['B'], ['B']])
  })

  it('overlaps the reads of an explicitContext registry, each seeing its scope', async () => {
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const registry = createAgentRegistry({ explicitContext: true })
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    const scope = { cloudDocumentIds: new Set(['H']) }
    const answers = await g.together(
      ['p2', 'e', 'p1'],
      [
        registry.run('read_page', { page: 'p1' }, { scope }),
        registry.run('read_page', { page: 'p2' }, { scope }),
        registry.run('bump', { id: 'e' }, { scope }),
      ],
    )
    expect(log).toEqual(['start p1', 'start p2', 'end p2', 'end p1', 'start e', 'end e'])
    expect(
      answers.slice(0, 2).map((answer) => answer.ok && (answer.value as { scope: string[] }).scope),
    ).toEqual([['H'], ['H']])
  })

  it('overlaps reads over AsyncLocalStorage whatever their scope', async () => {
    keep(
      setAgentContextStore(asyncLocalAgentContextStore(new AsyncLocalStorage<AgentCallContext>())),
    )
    const log: string[] = []
    const g = gates()
    const { tools } = counters(log, g)
    const registry = createAgentRegistry()
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    const answers = await g.together(
      ['p2', 'e', 'p1'],
      [
        registry.run('read_page', { page: 'p1' }, { scope: { cloudDocumentIds: new Set(['A']) } }),
        registry.run('read_page', { page: 'p2' }, { scope: { cloudDocumentIds: new Set(['B']) } }),
        registry.run('bump', { id: 'e' }),
      ],
    )
    expect(log).toEqual(['start p1', 'start p2', 'end p2', 'end p1', 'start e', 'end e'])
    expect(
      answers.slice(0, 2).map((answer) => answer.ok && (answer.value as { scope: string[] }).scope),
    ).toEqual([['A'], ['B']])
  })

  it("hears a call's own timing through onTiming", async () => {
    let clock = 0
    const registry = createAgentRegistry({ now: () => clock })
    const g = gates()
    const { tools } = counters([], g)
    registry.registerTools('test', tools)
    registry.registerHost({ kind: 'pdf' })
    const heard: AgentCallTiming[] = []
    const edit = registry.run('bump', { id: 'e' })
    clock = 7
    await g.together(
      ['e', 'p'],
      [edit, registry.run('read_page', { page: 'p' }, { onTiming: (call) => heard.push(call) })],
    )
    expect(heard).toEqual([
      expect.objectContaining({ name: 'read_page', effect: 'read', ok: true, queueWaitMs: 0 }),
    ])
  })
})
