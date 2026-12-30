/**
 * The cloud's types as the rest of the app sees them (`Platform.cloud`): declarations only,
 * importing nothing but the contract's types, so the platform interface can name them while the
 * Shopify embed loads no cloud code (`shopify-loads-no-cloud`).
 */
import type { Json } from '../live/ops'
import type {
  LiveClientMessage,
  LiveGeneration,
  LiveServerMessage,
  LiveSequencedMessage,
} from '../live/protocol'
import type { ReplayClientMessage, ReplayServerMessage } from '../live/replay/types'
import type { OrganizationRole } from './contract/roles'
import type {
  AgentBurst,
  CloudBidSummary,
  CloudDocument,
  CloudDocumentKind,
  CloudFolder,
  RevisionMeta,
  StorageUsageResponse,
  FreeSpaceResponse,
} from './contract/documents'
import type { RoomDocumentKind, RoomToolResult } from './contract/room'
import type {
  AgentCreateInput,
  AgentCreateResult,
  AgentOpenDocument,
  AgentOpenPrefer,
  AgentOpenResult,
  AgentSetDescription,
  AgentSetRef,
  LibraryAccess,
  UserRoomCallDocument,
  UserRoomCallScope,
} from './contract/user-room'

/**
 * A cloud design open live: the cloud side the app's live controller
 * (`src/app/live/design-live.ts`) is handed through `Cloud.liveDesign`, so the apps import nothing
 * of `src/cloud` for it (`shopify-loads-no-cloud`). Implemented by `src/cloud/live-design.ts` over
 * `room/replay-connection.ts` and the sync step.
 */
export interface CloudLiveDesign {
  /** Opens the replay room of cloud document `documentId` (`connectReplayDocument`). */
  connect(documentId: string, options: CloudLiveConnectOptions): CloudLiveConnection
  /** The room's saver pushes `snapshot` as working copy `id`'s next revision (`pushLiveRevision`). */
  pushRevision(
    id: string,
    snapshot: CloudLiveSnapshot,
  ): Promise<{ revision: number; revisionId: string }>
  /** Marks working copy `id` live for the sync step, or not (`setLiveWorkingCopy`). */
  setWorkingCopy(id: string, live: CloudLiveWorkingCopy | null): void
}

/**
 * How a working copy is live: the room's `saver` pushes only through `pushRevision`; a `follower`
 * never pushes; `left`: the room was left with everything numbered, and the copy waits to be read
 * again from the cloud.
 */
export type CloudLiveWorkingCopy = 'saver' | 'follower' | 'left'

export interface CloudLiveSnapshot {
  /** The design as the room numbered it up to a `seq`. */
  document: Record<string, unknown>
  schemaVersion: number
  /** SHA-256 of every file the document names. */
  blobs: readonly string[]
  /** This tab's id in the room (`?liveTab=`). */
  liveTab: string
  /**
   * The room `seq` the document holds every batch up to (`?liveSeq=`), which the server checkpoints
   * with the revision. Absent: a large edit's revision, announced with `live-replace` (LD8).
   */
  liveSeq?: number
  /**
   * Estimates: the bid summary for the Bids view (`ES-X`), as the library header has it. Absent:
   * the stored working copy's.
   */
  bid?: CloudBidSummary
  /**
   * Estimates (L10): the per-line history entries of the room's batches since the last
   * checkpoint, each with its person. Given, they travel instead of the stored recorder's.
   */
  history?: readonly unknown[]
}

/**
 * A cloud project's live sheets: its room's socket, handed to the PDF app through
 * `Cloud.liveProject`, so it imports nothing of `src/cloud` for it. Implemented over
 * `room/live-connection.ts`.
 */
export interface CloudLiveProject {
  /** Opens the live socket of cloud document `documentId` (`connectLiveDocument`). */
  connect(documentId: string, endpoint: CloudLiveProjectEndpoint): CloudLiveProjectConnection
}

/** What a live socket drives: a `LiveSession`. */
export interface CloudLiveProjectEndpoint {
  connected(): void
  disconnected(): void
  receive(message: LiveServerMessage): void
}

export interface CloudLiveProjectConnection {
  send(message: LiveClientMessage): void
  close(): void
}

/** What a replay room's transport drives: a `ReplaySession`. */
export interface CloudLiveEndpoint {
  connected(): void
  disconnected(): void
  receive(message: ReplayServerMessage): void
  receiveAll(messages: readonly ReplayServerMessage[]): void
}

