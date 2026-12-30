/**
 * Going to and selecting zones from the Zones section, wherever they lie: a project's sheet that is
 * not loaded is loaded first, because the page view's selection keeps only what its view holds
 * (`retain`, at its next change of markups): an id selected before its sheet is in would leave the
 * selection unseen.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { PageRef } from '../../persistence/page-ref'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfMarkup } from '../model/markup'
import type { SheetQuery } from '../store/types'
import { itemBox, pulseBox } from './condition-locate'
import { type ConditionPlace, zonePlaces } from './condition-places'

/**
 * Whether `id` is a zone of the store: the Markups List's Zones tab and a value chain name zones, and
 * `markups()` lists no zone rows, so a zone on a sheet not in the view has only this to go by.
 */
export const isZoneRow = (query: Pick<SheetQuery, 'zones'>, id: string): boolean =>
  query.zones().some((row) => row.id === id)

/** What the app gives them. */
export interface ZoneGoHost {
  query: SheetQuery
  ensureLoaded(refs: readonly PageRef[]): Promise<void>
  /** Hidden or dimmed in the tab, or the Zones layer off: not drawn to pick, so never selected. */
  isHidden(markup: PdfMarkup): boolean
  /** Fits `box` of the place (its sheet shown first), then runs `then`. */
  show(place: ConditionPlace, box: PdfBox, then: () => void): void
  flash(pageId: string, boxes: readonly PdfBox[]): void
  select(ids: readonly string[]): void
}

/**
 * A zone's row clicked (ZS9): the zone fitted and flashed, and selected unless hidden in the tab;
 * nothing changes what is hidden.
 */
export async function goToZone(host: ZoneGoHost, zoneId: string): Promise<void> {
  const place = zonePlaces(host.query, [zoneId])[0]
  const ref = host.query.pages({ ids: place ? [place.pageId] : [] })[0]?.ref
  if (!place || !ref) return
  await host.ensureLoaded([ref])
  const [zone] = await host.query.records([zoneId])
  if (!zone) return
  const bounds = markupBounds(zone)
  host.show(place, itemBox(place, bounds), () => {
    host.flash(place.pageId, [pulseBox(place, bounds)])
    if (!host.isHidden(zone)) host.select([zoneId])
  })
}

/**
 * Select zones on a value or a field: their sheets loaded first, the zones hidden in the tab left
 * out. How many it selected.
 */
export async function selectZones(
  host: Pick<ZoneGoHost, 'query' | 'ensureLoaded' | 'isHidden' | 'select'>,
  zoneIds: readonly string[],
  refs: readonly PageRef[],
): Promise<number> {
  await host.ensureLoaded(refs)
  const zones = await host.query.records(zoneIds)
  const shown = zones.filter((zone) => !host.isHidden(zone)).map((zone) => zone.id)
  if (shown.length) host.select(shown)
  return shown.length
}
