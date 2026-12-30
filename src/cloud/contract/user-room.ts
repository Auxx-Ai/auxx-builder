import { z } from 'zod'
import { cloudDocumentKindSchema } from './documents'
import { roomDocumentKindSchema, roomToolResultSchema, roomToolSchema } from './room'

/**
 * The `UserRoom` WebSocket protocol: every tab and the desktop app of a signed-in person with AI
 * agents allowed joins the person's one `UserRoom` (a Durable Object keyed by user id) and says
 * which device it is, which documents it has open and how far the device lets agents reach. The
 * remote MCP server lists the person's documents from it and routes a call by the document it names
 * (its address, `documentAddress`), to the tab that has the document open. `DocumentRoom`
 * (`./room.ts`) stays beside it for a cloud document's own traffic; a call goes to the user room
 * first and falls back to the document room.
 *
 * `GET /v1/user-room` as a WebSocket (session cookie, or `?ticket=` from
 * `POST /v1/user-room-ticket` where the session is a bearer token). One JSON text frame per
 * message; the text frame `ping` is answered `pong` without waking the room.
 *
 * 1. The room sends `welcome` with the connection's id.
 * 2. The tab sends `hello`: its device (`device`), the app it shows, the device's switch level
 *    (`libraryAccess`), its open documents, the device's library when the level is `library`, the
 *    tools of its active document's kind and whether it has focus.
 * 3. The tab sends `documents` whenever its open documents, the active one, its tools, the level or
 *    the library change, and `focus` whenever it gains focus.
 * 4. The room sends `call` naming the document (`document`) and the agent session's documents
 *    (`scope`); the tab runs it within that scope (`AgentCallScope`) and answers `result`. Calls
 *    for a document go to the most recently focused connection that has it open (for a read of a
 *    cloud document no tab has open, a connection whose tool reads it by `documentId`); a call not
 *    answered within the timeout is refused with `cancel`.
 * 5. The room sends `open` to open a document for the agent in this window: as a background tab
 *    where the window shows that kind (`prefer: 'background'`), else behind a one-line prompt whose
 *    click opens a new window (`prompt`), or, in the desktop app's one window (`window`), as a
 *    background PDF tab, in place where nothing is shown, else after a prompt. `create` (A9) makes
 *    a design with `saveAgentNewDesign`, moves it to the organization when asked, then opens it the
 *    same way. The tab answers either with `result` whose value is `AgentOpenResult` or
 *    `AgentCreateResult`; its documents report (`documents`) goes first when the document is now
 *    open here.
 * 6. The room sends `describe-set`: the set it names (or the set a document of this page is in,
 *    `memberOf`), read from this device's library (a cloud set as its working copy), its members
 *    with their library ids, cloud links, kinds, names, disciplines (A11) and drawing index status,
 *    optionally only those of one discipline. A local set is described at Whole library, or at Open
 *    documents when one of its members is open here. The tab answers `result` whose value is
 *    `AgentSetDescription`.
 * 7. Turning the device's switch to Off, the tab sends `leave` and closes: the room keeps the
 *    device as "agents off" so the agent is told why it cannot reach it.
 * 8. Headless: at Whole library a tab reports the kinds it runs without opening them (`headless`,
 *    its in-app runner); a call for a closed library document of such a kind goes to that tab as an
 *    ordinary `call`, which runs it in the runner beside what it shows. The room asks once per
 *    connection and kind for those kinds' tools (`describe-headless`; the tab answers `result`
 *    whose value is `{ tools }`), since they are not the tools of its active document. Both are
 *    additions a tab or room without them ignores, so the version stays 5.
 */

/**
 * Raised when a message changes incompatibly; the room closes a tab speaking another version. 2:
 * `call` carries `scope`, and `document.libraryId` may be null. 3: `open` and `create`. 4:
 * `describe-set`; `create` names a set (`set`) instead of `setId`; open documents and library
 * entries may carry their file's name (`fileName`, the desktop app's files). 5 (review fixes):
 * `working` from the tab restarts an `open` or `create` timeout after consent and before the
 * prompt; reports over `USER_ROOM_MAX_REPORT_BYTES` are refused; a second `hello` naming another
 * device is refused. 6: `preferences.sync`, `preferences.rows`, `preference.set` and
 * `preference.ack`; a connection may stay without `hello` (the device's agent switch Off) for
 * preferences only.
 */
