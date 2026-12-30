/**
 * The review of Takeoff › Detect rooms and walls (decisions RM1): the rooms pass's results
 * (`detectRooms`) and its outputs (`roomOutputs`) turned into **proposals grouped by output** for
 * the review panel (`./room-review-panel.tsx`). Pure: no React, no document edits (accepting is
 * `./room-takeoff.ts`).
 *
 * - **Outputs** (RM5, Togal's list): Net area, Gross area, Footprint and Doors area (Areas); Wall
 *   centerline and Doors centerline (Lengths); Wall perimeter (Perimeters); Doors count (Counts).
 *   Each output has its markup kind, a tint and a target condition: an existing condition of that
 *   kind or a new one by name (`RoomTarget`).
 * - **Proposals:** a room per proposal for Net and Gross area (its name the subject, its
 *   confidence the pass's); a footprint part per proposal; walls by thickness per view (one
 *   Linear per run), the wall faces of a view (one Perimeter per loop), and doors by kind and width
 *   per view: Doors area and Doors centerline a Linear per door across its opening at the wall's
 *   centre, Doors area's with a Height (`PDF_ROOM_OUTPUTS.doorHeightRealMm`, 7'-0") so its
 *   quantity is the opening's elevation area, width × height (Togal's Doors Area: "calculated from
 *   door opening dimensions, often used to deduct openings from finishes"); one Count with a point
 *   per door.
 * - **Checked** by default: high and medium (RM6); low unchecked.
 * - **Merge** (RM1): two or more rooms of one page become one room, their outlines unioned
 *   (`unionRegionLoops`, gaps up to `PDF_DETECT_ROOMS.mergeCloseRealMm` closed); the Net and Gross
 *   proposals of the same rooms merge together. Refused when the union is not one outline (rooms
 *   that do not touch). `take_off_rooms` merges through the same function.
 * - **Accepting** is `./room-takeoff.ts`, shared with the agent's `take_off_rooms`.
 * - **Overlay:** what is checked in its output's tint; to check dashed orange, left out dashed gray;
 *   the selected rooms outlined with their openings; decided proposals are left out.
 */
import { PDF_DETECT_ROOMS, PDF_ROOM_OUTPUTS } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { type DisplayPreferences, formatDimensionLabel } from '../../units/display'
import type { DetectedRoom, DetectedRooms, RoomConfidence } from '../drawing/detect-rooms'
import type { FaceSegment } from '../drawing/face-map'
import type { RoomTag } from '../drawing/room-names'
import { ringArea, ringHolds } from '../drawing/region-raster'
import type { RoomOutputs } from '../drawing/room-outputs'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementKind } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { unionRegionLoops } from '../model/region-repair'
import { zoneLengthPreferences } from '../takeoff/zone-values'
import { ringCentroid } from '../markups/label-place'
import type { OverlayItem } from './panel-model'
import { pointsBox } from './point-box'
import { conditionTint } from './region-review'

/** Every output of the pass (RM5). */
export const ROOM_OUTPUT_IDS = [
  'net',
  'gross',
  'footprint',
  'doors-area',
  'wall-centerline',
  'wall-perimeter',
  'doors-centerline',
  'doors-count',
] as const
export type RoomOutput = (typeof ROOM_OUTPUT_IDS)[number]

export interface RoomOutputInfo {
  id: RoomOutput
  /** The name of the condition it makes, and the agent's word for it. */
  label: string
  /** What the dialog and the review call it, and what it gives. */
  title: string
  hint: string
  kind: Extract<
    PdfMeasurementKind,
    'measure-area' | 'measure-polylength' | 'measure-perimeter' | 'measure-count'
  >
  tint: string
}

/** The outputs in the review's order. */
export const ROOM_OUTPUTS: readonly RoomOutputInfo[] = Object.freeze([
  {
    id: 'net',
    label: 'Net area',
    title: 'Room areas',
    hint: 'Each room inside its walls, with its name',
    kind: 'measure-area',
    tint: '#1c7ed6',
  },
  {
    id: 'gross',
    label: 'Gross area',
    title: 'Room areas to wall centers',
    hint: 'Each room measured to the middle of its walls',
    kind: 'measure-area',
    tint: '#e8590c',
  },
  {
    id: 'footprint',
    label: 'Footprint',
    title: 'Floor outline',
    hint: 'The outside edge of the whole floor',
    kind: 'measure-area',
    tint: '#2f9e44',
  },
  // A Linear across each opening with a Height: its Wall area is width × height (see the file comment).
  {
    id: 'doors-area',
    label: 'Doors area',
    title: 'Door openings',
    hint: 'The wall area each door takes out',
    kind: 'measure-polylength',
    tint: '#ae3ec9',
  },
  {
    id: 'wall-centerline',
    label: 'Wall centerline',
    title: 'Walls',
    hint: 'Wall lengths, grouped by thickness',
    kind: 'measure-polylength',
    tint: '#f08c00',
  },
  {
    id: 'wall-perimeter',
    label: 'Wall perimeter',
    title: 'Wall faces',
    hint: 'The length around every wall',
    kind: 'measure-perimeter',
    tint: '#0c8599',
  },
  {
    id: 'doors-centerline',
    label: 'Doors centerline',
    title: 'Door widths',
    hint: 'The length of the door openings',
    kind: 'measure-polylength',
    tint: '#c2255c',
  },
  {
    id: 'doors-count',
    label: 'Doors count',
    title: 'Doors',
    hint: 'A count, grouped by width',
    kind: 'measure-count',
    tint: '#5f3dc4',
  },
])

