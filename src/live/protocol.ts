/**
 * The live editing messages between a tab and its document's room. Plain types; the room validates
 * them with the schemas of `src/cloud/contract/live.ts`, which follow these.
 *
 * 1. The tab opens `GET /v1/documents/<id>/live` (a WebSocket) and sends `live-join` with its
 *    client id, the last sequence number it applied (`sinceSeq`), or the saved revision it loaded
 *    (`revisionId`) when it applied none.
 * 2. The room answers `live-joined` (the head of its log, whether the tab may edit, who saves),
 *    then every operation batch after `fromSeq` as `live-ops`, in order. Or `live-resync` when it
 *    no longer holds the operations the tab needs: the tab loads that revision and joins again.
 * 3. The tab sends each local edit as `live-ops` with its own `clientSeq`. The room numbers it
 *    (`seq`, one after the other), keeps it in its log and sends it to every tab, the sender
 *    included (that is the sender's acknowledgement). A batch it already numbered (a resend after
 *    a reconnection) is not numbered again. A batch it refuses (a viewer's, an invalid one) is
 *    answered `live-refused`.
 * 4. `live-presence` from a tab sets what it shows the others (the line it is on); the room sends
 *    the whole roster as `live-roster` whenever it changes.
 * 5. `live-checkpoint`: the saving tab saved the revision holding every batch up to `seq`; the
 *    room may forget the batches before its oldest kept checkpoint.
 * 6. `live-parts` (a document stored in parts, such as a project's sheets): the saving tab stored
 *    those parts holding every batch up to each one's `seq` (a checkpoint per part). The room keeps
 *    the newest `seq` per part and sends the same message to every tab, so a tab that does not hold
 *    a part forgets what it queued for it up to there; `live-joined` carries the parts stored after
 *    the tab's `fromSeq`. A project checkpoint (`live-checkpoint`) is only sent once every part
 *    changed up to its `seq` is stored, so the room trims its log as before.
 *
 * **Replay merging**, chosen per kind by the join (`merge: 'replay'`; designs first, LD9): a
 * `live-ops` carries the `baseSeq` it was made on. The room numbers it only when `baseSeq` is its
 * head, else answers `live-behind` and holds the next place for that tab a while
 * (`LIVE_REPLAY_HOLD_MS`): other tabs' batches wait in the room meanwhile. A batch's `then` (the
 * tab's next edits, each made on the one before) is numbered with it, one after the other, or not
 * at all. A batch too long for one message goes as `live-piece`s and is numbered as one. A batch
 * too large even so, or an import, is a new revision the room announces to everyone
 * (`live-replace`). `live-pointer` is relayed to the tabs in the same view and never stored. The
 * join names the tab's generation; the room runs one at a time and asks an older tab to reload
 * (`live-reload`).
 */
import type { Json, LiveOp } from './ops'

/** Raised on an incompatible change; the room refuses a join of another version. */
export const LIVE_PROTOCOL_VERSION = 2

/** How the tabs of a document merge (LD9): field by field or by replay (LD1). */
export type LiveMergeMode = 'field' | 'replay'

/**
 * What every tab of a replay room must share, since they all reconcile alike (LD7): the kind's
 * saved schema and the app build. Ordered by `schema`, then `builtAt`: the room runs the newest
 * it has seen and asks older tabs to reload.
 */
export interface LiveGeneration {
  schema: number
  /** The app build (its version or commit). */
  build: string
  /** Orders builds of one schema: the release version (`releaseOrder`), not a time. */
  builtAt: number
}

/** A batch numbered right after the one before it in the same message (`LiveOpsMessage.then`). */
export interface LiveChainedBatch {
  clientSeq: number
  ops: LiveOp[]
}

export interface LiveJoinMessage {
  type: 'live-join'
  protocol: number
  /** Stable for the tab's session and its offline queue, so a resent batch is recognized. */
  clientId: string
  /** The last sequence number the tab applied; null when it has only a saved revision. */
  sinceSeq: number | null
  /** The saved revision the tab's document started from. */
  revisionId: string
  /** Absent: `'field'`. A room holds one mode; a join of the other is refused (`live-error`). */
  merge?: LiveMergeMode
  /** Replay rooms: the tab's generation (LD7). */
  generation?: LiveGeneration
}
export interface LiveOpsMessage {
  type: 'live-ops'
  clientSeq: number
  ops: LiveOp[]
  /** Replay rooms: the `seq` of the document the batch was made on (LD1). */
  baseSeq?: number
  /** Replay rooms: the tab's next edits, each made on the one before; all numbered or none. */
  then?: LiveChainedBatch[]
}
/**
 * One piece of a `live-ops` message too long for one message (LD8): `data` is a slice of that
 * message's JSON text. The room joins pieces `0 … count - 1` of `clientSeq` and reads the whole as
 * one `live-ops`; a piece of another `clientSeq` drops an unfinished one.
 */
