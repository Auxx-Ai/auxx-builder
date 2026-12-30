import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetDocumentSets } from './document-set'
import { forgetProjectSets, rememberProjectSet } from './project-set'
import { forgetProjectTabs, projectTabs, setProjectTabs } from '../ui/project-workspace'
import {
  clearProjectLeft,
  decodeProjectTabs,
  encodeProjectTabs,
  projectRouteSearch,
  projectTabsQuery,
  forgetProjectsLeft,
  markProjectLeft,
  projectFocusOf,
  projectLeft,
  projectOverviewRouteOf,
  projectRouteOf,
  redirectProjectOf,
  subscribeProjectsLeft,
} from './project-routes'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  forgetDocumentSets()
  forgetProjectSets()
  forgetProjectsLeft()
  forgetProjectTabs()
})
afterEach(() => {
  forgetDocumentSets()
  forgetProjectSets()
  forgetProjectsLeft()
  forgetProjectTabs()
  vi.unstubAllGlobals()
})

describe('projectRouteOf (PRM-2)', () => {
  it('builds each kind inside its project, or the plain route without one', () => {
    for (const kind of ['pdf', 'design', 'estimate', 'board'] as const) {
      expect(projectRouteOf(kind, 'doc-1', 'p-1')).toBe(
        `/project/p-1/${kind}/doc-1?tabs=${kind}.doc-1`,
      )
      expect(projectRouteOf(kind, 'doc-1', null)).toBe(`/${kind}/doc-1`)
    }
  })

  it('gives the overview as the project route itself (R1)', () => {
    expect(projectOverviewRouteOf('p-1')).toBe('/project/p-1')
  })

  it('encodes the ids', () => {
    expect(projectRouteOf('pdf', 'a/b', 'p 1')).toBe('/project/p%201/pdf/a%2Fb?tabs=pdf.a/b')
  })
})

describe('the open tabs in the address (PRM-11, R16)', () => {
  const tabs = [
    { kind: 'pdf', id: '0a75d1df-1' },
    { kind: 'design', id: '43f4c10a-2' },
    { kind: 'estimate', id: 'e-3' },
  ] as const

  it('encodes kind.id joined by _, and reads it back', () => {
    const value = encodeProjectTabs(tabs)
    expect(value).toBe('pdf.0a75d1df-1_design.43f4c10a-2_estimate.e-3')
    expect(decodeProjectTabs(value)).toEqual(tabs)
    expect(encodeProjectTabs([])).toBe('')
    expect(decodeProjectTabs('')).toEqual([])
  })

  it('escapes _ and % in an id', () => {
    const odd = [{ kind: 'board', id: 'a_b%c.d' }] as const
    expect(encodeProjectTabs(odd)).toBe('board.a%5Fb%25c.d')
    expect(decodeProjectTabs(encodeProjectTabs(odd))).toEqual(odd)
  })

  it('leaves out what does not read and keeps a document once, at its last place', () => {
    expect(decodeProjectTabs('pdf.a_sheet.b_estimate._nothing_design.c_pdf.a')).toEqual([
      { kind: 'design', id: 'c' },
      { kind: 'pdf', id: 'a' },
    ])
    expect(decodeProjectTabs(undefined)).toBeUndefined()
    expect(decodeProjectTabs(3)).toBeUndefined()
  })

  it('keeps the project’s tabs in its addresses, the document opened last', () => {
    setProjectTabs('p-1', [tabs[0], tabs[1]])
    expect(projectOverviewRouteOf('p-1')).toBe('/project/p-1?tabs=pdf.0a75d1df-1_design.43f4c10a-2')
    expect(projectRouteOf('pdf', '0a75d1df-1', 'p-1')).toBe(
      '/project/p-1/pdf/0a75d1df-1?tabs=design.43f4c10a-2_pdf.0a75d1df-1',
    )
    expect(projectRouteOf('estimate', 'e-3', 'p-1')).toBe(
      '/project/p-1/estimate/e-3?tabs=pdf.0a75d1df-1_design.43f4c10a-2_estimate.e-3',
    )
    // Building an address changes no tab; a plain route carries none.
    expect(projectTabs('p-1')).toEqual([tabs[0], tabs[1]])
    expect(projectRouteOf('pdf', '0a75d1df-1', null)).toBe('/pdf/0a75d1df-1')
    expect(projectTabsQuery([])).toBe('')
  })

  it('reads the search parameter only when it is a string', () => {
    expect(projectRouteSearch({ tabs: 'pdf.a' })).toEqual({ tabs: 'pdf.a' })
    expect(projectRouteSearch({ tabs: 3 })).toEqual({})
    expect(projectRouteSearch({})).toEqual({})
  })
})

