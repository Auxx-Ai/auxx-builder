/**
 * The one picking entry point of a canvas. Every pickable layer — the model components of the view
 * (3D kinds, or their section-plane projections in a Section) and each layer of the view's 2D
 * components — registers one provider here; click, modifier-click, marquee, Tab cycling, hover and
 * context-menu picking query `pickAt`/`marqueeAt` instead of a layer-specific hit path.
 *
 * Providers keep their own enablement (a disabled or blocked layer returns nothing) and can claim
 * a press they handle themselves (grips, their own drag), which other gestures then leave alone.
 * The registry is order-independent: native listener registration order never decides a pick.
 */
import {
  type CursorCandidate,
  firstClickable,
  orderedCandidates,
} from '../../editor/cursor-candidates'
import {
  parseCurtainPartSelectionId,
  parseRailingCopySelectionId,
  parseStairPartSelectionId,
} from '../../model/kinds/selection-id'
import { memberPickId } from '../../model/kinds/selection-markers'
import { bru } from '../../config/bru-profile'
import { span } from '../../telemetry'
import type { MarqueeRect } from './marquee-rect'
import { canvasMap } from '../canvas-map'

/**
 * Pick layers, in marquee result order: model components first, then 2D components, then the plan's
 * match lines (drawn by `scene/match-lines.tsx`), then design links (`scene/kinds/link`, which
 * raycasts each link's grid; its hits carry their ray distance, so they order against model hits by
 * depth).
 */
export const PICK_LAYERS = [
  'model',
  'sketch',
  'dimensions',
  'match-lines',
  // Elevation marks of a floor plan (`scene/elevation-marks.tsx`): the body picks the mark, an
  // arrow its section.
  'elevation-marks',
  // Plan section markers (`scene/section-markers.tsx`) and section-view marks (`scene/section-view-marks.tsx`).
  'section-markers',
  // Project reference planes (`scene/reference-planes.tsx`), selected by their drawn lines.
  'reference-planes',
  // Room separation and property lines (`scene/room-and-property-lines.tsx`).
  'model-lines',
  'links',
  // Formwork basis inputs (`scene/formwork-basis-inputs.tsx`), selected by their outlines.
  'basis-inputs',
  // Revision clouds (`scene/revision-clouds.tsx`), selected by their scallop polylines.
  'revision-clouds',
  // Generated shoring parts (`scene/shoring/shoring-layer.tsx`), selecting their shoring layout.
  'shoring',
  // A 2D family session's image parts and flip controls (`scene/detail-session-family-items.tsx`).
  'family-items',
  // Rooms in 2D plans and sections (`scene/rooms-layer.tsx`).
  'rooms',
  'section-rooms',
  // Areas in area plans (`scene/areas-layer.tsx`).
  'areas',
] as const
export type PickLayer = (typeof PICK_LAYERS)[number]

/**
 * What the pointer is picking: selection, the retained portion of a Trim/Extend pick, a point on
 * a wall or detail line for Split, the wall or detail line Offset offsets, or Align's side or line
 * (`align`: the model layer answers as for `select`, with the tool's sides; the sketch layer with
 * its detail-line segments and region edges).
 */
export interface PickQuery {
  mode: 'select' | 'trim' | 'split' | 'offset' | 'align'
  /** Keep ids a pick owner stands for (`setPickOwners`) as they are: a framing member itself. */
  keepOwned?: boolean
  /**
   * Whole-item CAD tool pick (`cad.pick === 'item'`): bypasses the Select-mode history session
   * filter so active tools can still pick background references (walls, beams, edges).
   */
  forTool?: boolean
  /** Also what the open history session keeps out of reach, past the pick filter (`refusedPickAt`). */
  pastSession?: boolean
  /**
   * Trim and Split: the first pick is accepted. Trim may then offer second-stage boundaries; Split
   * offers only the first pick's wall or line. Align: region edges are offered (no target yet).
   */
  first?: boolean
}

/** A cursor candidate tagged with the layer that produced it. */
export type PickCandidate = CursorCandidate & { layer: PickLayer }

