/**
 * What the agent sees of the person's screen (in-app agent plan): each app registers one **app
 * context** for the document it shows (`useAgentAppContext`), and this module turns the focused
 * document's into
 *
 * - the **ambient context** sent with every message (`buildAgentAmbientContext`, the shape of
 *   `./context-wire.ts` that IA-3's transport sends and the Worker parses): the app, the document,
 *   the view, the page or level, the selection (ids, kinds and one line each), the project and its
 *   members, the takeoff phase;
 * - the **ambient chips** above the composer: removing one leaves that part out of the next
 *   messages until it changes (a new page, another selection);
 * - the **selection chip** of right-click › Ask agent about this (`agentSelectionChip`), which
 *   pins the selection as it was;
 * - the **"@" candidates** (`agentMentions`): the project's documents, then the app's sheets,
 *   markups, conditions, records or estimate lines;
 * - the **📷 picture** (`takeAgentViewPicture`): the app's own render of the view (the code behind
 *   `render_view` and `render_page`), kept here until the message is sent as an attachment;
 * - **"Show me"** (`onAgentShowRequest` of `./store.ts`): a tool card's target goes to the app
 *   showing that document.
 *
 * Outside React apart from the hooks, so the transport reads it when a message is sent.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  AGENT_CONTEXT_LINE,
  AGENT_CONTEXT_MAX_CHIP_DATA,
  AGENT_CONTEXT_MAX_SELECTION,
  type AgentAmbientContext,
  setAgentContextSource,
} from './context-wire'
import {
  addAgentChip,
  agentPanelState,
  documentChip,
  onAgentShowRequest,
  subscribeAgentPanel,
} from './store'
import type { AgentAttachment, AgentCanvasTarget, AgentContextChip } from './types'

/** The app an app context belongs to (the wire's `app`). */
export type AgentAppKind = 'design' | 'pdf' | 'estimator' | 'guide'

/** One selected item: its id, kind and one line ("Wall W12 · 4.20 m"). */
export interface AgentContextItem {
  id: string
  kind: string
  line: string
}

/** What "@" can name (IA10). */
export type AgentMentionKind =
  | 'document'
  | 'sheet'
  | 'view'
  | 'markup'
  | 'condition'
  | 'record'
  | 'estimate-line'

export interface AgentMention {
  kind: AgentMentionKind
  id: string
  /** What the list and the chip show. */
  label: string
  /** A second, quieter line in the list ("Sheet · p.3"). */
  detail?: string
}

/** A picture of the view (📷): PNG or JPEG bytes and their size in pixels. */
export interface AgentViewPicture {
  blob: Blob
  width: number
  height: number
}

/**
 * What an app says about the document it shows: a snapshot plus callbacks. The apps register it
 * lazily (`useAgentAppContext`), so it is built only when read, not on every page or selection.
 */
export interface AgentAppContext {
  app: AgentAppKind
  /** The library id of the document (the shell's `AgentWorkspace.document.id`). */
  documentId: string
  /** The view, sheet or tab shown ("Level 1 floor plan", "Sheet"). */
  view?: string
  /**
   * The page or level, shown as a chip. SG-15: on a project's Sheets tab, `ref` names the register
   * sheet and the sheet file the page is drawn from (`store.refOf`).
   */
  page?: { id: string; label: string; ref?: AgentPageRef }
  /** Everything selected, in order (the wire takes the first 50 and counts the rest). */
  selection: readonly AgentContextItem[]
  /** "markup" / "markups" for the selection chip's label. */
  noun: { one: string; many: string }
  /** The takeoff phase the PDF app or the Estimator is in. */
  takeoffPhase?: string
  /** The app's "@" candidates for `query` (already filtered; `matchesMention` helps). */
  mentions?(query: string): readonly AgentMention[]
  /** A picture of the view now; absent: 📷 is refused with `pictureRefusal`. */
  picture?(): Promise<AgentViewPicture | null>
  /** "Show me": moves the view to the items; true when it did. */
  show?(target: AgentCanvasTarget): boolean
  // ── SG-15: a project's Sheets tab ──
  /** The project whose own view the document is (a project's Sheets tab), sent with its chips. */
  projectId?: string
  /**
   * Whether the document shown draws from library document `libraryId` (a Sheets tab's sheet
   * files, `sf-…`, as tool results name a page's real document): "Show me" goes to it.
   */
  holds?(libraryId: string): boolean
}

