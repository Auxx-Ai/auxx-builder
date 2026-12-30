/**
 * Agents across document windows: the rules, without Electron, so `agent-windows.test.ts` runs them
 * under `node --test`. `agent-ipc.ts` wires them to the renderers.
 *
 * - **Tool list.** Since OP3 every window lists the same fixed list (the cloud MCP's: tools for any
 *   document, the gateway tools, each kind's core), so the default window answers it, the next in
 *   `toolListOrder` when it cannot.
 * - **Routing.** A call naming a document (`documentId`) goes to the window holding it
 *   (`routeAgentCall`); a project's id, or one of its Sheets tabs' ids (`sheets.<projectId>`), to
 *   the window that has the project (`agentHolderOf`, RY5 of agent-one-path.md: the window
 *   `open_document { sheets: true }` brought forward, not the focused one). An id no window
 *   reported (a cloud id, a Sheets tab's id, a sheet file) is asked of the serving windows first
 *   (`agentCallToClaim`, the renderer's `holds`): the window whose open document answers to it
 *   takes the call. With no document, or one no window holds (a closed library document, read in
 *   the background or by the in-app runner as before), to the focused document window, else the one
 *   focused last, else the latest window still serving (the hidden window). A window that holds the
 *   document or is focused but does not serve yet (it is still loading) is waited for.
 * - **User room host.** Exactly one renderer joins the person's user room for agents and runs the
 *   in-app runner (`electUserRoomHost`): the first visible window that offers itself, kept while it
 *   lives (a newer window does not take over), handed to the next when it closes or its renderer
 *   goes, and to the hidden window when no visible one is left. A hidden host gives way to the first
 *   visible candidate. The other windows' open documents go to the host (`othersOpenDocuments`).
 */
import type { DesktopAgentTool } from '../../src/platform/desktop/bridge-types.ts'

/** What routing knows of the windows now. */
export interface AgentWindowView {
  /** The windows whose renderer serves agent tools, oldest first (the hidden one included). */
  readonly serving: readonly string[]
  /** The focused document window (a tile window counts as its owner), else none. */
  readonly focused?: string
  /** The document windows, most recently focused first. */
  readonly recent: readonly string[]
  /** The window that has document `documentId` open (`DocumentWindowRegistry.windowFor`). */
  holderOf(documentId: string): string | undefined
  /**
   * The window that has project `projectId` (`DocumentWindowRegistry.windowFor({ kind: 'project'
   * })`, RY5); absent: projects are routed as any other id.
   */
  projectHolderOf?(projectId: string): string | undefined
}

/** The prefix of a project's Sheets tab ids (`src/shell/project-sheets-route.ts`). */
const SHEETS_TAB_PREFIX = 'sheets.'

/**
 * The project a Sheets tab's id (`sheets.<projectId>`, a further tab `sheets.<projectId>~<key>`)
 * names, else `documentId` itself (perhaps a project's own id).
 */
export function projectIdOfAgentDocument(documentId: string): string {
  if (!documentId.startsWith(SHEETS_TAB_PREFIX)) return documentId
  const rest = documentId.slice(SHEETS_TAB_PREFIX.length)
  const mark = rest.indexOf('~')
  return (mark < 0 ? rest : rest.slice(0, mark)) || documentId
}

/**
 * The window holding the document `documentId` names: the one that has it open, else, for a
 * project's id or a Sheets tab's id, the window that has the project (RY5).
 */
export function agentHolderOf(view: AgentWindowView, documentId: string): string | undefined {
  return view.holderOf(documentId) ?? view.projectHolderOf?.(projectIdOfAgentDocument(documentId))
}

/** Where a call goes: a window, and whether it must first wait for that window to serve. */
export interface AgentRoute {
  readonly windowId: string
  readonly wait: boolean
  /**
   * The window holds the call's document (it reported it, has its project, or claimed it): the
   * renderer runs the call on its open document and never hands it to the in-app runner (OP2).
   */
  readonly held?: true
}

/** The document a tool's input names (`documentId`: one name everywhere), if any. */
export function agentDocumentIdOf(input: unknown): string | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const documentId = (input as { documentId?: unknown }).documentId
  return typeof documentId === 'string' && documentId ? documentId : undefined
}

/**
 * The window a call naming no document goes to (also consent questions and the tool list's order):
 * the focused document window, else the most recently focused one that serves, else the latest
 * window still serving (the hidden window).
 */
export function defaultAgentRoute(view: AgentWindowView): AgentRoute | undefined {
  const serves = (windowId: string) => view.serving.includes(windowId)
  if (view.focused !== undefined) return { windowId: view.focused, wait: !serves(view.focused) }
  const recent = view.recent.find(serves)
  if (recent !== undefined) return { windowId: recent, wait: false }
  const latest = view.serving.at(-1)
  return latest === undefined ? undefined : { windowId: latest, wait: false }
}