export interface PickProvider {
  /** Candidates under the pointer, unordered; empty while the layer is disabled or blocked. */
  candidates(event: MouseEvent, query: PickQuery): CursorCandidate[]
  /** Selection ids inside (window) or touching (crossing) a canvas-pixel rectangle. */
  marquee?(rect: MarqueeRect): string[]
  /** The layer handles this press itself; other canvas gestures yield. */
  owns?(event: MouseEvent): boolean
  /** Tab cycling made one of this layer's candidates current (null: none of them). */
  cycled?(id: string | null, key?: string, setIds?: readonly string[]): void
  /**
   * Hover (`notifyHovered`): the item a click at the pointer selects is this layer's `id` (null:
   * none of its items). For a layer that draws its own hover and has no pointer handling of its
   * own (match lines); called on every computed hover, so it should ignore repeats.
   */
  hovered?(id: string | null): void
}

const registries = canvasMap<Map<PickLayer, PickProvider>>()

/**
 * The registry's revision: it goes up on every register, unregister and `set…` call (and when Tab
 * cycling changes its candidate), so a pick kept from before such a call is never reused
 * (`pickAt`'s reuse of the last pick at the same pointer).
 */
let revision = 0
const changed = () => {
  revision++
}

/**
 * What runs when something a canvas can pick appeared or left without a pointer move: the hover of
 * a resting pointer (`setPickTargetsListener`, one per canvas).
 */
const targetListeners = canvasMap<() => void>()

/** Sets the canvas's listener for `pickTargetsChanged`. */
export function setPickTargetsListener(canvas: HTMLCanvasElement, listener: () => void): void {
  targetListeners.set(canvas, listener)
}

/** Says that what `canvas` can pick changed apart from its document, camera and rules. */
export function pickTargetsChanged(canvas: HTMLCanvasElement): void {
  changed()
  targetListeners.get(canvas)?.()
}

/** The registry's revision (tests, and anything that keeps a pick of its own). */
export const pickRevision = (): number => revision

/**
 * Canvases of off-screen views (sheet viewports, PDF rasters). An off-screen view's layers see a
 * detached stand-in canvas instead of the editor's (`offscreen/offscreen-renderer.ts`); marking it
 * here keeps every layer of a nested view out of picking, so hovering or clicking a sheet never
 * hits content inside a viewport.
 */
const offscreenCanvases = new WeakSet<HTMLCanvasElement>()

/** Marks the stand-in canvas of an off-screen view: providers registered on it are ignored. */
export function markOffscreenCanvas(canvas: HTMLCanvasElement): void {
  offscreenCanvases.add(canvas)
  changed()
}

/** Whether `canvas` is the stand-in canvas of an off-screen view. */
export function isOffscreenCanvas(canvas: HTMLCanvasElement): boolean {
  return offscreenCanvases.has(canvas)
}

/**
 * Registers (or replaces) a layer's provider; returns the matching unregister. Nothing is
 * registered for an off-screen view's canvas.
 */
export function registerPickProvider(
  canvas: HTMLCanvasElement,
  layer: PickLayer,
  provider: PickProvider,
): () => void {
  if (offscreenCanvases.has(canvas)) return () => {}
  let layers = registries.get(canvas)
  if (!layers) {
    layers = new Map()
    registries.set(canvas, layers)
  }
  layers.set(layer, provider)
  changed()
  return () => {
    if (layers.get(layer) !== provider) return
    layers.delete(layer)
    changed()
  }
}

const providerOf = (canvas: HTMLCanvasElement, layer: PickLayer) =>
  registries.get(canvas)?.get(layer)

/**
 * A canvas-wide rule over every layer's selection picks (item lock, "Select locked items" off):
 * a selection id it names stays reachable by Tab cycling only. Click, hover and the context menu
 * skip it (its candidates are `cycleOnly`) and the marquee leaves it out. Trim, Split and Offset
 * picks are not filtered.
 */
export type PickFilter = (selectionId: string) => boolean

const filters = canvasMap<PickFilter>()
/** The candidate Tab cycling made current on each canvas (`notifyCycled`), by selection id. */
const cycledIds = canvasMap<string>()