export const roomOutputInfo = (id: RoomOutput): RoomOutputInfo =>
  ROOM_OUTPUTS.find((output) => output.id === id)!

/** Where an output's markups go: an existing condition, or a new one by name. */
export type RoomTarget = { conditionId: string } | { newName: string }

/** The geometry of a proposal, page mm, by what it becomes. */
export type RoomProposalGeometry =
  /** An Area per region. */
  | { kind: 'areas'; regions: { outer: Point2[]; holes: Point2[][] }[] }
  /** A Linear (`measure-polylength`) per line. */
  | { kind: 'lines'; lines: Point2[][] }
  /** A Perimeter per closed loop. */
  | { kind: 'loops'; loops: Point2[][] }
  /** One Count with a point each. */
  | { kind: 'points'; points: Point2[] }

export interface RoomProposal {
  /** `<output>|<source>`: stable across runs of the same page. */
  id: string
  output: RoomOutput
  pageId: string
  viewIndex: number
  /** The row's words: "OFFICE 101 · 32.0 m²". */
  text: string
  /** The markups' subject (a room's name, "Door 3'-0""), or null for the condition's. */
  subject: string | null
  level: RoomConfidence
  /** Why not high (the pass's reasons, in words). */
  reasons: string[]
  geometry: RoomProposalGeometry
  /** Real: m² (areas and Doors area), mm (other lines and loops), or a count. */
  quantity: number
  /**
   * Doors area: the openings' real height, mm; a new condition takes it, and each Linear its own
   * when the chosen condition has no Height.
   */
  heightMm?: number
  /** The rooms it stands for (Net and Gross area; several once merged). */
  roomIds?: string[]
  /** Rooms across a door or a virtual door (Merge, RM1). */
  touching?: string[]
  /** Its room tags when it holds several, and where its name stands: what Split parts and names. */
  tags?: RoomTag[]
  nameAt?: Point2
  /** Made by Merge or Split: the pass's rooms it was made from (`withPageProposals`). */
  passRooms?: string[]
  /** Named by the user in the review (`renameRoom`): kept when the page is read again. */
  renamed?: true
  /** Where the area's label goes when its own place would cover the room's name, page mm. */
  labelAt?: Point2
  /** A room's virtual doors, chords and door jambs, page mm (the overlay's dotted lines). */
  openings?: { virtualDoors: FaceSegment[]; chords: FaceSegment[]; doors: FaceSegment[] }
  /** Real mm per paper mm of its view. */
  ratio: number
  /** Made by Merge from these proposals. */
  mergedFrom?: string[]
}

/** How the proposals write lengths and areas (the document's units). */
export interface RoomTextFormat {
  length(mm: number): string
  area(m2: number): string
}

export const METRIC_ROOM_FORMAT: RoomTextFormat = {
  length: (mm) => (mm >= 1000 ? `${(mm / 1000).toFixed(2)} m` : `${Math.round(mm)} mm`),
  area: (m2) => `${m2.toFixed(1)} m²`,
}

/** Lengths and areas in the page's units (`zoneLengthPreferences`): m² in metric, sf otherwise. */
export function roomTextFormat(document: PdfDocument | null, pageId: string): RoomTextFormat {
  const prefs: DisplayPreferences | null = document ? zoneLengthPreferences(document, pageId) : null
  const metric = !prefs || prefs.displayUnits === 'metric' || prefs.displayUnits === 'meters'
  return {
    length: (mm) => (prefs ? formatDimensionLabel(mm, prefs) : `${Math.round(mm)} mm`),
    area: (m2) =>
      metric ? `${m2.toFixed(1)} m²` : `${Math.round(m2 * 10.7639).toLocaleString('en-US')} sf`,
  }
}

const REASON_TEXT: Record<string, string> = {
  'virtual-doors': 'split at an opening',
  'no-opening': 'no door found',
  'open-neighbour': 'may run into an open area',
  'unusual-shape': 'unusual shape',
  hatched: 'hatched on the drawing',
  'few-walls': 'walls missing on some sides',
  'two-names': 'has two room names',
}

/** What a room without a name is called in the review. */
export const UNNAMED_ROOM = 'Unnamed room'

/** One page's results as the job returns them. */
export interface RoomPageResult {
  pageId: string
  rooms: DetectedRooms
  outputs?: RoomOutputs | null
}

const ringM2 = (ring: readonly Point2[], ratio: number) =>
  (Math.abs(ringArea(ring)) * ratio * ratio) / 1e6

export const regionM2 = (region: { outer: Point2[]; holes: Point2[][] }, ratio: number) =>
  Math.max(0, ringM2(region.outer, ratio) - region.holes.reduce((s, h) => s + ringM2(h, ratio), 0))

const roomText = (room: Pick<DetectedRoom, 'label'>, m2: number, format: RoomTextFormat) =>
  `${room.label ?? UNNAMED_ROOM} · ${format.area(m2)}`

/**
 * An area's label stands at its outline's centroid, where the drawing has the room's name: then it
 * goes under the name, or over it where only that is inside the room.
 */
