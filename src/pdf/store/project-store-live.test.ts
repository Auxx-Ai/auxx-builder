/**
 * The project store's live hooks (`attachLive`): the session gets the history and the loaded
 * sheets, then every load, eviction, commit, Undo and Redo; while live only the saver stores, as
 * its plan says, and reports what it stored.
 */
import { describe, expect, it, vi } from 'vitest'
import { deleteMarkupsMutation } from '../commands/markups'
import { PROJECT_ID, projectFixture, SHEETS } from './project-test-fixtures'
import type { ProjectStoreLiveHooks } from './project-store'

type Role = 'off' | 'saver' | 'follower'

function hooks(role: Role = 'off') {
  const state = { role }
  const fake = {
    role: vi.fn(() => state.role),
    sheetLoaded: vi.fn(),
    sheetEvicted: vi.fn((_sheetId: string) => true),
    noteLocalChange: vi.fn(),
    plan: vi.fn(() => ({ load: [] as string[], save: {} as Record<string, number> })),
    stored: vi.fn(),
  } satisfies ProjectStoreLiveHooks
  return { fake, state }
}

async function opened(options: { keptSheets?: number } = {}) {
  const fixture = await projectFixture()
  const store = fixture.open(options)
  await store.ready
  const onPage1 = fixture.single.records.markups.find((markup) => markup.pageId === 'page-1')!
  /** One edit of A-101: its first markup deleted. */
  const edit = () => store.run(deleteMarkupsMutation([onPage1.id]))
  const storedRevision = async (sheetId: string) =>
    (await fixture.storage.getRecords(PROJECT_ID, [sheetId])).get(sheetId)?.revision
  return { ...fixture, store, edit, onPage1, storedRevision }
}

describe('project store live hooks', () => {
  it('hands the session the history and the loaded sheets, then loads and local changes', async () => {
    const { store, edit } = await opened()
    await store.load([SHEETS.a])
    const { fake } = hooks()
    const start = vi.fn(() => fake)
    const live = store.attachLive(start)
    expect(live).not.toBeNull()
    const [history, loaded] = start.mock.calls[0] as unknown as [
      { currentDocument: { projectId: string } },
      ReadonlyMap<string, unknown>,
    ]
    expect(history.currentDocument.projectId).toBe(PROJECT_ID)
    expect([...loaded.keys()]).toEqual([SHEETS.a])
    // One session per store.
    expect(store.attachLive(() => fake)).toBeNull()

    await store.load([SHEETS.s, SHEETS.m])
    expect(fake.sheetLoaded.mock.calls.map(([id]) => id).sort()).toEqual(
      [SHEETS.s, SHEETS.m].sort(),
    )
    expect(fake.sheetLoaded.mock.calls[0][1]).toHaveProperty('markups')

    expect(edit().status).toBe('committed')
    expect(fake.noteLocalChange).toHaveBeenCalledTimes(1)
    expect(store.undo()).toBe(true)
    expect(fake.noteLocalChange).toHaveBeenCalledTimes(2)
    expect(store.redo()).toBe(true)
    expect(fake.noteLocalChange).toHaveBeenCalledTimes(3)

    // Detached: nothing more reaches it.
    live!.detach()
    expect(store.undo()).toBe(true)
    expect(fake.noteLocalChange).toHaveBeenCalledTimes(3)
  })

  it('asks before evicting, and keeps a sheet the session still needs', async () => {
    const { store } = await opened({ keptSheets: 1 })
    const { fake } = hooks()
    fake.sheetEvicted.mockImplementation((id) => id !== SHEETS.a)
    store.attachLive(() => fake)
    await store.load([SHEETS.a])
    await store.load([SHEETS.s])
    expect(fake.sheetEvicted).toHaveBeenCalledWith(SHEETS.a)
    expect(store.isLoaded(SHEETS.a)).toBe(true)
    // A sheet the session lets go is dropped as before.
    await store.load([SHEETS.m])
    expect(fake.sheetEvicted).toHaveBeenCalledWith(SHEETS.s)
    expect(store.isLoaded(SHEETS.s)).toBe(false)
  })

  it('a follower writes nothing; before the first join the store saves as without live', async () => {
    const { store, edit, storedRevision } = await opened()
    await store.load([SHEETS.a])
    const { fake, state } = hooks('follower')
    store.attachLive(() => fake)
    const before = await storedRevision(SHEETS.a)
    expect(edit().status).toBe('committed')
    expect(await store.flush()).toEqual({ saved: [], conflicts: [], setup: 'clean' })
    expect(await storedRevision(SHEETS.a)).toBe(before)
    expect(fake.plan).not.toHaveBeenCalled()
    state.role = 'off'
    expect((await store.flush()).saved).toEqual([SHEETS.a])
    expect(await storedRevision(SHEETS.a)).not.toBe(before)
    expect(fake.stored).not.toHaveBeenCalled()
  })

  it('the saver loads the queued sheets, stores its plan and reports it complete', async () => {
    const { store, edit } = await opened()
    await store.load([SHEETS.a])
    const { fake } = hooks('saver')
    fake.plan
      .mockReturnValueOnce({ load: [SHEETS.s], save: { [SHEETS.a]: 1 } })
      .mockReturnValueOnce({ load: [], save: { [SHEETS.a]: 1, [SHEETS.s]: 2 } })
    store.attachLive(() => fake)
    expect(edit().status).toBe('committed')
    const result = await store.flush()
    expect(store.isLoaded(SHEETS.s)).toBe(true)
    expect(fake.sheetLoaded).toHaveBeenCalledWith(SHEETS.s, expect.anything())
    expect(result.saved).toEqual([SHEETS.a])
    // S-201 unchanged since it was stored: stored at its seq too; the whole plan, so complete.
    expect(fake.stored).toHaveBeenCalledWith({ [SHEETS.a]: 1, [SHEETS.s]: 2 }, true)
  })

  it('the saver reports a plan it could not store as incomplete', async () => {
    const { store } = await opened()
    await store.load([SHEETS.a])
    const { fake } = hooks('saver')
    // M-301 is queued but not held (a load that left it out): not stored.
    fake.plan.mockReturnValue({ load: [], save: { [SHEETS.a]: 1, [SHEETS.m]: 3 } })
    store.attachLive(() => fake)
    await store.flush()
    expect(fake.stored).toHaveBeenCalledWith({ [SHEETS.a]: 1 }, false)
  })

  it('the saver writes over a sheet another writer stored and shows no conflict', async () => {
    const fixture = await opened()
    const { store, edit, storedRevision } = fixture
    await store.load([SHEETS.a])
    // Another tab (the saver before) stores A-101 meanwhile.
    const other = fixture.open()
    await other.ready
    await other.load([SHEETS.a])
    expect(other.run(deleteMarkupsMutation([fixture.onPage1.id])).status).toBe('committed')
    await other.flush()
    const theirs = await storedRevision(SHEETS.a)
    const { fake } = hooks('saver')
    fake.plan.mockReturnValue({ load: [], save: { [SHEETS.a]: 1 } })
    store.attachLive(() => fake)
    expect(edit().status).toBe('committed')
    const first = await store.flush()
    expect(first.conflicts).toEqual([])
    expect(store.conflicts()).toEqual([])
    expect(fake.stored).toHaveBeenLastCalledWith({}, false)
    const second = await store.flush()
    expect(second.saved).toEqual([SHEETS.a])
    expect(await storedRevision(SHEETS.a)).not.toBe(theirs)
    expect(fake.stored).toHaveBeenLastCalledWith({ [SHEETS.a]: 1 }, true)
  })
})