/**
 * Whether a selection id is locked (item lock): in select mode a locked candidate steps aside for
 * every unlocked one under the pointer and stays first only when alone.
 */
export type PickLocked = (selectionId: string) => boolean

const lockedRules = canvasMap<PickLocked>()

/** Sets (or with null removes) the canvas's locked rule (`PickLocked`). */
export function setPickLocked(canvas: HTMLCanvasElement, locked: PickLocked | null): void {
  if (locked) lockedRules.set(canvas, locked)
  else lockedRules.delete(canvas)
  changed()
}

/** `picks` with the locked ones after the unlocked ones, each part in its order (PP4). */
function lockedLast(picks: PickCandidate[], locked: PickLocked): PickCandidate[] {
  const free: PickCandidate[] = [],
    held: PickCandidate[] = []
  for (const candidate of picks) (locked(candidate.itemId) ? held : free).push(candidate)
  return held.length && free.length ? [...free, ...held] : picks
}

/**
 * The running tool's pick rule (rebar host picks): false for a selection id the tool cannot take at
 * all. While one is set, select picks drop those candidates entirely (hover, click and Tab go to
 * the next one; nothing is hovered when none is left). Other pick modes and the marquee are not
 * filtered.
 */
export type PickToolRule = (selectionId: string) => boolean

/**
 * The rule is registry-wide, not per canvas: one tool runs in the editor at a time and its hover
 * sample is the pointer target of whichever canvas the pointer is over (`watchPointerItem`).
 */
let toolRule: PickToolRule | null = null

/**
 * Sets (or with null removes) the running tool's pick rule (`PickToolRule`). Returns the release
 * that removes `rule` only while it is still the one set, so a tool ending after another started
 * never clears the new tool's rule.
 */
export function setPickToolRule(rule: PickToolRule | null): () => void {
  toolRule = rule
  changed()
  return () => {
    if (rule && toolRule === rule) setPickToolRule(null)
  }
}

/**
 * The open history session's Select-mode pick rule: true for selection ids the session allows in
 * normal Select mode, false for background elements that should not be hovered or clicked so
 * clicking them acts like empty canvas instead of flashing the session's blocked message. Active
 * tools (`mode !== 'select'` or `query.forTool`) bypass this rule so background references remain
 * pickable.
 */
export type PickSessionRule = (selectionId: string) => boolean

const sessionRules = canvasMap<{ allows: PickSessionRule; refuses?: () => boolean }>()
/** A pick that reaches past the session rule is running (`PickQuery.pastSession`). */
let pastSession = false

/**
 * Sets (or with null removes) the canvas's open history session pick rule. `refuses`: whether the
 * session open now refuses a click on what it keeps out of reach, with its message, instead of
 * taking it as one on empty canvas (`refusedPickAt`); absent: never.
 */
export function setPickSessionRule(
  canvas: HTMLCanvasElement,
  rule: PickSessionRule | null,
  refuses?: () => boolean,
): void {
  if (rule) sessionRules.set(canvas, { allows: rule, refuses })
  else sessionRules.delete(canvas)
  changed()
}

/** Whether the open history session on `canvas` allows `selectionId` in normal Select mode. */
export function pickSessionAllows(canvas: HTMLCanvasElement, selectionId: string): boolean {
  const rule = pastSession ? undefined : sessionRules.get(canvas)
  return !rule || rule.allows(selectionId)
}

/**
 * Layers whose items fill the canvas between everything else and are not drawn until picked: a
 * click on one, out of the session's reach, is still a click on empty canvas.
 */
const AREA_LAYERS: ReadonlySet<PickLayer> = new Set(['rooms', 'section-rooms', 'areas'])
const REFUSED_LAYERS = PICK_LAYERS.filter((layer) => !AREA_LAYERS.has(layer))

/**
 * The item a click at `event` is refused for: one the open session keeps out of reach, where a
 * click would take it without the session and the session has nothing of its own there, not even
 * for Tab. Null for empty canvas and for a session that takes such a click as one
 * (`setPickSessionRule`). It picks twice, so ask it on a click, never on a pointer move.
 */
