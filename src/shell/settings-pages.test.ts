import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applySettingsCommits,
  createSettingsCommits,
  createShellSettings,
  leaveSettings,
  type SettingsCommit,
  settingsInvalid,
  settingsPagesKey,
} from './settings-pages'

beforeEach(() => {
  // No DOM in the unit tests: the elements need only a dataset and a style. Unstubbed after each test.
  vi.stubGlobal('document', { createElement: () => ({ dataset: {}, style: {} }) })
})

describe('createShellSettings (PRM-6)', () => {
  it('opens on a page, changes page and forgets everything when closed', () => {
    const settings = createShellSettings()
    const listener = vi.fn()
    settings.subscribe(listener)
    expect(settings.get().open).toBe(false)
    settings.set({ open: true, app: 'pdf', section: 'project', projectPage: 'team' })
    expect(settings.get()).toMatchObject({ open: true, app: 'pdf', projectPage: 'team' })
    settings.set({ section: 'document', documentPage: 'statuses' })
    expect(settings.get()).toMatchObject({ section: 'document', documentPage: 'statuses' })
    settings.set({ open: false })
    expect(settings.get()).toEqual({
      open: false,
      app: null,
      section: 'document',
      projectPage: 'general',
      documentPage: null,
      projectId: null,
      preferencesPage: null,
    })
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('keeps one element per host', () => {
    const settings = createShellSettings()
    const body = settings.host('body')
    expect(settings.host('body')).toBe(body)
    expect(body.dataset.settingsHost).toBe('body')
  })
})

describe('settings commits (PRM-11, OK and Cancel)', () => {
  const commit = (
    patch: Partial<SettingsCommit>,
    log: string[] = [],
    name = '',
  ): SettingsCommit => ({
    dirty: true,
    invalid: null,
    apply: () => {
      log.push(name)
      return null
    },
    ...patch,
  })

  it('keeps a new map per change and tells its listeners', () => {
    const commits = createSettingsCommits()
    const listener = vi.fn()
    commits.subscribe(listener)
    const before = commits.get()
    const one = commit({})
    commits.set('document:a', one)
    expect(commits.get()).not.toBe(before)
    expect(commits.get().get('document:a')).toBe(one)
    commits.set('document:a', one)
    commits.set('document:b', null)
    expect(listener).toHaveBeenCalledTimes(1)
    commits.set('document:a', null)
    expect(commits.get().size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('applies the changed drafts, the project’s first, and stops at a refusal', async () => {
    const log: string[] = []
    const commits = new Map([
      ['document:a', commit({}, log, 'document')],
      ['project:a', commit({}, log, 'project')],
      ['document:b', commit({ dirty: false }, log, 'unchanged')],
    ])
    expect(await applySettingsCommits(commits)).toBeNull()
    expect(log).toEqual(['project', 'document'])

    const refused = new Map([
      ['project:a', commit({ apply: async () => 'No.' })],
      ['document:a', commit({}, log, 'after')],
    ])
    expect(await applySettingsCommits(refused)).toBe('No.')
    expect(log).toEqual(['project', 'document'])
  })

  it('applies nothing while a draft is invalid', async () => {
    const log: string[] = []
    const commits = new Map([
      ['project:a', commit({}, log, 'project')],
      ['document:a', commit({ invalid: 'The project has a measure named SFED.' }, log)],
    ])
    expect(settingsInvalid(commits)).toBe('The project has a measure named SFED.')
    expect(await applySettingsCommits(commits)).toBe('The project has a measure named SFED.')
    expect(log).toEqual([])
  })
})

describe('settingsPagesKey', () => {
  it('changes with a page id, label or the name, not with the icons', () => {
    const pages = { title: 'A', kind: 'PDF', pages: [{ id: 'general', label: 'General' }] }
    const key = settingsPagesKey(pages)
    expect(settingsPagesKey({ ...pages, pages: [{ ...pages.pages[0], icon: 'x' }] })).toBe(key)
    expect(settingsPagesKey({ ...pages, title: 'B' })).not.toBe(key)
    expect(settingsPagesKey({ ...pages, pages: [{ id: 'general', label: 'Main' }] })).not.toBe(key)
    // The footer's remove (Delete design…) by its label, not its function.
    const remove = { label: 'Delete design…', run: () => {} }
    expect(settingsPagesKey({ ...pages, remove })).not.toBe(key)
    expect(settingsPagesKey({ ...pages, remove: { ...remove, run: () => {} } })).toBe(
      settingsPagesKey({ ...pages, remove }),
    )
  })
})

describe('leaving the dialog with edits pending (LR9)', () => {
  const draft = (dirty: boolean, log: string[], refusal: string | null = null) => {
    const commits = createSettingsCommits()
    commits.set('project:a', {
      dirty,
      invalid: null,
      apply: () => {
        log.push('applied')
        return refusal
      },
    })
    return commits
  }

  it('leaves without asking when nothing changed', async () => {
    const ask = vi.fn(async () => 'stay' as const)
    expect(await leaveSettings(draft(false, []), ask)).toEqual({ left: true, refusal: null })
    expect(ask).not.toHaveBeenCalled()
  })

  it('Stay keeps the dialog and the draft', async () => {
    const log: string[] = []
    const left = await leaveSettings(draft(true, log), async () => 'stay')
    expect(left).toEqual({ left: false, refusal: null })
    expect(log).toEqual([])
  })

  it('Discard leaves without applying', async () => {
    const log: string[] = []
    const left = await leaveSettings(draft(true, log), async () => 'discard')
    expect(left).toEqual({ left: true, refusal: null })
    expect(log).toEqual([])
  })

  it('Save applies, and a refusal stays', async () => {
    const log: string[] = []
    expect(await leaveSettings(draft(true, log), async () => 'save')).toEqual({
      left: true,
      refusal: null,
    })
    expect(log).toEqual(['applied'])
    expect(await leaveSettings(draft(true, [], 'No.'), async () => 'save')).toEqual({
      left: false,
      refusal: 'No.',
    })
  })
})
