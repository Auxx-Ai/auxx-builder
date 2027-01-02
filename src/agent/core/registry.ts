/**
 * The agent tool registry and the open document's host.
 *
 * - Tools come in named groups (`registerAgentTools`): the design app registers its tools when its
 *   editor mounts (`src/app/use-agent-host.ts`), the PDF app its own (`src/pdf/agent`). A group
 *   registered again replaces the earlier one. Names are unique across groups, except that a design
 *   tool and a PDF tool may share one (`get_context`, `undo`): the open document's kind picks which
 *   runs.
 * - The open document lends one host (`registerAgentHost`); the last one registered is current.
 * - Old tool names (`tool-aliases.ts`, AT2) route to their current tool and input, refused after
 *   their release; a tool registered as a scope of another (`scopeOf`: `undo`'s project and board
 *   scopes) runs for `tool { scope }` and is never listed.
 * - `runAgentTool` is the one way to call a tool, for every transport: lookup, input validation,
 *   document kind check, the view-only refusal of `edit` tools, the call queue (reads together, an
 *   edit alone, in the order they came: `AgentCallQueue`), thrown errors as `{ ok: false }`.
 * - `onCall` (agent speed) hears each call's timing once it settled: its queue wait and duration,
 *   its outcome, its tool's effect and the open document's kind. Metadata only; the queue is the
 *   same with or without listeners.
 * - A group whose code is a chunk of its own (`registerLoadingAgentTools`) is loaded when something
 *   asks: a call waits for it, and a transport that lists tools awaits `agentToolsLoading` first, so
 *   no agent reads a list without them. A failed load refuses the call and the next one tries again.
 * - `subscribeAgentRegistry` tells a transport when the tools or the host changed (MCP
 *   `notifications/tools/list_changed`).
 * - `createAgentRegistry` makes another registry with its own tools, host, queue and call context:
 *   a headless runner keeps one per document, so two documents never share a host or a queue. The
 *   functions of this module are the app's registry (`defaultAgentRegistry`), unchanged.
 *
 * Imports no zod value and nothing of either app, so the app root can load it in every target.
 */
import {
  type AgentCallContext,
  type AgentCallScope,
  type AgentPortName,
  agentCallContext,
  agentContextStore,
  runWithHostContext,
} from './context'
import { toolsOfEdition } from './edition-tools'
import { type AgentNeed, missingAgentNeeds, needsRefusal } from './needs'
import { resolveAgentToolCall } from './tool-aliases'
import type {
  AgentDocumentKind,
  AgentHostBase,
  AgentResult,
  AgentToolDescription,
  AnyAgentTool,
} from './types'

export type { AgentCallScope } from './context'

/** How a call runs. */
export interface AgentRunOptions {
  /** The documents the call may reach (a cloud room's call); absent: no scope. */
  scope?: AgentCallScope
  /**
   * Hears this call's timing once it settled, as `onCall` listeners do: what a relaying tab sends
   * back with the result (`roomToolResultSchema`'s `timing`). Never changes the call.
   */
  onTiming?: AgentCallListener
}

/** Why a call did not answer `ok`: the tool or the registry refused it, or the tool threw. */
export type AgentCallError = 'refused' | 'failed'

/**
 * One call as the registry ran it, for `onCall` listeners: never its input or answer. Times are in
 * milliseconds of the registry's clock (`AgentRegistryOptions.now`).
 */
export interface AgentCallTiming {
  /** The tool's current name (an alias resolved). */
  name: string
  /** The tool's effect; null when no tool of that name is registered. */
  effect: 'read' | 'edit' | null
  /** The open document's kind when the call started; null with none open. */
  documentKind: AgentDocumentKind | null
  ok: boolean
  /** Absent when `ok`. `failed`: the tool threw (the caller still gets `{ ok: false }`). */
  error?: AgentCallError
  /** From `run` until the call started: the time spent behind earlier calls in the queue. */
  queueWaitMs: number
  /** From its start until it settled. */
  durationMs: number
}

/** Hears every call of a registry once it settled (`AgentRegistry.onCall`). */
export type AgentCallListener = (call: AgentCallTiming) => void