export const USER_ROOM_PROTOCOL_VERSION = 6

/** Close code for a tab that sent an unsupported protocol version (as `ROOM_CLOSE_UNSUPPORTED`). */
export const USER_ROOM_CLOSE_UNSUPPORTED = 4000

/** A device id: random, per browser profile or desktop install (no `:`, so addresses split). */
export const deviceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)

export const deviceSchema = z.object({
  id: deviceIdSchema,
  /** "MacBook · Chrome", "Desktop app · Windows". */
  name: z.string().trim().min(1).max(100),
})

export type AgentDevice = z.infer<typeof deviceSchema>

/**
 * The app a connection shows: the design app, the PDF app, the Estimator (estimates, cost books
 * and guides; follow-ups after #661: before them it reported itself as `design`, which a room still
 * takes from an older tab) or the desktop app's one window.
 */
export const userRoomAppSchema = z.enum(['design', 'pdf', 'estimator', 'desktop'])

export type UserRoomApp = z.infer<typeof userRoomAppSchema>

/**
 * The app a tab reports to a room that takes `apps` (its `welcome`; absent: an older room): an
 * Estimator reports itself as `design` to a room that does not know `estimator`, as before the
 * follow-ups after #661 (the web app may deploy before the Worker).
 */
export function userRoomAppFor(app: UserRoomApp, apps: readonly string[] | undefined): UserRoomApp {
  return app === 'estimator' && !apps?.includes('estimator') ? 'design' : app
}

/**
 * How far a device lets remote agents reach (Settings › AI agents, A4): its open documents, or
 * its whole library. Off is not a level a connection reports: an Off device leaves the room.
 */
export const libraryAccessSchema = z.enum(['open', 'library'])

export type LibraryAccess = z.infer<typeof libraryAccessSchema>

/** The device switch as the person sets it: Off, Open documents, Whole library on this device. */
export type DeviceAgentLevel = 'off' | LibraryAccess

const libraryIdSchema = z.string().min(1).max(200)

/** A document a tab has open. */
export const userRoomOpenDocumentSchema = z.object({
  /** The library entry's id on the device. */
  libraryId: libraryIdSchema,
  /** The cloud document it is the working copy of, or null for a local document. */
  cloudId: z.string().min(1).max(200).nullable(),
  kind: roomDocumentKindSchema,
  name: z.string().max(300),
  /** The document the tab's tools work on (the design shown, the active PDF tab). */
  active: z.boolean(),
  /**
   * The desktop app: the name of the file the document is written to (`S-201.pdf`, `Block 6.auxx`;
   * the name only, never the folder). Absent elsewhere and for a document with no file yet.
   */
  fileName: z.string().min(1).max(300).optional(),
})

export type UserRoomOpenDocument = z.infer<typeof userRoomOpenDocumentSchema>

/** A document of the device's library (sent only with `libraryAccess: 'library'`). */
export const userRoomLibraryEntrySchema = z.object({
  libraryId: libraryIdSchema,
  cloudId: z.string().min(1).max(200).nullable(),
  kind: cloudDocumentKindSchema,
  name: z.string().max(300),
  /** ISO 8601, or null. */
  modifiedAt: z.string().max(40).nullable(),
  /** The desktop app: its file's name, as `userRoomOpenDocumentSchema.fileName`. */
  fileName: z.string().min(1).max(300).optional(),
})

export type UserRoomLibraryEntry = z.infer<typeof userRoomLibraryEntrySchema>

/** At most this many library entries in one report (the most recently modified are kept). */
export const USER_ROOM_LIBRARY_CAP = 2000

/** At most this many tools in one report (the document rooms' cap). */
export const USER_ROOM_TOOLS_CAP = 1000

/**
 * The largest `hello` or `documents` frame, in bytes of its JSON text: well under the 1 MiB a
 * Durable Object WebSocket message may carry and the 2 MB of one SQLite value, since the room saves
 * the library and the tools as one value each. A tab trims its library to fit
 * (`fitUserRoomReport`); the room refuses a larger report and keeps the previous one.
 */
export const USER_ROOM_MAX_REPORT_BYTES = 768 * 1024

const openDocumentsSchema = z.array(userRoomOpenDocumentSchema).max(100)
const librarySchema = z.array(userRoomLibraryEntrySchema).max(USER_ROOM_LIBRARY_CAP).nullable()
const toolsSchema = z.array(roomToolSchema).max(USER_ROOM_TOOLS_CAP)

