/**
 * The eyes of the Zones section: what a click does to a tab's hidden set and to the Zones layer. A
 * zone's eye reads its own `markup` entry; every eye reads hidden while the layer is off, and a
 * click then turns the layer on and hides every other zone, so only what was clicked shows. Pure:
 * the app runs the layer's one undoable step.
 */
import {
  type EyeState,
  type HideIsolateState,
  type HideMode,
  markupEntryMode,
  setMarkupsEye,
} from '../view/hide-isolate'

/** What an eye of zone `zoneId` reads. */
export const zoneEyeMode = (
  state: HideIsolateState,
  layerOff: boolean,
  zoneId: string,
): HideMode | null => (layerOff ? 'hide' : markupEntryMode(state, zoneId))

export interface ZoneEyeClick {
  /** The Zones layer is switched off in the document. */
  layerOff: boolean
  /** The zones of the row clicked. */
  zoneIds: readonly string[]
  /** What the row's eye asks for; ignored while the layer is off, when they show. */
  eye: EyeState
  /** Every zone of the tab's query, on sheets not loaded too. */
  everyZoneId: readonly string[]
}

/** The hidden set after an eye's click, and whether the Zones layer has to be turned on first. */
export function zoneEyeClick(
  state: HideIsolateState,
  { layerOff, zoneIds, eye, everyZoneId }: ZoneEyeClick,
): { state: HideIsolateState; turnLayerOn: boolean } {
  if (!layerOff) return { state: setMarkupsEye(state, zoneIds, eye), turnLayerOn: false }
  const clicked = new Set(zoneIds)
  const others = everyZoneId.filter((id) => !clicked.has(id))
  return {
    state: setMarkupsEye(setMarkupsEye(state, zoneIds, 'shown'), others, 'hidden'),
    turnLayerOn: true,
  }
}
