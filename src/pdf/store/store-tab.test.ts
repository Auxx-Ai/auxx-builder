/**
 * The store's tab (missing surface 7) and `capabilityRefusal` in both stores. A single PDF's tab is
 * its file (renamed through the input); a project's Sheets tab has no file of its own and renames
 * its project where the input lends it; a capability the store lacks is refused in its wording.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { createFileSheetStore, FILE_STORE_CAPABILITIES } from './file-store'
import { PROJECT_STORE_CAPABILITIES, PROJECT_VIEW_MESSAGES } from './project-store'
import { projectFixture, PROJECT_ID } from './project-test-fixtures'
import { storeFixture } from './test-fixtures'
import { capabilityRefusal, PAGE_LIST_CAPABILITIES } from './types'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'

describe('the store’s tab', () => {
  it('is the file of a single PDF, renamed through the input', () => {
    const { document } = storeFixture()
    const history = new PdfHistory(document)
    const names: string[] = []
    const store = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
      rename: (name) => (name === 'bad' ? 'Refused.' : (names.push(name), null)),
    })
    expect(store.tab.ownFile).toBe(true)
    expect(store.tab.rename?.('Plans')).toBeNull()
    expect(store.tab.rename?.('bad')).toBe('Refused.')
    expect(names).toEqual(['Plans'])
    // Without a rename lent, the tab is not renamed here.
    const bare = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    expect(bare.tab).toEqual({ ownFile: true, rename: null })
  })

  it('has no file of its own on a project’s sheets, and no rename', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ documentId: 'sheets.project-1' })
    await store.ready
    expect(store.tab).toEqual({ ownFile: false, rename: null })
  })

  it('renames the project where the input lends a rename (SG-15, L3)', async () => {
    const fixture = await projectFixture()
    const names: string[] = []
    const store = fixture.open({
      documentId: 'sheets.project-1',
      rename: (name) => (name === 'bad' ? 'Refused.' : (names.push(name), null)),
    })
    await store.ready
    expect(store.tab.ownFile).toBe(false)
    expect(store.tab.rename?.('Garage East')).toBeNull()
    expect(store.tab.rename?.('bad')).toBe('Refused.')
    expect(names).toEqual(['Garage East'])
  })
})

describe('capabilityRefusal', () => {
  it('refuses in the store’s wording what it lacks, one capability or several', () => {
    expect(capabilityRefusal(PROJECT_STORE_CAPABILITIES, 'forms', 'Form fields')).toBe(
      PROJECT_VIEW_MESSAGES.forms,
    )
    expect(
      capabilityRefusal(PROJECT_STORE_CAPABILITIES, PAGE_LIST_CAPABILITIES, 'Changing pages'),
    ).toBe(PROJECT_VIEW_MESSAGES.pages)
    expect(capabilityRefusal(PROJECT_STORE_CAPABILITIES, 'sheets', 'Sheets')).toBeNull()
    expect(capabilityRefusal(FILE_STORE_CAPABILITIES, 'sheets', 'Register sheets')).toBe(
      'Register sheets is available in a project only.',
    )
    expect(capabilityRefusal(FILE_STORE_CAPABILITIES, PAGE_LIST_CAPABILITIES, 'Pages')).toBeNull()
    expect(capabilityRefusal(null, 'forms', 'Form fields')).toBeNull()
  })
})

describe('store-project', () => {
  describe('SheetStore.projectId (SG-8)', () => {
    it('is the project of a project’s Sheets tab, as its query scope names it', async () => {
      const fixture = await projectFixture()
      const store = fixture.open({ documentId: projectSheetsDocumentId(PROJECT_ID) })
      await store.ready
      expect(store.projectId()).toBe(PROJECT_ID)
      expect(store.query.scope?.projectId).toBe(store.projectId())
      // The tab's own id is the view's, never the project's.
      expect(store.viewOf().documentId).toBe(projectSheetsDocumentId(PROJECT_ID))
    })

    it('is null for a single PDF', () => {
      const { document } = storeFixture()
      const history = new PdfHistory(document)
      const store = createFileSheetStore({
        document: () => history.currentDocument,
        reader: () => null,
        run: (mutate, options) => runPdfCommand(history, mutate, options),
      })
      expect(store.projectId()).toBeNull()
      expect(store.query.scope).toBeUndefined()
    })
  })
})
