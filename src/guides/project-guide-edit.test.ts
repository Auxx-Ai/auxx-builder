import { describe, expect, it } from 'vitest'
import {
  addProjectGuide,
  addProjectGuideEntry,
  CONCRETE_STARTER,
  createGuideDocument,
  editProjectGuideEntry,
  isProjectEntry,
  keepProjectGuideEntry,
  projectGuidesUsed,
  projectGuideView,
  removeProjectGuideEntry,
  resetProjectGuideEntry,
  reviseGuideDocument,
  setProjectGuideEntryKind,
  switchProjectGuideEntry,
  takeoffGuideStateErrors,
  type TakeoffGuideState,
} from '.'

const now = new Date('2026-10-27T12:00:00.000Z')
const guide = createGuideDocument({
  name: 'Concrete – high-rise',
  discipline: 'concrete',
  starter: { id: CONCRETE_STARTER.id, version: CONCRETE_STARTER.version },
  added: [{ id: 'CON-90', kind: 'procedure', title: 'Company', summary: 'S', body: 'B' }],
  now,
})
const listed: TakeoffGuideState = addProjectGuide(undefined, guide, now)
const valid = (state: TakeoffGuideState | undefined) =>
  expect(takeoffGuideStateErrors(state, 'The state', { project: true })).toEqual([])

describe('the project’s changes to a guide as the project sees it (PG14)', () => {
  it('shows the workspace guide with the project’s changes on top, each marked project', () => {
    const state = editProjectGuideEntry(listed, guide, 'CON-1', { summary: 'For this job' })
    valid(state)
    const view = projectGuideView(state, guide)
    const entry = view.entries.find((item) => item.entry.id === 'CON-1')!
    expect(entry.entry.summary).toBe('For this job')
    expect(entry.fieldSources.summary).toBe('project')
    expect(view.entries.find((item) => item.entry.id === 'CON-90')?.origin).toBe('company')
    // The layer names the listed guide and records the version it was made against.
    const layer = state!.projectLayers![0]!
    expect(layer.guideId).toBe(guide.documentId)
    expect(layer.overrides[0]?.seenVersion).toBe(guide.version)
    expect(projectGuidesUsed(state, [guide])[0]?.changes).toBe(1)
  })

  it('resets a change to the workspace guide, leaving no layer', () => {
    const changed = editProjectGuideEntry(listed, guide, 'CON-90', { title: 'Mine' })
    const reset = resetProjectGuideEntry(changed, guide, 'CON-90', ['title'])
    expect(reset?.projectLayers).toBeUndefined()
    expect(projectGuideView(reset, guide).entries.at(-1)?.entry.title).toBe('Company')
  })

  it('switches an entry of the guide off and on; removes an entry the project added', () => {
    const off = switchProjectGuideEntry(listed, guide, 'CON-2', true)
    expect(projectGuideView(off, guide).entries.find((e) => e.entry.id === 'CON-2')?.off).toBe(
      'project',
    )
    expect(switchProjectGuideEntry(off, guide, 'CON-2', false)?.projectLayers).toBeUndefined()
    const { state, id } = addProjectGuideEntry(listed, guide, 'assumption', { title: 'Embeds' })
    valid(state)
    expect(id).toBe('PRJ-1')
    expect(isProjectEntry(state, guide, id)).toBe(true)
    expect(projectGuideView(state, guide).entries.at(-1)?.source).toBe('project')
    const kind = setProjectGuideEntryKind(state, guide, id, 'term')
    expect(kind?.projectLayers?.[0]?.added[0]?.kind).toBe('term')
    expect(() => setProjectGuideEntryKind(state, guide, 'CON-1', 'term')).toThrow()
    expect(removeProjectGuideEntry(state, guide, id)?.projectLayers).toBeUndefined()
    // Removing an entry of the guide switches it off.
    const removed = removeProjectGuideEntry(listed, guide, 'CON-3')
    expect(removed?.projectLayers?.[0]?.overrides).toEqual([{ id: 'CON-3', off: true }])
  })

  it('numbers project entries above every PRJ id used', () => {
    const first = addProjectGuideEntry(listed, guide, 'procedure')
    const second = addProjectGuideEntry(first.state, guide, 'procedure')
    expect(second.id).toBe('PRJ-2')
    expect(first.state?.projectLayers?.[0]?.added[0]?.title).toBe('New procedure')
  })

  it('marks a workspace guide updated since, and keeps the project’s text when asked', () => {
    const changed = editProjectGuideEntry(listed, guide, 'CON-90', { summary: 'Mine' })
    const newer = reviseGuideDocument(guide, (draft) => {
      draft.added[0]!.summary = 'Workspace text'
    })
    const [row] = projectGuidesUsed(changed, [newer])
    expect(newer.version).toBeGreaterThan(guide.version)
    expect(row?.workspaceUpdated).toBe(true)
    expect(row?.staleEntries).toBe(1)
    const kept = keepProjectGuideEntry(changed, newer, 'CON-90')
    expect(projectGuidesUsed(kept, [newer])[0]).toMatchObject({
      workspaceUpdated: false,
      staleEntries: 0,
    })
  })

  it('refuses an entry the guide does not have, and changes of another guide', () => {
    expect(() => editProjectGuideEntry(listed, guide, 'NOPE-1', { title: 'x' })).toThrow()
    const other = createGuideDocument({ name: 'Tilt-up', discipline: 'concrete', now })
    const changed = editProjectGuideEntry(listed, guide, 'CON-1', { title: 'x' })
    expect(() => editProjectGuideEntry(changed, other, 'CON-1', { title: 'y' })).toThrow()
  })
})
