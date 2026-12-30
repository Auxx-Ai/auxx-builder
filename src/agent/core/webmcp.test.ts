import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { agentOk, defineAgentTool } from './define'
import { registerAgentHost, registerAgentTools } from './registry'
import type { AgentHostBase } from './types'
import {
  findWebMcpContext,
  installWebMcp,
  type WebMcpContext,
  type WebMcpTool,
  webMcpResult,
} from './webmcp'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const tool = (name: string, documentKind: 'design' | 'pdf' | 'any' = 'any') =>
  defineAgentTool({
    name,
    title: name,
    description: `The ${name} tool.`,
    documentKind,
    effect: 'read',
    input: z.strictObject({ text: z.string().default('') }),
    run: (_host: AgentHostBase, { text }) => agentOk({ name, text }),
  })

/** A model context of the current draft: registerTool with an abort signal. */
function draftContext() {
  const tools = new Map<string, WebMcpTool>()
  const context: WebMcpContext = {
    registerTool: vi.fn(async (registered: WebMcpTool, options?: { signal?: AbortSignal }) => {
      tools.set(registered.name, registered)
      options?.signal?.addEventListener('abort', () => tools.delete(registered.name))
    }),
  }
  return { context, tools }
}

describe('WebMCP adapter', () => {
  it('finds the context on document or navigator, else none', () => {
    const context = { registerTool: () => {} }
    expect(findWebMcpContext({ document: { modelContext: context } })).toBe(context)
    expect(findWebMcpContext({ navigator: { modelContext: context } })).toBe(context)
    expect(findWebMcpContext({ navigator: { modelContext: {} } })).toBeNull()
    expect(findWebMcpContext({})).toBeNull()
  })

  it('registers the tools, follows the registry and removes them', async () => {
    cleanups.push(registerAgentTools('test-a', [tool('alpha'), tool('beta', 'pdf')]))
    cleanups.push(registerAgentHost({ kind: 'design' }))
    const { context, tools } = draftContext()
    const remove = installWebMcp(context)
    expect([...tools.keys()]).toEqual(['alpha'])
    expect(tools.get('alpha')!.annotations).toEqual({ readOnlyHint: true })
    expect(tools.get('alpha')!.inputSchema).toMatchObject({ type: 'object' })
    const result = await tools.get('alpha')!.execute({ text: 'hi' })
    expect(result).toEqual({
      content: [{ type: 'text', text: JSON.stringify({ name: 'alpha', text: 'hi' }) }],
    })
    // A PDF opens: the list follows the document kind.
    cleanups.push(registerAgentHost({ kind: 'pdf' }))
    expect([...tools.keys()].sort()).toEqual(['alpha', 'beta'])
    remove()
    expect(tools.size).toBe(0)
    // No longer following the registry.
    cleanups.push(registerAgentTools('test-b', [tool('gamma')]))
    expect(tools.size).toBe(0)
  })

  it('works with the earlier shapes: unregister handles and provideContext', () => {
    cleanups.push(registerAgentTools('test-c', [tool('delta')]))
    const unregister = vi.fn()
    const earlier: WebMcpContext = { registerTool: vi.fn(() => ({ unregister })) }
    installWebMcp(earlier)()
    expect(unregister).toHaveBeenCalledOnce()

    const provideContext = vi.fn()
    const clearContext = vi.fn()
    installWebMcp({ provideContext, clearContext })()
    expect(provideContext.mock.calls[0][0].tools.map((t: WebMcpTool) => t.name)).toContain('delta')
    expect(clearContext).toHaveBeenCalledOnce()
  })

  it('survives a context that throws', () => {
    cleanups.push(registerAgentTools('test-d', [tool('epsilon')]))
    const broken: WebMcpContext = {
      registerTool: () => {
        throw new Error('not allowed')
      },
    }
    expect(() => installWebMcp(broken)()).not.toThrow()
  })

  it('returns refusals as errors and pictures as image content', () => {
    expect(webMcpResult({ ok: false, reason: 'No.' })).toEqual({
      content: [{ type: 'text', text: '{"ok":false,"reason":"No."}' }],
      isError: true,
    })
    expect(
      webMcpResult({ ok: true, value: { mimeType: 'image/png', data: 'AAA', width: 2 } }),
    ).toEqual({
      content: [
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
        { type: 'text', text: '{"width":2}' },
      ],
    })
  })
})