const documentsFields = {
  libraryAccess: libraryAccessSchema,
  openDocuments: openDocumentsSchema,
  /** The device's library outside Trash, or null below `libraryAccess: 'library'`. */
  library: librarySchema,
  /** The tools of the active document's kind (and those for any document). */
  tools: toolsSchema,
  /**
   * The kinds this tab runs without opening them at Whole library (its in-app runner); absent: none
   * (an older tab, or a level below Whole library).
   */
  headless: z.array(roomDocumentKindSchema).max(8).optional(),
}

// Preferences (the shapes of `src/shell/preferences/sync.ts`).

/** A preference id: `selection.modifiers` (the registry's ids, and a newer release's). */
export const preferenceIdSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,99}$/)

/** The largest preference entry the room keeps, in bytes of its JSON text. */
export const PREFERENCE_MAX_ENTRY_BYTES = 64 * 1024

/** At most this many preferences in one account (the registry has about twenty). */
export const PREFERENCE_MAX_ROWS = 500

/**
 * The `since` a tab asks with on every connect: every row. A reset deletes its row (so a row
 * missing from the answer is a reset the tab may have missed) and devices' clocks differ (a write
 * kept offline may carry an older time than one the tab has seen), so a catch-up from the newest
 * time the tab knows could miss both; the rows are few.
 */
export const PREFERENCES_FULL_SYNC = 0

/**
 * A saved value without its time: `{ value }`, or `{ perApp }` once a linked row is split (UP8).
 * Values are the registry's to validate, opaque here.
 */
export const preferenceEntrySchema = z.union([
  z.strictObject({ perApp: z.record(z.string().max(20), z.unknown()) }),
  z
    .strictObject({ value: z.unknown() })
    .refine((entry) => Object.hasOwn(entry, 'value'), 'An entry has a value.'),
])

/** `preference.set` (`PreferenceSetMessage`): a write, or with `entry: null` a reset, at `updatedAt`. */
export const preferenceSetMessageSchema = z
  .object({
    type: z.literal('preference.set'),
    id: preferenceIdSchema,
    entry: preferenceEntrySchema.nullable(),
    /** Milliseconds since the epoch, on the device that wrote it. */
    updatedAt: z.number().int().nonnegative(),
  })
  .refine(
    (message) =>
      message.entry === null ||
      new TextEncoder().encode(JSON.stringify(message.entry)).length <= PREFERENCE_MAX_ENTRY_BYTES,
    `A preference is at most ${PREFERENCE_MAX_ENTRY_BYTES} bytes.`,
  )

export type UserRoomPreferenceSet = z.infer<typeof preferenceSetMessageSchema>

/** Messages from a tab to the user room. */
export const userTabMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocol: z.number().int(),
    device: deviceSchema,
    app: userRoomAppSchema,
    ...documentsFields,
    focused: z.boolean(),
  }),
  z.object({ type: z.literal('documents'), app: userRoomAppSchema, ...documentsFields }),
  z.object({ type: z.literal('focus') }),
  z.object({ type: z.literal('result'), callId: z.string(), result: roomToolResultSchema }),
  /**
   * An `open` or `create` is still being worked on (protocol 5): consent was given, or the prompt
   * is about to wait for the person. The room starts its timeout for it again, up to
   * `AGENT_OPEN_MAX_WAIT_MS` in all.
   */
  z.object({ type: z.literal('working'), callId: z.string() }),
  /** The device's switch went Off: remembered as "agents off", then the tab closes. */
  z.object({ type: z.literal('leave'), reason: z.literal('agents-off') }),
  /** Protocol 6: the account's preferences newer than `since` (ms), answered `preferences.rows`. */
  z.object({ type: z.literal('preferences.sync'), since: z.number().int().nonnegative() }),
  /** Protocol 6: a preference written or reset on this device. */
  preferenceSetMessageSchema,
])

export type UserTabMessage = z.infer<typeof userTabMessageSchema>

/** The UTF-8 size of a message's JSON text. */
export function frameBytes(message: unknown): number {
  return new TextEncoder().encode(JSON.stringify(message)).length
}

/**
 * A report's fields fitted to the room's limits: the library cut to `USER_ROOM_LIBRARY_CAP`
 * entries, the most recently modified first, then shortened until the frame (with `extra`, the
 * rest of the message) is at most `maxBytes`. `libraryTrimmed` says whether entries were left out;
 * a closed document left out is not reachable through Whole library until the library shrinks.
 */