/** One registry: its tool groups, its host, its queue and the context of its calls. */
export interface AgentRegistry {
  /** Called after every change of the registered tools or of the current host. */
  subscribe(listener: () => void): () => void
  /**
   * Registers (or replaces) the tools of `group`; returns the unregistration, which removes the
   * group only while it still holds these tools. Throws on a name another group already uses.
   */
  registerTools(group: string, tools: readonly AnyAgentTool[]): () => void
  /**
   * Registers `group` with its tools still to load: `load` runs when a call or `loading()` first
   * needs them, and again after a failure. Returns the unregistration, also of the loaded tools.
   */
  registerLoadingTools(group: string, load: () => Promise<readonly AnyAgentTool[]>): () => void
  /**
   * Null when every registered group has its tools; else loads them and resolves, never rejects:
   * null once they are there, or why they are not (`AGENT_TOOLS_NOT_LOADED`).
   */
  loading(): Promise<string | null> | null
  /** Every registered tool, in group then definition order. */
  tools(): AnyAgentTool[]
  /** The tools that work on `kind` (and those for any document); every tool when `kind` is null. */
  toolsFor(kind: AgentDocumentKind | null): AnyAgentTool[]
  /** What a transport lists (see `describeAgentTools`). */
  describe(kind?: AgentDocumentKind | null): AgentToolDescription[]
  /** Lends `next` as the open document's host; returns the unregistration. */
  registerHost(next: AgentHostBase): () => void
  /** The open document's host, or null. */
  host(): AgentHostBase | null
  /** Calls the tool `name` with `input` (see `runAgentTool`). Never rejects. */
  run(name: string, input?: unknown, options?: AgentRunOptions): Promise<AgentResult>
  /**
   * Hears each call's timing once it settled (`AgentCallTiming`); returns the unsubscription. A
   * listener that throws is ignored; listeners never delay or reorder calls.
   */
  onCall(listener: AgentCallListener): () => void
}

/** What a registry of its own is made with. */
export interface AgentRegistryOptions {
  /**
   * The ports its calls see (`agentContextPort`), hiding the app's of the same name. With
   * `isolated`, a port not given is none: the calls see nothing the app registered.
   */
  ports?: Readonly<Partial<Record<AgentPortName, unknown>>>
  isolated?: boolean
  /**
   * What the runner provides (H2): a tool needing anything else is refused with its needs
   * (`needsRefusal`). Absent: every need is taken as provided (the app, with its window).
   */
  provides?: ReadonlySet<AgentNeed>
  /**
   * Keeps each call's context by the registry's host instead of in the context store
   * (`runWithHostContext`): the calls run on this registry's own queue, never wait for another
   * registry's and never show their context to code outside them, also without `AsyncLocalStorage`
   * (a browser; the in-app runner of local documents). Only for kinds whose tools give their host
   * to every port and scope getter (`agentQuantitySource(host)`, `inAgentCallScope(…, host)`): the
   * Estimator's. A getter called without the host reads the store, which knows nothing of these
   * calls.
   */
  explicitContext?: boolean
  /** The clock of `onCall`'s timings, in milliseconds (default `performance.now`). */
  now?: () => number
}

/** Two tools of one name may coexist when they work on different document kinds. */
const kindsApart = (a: AnyAgentTool, b: AnyAgentTool): boolean =>
  a.documentKind !== 'any' && b.documentKind !== 'any' && a.documentKind !== b.documentKind

/** The reason for a refused input: each problem with its path. */
function inputProblems(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  return issues
    .map((issue) => {
      const path = issue.path.map(String).join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    })
    .join('; ')
}

/** The refusal of edit tool `name` on a view-only document (`AgentHostBase.viewOnly`). */
export const viewOnlyRefusal = (name: string, reason: string): string =>
  `The open document is view only, so ${name} cannot change it: ${reason} The read tools still work.`

/** The refusal of a call whose tool's code could not be loaded. */
export const AGENT_TOOLS_NOT_LOADED =
  'The tools of the open document could not be loaded. Check the connection, then reload the page and try again.'

/** The refusals `runSafely` made of a thrown error: `onCall` reports them as `failed`. */
const thrown = new WeakSet<AgentResult>()

/** A tool's result, with a thrown error turned into a refusal. */
async function runSafely(run: () => AgentResult | Promise<AgentResult>): Promise<AgentResult> {
  try {
    return await run()
  } catch (error) {
    const refusal: AgentResult = {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    }
    thrown.add(refusal)
    return refusal
  }
}