export function refusedPickAt(canvas: HTMLCanvasElement, event: MouseEvent): string | null {
  if (!sessionRules.get(canvas)?.refuses?.()) return null
  if (pickAt(canvas, event, { mode: 'select' }).length) return null
  const past = pickAt(canvas, event, { mode: 'select', pastSession: true }, REFUSED_LAYERS)
  return firstClickable(past)?.itemId ?? null
}

/** Sets (or with null removes) the canvas's pick filter. */
export function setPickFilter(canvas: HTMLCanvasElement, filter: PickFilter | null): void {
  if (filter) filters.set(canvas, filter)
  else filters.delete(canvas)
  changed()
}

/**
 * Whether the canvas's pick filter keeps `selectionId` from a click or context-menu pick: true for
 * a filtered id, unless Tab cycling made it the current candidate (a Tab pick still selects it).
 */
export function pickFilterSkips(canvas: HTMLCanvasElement, selectionId: string): boolean {
  const filter = filters.get(canvas)
  return !!filter && filter(selectionId) && cycledIds.get(canvas) !== selectionId
}

/**
 * The canvas's group instances, set by the editor from the open design: outside group edit mode an
 * instance is one item, so a select pick or a marquee that meets a member names the instance.
 */
export interface PickGroups {
  /**
   * The instance a selection id is taken as, with the member record that owns the id; null for an
   * item of no group and for a member of the instance being edited. A part of a stacked wall or
   * dormer names that container the same way, except for a tool's whole-item pick (`forTool`).
   */
  memberOf(selectionId: string, forTool?: boolean): { groupId: string; memberId: string } | null
  /** The member record ids of instance `groupId`; null when it is no instance. */
  membersOf(groupId: string): readonly string[] | null
  /**
   * "Select group members" is on: hover and a click pick a model member itself, as Tab does
   * otherwise; the instance stays a Tab candidate. The marquee still takes instances: the switch is
   * about clicks.
   */
  selectsMembers?(): boolean
}

const pickGroups = canvasMap<PickGroups>()

/**
 * Layer selection mode on a canvas: select picks keep only layers (`<hostId>#layer:<layerId>`,
 * produced by the model layer), and a marquee takes the layers of what it meets (`layersOf`: a
 * wall, floor or roof → its layers the view shows; other ids → none).
 */
export interface PickLayerMode {
  layersOf(ids: readonly string[]): string[]
}

const layerModes = canvasMap<PickLayerMode>()

/** Sets (or with null removes) the canvas's layer selection mode. */
export function setPickLayerMode(canvas: HTMLCanvasElement, mode: PickLayerMode | null): void {
  if (mode) layerModes.set(canvas, mode)
  else layerModes.delete(canvas)
  changed()
}

const isLayerPick = (candidate: PickCandidate) =>
  candidate.layer === 'model' && candidate.itemId.includes('#layer:')

/** Sets (or with null removes) the canvas's group instances. */
export function setPickGroups(canvas: HTMLCanvasElement, groups: PickGroups | null): void {
  if (groups) pickGroups.set(canvas, groups)
  else pickGroups.delete(canvas)
  changed()
}

/**
 * The member record ids a picked id `id` stands for on this canvas when it is a group instance
 * (hover draws them all); null for every other id and on a canvas without `setPickGroups`.
 */
export function pickGroupMembers(canvas: HTMLCanvasElement, id: string): readonly string[] | null {
  return pickGroups.get(canvas)?.membersOf(id) ?? null
}

/**
 * The instance a picked id `id` belongs to on this canvas with its member record (`PickGroups`
 * `memberOf`); null for an item of no group, a member of the instance being edited and on a canvas
 * without `setPickGroups`.
 */
export function pickGroupOf(
  canvas: HTMLCanvasElement,
  id: string,
): { groupId: string; memberId: string } | null {
  return pickGroups.get(canvas)?.memberOf(id) ?? null
}

