/**
 * Generated shoring part identity: the selection id of one generated part of a shoring layout,
 * `<layoutId>#shore:<encoded part id>`, as joist ids are `<hostId>#joist:…` (`./joist-id.ts`). The
 * part id is `ShoringPart.id` (`src/building/shoring/types.ts`): `<layoutId>/<role>/<source
 * id>[/<slot>]`. The layout id before the marker lets selection, hiding and locating resolve the
 * owning record without the layout.
 *
 * CONTRACT (coordinator).
 */

const MARKER = '#shore:'

export interface ShoreIdentity {
  layoutId: string
  /** `ShoringPart.id`. */
  partId: string
}

/** The selection id of generated part `partId` of layout `layoutId`. */
export function shoreSelectionId(key: ShoreIdentity): string {
  if (!key.layoutId || key.layoutId.includes('#') || !key.partId)
    throw new Error('Invalid shoring part identity')
  return `${key.layoutId}${MARKER}${encodeURIComponent(key.partId)}`
}

/** The identity in a shoring part selection id, or null for any other id. */
export function parseShoreId(id: string): ShoreIdentity | null {
  const i = id.indexOf(MARKER)
  if (i <= 0) return null
  const layoutId = id.slice(0, i)
  if (layoutId.includes('#')) return null
  try {
    const partId = decodeURIComponent(id.slice(i + MARKER.length))
    return partId ? { layoutId, partId } : null
  } catch {
    return null
  }
}

/** Whether `id` names a generated shoring part. */
export const isShoreId = (id: string): boolean => parseShoreId(id) !== null
