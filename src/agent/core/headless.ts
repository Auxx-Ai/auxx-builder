/**
 * The contract of a headless document: what a runner lends a document opened with no window
 * (`HeadlessPorts`), and what each kind's binding builds from it (`HeadlessKindBinding`: its real
 * host from pure parts, its tools, how its edits are counted). The runner is `openHeadless`
 * (`src/agent/headless`); the bindings live with their kinds (`src/agent/design/headless.ts`,
 * `src/pdf/agent/headless.ts`, `src/estimator/agent/headless.ts`). Types only, here in the tool
 * contract, so that the PDF app and the Estimator, which may import nothing of `src/agent` but
 * `src/agent/core`, can write their bindings.
 */
import type { AgentPortName } from './context'
import type { AgentNeed } from './needs'
import type { AgentQuantitySource } from './quantities'
import type {
  AgentChangeCounts,
  AgentDocumentKind,
  AgentHostBase,
  AgentToolDescription,
  AnyAgentTool,
} from './types'

/** Where the body is loaded from and saved to (a cloud revision, a library entry, a test's memory). */
export interface HeadlessStorage {
  /** The latest saved body. */
  load(): Promise<unknown>
  /** Saves `body`, the document after `steps` (the edits since the last save). */
  save(body: unknown, steps: readonly HeadlessStep[]): Promise<void>
}

/** Stored files by id (SHA-256 hex): images, PDF sources (`assets`). */
export interface HeadlessBlobs {
  get(id: string): Promise<Uint8Array | null>
  /** Stores `bytes`; their id. */
  put(bytes: Uint8Array, mime: string): Promise<string>
}

/** One document of the library, as a headless document reads it. */
export interface HeadlessLibraryEntry {
  id: string
  kind: string
  name: string
  modifiedAt?: string | null
  trashed?: boolean
  /** The cloud document it is the working copy of. */
  cloudDocumentId?: string | null
}

/** The other documents a headless document reads (`library`). */
export interface HeadlessLibrary {
  entries(): Promise<readonly HeadlessLibraryEntry[]>
  /** The stored body of `id` (not yet upgraded), or null. */
  read(id: string): Promise<unknown | null>
  /**
   * The library id of the document whose own id (`documentId`, a design's `designId`) is `ownId`,
   * among `kinds`, or null (an estimate names its cost books, a binding its PDF, by their own ids,
   * which a cloud library's ids are not). Absent: entries are found by their ids only.
   */
  resolve?(ownId: string, kinds: readonly string[]): Promise<string | null>
  /** Saves a new document (an import); its id and name. Absent: imports refuse. */
  saveNew?(kind: string, body: unknown): Promise<{ id: string; name: string }>
  /** The Sets that hold `documentId`, with their members (and disciplines). Absent: none. */
  projectsContaining?(documentId: string): Promise<HeadlessSetInfo[]>
  /**
   * Saves project `id` (its library id) as `body`, a new revision over the one read (the project's
   * Home records). Absent: the project record tools read projects and refuse to change them.
   */
  saveProject?(id: string, body: unknown): Promise<void>
}

/** Time and new ids, so a run can be repeated exactly (tests, reruns after a conflict). */
export interface HeadlessClock {
  now(): Date
  newId(): string
}

/**
 * What a runner lends a headless document. Every port is optional: a tool that reaches a missing
 * one is refused with its need (`AgentNeedReached`), and a tool declaring a need the ports do not
 * provide is refused before it runs.
 */
export interface HeadlessPorts {
  storage?: HeadlessStorage
  /** `assets`. */
  blobs?: HeadlessBlobs
  /** `library`. */
  library?: HeadlessLibrary
  /** The quantities of other documents (`ES-Q`): takeoff conditions, model rows, elements. */
  quantities?: AgentQuantitySource
  clock?: HeadlessClock
  /**
   * Loads the geometry kernel (`kernel`), awaited once: at open, or, for a binding that says which
   * documents need it (`HeadlessKindBinding.needsKernel`), only when one does or a tool declaring
   * `kernel` runs. `loadKernel` in Node and the app; in a Worker a loader handing manifold-3d the
   * WebAssembly module compiled at upload (its own loader takes the Node path under
   * `nodejs_compat`).
   */
  kernel?: () => Promise<unknown>
  /** Who edits: written on passes, history and new markups. Default "Agent". */
  author?: string
  /** The cloud document the body is a revision of, or null (a local document). */
  cloudDocumentId?: string | null
  /** Why the document is view only (a viewer's grant), or null. */
  viewOnly?: string | null
}

/** One edit of the agent step log. */
export interface HeadlessStep {
  /** From 1, in the order the edits ran. */
  index: number
  at: string
  tool: string
  /** The step's name ("Agent: …"). */
  label: string
  /** The input as given, shortened (`HEADLESS_INPUT_SUMMARY_CHARS`). */
  input: string
  changes: AgentChangeCounts
  /** The live operations of the edit (`diffDocuments`, the kind's live spec); empty without one. */
  operations: readonly unknown[]
}

/** What a binding opens a document with. */
export interface HeadlessOpenContext<P> {
  ports: HeadlessPorts
  /** The kind's own ports (a PDF's page content, the design's Inspector fields). */
  kindPorts: P | undefined
}