/** A page by its register sheet and real document (`PageRef` of the PDF app). */
export interface AgentPageRef {
  sheetId?: string
  documentId: string
  pageId: string
}

/** A document of the shown project, for "@" and the document's address. */
export interface AgentProjectDocument {
  id: string
  kind: string
  name: string
  /** The cloud document id, when the document is in the cloud (its agent address). */
  cloudId?: string | null
}

interface ContextState {
  /** Registered app contexts, newest last. */
  apps: readonly AgentAppContext[]
  /** Ambient chips the person removed (ids include their content, so a change brings them back). */
  hidden: ReadonlySet<string>
  documents: readonly AgentProjectDocument[]
  members: readonly string[]
}

let state: ContextState = { apps: [], hidden: new Set(), documents: [], members: [] }
const listeners = new Set<() => void>()
function set(change: Partial<ContextState>): void {
  state = { ...state, ...change }
  for (const listener of [...listeners]) listener()
}

export function subscribeAgentContext(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Back to the start (tests). */
export function resetAgentContext(): void {
  state = { apps: [], hidden: new Set(), documents: [], members: [] }
  pictures.clear()
  for (const listener of [...listeners]) listener()
}

// ── Addresses ────────────────────────────────────────────────────────────────────────────────

let localAddress: ((libraryId: string) => string) | null = null

/**
 * How a local document's library id becomes its agent address (`local:<device>:<library id>`,
 * `localDocumentAddress` of `src/cloud/contract/user-room.ts`). Installed by the cloud host, which
 * knows the device (the shell may not import `src/cloud`); without it the library id is sent.
 */
export function setAgentLocalDocumentAddress(next: ((libraryId: string) => string) | null) {
  localAddress = next
  return () => {
    if (localAddress === next) localAddress = null
  }
}

/** The address the agent's tools take as `documentId` for library document `libraryId`. */
export function agentDocumentAddress(libraryId: string): string {
  const cloudId = state.documents.find((document) => document.id === libraryId)?.cloudId
  return cloudId ?? localAddress?.(libraryId) ?? libraryId
}

/**
 * The address of what `context` shows: its project's on a project's Sheets tab, which the PDF app
 * publishes under the project id (the tab id `sheets.<pid>` still reaches it), else its document's.
 */
function contextAddress(context: Pick<AgentAppContext, 'documentId' | 'projectId'>): string {
  return agentDocumentAddress(context.projectId ?? context.documentId)
}

/** Whether `address` (from a tool result) names library document `libraryId`. */
function sameDocument(address: string, libraryId: string): boolean {
  return (
    address === libraryId ||
    address === agentDocumentAddress(libraryId) ||
    address.endsWith(`:${libraryId}`)
  )
}

// ── The shell's part: the project's documents and members ─────────────────────────────────────

/** The shown project's documents and members (the shell frame publishes them). */
export function setAgentProjectContext(
  documents: readonly AgentProjectDocument[],
  members: readonly string[],
): void {
  const same =
    documents.length === state.documents.length &&
    documents.every(
      (document, index) =>
        document.id === state.documents[index]?.id &&
        document.name === state.documents[index]?.name &&
        document.cloudId === state.documents[index]?.cloudId,
    ) &&
    members.join('\n') === state.members.join('\n')
  if (!same) set({ documents, members })
}

// ── The apps' part ────────────────────────────────────────────────────────────────────────────

let showOff: (() => void) | null = null

/** Registers `context`; returns the unregister. */
export function registerAgentAppContext(context: AgentAppContext): () => void {
  set({ apps: [...state.apps.filter((entry) => entry !== context), context] })
  showOff ??= onAgentShowRequest(showTarget)
  return () => {
    if (!state.apps.includes(context)) return
    set({ apps: state.apps.filter((entry) => entry !== context) })
    if (!state.apps.length) {
      showOff?.()
      showOff = null
    }
  }
}

/** An app's context without its document id, built only when something reads it. */
export type AgentAppContextRead = () => Omit<AgentAppContext, 'documentId'>

/**
 * A context of `documentId` whose fields are read from `read()`'s latest result, built on the
 * first read and kept until `invalidate`; so a click or an edit costs nothing until the panel,
 * a message or Ask agent about this reads it.
 */
function lazyAgentAppContext(
  documentId: string,
  reader: { current: AgentAppContextRead },
): { context: AgentAppContext; invalidate: () => void } {
  let built: Omit<AgentAppContext, 'documentId'> | null = null
  const now = () => (built ??= reader.current())
  const context: AgentAppContext = {
    documentId,
    get app() {
      return now().app
    },
    get view() {
      return now().view
    },
    get page() {
      return now().page
    },
    get selection() {
      return now().selection
    },
    get noun() {
      return now().noun
    },
    get takeoffPhase() {
      return now().takeoffPhase
    },
    get mentions() {
      return now().mentions
    },
    get picture() {
      return now().picture
    },
    get show() {
      return now().show
    },
    get projectId() {
      return now().projectId
    },
    get holds() {
      return now().holds
    },
  }
  return {
    context,
    invalidate: () => {
      built = null
    },
  }
}

/**
 * Registers the app's context while document `documentId` is shown (null: not shown, nothing
 * registered). Make `read` with `useCallback` over what it reads: a new `read` (a new page or
 * selection) only marks the context stale; it is built again when next read.
 */
export function useAgentAppContext(documentId: string | null, read: AgentAppContextRead): void {
  const reader = useRef(read)
  const lazy = useRef<ReturnType<typeof lazyAgentAppContext> | null>(null)
  useEffect(() => {
    if (!documentId) return
    const entry = lazyAgentAppContext(documentId, reader)
    lazy.current = entry
    const off = registerAgentAppContext(entry.context)
    return () => {
      if (lazy.current === entry) lazy.current = null
      off()
    }
  }, [documentId])
  useEffect(() => {
    if (reader.current === read) return
    reader.current = read
    lazy.current?.invalidate()
    if (lazy.current) set({})
  }, [read])
}

/** The focused document's app context (the shell's document), else the latest one registered. */
export function activeAgentAppContext(): AgentAppContext | null {
  const id = agentPanelState().workspace.document?.id
  const apps = state.apps
  if (id) {
    for (let index = apps.length - 1; index >= 0; index--)
      if (apps[index]!.documentId === id) return apps[index]!
    return null
  }
  return apps.at(-1) ?? null
}

function showTarget(target: AgentCanvasTarget): boolean {
  const apps = state.apps
  const active = activeAgentAppContext()
  const ordered = active ? [active, ...apps.filter((entry) => entry !== active)] : apps
  for (const app of ordered)
    if (app.show && holdsAddress(app, target.documentId) && app.show(target)) return true
  return false
}

/**
 * Whether `address` (from a tool result) names what `app` shows: its document, its project (a
 * Sheets tab), or a document it draws from (`holds`: a sheet file).
 */
function holdsAddress(app: AgentAppContext, address: string): boolean {
  if (sameDocument(address, app.documentId)) return true
  if (app.projectId && sameDocument(address, app.projectId)) return true
  if (!app.holds) return false
  // A local address (`local:<device>:<library id>`) names the library id last.
  const libraryId = address.slice(address.lastIndexOf(':') + 1)
  return app.holds(address) || (libraryId !== address && app.holds(libraryId))
}

// ── Lines and chips ──────────────────────────────────────────────────────────────────────────

/** One line of at most the wire's length. */
export function agentLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= AGENT_CONTEXT_LINE ? flat : `${flat.slice(0, AGENT_CONTEXT_LINE - 1)}…`
}