export function fitUserRoomReport<T extends { library: readonly UserRoomLibraryEntry[] | null }>(
  fields: T,
  extra: Record<string, unknown> = {},
  maxBytes = USER_ROOM_MAX_REPORT_BYTES,
): { fields: T; libraryTrimmed: boolean } {
  if (!fields.library) return { fields, libraryTrimmed: false }
  let library = fields.library
  let trimmed = false
  if (library.length > USER_ROOM_LIBRARY_CAP) {
    library = [...library]
      .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
      .slice(0, USER_ROOM_LIBRARY_CAP)
    trimmed = true
  }
  const size = (entries: readonly UserRoomLibraryEntry[]) =>
    frameBytes({ ...extra, ...fields, library: entries })
  if (size(library) > maxBytes) {
    if (!trimmed)
      library = [...library].sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
    trimmed = true
    // The longest prefix that fits, by bisection: a few serializations, not one per entry.
    let low = 0
    let high = library.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (size(library.slice(0, middle)) <= maxBytes) low = middle
      else high = middle - 1
    }
    library = library.slice(0, low)
  }
  return { fields: trimmed ? { ...fields, library } : fields, libraryTrimmed: trimmed }
}

/**
 * The document a relayed call is for, as the tab knows it: its library id when the room knows it
 * (open in that tab, or in its Whole library listing), else null for a cloud document read by
 * cloud id through the tab's background reader (A7).
 */
export const userRoomCallDocumentSchema = z.object({
  libraryId: libraryIdSchema.nullable(),
  cloudId: z.string().nullable(),
})

export type UserRoomCallDocument = z.infer<typeof userRoomCallDocumentSchema>

/** At most this many session documents (owner decision 4 of October 15). */
export const SESSION_DOCUMENT_CAP = 12

/**
 * What a relayed call may reach: the agent session's documents, the cloud ones by cloud id and the
 * local ones of the device the call runs on by library id.
 */
export const userRoomCallScopeSchema = z.object({
  cloudDocumentIds: z.array(z.string().min(1).max(200)).max(100),
  localDocumentIds: z.array(libraryIdSchema).max(100),
})

export type UserRoomCallScope = z.infer<typeof userRoomCallScopeSchema>

/**
 * How long the one-line prompt "Claude wants to open … · Open in new window" waits for a click
 * (A8). The room's own timeout for the request is a little longer, so the tab answers `timeout`.
 */
export const AGENT_OPEN_PROMPT_TIMEOUT_MS = 45_000

/**
 * The room's timeout for an `open` or `create` request: the prompt's and a margin. It covers the
 * consent question first; each `working` from the tab (after consent, before the prompt) starts it
 * again, so consent and a download do not eat into the prompt's wait.
 */
export const AGENT_OPEN_REQUEST_TIMEOUT_MS = AGENT_OPEN_PROMPT_TIMEOUT_MS + 10_000

/** However often the tab says `working`, the room gives up on an `open` or `create` after this. */
export const AGENT_OPEN_MAX_WAIT_MS = 5 * 60_000

/**
 * How the window that gets an `open` should show the document (chosen by the room, A8):
 * `background` a window of the document's app (a new tab behind the current one, a toast with
 * Show); `prompt` a window of the other app (a one-line prompt; its click opens a new window);
 * `window` the desktop app's one window: a background tab where it shows the PDF app, in place
 * where it shows nothing, else a prompt whose click switches it (never switched without asking).
 */
export const agentOpenPreferSchema = z.enum(['background', 'prompt', 'window'])

export type AgentOpenPrefer = z.infer<typeof agentOpenPreferSchema>

/** The kinds an agent can have opened in a tab. */
export const agentOpenKindSchema = z.enum(['design', 'pdf'])

export type AgentOpenKind = z.infer<typeof agentOpenKindSchema>

/** A document to open for the agent: by library id on this device, or by cloud id. */
export const agentOpenDocumentSchema = z.object({
  libraryId: libraryIdSchema.nullable(),
  cloudId: z.string().min(1).max(200).nullable(),
  /** The organization of a cloud document (its working copy is opened). */
  orgId: z.string().min(1).max(200).nullable(),
  kind: agentOpenKindSchema,
  name: z.string().max(300),
})

