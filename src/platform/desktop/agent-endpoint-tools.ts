/**
 * What the desktop MCP endpoint lists and how it runs a call, over the window's agent registry and
 * the app's in-app runner (`AgentEndpointRunner`, `src/app/agent-local-runner.ts`), so
 * `agent-endpoint.test.ts` runs it without a desktop.
 *
 * - **A fixed list (OP3)**, as the cloud MCP's: the tools for any document (the app's library,
 *   project, guide and background read tools, registered on every route), the two gateway tools
 *   (`list_document_tools`, `call_document_tool`, `src/agent/core/gateway-tools.ts`) and each
 *   kind's core (`IN_APP_CORE_TOOLS`) as the in-app runner describes it (as the window's own
 *   registry does for a kind the runner does not run). It no longer follows the tabs mounted.
 * - **One routing rule (OP1, OP2)**: a call naming a document this window holds (the main process
 *   says so, `held`, or the open document answers to it) runs on the open document; one naming a
 *   closed library document of a kind the runner runs goes to the runner, the one the user room
 *   uses. A tool for any document runs in the registry whatever it names (the background
 *   readers). A call naming no document goes to the window's registry as before; a kind's tool
 *   with no document open of that kind is refused naming `documentId`.
 * - **A project's sheets (OP4)**: a call naming a project (or one of its Sheets tabs) that no
 *   window's Sheets tab shows goes to the runner's `project` kind, also when the main process
 *   routed it to the project's window (`held`) whose Sheets tab is not on screen, and also for a
 *   tool for any document the project runs (`set_phase`, the set tools), so the project's tools
 *   and its sheets' edits go through one editor. The runner refuses a project a Sheets tab has
 *   open (`project-sheets` presence): an open window wins. A runner without the kind refuses
 *   naming the Sheets tab, as before OP4.
 */
import {
  CALL_DOCUMENT_TOOL,
  callDocumentToolInput,
  DOCUMENT_GATEWAY_TOOLS,
  LIST_DOCUMENT_TOOLS,
  listDocumentToolsInput,
  toolListing,
} from '../../agent/core/gateway-tools'
import { IN_APP_CORE_TOOLS } from '../../agent/core/in-app-tools'
import {
  agentHostNames,
  agentTools,
  agentToolsLoading,
  currentAgentHost,
  describeAgentTools,
  runAgentTool,
} from '../../agent/core/registry'
import type { ListedTool } from '../../agent/core/tool-groups'
import { APP_NAME, PDF_ONLY } from '../../config/app-edition'
import { resolveAgentToolCall } from '../../agent/core/tool-aliases'
import type { AgentEndpointRunner } from '../platform'
import type { DesktopAgentResult, DesktopAgentTool } from './bridge-types'

/** The kinds whose core is listed, in this order (a name two kinds share takes the first's text). */
const CORE_KINDS = Object.keys(IN_APP_CORE_TOOLS)

/** The document `input` names (`documentId`), if any. */
export function documentIdOf(input: unknown): string | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const documentId = (input as { documentId?: unknown }).documentId
  return typeof documentId === 'string' && documentId ? documentId : undefined
}

/**
 * How a tool takes `documentId` (as the cloud's `documentIdRole`): `none` (it works on the open
 * document only), `source` (required: another document it reads) or `target` (optional: the
 * document it works on).
 */
export function documentIdRoleOf(
  tool: Pick<ListedTool, 'inputSchema'>,
): 'target' | 'source' | 'none' {
  const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: unknown }
  if (!schema.properties || !Object.hasOwn(schema.properties, 'documentId')) return 'none'
  return Array.isArray(schema.required) && schema.required.includes('documentId')
    ? 'source'
    : 'target'
}

/** Whether a tool takes the project by `setId` (the set tools, OP4). */
const takesSetId = (tool: Pick<ListedTool, 'inputSchema'>): boolean => {
  const properties = (tool.inputSchema as { properties?: Record<string, unknown> }).properties
  return !!properties && Object.hasOwn(properties, 'setId')
}