/**
 * Picked ids that stand for another record on this canvas: a generated framing member is picked as
 * its floor or roof unless Edit framing is open on that host. `ownerOf` returns the id a select
 * pick or a marquee names instead, or null to keep the id. Set by the editor from the open design
 * and session.
 */
export interface PickOwners {
  ownerOf(selectionId: string): string | null
}

const pickOwners = canvasMap<PickOwners>()

/** Sets (or with null removes) the canvas's pick owners. */
export function setPickOwners(canvas: HTMLCanvasElement, owners: PickOwners | null): void {
  if (owners) pickOwners.set(canvas, owners)
  else pickOwners.delete(canvas)
  changed()
}

/** `candidates` with each id an owner stands for replaced by the owner, each owner once. */
function withPickOwners(candidates: PickCandidate[], owners: PickOwners): PickCandidate[] {
  const keys = new Set<string>()
  const out: PickCandidate[] = []
  for (const candidate of candidates) {
    const owner = candidate.layer === 'model' ? owners.ownerOf(candidate.itemId) : null
    const next = owner ? { ...candidate, key: owner, itemId: owner } : candidate
    if (keys.has(next.key)) continue
    keys.add(next.key)
    out.push(next)
  }
  return out
}

/**
 * Ordered select candidates with every model item that is a member of a group instance replaced by
 * two: the instance (`key` and `itemId` its id, one per instance, standing where its first
 * clickable member stood, else its first member) and, after it, the member itself as
 * `<memberId>#member`, reached by Tab only. Neither carries the member's edge grab. An instance
 * that is a candidate of its own (its outline under the cursor, `group-outline.ts`) is named once,
 * at the first of its places. Candidates of the 2D layers stay as they are: those layers draw
 * their own hover and Tab highlight by their ids.
 *
 * With "Select group members" on (`selectsMembers`, SO11) the two swap: the member pick keeps the
 * member's own place and clickability, and the instance after it is reached by Tab only.
 */
function withGroupInstances(
  ordered: PickCandidate[],
  groups: PickGroups,
  forTool = false,
): PickCandidate[] {
  const owners = ordered.map((candidate) =>
    // A railing's baluster, post or bracket (`<railing>#copy:<index>`, reached by Tab) stays itself:
    // it is part of its railing, not a member of the instance on its own; so does a stair's run,
    // landing or support (`#run:`, `#landing:`, `#support:`, schema 112), and a curtain wall's grid
    // line, mullion or panel (`#curtain:`, CTW25).
    candidate.layer === 'model' &&
    candidate.kind === 'item' &&
    !parseRailingCopySelectionId(candidate.itemId) &&
    !parseStairPartSelectionId(candidate.itemId) &&
    !parseCurtainPartSelectionId(candidate.itemId)
      ? groups.memberOf(candidate.itemId, forTool)
      : null,
  )
  if (!owners.some(Boolean)) return ordered
  const members = !!groups.selectsMembers?.()
  const anchors = new Map<string, number>()
  owners.forEach((owner, index) => {
    if (!owner) return
    const at = anchors.get(owner.groupId)
    if (at === undefined || (ordered[at].cycleOnly && !ordered[index].cycleOnly))
      anchors.set(owner.groupId, index)
  })
  const picks: PickCandidate[] = [],
    keys = new Set<string>()
  const push = (candidate: PickCandidate) => {
    if (keys.has(candidate.key)) return
    keys.add(candidate.key)
    picks.push(candidate)
  }
  ordered.forEach((candidate, index) => {
    const owner = owners[index]
    if (!owner) {
      push(candidate)
      return
    }
    const base = { ...candidate }
    delete base.grab
    const anchor = anchors.get(owner.groupId) === index
    const id = memberPickId(owner.memberId)
    if (members) {
      push({ ...base, key: id, itemId: id })
      if (anchor)
        push({
          ...base,
          key: owner.groupId,
          itemId: owner.groupId,
          cycleOnly: true,
        })
      return
    }
    if (anchor) push({ ...base, key: owner.groupId, itemId: owner.groupId })
    push({ ...base, key: id, itemId: id, cycleOnly: true })
  })
  return picks
}