const defaultNow = (): number =>
  (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()

/**
 * A call queue keyed on effect: first come first started, reads together, edits alone. A read
 * starts while only reads of the same `key` run and nothing waits ahead of it; an edit starts when
 * nothing runs. So an edit waits for the reads before it, the reads after it wait for the edit, and
 * no read ever runs beside an edit (it never sees one half applied). `key`: which reads may share a
 * context while they overlap (the default store keeps one).
 */
export class AgentCallQueue {
  private running = 0
  private editing = false
  private key: string | null = null
  private readonly waiting: { read: boolean; key: string; start: () => void }[] = []

  /** Runs `call` in its turn (never synchronously); settles as it does. */
  run<T>(effect: 'read' | 'edit', key: string, call: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const read = effect === 'read'
      const start = () => {
        this.running++
        this.editing = !read
        this.key = key
        Promise.resolve()
          .then(call)
          .then(resolve, reject)
          .finally(() => {
            this.running--
            if (!this.running) {
              this.editing = false
              this.key = null
            }
            this.next()
          })
      }
      this.waiting.push({ read, key, start })
      this.next()
    })
  }

  private next(): void {
    while (this.waiting.length) {
      const head = this.waiting[0]!
      if (this.running && (this.editing || !head.read || head.key !== this.key)) return
      this.waiting.shift()
      head.start()
    }
  }
}

/**
 * The queue of every registry while the context store keeps one context at a time (the default
 * store): their calls then run in one queue across registries, and only reads of one registry
 * with the same scope overlap, so no call reads another's context.
 */
const sharedQueue = new AgentCallQueue()

/** Tells registries apart in the shared queue's read keys. */
let registryCount = 0

/** A scope as a read key: two calls of one registry with equal keys see equal contexts. */
function scopeKey(scope: AgentCallScope | null): string {
  if (!scope) return '-'
  const ids = (set: ReadonlySet<string> | undefined) => (set ? [...set].sort().join(',') : '')
  return JSON.stringify([ids(scope.cloudDocumentIds), ids(scope.localDocumentIds)])
}

/** A group whose tools are still to load (`registerLoadingTools`). */
interface UnloadedGroup {
  readonly load: () => Promise<readonly AnyAgentTool[]>
  /** The unregistration of its tools once they are there. */
  unregister: (() => void) | null
}