/** Room messages that are not the session's (`ReplayRoomMessage`). */
export type CloudLiveRoomMessage =
  | Exclude<LiveServerMessage, LiveSequencedMessage>
  | (LiveSequencedMessage & { revisionId: string })

export interface CloudLiveConnectOptions {
  endpoint: CloudLiveEndpoint
  revisionId: () => string
  generation: LiveGeneration
  onRoom: (message: CloudLiveRoomMessage) => void
  onTooLarge?: (clientSeq: number, bytes: number) => void
}

/** A replay room's socket as the app uses it (`ReplayConnection`). */
export interface CloudLiveConnection {
  send(message: ReplayClientMessage): void
  presence(state: Json): void
  pointer(view: string, point: [number, number, number] | null): void
  checkpoint(seq: number, revisionId: string): void
  replace(clientSeq: number, baseSeq: number, revisionId: string): void
  tabId(): string | null
  status(): { readonly state: 'connecting' | 'open' | 'waiting' | 'closed' }
  subscribe(listener: () => void): () => void
  close(): void
}

export interface Cloud {
  /** The API's origin, for example `https://api.builder.auxx.ai`. */
  readonly apiBase: string
  /** Whether the session travels as a bearer token rather than the cookie. */
  readonly bearer: boolean
  readonly client: CloudClient
  readonly session: CloudSession
  /** The cloud document this page has open, for its `DocumentRoom` (`room/`). */
  readonly rooms: CloudRoomDocuments
  /**
   * Every document this page has open, local or cloud, for the person's `UserRoom` (agent documents
   * plan; `room/open-documents.ts`).
   */
  readonly openDocuments: CloudOpenDocuments
  /**
   * Who opens and makes documents for a remote agent in this window (agent documents plan;
   * `room/agent-opener.ts`): the app registers its handler inside the router.
   */
  readonly agentOpener: CloudAgentOpener
  /**
   * Who runs a remote agent's calls on library documents this window does not show (headless
   * document tools; `room/agent-runner.ts`): the app registers the in-app runner inside the router.
   * Absent in fakes that have none.
   */
  readonly agentRunner?: CloudAgentRunner
  /** Live design editing; absent in fakes that have none. */
  readonly liveDesign?: CloudLiveDesign
  /** Live project sheets; absent for a bearer session and in fakes that have none. */
  readonly liveProject?: CloudLiveProject
  /**
   * The desktop app's sign-in through the system browser: present only there, where the Sign in
   * dialog offers Continue in browser instead of Google and an emailed link.
   */
  readonly desktopSignIn?: CloudDesktopSignIn
}

/** How a desktop sign-in through the browser ended. */
export type CloudDesktopSignInResult =
  | { readonly status: 'signed-in' }
  /** The person cancelled in the app or in the browser, or another sign-in replaced this one. */
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string }

export interface CloudDesktopSignIn {
  /**
   * Opens the system browser on the API's sign-in and waits for it to come back (the token is
   * kept by the app's main process, never by the page).
   */
  start(): Promise<CloudDesktopSignInResult>
  /** Stops waiting; `start` resolves `cancelled`. */
  cancel(): void
}

/** A cloud document open in this page: the server's document id and the kind of its tools. */
export interface CloudRoomTarget {
  readonly documentId: string
  readonly documentKind: RoomDocumentKind
}

/**
 * Which cloud document the page has open (`room/room-documents.ts`). The app calls `open` when a
 * cloud document opens and the returned release when it closes; while one is open, the signed-in
 * person has "Allow AI agents" on and the session works by cookie, the page joins its room.
 */
export interface CloudRoomDocuments {
  open(target: CloudRoomTarget): () => void
  current(): CloudRoomTarget | null
  subscribe(listener: () => void): () => void
}

/** A document a page has open, as the user room is told. */
export interface CloudOpenDocument {
  /** The library entry's id. */
  readonly libraryId: string
  readonly kind: RoomDocumentKind
  /** The document the page's tools work on now (the design shown, the active PDF tab). */
  readonly active: boolean
}

/** A library entry as the user room needs it (`LibraryEntry`'s shape, declared here). */
export interface CloudLibraryEntry {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly trashed: boolean
  readonly cloud?: { readonly documentId: string }
  readonly modifiedAt: string | null
}

