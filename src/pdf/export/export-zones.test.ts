/**
 * Export's Include zones (zone markups): off, no zone is written; on, each zone is a polygon
 * annotation with its name as subject on a "Zones" optional content group.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { exportTestFonts as fonts } from './test-fixtures'
import { createPdfDocument } from '../model/factory'
import { zoneExportMarkups } from './zones'
import type { PdfDocument } from '../model/document'
import { testZone } from '../commands/test-fixtures'
import { exportedMarkups, exportPdfWithMarkups } from './export-pdf'

async function source(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.addPage([595.28, 841.89])
  return pdf.save()
}

function document(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Zones.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
  })
  // A choice field zones set: the zone's label is its value.
  doc.records.fields = [
    { id: 's', name: 'Phases', kind: 'choice', order: 0, choices: [{ id: 'p1', name: 'Phase 1' }] },
  ]
  doc.records.markups = [
    testZone({
      id: 'z',
      setId: 's',
      pageId: doc.pages[0].id,
      name: 'Phase 1',
      outline: [
        { x: 10, y: 10 },
        { x: 100, y: 10 },
        { x: 100, y: 100 },
        { x: 10, y: 100 },
      ],
    }),
  ]
  return doc
}

async function annotations(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes)
  const annots = pdf.getPage(0).node.lookup(PDFName.of('Annots'))
  const dicts =
    annots instanceof PDFArray ? annots.asArray().map((ref) => pdf.context.lookup(ref)) : []
  return { pdf, dicts: dicts.filter((d): d is PDFDict => d instanceof PDFDict) }
}

describe('Export: Include zones', () => {
  it('writes no zone markup unless asked (A7: zones are not in the normal export)', async () => {
    const bytes = await exportPdfWithMarkups(document(), await source(), {
      mode: 'annotations',
      fonts,
    })
    expect((await annotations(bytes)).dicts).toHaveLength(0)
    const doc = document()
    expect(exportedMarkups(doc, doc.pages[0], {})).toEqual([])
  })

  it('writes a zone’s saved tint and its outline, as the canvas draws them', () => {
    const doc = document()
    const [zone] = doc.records.markups
    zone.style = { ...zone.style, opacity: 0.9, fillOpacity: 0.35 }
    const [written] = zoneExportMarkups(doc, doc.pages[0].id, '2026-10-30T00:00:00.000Z')
    expect(written.style).toMatchObject({ opacity: 0.9, fillOpacity: 0.35 })
  })

  it('writes each zone as a polygon on a Zones layer', async () => {
    const bytes = await exportPdfWithMarkups(document(), await source(), {
      mode: 'annotations',
      fonts,
      includeZones: true,
    })
    const { pdf, dicts } = await annotations(bytes)
    expect(dicts).toHaveLength(1)
    const [zone] = dicts
    expect(zone.lookup(PDFName.of('Subtype'))).toEqual(PDFName.of('Polygon'))
    expect(zone.lookup(PDFName.of('Subj'))?.toString()).toContain('Phase 1')
    const oc = zone.get(PDFName.of('OC'))
    expect(oc).toBeInstanceOf(PDFRef)
    const group = pdf.context.lookup(oc as PDFRef) as PDFDict
    expect(group.lookup(PDFName.of('Type'))).toEqual(PDFName.of('OCG'))
    const properties = pdf.catalog.lookup(PDFName.of('OCProperties')) as PDFDict
    expect((properties.lookup(PDFName.of('OCGs')) as PDFArray).asArray()).toContainEqual(oc)
  })
})