const refuse = (reason: string): DesktopAgentResult => ({ ok: false, reason })

const asListed = (tool: ListedTool): DesktopAgentTool => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: tool.inputSchema,
})

const article = (kind: string) => (kind === 'estimate' ? 'an' : 'a')

export interface EndpointTools {
  listTools(): Promise<DesktopAgentTool[]>
  call(
    name: string,
    input: unknown,
    options?: { readonly held?: boolean },
  ): Promise<DesktopAgentResult>
  /** The runner changed: its descriptions are read again. */
  runnerChanged(): void
}

/** The endpoint's list and calls over the app's registry and `runner()` (null: none yet). */
/**
 * Adjustable: how long a listing waits for the runner to describe a kind (its code loads on first
 * use) before it lists the kind's core as the window has it; `onDescribed` then tells the list
 * changed.
 */
export const LIST_DESCRIBE_WAIT_MS = 4_000

export function createEndpointTools(
  runner: () => AgentEndpointRunner | null,
  onDescribed: () => void = () => {},
): EndpointTools {
  /** Each kind's tools as the runner describes them, read once per runner. */
  let described = new Map<string, Promise<readonly ListedTool[]>>()
  const runnerTools = (kind: string): Promise<readonly ListedTool[]> => {
    const current = runner()
    if (!current?.kinds().includes(kind)) return Promise.resolve([])
    let tools = described.get(kind)
    if (!tools) {
      tools = current.describe(kind).catch(() => [])
      described.set(kind, tools)
      // An empty answer (its code did not load) is asked again next time.
      void tools.then((list) => {
        if (described.get(kind) !== tools) return
        if (!list.length) described.delete(kind)
        else onDescribed()
      })
    }
    return tools
  }
  /** The window's own tools of `kind` (a tab of that kind lends them). */
  const registryTools = (kind: string): ListedTool[] =>
    describeAgentTools(kind as never).filter((tool) => tool.documentKind === kind)
  /** A kind's tools: the runner's, else the window's own. */
  const kindTools = async (kind: string): Promise<readonly ListedTool[]> => {
    const fromRunner = await runnerTools(kind)
    return fromRunner.length ? fromRunner : windowTools(kind)
  }
  /** `registryTools` with the open document's tools loaded; rejects when they cannot be. */
  const windowTools = async (kind: string): Promise<readonly ListedTool[]> => {
    const failed = await agentToolsLoading()
    if (failed) throw new Error(failed)
    return registryTools(kind)
  }
  const anyTool = (name: string) =>
    agentTools().some((tool) => tool.name === name && tool.documentKind === 'any')

  async function listTools(): Promise<DesktopAgentTool[]> {
    const seen = new Set<string>()
    const listed: DesktopAgentTool[] = []
    const add = (tool: ListedTool) => {
      if (seen.has(tool.name)) return
      seen.add(tool.name)
      listed.push(asListed(tool))
    }
    for (const tool of describeAgentTools(null)) if (tool.documentKind === 'any') add(tool)
    for (const tool of DOCUMENT_GATEWAY_TOOLS) add(tool)
    // A kind the runner has not described within the wait: as the window has it, for now.
    const kinds = await Promise.all(
      CORE_KINDS.map(async (kind) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const late = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), LIST_DESCRIBE_WAIT_MS)
        })
        const fromRunner = await Promise.race([runnerTools(kind), late])
        clearTimeout(timer)
        return [kind, fromRunner?.length ? fromRunner : await windowTools(kind)] as const
      }),
    )
    for (const [kind, tools] of kinds) {
      const byName = new Map(tools.map((tool) => [tool.name, tool]))
      for (const name of IN_APP_CORE_TOOLS[kind as keyof typeof IN_APP_CORE_TOOLS] ?? []) {
        const tool = byName.get(name)
        if (tool) add(tool)
      }
    }
    return listed
  }

  /** The kind whose tools include `name` (the open document's first), for a refusal. */
  const kindHaving = async (name: string): Promise<string | null> => {
    for (const kind of CORE_KINDS)
      if ((await kindTools(kind)).some((tool) => tool.name === name)) return kind
    return null
  }

  /**
   * Runs `name` with `input` on the document `documentId` names (OP1, OP2); `held`: this window
   * holds it.
   */
  async function dispatch(
    name: string,
    input: unknown,
    documentId: string | undefined,
    held: boolean,
  ): Promise<DesktopAgentResult> {
    const routed = resolveAgentToolCall(name, input ?? {})
    if ('refusal' in routed) return refuse(routed.refusal)
    const tool = routed.name
    const registered = agentTools().some((candidate) => candidate.name === tool)
    const current = runner()
    /** OP4: the runner's project, when `documentId` names one and the runner runs `tool` on it. */
    const projectRun = async () => {
      if (!current || documentId === undefined || !current.kinds().includes('project')) return null
      const named = await current.target(documentId)
      if (!named || !('kind' in named) || named.kind !== 'project') return null
      const tools = await runnerTools('project')
      const described = tools.find((candidate) => candidate.name === tool)
      return described ? { target: named, described } : null
    }
    const project =
      documentId !== undefined && !agentHostNames(documentId) && (held || anyTool(tool))
        ? await projectRun()
        : null
    if (
      !project &&
      (documentId === undefined || held || agentHostNames(documentId) || anyTool(tool))
    ) {
      if (documentId === undefined && !registered) {
        const kind = await kindHaving(tool)
        if (kind)
          return refuse(
            `${tool} is a tool of ${article(kind)} ${kind}, and no ${kind} is open in the window the user is at: name the document with documentId (list_documents lists them), or open one with open_document.`,
          )
      }
      return runAgentTool(name, input)
    }
    const target =
      project?.target ??
      (current && documentId !== undefined ? await current.target(documentId) : null)
    if (target && 'project' in target)
      return refuse(
        `${tool} on the project "${target.name}" needs its Sheets tab: no window has the project open, and its drawing tools do not run without one yet. Call open_document { documentId: "${target.project}", sheets: true }, then call ${tool} again.`,
      )
    if (current && target) {
      const tools = await runnerTools(target.kind)
      const described = tools.find((candidate) => candidate.name === tool)
      if (!described)
        return refuse(
          registered
            ? `${tool} needs "${target.name}" open in a window: it is not one of the tools ${article(target.kind)} ${target.kind} has without one. Open it with open_document, then call again.`
            : `${tool} is not a tool of ${article(target.kind)} ${target.kind} ("${target.name}"). list_document_tools { documentId: "${documentId}" } lists its tools.`,
        )
      const fields =
        routed.input && typeof routed.input === 'object' && !Array.isArray(routed.input)
          ? { ...(routed.input as Record<string, unknown>) }
          : {}
      if (target.kind === 'project' && takesSetId(described)) {
        // A set tool's documentId is a member, not the project: the project is its setId.
        if (fields.documentId === documentId) delete fields.documentId
        fields.setId ??= target.libraryId
      } else if (documentIdRoleOf(described) === 'none') delete fields.documentId
      else fields.documentId = target.libraryId
      return current.run({ libraryId: target.libraryId, kind: target.kind, tool, input: fields })
    }
    return runAgentTool(name, input)
  }

  /** `list_document_tools` (the cloud's) over this window and the runner. */
  async function listDocumentTools(raw: unknown, held: boolean): Promise<DesktopAgentResult> {
    const parsed = listDocumentToolsInput.safeParse(raw ?? {})
    if (!parsed.success)
      return refuse(
        `Invalid input for ${LIST_DOCUMENT_TOOLS}: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`,
      )
    const { documentId, kind, names, detail, query, group, limit } = parsed.data
    const full = detail || !!names?.length || !!query || !!group
    const listing = (tools: readonly ListedTool[], of: string) =>
      toolListing(tools, { names, detail, query, group, limit, kind: of })
    const howTo = (id: string | null) =>
      `Run one with ${CALL_DOCUMENT_TOOL} { ${id ? `documentId: "${id}", ` : 'documentId, '}tool, input }, or call it by its name.${full ? '' : ' query: "what you want to do" (or group) gives the best tools with their input schemas.'}`
    const open = currentAgentHost()
    if (documentId && (held || agentHostNames(documentId)) && open) {
      return {
        ok: true,
        value: {
          document: { id: documentId, kind: open.kind, open: true },
          ...listing(registryTools(open.kind), open.kind),
          next: howTo(documentId),
        },
      }
    }
    if (documentId) {
      const target = (await runner()?.target(documentId)) ?? null
      if (!target)
        return refuse(
          `There is no document "${documentId}" in the library that runs without a window here. List them with list_documents.`,
        )
      if ('project' in target)
        return {
          ok: true,
          value: {
            document: { id: target.project, kind: 'project', name: target.name, open: false },
            ...listing(await kindTools('pdf'), 'pdf'),
            note: `A project's drawing tools are the PDF tools of its Sheets tab: open_document { documentId: "${target.project}", sheets: true } opens it; the project's own tools (get_project and the like) are listed with every connection.`,
            next: howTo(projectSheetsId(target.project)),
          },
        }
      return {
        ok: true,
        value: {
          document: { id: target.libraryId, kind: target.kind, name: target.name, open: false },
          ...listing(await kindTools(target.kind), target.kind),
          note: `No window has it open: these tools run on it in ${APP_NAME} without a window (answers say ranHeadless).`,
          next: howTo(target.libraryId),
        },
      }
    }
    const of = kind ?? open?.kind
    if (!of)
      return refuse(
        `No document is open in the window the user is at: name one with documentId (list_documents lists them), or a kind (${PDF_ONLY ? 'pdf' : 'design, pdf, estimate, cost-book'}).`,
      )
    const tools = open?.kind === of ? registryTools(of) : await kindTools(of)
    return {
      ok: true,
      value: { kind: of, ...listing(tools, of), next: howTo(null) },
    }
  }

  /** Whether a call is for the open document: it names no document, or that one. */
  const shown = (name: string, input: unknown, held: boolean): boolean => {
    const inner = (input as { input?: unknown } | null | undefined)?.input
    const documentId =
      documentIdOf(input) ?? (name === CALL_DOCUMENT_TOOL ? documentIdOf(inner) : undefined)
    return documentId === undefined ? !anyTool(name) : held || agentHostNames(documentId)
  }

  return {
    listTools,
    async call(name, input, options = {}) {
      const held = options.held === true
      // The shown design's tools may still load: what follows reads which tools it has.
      const notLoaded = await agentToolsLoading()
      if (notLoaded && shown(name, input, held)) return refuse(notLoaded)
      if (name === LIST_DOCUMENT_TOOLS) return listDocumentTools(input, held)
      if (name === CALL_DOCUMENT_TOOL) {
        const parsed = callDocumentToolInput.safeParse(input ?? {})
        if (!parsed.success)
          return refuse(
            `Invalid input for ${CALL_DOCUMENT_TOOL}: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`,
          )
        const inner: Record<string, unknown> = { ...(parsed.data.input ?? {}) }
        const documentId = parsed.data.documentId ?? documentIdOf(inner)
        // The inner tool takes the document by documentId when it has the field.
        if (parsed.data.documentId && inner.documentId === undefined) {
          const tool = [
            ...describeAgentTools(null),
            ...(await Promise.all(CORE_KINDS.map((kind) => runnerTools(kind)))).flat(),
          ].find((candidate) => candidate.name === parsed.data.tool)
          if (tool && documentIdRoleOf(tool) !== 'none') inner.documentId = parsed.data.documentId
        }
        return dispatch(parsed.data.tool, inner, documentId, held)
      }
      return dispatch(name, input, documentIdOf(input), held)
    },
    runnerChanged() {
      described = new Map()
    },
  }
}

/** A project's first Sheets tab's id (`src/shell/project-sheets-route.ts`). */
const projectSheetsId = (projectId: string) => `sheets.${projectId}`