/** What a page publishes: its app, its open documents and its library (names, links, the list). */
export interface CloudOpenDocumentsSource {
  readonly app: 'design' | 'pdf' | 'estimator'
  readonly documents: readonly CloudOpenDocument[]
  readonly library: {
    listLibrary(): Promise<readonly CloudLibraryEntry[]>
    /** Another tab changed the library. */
    subscribe(listener: () => void): () => void
    /** This page changed it. */
    subscribeOwnWrites(listener: () => void): () => void
  }
  /**
   * The desktop app's files: the name of the file a library document is written to (the name only),
   * or null; absent elsewhere.
   */
  readonly files?: {
    fileNameOf(libraryId: string): string | null
    subscribe(listener: () => void): () => void
  }
}

/**
 * The documents a page has open (`room/open-documents.ts`): the design app publishes the design
 * it shows, the PDF app its PDF tabs, and releases them when they close; the most recent source
 * not released is the page's.
 */
export interface CloudOpenDocuments {
  publish(source: CloudOpenDocumentsSource): () => void
  current(): CloudOpenDocumentsSource | null
  subscribe(listener: () => void): () => void
}

/** A request of the user room to open a document for an agent. */
export interface CloudAgentOpenRequest {
  readonly document: AgentOpenDocument
  readonly prefer: AgentOpenPrefer
  /** `edit`: an edit waits for it in front (a document open behind gets a toast with Show). */
  readonly purpose: 'open' | 'edit'
  readonly promptTimeoutMs: number
  /** The MCP client's name ("Claude"), for the toast and the prompt. */
  readonly clientName: string
  /** Aborted when the room gives up (its timeout, the connection closing): the prompt goes. */
  readonly signal: AbortSignal
  /**
   * Tells the room the request is still being worked on (protocol 5), so its timeout starts again:
   * called before the prompt waits for the person.
   */
  readonly working?: () => void
}

/** A request of the user room to make a design for an agent. */
export interface CloudAgentCreateRequest {
  readonly input: AgentCreateInput
  readonly prefer: AgentOpenPrefer
  readonly promptTimeoutMs: number
  readonly clientName: string
  /** Aborted when the room gives up: nothing more is made or moved. */
  readonly signal: AbortSignal
  /** As `CloudAgentOpenRequest.working`. */
  readonly working?: () => void
}

/** The app's side of opening and making documents for an agent; a thrown error is a refusal. */
/**
 * A request of the user room to describe a set for an agent: the set named, or the set a document
 * of this page is in (`memberOf`), with its members.
 */
export interface CloudAgentSetRequest {
  readonly set: AgentSetRef | null
  readonly memberOf: UserRoomCallDocument | null
  /** Only the members of this discipline (a name, a saved value or a sheet prefix). */
  readonly discipline: string | null
  /**
   * What the device lets agents reach (A4): at `open` a local set is described only when one of
   * its members is open in this page (`openLibraryIds`); at `library` any set of the library.
   */
  readonly access: { libraryAccess: LibraryAccess; openLibraryIds: readonly string[] }
}

export interface CloudAgentOpenHandler {
  open(request: CloudAgentOpenRequest): Promise<AgentOpenResult>
  create(request: CloudAgentCreateRequest): Promise<AgentCreateResult>
  /** The set asked for and its members; `set: null` when there is none. */
  describeSet(request: CloudAgentSetRequest): Promise<AgentSetDescription>
}

/** A call of the user room for a library document this window does not show. */
export interface CloudHeadlessCall {
  readonly libraryId: string
  readonly kind: RoomDocumentKind
  readonly tool: string
  readonly input: unknown
  /** The agent session's documents with the call's own (`userRoomCallScope`). */
  readonly scope: UserRoomCallScope
  readonly client: { readonly name: string; readonly grantId: string }
}

/** The app's in-app runner as the user room uses it (`src/agent/local/runner.ts`). */
export interface CloudHeadlessHandler {
  /** The kinds it runs without opening them (known before its code loads). */
  kinds(): readonly RoomDocumentKind[]
  /** The tools of `kind`, as the registry describes them. */
  describe(kind: RoomDocumentKind): Promise<readonly CloudHeadlessTool[]>
  /** Runs one call; resolves with its `AgentResult`, never rejects. */
  run(call: CloudHeadlessCall): Promise<RoomToolResult>
}

/** A tool as `CloudHeadlessHandler.describe` lists it (the registry's `AgentToolDescription`). */
export interface CloudHeadlessTool {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly effect: 'read' | 'edit'
  readonly inputSchema: Record<string, unknown>
}