export type AgentOpenDocument = z.infer<typeof agentOpenDocumentSchema>

/**
 * A set as the room names it to a tab: by its library id on that device (a local set), or by cloud
 * id with its organization (the tab reads its working copy).
 */
export const agentSetRefSchema = z.object({
  libraryId: libraryIdSchema.nullable(),
  cloudId: z.string().min(1).max(200).nullable(),
  orgId: z.string().min(1).max(200).nullable(),
})

export type AgentSetRef = z.infer<typeof agentSetRefSchema>

/** What `create` makes (A9): only designs, added to `set` when one is named. */
export const agentCreateInputSchema = z.object({
  kind: z.literal('design'),
  name: z.string().trim().min(1).max(200),
  /**
   * A shape layout (`custom`, `rectangle`, `l-shape`), a design template's id or exact name;
   * absent: the default template.
   */
  template: z.string().trim().min(1).max(200).optional(),
  place: z.enum(['local', 'organization']),
  /** The organization to move it to with `place: 'organization'`. */
  orgId: z.string().min(1).max(200).nullable(),
  /** A folder of the organization (`organization`) or of the library (`local`). */
  folderId: z.string().min(1).max(200).nullable(),
  /** The set the new design joins (owner decision 5: an organization set only in `organization`). */
  set: agentSetRefSchema.nullable(),
})

export type AgentCreateInput = z.infer<typeof agentCreateInputSchema>

/**
 * How an `open` ended: in a background tab, in this window (it showed no document of that kind),
 * in a new window (the prompt's click, or the desktop app), already open here, or not, because the
 * person dismissed the prompt or did not answer it in time.
 */
export const agentOpenOutcomeSchema = z.enum([
  'background',
  'here',
  'window',
  'already-open',
  'dismissed',
  'timeout',
])

export type AgentOpenOutcome = z.infer<typeof agentOpenOutcomeSchema>

/** `result.value` of an `open`. */
export const agentOpenResultSchema = z.object({
  outcome: agentOpenOutcomeSchema,
  /** The document's library id on this device (a cloud document's working copy). */
  libraryId: libraryIdSchema.nullable(),
})

export type AgentOpenResult = z.infer<typeof agentOpenResultSchema>

/** `result.value` of a `create`: the new design, and how its opening ended. */
export const agentCreateResultSchema = z.object({
  libraryId: libraryIdSchema,
  /** Its cloud id after the move to the organization; null for a local design. */
  cloudId: z.string().min(1).max(200).nullable(),
  name: z.string().max(300),
  outcome: agentOpenOutcomeSchema,
  /** It joined the set the request named. */
  addedToSet: z.boolean().optional(),
})

export type AgentCreateResult = z.infer<typeof agentCreateResultSchema>

/** A set member as `describe-set` answers it. */
export const agentSetMemberSchema = z.object({
  libraryId: libraryIdSchema,
  /** The cloud document it is the working copy of here; null: a local document (or not found). */
  cloudId: z.string().min(1).max(200).nullable(),
  /** `board`: a detail board, reached by the board tools (list_boards, get_board). */
  kind: z.enum(['pdf', 'design', 'estimate', 'board']),
  name: z.string().max(300),
  /** Set schema 5 (A11): `structural`, `fire-protection`, …; null when not known. */
  discipline: z.string().max(40).nullable(),
  /** Set schema 7 (TG3): the member's own drawing phase where it differs from the set's. */
  phase: z.string().max(20).optional(),
  /** The library here has it (outside Trash). */
  found: z.boolean(),
  /** A PDF member's drawing index status, when known. */
  index: z
    .object({
      pageCount: z.number().int().nonnegative(),
      indexedPages: z.number().int().nonnegative(),
      job: z.string().max(40).optional(),
    })
    .nullable(),
})

export type AgentSetMember = z.infer<typeof agentSetMemberSchema>