/** A registry of its own (H3); `defaultAgentRegistry` is the app's. */
export function createAgentRegistry(options: AgentRegistryOptions = {}): AgentRegistry {
  const groups = new Map<string, readonly AnyAgentTool[]>()
  let host: AgentHostBase | null = null
  /** The groups whose tools are still to load. */
  const unloaded = new Map<string, UnloadedGroup>()
  let loadingTools: Promise<string | null> | null = null
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const queue = new AgentCallQueue()
  const registryId = ++registryCount
  const callListeners = new Set<AgentCallListener>()
  const now = options.now ?? defaultNow

  // A tool that is a scope of another (`scopeOf`) is run through that tool, never listed.
  const allTools = (): AnyAgentTool[] => [...groups.values()].flat()
  const tools = (): AnyAgentTool[] => allTools().filter((tool) => !tool.scopeOf)
  const toolsFor = (kind: AgentDocumentKind | null): AnyAgentTool[] =>
    tools().filter(
      (tool) => kind === null || tool.documentKind === 'any' || tool.documentKind === kind,
    )

  /** The tool a call of `name` (its current name) runs: the open document's kind's first. */
  const toolNamed = (name: string): AnyAgentTool | undefined => {
    const named = tools().filter((candidate) => candidate.name === name)
    return (
      named.find(
        (candidate) => candidate.documentKind === 'any' || candidate.documentKind === host?.kind,
      ) ?? named[0]
    )
  }

  /**
   * A call as it runs: an old name routed to its tool and input (`tool-aliases.ts`, AT2; refused
   * after its release), and `tool { scope }` to the tool registered as that scope of it
   * (`scopeOf`), the input without `scope`. `name` is the current name; `tool` undefined: none.
   */
  const routeCall = (
    name: string,
    input: unknown,
  ): { refusal: string } | { name: string; input: unknown; tool: AnyAgentTool | undefined } => {
    const routed = resolveAgentToolCall(name, input)
    if ('refusal' in routed) return routed
    const fields =
      routed.input && typeof routed.input === 'object' && !Array.isArray(routed.input)
        ? (routed.input as Record<string, unknown>)
        : null
    const scope = fields?.scope
    if (typeof scope === 'string') {
      const part = allTools().find(
        (candidate) => candidate.scopeOf?.tool === routed.name && candidate.scopeOf.scope === scope,
      )
      if (part) {
        const { scope: _scope, ...rest } = fields!
        return { name: routed.name, input: rest, tool: part }
      }
    }
    return { name: routed.name, input: routed.input, tool: toolNamed(routed.name) }
  }

  function registerTools(group: string, given: readonly AnyAgentTool[]): () => void {
    const next = toolsOfEdition(given)
    const names = new Set<string>()
    for (const tool of next) {
      if (names.has(tool.name)) throw new Error(`Agent tool "${tool.name}" is defined twice.`)
      names.add(tool.name)
    }
    for (const [other, registered] of groups)
      if (other !== group)
        for (const tool of registered) {
          const mine = next.find((candidate) => candidate.name === tool.name)
          if (mine && !kindsApart(mine, tool))
            throw new Error(`Agent tool "${tool.name}" is already registered by "${other}".`)
        }
    unloaded.delete(group)
    groups.set(group, next)
    notify()
    return () => {
      if (groups.get(group) !== next) return
      groups.delete(group)
      notify()
    }
  }

  /** Loads the groups still to load, one after another, until none is left or one fails. */
  async function loadUnloaded(): Promise<string | null> {
    for (;;) {
      const first = unloaded.entries().next().value
      if (!first) return null
      const [group, entry] = first
      try {
        const tools = await entry.load()
        // Its document may have closed, or another opened, meanwhile.
        if (unloaded.get(group) === entry) entry.unregister = registerTools(group, tools)
      } catch {
        if (unloaded.get(group) === entry) return AGENT_TOOLS_NOT_LOADED
      }
    }
  }

  const loading = (): Promise<string | null> | null => {
    if (!unloaded.size) return null
    loadingTools ??= loadUnloaded().finally(() => {
      loadingTools = null
    })
    return loadingTools
  }

  /**
   * `call` timed for the `onCall` listeners and the call's own `onTiming`, from `queued` (when
   * `run` was called): returns the call itself when there are none.
   */
  function timed(
    name: string,
    input: unknown,
    queued: number,
    call: () => Promise<AgentResult>,
    onTiming?: AgentCallListener,
  ): () => Promise<AgentResult> {
    if (!callListeners.size && !onTiming) return call
    return async () => {
      const started = now()
      const documentKind = host?.kind ?? null
      const result = await call()
      const settled = now()
      const route = routeCall(name, input ?? {})
      const timing: AgentCallTiming = {
        name: 'refusal' in route ? name : route.name,
        effect: ('tool' in route && route.tool?.effect) || null,
        documentKind,
        ok: result.ok,
        ...(!result.ok && { error: thrown.has(result) ? 'failed' : 'refused' }),
        queueWaitMs: Math.max(0, started - queued),
        durationMs: Math.max(0, settled - started),
      }
      for (const listener of [...callListeners, ...(onTiming ? [onTiming] : [])]) {
        try {
          listener(timing)
        } catch {
          /* a listener never changes a call */
        }
      }
      return result
    }
  }

  async function runNow(
    name: string,
    input: unknown,
    context?: AgentCallContext,
  ): Promise<AgentResult> {
    // The call waits in its turn for tools still loading; the calls behind it keep their order.
    const wait = loading()
    const notLoaded = wait ? await wait : null
    const route = routeCall(name, input ?? {})
    if ('refusal' in route) return { ok: false, reason: route.refusal }
    name = route.name
    const tool = route.tool
    if (
      notLoaded &&
      (!tool || (host && tool.documentKind !== 'any' && tool.documentKind !== host.kind))
    )
      return { ok: false, reason: notLoaded }
    if (!tool) return { ok: false, reason: `Unknown tool "${name}". List the tools with tools().` }
    const parsed = tool.input.safeParse(route.input ?? {})
    if (!parsed.success)
      return {
        ok: false,
        reason: `Invalid input for ${name}: ${inputProblems(parsed.error.issues)}`,
      }
    const open = host
    if (!open) {
      if (tool.requiresDocument === false) return await runSafely(() => tool.run(null, parsed.data))
      return { ok: false, reason: 'No document is open.' }
    }
    if (context) return runWithHostContext(open, context, () => checkedRun(tool, open, parsed.data))
    return checkedRun(tool, open, parsed.data)
  }

  async function checkedRun(
    tool: AnyAgentTool,
    open: AgentHostBase,
    data: unknown,
  ): Promise<AgentResult> {
    const { name } = tool
    if (tool.documentKind !== 'any' && tool.documentKind !== open.kind)
      return {
        ok: false,
        reason: `${name} works on a ${tool.documentKind} document; the open document is a ${open.kind}.`,
      }
    if (options.provides) {
      const missing = missingAgentNeeds(tool, options.provides)
      if (missing.length) return { ok: false, reason: needsRefusal(name, missing) }
    }
    // A view-only document refuses the edits of itself, not an edit of the library (an import).
    if (tool.effect === 'edit' && tool.editsOpenDocument !== false) {
      const viewOnly = open.viewOnly?.()
      if (viewOnly) return { ok: false, reason: viewOnlyRefusal(name, viewOnly) }
    }
    return await runSafely(async () => {
      await open.beforeCall?.()
      return tool.run(open, data as never)
    })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    registerTools,
    registerLoadingTools(group, load) {
      const entry: UnloadedGroup = { load, unregister: null }
      unloaded.set(group, entry)
      notify()
      return () => {
        if (unloaded.get(group) === entry) {
          unloaded.delete(group)
          notify()
        } else entry.unregister?.()
      }
    },
    loading,
    tools,
    toolsFor,
    describe(kind = host?.kind ?? null) {
      const seen = new Set<string>()
      const unique = toolsFor(kind).filter((tool) => {
        if (seen.has(tool.name)) return false
        seen.add(tool.name)
        return true
      })
      return unique.map(
        ({ name, title, description, documentKind, effect, inputSchema, needs }) => ({
          name,
          title,
          description,
          documentKind,
          effect,
          inputSchema,
          ...(needs?.length ? { needs } : {}),
        }),
      )
    },
    registerHost(next) {
      host = next
      notify()
      return () => {
        if (host !== next) return
        host = null
        notify()
      }
    },
    host: () => host,
    run(name, input, runOptions = {}) {
      const store = agentContextStore()
      const context: AgentCallContext = {
        scope: runOptions.scope ?? null,
        ...(options.ports ? { ports: options.ports } : {}),
        ...(options.isolated ? { isolated: true } : {}),
      }
      const queued = now()
      const { onTiming } = runOptions
      // Calls start in the order they came; reads run together, an edit alone (an unknown tool
      // counts as an edit). Reads overlap only with the same context: per registry and scope while
      // the context is kept by the host or the default store's one variable.
      const route = routeCall(name, input ?? {})
      const effect = ('tool' in route && route.tool?.effect) || 'edit'
      const key = scopeKey(context.scope)
      // An explicit context: the registry's own queue, the context kept by its host, the store
      // untouched.
      if (options.explicitContext)
        return queue.run(
          effect,
          key,
          timed(name, input, queued, () => runNow(name, input, context), onTiming),
        )
      const call = timed(
        name,
        input,
        queued,
        () => store.run(context, () => runNow(name, input)),
        onTiming,
      )
      // Per registry when the store keeps a context per call (every read its own), else one queue
      // across every registry.
      if (store.concurrent) return queue.run(effect, '', call)
      return sharedQueue.run(effect, `${registryId}:${key}`, call)
    },
    onCall(listener) {
      callListeners.add(listener)
      return () => {
        callListeners.delete(listener)
      }
    },
  }
}

