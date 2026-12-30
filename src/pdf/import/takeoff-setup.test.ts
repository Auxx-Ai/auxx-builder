/**
 * The takeoff setup travels with a saved PDF (IL-94 c): a file downloaded and opened as a new
 * document keeps its conditions, condition folders, zone sets and zones, custom columns and Summary
 * views; a file whose Auxx data cannot be used, or does not hold the conditions its measurements
 * name, keeps the condition ids, says how many are missing, and a template with those conditions
 * restores them.
 */
import { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFArray, PDFRef } from 'pdf-lib'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { importSummaryMessage } from '../app/import-at-open'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { REPEAT_FIELD_ID } from '../model/field'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import { applyTemplateMutation } from '../template/apply'
import { templateSectionsFromPdf } from '../template/model'
import { importPdfAnnotations } from '.'
import { AUXX_DATA_KEY } from './auxx-data-format'
import {
  auxxFixtureDocument,
  auxxSourcePdf,
  filePagesOf,
  reopen,
  saveWithAuxx,
} from './auxx-test-fixtures'
import { restoreFromAuxxData } from './auxx-data'
import {
  isMissingConditionPlaceholder,
  MISSING_CONDITIONS_FOLDER_ID,
  missingConditionsMessage,
} from './missing-conditions'
import { sequentialIds } from './test-fixtures'

const N = PDFName.of
const AT = '2026-10-16T19:00:00.000Z'

/** The fixture with a fuller takeoff setup: nested folders, a zone set with a property, a view. */
function takeoffDocument(): PdfDocument {
  const document = auxxFixtureDocument()
  const records = document.records
  records.takeoffFolders.push({
    id: 'folder-l9',
    name: 'Levels 9–17',
    parentId: 'folder-1',
    order: 2,
  })
  const beam = records.measurementTypes.find((type) => type.id === 'cond-beam')!
  beam.folderId = 'folder-l9'
  beam.name = 'Beam 24″ × 30″'
  records.fields.push({
    id: 'zs-levels',
    name: 'Levels',
    kind: 'choice',
    order: 1,
    choices: [{ id: 'zs-levels-l9', name: 'L9–17' }],
  })
  records.markups.push({
    ...testZone({
      id: 'm-zone-l9',
      setId: 'zs-levels',
      pageId: 'page-a',
      name: 'L9–17',
      zoneFields: { 'zs-levels': 'L9–17', [REPEAT_FIELD_ID]: 9 },
      outline: [
        { x: 10, y: 10 },
        { x: 190, y: 10 },
        { x: 190, y: 280 },
        { x: 10, y: 280 },
      ],
    }),
  } as PdfMarkup)
  records.takeoffViews = [
    {
      id: 'view-1',
      name: 'By level',
      setup: structuredClone(records.takeoffSummary),
    },
  ]
  const measure = (
    kind: 'measure-polylength' | 'measure-area',
    typeId: string,
    id: string,
    y: number,
  ) =>
    createMeasurementMarkup(
      document,
      {
        kind,
        pageId: 'page-a',
        typeId,
        author: 'Agent',
        at: AT,
        geometry: (kind === 'measure-area'
          ? {
              loops: [
                [
                  { x: 20, y },
                  { x: 60, y },
                  { x: 60, y: y + 10 },
                  { x: 20, y: y + 10 },
                ],
              ],
            }
          : {
              points: [
                { x: 20, y },
                { x: 90, y },
                { x: 90, y: y + 15 },
              ],
            }) as never,
      },
      () => id,
    ) as PdfMarkup
  records.markups.push(
    measure('measure-polylength', 'cond-beam', 'm-beam-1', 150),
    measure('measure-polylength', 'cond-beam', 'm-beam-2', 120),
    measure('measure-area', 'cond-slab', 'm-slab-2', 100),
  )
  const errors = pdfDocumentErrors(document)
  if (errors.length) throw new Error(errors.join(' '))
  return document
}

