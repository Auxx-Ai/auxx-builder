/**
 * The context of the agent call running now: its scope (a cloud room's call reaches only the
 * documents named) and the ports its registry lends. The app's registry lends none, so the tools
 * read the ports the app registered (`registerAgentSheetSource`, `registerAgentQuantitySource`,
 * `registerDesignFieldPort`, …); a headless document's registry (`createAgentRegistry({ ports })`,
 * `src/agent/headless`) lends its own, which hide the app's.
 *
 * The context is kept by a store. The default store is one module variable, set while a call runs,
 * so calls of every registry in this process share one queue (`concurrent` false; only reads of one
 * registry and scope overlap). A runner that serves several documents at once (the Worker's rooms)
 * installs a store over its runtime's `AsyncLocalStorage` (`asyncLocalAgentContextStore`); then
 * each registry keeps only its own queue.
 *
 * Browsers have no `AsyncLocalStorage`. A registry made with `explicitContext`
 * (`createAgentRegistry`; the in-app runner of local documents) keeps its context by its host
 * instead (`hostCallContext`): one edit, or reads of one scope, at a time per registry and one host
 * per registry, so the context of "the calls running on this host" is never ambiguous, whatever
 * else runs meanwhile. Its calls never touch the store, so they neither wait for the app's calls
 * nor show their context to the app's code. The getters find it only when they are given the host
 * (`agentContextPort(name, host)`, `agentCallContext(host)`); the tools of a kind run so must pass
 * it everywhere they read a port or the scope (the Estimator's do). This module imports no runtime
 * API itself, so it loads in browsers, Node and Workers alike.
 */

/**
 * What a call may reach of the library besides the open document: a cloud room's call (a remote MCP
 * client) reaches only the cloud documents named here, so a tool that reads or places from another
 * document by id (`documentId`) refuses local documents and other cloud documents
 * (`AGENT_OUT_OF_SCOPE`). Calls from this computer (desktop endpoint, WebMCP, `window.auxx`) have
 * no scope.
 */
export interface AgentCallScope {
  /** The cloud documents (by cloud id) whose working copies the call may reach. */
  readonly cloudDocumentIds: ReadonlySet<string>
  /**
   * The library entries (by library id) the call may reach besides: a user room's call for a
   * document of this device names it here (agent documents plan). The session's documents widen
   * both sets.
   */
  readonly localDocumentIds?: ReadonlySet<string>
}

/**
 * The ports a registry can lend its calls, by name. Each module that reads one names it here and
 * keeps its type (this module imports none of them).
 */
export type AgentPortName =
  | 'quantities'
  | 'sheets'
  | 'designs'
  | 'model-takeoff'
  | 'design-fields'
  | 'design-exports'
  | 'design-underlays'
  | 'design-photos'
  | 'project-location'

/** The context of one call. */
export interface AgentCallContext {
  readonly scope: AgentCallScope | null
  /** The ports of the call's registry; a name given (null too) hides the app's port of that name. */
  readonly ports?: Readonly<Partial<Record<AgentPortName, unknown>>>
  /** True: a name not given is none, never the app's (a headless document sees nothing of the app). */
  readonly isolated?: boolean
}

/** Where the context of the running call is kept. */
export interface AgentContextStore {
  /** Whether calls of different registries may run at the same time (each sees its own context). */
  readonly concurrent: boolean
  run<T>(context: AgentCallContext, call: () => Promise<T>): Promise<T>
  current(): AgentCallContext | null
}

/**
 * The default store: one variable, set while the running calls run. Calls overlap only when the
 * registry's queue lets them: reads of one registry with the same scope, whose contexts are alike,
 * so the variable is cleared when the last of them settles.
 */
function variableStore(): AgentContextStore {
  let current: AgentCallContext | null = null
  let running = 0
  return {
    concurrent: false,
    async run(context, call) {
      current = context
      running++
      try {
        return await call()
      } finally {
        if (--running === 0) current = null
      }
    },
    current: () => current,
  }
}

/** The part of `AsyncLocalStorage` (Node, Workers with `nodejs_compat`) the store uses. */
export interface AsyncLocalStorageLike<T> {
  run<R>(store: T, callback: () => R): R
  getStore(): T | undefined
}

/** A store over `storage`: calls of different registries run at once, each in its own context. */
export function asyncLocalAgentContextStore(
  storage: AsyncLocalStorageLike<AgentCallContext>,
): AgentContextStore {
  return {
    concurrent: true,
    run: (context, call) => storage.run(context, call),
    current: () => storage.getStore() ?? null,
  }
}

let store: AgentContextStore = variableStore()

/**
 * Installs `next` as the context store (before any call runs); returns the restoration. Never
 * while a call runs.
 */
export function setAgentContextStore(next: AgentContextStore): () => void {
  const previous = store
  store = next
  return () => {
    if (store === next) store = previous
  }
}

/** The installed store. */
export const agentContextStore = (): AgentContextStore => store

/**
 * The contexts of the calls of `explicitContext` registries now running, by their host, with how
 * many run (reads of the same scope overlap).
 */
const hostContexts = new WeakMap<object, { context: AgentCallContext; running: number }>()

/**
 * Runs `call` with `context` as the context of `host` (an `explicitContext` registry: one edit or
 * reads of one scope at a time per host); the store is not touched.
 */
export async function runWithHostContext<T>(
  host: object,
  context: AgentCallContext,
  call: () => Promise<T>,
): Promise<T> {
  const held = hostContexts.get(host)
  const entry = held ? { context, running: held.running + 1 } : { context, running: 1 }
  hostContexts.set(host, entry)
  try {
    return await call()
  } finally {
    const now = hostContexts.get(host)
    if (now && --now.running === 0) hostContexts.delete(host)
  }
}

/** The context of the call running on `host` in an `explicitContext` registry, or null. */
export const hostCallContext = (host: object | null | undefined): AgentCallContext | null =>
  (host && hostContexts.get(host)?.context) || null

/** The host whose synchronous edit runs now (`withEditHost`), or null. */
let editHost: object | null = null

/**
 * Runs `run` (synchronous: an edit's mutation) as work of `host`'s call, so getters called inside
 * it without the host (an operation's `apply(d, input)`, which is given only the draft) find an
 * `explicitContext` call's context (designs headless in the app). Nothing else can run while a
 * synchronous function runs, so the host is never another call's.
 */
export function withEditHost<T>(host: object, run: () => T): T {
  const previous = editHost
  editHost = host
  try {
    return run()
  } finally {
    editHost = previous
  }
}

/**
 * The context of the call running now, or null between calls: the call running on `host` when it
 * is given and runs in an `explicitContext` registry, else the call whose edit runs now
 * (`withEditHost`), else the store's.
 */
export function agentCallContext(host?: object | null): AgentCallContext | null {
  return hostCallContext(host) ?? hostCallContext(editHost) ?? store.current()
}

/**
 * The port `name` the running call's registry lends: the port, null for none (the registry hides
 * the app's), or undefined when it lends nothing of that name (read the app's registered port).
 * `host`: the host of the calling tool, which finds an `explicitContext` registry's call.
 */
export function agentContextPort<T>(
  name: AgentPortName,
  host?: object | null,
): T | null | undefined {
  const context = agentCallContext(host)
  if (!context) return undefined
  if (context.ports && Object.hasOwn(context.ports, name))
    return (context.ports[name] as T | null | undefined) ?? null
  return context.isolated ? null : undefined
}
