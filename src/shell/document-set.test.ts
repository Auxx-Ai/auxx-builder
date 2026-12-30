import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chooseProject,
  currentSet,
  forgetDocumentSets,
  forgetSet,
  LEGACY_PDF_ACTIVE_SET_KEY,
  noteOpenedFromSet,
  projectOf,
  projectReferences,
  projectToShow,
  recentSets,
  referencedInProjects,
  setCurrentSet,
  subscribeDocumentSets,
} from './document-set'
import { forgetProjectSets, projectSetOf, rememberProjectSet } from './project-set'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
  }
}

// B is the document's home; A and C reference it.
const A = { id: 'set-a', name: 'Bid set', reference: true as const }
const B = { id: 'set-b', name: 'IFC set' }
const C = { id: 'set-c', name: 'Addendum 2', reference: true as const }
const sets = [A, B, C]

beforeEach(() => {
  const local = memoryStorage()
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('window', { localStorage: local })
  forgetDocumentSets()
  forgetProjectSets()
})
afterEach(() => {
  forgetDocumentSets()
  forgetProjectSets()
  vi.unstubAllGlobals()
})

describe('chooseProject (P1, PJ-2)', () => {
  it('is null for a document in no project', () => {
    expect(chooseProject([], { shownId: 'set-a' })).toBeNull()
  })

  it('takes the home whatever was opened or shown', () => {
    expect(chooseProject(sets, { openedFrom: 'set-a', shownId: 'set-c' })).toBe(B)
    expect(chooseProject(sets)).toBe(B)
  })

  it('for a document only referenced: opened from, then shown, else none', () => {
    expect(chooseProject([A, C], { openedFrom: 'set-c', shownId: 'set-a' })).toBe(C)
    expect(chooseProject([A, C], { openedFrom: 'set-x', shownId: 'set-a' })).toBe(A)
    expect(chooseProject([A, C], { shownId: 'set-x' })).toBeNull()
  })

  it('lists the projects referencing the document by name, the shown one left out', () => {
    expect(referencedInProjects(sets, 'set-b')).toEqual([C, A])
    expect(referencedInProjects(sets, 'set-a')).toEqual([C])
  })
})

describe('the current set and recent sets (D8)', () => {
  it('keeps the tab current set and notes it as most recent', () => {
    const heard = vi.fn()
    const stop = subscribeDocumentSets(heard)
    setCurrentSet('set-a')
    setCurrentSet('set-b')
    setCurrentSet('set-b')
    stop()
    expect(currentSet()).toBe('set-b')
    expect(recentSets()).toEqual(['set-b', 'set-a'])
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('reads the PDF app active set once as the most recent and removes it', () => {
    localStorage.setItem(LEGACY_PDF_ACTIVE_SET_KEY, 'set-c')
    expect(recentSets()).toEqual(['set-c'])
    expect(localStorage.getItem(LEGACY_PDF_ACTIVE_SET_KEY)).toBeNull()
    expect(recentSets()).toEqual(['set-c'])
  })

  it('notes a document opened from a set as rule 1 and as the tab set', () => {
    noteOpenedFromSet('pdf-1', 'set-b')
    expect(projectSetOf('pdf-1')).toBe('set-b')
    expect(currentSet()).toBe('set-b')
  })

  it('forgets a project everywhere', () => {
    setCurrentSet('set-a')
    forgetSet('set-a')
    expect(currentSet()).toBeNull()
    expect(recentSets()).toEqual([])
  })
})

describe('projectToShow', () => {
  it('leaves the shown project when no project holds the document (D2)', () => {
    expect(projectToShow('pdf-1', [], 'set-a')).toEqual({
      show: null,
      home: null,
      referencedIn: [],
    })
  })

  it('shows the home, with the projects referencing it', () => {
    expect(projectToShow('pdf-1', sets, 'set-a')).toEqual({
      show: B,
      home: null,
      referencedIn: [C, A],
    })
  })

  it('shows a referencing project the document was opened from', () => {
    rememberProjectSet('pdf-1', 'set-a')
    expect(projectToShow('pdf-1', [A, C], 'set-x')).toEqual({
      show: A,
      home: null,
      referencedIn: [C],
    })
  })
})

describe('projectReferences', () => {
  it('names the home when another project is shown, and the other referencing projects', () => {
    expect(projectReferences(sets, 'set-a')).toEqual({ home: B, referencedIn: [C] })
    expect(projectReferences(sets, 'set-b')).toEqual({ home: null, referencedIn: [C, A] })
  })
})

describe('projectOf (DS-2)', () => {
  it('is the home, else a referencing project opened from or shown', () => {
    expect(projectOf('pdf-1', [])).toBeNull()
    expect(projectOf('pdf-1', sets, null)).toBe(B)
    setCurrentSet('set-a')
    expect(projectOf('pdf-1', [A, C])).toBe(A)
    rememberProjectSet('pdf-1', 'set-c')
    expect(projectOf('pdf-1', [A, C], 'set-a')).toBe(C)
    expect(projectOf('pdf-1', [A, C], 'set-x')).toBe(C)
  })
})