/** `result.value` of a `describe-set`: the set and its members, or `set: null` (no such set). */
/** A project's info as a tab describes it: the project document's `info`. */
const agentProjectInfoText = z.string().max(500).optional()
export const agentProjectInfoSchema = z.object({
  client: agentProjectInfoText,
  address: agentProjectInfoText,
  bidDate: agentProjectInfoText,
  number: agentProjectInfoText,
  location: agentProjectInfoText,
  projectType: agentProjectInfoText,
  team: z.array(z.string().max(200)).max(500).optional(),
  /**
   * The team's rows with their job roles (project schema 29), beside `team`'s names; absent from
   * older tabs. In the cloud the rows are kept in step with the project's team (`teamFromCloud`),
   * so `linked` says the row is an organization account.
   */
  teamMembers: z
    .array(
      z.object({
        name: z.string().max(200),
        jobRole: z.string().max(200).optional(),
        email: z.string().max(320).optional(),
        linked: z.boolean().optional(),
      }),
    )
    .max(500)
    .optional(),
  measures: z
    .array(z.object({ name: z.string().max(200), value: z.number(), unit: z.string().max(40) }))
    .max(200)
    .optional(),
})

/** `get_project`'s `titleBlockPhase` (RY14, `src/pdf/agent/issue-phase.ts`) as a tab relays it. */
export const agentTitleBlockPhaseSchema = z.object({
  suggestedPhase: z.string().max(20).nullable(),
  agree: z.boolean(),
  read: z.number().int(),
  sheets: z.number().int(),
  phases: z
    .array(
      z.object({ phase: z.string().max(20), sheets: z.number().int(), text: z.string().max(300) }),
    )
    .max(20),
  issueMismatch: z.number().int(),
  note: z.string().max(1000).optional(),
})

export const agentSetDescriptionSchema = z.object({
  set: z
    .object({
      libraryId: libraryIdSchema,
      cloudId: z.string().min(1).max(200).nullable(),
      name: z.string().max(300),
    })
    .nullable(),
  /** The discipline asked for (its saved value), or null for every member. */
  discipline: z.string().max(40).nullable(),
  /** Set schema 7: the set's drawing phase, null when unset; absent from older tabs. */
  phase: z.string().max(20).nullable().optional(),
  /** The project's info (client to measures); absent from older tabs. */
  info: agentProjectInfoSchema.optional(),
  members: z.array(agentSetMemberSchema).max(1000),
  findings: z.object({ total: z.number().int(), unchecked: z.number().int() }).nullable(),
  /**
   * The project's register (its Sheets tab, SG7): the sheets by discipline (`none`: without one;
   * spec sections under `spec`) and the tab's document id; absent without register sheets or from
   * older tabs.
   */
  sheets: z
    .object({
      total: z.number().int(),
      byDiscipline: z.record(z.string().max(40), z.number().int()),
      tabId: libraryIdSchema,
    })
    .optional(),
  /**
   * RY14 (OP-E, relayed by OP-Z): the phase the indexed title blocks' issue lines name, as the
   * app's `get_project` gives it; absent when nothing is indexed or from older tabs.
   */
  titleBlockPhase: agentTitleBlockPhaseSchema.optional(),
  /** RY20: references to sheets the project does not have, as the app's `get_project` counts. */
  indexIssues: z
    .object({ unresolvedReferences: z.number().int(), listWith: z.string().max(60) })
    .optional(),
})

export type AgentSetDescription = z.infer<typeof agentSetDescriptionSchema>

const clientSchema = z.object({ name: z.string(), grantId: z.string() })