/** The app's registry: what the module functions below work on. */
export const defaultAgentRegistry: AgentRegistry = createAgentRegistry()

/** Called after every change of the registered tools or of the current host. */
export function subscribeAgentRegistry(listener: () => void): () => void {
  return defaultAgentRegistry.subscribe(listener)
}

/**
 * Registers (or replaces) the tools of `group`; returns the unregistration, which removes the group
 * only while it still holds these tools. Throws on a name another group already uses.
 */
export function registerAgentTools(group: string, tools: readonly AnyAgentTool[]): () => void {
  return defaultAgentRegistry.registerTools(group, tools)
}

/** Registers `group` with its tools still to load (`AgentRegistry.registerLoadingTools`). */
export function registerLoadingAgentTools(
  group: string,
  load: () => Promise<readonly AnyAgentTool[]>,
): () => void {
  return defaultAgentRegistry.registerLoadingTools(group, load)
}

/**
 * Null when the app's registry lists every tool; else loads the missing ones and resolves, never
 * rejects, with null or why they are not there. Whoever lists the tools for an agent awaits it.
 */
export function agentToolsLoading(): Promise<string | null> | null {
  return defaultAgentRegistry.loading()
}

/** Every registered tool, in group then definition order. */
export function agentTools(): AnyAgentTool[] {
  return defaultAgentRegistry.tools()
}

