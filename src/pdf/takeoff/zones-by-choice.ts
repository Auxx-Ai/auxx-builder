/** Which zones give which choice of a field, for the Fields dialog's table. */
import { isFieldNames } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { fieldNameKey } from './field-list'

const NO_ZONES: readonly PdfZoneMarkup[] = []

/**
 * The zones in `markups` giving each choice of field `fieldId`, in one pass: `zones(name)` lists them
 * in the list's order, a name matched as field names are. A table keeps it per list and field, in
 * place of a pass over every markup per choice.
 */
export function zonesByChoice(markups: readonly PdfMarkup[], fieldId: string) {
  const byKey = new Map<string, PdfZoneMarkup[]>()
  for (const markup of markups) {
    if (markup.kind !== 'zone') continue
    const zone = markup as PdfZoneMarkup
    const value = zone.zoneFields?.[fieldId]
    const names = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
    // A zone giving one name twice is one zone of it.
    for (const key of new Set(names.map(fieldNameKey))) {
      const zones = byKey.get(key)
      if (zones) zones.push(zone)
      else byKey.set(key, [zone])
    }
  }
  return (name: string): readonly PdfZoneMarkup[] => byKey.get(fieldNameKey(name)) ?? NO_ZONES
}
