import { describe, expect, it } from 'vitest'
import { EMPTY_FIRST_RUN } from './first-run'
import {
  setupMoment,
  setupMomentsOpen,
  shownDocumentId,
  type SetupMomentInput,
} from './setup-moments'

const at = '2026-12-28T10:00:00.000Z'
const visited = { ...EMPTY_FIRST_RUN, firstVisitAt: at }
const own = { id: 'mine', kind: 'design', trashed: false }

const base: SetupMomentInput = {
  state: visited,
  pathname: '/design/mine',
  device: 'desktop',
  schemes: ['revit', 'revit'],
  modifierSelected: false,
  inBrowser: true,
  cloud: 'signed-out',
  documents: [],
  samples: [],
}

describe('setup moments (H20)', () => {
  it('asks about the keys once, after a modifier-click, with a keyboard and the default keys', () => {
    const clicked = { ...base, modifierSelected: true }
    expect(setupMoment(clicked)).toBe('keys')
    const never: Record<string, Partial<SetupMomentInput>> = {
      'no click yet': { modifierSelected: false },
      'an earlier user': { state: EMPTY_FIRST_RUN },
      answered: { state: { ...visited, software: 'other' } },
      dismissed: { state: { ...visited, keysAskedAt: at } },
      phone: { device: 'phone' },
      tablet: { device: 'tablet' },
      'keys chosen in Preferences': { schemes: ['revit', 'toggle'] },
      Home: { pathname: '/' },
    }
    for (const [key, change] of Object.entries(never))
      expect(setupMoment({ ...clicked, ...change }), key).toBeNull()
  })

  it('tells once where the first own document is saved', () => {
    const saved = { ...base, documents: [own] }
    expect(setupMoment(saved)).toBe('saved')
    expect(setupMoment({ ...saved, cloud: 'off' })).toBe('saved')
    expect(setupMoment({ ...saved, modifierSelected: true })).toBe('keys')
    const never: Record<string, Partial<SetupMomentInput>> = {
      'an earlier user': { state: EMPTY_FIRST_RUN },
      told: { state: { ...visited, savedNoteAt: at } },
      desktop: { inBrowser: false },
      'signed in': { cloud: 'signed-in' },
      'session being checked': { cloud: 'checking' },
      'only a sample': { samples: ['mine'] },
      'a sample shown': { pathname: '/pdf/sample', samples: ['sample'] },
      'in the Trash': { documents: [{ ...own, trashed: true }] },
      'a cloud copy': { documents: [{ ...own, cloud: {} }] },
      'only a project': { documents: [{ ...own, kind: 'project' }] },
      Home: { pathname: '/' },
    }
    for (const [key, change] of Object.entries(never))
      expect(setupMoment({ ...saved, ...change }), key).toBeNull()
  })

  it('is over once both are answered', () => {
    expect(setupMomentsOpen(EMPTY_FIRST_RUN)).toBe(false)
    expect(setupMomentsOpen(visited)).toBe(true)
    expect(setupMomentsOpen({ ...visited, software: 'revit' })).toBe(true)
    expect(setupMomentsOpen({ ...visited, software: 'revit', savedNoteAt: at })).toBe(false)
  })

  it('reads the shown document of an app route, in a project or not', () => {
    expect(shownDocumentId('/project/p1/pdf/s1')).toBe('s1')
    for (const path of ['/', '/design', '/project/p1/overview', '/help/design/walls'])
      expect(shownDocumentId(path), path).toBeNull()
  })
})
