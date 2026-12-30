/** Semantic generated-member identity. Piece names are boundary anchors, never ordinals. */
import { JOIST_ROLES, type JoistRole } from '../framing'
export interface JoistIdentity {
  hostId: string
  layoutId: string
  stationMm?: number
  plane?: string
  role: JoistRole
  anchor?: string
  piece?: string
  ply?: number
}
/** The collections whose records generate framing members: where a member id's `hostId` is found. */
export const JOIST_HOST_COLLECTIONS = ['floors', 'roofs', 'joistSystems', 'walls'] as const
const MARKER = '#joist:'
/** The piece of a member on a roof line: this and the line's key (`roofMember`). */
const LINE_PIECE = 'line:'
/** The anchor of a drawn member (`DrawnMember.id` follows); its identity's role is always `added`. */
const DRAWN_ANCHOR = 'drawn:'
/**
 * The identity of ply `ply` of drawn member `drawnId`: built from its saved id only, so a change of
 * role, face or ends keeps its tags and dimensions.
 */
export const drawnJoistId = (
  key: Pick<JoistIdentity, 'hostId' | 'layoutId'>,
  drawnId: string,
  ply = 0,
): string =>
  joistSelectionId({
    hostId: key.hostId,
    layoutId: key.layoutId,
    role: 'added',
    anchor: DRAWN_ANCHOR + drawnId,
    ply,
  })
/** The saved id of the drawn member an identity names, or undefined. */
export const joistIdentityDrawn = (
  key: Pick<JoistIdentity, 'stationMm' | 'anchor'>,
): string | undefined =>
  key.stationMm === undefined && key.anchor?.startsWith(DRAWN_ANCHOR)
    ? key.anchor.slice(DRAWN_ANCHOR.length)
    : undefined
/**
 * The roof line a generated identity names, or undefined: a ridge, hip, flat edge, sub-fascia or
 * barge rafter has no station, and its anchor is the line's key.
 */
export const joistIdentityLine = (
  key: Pick<JoistIdentity, 'stationMm' | 'anchor' | 'piece'>,
): string | undefined =>
  key.stationMm === undefined && key.anchor && key.piece === LINE_PIECE + key.anchor
    ? key.anchor
    : undefined
export function joistSelectionId(key: JoistIdentity): string {
  if (
    !key.hostId ||
    key.hostId.includes('#') ||
    !key.layoutId ||
    !JOIST_ROLES.includes(key.role) ||
    (key.stationMm !== undefined && !Number.isFinite(key.stationMm)) ||
    (key.stationMm === undefined && !key.anchor) ||
    !Number.isInteger(key.ply ?? 0) ||
    (key.ply ?? 0) < 0
  )
    throw new Error('Invalid joist identity')
  const enc = (v: string | undefined) => encodeURIComponent(v ?? '')
  return `${key.hostId}${MARKER}${enc(key.layoutId)}:${enc(key.plane)}:${key.role}:${key.stationMm === undefined ? '' : Math.round(key.stationMm * 10)}:${enc(key.anchor)}:${enc(key.piece)}:${key.ply ?? 0}`
}
export const encodeJoistId = joistSelectionId
export function parseJoistId(id: string): JoistIdentity | null {
  const i = id.indexOf(MARKER)
  if (i <= 0 || id.slice(0, i).includes('#')) return null
  const fields = id.slice(i + MARKER.length).split(':')
  if (fields.length !== 7) return null
  try {
    const [layoutId, plane, role, station, anchor, piece, ply] = fields.map(decodeURIComponent)
    if (
      !layoutId ||
      !(JOIST_ROLES as readonly string[]).includes(role) ||
      !/^\d+$/.test(ply) ||
      (station !== '' && !/^-?\d+$/.test(station))
    )
      return null
    const key: JoistIdentity = {
      hostId: id.slice(0, i),
      layoutId,
      role: role as JoistRole,
      ply: Number(ply),
    }
    if (station !== '') {
      key.stationMm = Number(station) / 10
      if (!Number.isFinite(key.stationMm)) return null
    }
    if (plane) key.plane = plane
    if (anchor) key.anchor = anchor
    if (piece) key.piece = piece
    if (key.stationMm === undefined && !key.anchor) return null
    return key
  } catch {
    return null
  }
}
export function sameJoistIdentity(a: JoistIdentity, b: JoistIdentity, toleranceMm = 1): boolean {
  return (
    a.hostId === b.hostId &&
    a.layoutId === b.layoutId &&
    a.plane === b.plane &&
    a.role === b.role &&
    a.anchor === b.anchor &&
    a.piece === b.piece &&
    (a.ply ?? 0) === (b.ply ?? 0) &&
    (a.stationMm === undefined
      ? b.stationMm === undefined
      : b.stationMm !== undefined && Math.abs(a.stationMm - b.stationMm) <= toleranceMm)
  )
}
export function resolveJoistId<T extends { id: string }>(
  id: string,
  members: readonly T[],
  toleranceMm = 1,
): T | undefined {
  const key = parseJoistId(id)
  if (!key) return undefined
  return members.find((member) => {
    const candidate = parseJoistId(member.id)
    return candidate !== null && sameJoistIdentity(key, candidate, toleranceMm)
  })
}

/** Repoint a generated reference only when its physical host is copied. */
export function remapJoistId(id: string, ids: ReadonlyMap<string, string>): string | undefined {
  const key = parseJoistId(id)
  if (!key) return undefined
  const hostId = ids.get(key.hostId)
  if (!hostId) return undefined
  const copied = { ...key, hostId, layoutId: ids.get(key.layoutId) ?? key.layoutId }
  // A roof line's key is built from the roof's own vertex ids, which its copy keeps.
  // So are a drawn member's ids, which live inside its layout.
  if (joistIdentityLine(key) !== undefined || joistIdentityDrawn(key) !== undefined)
    return joistSelectionId(copied)
  return joistSelectionId({
    ...copied,
    ...(key.anchor ? { anchor: remapJoistAnchor(key.anchor, ids) } : {}),
    ...(key.piece ? { piece: remapJoistAnchor(key.piece, ids) } : {}),
  })
}
/** Edge, vertex and roof line identities stay local; cuts, regions and walls name copied records. */
export function remapJoistAnchor(anchor: string, ids: ReadonlyMap<string, string>): string {
  if (anchor.startsWith(LINE_PIECE)) return anchor
  return anchor
    .split('>')
    .map((part) => {
      for (const prefix of ['cut:', 'region:', 'wall:', '']) {
        if (!part.startsWith(prefix)) continue
        const rest = part.slice(prefix.length)
        for (const [source, target] of ids)
          if (rest === source || rest.startsWith(`${source}:`))
            return prefix + target + rest.slice(source.length)
      }
      return part
    })
    .join('>')
}