/** Where the app registers its runner; the most recent one not released is the page's. */
export interface CloudAgentRunner {
  register(handler: CloudHeadlessHandler): () => void
  current(): CloudHeadlessHandler | null
  /** Calls `listener` when the current runner changes; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

/** Where the app registers its handler; the most recent one not released is the page's. */
export interface CloudAgentOpener {
  register(handler: CloudAgentOpenHandler): () => void
  current(): CloudAgentOpenHandler | null
}

/** How a push is sent (`CloudClient.pushRevision`). */
export interface PushRevisionOptions {
  /** The live room tab the push comes from (`?liveTab=`). */
  liveTab?: string
  /** The room `seq` the pushed body holds (`?liveSeq=`); only with `liveTab`. */
  liveSeq?: number
}

/** The signed-in person (`MeResponse.user`). */
export interface CloudPerson {
  id: string
  email: string
  name: string
  image: string | null
}

/** A workspace of the signed-in person; in the full app as `OrganizationSummary`. */
export interface CloudWorkspace {
  id: string
  name: string
  slug: string
  personal: boolean
  role: OrganizationRole
  plan?: CloudWorkspacePlan
}

/** What a workspace's plan allows; the full app adds the plan (`account-types.ts`). */
export interface CloudWorkspacePlan {
  writable: boolean
}

/** A person in a workspace. */
export interface CloudWorkspaceMember {
  id: string
  userId: string
  email: string
  name: string
  image: string | null
  role: OrganizationRole
  joinedAt: string
}

/** A workspace and its people; the full app adds its invitations and plan. */
export interface CloudWorkspaceDetail {
  organization: CloudWorkspace
  members: CloudWorkspaceMember[]
}

/** The session's person and workspaces; the full app adds the rest of `MeResponse`. */
export interface CloudAccount {
  user: CloudPerson
  organizations: CloudWorkspace[]
}

/**
 * The cloud's client as the open code calls it. Everything about accounts, billing, AI and cost
 * books is added by `account-types.ts`, which only the full app has.
 */
export interface CloudClient {
  readonly apiBase: string
  organization(orgId: string): Promise<CloudWorkspaceDetail>
  /** The organization's default design template id; null: none set. */
  organizationDefaultTemplate(orgId: string): Promise<string | null>
  /** Sets (null: clears) it; a `CloudError` 403 below admin. */
  setOrganizationDefaultTemplate(orgId: string, templateId: string | null): Promise<void>
  blobDownloadUrl(orgId: string, sha256: string): Promise<{ url: string; mime: string }>
  /** `GET`s a presigned URL's bytes. */
  getBlob(url: string): Promise<Uint8Array>
}

/** An invitation as Better Auth's `get-invitation` answers it (to its recipient only). */
export interface InvitationInfo {
  id: string
  email: string
  role: OrganizationRole
  organizationId: string
  organizationName: string
  inviterEmail: string
  /** ISO 8601. */
  expiresAt: string
}

export type CloudSessionState =
  | { readonly status: 'signed-out' }
  | { readonly status: 'checking' }
  | { readonly status: 'signed-in'; readonly me: CloudAccount; readonly organizationId: string }
  /** Signed in before, but the server did not answer; `error` says why. */
  | { readonly status: 'unreachable'; readonly error: string }

export interface CloudSession {
  getState(): CloudSessionState
  subscribe(listener: () => void): () => void
  /**
   * Checks the session once per page when this browser signed in before or `force` is set;
   * otherwise stays signed out without a request. Later calls return the first check.
   */
  start(options?: { force?: boolean }): Promise<CloudSessionState>
  /** Asks `/v1/me` again (after joining or leaving an organization, or Retry). */
  refresh(): Promise<CloudSessionState>
  /** A sign-in just completed on the API (the callback URL's marker): remember it. */
  markSignedIn(): void
  signOut(): Promise<void>
  /** The organization the account menu shows checked (later phases: where cloud documents go). */
  setOrganization(id: string): void
}

/**
 * Where a cloud working copy stands, as the app bar says it: `synced` Saved to cloud; `pending`
 * changes waiting for a push (`syncing` while one runs); `offline` no connection, pushed on
 * reconnect; `signed-out` pushed after signing in; `conflict` someone else saved (or the document
 * went to Trash): saving pauses as for another tab; `read-only` a viewer's copy, never saved;
 * `removed` no longer a member: saving stops; `storage-full` the workspace's cloud storage is full
 * (`413 quota_exceeded`): editing goes on in the working copy, pushed again once space is freed or
 * periodically; `failed` the server refused for another reason (retried).
 */
export type CloudSyncState =
  | 'synced'
  | 'pending'
  | 'syncing'
  | 'offline'
  | 'signed-out'
  | 'conflict'
  | 'read-only'
  | 'removed'
  | 'storage-full'
  | 'failed'

/** A cloud project's team member (`CloudDocuments.projectTeam`; `CloudTeamAccount` in `src/project-records/team.ts`). */
export interface CloudTeamAccount {
  userId: string
  name: string
  email: string
  jobRole?: string | null
  /**
   * Their role on the project in words ("Editor", or their workspace role's "Member" when the
   * project gives none), as `projectTeam` lists it for the project's Home; absent elsewhere.
   */
  role?: string
}

/** A row of a project body's team (`ProjectTeamMember` in `src/project-records/team.ts`). */
export interface CloudTeamRow {
  id: string
  name: string
  email?: string
  userId?: string
  jobRole?: string
}

export interface CloudDocumentStatus {
  readonly state: CloudSyncState
  readonly orgId: string
  /** The organization's name, empty when this browser no longer knows it. */
  readonly organizationName: string
  /** The cloud document's id (not the working copy's). */
  readonly documentId: string
  /**
   * The person's role on the document (its project's, else the organization's; a Reviewer reads as
   * `viewer`); null when signed out or no longer a member.
   */
  readonly role: OrganizationRole | null
  /**
   * The person is a Reviewer on the document's home project: view only but for the markups,
   * comments and statuses of a PDF or the project's sheets.
   */
  readonly reviewer?: true
  /**
   * Why the person's role cannot change a document of this kind, where the library knows its kind
   * (an Estimator's design, PA13, `mayWriteDocument`): view only from the start. Absent otherwise.
   */
  readonly kindReadOnly?: string
  /** The last revision the server confirmed for this working copy. */
  readonly revision: number
  /** What to tell the person (conflict, read-only, removed, failed). */
  readonly message?: string
  /** A `conflict` because the document is in the organization's Trash. */
  readonly trashed?: boolean
  /**
   * The workspace is read-only (its plan lapsed): view only for every member, whatever their role;
   * `message` says why.
   */
  readonly workspaceReadOnly?: boolean
}

/** What a shown document lends the sync step (`CloudDocuments.show`). */
export interface CloudShownControls {
  /** Stops saving with `message`, exactly as another tab's save does (Reload or Download). */
  pause(message: string): void
  /**
   * The document as the app holds it now, unsaved edits included, as the library stores it (a
   * design; a PDF document serialized): Save a copy of mine takes it. Absent: the working copy.
   */
  current?(): unknown
  /**
   * The working copy was replaced from the server by the person's own action elsewhere (Restore in
   * the Library's version history): read it again. Absent: the app does not follow.
   */
  reloaded?(): void
}

/** One organization of the signed-in person with its folders and documents, as the library lists it. */
export interface CloudOrganizationListing {
  readonly organization: CloudWorkspace
  readonly state: 'loading' | 'ready' | 'error'
  readonly error?: string
  readonly folders: readonly CloudFolder[]
  /** Trash included (`trashedAt`). */
  readonly documents: readonly CloudDocument[]
}

/** A document of the local library as an action names it. */
export interface LocalDocumentRef {
  readonly id: string
  readonly kind: CloudDocumentKind
}

/**
 * Cloud documents for the apps: the organizations in the library dialog, the commands on them, and
 * the sync step's status of a shown working copy. The web entry hands the platform its factory
 * (`Platform.cloudDocuments`); the apps reach it only through these declarations, so the Shopify
 * embed loads none of it. Actions reject with an `Error` whose message is for the person.
 */
/** An agent's bursts a cloud document took while no window had it open. */
/** A kept revision with who wrote it (HL-8's version history), for `src/ui` through the platform. */
export type CloudRevisionMeta = RevisionMeta

export interface AgentChangesWhileClosed {
  /** Newest first. */
  bursts: AgentBurst[]
  /** The revision before the first of them (Restore to before). */
  restoreTo: number
  /** The document's latest revision. */
  revision: number
}

/** A move between workspaces still copying files (`moveProjectToWorkspace`). */
export interface MoveProjectProgress {
  copiedFiles: number
  remainingFiles: number
}

/** What `moveProjectToWorkspace` moved: the project first, and the homes left in the Trash. */
export interface MoveProjectResult {
  documentIds: readonly string[]
  leftInTrash: readonly string[]
}

/** Why a pass stopped; `files`: it ran, and some files are `absent` or `failed` (retried). */
export type SheetSyncStop =
  | 'offline'
  | 'signed-out'
  | 'refused'
  | 'storage-full'
  | 'failed'
  | 'files'

/** A project's sheet sync as the card row and the chip show it (PW13). A new object per change. */
export interface SheetSyncProgress {
  /** `pushing`: records are going up, or held back until `pushing` sheets may go again. */
  phase: 'checking' | 'uploading' | 'pushing' | 'done' | 'stopped'
  /** Set while `phase` is `stopped`. */
  stopped: SheetSyncStop | null
  /** Files the project holds of those wanted: "Uploading sheets, `done` of `total`". */
  done: number
  total: number
  failed: readonly { sha256: string; error: string }[]
  absent: readonly string[]
  /** Sheets over the record limit, which stay local (PW6). */
  tooLarge: readonly { sheetId: string; localRevision: string; bytes: number | null }[]
  /** Sheets ready to go up once these files are held. */
  waiting: readonly { sheetId: string; files: string[] }[]
  /** Sheets whose records have yet to go up. */
  pushing: number
  /** Sheets that differ here and may not go up now: a viewer's or a lapsed workspace's (PW17). */
  localOnly: readonly string[]
  /**
   * Sheets that differ here and in the cloud, by content: neither copy was touched, and each stays
   * listed until the conflict is resolved (`resolveSheetConflict`). `untracked`: this device has no entry for it.
   */
  conflicts: readonly {
    sheetId: string
    reason: 'both-changed' | 'untracked'
    localRevision: string | null
    cloudRevision: number
    cloudDeleted: boolean
  }[]
  /** The reason of a `failed` stop. */
  error: string | null
}

export interface CloudDocuments {
  subscribe(listener: () => void): () => void
  /**
   * Project `id`'s sheet sync, or null: not linked, or no run yet. Apart from `subscribe`, so a row
   * of progress re-renders nothing else.
   */
  sheetSyncProgress?(id: string): SheetSyncProgress | null
  subscribeSheetSync?(listener: () => void): () => void
  /** Works on project `id`'s sheets now, rather than at the next retry (Fix…, PW13). */
  retrySheetSync?(id: string): void
  /** The signed-in person's organizations as last listed; empty when signed out. */
  organizations(): readonly CloudOrganizationListing[]
  /**
   * Nobody is signed in (not while the session is checked or the API is unreachable): cloud
   * working copies are hidden from the Recent lists and closed when shown.
   */
  signedOut(): boolean
  /** Lists the organizations' documents again (one, or all). */
  refresh(orgId?: string): Promise<void>
  /** The working copy of cloud document `documentId` in this browser's library, or null. */
  localId(documentId: string): string | null