/**
 * Every candidate under the pointer from `layers`, ordered for clicking and Tab cycling: pick layer
 * (`priority`) first, then depth, proximity and key, one entry per logical identity. A select pick
 * names a group instance for its members (`withGroupInstances`) before the pick filter applies.
 * Align's picks are ordered and filtered as select picks on the model layer; its 2D lines, like
 * Trim's, are not filtered.
 */
export function pickAt(
  canvas: HTMLCanvasElement,
  event: MouseEvent,
  query: PickQuery = { mode: 'select' },
  layers: readonly PickLayer[] = PICK_LAYERS,
): PickCandidate[] {
  const key = pickKey(canvas, event, query, layers)
  const kept = key && lastPicks.get(canvas)
  if (kept && sameKey(kept.key, key)) return [...kept.picks]
  // Section ownership, drag and selection listeners can all ask about the
  // same press. Keep its result only for this event and the same stamped
  // inputs. A subsequent press or held-button move gets its own pick.
  const press = event.type === 'pointerdown' && query.mode === 'select'
  if (key && press) {
    const known = pressPicks.get(event)
    if (known?.canvas === canvas && sameKey(known.key, key)) {
      bru?.add('se61.pressHits')
      return [...known.picks]
    }
    bru?.add('se61.pressPicks')
  }
  const picks = pickAtNow(canvas, event, query, layers)
  if (key && press) pressPicks.set(event, { canvas, key, picks: [...picks] })
  // Only a hover pick can be reused across events.
  if (key && !event.buttons) lastPicks.set(canvas, { key, picks: [...picks] })
  return picks
}

/**
 * What else a canvas's picks depend on, beyond the registry: the view's props, camera and canvas
 * box (`setPickStamp`). Without one the canvas keeps no pick.
 */
export type PickStamp = () => readonly unknown[]

const stamps = canvasMap<PickStamp>()
const pressPicks = new WeakMap<
  MouseEvent,
  { canvas: HTMLCanvasElement; key: readonly unknown[]; picks: PickCandidate[] }
>()
const lastPicks = canvasMap<{ key: readonly unknown[]; picks: PickCandidate[] }>()

/**
 * Sets (or with null removes) the canvas's pick stamp. With one, `pickAt` keeps its last pick with
 * no button held and returns it again for a pick at the same pointer (position, pointer type and
 * modifier keys), query and layers while the registry's revision and the stamp stay the same: the
 * press after a hover picks nothing again.
 */
export function setPickStamp(canvas: HTMLCanvasElement, stamp: PickStamp | null): void {
  if (stamp) stamps.set(canvas, stamp)
  else stamps.delete(canvas)
  lastPicks.delete(canvas)
  changed()
}

function pickKey(
  canvas: HTMLCanvasElement,
  event: MouseEvent,
  query: PickQuery,
  layers: readonly PickLayer[],
): unknown[] | null {
  const stamp = stamps.get(canvas)
  if (!stamp) return null
  return [
    revision,
    event.clientX,
    event.clientY,
    (event as Partial<PointerEvent>).pointerType || 'mouse',
    event.shiftKey,
    event.altKey,
    event.ctrlKey,
    event.metaKey,
    query.mode,
    !!query.first,
    !!query.keepOwned,
    !!query.forTool,
    !!query.pastSession,
    layers === PICK_LAYERS ? '*' : layers.join(),
    ...stamp(),
  ]
}

const sameKey = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((value, i) => Object.is(value, b[i]))

function pickAtNow(
  canvas: HTMLCanvasElement,
  event: MouseEvent,
  query: PickQuery,
  layers: readonly PickLayer[],
): PickCandidate[] {
  const all: PickCandidate[] = []
  pastSession = !!query.pastSession
  try {
    for (const layer of layers)
      for (const candidate of providerOf(canvas, layer)?.candidates(event, query) ?? [])
        all.push({ ...candidate, layer })
  } finally {
    pastSession = false
  }
  const ordered = orderedCandidates(all) as PickCandidate[]
  if (query.mode !== 'select' && query.mode !== 'align') return ordered
  const rule = query.mode === 'select' ? toolRule : null
  const sessionRule =
    query.mode === 'select' && !query.forTool && !query.pastSession
      ? sessionRules.get(canvas)
      : null
  let picks = selectPicks(canvas, ordered, query)
  if (sessionRule) picks = picks.filter((candidate) => sessionRule.allows(candidate.itemId))
  // The running tool's rule drops what it cannot take, Tab included (`PickToolRule`).
  return rule ? picks.filter((candidate) => rule(candidate.itemId)) : picks
}