/** A document opened by its binding. */
export interface HeadlessSession<D> {
  readonly host: AgentHostBase
  /** The tool groups to register, in order. */
  readonly groups: readonly { group: string; tools: readonly AnyAgentTool[] }[]
  /** The ports its calls see (`agentContextPort`), besides those the runner lends. */
  readonly registryPorts?: Readonly<Partial<Record<AgentPortName, unknown>>>
  /** What it provides beyond the runner's ports (`pdf-content` when its kind port reads pages). */
  readonly provides?: readonly AgentNeed[]
  /** The committed document. */
  document(): D
  /** What storage saves of `document` (the saved shape). */
  body(document: D): unknown
  changeCounts(before: D, after: D): AgentChangeCounts
  /** The live operations from `before` to `after`; absent: the kind has no live spec. */
  operations?(before: D, after: D): readonly unknown[]
  dispose?(): void
}

/** A kind's headless binding: opens a stored body as a document with its host and tools. */
export interface HeadlessKindBinding<D = unknown, P = unknown> {
  readonly kind: AgentDocumentKind
  /** Reads (upgrades, validates) `body` and builds the host; throws the refusal. */
  open(
    body: unknown,
    context: HeadlessOpenContext<P>,
  ): HeadlessSession<D> | Promise<HeadlessSession<D>>
  /**
   * Whether a document of the kind needs the geometry kernel (`HeadlessPorts.kernel`): a stored
   * body before it opens, or the document after a call. Absent: every document needs it, so the
   * kernel loads at open. With it, the kernel loads at open only for a document that needs it,
   * else before the first tool that declares `kernel` (also as an optional need), or after a call that left the document
   * needing it (follow-ups after #661, HL-3 decision 4 revisited).
   */
  needsKernel?(document: unknown): boolean
}

/** A library storage for the in-app runner: `load` remembers the revision it read. */
export interface HeadlessLocalStorage extends HeadlessStorage {
  /** The revision last loaded or saved. */
  revisionId(): string | null
}

/** What the in-app runner runs: a document kind, or a project's sheets (OP4). */
export type HeadlessLocalKindName = AgentDocumentKind | 'project'

/**
 * One document kind as the in-app runner of local documents runs it (`src/agent/local/runner.ts`):
 * its binding, its tools and the editor's own save path over this browser's library. The Estimator
 * lends its kinds from `src/estimator/headless-entry.ts`.
 */
export interface HeadlessLocalKind {
  /**
   * The library kind it runs: a document kind, or `project` (a project's sheets through the project
   * sheet store, its host and tools the PDF's, `hostKind`).
   */
  kind: HeadlessLocalKindName
  /** The kind of its host and tools (its binding's), when it differs from `kind`. */
  hostKind?: AgentDocumentKind
  /** The presence mark and writer lock kind (`src/persistence/tab-presence.ts`). */
  presence: 'design' | 'pdf' | 'estimate' | 'cost-book' | 'project-sheets'
  binding: HeadlessKindBinding<unknown, unknown>
  /**
   * Its tools pass their host to every port and scope getter, so its calls run with an explicit
   * context, beside the app's (`AgentRegistryOptions.explicitContext`).
   */
  explicitContext: boolean
  /**
   * The kind's tools as transports list them. Absent: the runner opens `blank()` as it opens a
   * document and lists its registry's tools (a kind whose tools are made per document, the PDF's).
   */
  describe?(): AgentToolDescription[]
  /** A blank stored body of the kind, for `describe`. */
  blank?(): unknown
  /**
   * Loads the geometry kernel before the first tool (`HeadlessPorts.kernel`; designs: the app's own
   * `loadKernel`). Absent: none.
   */
  kernel?: () => Promise<unknown>
  /** The kind's own ports (`openHeadless`'s `kindPorts`: a PDF's page reader). */
  kindPorts?: unknown
  /** The storage of library document `id`, the editor's save path; `author` names the agent. */
  storage(id: string, author: string): HeadlessLocalStorage
  /** Why the stored `body` opens read only (a saved revision), or null. */
  viewOnly?(body: unknown): string | null
}

/**
 * A Set holding a document, as the headless reads give it: its id (the set's own document id, as
 * the app's library names it), name and members with their kinds and disciplines.
 */
export interface HeadlessSetInfo {
  id: string
  name: string
  /** The document asked about is only referenced here; absent: its home. */
  reference?: true
  /** `role`: a host listing hidden members says so; headless lists only visible ones. */
  members: { documentId: string; kind: string; role?: string; discipline?: string }[]
}

/** One document a headless read reached, in scope and within the Worker's size limit. */
export interface HeadlessDocumentRead {
  /** The library's id of it (a cloud document's id in the Worker). */
  id: string
  /** Its own id (`documentId`, a design's `designId`): what sets and bindings name. */
  bodyId: string
  kind: string
  name: string
  /** The stored revision read (a cloud revision number). */
  revision: number | string
  /** The stored body (not yet upgraded). */
  body: unknown
}

/**
 * What a kind's headless quantity source reads other documents through
 * (`src/agent/headless/cross-documents.ts`): a document of `kind` named by `ref` (its library id, a
 * cloud id, or its own id), within the call's scope (the session's documents and the members of the
 * Sets the open document is in) and the Worker's size limit, at its latest revision; else the
 * refusal. The Sets holding a document by any of its ids. Types only, so the PDF app can write its
 * side.
 */
export interface HeadlessDocumentReads {
  read(kind: string, ref: string): Promise<HeadlessDocumentRead | { refusal: string }>
  projectsContaining(ref: string): Promise<HeadlessSetInfo[]>
  /** The stored body of set `ref` (any of its ids), or null when it is not one of the call's. */
  readProject(ref: string): Promise<unknown | null>
}