export function labelClearOf(
  outer: readonly Point2[],
  name: Point2 | null | undefined,
): { labelAt?: Point2 } {
  if (!name) return {}
  const home = ringCentroid(outer)
  const { labelNearMm: near, labelClearMm: clear } = PDF_DETECT_ROOMS
  if (Math.abs(home.x - name.x) > near || Math.abs(home.y - name.y) > clear) return {}
  const spots = [
    { x: name.x, y: name.y - clear },
    { x: name.x, y: name.y + clear },
  ]
  const at = spots.find((spot) => ringHolds(outer, spot))
  return at ? { labelAt: at } : {}
}

/** The words of a door kind and width: "Door 3'-0"", "Double door 6'-0"". */
const doorWords = (kind: 'single' | 'double', widthRealMm: number, format: RoomTextFormat) =>
  `${kind === 'double' ? 'Double door' : 'Door'} ${format.length(widthRealMm)}`

/** Doors are counted by width to the inch. */
const doorWidthKey = (mm: number) => Math.round(mm / 25.4)

/**
 * The proposals of `results` for the outputs asked (see the file comment), in output order then
 * page and view order.
 */
export function roomProposals(
  results: readonly RoomPageResult[],
  outputs: readonly RoomOutput[],
  format: RoomTextFormat = METRIC_ROOM_FORMAT,
): RoomProposal[] {
  const asked = new Set(outputs)
  const out: RoomProposal[] = []
  for (const result of results) {
    for (const view of result.rooms.views) {
      if (view.skipped || !view.ratio) continue
      const ratio = view.ratio
      for (const room of view.rooms) {
        const reasons = room.reasons.flatMap((reason) => REASON_TEXT[reason] ?? [])
        const openings = {
          virtualDoors: room.virtualDoors,
          chords: room.chords,
          doors: room.doors.map((door) => ({ a: door.a, b: door.b })),
        }
        const base = {
          pageId: result.pageId,
          viewIndex: view.viewIndex,
          subject: room.label,
          level: room.confidence,
          reasons,
          roomIds: [room.id],
          touching: room.touching,
          openings,
          ratio,
          ...labelClearOf(room.net.outer, room.nameAt),
          ...(room.nameAt ? { nameAt: room.nameAt } : {}),
          ...(room.tags ? { tags: room.tags } : {}),
        }
        if (asked.has('net'))
          out.push({
            ...base,
            id: `net|${room.id}`,
            output: 'net',
            text: roomText(room, room.net.m2, format),
            geometry: {
              kind: 'areas',
              regions: [{ outer: room.net.outer, holes: room.net.holes }],
            },
            quantity: room.net.m2,
          })
        if (asked.has('gross') && room.gross)
          out.push({
            ...base,
            id: `gross|${room.id}`,
            output: 'gross',
            text: roomText(room, room.gross.m2, format),
            geometry: {
              kind: 'areas',
              regions: [{ outer: room.gross.outer, holes: room.gross.holes }],
            },
            quantity: room.gross.m2,
            reasons:
              room.grossStatus === 'partial' ? [...reasons, 'some walls not found'] : reasons,
          })
      }
    }
    const readViews = new Set(
      result.rooms.views.filter((view) => !view.skipped).map((view) => view.viewIndex),
    )
    for (const view of result.outputs?.views ?? []) {
      if (!readViews.has(view.viewIndex)) continue
      const key = `${result.pageId}:v${view.viewIndex}`
      const ratio = view.ratio
      const at = { pageId: result.pageId, viewIndex: view.viewIndex, ratio, reasons: [] }
      if (asked.has('footprint') && view.footprint)
        view.footprint.parts.forEach((part, i) =>
          out.push({
            ...at,
            id: `footprint|${key}:${i}`,
            output: 'footprint',
            text: `Footprint · ${format.area(part.areaM2)}`,
            subject: null,
            level: 'medium',
            geometry: { kind: 'areas', regions: [{ outer: part.outer, holes: [] }] },
            quantity: part.areaM2,
          }),
        )
      if (asked.has('wall-centerline')) {
        const byThickness = new Map<number, typeof view.wallRuns>()
        for (const run of view.wallRuns) {
          // Thicknesses read within an inch are one wall type.
          const t = Math.round(run.thicknessRealMm / 25.4) * 25.4
          const list = byThickness.get(t)
          if (list) list.push(run)
          else byThickness.set(t, [run])
        }
        for (const [t, runs] of [...byThickness.entries()].sort((a, b) => b[0] - a[0])) {
          const length = runs.reduce((sum, run) => sum + run.lengthRealMm, 0)
          out.push({
            ...at,
            id: `wall-centerline|${key}:${Math.round(t / 25.4)}in`,
            output: 'wall-centerline',
            text: `Walls ${format.length(t)}: ${runs.length} run${runs.length === 1 ? '' : 's'} · ${format.length(length)}`,
            subject: `Wall ${format.length(t)}`,
            level: 'high',
            geometry: {
              kind: 'lines',
              lines: runs.map((run) =>
                run.closed && run.points.length > 2 ? [...run.points, run.points[0]] : run.points,
              ),
            },
            quantity: length,
          })
        }
      }
      if (asked.has('wall-perimeter') && view.wallFaces.length) {
        const length = view.wallFaces.reduce((sum, loop) => sum + loop.lengthRealMm, 0)
        out.push({
          ...at,
          id: `wall-perimeter|${key}`,
          output: 'wall-perimeter',
          text: `Wall faces: ${view.wallFaces.length} loop${view.wallFaces.length === 1 ? '' : 's'} · ${format.length(length)}`,
          subject: null,
          level: 'medium',
          geometry: { kind: 'loops', loops: view.wallFaces.map((loop) => loop.points) },
          quantity: length,
        })
      }
      // Doors by kind and width.
      const doorGroups = new Map<string, typeof view.doors>()
      for (const door of view.doors) {
        const k = `${door.kind}:${doorWidthKey(door.widthRealMm)}`
        const list = doorGroups.get(k)
        if (list) list.push(door)
        else doorGroups.set(k, [door])
      }
      const groups = [...doorGroups.entries()].sort(
        (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
      )
      for (const [k, doors] of groups) {
        const { kind } = doors[0]
        const width = doorWidthKey(doors[0].widthRealMm) * 25.4
        const words = doorWords(kind, width, format)
        const n = doors.length
        if (asked.has('doors-area')) {
          const height = PDF_ROOM_OUTPUTS.doorHeightRealMm
          const m2 = doors.reduce((sum, door) => sum + (door.widthRealMm * height) / 1e6, 0)
          out.push({
            ...at,
            id: `doors-area|${key}:${k}`,
            output: 'doors-area',
            text: `${words} × ${n} · ${format.area(m2)}`,
            subject: words,
            level: 'high',
            geometry: {
              kind: 'lines',
              lines: doors.map((door) => [door.centerline.a, door.centerline.b]),
            },
            quantity: m2,
            heightMm: height,
          })
        }
        if (asked.has('doors-centerline')) {
          const length = doors.reduce((sum, door) => sum + door.widthRealMm, 0)
          out.push({
            ...at,
            id: `doors-centerline|${key}:${k}`,
            output: 'doors-centerline',
            text: `${words} × ${n} · ${format.length(length)}`,
            subject: words,
            level: 'high',
            geometry: {
              kind: 'lines',
              lines: doors.map((door) => [door.centerline.a, door.centerline.b]),
            },
            quantity: length,
          })
        }
        if (asked.has('doors-count'))
          out.push({
            ...at,
            id: `doors-count|${key}:${k}`,
            output: 'doors-count',
            text: `${words} × ${n}`,
            subject: words,
            level: 'high',
            geometry: {
              kind: 'points',
              points: doors.map((door) => ({
                x: (door.centerline.a.x + door.centerline.b.x) / 2,
                y: (door.centerline.a.y + door.centerline.b.y) / 2,
              })),
            },
            quantity: n,
          })
      }
    }
  }
  const order = new Map(ROOM_OUTPUT_IDS.map((id, i) => [id, i]))
  return out
    .map((proposal, i) => ({ proposal, i }))
    .sort((a, b) => order.get(a.proposal.output)! - order.get(b.proposal.output)! || a.i - b.i)
    .map((item) => item.proposal)
}

// ── Review state (pure parts) ────────────────────────────────────────────────────────────────

/** What became of a proposal: accepted (its markups), or rejected. */
export type RoomDecision = { accepted: string[] } | 'rejected'

/**
 * Whether a proposal is decided: rejected, or accepted with one of its markups still in the
 * document (an undone accept makes it open again).
 */
export function roomDecided(
  decision: RoomDecision | undefined,
  document: Pick<PdfDocument, 'records'> | null,
): 'accepted' | 'rejected' | null {
  if (!decision) return null
  if (decision === 'rejected') return 'rejected'
  if (!document) return 'accepted'
  const ids = new Set(decision.accepted)
  return document.records.markups.some((markup) => ids.has(markup.id)) ? 'accepted' : null
}

/** The proposals still open (neither accepted nor rejected; merged ones replaced). */
export function openRoomProposals(
  proposals: readonly RoomProposal[],
  decisions: Readonly<Record<string, RoomDecision>>,
  document: Pick<PdfDocument, 'records'> | null,
): RoomProposal[] {
  return proposals.filter((proposal) => !roomDecided(decisions[proposal.id], document))
}

/** The checked proposals: the user's choice, else the open high and medium ones (RM6). */
export function checkedRoomIds(
  checked: ReadonlySet<string> | null,
  open: readonly RoomProposal[],
): Set<string> {
  if (checked) {
    const ids = new Set(open.map((proposal) => proposal.id))
    return new Set([...checked].filter((id) => ids.has(id)))
  }
  return new Set(open.filter((proposal) => proposal.level !== 'low').map((proposal) => proposal.id))
}

/**
 * `checked` with a proposal turned on or off, and with it the same rooms' other outline (Net and
 * Gross area go together).
 */
export function withRoomsChecked(
  checked: ReadonlySet<string>,
  open: readonly RoomProposal[],
  ids: readonly string[],
  on: boolean,
): Set<string> {
  const wanted = new Set(ids)
  const rooms = new Set(
    open
      .filter((proposal) => wanted.has(proposal.id))
      .flatMap((proposal) => proposal.roomIds ?? []),
  )
  const next = new Set(checked)
  for (const proposal of open) {
    if (!wanted.has(proposal.id) && !proposal.roomIds?.some((id) => rooms.has(id))) continue
    if (on) next.add(proposal.id)
    else next.delete(proposal.id)
  }
  return next
}

/**
 * The review after a click on a proposal on the drawing: it goes in or out of what is added and is
 * the selected one; with Shift or ⌘/Ctrl (`additive`) only the selection changes, for Merge.
 */
export function roomClicked(
  state: {
    proposals: readonly RoomProposal[]
    decisions: Readonly<Record<string, RoomDecision>>
    checked: ReadonlySet<string> | null
    selected: string[]
  },
  id: string,
  additive: boolean,
  document: Pick<PdfDocument, 'records'> | null,
): { selected: string[]; checked?: Set<string> } {
  if (additive)
    return {
      selected: state.selected.includes(id)
        ? state.selected.filter((other) => other !== id)
        : [...state.selected, id],
    }
  const open = openRoomProposals(state.proposals, state.decisions, document)
  const checked = checkedRoomIds(state.checked, open)
  return { selected: [id], checked: withRoomsChecked(checked, open, [id], !checked.has(id)) }
}

/** Every proposal of the rooms of `id` with the name typed for them; an empty name takes it away. */
export function renameRoom(
  proposals: readonly RoomProposal[],
  id: string,
  name: string,
  format: RoomTextFormat = METRIC_ROOM_FORMAT,
): RoomProposal[] {
  const target = proposals.find((proposal) => proposal.id === id)
  const rooms = new Set(target?.roomIds)
  const subject = name.trim().replace(/\s+/g, ' ') || null
  return proposals.map((proposal) =>
    proposal.roomIds?.some((room) => rooms.has(room))
      ? {
          ...proposal,
          subject,
          text: `${subject ?? UNNAMED_ROOM} · ${format.area(proposal.quantity)}`,
          renamed: true as const,
        }
      : proposal,
  )
}

/** A part of an output's list in the review: what needs a look first. */
export interface RoomReviewSection {
  id: 'check' | 'named' | 'unnamed' | 'all'
  title: string
  proposals: RoomProposal[]
}

/** An output's proposals as the review lists them: rooms to check, named ones, the others. */
export function roomSections(group: RoomReviewGroup): RoomReviewSection[] {
  if (group.output.id !== 'net' && group.output.id !== 'gross')
    return group.proposals.length
      ? [{ id: 'all', title: group.output.title, proposals: group.proposals }]
      : []
  const byName = (a: RoomProposal, b: RoomProposal) =>
    (a.subject ?? '').localeCompare(b.subject ?? '', 'en-US', { numeric: true })
  const low = group.proposals.filter((proposal) => proposal.level === 'low')
  const rest = group.proposals.filter((proposal) => proposal.level !== 'low')
  const sections: RoomReviewSection[] = [
    {
      id: 'check',
      title: 'Check these',
      // Named ones first: they are rooms more often.
      proposals: [...low.filter((p) => p.subject).sort(byName), ...low.filter((p) => !p.subject)],
    },
    { id: 'named', title: 'Rooms', proposals: rest.filter((p) => p.subject).sort(byName) },
    {
      id: 'unnamed',
      title: 'Rooms without a name',
      proposals: rest.filter((p) => !p.subject).sort((a, b) => b.quantity - a.quantity),
    },
  ]
  return sections.filter((section) => section.proposals.length)
}

/** What the add button takes, in words: "4 rooms and 3 doors". */
export function roomsInWords(proposals: readonly RoomProposal[]): string {
  const rooms = new Set(
    proposals
      .filter((p) => p.output === 'net' || p.output === 'gross')
      .map((p) => (p.roomIds ?? [p.id]).join('+')),
  ).size
  const of = (id: RoomOutput) => proposals.filter((p) => p.output === id)
  const doors = Math.max(
    0,
    ...(['doors-count', 'doors-centerline', 'doors-area'] as const).map((id) =>
      of(id).reduce(
        (sum, p) =>
          sum +
          (p.geometry.kind === 'points'
            ? p.geometry.points.length
            : p.geometry.kind === 'lines'
              ? p.geometry.lines.length
              : 0),
        0,
      ),
    ),
  )
  const parts = [
    ...(rooms ? [`${rooms} room${rooms === 1 ? '' : 's'}`] : []),
    ...(doors ? [`${doors} door${doors === 1 ? '' : 's'}`] : []),
    ...(of('wall-centerline').length || of('wall-perimeter').length ? ['walls'] : []),
    ...(of('footprint').length ? ['the floor outline'] : []),
  ]
  if (parts.length < 3) return parts.join(' and ')
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

export interface RoomReviewGroup {
  output: RoomOutputInfo
  proposals: RoomProposal[]
  /** The condition it writes to: an existing one, or the name a new one gets. */
  condition: { id: string; name: string; existing: true } | { name: string; existing: false }
  /** Its tint: an existing condition's colour, else the output's. */
  tint: string
  /** The open proposals' total quantity (real m², mm or a count). */
  total: number
}

/** The default target of an output: a condition of its kind named like it, else a new one. */
export function defaultRoomTarget(
  document: Pick<PdfDocument, 'records'> | null,
  output: RoomOutput,
): RoomTarget {
  const info = roomOutputInfo(output)
  const found = conditionsFor(document, info.kind).find(
    (type) => type.name.trim().toLowerCase() === info.label.toLowerCase(),
  )
  return found ? { conditionId: found.id } : { newName: info.label }
}

/** The conditions an output can write to (its markup kind). */
export const conditionsFor = (
  document: Pick<PdfDocument, 'records'> | null,
  kind: RoomOutputInfo['kind'],
): PdfMeasurementType[] =>
  (document?.records.measurementTypes ?? []).filter((type) => type.kind === kind)

/** The target as the review shows it, resolved against the document (a lost condition: new). */
export function resolveRoomTarget(
  document: Pick<PdfDocument, 'records'> | null,
  output: RoomOutput,
  target: RoomTarget | undefined,
): RoomReviewGroup['condition'] {
  const info = roomOutputInfo(output)
  const chosen = target ?? defaultRoomTarget(document, output)
  if ('conditionId' in chosen) {
    const type = conditionsFor(document, info.kind).find((t) => t.id === chosen.conditionId)
    if (type) return { id: type.id, name: type.name, existing: true }
    return { name: info.label, existing: false }
  }
  return { name: chosen.newName.trim() || info.label, existing: false }
}

/** The open proposals grouped by output, in output order. */
export function roomGroups(
  open: readonly RoomProposal[],
  document: Pick<PdfDocument, 'records'> | null,
  targets: Readonly<Partial<Record<RoomOutput, RoomTarget>>>,
  outputs: readonly RoomOutput[] = ROOM_OUTPUT_IDS,
): RoomReviewGroup[] {
  const asked = new Set(outputs)
  return ROOM_OUTPUTS.filter((info) => asked.has(info.id)).map((info) => {
    const proposals = open.filter((proposal) => proposal.output === info.id)
    const condition = resolveRoomTarget(document, info.id, targets[info.id])
    const existing = condition.existing
      ? document?.records.measurementTypes.find((type) => type.id === condition.id)
      : null
    return {
      output: info,
      proposals,
      condition,
      tint: (existing && conditionTint(existing)) || info.tint,
      total: proposals.reduce((sum, proposal) => sum + proposal.quantity, 0),
    }
  })
}

// ── Merge (RM1) ──────────────────────────────────────────────────────────────────────────────

export type RoomMerge =
  | {
      /** The merged proposals, one per room output present (Net, Gross). */
      merged: RoomProposal[]
      /** The proposals they replace. */
      replaced: string[]
    }
  | { refusal: string }

/**
 * Merges the rooms of the proposals `ids` (Net or Gross area, one page): for each of Net and
 * Gross, the proposals of those rooms become one, their outlines unioned (see the file comment).
 */
export function mergeRoomProposals(
  proposals: readonly RoomProposal[],
  ids: readonly string[],
  format: RoomTextFormat = METRIC_ROOM_FORMAT,
): RoomMerge {
  const wanted = new Set(ids)
  const picked = proposals.filter(
    (proposal) =>
      wanted.has(proposal.id) && (proposal.output === 'net' || proposal.output === 'gross'),
  )
  const roomIds = new Set(picked.flatMap((proposal) => proposal.roomIds ?? []))
  if (roomIds.size < 2) return { refusal: 'Select two or more rooms to merge.' }
  if (new Set(picked.map((proposal) => proposal.pageId)).size > 1)
    return { refusal: 'Rooms on different pages cannot be merged.' }
  const merged: RoomProposal[] = []
  const replaced: string[] = []
  for (const output of ['net', 'gross'] as const) {
    const parts = proposals.filter(
      (proposal) =>
        proposal.output === output && (proposal.roomIds ?? []).some((id) => roomIds.has(id)),
    )
    if (parts.length < 2) continue
    const ratio = parts[0].ratio
    const region = unionRegion(
      parts.flatMap((part) => (part.geometry.kind === 'areas' ? part.geometry.regions : [])),
      PDF_DETECT_ROOMS.mergeCloseRealMm / ratio,
    )
    if (!region)
      return { refusal: 'These rooms do not touch: only rooms side by side can be merged.' }
    const m2 = regionM2(region, ratio)
    // The largest room's name first.
    const names = [
      ...new Set(
        [...parts]
          .sort((a, b) => b.quantity - a.quantity)
          .flatMap((part) => (part.subject ? [part.subject] : [])),
      ),
    ]
    const label = names.length ? names.join(' + ') : null
    const nameAt = parts.find((part) => part.subject === names[0])?.nameAt
    // The names it holds, for Split.
    const tags = parts.flatMap(
      (part) =>
        part.tags ?? (part.subject && part.nameAt ? [{ ...part.nameAt, text: part.subject }] : []),
    )
    const allRooms = [...new Set(parts.flatMap((part) => part.roomIds ?? []))]
    const levels: RoomConfidence[] = ['high', 'medium', 'low']
    merged.push({
      id: `${output}|merge:${allRooms.sort().join('+')}`,
      output,
      pageId: parts[0].pageId,
      viewIndex: parts[0].viewIndex,
      text: `${label ?? UNNAMED_ROOM} · ${format.area(m2)}`,
      subject: names[0] ?? null,
      // Merged by the user: as sure as its surest part.
      level: levels[Math.min(...parts.map((part) => levels.indexOf(part.level)))],
      reasons: [],
      geometry: { kind: 'areas', regions: [region] },
      quantity: m2,
      roomIds: allRooms,
      touching: [
        ...new Set(parts.flatMap((part) => part.touching ?? []).filter((id) => !roomIds.has(id))),
      ],
      openings: {
        virtualDoors: parts.flatMap((part) => part.openings?.virtualDoors ?? []),
        chords: parts.flatMap((part) => part.openings?.chords ?? []),
        doors: parts.flatMap((part) => part.openings?.doors ?? []),
      },
      ratio,
      mergedFrom: parts.map((part) => part.id),
      passRooms: [...new Set(parts.flatMap((part) => part.passRooms ?? part.roomIds ?? []))],
      ...labelClearOf(region.outer, nameAt),
      ...(nameAt ? { nameAt } : {}),
      ...(tags.length > 1 ? { tags } : {}),
    })
    replaced.push(...parts.map((part) => part.id))
  }
  if (!merged.length) return { refusal: 'Select two or more rooms to merge.' }
  return { merged, replaced }
}

/**
 * Regions as one (`unionRegionLoops`: touching outlines joined, gaps up to `closeMm` page mm
 * closed), or null when they are not one outline.
 */
export function unionRegion(
  regions: readonly { outer: Point2[]; holes: Point2[][] }[],
  closeMm: number,
): { outer: Point2[]; holes: Point2[][] } | null {
  const loops = unionRegionLoops(
    regions.map((region) => [region.outer, ...region.holes]),
    closeMm,
  )
  if (!loops?.length) return null
  // One outline: one loop holds every other (its holes); an island in a hole is a second part.
  const outer = loops.reduce((best, loop) =>
    Math.abs(ringArea(loop)) > Math.abs(ringArea(best)) ? loop : best,
  )
  const holes = loops.filter((loop) => loop !== outer)
  if (holes.some((hole) => !ringHolds(outer, hole[0]))) return null
  if (holes.some((hole, i) => holes.some((other, j) => j !== i && ringHolds(other, hole[0]))))
    return null
  const xy = (ring: readonly Point2[]) => ring.map((p) => ({ x: p.x, y: p.y }))
  const ccw = (ring: Point2[], counterclockwise: boolean) =>
    ringArea(ring) > 0 === counterclockwise ? ring : ring.reverse()
  return { outer: ccw(xy(outer), true), holes: holes.map((hole) => ccw(xy(hole), false)) }
}

/** The proposals with a merge applied: the merged ones where the first replaced one stood. */
export function applyRoomMerge(
  proposals: readonly RoomProposal[],
  merge: Extract<RoomMerge, { merged: RoomProposal[] }>,
): RoomProposal[] {
  const replaced = new Set(merge.replaced)
  const out: RoomProposal[] = []
  const placed = new Set<string>()
  for (const proposal of proposals) {
    if (!replaced.has(proposal.id)) {
      out.push(proposal)
      continue
    }
    const into = merge.merged.find((item) => item.mergedFrom?.includes(proposal.id))
    if (into && !placed.has(into.id)) {
      placed.add(into.id)
      out.push(into)
    }
  }
  return out
}

/**
 * The review's proposals with one page's arriving: that page's proposals replaced by `fresh`, the
 * other pages' untouched, so the user's edits survive pages arriving and Detect again (ids are
 * stable across runs; rejections and accepts are decisions by id and stay with the state). Rooms
 * the user merged or split (`passRooms`) stay so while every room they were made from is proposed
 * again in their output, standing where the first of those stands; otherwise the pass's rooms come
 * back. Checks: the user's set keeps its ids, and a proposal new to the review is checked as by
 * default (high and medium, RM6). In output order, then the pages' order in `pageIds`.
 */
export function withPageProposals(
  current: { proposals: readonly RoomProposal[]; checked: ReadonlySet<string> | null },
  pageId: string,
  fresh: readonly RoomProposal[],
  pageIds: readonly string[],
): { proposals: RoomProposal[]; checked: Set<string> | null } {
  const freshRooms = new Map<RoomOutput, Set<string>>()
  for (const proposal of fresh)
    for (const room of proposal.roomIds ?? []) {
      const set = freshRooms.get(proposal.output) ?? new Set<string>()
      set.add(room)
      freshRooms.set(proposal.output, set)
    }
  const edits = new Set(
    current.proposals.filter((proposal) => proposal.pageId === pageId && proposal.passRooms),
  )
  // Without one of its rooms an edit is given up, and with it those that share a room with it.
  const gone = (proposal: RoomProposal, room: string) => !freshRooms.get(proposal.output)?.has(room)
  for (let before = -1; before !== edits.size; ) {
    before = edits.size
    for (const edit of edits)
      if (edit.passRooms!.some((room) => gone(edit, room))) {
        edits.delete(edit)
        for (const room of edit.passRooms!) freshRooms.get(edit.output)?.delete(room)
      }
  }
  const renamed = new Map(
    current.proposals.filter((p) => p.renamed && !p.passRooms).map((p) => [p.id, p]),
  )
  const page: RoomProposal[] = []
  const placed = new Set<RoomProposal>()
  for (const proposal of fresh) {
    const made = [...edits].filter(
      (edit) =>
        edit.output === proposal.output &&
        proposal.roomIds?.some((room) => edit.passRooms!.includes(room)),
    )
    if (made.length) {
      page.push(...made.filter((edit) => !placed.has(edit)))
      for (const edit of made) placed.add(edit)
      continue
    }
    const named = renamed.get(proposal.id)
    page.push(
      named
        ? {
            ...proposal,
            subject: named.subject,
            text: `${named.subject ?? UNNAMED_ROOM}${proposal.text.slice(proposal.text.lastIndexOf(' · '))}`,
            renamed: true,
          }
        : proposal,
    )
  }
  const order = new Map(ROOM_OUTPUT_IDS.map((id, i) => [id, i]))
  const pageAt = (id: string) => {
    const at = pageIds.indexOf(id)
    return at < 0 ? pageIds.length : at
  }
  const proposals = [...current.proposals.filter((p) => p.pageId !== pageId), ...page]
    .map((proposal, i) => ({ proposal, i }))
    .sort(
      (a, b) =>
        order.get(a.proposal.output)! - order.get(b.proposal.output)! ||
        pageAt(a.proposal.pageId) - pageAt(b.proposal.pageId) ||
        a.i - b.i,
    )
    .map((item) => item.proposal)
  if (!current.checked) return { proposals, checked: null }
  const known = new Set(current.proposals.map((proposal) => proposal.id))
  return {
    proposals,
    checked: new Set([
      ...current.checked,
      ...page.filter((p) => !known.has(p.id) && p.level !== 'low').map((p) => p.id),
    ]),
  }
}

// ── Overlay ──────────────────────────────────────────────────────────────────────────────────

/** Selected rooms' outlines. */
const SELECTED_TINT = '#212529'
/** Proposals to check, and those the user left out. */
export const ROOM_CHECK_TINT = '#f08c00'
const LEFT_OUT_TINT = '#868e96'
/** Virtual doors and chords. */
const OPENING_TINT = '#495057'

const ringLines = (ring: readonly Point2[]) =>
  ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length] }))