/** Messages from the user room to a tab. */
export const userRoomMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    protocol: z.number().int(),
    connectionId: z.string(),
    /**
     * The apps this room takes in `hello` and `documents` (follow-ups after #661: `estimator`);
     * absent from an older room, which takes `design`, `pdf` and `desktop` only, so an Estimator
     * reports itself as `design` there (`userRoomAppFor`).
     */
    apps: z.array(z.string().max(40)).max(20).optional(),
  }),
  z.object({
    type: z.literal('call'),
    callId: z.string(),
    tool: z.string(),
    input: z.unknown(),
    client: clientSchema,
    document: userRoomCallDocumentSchema,
    scope: userRoomCallScopeSchema,
  }),
  z.object({
    type: z.literal('open'),
    callId: z.string(),
    client: clientSchema,
    document: agentOpenDocumentSchema,
    prefer: agentOpenPreferSchema,
    /** `edit`: an edit waits for it (the toast says so); `open`: `open_document`. */
    purpose: z.enum(['open', 'edit']),
    /** How long a prompt waits for a click. */
    promptTimeoutMs: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('create'),
    callId: z.string(),
    client: clientSchema,
    input: agentCreateInputSchema,
    prefer: agentOpenPreferSchema,
    promptTimeoutMs: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('describe-set'),
    callId: z.string(),
    client: clientSchema,
    /** The set to describe; null: the set the document `memberOf` is in. */
    set: agentSetRefSchema.nullable(),
    /** A document of this page (by library or cloud id) whose set is asked for. */
    memberOf: userRoomCallDocumentSchema.nullable(),
    /** Only the members of this discipline (a name, a saved value or a sheet prefix). */
    discipline: z.string().max(40).nullable(),
  }),
  /** The tools of `kind` as the tab's in-app runner runs them: `result` `{ tools }`. */
  z.object({
    type: z.literal('describe-headless'),
    callId: z.string(),
    kind: roomDocumentKindSchema,
  }),
  z.object({ type: z.literal('cancel'), callId: z.string(), reason: z.string() }),
  z.object({ type: z.literal('error'), reason: z.string() }),
  /** Protocol 6: the answer to `preferences.sync`: the account's rows newer than `since`. */
  z.object({
    type: z.literal('preferences.rows'),
    since: z.number().int().nonnegative(),
    rows: z.array(preferenceSetMessageSchema).max(PREFERENCE_MAX_ROWS),
  }),
  /** Protocol 6: another connection's write, or the account's newer row after a refused one. */
  preferenceSetMessageSchema,
  /**
   * Protocol 6: the room has handled the write of `id` at `updatedAt`; `applied: false` when the
   * account's row was newer (sent before it as `preference.set`) or the account is full.
   */
  z.object({
    type: z.literal('preference.ack'),
    id: preferenceIdSchema,
    updatedAt: z.number().int().nonnegative(),
    applied: z.boolean(),
  }),
])

/** `result.value` of a `describe-headless`. */
export const headlessToolsSchema = z.object({ tools: toolsSchema })

export type UserRoomMessage = z.infer<typeof userRoomMessageSchema>

/**
 * `POST /v1/user-room-ticket` (`roomTicketResponseSchema`'s shape): a one-use ticket for
 * `GET /v1/user-room?ticket=<ticket>`, for a session a WebSocket cannot carry.
 */
export const USER_ROOM_TICKET_PATH = '/v1/user-room-ticket'

/** `room_ticket.document_id` of a user room ticket (document ids are UUIDs, never this). */
export const USER_ROOM_TICKET_SCOPE = '@user-room'

// Document addresses (A2).

/**
 * The tab id prefix of a project's Sheets tab (`sheets.<projectId>`, the PDF app's
 * `projectSheetsDocumentId`). SG-15b: the PDF app publishes that tab under the project's library
 * id; the tab id still names it (`namesOpenDocument`), so an address given out before still routes.
 */
const SHEETS_TAB_PREFIX = 'sheets.'

/**
 * Whether `libraryId` (from an address or a call) names open document `open`: its own id, or, for
 * a project's Sheets tab published under the project id (a PDF), the tab's id `sheets.<projectId>`.
 */
export function namesOpenDocument(
  open: { readonly libraryId: string; readonly kind: string },
  libraryId: string,
): boolean {
  return (
    open.libraryId === libraryId ||
    (open.kind === 'pdf' && libraryId === `${SHEETS_TAB_PREFIX}${open.libraryId}`)
  )
}

const LOCAL_PREFIX = 'local:'

/** The address of local document `libraryId` on device `deviceId`: `local:<deviceId>:<libraryId>`. */
export function localDocumentAddress(deviceId: string, libraryId: string): string {
  return `${LOCAL_PREFIX}${deviceId}:${libraryId}`
}

/** What a document id an agent names is: an organization's cloud document, or a device's local one. */
export type DocumentAddress =
  | { readonly place: 'organization'; readonly cloudId: string }
  | { readonly place: 'local'; readonly deviceId: string; readonly libraryId: string }

/** Reads a document id; null for a `local:` id that is not well formed. */
export function parseDocumentAddress(id: string): DocumentAddress | null {
  if (!id.startsWith(LOCAL_PREFIX)) return id ? { place: 'organization', cloudId: id } : null
  const rest = id.slice(LOCAL_PREFIX.length)
  const colon = rest.indexOf(':')
  if (colon < 0) return null
  const deviceId = rest.slice(0, colon)
  const libraryId = rest.slice(colon + 1)
  if (!deviceIdSchema.safeParse(deviceId).success || !libraryId) return null
  return { place: 'local', deviceId, libraryId }
}
