/**
 * A project sheet's records between storage and a view: measurements stored without subject and
 * style and resolved from the condition (SH10), stored records upgraded from their PDF schema, the
 * persistence's content reader.
 */
import { describe, expect, it } from 'vitest'
import { isMeasurementMarkup } from '../commands/measurement-types'
import { PDF_SCHEMA_VERSION } from '../model/document'
import {
  emptySheetContent,
  readSheetRecords,
  settleSheetRecords,
  sheetRecordsContentReader,
  stripSheetMarkup,
  stripSheetRecords,
} from './project-content'
import { setupOfView } from './project-setup'
import { storeFixture } from './test-fixtures'

describe('subject and style are looked up, not stored (SH10)', () => {
  it('strips a measurement’s subject and the condition’s style fields, keeps other kinds', () => {
    const { document } = storeFixture()
    for (const markup of document.records.markups) {
      const stored = stripSheetMarkup(markup) as unknown as Record<string, unknown>
      if (isMeasurementMarkup(markup)) {
        expect(stored.subject).toBeUndefined()
        expect(stored.style).toBeUndefined()
        expect(stored.typeId).toBe(markup.typeId)
      } else expect(stored).toBe(markup)
    }
  })

  it('keeps a style field the condition does not give (a font)', () => {
    const { document } = storeFixture()
    const markup = document.records.markups.find(isMeasurementMarkup)!
    const withFont = { ...markup, style: { ...markup.style, font: { sizePt: 9 } } }
    const stored = stripSheetMarkup(withFont as never) as unknown as { style: unknown }
    expect(stored.style).toEqual({ font: { sizePt: 9 } })
  })

  it('resolves them back exactly as the condition gives them', () => {
    const { document } = storeFixture()
    const setup = setupOfView(document)
    const content = stripSheetRecords(document.records, 0)
    const settled = settleSheetRecords(setup, content)
    expect(settled.markups).toEqual(document.records.markups)
    // A condition edit restyles every measurement of it without a stored change.
    const restyled = structuredClone(setup)
    const slab = restyled.records.measurementTypes.find((type) => type.name === 'Slab')!
    slab.subject = 'Slab on grade'
    slab.style.strokeColor = '#123456'
    const again = settleSheetRecords(restyled, content)
    const slabs = again.markups.filter((m) => isMeasurementMarkup(m) && m.typeId === slab.id)
    expect(slabs.length).toBeGreaterThan(0)
    for (const markup of slabs) {
      expect(markup.subject).toBe('Slab on grade')
      expect(markup.style.strokeColor).toBe('#123456')
    }
  })
})

describe('reading stored records', () => {
  const records = (version: number) => ({
    pdfSchemaVersion: version,
    setupRevision: 2,
    markups: [{ id: 'm' }],
    groups: [],
    calibrations: [],
  })

  it('reads the current schema as it is', () => {
    expect(readSheetRecords(records(PDF_SCHEMA_VERSION) as never)).toEqual({
      ok: true,
      content: { setupRevision: 2, markups: [{ id: 'm' }], groups: [], calibrations: [] },
    })
  })

  it('refuses an older or a newer schema', () => {
    expect(readSheetRecords(records(PDF_SCHEMA_VERSION + 1) as never).ok).toBe(false)
    expect(readSheetRecords(records(PDF_SCHEMA_VERSION - 1) as never).ok).toBe(false)
  })

  it('is the persistence’s content reader', () => {
    const stored = {
      sheetRecordsVersion: 1 as const,
      sheetId: 's',
      revision: 'r',
      modifiedAt: '2026-10-22T00:00:00.000Z',
      ...records(PDF_SCHEMA_VERSION),
    }
    expect(sheetRecordsContentReader(stored)).toEqual({ ok: true, records: stored })
    expect(emptySheetContent()).toEqual({
      setupRevision: 0,
      markups: [],
      groups: [],
      calibrations: [],
    })
  })
})