/** The tools that work on `kind` (and those for any document); every tool when `kind` is null. */
export function agentToolsFor(kind: AgentDocumentKind | null): AnyAgentTool[] {
  return defaultAgentRegistry.toolsFor(kind)
}

/**
 * The tools a transport lists now: those of the open document's kind, or every tool when none is
 * open. A name a design and a PDF tool share is listed once (the first registered), since MCP and
 * WebMCP need unique names. `registry`: another registry than the app's (H3).
 */
export function describeAgentTools(
  kind?: AgentDocumentKind | null,
  registry: AgentRegistry = defaultAgentRegistry,
): AgentToolDescription[] {
  return registry.describe(kind)
}

/**
 * Lends `next` to the registry as the open document's host; returns the unregistration, which
 * clears the host only while it is still `next`.
 */
export function registerAgentHost(next: AgentHostBase): () => void {
  return defaultAgentRegistry.registerHost(next)
}

/** The open document's host, or null when no document is open. */
export function currentAgentHost(): AgentHostBase | null {
  return defaultAgentRegistry.host()
}

/** Whether `documentId` names the open document (`AgentHostBase.names`; DW12 routing). */
export function agentHostNames(documentId: string): boolean {
  try {
    return defaultAgentRegistry.host()?.names?.(documentId) === true
  } catch {
    return false
  }
}

/**
 * Hears each call of `registry` (default the app's) once it settled, with its queue wait and
 * duration (`AgentCallTiming`); returns the unsubscription.
 */
export function onAgentCall(
  listener: AgentCallListener,
  registry: AgentRegistry = defaultAgentRegistry,
): () => void {
  return registry.onCall(listener)
}

/** The refusal of a document outside the call's scope. */
export const AGENT_OUT_OF_SCOPE =
  'Through a cloud connection, the tools reach only the document the call is for; this document is outside it.'

/**
 * The scope of the call running now, or null (no scope: every library document). `host`: the
 * calling tool's host, which finds the call of an `explicitContext` registry.
 */
export function agentCallScope(host?: object | null): AgentCallScope | null {
  return agentCallContext(host)?.scope ?? null
}

/**
 * Whether the call running now may reach a library document: by its cloud id
 * `cloudDocumentId` (null or absent: a local document) or its library id `libraryId`.
 */
export function inAgentCallScope(
  cloudDocumentId: string | null | undefined,
  libraryId?: string | null,
  host?: object | null,
): boolean {
  const callScope = agentCallScope(host)
  if (!callScope) return true
  if (cloudDocumentId && callScope.cloudDocumentIds.has(cloudDocumentId)) return true
  return !!libraryId && !!callScope.localDocumentIds?.has(libraryId)
}

/**
 * Calls the tool `name` with `input` (A1): in the order they came, reads together and an edit
 * alone, within `options.scope` when given (a cloud room's call), on `options.registry` (default
 * the app's). Never rejects: an unknown tool, a refused input, a missing or wrong document and any
 * thrown error come back as `{ ok: false, reason }`.
 */
export function runAgentTool(
  name: string,
  input?: unknown,
  options: AgentRunOptions & { registry?: AgentRegistry } = {},
): Promise<AgentResult> {
  const { registry = defaultAgentRegistry, ...runOptions } = options
  return registry.run(name, input, runOptions)
}