const nounFor = (count: number, noun: { one: string; many: string }) =>
  `${count} ${count === 1 ? noun.one : noun.many}`

/** "Wall W12" for one item, "3 walls" for more. */
function selectionLabel(context: AgentAppContext): string {
  const [first] = context.selection
  if (context.selection.length === 1 && first) {
    const line = first.line.split(' · ')[0] ?? first.line
    return line.length <= 40 ? line : nounFor(1, context.noun)
  }
  return nounFor(context.selection.length, context.noun)
}

/** The selection's items as they fit in a chip's data (the wire drops larger data). */
function fittedItems(items: readonly AgentContextItem[]): AgentContextItem[] {
  const fitted: AgentContextItem[] = []
  let size = 200
  for (const item of items.slice(0, AGENT_CONTEXT_MAX_SELECTION)) {
    const entry = { id: item.id, kind: item.kind, line: agentLine(item.line) }
    size += JSON.stringify(entry).length + 1
    if (size > AGENT_CONTEXT_MAX_CHIP_DATA) break
    fitted.push(entry)
  }
  return fitted
}

const hashIds = (ids: readonly string[]) => {
  let hash = 0
  for (const char of ids.join(',')) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return `${ids.length}-${(hash >>> 0).toString(36)}`
}

/** The ambient chips of `context` now (page, selection), the removed ones left out. */
export function ambientChips(
  context: AgentAppContext | null = activeAgentAppContext(),
  hidden: ReadonlySet<string> = state.hidden,
): AgentContextChip[] {
  if (!context) return []
  const chips: AgentContextChip[] = []
  if (context.page)
    chips.push({
      id: `ambient:page:${context.documentId}:${context.page.id}`,
      kind: 'page',
      label: context.page.label,
    })
  if (context.selection.length)
    chips.push({
      id: `ambient:selection:${context.documentId}:${hashIds(context.selection.map((item) => item.id))}`,
      kind: 'selection',
      label: selectionLabel(context),
    })
  return chips.filter((chip) => !hidden.has(chip.id))
}

