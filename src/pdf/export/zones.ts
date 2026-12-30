/**
 * Export's Include zones: zone markups are not exported by default; with Include zones each zone of
 * an exported page is written as polygon annotations (one per outer loop, bulges flattened; holes
 * are not written) under the page's markups, its label as subject and its color as stroke and fill,
 * on an optional content group "Zones" (added to the file's layers, or the file's own when it has
 * one), so a Bluebeam user sees them as Spaces-like shapes. Flattened, they are drawn into the page
 * the same way.
 */
import * as pdfLib from 'pdf-lib'
import type { PDFDocument, PDFObject, PDFRef } from 'pdf-lib'
import type { PdfDocument } from '../model/document'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from '../model/markup'
import { isOuterLoop } from '../model/region'
import { pageZones, zoneDrawColor, zoneFieldsLabel } from '../takeoff/zones'
import { flattenLoop } from '../takeoff/zone-split'

/** The optional content group the zones are written on. */
export const ZONES_EXPORT_LAYER_NAME = 'Zones'
/** The id prefix of the polygon markups zones are written as (never saved). */
export const ZONE_EXPORT_ID_PREFIX = 'zone:'
const ZONE_EXPORT_LINE_MM = 0.35

/** The zones of `pageId` as polygon markups to write (record order), dated `now`. */
export function zoneExportMarkups(document: PdfDocument, pageId: string, now: string): PdfMarkup[] {
  return pageZones(document, pageId).flatMap((zone) => {
    const color = zoneDrawColor(document, zone)
    const loops = zone.geometry.loops
    return loops.flatMap((loop, index) =>
      isOuterLoop(loops, index)
        ? [
            {
              id: `${ZONE_EXPORT_ID_PREFIX}${zone.id}${index ? `:${index}` : ''}`,
              pageId,
              kind: 'polygon',
              geometry: { points: flattenLoop(loop) },
              // Its label: its choice values ("Podium · Pour 3") or its typed name (F12).
              subject: zoneFieldsLabel(document, zone),
              author: '',
              statusId: DEFAULT_MARKUP_STATUS_ID,
              layerId: DEFAULT_MARKUP_LAYER_ID,
              comments: [],
              createdAt: now,
              modifiedAt: now,
              locked: false,
              style: {
                strokeColor: color,
                fillColor: color,
                // As on the canvas: the outline's value and the saved tint.
                opacity: zone.style.opacity,
                fillOpacity: zone.style.fillOpacity,
                lineWidthMm: ZONE_EXPORT_LINE_MM,
                linePattern: 'dashed',
                // The zone's hatch over its tint.
                ...(zone.style.fillPattern ? { fillPattern: zone.style.fillPattern } : {}),
              },
            } as PdfMarkup,
          ]
        : [],
    )
  })
}

export const isZoneExportMarkup = (markup: PdfMarkup): boolean =>
  markup.id.startsWith(ZONE_EXPORT_ID_PREFIX)

const N = (name: string) => pdfLib.PDFName.of(name)

function ocgName(doc: PDFDocument, value: PDFObject): string | null {
  const dict = value instanceof pdfLib.PDFRef ? doc.context.lookup(value) : value
  if (!(dict instanceof pdfLib.PDFDict)) return null
  const name = dict.lookup(N('Name'))
  return name instanceof pdfLib.PDFString || name instanceof pdfLib.PDFHexString
    ? name.decodeText()
    : null
}

/**
 * The optional content group "Zones" of `doc`: the file's own when it has one (by name), else a
 * new one added to `/OCProperties` (its `/OCGs`, and `/ON` and `/Order` of its default view).
 */
export function zonesContentGroup(doc: PDFDocument): PDFRef {
  const context = doc.context
  let properties = doc.catalog.lookup(N('OCProperties'))
  if (!(properties instanceof pdfLib.PDFDict)) {
    properties = context.obj({})
    doc.catalog.set(N('OCProperties'), properties)
  }
  const dict = properties as pdfLib.PDFDict
  let groups = dict.lookup(N('OCGs'))
  if (!(groups instanceof pdfLib.PDFArray)) {
    groups = context.obj([])
    dict.set(N('OCGs'), groups)
  }
  const list = groups as pdfLib.PDFArray
  for (const value of list.asArray())
    if (value instanceof pdfLib.PDFRef && ocgName(doc, value)?.trim().toLowerCase() === 'zones')
      return value
  const ref = context.register(
    context.obj({ Type: 'OCG', Name: pdfLib.PDFHexString.fromText(ZONES_EXPORT_LAYER_NAME) }),
  )
  list.push(ref)
  let view = dict.lookup(N('D'))
  if (!(view instanceof pdfLib.PDFDict)) {
    view = context.obj({})
    dict.set(N('D'), view)
  }
  const defaults = view as pdfLib.PDFDict
  for (const key of ['ON', 'Order']) {
    const entry = defaults.lookup(N(key))
    if (entry instanceof pdfLib.PDFArray) entry.push(ref)
    else if (key === 'Order') defaults.set(N(key), context.obj([ref]))
  }
  return ref
}