/** Takes the fixture's two conditions out of a payload (its measurements still name them). */
const withoutConditions = (payload: { document: { records: Record<string, unknown[]> } }) => {
  const records = payload.document.records as Record<string, { id: string }[]>
  records.measurementTypes = records.measurementTypes.filter(
    (type) => type.id !== 'cond-beam' && type.id !== 'cond-slab',
  )
}

/** What a test compares of the takeoff setup. */
const setupOf = (document: PdfDocument) => ({
  conditions: document.records.measurementTypes,
  folders: document.records.takeoffFolders,
  fields: document.records.fields,
  zones: document.records.markups.filter((markup) => markup.kind === 'zone'),
  customColumns: document.records.markupsList.customColumns,
  summary: document.records.takeoffSummary,
  views: document.records.takeoffViews,
})

/**
 * The measurements read back from the annotations: the count's points are not read back as a
 * count measurement by the PDF-4 import (before this package too), so it is left out.
 */
const readBackTypeIds = (document: PdfDocument) => {
  const { 'm-count': _count, ...rest } = typeIds(document)
  return rest
}

const typeIds = (document: PdfDocument) =>
  Object.fromEntries(
    document.records.markups.flatMap((markup) =>
      'typeId' in markup ? [[markup.id, markup.typeId]] : [],
    ),
  )

/** The `/AuxxData` stream of a saved file. */
function auxxStream(pdf: PDFDocument): PDFRawStream {
  return pdf.context.lookup(pdf.catalog.get(N(AUXX_DATA_KEY)) as PDFRef) as PDFRawStream
}

/** The saved file with its payload JSON changed by `change` (and written as `write` gives it). */
async function withPayload(
  bytes: Uint8Array,
  change: (payload: { document: { records: Record<string, unknown[]> } }) => void,
  write: (text: string) => Uint8Array | string = (text) => new TextEncoder().encode(text),
  options: { stripConditions?: boolean } = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  if (options.stripConditions) stripConditionKeys(pdf)
  const old = auxxStream(pdf)
  const payload = JSON.parse(new TextDecoder().decode(inflateSync(old.getContents())))
  change(payload)
  const dict: Record<string, unknown> = {}
  for (const [key, value] of old.dict.entries())
    if (!['Length', 'Filter'].includes(key.decodeText())) dict[key.decodeText()] = value
  const stream = pdf.context.flateStream(write(JSON.stringify(payload)) as never, dict as never)
  pdf.catalog.set(N(AUXX_DATA_KEY), pdf.context.register(stream))
  return pdf.save()
}

/** Takes the condition keys off every annotation (as an earlier writer wrote them). */
function stripConditionKeys(pdf: PDFDocument): void {
  for (const page of pdf.getPages()) {
    const annots = page.node.lookup(N('Annots'), PDFArray)
    for (const entry of annots?.asArray() ?? []) {
      const dict = pdf.context.lookup(entry, PDFDict)
      dict.delete(N('AuxxCondition'))
      dict.delete(N('AuxxConditionName'))
    }
  }
}

/** The file with its `/AuxxData` removed and, with `conditions: false`, the condition keys too. */
async function withoutPayload(bytes: Uint8Array, conditions = true): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  pdf.catalog.delete(N(AUXX_DATA_KEY))
  if (!conditions) stripConditionKeys(pdf)
  return pdf.save()
}

/** The file opened as a brand-new PDF (the payload unusable): its annotations imported. */
async function importedAsNew(bytes: Uint8Array) {
  const raw = await readPdfAnnotations(bytes)
  const document = createPdfDocument(
    {
      assetId: 'b'.repeat(64),
      fileName: 'Download.pdf',
      byteLength: bytes.length,
      pageCount: raw.pageCount,
      pages: filePagesOf(raw),
      documentId: 'doc-new',
    },
    sequentialIds('n'),
  )
  return importPdfAnnotations(document, bytes, raw, {
    now: new Date(AT),
    newId: sequentialIds('i'),
  })
}