describe('projectFocusOf (PRM-2)', () => {
  it('reads the overview and every member route with the route’s project', () => {
    expect(projectFocusOf('/project/$pid', { pid: 'p-1' })).toEqual({
      kind: 'overview',
      setId: 'p-1',
    })
    for (const kind of ['pdf', 'design', 'estimate', 'board'] as const)
      expect(projectFocusOf(`/project/$pid/${kind}/$id`, { pid: 'p-1', id: 'd-1' })).toEqual({
        kind,
        id: 'd-1',
        setId: 'p-1',
      })
  })

  it('reads the plain routes without a project', () => {
    for (const kind of ['pdf', 'design', 'estimate', 'board'] as const)
      expect(projectFocusOf(`/${kind}/$id`, { id: 'd-1' })).toEqual({ kind, id: 'd-1' })
  })

  it('takes the design reported on /design, and nothing for home, new documents or other routes', () => {
    expect(projectFocusOf('/design', {}, 'd-1')).toEqual({ kind: 'design', id: 'd-1' })
    expect(projectFocusOf('/design', {})).toBeNull()
    // `/` is the home screen (H2): no document there.
    expect(projectFocusOf('/', {}, 'd-1')).toBeNull()
    expect(projectFocusOf('/', {})).toBeNull()
    expect(projectFocusOf('/pdf/$id', { id: 'new' })).toBeNull()
    expect(projectFocusOf('/estimate/$id', { id: 'new' })).toBeNull()
    expect(projectFocusOf('/cost-book/$id', { id: 'b-1' })).toBeNull()
    expect(projectFocusOf('/estimator', {})).toBeNull()
  })
})

describe('redirectProjectOf (R2)', () => {
  const home = { id: 'p-home', name: 'Home' }
  const reference = { id: 'p-ref', name: 'Referencing', reference: true as const }

  it('goes to the home project', () => {
    expect(redirectProjectOf('d-1', [reference, home], null)).toBe('p-home')
  })

  it('stays on the plain route for a document in no project', () => {
    expect(redirectProjectOf('d-1', [], 'p-home')).toBeNull()
  })

  it('goes to a referencing project only when opened from or shown', () => {
    expect(redirectProjectOf('d-1', [reference], null)).toBeNull()
    expect(redirectProjectOf('d-1', [reference], 'p-ref')).toBe('p-ref')
    rememberProjectSet('d-1', 'p-ref')
    expect(redirectProjectOf('d-1', [reference], null)).toBe('p-ref')
  })

  it('is skipped for a project left in this tab, until it is opened again', () => {
    markProjectLeft('p-home')
    expect(projectLeft('p-home')).toBe(true)
    expect(redirectProjectOf('d-1', [home], null)).toBeNull()
    clearProjectLeft('p-home')
    expect(redirectProjectOf('d-1', [home], null)).toBe('p-home')
  })
})

describe('projects left (PRM-2)', () => {
  it('notifies on a change only', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeProjectsLeft(listener)
    markProjectLeft('p-1')
    markProjectLeft('p-1')
    clearProjectLeft('p-2')
    clearProjectLeft('p-1')
    unsubscribe()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
