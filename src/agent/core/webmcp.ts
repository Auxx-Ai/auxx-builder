/**
 * Transport 3: WebMCP. Where the browser offers a model context and "Allow AI agents" is on (web
 * and desktop targets, never the Shopify embed), the same tools `window.auxx` lists are registered
 * there, and registered again whenever the registry's tools or host change (the list follows the
 * open document's kind).
 *
 * The standard is early and its shape has moved, so the adapter is defensive (checked October 13,
 * 2026 against the W3C Web Machine Learning CG draft):
 * - the context is `document.modelContext` (current draft) or `navigator.modelContext` (earlier
 *   explainer and Chrome's first trial);
 * - `registerTool(tool, { signal })` resolves to nothing and is undone by aborting the signal
 *   (current draft); earlier versions returned `{ unregister() }` or offered `unregisterTool(name)`;
 * - without `registerTool`, `provideContext({ tools })` replaces the whole list and
 *   `clearContext()` (or an empty list) removes it;
 * - `execute(input, { signal })` may return any JSON value; the adapter returns an MCP
 *   `CallToolResult` (`content`, `isError`), which also suits the earlier polyfills.
 * Any failure of the browser's context is swallowed: nothing else depends on WebMCP.
 */
import { useEffect } from 'react'
import { useAgentAccess } from './access'
import {
  agentToolsLoading,
  describeAgentTools,
  runAgentTool,
  subscribeAgentRegistry,
} from './registry'
import type { AgentResult, AgentToolDescription } from './types'

/** A tool as WebMCP takes it. */
export interface WebMcpTool {
  name: string
  title?: string
  description: string
  inputSchema?: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean }
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<WebMcpToolResult>
}

/** An MCP `CallToolResult`. */
export interface WebMcpToolResult {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]
  isError?: boolean
}

/** The parts of a model context the adapter uses; every member optional (feature-detected). */
export interface WebMcpContext {
  registerTool?(tool: WebMcpTool, options?: { signal?: AbortSignal }): unknown
  unregisterTool?(name: string): unknown
  provideContext?(context: { tools: WebMcpTool[] }): unknown
  clearContext?(): unknown
}

/** The browser's model context, or null where there is none. */
export function findWebMcpContext(
  scope: { document?: unknown; navigator?: unknown } = globalThis,
): WebMcpContext | null {
  for (const owner of [scope.document, scope.navigator]) {
    const context = (owner as { modelContext?: unknown } | undefined)?.modelContext
    if (
      context &&
      typeof context === 'object' &&
      (typeof (context as WebMcpContext).registerTool === 'function' ||
        typeof (context as WebMcpContext).provideContext === 'function')
    )
      return context as WebMcpContext
  }
  return null
}

/** Ignores a failure of a call into the browser, synchronous or not. */
function quietly(call: () => unknown): void {
  try {
    const result = call()
    if (result && typeof (result as Promise<unknown>).catch === 'function')
      (result as Promise<unknown>).catch(() => {})
  } catch {
    /* WebMCP is optional. */
  }
}

/** An agent result as MCP content: a picture as image content, everything else as JSON text. */
export function webMcpResult(result: AgentResult): WebMcpToolResult {
  if (!result.ok)
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      isError: true,
    }
  const value = result.value as Record<string, unknown> | null
  if (
    value &&
    typeof value === 'object' &&
    typeof value.mimeType === 'string' &&
    value.mimeType.startsWith('image/') &&
    typeof value.data === 'string'
  ) {
    const { data, mimeType, ...rest } = value
    return {
      content: [
        { type: 'image', data, mimeType },
        { type: 'text', text: JSON.stringify(rest) },
      ],
    }
  }
  return { content: [{ type: 'text', text: JSON.stringify(result.value ?? null) }] }
}

/** A registry tool as a WebMCP tool calling `runAgentTool`. */
export function toWebMcpTool(description: AgentToolDescription): WebMcpTool {
  return {
    name: description.name,
    title: description.title,
    description: description.description,
    inputSchema: description.inputSchema,
    annotations: { readOnlyHint: description.effect === 'read' },
    execute: async (input) => webMcpResult(await runAgentTool(description.name, input)),
  }
}

/** Registers `tools` on `context`; returns their removal. */
function registerAll(context: WebMcpContext, tools: WebMcpTool[]): () => void {
  if (typeof context.registerTool === 'function') {
    const controller = new AbortController()
    const handles: unknown[] = []
    for (const tool of tools)
      try {
        const handle = context.registerTool(tool, { signal: controller.signal })
        if (handle && typeof (handle as Promise<unknown>).catch === 'function')
          (handle as Promise<unknown>).catch(() => {})
        handles.push(handle)
      } catch {
        handles.push(null)
      }
    return () => {
      controller.abort()
      tools.forEach((tool, index) => {
        const handle = handles[index] as { unregister?: () => unknown } | null
        if (handle && typeof handle.unregister === 'function') quietly(() => handle.unregister!())
        else if (typeof context.unregisterTool === 'function')
          quietly(() => context.unregisterTool!(tool.name))
      })
    }
  }
  quietly(() => context.provideContext!({ tools }))
  return () => {
    if (typeof context.clearContext === 'function') quietly(() => context.clearContext!())
    else quietly(() => context.provideContext!({ tools: [] }))
  }
}

/**
 * Keeps the registry's tools registered on `context` until the returned removal runs: registered
 * now, and removed and registered again after every registry change. While the open document's tools
 * load, none are registered: the browser never holds a list without them.
 */
export function installWebMcp(context: WebMcpContext): () => void {
  let remove: (() => void) | null = null
  let installed = true
  const register = () => {
    remove?.()
    remove = registerAll(context, describeAgentTools().map(toWebMcpTool))
  }
  const refresh = () => {
    const loading = agentToolsLoading()
    if (!loading) return register()
    remove?.()
    remove = null
    // Loaded tools change the registry, which registers them; a failure leaves what there is.
    void loading.then((failed) => {
      if (failed && installed) register()
    })
  }
  const unsubscribe = subscribeAgentRegistry(refresh)
  refresh()
  return () => {
    installed = false
    unsubscribe()
    remove?.()
  }
}

/** The tools on the browser's model context while `enabled` (the target offers agents) and allowed. */
export function useAgentWebMcp(enabled: boolean): void {
  const [allowed] = useAgentAccess()
  useEffect(() => {
    if (!enabled || !allowed) return
    const context = findWebMcpContext()
    return context ? installWebMcp(context) : undefined
  }, [enabled, allowed])
}
