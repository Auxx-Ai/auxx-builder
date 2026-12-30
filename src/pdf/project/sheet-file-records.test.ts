/**
 * A sheet file read outside the Sheets tab carries its project's records (the markups and scales
 * stored for the register sheet it is a revision of), through a read-only headless store.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { projectWithSetup } from '../store/project-setup'
import { PROJECT_ID, projectFixture, sha, SHEETS } from '../store/project-test-fixtures'
import { saveRevisionSnapshot } from '../revisions/snapshot'
import { createSheetFileSource } from './sheet-file-source'
import { sheetFileRecords } from './sheet-file-records'

/** The fixture with A-101 in its own sheet file, its stored records moved onto the file's page. */
async function sheetFileProject() {
  const fixture = await projectFixture()
  const sf = {
    documentId: sheetFileDocumentId(sha(1)),
    pageId: sheetFilePageId(sha(1), 0),
  }
  const project: ProjectDocument = projectWithSetup(
    {
      ...fixture.project,
      sheets: fixture.project.sheets!.map((sheet) =>
        sheet.id === SHEETS.a
          ? { ...sheet, revisions: [{ ...sf, sha256: sha(1), issueId: 'issue-1' }] }
          : sheet,
      ),
    },
    fixture.setup,
    0,
  )
  const before = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
  const moved = <T extends { pageId: string }>(list: readonly unknown[]) =>
    (list as T[]).map((record) => ({ ...record, pageId: sf.pageId }))
  await fixture.storage.saveRecords(PROJECT_ID, {
    writes: [
      {
        sheetId: SHEETS.a,
        baseRevision: before.revision,
        records: {
          pdfSchemaVersion: before.pdfSchemaVersion,
          setupRevision: before.setupRevision,
          markups: moved(before.markups),
          groups: moved(before.groups),
          calibrations: moved(before.calibrations),
        },
      },
    ],
  })
  return { fixture, project, sf, stored: before }
}

describe('sheet file records (SG-11)', () => {
  it('reads the records stored for the sheet onto the file’s page', async () => {
    const { fixture, project, sf, stored } = await sheetFileProject()
    const read = await sheetFileRecords(project, sha(1), fixture.storage)
    expect(read?.records.markups.length).toBe(stored.markups.length)
    expect(read?.records.calibrations.length).toBe(stored.calibrations.length)
    expect(read?.records.markups.every((markup) => markup.pageId === sf.pageId)).toBe(true)
    expect(read?.layers.length).toBeGreaterThan(0)
    // A file no sheet is a revision of, or no storage: nothing.
    expect(await sheetFileRecords(project, sha(99), fixture.storage)).toBeNull()
    expect(await sheetFileRecords(project, sha(1), null)).toBeNull()
  })

  it('answers through the sheet file source', async () => {
    const { fixture, project, stored } = await sheetFileProject()
    const files = createSheetFileSource({
      library: {
        listLibrary: async () => [{ id: PROJECT_ID, kind: 'project', trashed: false }] as never,
        readProject: async () => project,
      },
      storage: fixture.storage,
    })
    expect((await files.recordsOfFile?.(sha(1)))?.records.markups.length).toBe(
      stored.markups.length,
    )
  })
})

describe('an earlier revision’s records (L6, SG-14)', () => {
  /** A-101 revised to sheet file `sha(5)`, then one of its markups deleted; `snapshot` first. */
  async function revised(snapshot: boolean) {
    const read = await sheetFileProject()
    const { fixture, project, sf, stored } = read
    if (snapshot) await saveRevisionSnapshot(fixture.storage, PROJECT_ID, SHEETS.a, sf.pageId)
    const now = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: SHEETS.a,
          baseRevision: now.revision,
          records: {
            pdfSchemaVersion: now.pdfSchemaVersion,
            setupRevision: now.setupRevision,
            markups: now.markups.slice(1),
            groups: now.groups,
            calibrations: now.calibrations,
          },
        },
      ],
    })
    const next = {
      documentId: sheetFileDocumentId(sha(5)),
      pageId: sheetFilePageId(sha(5), 0),
      sha256: sha(5),
      issueId: 'bulletin-1',
    }
    const later: ProjectDocument = {
      ...project,
      sheets: project.sheets!.map((sheet) =>
        sheet.id === SHEETS.a ? { ...sheet, revisions: [...sheet.revisions, next] } : sheet,
      ),
    }
    return { ...read, later, stored }
  }

  it('shows its markups as they were when superseded (the snapshot)', async () => {
    const { fixture, later, stored, sf } = await revised(true)
    const read = await sheetFileRecords(later, sha(1), fixture.storage)
    expect(read?.records.markups.length).toBe(stored.markups.length)
    expect(read?.records.markups.every((markup) => markup.pageId === sf.pageId)).toBe(true)
  })

  it('shows the records still on its pages before alignment wrote a snapshot', async () => {
    const { fixture, later, stored } = await revised(false)
    const read = await sheetFileRecords(later, sha(1), fixture.storage)
    expect(read?.records.markups.length).toBe(stored.markups.length - 1)
  })
})