export interface LivePieceMessage {
  type: 'live-piece'
  clientSeq: number
  index: number
  count: number
  data: string
}
/**
 * Replay rooms (LD8): the tab saved revision `revisionId`, which replaces the document (an import,
 * an edit beyond `LIVE_MAX_EDIT_BYTES`). Numbered like a batch made on `baseSeq` (else
 * `live-behind`); every tab gets a `live-ops` with no operations and this `revisionId`, and loads it.
 */
export interface LiveReplaceMessage {
  type: 'live-replace'
  clientSeq: number
  baseSeq: number
  revisionId: string
}
/**
 * Where the tab's pointer is (LD5), in the kind's terms: a design's is a model point (millimeters,
 * design frame) in view `view`; null when it left the view. Never stored; relayed only to tabs whose
 * presence lists `view` (`LivePresenceState.views`), at most `LIVE_POINTER_RATE` a second.
 */
export interface LivePointerMessage {
  type: 'live-pointer'
  view: string
  point: [number, number, number] | null
}
export interface LivePresenceMessage {
  type: 'live-presence'
  /** Small JSON the kind defines (the estimate's: `{ lineId, field }`); null clears it. */
  state: Json
}
export interface LiveCheckpointMessage {
  type: 'live-checkpoint'
  seq: number
  revisionId: string
}
/** Parts stored with every batch up to each one's `seq` (part id → `seq`). */
export type LivePartSeqs = Record<string, number>
export interface LivePartsMessage {
  type: 'live-parts'
  parts: LivePartSeqs
}
export type LiveClientMessage =
  | LiveJoinMessage
  | LiveOpsMessage
  | LivePresenceMessage
  | LiveCheckpointMessage
  | LivePartsMessage
  | LivePieceMessage
  | LiveReplaceMessage
  | LivePointerMessage

/**
 * The presence state of a replay kind's tab (`live-presence`): its active view first, then the
 * others it has open (LD5d). The room reads `views` only to route pointers.
 */
export interface LivePresenceState {
  [key: string]: Json
  views: string[]
}

export interface LivePeer {
  tabId: string
  userId: string
  readOnly: boolean
  state: Json
}
export interface LiveJoinedMessage {
  type: 'live-joined'
  tabId: string
  /** The room's last sequence number. */
  headSeq: number
  /** The batches after this one follow as `live-ops`. */
  fromSeq: number
  /** A viewer: the room refuses its batches. */
  readOnly: boolean
  /** Parts stored after `fromSeq` (`live-parts`); absent when none. */
  parts?: LivePartSeqs
  /** Replay rooms: the generation the room runs. */
  generation?: LiveGeneration
}
export interface LiveResyncMessage {
  type: 'live-resync'
  /** Load this saved revision (null: the latest) and join again with `sinceSeq: seq`. */
  revisionId: string | null
  seq: number
  /** Replay rooms: an editor tab is in the room, so the server refuses saves from outside it. */
  editors?: boolean
}
export interface LiveSequencedMessage {
  type: 'live-ops'
  seq: number
  clientId: string
  clientSeq: number
  userId: string
  /** Milliseconds since the epoch, the room's clock. */
  at: number
  ops: LiveOp[]
  /** `live-replace`: no operations; load this revision, which holds every batch up to `seq`. */
  revisionId?: string
}
/** Replay rooms: not numbered; take the batches up to `headSeq`, replay, send again (LD1). */
export interface LiveBehindMessage {
  type: 'live-behind'
  clientSeq: number
  headSeq: number
}
/** Another tab's pointer (`LivePointerMessage`), to the tabs in its view. */
export interface LivePeerPointerMessage {
  type: 'live-pointer'
  tabId: string
  userId: string
  view: string
  point: [number, number, number] | null
}
/** Replay rooms: the tab's generation is older than the room's (LD7). The socket closes. */
export interface LiveReloadMessage {
  type: 'live-reload'
  generation: LiveGeneration
}
export interface LiveRefusedMessage {
  type: 'live-refused'
  clientSeq: number
  reason: string
}
export interface LiveRosterMessage {
  type: 'live-roster'
  peers: LivePeer[]
  /** The tab that saves revisions and checkpoints them (the editor that joined first). */
  saverTabId: string | null
}
export interface LiveErrorMessage {
  type: 'live-error'
  reason: string
}
export type LiveServerMessage =
  | LivePartsMessage
  | LiveJoinedMessage
  | LiveResyncMessage
  | LiveSequencedMessage
  | LiveRefusedMessage
  | LiveRosterMessage
  | LiveErrorMessage
  | LiveBehindMessage
  | LivePeerPointerMessage
  | LiveReloadMessage

/** A replay room holds a tab's place this long after `live-behind` (LD1). */
export const LIVE_REPLAY_HOLD_MS = 2000
/** Pointer messages a tab may send a second; the room drops the rest. */
export const LIVE_POINTER_RATE = 10
/** The largest edit sent as pieces (the joined JSON); beyond it the tab saves a revision. */
export const LIVE_MAX_EDIT_BYTES = 8 * 1024 * 1024