export function isAmbientChip(id: string): boolean {
  return id.startsWith('ambient:')
}

/** × on an ambient chip: that part stays out of the context until it changes. */
export function hideAmbientChip(id: string): void {
  set({ hidden: new Set([...state.hidden, id]) })
}

/**
 * The ambient chips, for the composer (re-rendered when the app or the person changes them). The
 * composer stays mounted while the panel is closed; then they are not built, so a click in the
 * app does not build its context.
 */
export function useAmbientChips(): readonly AgentContextChip[] {
  const version = useSyncExternalStore(subscribeContextOrPanel, openVersion, openVersion)
  return version === CLOSED ? cached.chips : chipsCache(version)
}

let version = 0
let cached: { version: number; chips: readonly AgentContextChip[] } = { version: -1, chips: [] }
const bump = () => {
  version++
}
subscribeAgentContext(bump)
subscribeAgentPanel(bump)
const CLOSED = -1
const openVersion = () => (agentPanelState().open ? version : CLOSED)
function subscribeContextOrPanel(listener: () => void): () => void {
  const off = [subscribeAgentContext(listener), subscribeAgentPanel(listener)]
  return () => {
    for (const unsubscribe of off) unsubscribe()
  }
}
function chipsCache(current: number): readonly AgentContextChip[] {
  if (cached.version !== current) cached = { version: current, chips: ambientChips() }
  return cached.chips
}

/**
 * Right-click › Ask agent about this: the selection of the focused app as a chip that keeps it
 * (ids, kinds and a line each, as many as fit), or null with nothing selected.
 */
export function agentSelectionChip(
  context: AgentAppContext | null = activeAgentAppContext(),
): AgentContextChip | null {
  return context ? agentItemsChip(context, context.selection) : null
}