  /** Registers working copy `id` as shown (its status, pauses); returns the unregister. */
  show(id: string, controls: CloudShownControls): () => void
  /** The sync status of library entry `id`, or null when it is a local document. */
  status(id: string): CloudDocumentStatus | null
  /**
   * Whether organization role `role` writes a document of `kind` (`mayWriteDocument`: an
   * Estimator PDFs, estimates, cost books and projects, PA13); without `kind` (folders, a choice of
   * documents), members and above. Absent: members and above write everything.
   */
  mayWrite?(role: OrganizationRole, kind?: string): boolean
  /**
   * The cloud, for its client's organization default design template: read by every member, set by
   * admins and owners (`setOrganizationDefaultTemplate` rejects below). Absent: a host without it
   * (no default).
   */
  readonly cloud?: {
    readonly client: Pick<
      CloudClient,
      'organizationDefaultTemplate' | 'setOrganizationDefaultTemplate'
    >
  }
  /**
   * The Team of project `libraryId` (it replaced People and roles) in a dialog of its own, where no
   * shell's settings dialog listens: a React component the app renders as `<ProjectPeople libraryId
   * onClose />` (typed structurally so this file names no React).
   */
  readonly ProjectPeople?: (props: { libraryId: string; onClose: () => void }) => unknown
  /**
   * The same as a page (`<ProjectPeoplePage libraryId … />`): the cloud part of Project › Team of
   * the one settings dialog (`ProjectTeamPage`'s `cloudTeam`). `unlinked` are the project body's
   * rows not linked to an account ("Not in the organization"), `onRemoveUnlinked` removes one;
   * `onTeam` is told the team after each read when the person may edit the project, so the body's
   * rows are kept in step (`teamFromCloud`).
   */
  readonly ProjectPeoplePage?: (props: {
    libraryId: string
    unlinked?: readonly CloudTeamRow[]
    onRemoveUnlinked?: (id: string) => void
    onTeam?: (members: CloudTeamAccount[]) => void
  }) => unknown
  /**
   * The plan banners (trial ending, grace, read-only) of workspaces `orgIds`, a React component the
   * shell renders under the app bar as `<PlanBanners orgIds />`.
   */
  readonly PlanBanners?: (props: { orgIds: readonly string[] }) => unknown
  /**
   * The team of cloud project `libraryId`: the people on its team (not every workspace member) with
   * their names, emails and job roles, and whether the person may edit the project (and so keep its
   * body's rows in step); null for a project that is not in the cloud.
   */
  projectTeam?(libraryId: string): Promise<{
    members: CloudTeamAccount[]
    canEdit: boolean
    /** The person's own project role (WB11). */
    role?: 'admin' | 'editor' | 'reviewer' | 'viewer'
  } | null>
  /**
   * The members of the signed-in person's workspaces, a list per workspace (its shown name; the
   * personal workspace as Personal), for the add row of a local project's Team: a person picked
   * there keeps the account's `userId` and email, so the row links once the project moves to that
   * workspace. A workspace that cannot be read is left out; empty when signed out.
   */
  workspacePeople?(): Promise<readonly { workspace: string; members: CloudTeamAccount[] }[]>
  /** Reload theirs: the server's latest revision replaces the working copy (after a conflict). */
  reloadLatest(id: string): Promise<boolean>
  /** Save a copy of mine: the shown version as a new document of the same organization. */
  saveMineAsCopy(id: string): Promise<LocalDocumentRef>
  /**
   * Deletes working copy `id` from this browser (its cloud document went to Trash, so it has
   * nothing left to sync with). The app closes the document first, discarding its unsaved edits.
   */
  discardWorkingCopy(id: string): Promise<void>

