/** The lend of project mode's entries: lent, taken back, and a later lend kept. */
import { describe, expect, it } from 'vitest'
import { lendProjectMode, type ProjectMode, projectMode } from './project-mode'

const mode = (): ProjectMode => ({
  exportProjectSheets: async () => {},
  AddToProjectDialog: () => null,
  previewTakeoffStarter: async () => {
    throw new Error('unused')
  },
  previewTemplateFromProject: async () => {
    throw new Error('unused')
  },
  templateFromProject: async () => {
    throw new Error('unused')
  },
  previewTakeoffTemplate: async () => {
    throw new Error('not used')
  },
  createSampleProject: () => Promise.reject(new Error('Not asked.')),
  applyTakeoffTemplate: async () => null,
  listTemplateChanges: async () => ({ changes: [], bids: [], total: [], unread: [] }),
  followBook: async () => ({ moved: [], bids: [] }),
  acceptTemplateChanges: async () => null,
  undoTemplateChanges: async () => null,
  templateChangesUndoable: () => false,
})

describe('lendProjectMode', () => {
  it('lends the loader until taken back', async () => {
    expect(projectMode()).toBeNull()
    const lent = mode()
    const takeBack = lendProjectMode(async () => lent)
    expect(await projectMode()?.()).toBe(lent)
    takeBack()
    expect(projectMode()).toBeNull()
  })

  it('keeps a later lend when an earlier one is taken back', async () => {
    const first = lendProjectMode(async () => mode())
    const second = mode()
    const takeSecond = lendProjectMode(async () => second)
    first()
    expect(await projectMode()?.()).toBe(second)
    takeSecond()
    expect(projectMode()).toBeNull()
  })
})