/** Select and Align picks with the canvas's layer mode, owners, groups, filter and lock applied. */
function selectPicks(
  canvas: HTMLCanvasElement,
  ordered: PickCandidate[],
  query: PickQuery,
): PickCandidate[] {
  // Layer selection mode: layers only; groups and the item lock do not apply to them.
  if (query.mode === 'select' && layerModes.has(canvas)) return ordered.filter(isLayerPick)
  const groups = pickGroups.get(canvas),
    filter = query.pastSession ? undefined : filters.get(canvas),
    owners = pickOwners.get(canvas)
  const owned = owners && !query.keepOwned ? withPickOwners(ordered, owners) : ordered
  const picks = groups ? withGroupInstances(owned, groups, query.forTool) : owned
  const filtered = filter
    ? picks.map((candidate) =>
        (query.mode === 'select' || candidate.layer === 'model') && filter(candidate.itemId)
          ? { ...candidate, cycleOnly: true as const }
          : candidate,
      )
    : picks
  // Locked items step aside in select mode; Align still takes them as references (PP4).
  const locked = lockedRules.get(canvas)
  return locked && query.mode === 'select' ? lockedLast(filtered, locked) : filtered
}

/**
 * The selection ids a click at `event` skips by the canvas's pick filter when nothing else there
 * can be clicked: the click selects nothing because of the filter alone (the guard against "the
 * click does nothing"). Empty while a candidate is clickable, nothing is filtered or the canvas has
 * no filter.
 */
export function filteredPicksAt(canvas: HTMLCanvasElement, event: MouseEvent): string[] {
  const filter = filters.get(canvas)
  if (!filter) return []
  const picks = pickAt(canvas, event, { mode: 'select' })
  if (firstClickable(picks)) return []
  return picks.flatMap((candidate) => (filter(candidate.itemId) ? [candidate.itemId] : []))
}

/**
 * What a kind changes in a marquee's ids by the view's state, e.g. member cuts, which join only
 * while their outlines show and alone in Edit member.
 */
export type PickMarqueeRule = (ids: string[], rect: MarqueeRect) => string[]

const marqueeRules = canvasMap<Set<PickMarqueeRule>>()

/** Adds a marquee rule to the canvas; returns what removes it. */
export function addPickMarqueeRule(canvas: HTMLCanvasElement, rule: PickMarqueeRule): () => void {
  let rules = marqueeRules.get(canvas)
  if (!rules) marqueeRules.set(canvas, (rules = new Set()))
  rules.add(rule)
  return () => void rules.delete(rule)
}

/** A window that holds everything a canvas draws (canvas pixels). */
const WHOLE_CANVAS: MarqueeRect = {
  left: -1e7,
  top: -1e7,
  right: 1e7,
  bottom: 1e7,
  crossing: false,
}

/**
 * The marquee's ids with the members of group instances taken as their instance, named once where
 * its first member stood.
 *
 * - A crossing marquee (`all` null) selects an instance when it touches any member.
 * - A window marquee selects an instance only when all its members are wholly inside: every member
 *   the view can marquee at all (`all`: the ids of a window around the whole view) is among `hit`.
 *   A member the view does not draw is not asked for. An instance with a member outside is left
 *   out, with its members.
 */