describe('the takeoff setup travels with a downloaded PDF (PSC-2)', () => {
  it('a download opened as a new document keeps conditions, folders, zone sets, zones, columns and views', async () => {
    const original = takeoffDocument()
    const bytes = await saveWithAuxx(original, await auxxSourcePdf())
    const raw = await readPdfAnnotations(bytes)
    // The original is still in the library: the download opens as a new document (D3.6).
    const outcome = await restoreFromAuxxData({
      raw,
      bytes,
      source: {
        assetId: 'c'.repeat(64),
        fileName: 'Download.pdf',
        byteLength: bytes.length,
      },
      filePages: filePagesOf(raw),
      now: new Date(AT),
      newId: sequentialIds('r'),
      idTaken: (id) => id === original.documentId,
    })
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(outcome.notices).toEqual([])
    expect(outcome.document.documentId).not.toBe(original.documentId)
    expect(setupOf(outcome.document)).toEqual(setupOf(original))
    expect(typeIds(outcome.document)).toEqual(typeIds(original))
    // The zone's Repeat (in place of PSC-3's multiplier) travels with it.
    expect(outcome.document.records.markups.find((m) => m.id === 'm-zone-l9')).toMatchObject({
      zoneFields: { 'zs-levels': 'L9–17', [REPEAT_FIELD_ID]: 9 },
    })
  })

  it('a download saved before the UTF-8 fix (the incident) keeps its setup when opened now', async () => {
    const original = takeoffDocument()
    const saved = await saveWithAuxx(original, await auxxSourcePdf())
    // 0.1.29 handed pdf-lib the payload as a string: one byte per UTF-16 unit.
    const legacy = await withPayload(
      saved,
      () => {},
      (text) => text,
    )
    const outcome = await reopen(legacy)
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(outcome.document.records.takeoffFolders).toEqual(original.records.takeoffFolders)
    expect(outcome.document.records.fields).toEqual(original.records.fields)
    expect(typeIds(outcome.document)).toEqual(typeIds(original))
  })

  it('writes each measurement’s condition on its annotations', async () => {
    const raw = await readPdfAnnotations(
      await saveWithAuxx(takeoffDocument(), await auxxSourcePdf()),
    )
    const beams = raw.pages[0].annotations.filter((a) => a.auxxId?.startsWith('m-beam'))
    expect(beams.map((a) => [a.auxxCondition, a.auxxConditionName])).toEqual([
      ['cond-beam', 'Beam 24″ × 30″'],
      ['cond-beam', 'Beam 24″ × 30″'],
    ])
  })

  it('without its Auxx data, a file keeps the condition ids, says what is missing, and a template restores them', async () => {
    const original = takeoffDocument()
    const bytes = await withoutPayload(await saveWithAuxx(original, await auxxSourcePdf()))
    const imported = await importedAsNew(bytes)
    const document = imported.document
    expect(pdfDocumentErrors(document)).toEqual([])
    // Every measurement keeps its condition id; none is rewritten to the Default.
    expect(typeIds(document)).toEqual(readBackTypeIds(original))
    const placeholders = document.records.measurementTypes.filter(isMissingConditionPlaceholder)
    expect(placeholders.map((type) => [type.id, type.name]).sort()).toEqual([
      ['cond-beam', 'Beam 24″ × 30″'],
      ['cond-slab', 'Slab'],
    ])
    expect(document.records.takeoffFolders.map((folder) => folder.id)).toContain(
      MISSING_CONDITIONS_FOLDER_ID,
    )
    expect(imported.summary.missingConditions).toEqual({
      conditions: 2,
      measurements: 4,
    })
    const message = importSummaryMessage('Download.pdf', imported.summary)!
    expect(message).toContain(
      "4 measurements reference 2 conditions this file does not include. Apply a template or the original's setup to restore them.",
    )
    expect(missingConditionsMessage(1, 1)).toBe(
      "1 measurement references 1 condition this file does not include. Apply a template or the original's setup to restore it.",
    )

    // The original's setup as a template, applied: restored by id, without a clash.
    const { sections } = templateSectionsFromPdf(original, ['conditions'])
    const history = new PdfHistory(document)
    let added = 0
    const outcome = runPdfCommand(
      history,
      applyTemplateMutation(sections, {
        newId: sequentialIds('t'),
        now: AT,
        onResult: (result) => (added = result.added),
      }),
    )
    expect(outcome.status).toBe('committed')
    const restored = history.document
    expect(pdfDocumentErrors(restored)).toEqual([])
    expect(added).toBeGreaterThanOrEqual(2)
    const byId = (id: string) => restored.records.measurementTypes.find((type) => type.id === id)!
    expect(byId('cond-beam')).toMatchObject({
      name: 'Beam 24″ × 30″',
      folderId: 'folder-l9',
      quantities: { heightMm: 600, deductMm: 203.2 },
    })
    expect(byId('cond-slab')).toMatchObject({
      name: 'Slab',
      folderId: 'folder-1',
    })
    expect(restored.records.measurementTypes.filter(isMissingConditionPlaceholder)).toEqual([])
    expect(restored.records.takeoffFolders.map((folder) => folder.id)).not.toContain(
      MISSING_CONDITIONS_FOLDER_ID,
    )
    expect(typeIds(restored)).toEqual(readBackTypeIds(original))
  })

  it('an earlier file whose Auxx data lacks the conditions its measurements name keeps the ids and says so', async () => {
    const original = takeoffDocument()
    const saved = await saveWithAuxx(original, await auxxSourcePdf())
    // The payload without the conditions its measurements name.
    const stripped = await withPayload(saved, withoutConditions)
    const outcome = await reopen(stripped)
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(typeIds(outcome.document)).toEqual(typeIds(original))
    expect(outcome.summary.missingConditions).toEqual({
      conditions: 2,
      measurements: 4,
    })
    expect(outcome.notices).toContain(missingConditionsMessage(4, 2))
    // Named as the annotations name them; the rest of the setup restored.
    const placeholders = outcome.document.records.measurementTypes.filter(
      isMissingConditionPlaceholder,
    )
    expect(placeholders.map((type) => type.name).sort()).toEqual(['Beam 24″ × 30″', 'Slab'])
    expect(outcome.document.records.fields).toEqual(original.records.fields)
    expect(outcome.document.records.takeoffViews).toEqual(original.records.takeoffViews)
  })

  it('an earlier writer’s file (no condition keys) lacking the conditions keeps the ids as "Missing condition"', async () => {
    const original = takeoffDocument()
    const saved = await saveWithAuxx(original, await auxxSourcePdf())
    const earlier = await withPayload(saved, withoutConditions, undefined, {
      stripConditions: true,
    })
    const outcome = await reopen(earlier)
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    // Changed in the file (no keys): read from it, keeping the payload's condition.
    expect(typeIds(outcome.document)).toEqual(readBackTypeIds(original))
    expect(outcome.notices).toContain(missingConditionsMessage(4, 2))
    const placeholders = outcome.document.records.measurementTypes.filter(
      isMissingConditionPlaceholder,
    )
    expect(placeholders.map((type) => type.name)).toEqual([
      'Missing condition',
      'Missing condition',
    ])
  })

  it('a file without its Auxx data or condition keys imports as before (the kind’s fallback)', async () => {
    const saved = await withoutPayload(
      await saveWithAuxx(takeoffDocument(), await auxxSourcePdf()),
      false,
    )
    const imported = await importedAsNew(saved)
    expect(imported.summary.missingConditions).toBeUndefined()
  })
})
