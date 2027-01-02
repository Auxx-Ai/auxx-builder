/**
 * Transport 1: `window.auxx`, for agents that drive a browser (Claude in Chrome, Playwright).
 * Defined only while "Allow AI agents" is on, on the web and desktop targets, never in the Shopify
 * embed (`AgentWindowApi` in `src/app/app-root.tsx` checks the platform's `agentApi` capability).
 */
import { useEffect } from 'react'
import { AGENT_API_VERSION, GUIDE_INSTRUCTION } from '../../config/agent-policy'
import { APP_NAME } from '../../config/app-edition'
import { useAgentAccess } from './access'
import { agentToolsLoading, describeAgentTools, runAgentTool } from './registry'
import type { AgentResult, AgentToolDescription } from './types'

/**
 * What `window.auxx.description` tells an agent that finds the object: `tools` is a function, how
 * to call, and that a dev-server tab reloads and drops what the agent kept in the page.
 */
export const AUXX_WINDOW_API_DESCRIPTION = [
  `${APP_NAME} agent API.`,
  'window.auxx.tools() is a function: call it for the tools of the open document (name, title, description, inputSchema); reading window.auxx.tools without calling it gives the function, not the list.',
  'window.auxx.call(name, input) returns a Promise of { ok: true, value } or { ok: false, reason }; it never rejects. Each edit is one undo step.',
  'Long reads take shorter forms: fields, compact and summary on list_sheets, list_records, get_takeoff_setup, get_page_text and get_markup_details; include: ["points"] on list_markups. list_markups, get_measurements and get_takeoff_setup answer short by default; detail: "full" gives every field.',
  'A tab served by the Vite dev server (pnpm dev, localhost:3900) reloads whenever a file of the checkout changes, and a reload drops everything kept in the page (helpers, results). For long sessions use the desktop MCP endpoint or a tab served from a build (pnpm build, then vite preview or the deployed app).',
].join(' ')

/** What `tools()` throws while the open document's tools load (they load with the document). */
export const AUXX_TOOLS_LOADING =
  'The tools of the open document are still loading: call window.auxx.tools() again in a moment. window.auxx.call(name, input) waits for them.'

/** The object `window.auxx` holds. */
export interface AuxxAgentApi {
  readonly version: number
  /** How to use this object, for an agent that finds it (`AUXX_WINDOW_API_DESCRIPTION`). */
  readonly description: string
  /** What every agent is told first, as an MCP server's instructions (takeoff guides). */
  readonly instructions: string
  /**
   * The tools of the open document's kind (every tool when none is open), with their schemas.
   * Throws while the document's tools are still loading, never a list without them; `call` waits.
   */
  tools(): AgentToolDescription[]
  /** Calls a tool; resolves with its result as plain JSON, never rejects. */
  call(name: string, input?: unknown): Promise<AgentResult>
}

declare global {
  interface Window {
    auxx?: AuxxAgentApi
  }
}

/** Defines `window.auxx` on `target`; returns its removal. */
export function installAgentWindowApi(target: Window): () => void {
  const api: AuxxAgentApi = Object.freeze({
    version: AGENT_API_VERSION,
    description: AUXX_WINDOW_API_DESCRIPTION,
    instructions: `Controls the document open in ${APP_NAME}; call get_context first. ${GUIDE_INSTRUCTION}`,
    tools: () => {
      if (agentToolsLoading()) throw new Error(AUXX_TOOLS_LOADING)
      return describeAgentTools()
    },
    call: (name: string, input?: unknown) => runAgentTool(name, input),
  })
  Object.defineProperty(target, 'auxx', { value: api, configurable: true, writable: false })
  return () => {
    if (target.auxx === api) delete target.auxx
  }
}

/**
 * `window.auxx` while `enabled` (the target offers it) and the setting is on. Turned on beside an
 * open document whose tools are not loaded, it appears once they are (or failed to), so an agent
 * that finds it can list them at once.
 */
export function useAgentWindowApi(enabled: boolean): void {
  const [allowed] = useAgentAccess()
  useEffect(() => {
    if (!enabled || !allowed) return
    const loading = agentToolsLoading()
    if (!loading) return installAgentWindowApi(window)
    let remove: (() => void) | null = null
    let current = true
    void loading.then(() => {
      if (current) remove = installAgentWindowApi(window)
    })
    return () => {
      current = false
      remove?.()
    }
  }, [enabled, allowed])
}