/** A chip naming `items` of `context`'s document (a selection, or the rows right-clicked). */
export function agentItemsChip(
  context: AgentAppContext,
  items: readonly AgentContextItem[],
): AgentContextChip | null {
  if (!items.length) return null
  const ids = items.map((item) => item.id)
  return {
    id: `selection:${context.documentId}:${hashIds(ids)}`,
    kind: 'selection',
    label: selectionLabel({ ...context, selection: items }),
    data: {
      app: context.app,
      // A Sheets tab's chips are addressed by its project.
      documentId: contextAddress(context),
      ...(context.page && { page: context.page.label }),
      // The sheet and its real document (a Sheets tab), and the project it is the view of.
      ...(context.page?.ref && { pageRef: context.page.ref }),
      ...(context.projectId && { projectId: agentDocumentAddress(context.projectId) }),
      items: fittedItems(items),
      total: items.length,
    },
  }
}

// ── The ambient context (the wire) ───────────────────────────────────────────────────────────

const APP_OF_KIND: Readonly<Record<string, AgentAppKind>> = {
  design: 'design',
  pdf: 'pdf',
  estimate: 'estimator',
  'cost-book': 'estimator',
  guide: 'guide',
}

/** IA10's context for the next message, from the focused app and the shell. */
export function buildAgentAmbientContext(): AgentAmbientContext {
  const panel = agentPanelState()
  const { workspace } = panel
  const context = activeAgentAppContext()
  const shown = new Set(ambientChips(context).map((chip) => chip.id))
  const all = ambientChips(context, new Set())
  const pageChip = all.find((chip) => chip.kind === 'page')
  const selectionChip = all.find((chip) => chip.kind === 'selection')
  const document = workspace.document
  const app = context?.app ?? (document ? APP_OF_KIND[document.kind] : undefined)
  const result: AgentAmbientContext = {
    ...(app && { app }),
    ...(document &&
      documentChip(panel) && {
        document: {
          // A project's Sheets tab by its project.
          id:
            context?.projectId && context.documentId === document.id
              ? contextAddress(context)
              : agentDocumentAddress(document.id),
          name: agentLine(document.name),
          kind: document.kind,
        },
      }),
    ...(context?.view && { view: agentLine(context.view) }),
    ...(context?.page &&
      pageChip &&
      shown.has(pageChip.id) && {
        page: agentLine(context.page.label),
        ...(context.page.ref && { pageRef: wirePageRef(context.page.ref) }),
      }),
    ...(context &&
      selectionChip &&
      shown.has(selectionChip.id) && {
        selection: {
          items: context.selection.slice(0, AGENT_CONTEXT_MAX_SELECTION).map((item) => ({
            id: item.id.slice(0, 200),
            kind: item.kind.slice(0, 60),
            line: agentLine(item.line),
          })),
          total: context.selection.length,
        },
      }),
    ...(workspace.projectId && {
      project: {
        id: agentDocumentAddress(workspace.projectId),
        ...(workspace.projectName && { name: agentLine(workspace.projectName) }),
        ...(state.members.length && { members: state.members.slice(0, 50).map(agentLine) }),
      },
    }),
    ...(context?.takeoffPhase && { takeoffPhase: agentLine(context.takeoffPhase) }),
  }
  return result
}

/**
 * A page ref as the wire takes it (each id cut to its length). Its document is the sheet file's
 * own id (`sf-…`), as the open tab's read tools take it in their input, not an address.
 */
const wirePageRef = (ref: AgentPageRef): AgentPageRef => ({
  ...(ref.sheetId && { sheetId: ref.sheetId.slice(0, 200) }),
  documentId: ref.documentId.slice(0, 300),
  pageId: ref.pageId.slice(0, 200),
})

/** Installs the ambient context as the transport's source (`./context-wire.ts`). */
export function installAgentContextSource(): () => void {
  return setAgentContextSource(buildAgentAmbientContext)
}

// ── "@" ──────────────────────────────────────────────────────────────────────────────────────

/** Whether `label` matches what was typed after "@" (every word, anywhere, any case). */
export function matchesMention(label: string, query: string): boolean {
  const text = label.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word))
}

/** At most this many "@" candidates. */
export const AGENT_MENTION_LIMIT = 30

