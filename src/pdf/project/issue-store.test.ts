/**
 * Issues of a sheet-file project through its sheet store (`SG-14` item 7): the Setup section's
 * rows on the sheets the issue brought in, Apply as one Auto-setup step in the store (a store made
 * for it saved at once), and the impact's indexes of each revised sheet's two revisions.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import {
  type ScaledSheetFile,
  scaledSheetsProject,
  writeScaledSheetFile,
} from '../auto-setup/test-fixtures'
import { configureDrawingIndex } from '../drawing-index/cache'
import { pageScaleOf } from '../measure/regions'
import { sha } from '../store/project-test-fixtures'
import {
  applyStoreIssueSetup,
  issueImpactIndexes,
  issueSheetRefs,
  SHEETS_SETUP_NAME,
  storeIssueSetup,
} from './issue-store'

const QUARTER = '1/4" = 1\'-0"'
const FILE: ScaledSheetFile = { hash: sha(51), number: 'A-101', scale: QUARTER }
const ISSUE = 'issue-1'
const pageId = sheetFilePageId(FILE.hash, 0)

afterEach(() => configureDrawingIndex(null))

/** A project of one indexed sheet file whose revision came with `ISSUE`. */
async function issued() {
  const index = memoryDrawingIndexStore()
  configureDrawingIndex(index)
  await writeScaledSheetFile(index, FILE)
  const fixture = scaledSheetsProject([FILE])
  const project: ProjectDocument = {
    ...fixture.project,
    sheets: fixture.project.sheets!.map((sheet) => ({
      ...sheet,
      revisions: sheet.revisions.map((revision) => ({ ...revision, issueId: ISSUE })),
    })),
  }
  return { ...fixture, project }
}

describe('issue Setup through the project’s store (SG-14 item 7)', () => {
  it('names the issue’s sheet-file revisions', async () => {
    const { project } = await issued()
    expect(issueSheetRefs(project, ISSUE)).toEqual([
      { sheetId: 'sheet-A-101', documentId: sheetFileDocumentId(FILE.hash), pageId },
    ])
    expect(issueSheetRefs(project, 'other')).toEqual([])
  })

  it('offers the issue’s rows as one group of the project’s sheets, and applies them', async () => {
    const { store, project } = await issued()
    const group = await storeIssueSetup(store, project, ISSUE)
    expect(group?.name).toBe(SHEETS_SETUP_NAME)
    expect(group?.documentId).toBe(store.viewOf().documentId)
    expect(group?.rows.some((row) => row.pageId === pageId && row.kind === 'add')).toBe(true)
    const applied = await applyStoreIssueSetup({ store, open: true }, project, ISSUE)
    expect(applied.status).toBe('applied')
    expect(pageScaleOf(store.viewOf(), pageId)).toBeTruthy()
    // One undo step in the store.
    expect(store.undo()).toBe(true)
    expect(pageScaleOf(store.viewOf(), pageId)).toBeFalsy()
  })

  it('saves at once through a store made for the Apply', async () => {
    const { store, storage, project } = await issued()
    const applied = await applyStoreIssueSetup({ store, open: false }, project, ISSUE)
    expect(applied.status).toBe('applied')
    expect(storage.stored(project.documentId, 'sheet-A-101')?.calibrations.length).toBe(1)
  })

  it('has nothing to apply for an issue without sheet files', async () => {
    const { store, project } = await issued()
    expect(await storeIssueSetup(store, project, 'other')).toBeNull()
    expect((await applyStoreIssueSetup({ store, open: true }, project, 'other')).status).toBe(
      'nothing',
    )
  })
})

describe('the impact’s indexes (SG-14 item 7)', () => {
  it('reads both revisions of each revised sheet, each pinned to its own file', async () => {
    const older = { documentId: sheetFileDocumentId(sha(60)), pageId: sheetFilePageId(sha(60), 0) }
    const newer = { documentId: sheetFileDocumentId(sha(61)), pageId: sheetFilePageId(sha(61), 0) }
    const project = {
      sheets: [
        {
          id: 's1',
          number: 'S-101',
          revisions: [
            { ...older, sha256: sha(60), issueId: 'issue-initial' },
            { ...newer, sha256: sha(61), issueId: ISSUE },
          ],
        },
        // Not revised by the issue.
        {
          id: 's2',
          number: 'S-102',
          revisions: [{ ...older, sha256: sha(60), issueId: 'issue-initial' }],
        },
      ],
    }
    const asked: (readonly PageRef[] | undefined)[] = []
    const store = {
      ready: Promise.resolve(),
      indexOf: async (refs?: readonly PageRef[]) => {
        asked.push(refs)
        return []
      },
    }
    await issueImpactIndexes(store, project, ISSUE)
    expect(asked).toEqual([[older, newer]])
    asked.length = 0
    await issueImpactIndexes(store, project, 'other')
    expect(asked).toEqual([])
  })
})
