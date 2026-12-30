/**
 * Sheets whose records landed with no summary (`WB-Z-rows`): intake saves records alone, and only a
 * Sheets tab opening wrote their summaries. Until then every read in a tab with no Sheets store saw
 * those sheets as uncovered: no rows in the workbook, the bid's markups missing.
 */
import { describe, expect, it } from 'vitest'
import { PDF_SCHEMA_VERSION } from '../model/document'
import { readOnlyProjectStore } from '../agent/project-takeoff-source'
import { lendOpenProjectStores } from './auto-links'
import { projectWithSetup } from '../store/project-setup'
import { PROJECT_ID, projectFixture, SHEETS } from '../store/project-test-fixtures'
import { indexSavedRecords } from './index-saved-records'

/** The fixture with sheet A-101's records stored as intake stores them: no summary. */
async function landed() {
  const fixture = await projectFixture()
  const project = projectWithSetup(fixture.project, fixture.setup)
  const held = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
  const {
    sheetRecordsVersion: _version,
    sheetId: _sheetId,
    revision,
    modifiedAt: _at,
    ...records
  } = held
  await fixture.storage.saveRecords(PROJECT_ID, {
    writes: [
      {
        sheetId: SHEETS.a,
        baseRevision: revision,
        records: { ...records, pdfSchemaVersion: PDF_SCHEMA_VERSION },
      },
    ],
  })
  return { ...fixture, project }
}

const refused = async () => ({ ok: false as const, reason: 'Read only.' })

describe('indexSavedRecords', () => {
  it('leaves a read with no store whole, with no Sheets tab opened', async () => {
    const { project, storage } = await landed()
    const before = readOnlyProjectStore(project, storage)
    await before.ready
    expect(before.query.coverage?.complete).toBe(false)

    await indexSavedRecords(
      { readProject: async () => project, storage, editProject: refused },
      PROJECT_ID,
      [SHEETS.a],
    )
    const after = readOnlyProjectStore(project, storage)
    await after.ready
    expect(after.query.coverage?.complete).toBe(true)
    expect(after.query.recordRefs().length).toBeGreaterThan(before.query.recordRefs().length)
  })

  it('goes through the open Sheets tab’s store, so its next save meets no conflict', async () => {
    const { project, storage, open } = await landed()
    const tab = open()
    await tab.ready
    const stop = lendOpenProjectStores(() => tab)
    try {
      await indexSavedRecords(
        { readProject: async () => project, storage, editProject: refused },
        PROJECT_ID,
        [SHEETS.a],
      )
    } finally {
      stop()
    }
    expect(tab.query.coverage?.complete).toBe(true)
    const read = readOnlyProjectStore(project, storage)
    await read.ready
    expect(read.query.coverage?.complete).toBe(true)
  })

  it('never fails the step that called it: the read stays partial and says so', async () => {
    const { project, storage } = await landed()
    await expect(
      indexSavedRecords(
        {
          readProject: async () => {
            throw new Error('No project.')
          },
          storage,
          editProject: refused,
        },
        PROJECT_ID,
        [SHEETS.a],
      ),
    ).resolves.toBeUndefined()
    const read = readOnlyProjectStore(project, storage)
    await read.ready
    expect(read.query.coverage?.complete).toBe(false)
  })
})