  /** Downloads the latest revision and its files into the library; returns the working copy. */
  open(orgId: string, documentId: string): Promise<LocalDocumentRef>
  /**
   * What agents changed in working copy `id`'s cloud document while no window had it open, since
   * the revision this browser had before it was last opened, or null when none did.
   */
  agentChangesWhileClosed?(id: string): Promise<AgentChangesWhileClosed | null>
  /**
   * Restore to before: a new revision with the body of `revision` (the one before an agent's
   * edits), then the working copy reloaded from it.
   */
  restoreBeforeAgent?(id: string, revision: number): Promise<void>
  /**
   * The per-line history entries (ES-5) of working copy `id`'s cloud document, everyone's: the
   * members' pushed with their revisions (headless follow-up C) and agents' headless edits, oldest
   * first; empty for a local document. The Estimator shows them with this browser's history store,
   * each entry once.
   */
  lineHistory?(id: string): Promise<unknown[]>
  /**
   * The Library's version history of cloud document `documentId`: its kept revisions, newest first,
   * the person's and the agents', with who wrote each. Viewers too.
   */
  versionHistory?(orgId: string, documentId: string): Promise<RevisionMeta[]>
  /**
   * Restore from the version history (members): a new revision with the body of `revision`, then
   * this browser's working copy, if it has one, reloaded from it.
   */
  restoreVersion?(orgId: string, documentId: string, revision: number): Promise<void>
  /**
   * Open read only from the version history (follow-ups after #661): revision `revision` of a cloud
   * design, PDF, estimate or cost book as a local copy linked to nothing ("Name (revision 3)"),
   * with its files, opened view only (`readOnlyCopy`) by its app's own view-only mode. Viewers too.
   */
  openRevisionReadOnly?(
    orgId: string,
    documentId: string,
    revision: number,
  ): Promise<LocalDocumentRef>
  /** Why library document `id` opens view only (a revision opened read only), or null. */
  readOnlyCopy?(id: string): string | null
  rename(orgId: string, documentId: string, name: string): Promise<void>
  moveToFolder(
    orgId: string,
    documentIds: readonly string[],
    folderId: string | null,
  ): Promise<void>
  createFolder(orgId: string, name: string): Promise<CloudFolder>
  renameFolder(orgId: string, folderId: string, name: string): Promise<void>
  deleteFolder(orgId: string, folderId: string): Promise<void>
  trash(orgId: string, documentId: string): Promise<void>
  restore(orgId: string, documentId: string): Promise<void>
  /** Deletes a document in Trash for good (admins and owners), and its working copy here. */
  permanentlyDelete(orgId: string, documentId: string): Promise<void>
  /**
   * Move to organization: the local document becomes the working copy of a new cloud document. A
   * local set with members on this device is refused (`SET_MEMBERS_ON_DEVICE_ERROR`, owner decision
   * 5) unless `members: 'move'` moves them with it (Move members to organization). A detail board
   * whose clips show PDFs that are only on this device is refused (`BOARD_SOURCES_ON_DEVICE_ERROR`,
   * BA14) unless `sources` says to move them along (`'move'`) or to leave them here (`'skip'`); a
   * board moving with its project never asks.
   */
  moveToOrganization(
    local: LocalDocumentRef,
    orgId: string,
    options?: { members?: 'move'; sources?: 'move' | 'skip' },
  ): Promise<void>
  /**
   * Move to another workspace: cloud project `projectId` and the documents it is the home of move
   * from workspace `fromOrgId` to `toOrgId` on the server with their ids (admins and owners of
   * both); its team is cleared, homes in Trash stay behind. The route is called until the files are
   * copied (`onProgress` after each batch); then this device's working copies of the moved
   * documents are relinked to `toOrgId`. A refusal is the server's `CloudError` as it is, so its
   * `code` and `body.workspace` ('source' or 'target') can be read: `forbidden` (403), `not_found`
   * (404), `same_workspace` (400), `read_only` (403, PP15), `quota_exceeded` (413, PP27). Absent:
   * the cloud has no such route.
   */
  moveProjectToWorkspace?(
    projectId: string,
    fromOrgId: string,
    toOrgId: string,
    options?: { onProgress?: (progress: MoveProjectProgress) => void },
  ): Promise<MoveProjectResult>
  /**
   * Move to another workspace for one document: cloud document `documentId`, homed in no project,
   * moves from workspace `fromOrgId` to `toOrgId` on the server with its id and history (the route
   * is called until its files are copied, `onProgress` after each batch); then this device's
   * working copy is relinked to `toOrgId`. A refusal is the server's `CloudError` as it is:
   * `forbidden` (403, with `body.workspace`), `not_found` (404), `same_workspace` (400),
   * `in_project` (409: it moves with its project), `read_only` (403), `quota_exceeded` (413).
   * Absent: the cloud has no such route.
   */
  moveDocumentToWorkspace?(
    documentId: string,
    fromOrgId: string,
    toOrgId: string,
    options?: { onProgress?: (progress: MoveProjectProgress) => void },
  ): Promise<void>
  /**
   * Sends cloud project `id`'s home list (a library id of its working copy) to the server now (Fix…
   * L9) rather than on its next save; false when the project is not in the cloud or a home cannot
   * be named yet. Absent: the list goes with the next save.
   */
  pushProjectHomes?(id: string): Promise<boolean>
  /** Save a copy to organization: a copy of the local document, which stays local. */
  saveCopyToOrganization(local: LocalDocumentRef, orgId: string): Promise<void>
  /** Download: the cloud document as an `.auxx` file (no cloud ids in it). */
  download(orgId: string, documentId: string): Promise<void>
  /** Make local copy: a local document, linked to nothing, copied from the cloud document. */
  makeLocalCopy(orgId: string, documentId: string): Promise<LocalDocumentRef>
  usage(orgId: string): Promise<StorageUsageResponse>
  /**
   * Delete old versions of cloud document `documentId`: every revision but the newest, from the
   * version history. Absent: the server or fake has no such route.
   */
  deleteOldVersions?(orgId: string, documentId: string): Promise<FreeSpaceResponse>
}

/** A document another window of the desktop app has open (document windows). */
export interface CloudOtherWindowDocument {
  readonly libraryId: string
  /** The cloud document it is the working copy of, or null. */
  readonly cloudId: string | null
  readonly kind: string
  readonly name: string
  /** The name of its file (never the folder), when it has one. */
  readonly fileName?: string
}

/**
 * The desktop app's user room host: the main process elects one window to join the person's user
 * room for agents and run the in-app runner; the others join for preferences only. The host reports
 * the other windows' open documents beside its own and forwards the calls for them to their
 * windows. Absent (the web, the embed): every page joins. Calls and results are the user room
 * protocol's plain data.
 */
export interface CloudUserRoomHost {
  /** Offers this page as host; `listener` hears whether it hosts, now and on every hand-over. */
  candidate(listener: (host: boolean) => void): () => void
  /** The other windows' open documents, named from the library (for the host). */
  others(): readonly CloudOtherWindowDocument[]
  subscribeOthers(listener: () => void): () => void
  /** Runs `call` in the window holding `libraryId`: its result, or null when none other does. */
  forward(libraryId: string, call: unknown): Promise<unknown>
  /** Answers the calls the host forwards to this page, until the returned stop is called. */
  serve(run: (call: unknown) => Promise<unknown>): () => void
  /** The host's remote clients (the "Agent connected" chip in every window). */
  setClients(names: readonly string[]): void
  onClients(listener: (names: readonly string[]) => void): () => void
}