export function groupMarqueeIds(
  hit: readonly string[],
  memberOf: PickGroups['memberOf'],
  all: (() => readonly string[]) | null,
): string[] {
  const owners = hit.map((id) => memberOf(id))
  if (!owners.some(Boolean)) return [...hit]
  let whole: Set<string> | null = null
  if (all) {
    const inside = new Set(owners.flatMap((owner) => (owner ? [owner.memberId] : [])))
    whole = new Set(owners.flatMap((owner) => (owner ? [owner.groupId] : [])))
    for (const id of all()) {
      const owner = memberOf(id)
      if (owner && !inside.has(owner.memberId)) whole.delete(owner.groupId)
    }
  }
  const ids = new Set<string>()
  hit.forEach((id, index) => {
    const owner = owners[index]
    if (!owner) ids.add(id)
    else if (!whole || whole.has(owner.groupId)) ids.add(owner.groupId)
  })
  return [...ids]
}

/**
 * Marquee ids of `layers`, in layer order; a member of a group instance counts as its instance,
 * named once: a crossing marquee on any member it touches, a window marquee when it holds every
 * member the view draws (`groupMarqueeIds`).
 */
export function marqueeAt(
  canvas: HTMLCanvasElement,
  rect: MarqueeRect,
  layers: readonly PickLayer[] = PICK_LAYERS,
): string[] {
  const filter = filters.get(canvas),
    groups = pickGroups.get(canvas)
  const marquee = (area: MarqueeRect) =>
    layers.flatMap((layer) => providerOf(canvas, layer)?.marquee?.(area) ?? [])
  const owners = pickOwners.get(canvas)
  const hit = owners
    ? [...new Set(marquee(rect).map((id) => owners.ownerOf(id) ?? id))]
    : marquee(rect)
  // Layer selection mode takes the layers of the owners the marquee meets.
  const layerMode = layerModes.get(canvas)
  if (layerMode) return layerMode.layersOf(hit)
  let ids = groups
    ? groupMarqueeIds(hit, groups.memberOf, rect.crossing ? null : () => marquee(WHOLE_CANVAS))
    : hit
  for (const marqueeRule of marqueeRules.get(canvas) ?? []) ids = marqueeRule(ids, rect)
  return filter ? ids.filter((id) => !filter(id)) : ids
}

/**
 * Whether `layer` claims this press. A layer may pick to answer (the section markers ask for the
 * item under the pointer), so a press's question is a span of its own (`pick.pointerDown`).
 */
export function layerOwnsPointer(
  canvas: HTMLCanvasElement,
  layer: PickLayer,
  event: MouseEvent,
): boolean {
  const provider = providerOf(canvas, layer)
  if (!provider?.owns) return false
  if (event.type !== 'pointerdown') return provider.owns(event)
  return span('pick.pointerDown', () => provider.owns!(event))
}

/** The item Tab cycling made current on the canvas, if any. */
export const cycledItemOn = (canvas: HTMLCanvasElement): string | null =>
  cycledIds.get(canvas) ?? null

/** Tells every layer which candidate Tab cycling made current (null clears all). */
export function notifyCycled(canvas: HTMLCanvasElement, candidate: PickCandidate | null): void {
  // A layer may offer other candidates once one of its own is cycled (or no longer is).
  if (candidate || cycledIds.has(canvas)) changed()
  if (candidate) cycledIds.set(canvas, candidate.itemId)
  else cycledIds.delete(canvas)
  for (const layer of PICK_LAYERS)
    providerOf(canvas, layer)?.cycled?.(
      candidate?.layer === layer ? candidate.itemId : null,
      candidate?.layer === layer ? candidate.key : undefined,
      candidate?.layer === layer && candidate.kind === 'item' ? candidate.set?.ids : undefined,
    )
}

/**
 * Tells every layer which item the viewport's hover shows (`candidates`: the ordered select
 * candidates under the pointer; empty clears): the first clickable one, to the layer that made it.
 */
export function notifyHovered(
  canvas: HTMLCanvasElement,
  candidates: readonly PickCandidate[],
): void {
  const top = firstClickable(candidates) as PickCandidate | null
  const id = top?.kind === 'item' ? top.itemId : null
  for (const layer of PICK_LAYERS)
    providerOf(canvas, layer)?.hovered?.(top?.layer === layer ? id : null)
}