const DOCUMENT_KIND_LABEL: Readonly<Record<string, string>> = {
  design: 'Design',
  pdf: 'PDF',
  estimate: 'Estimate',
  'cost-book': 'Cost book',
  guide: 'Guide',
}

/** The "@" candidates for `query`: the app's own first (sheets, items), then the project's documents. */
export function agentMentions(query: string): AgentMention[] {
  const context = activeAgentAppContext()
  let own: readonly AgentMention[] = []
  try {
    own = context?.mentions?.(query) ?? []
  } catch {
    own = []
  }
  const documents = state.documents
    .filter((document) => matchesMention(document.name, query))
    .map(
      (document): AgentMention => ({
        kind: 'document',
        id: document.id,
        label: document.name,
        detail: DOCUMENT_KIND_LABEL[document.kind] ?? 'Document',
      }),
    )
  return [...own, ...documents].slice(0, AGENT_MENTION_LIMIT)
}

/** The chip a picked "@" candidate adds (`data` names it for the agent's tools). */
export function mentionChip(mention: AgentMention): AgentContextChip {
  const context = activeAgentAppContext()
  return {
    id: `mention:${mention.kind}:${mention.id}`,
    kind: 'mention',
    label: mention.label,
    data: {
      kind: mention.kind,
      ...(mention.kind === 'document' || !context
        ? { documentId: agentDocumentAddress(mention.id) }
        : { id: mention.id, documentId: contextAddress(context) }),
      ...(mention.detail && { detail: agentLine(mention.detail) }),
    },
  }
}

// ── 📷 ───────────────────────────────────────────────────────────────────────────────────────

const pictures = new Map<string, { blob: Blob; name: string }>()

/** Why 📷 cannot take a picture now, or null. */
export function pictureRefusal(context = activeAgentAppContext()): string | null {
  if (!context) return 'No view to take a picture of'
  if (!context.picture) return 'This app has no picture of its view'
  return null
}

/**
 * 📷: the focused app's render of its view, added as a chip; the picture goes with the next
 * message as an attachment (`agentPictureAttachments`). Throws with a reason when it cannot.
 */
export async function takeAgentViewPicture(): Promise<AgentContextChip> {
  const context = activeAgentAppContext()
  const refusal = pictureRefusal(context)
  if (refusal || !context?.picture) throw new Error(refusal ?? 'No picture')
  const picture = await context.picture()
  if (!picture) throw new Error('The view could not be drawn')
  const where = context.page?.label ?? context.view ?? agentPanelState().workspace.document?.name
  const label = where ? `Picture of ${where}` : 'Picture of the view'
  const id = `view-picture:${context.documentId}:${Date.now()}`
  const extension = picture.blob.type === 'image/jpeg' ? 'jpg' : 'png'
  pictures.set(id, { blob: picture.blob, name: `${agentLine(label)}.${extension}` })
  const chip: AgentContextChip = {
    id,
    kind: 'view-picture',
    label,
    data: {
      app: context.app,
      documentId: contextAddress(context),
      ...(context.view && { view: agentLine(context.view) }),
      ...(context.page && { page: agentLine(context.page.label) }),
      width: picture.width,
      height: picture.height,
      attachment: id,
    },
  }
  addAgentChip(chip)
  return chip
}

/** The pictures of the 📷 chips in `chips`, as attachments of the message (and forgotten here). */
export function agentPictureAttachments(chips: readonly AgentContextChip[]): AgentAttachment[] {
  const attachments: AgentAttachment[] = []
  for (const chip of chips) {
    const picture = chip.kind === 'view-picture' ? pictures.get(chip.id) : undefined
    if (!picture) continue
    pictures.delete(chip.id)
    attachments.push({
      id: chip.id,
      name: picture.name,
      type: picture.blob.type || 'image/png',
      size: picture.blob.size,
      file: picture.blob,
    })
  }
  return attachments
}

/** Forgets a removed 📷 chip's picture. */
export function dropAgentPicture(id: string): void {
  pictures.delete(id)
}