/**
 * Where a call of a tool with `input` goes (DW12); undefined when no window serves. `claimants`:
 * the serving windows whose open document answers to the call's `documentId` though no window
 * reported it (`agentCallToClaim`), the focused one taken first.
 */
export function routeAgentCall(
  view: AgentWindowView,
  input: unknown,
  claimants: readonly string[] = [],
): AgentRoute | undefined {
  const documentId = agentDocumentIdOf(input)
  const holder = documentId === undefined ? undefined : agentHolderOf(view, documentId)
  if (holder !== undefined)
    return { windowId: holder, wait: !view.serving.includes(holder), held: true }
  const serving = claimants.filter((windowId) => view.serving.includes(windowId))
  const claimant =
    view.focused !== undefined && serving.includes(view.focused) ? view.focused : serving[0]
  if (claimant !== undefined) return { windowId: claimant, wait: false, held: true }
  return defaultAgentRoute(view)
}

/**
 * The document id the windows are asked about before a call with `input` is routed (`holds`), or
 * undefined: one the call names that no window reported (a cloud id, a Sheets tab's id, a sheet
 * file, a closed library document), while more than one window serves.
 */
export function agentCallToClaim(view: AgentWindowView, input: unknown): string | undefined {
  const documentId = agentDocumentIdOf(input)
  if (documentId === undefined || agentHolderOf(view, documentId) !== undefined) return undefined
  return view.serving.length > 1 ? documentId : undefined
}

/** The order the windows' tool lists are merged in: the default window's first. */
export function toolListOrder(view: AgentWindowView): string[] {
  const first = defaultAgentRoute(view)
  const serving = [...view.serving]
  if (!first || !serving.includes(first.windowId)) return serving.reverse()
  return [first.windowId, ...serving.filter((id) => id !== first.windowId).reverse()]
}

/** The union of the windows' tool lists by name, the first list's tool kept for a shared name. */
export function mergeAgentTools(
  lists: readonly (readonly DesktopAgentTool[] | undefined)[],
): DesktopAgentTool[] {
  const seen = new Set<string>()
  const merged: DesktopAgentTool[] = []
  for (const list of lists)
    for (const tool of list ?? []) {
      if (seen.has(tool.name)) continue
      seen.add(tool.name)
      merged.push(tool)
    }
  return merged
}

/** A renderer that offered to host the user room, in window creation order. */
export interface UserRoomCandidate {
  readonly windowId: string
  /** A document window (shown), not the hidden one. */
  readonly visible: boolean
}

/**
 * The user room host (DW12): `current` while it is still a candidate and visible (or no candidate
 * is), else the first visible candidate, else the first candidate; undefined with none.
 */
export function electUserRoomHost(
  current: string | undefined,
  candidates: readonly UserRoomCandidate[],
): string | undefined {
  const firstVisible = candidates.find((candidate) => candidate.visible)
  const kept = candidates.find((candidate) => candidate.windowId === current)
  if (kept && (kept.visible || !firstVisible)) return kept.windowId
  return (firstVisible ?? candidates[0])?.windowId
}

/** A document another window has open, as the host's user room report needs it. */
export interface WindowOpenDocument {
  readonly kind: string
  readonly libraryId: string
  readonly filePath?: string
}

/**
 * The documents every window but `hostId` has open, each once (the first window's), for the host
 * to report to the user room beside its own.
 */
export function othersOpenDocuments(
  entries: readonly {
    readonly windowId: string
    readonly documents: readonly WindowOpenDocument[]
  }[],
  hostId: string,
): WindowOpenDocument[] {
  const own = new Set(
    entries
      .filter((entry) => entry.windowId === hostId)
      .flatMap((entry) => entry.documents.map((document) => document.libraryId)),
  )
  const seen = new Set<string>()
  const others: WindowOpenDocument[] = []
  for (const entry of entries) {
    if (entry.windowId === hostId) continue
    for (const document of entry.documents) {
      if (own.has(document.libraryId) || seen.has(document.libraryId)) continue
      seen.add(document.libraryId)
      others.push({
        kind: document.kind,
        libraryId: document.libraryId,
        ...(document.filePath !== undefined ? { filePath: document.filePath } : {}),
      })
    }
  }
  return others
}

/** What a broadcast needs of a window. */
export interface BroadcastWindow<C> {
  isDestroyed(): boolean
  readonly webContents: C & { isDestroyed(): boolean; send(channel: string, value: unknown): void }
}

/**
 * Sends `value` on `channel` to every live window's renderer but `except`'s ("Agent connected" in
 * every window, the host's remote clients to the others, DW12).
 */
export function sendToWindows<C>(
  windows: readonly BroadcastWindow<C>[],
  channel: string,
  value: unknown,
  except?: unknown,
): number {
  let sent = 0
  for (const window of windows) {
    const contents = window.webContents
    if (window.isDestroyed() || contents === except || contents.isDestroyed()) continue
    contents.send(channel, value)
    sent++
  }
  return sent
}