/**
 * The overlay of the open proposals, by page (see the file comment): areas filled in their group's
 * tint, lines and loops in the tint, counts as crosses. What is not checked is dashed: orange to
 * check, gray when left out. The selected rooms are outlined, with their openings: virtual doors
 * and chords dotted, door jambs solid.
 */
export function roomOverlayItems(
  groups: readonly RoomReviewGroup[],
  selected: readonly string[],
  checked: ReadonlySet<string>,
): Map<string, OverlayItem[]> {
  const byPage = new Map<string, OverlayItem[]>()
  const add = (pageId: string, item: OverlayItem) => {
    const list = byPage.get(pageId)
    if (list) list.push(item)
    else byPage.set(pageId, [item])
  }
  const chosen = new Set(selected)
  // The largest areas under the smaller ones: Footprint, Gross, Net, then the rest.
  const depth: Partial<Record<RoomOutput, number>> = { footprint: 0, gross: 1, net: 2 }
  const ordered = [...groups].sort((a, b) => (depth[a.output.id] ?? 3) - (depth[b.output.id] ?? 3))
  for (const group of ordered)
    for (const proposal of group.proposals) {
      const out = !checked.has(proposal.id)
      const tint = out ? (proposal.level === 'low' ? ROOM_CHECK_TINT : LEFT_OUT_TINT) : group.tint
      const geometry = proposal.geometry
      const base = {
        tab: 'issues' as const,
        label: proposal.text,
        atMm: null,
        rejected: out,
        tint,
      }
      if (geometry.kind === 'areas') {
        geometry.regions.forEach((region, i) =>
          add(proposal.pageId, {
            ...base,
            id: i ? `${proposal.id}#${i}` : proposal.id,
            kind: 'room',
            boxMm: pointsBox(region.outer),
            outlineMm: region.outer,
          }),
        )
        if (chosen.has(proposal.id))
          add(proposal.pageId, {
            ...base,
            id: `selected:${proposal.id}`,
            kind: 'edges',
            boxMm: null,
            rejected: false,
            tint: SELECTED_TINT,
            linesMm: geometry.regions.flatMap((region) => ringLines(region.outer)),
          })
      } else if (geometry.kind === 'lines' || geometry.kind === 'loops') {
        const paths = geometry.kind === 'lines' ? geometry.lines : geometry.loops
        paths.forEach((path, i) => {
          if (path.length < 2) return
          add(proposal.pageId, {
            ...base,
            id: `${proposal.id}#${i}`,
            kind: 'room-line',
            boxMm: null,
            pathMm: geometry.kind === 'loops' ? [...path, path[0]] : path,
          })
        })
      } else {
        // Counts: a cross at each point, 1.5 mm on paper.
        const r = 1.5
        add(proposal.pageId, {
          ...base,
          id: proposal.id,
          kind: 'edges',
          boxMm: null,
          rejected: false,
          linesMm: geometry.points.flatMap((p) => [
            { a: { x: p.x - r, y: p.y - r }, b: { x: p.x + r, y: p.y + r } },
            { a: { x: p.x - r, y: p.y + r }, b: { x: p.x + r, y: p.y - r } },
          ]),
        })
      }
      if (proposal.openings && chosen.has(proposal.id)) {
        const dotted = [...proposal.openings.virtualDoors, ...proposal.openings.chords]
        if (dotted.length)
          add(proposal.pageId, {
            ...base,
            id: `openings:${proposal.id}`,
            kind: 'edges',
            boxMm: null,
            rejected: false,
            tint: OPENING_TINT,
            linesMm: dotted.map((segment) => ({ a: segment.a, b: segment.b })),
            linePattern: 'dotted',
          })
        if (proposal.openings.doors.length)
          add(proposal.pageId, {
            ...base,
            id: `doors:${proposal.id}`,
            kind: 'edges',
            boxMm: null,
            rejected: false,
            linesMm: proposal.openings.doors.map((segment) => ({ a: segment.a, b: segment.b })),
          })
      }
    }
  return byPage
}

/** The proposal an overlay item stands for (`<id>#<n>` for a proposal's second region). */
export const roomProposalIdOf = (itemId: string) => itemId.replace(/#\d+$/, '')

/** The point to show a proposal at: its first region's or line's middle. */
export function roomProposalCentre(proposal: RoomProposal): Point2 | null {
  const g = proposal.geometry
  const points =
    g.kind === 'areas'
      ? (g.regions[0]?.outer ?? [])
      : g.kind === 'lines'
        ? g.lines.flat()
        : g.kind === 'loops'
          ? g.loops.flat()
          : g.points
  if (!points.length) return null
  const box = pointsBox(points)
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
}
