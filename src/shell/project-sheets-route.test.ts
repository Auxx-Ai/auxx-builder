import { describe, expect, it, vi } from 'vitest'
import {
  canOpenProjectSheets,
  forgetProjectSheetsFilter,
  isFirstSheetsTab,
  newProjectSheetsTabId,
  projectSheetsTabId,
  keepProjectSheetsFilter,
  lastProjectSheetsFilter,
  onProjectSheetsRequest,
  openProjectSheets,
  projectOfSheetsTab,
  projectSheetsDocumentId,
  projectSheetsRouteOf,
  projectSheetsTabName,
  registerProjectSheetsLastActive,
  tabOutsideProject,
  registerProjectSheetsNavigator,
  takeNewProjectSheetsTabs,
  takeOpenProjectSheetsRequests,
  takeProjectSheetsRequest,
} from './project-sheets-route'

describe('project sheets route', () => {
  it('names the sheets tab by the project and reads it back', () => {
    expect(projectSheetsDocumentId('p1')).toBe('sheets.p1')
    expect(projectOfSheetsTab('sheets.p1')).toBe('p1')
    expect(projectOfSheetsTab('p1')).toBeNull()
    expect(projectOfSheetsTab('sheets.')).toBeNull()
    expect(projectOfSheetsTab(null)).toBeNull()
    expect(projectSheetsRouteOf('p1')).toMatch(/^\/project\/p1\/pdf\/sheets\.p1/)
  })

  it('opens only with a navigator registered', () => {
    const navigate = vi.fn()
    expect(canOpenProjectSheets()).toBe(false)
    expect(openProjectSheets({ projectId: 'p1' })).toBe(false)
    const release = registerProjectSheetsNavigator(navigate)
    expect(canOpenProjectSheets()).toBe(true)
    release()
    expect(openProjectSheets({ projectId: 'p1' })).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('hands the filter and sheet over once and keeps the filter', () => {
    const navigate = vi.fn()
    const heard = vi.fn()
    const release = registerProjectSheetsNavigator(navigate)
    const stop = onProjectSheetsRequest(heard)
    const filter = { disciplines: ['mechanical'], kinds: ['drawing' as const] }
    expect(openProjectSheets({ projectId: 'p2', filter, sheetId: 's3' })).toBe(true)
    expect(navigate).toHaveBeenCalledWith(projectSheetsRouteOf('p2'))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(takeProjectSheetsRequest('p2', 'sheets.p2')).toEqual({
      projectId: 'p2',
      filter,
      sheetId: 's3',
    })
    expect(takeProjectSheetsRequest('p2', 'sheets.p2')).toBeNull()
    expect(lastProjectSheetsFilter(projectSheetsDocumentId('p2'))).toEqual(filter)
    stop()
    release()
  })

  it('reads only the well-formed fields of a kept filter', () => {
    keepProjectSheetsFilter('sheets.p3', {
      disciplines: ['structural'],
      kinds: ['spec', 'nope' as never],
      order: 'sideways' as never,
    })
    expect(lastProjectSheetsFilter('sheets.p3')).toEqual({
      disciplines: ['structural'],
      kinds: ['spec'],
    })
    expect(lastProjectSheetsFilter('sheets.none')).toEqual({})
  })
})

describe('several Sheets tabs of a project (sheet-tabs.md, STB-2)', () => {
  it('names further tabs with a key and reads their project back', () => {
    expect(projectSheetsTabId('p1')).toBe('sheets.p1')
    expect(projectSheetsTabId('p1', 'k2')).toBe('sheets.p1~k2')
    expect(projectOfSheetsTab('sheets.p1~k2')).toBe('p1')
    expect(projectOfSheetsTab('sheets.~k2')).toBeNull()
    const fresh = newProjectSheetsTabId('p1')
    expect(fresh).toMatch(/^sheets\.p1~[0-9a-z]+$/)
    expect(newProjectSheetsTabId('p1')).not.toBe(fresh)
    expect(projectOfSheetsTab(fresh)).toBe('p1')
    expect(isFirstSheetsTab('sheets.p1')).toBe(true)
    expect(isFirstSheetsTab(fresh)).toBe(false)
    expect(isFirstSheetsTab('p1')).toBe(false)
    expect(isFirstSheetsTab(null)).toBe(false)
  })

  it('keeps filters per tab; the first tab reads the old per-project key once', () => {
    const items = new Map<string, string>()
    const sessionStorage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    }
    vi.stubGlobal('sessionStorage', sessionStorage)
    // What an earlier version kept, by project.
    sessionStorage.setItem('auxx-project-sheets-filter:p4', JSON.stringify({ revisions: ['2'] }))
    const further = projectSheetsTabId('p4', 'k')
    expect(lastProjectSheetsFilter(further)).toEqual({})
    expect(lastProjectSheetsFilter('sheets.p4')).toEqual({ revisions: ['2'] })
    expect(sessionStorage.getItem('auxx-project-sheets-filter:p4')).toBeNull()
    expect(sessionStorage.getItem('auxx-project-sheets-filter:sheets.p4')).not.toBeNull()
    keepProjectSheetsFilter(further, { disciplines: ['civil'] })
    expect(lastProjectSheetsFilter(further)).toEqual({ disciplines: ['civil'] })
    expect(lastProjectSheetsFilter('sheets.p4')).toEqual({ revisions: ['2'] })
    forgetProjectSheetsFilter(further)
    expect(lastProjectSheetsFilter(further)).toEqual({})
    vi.unstubAllGlobals()
  })
})

describe('the Sheets tab’s name (SG-15, L3)', () => {
  it('is the project’s, then Sheets', () => {
    expect(projectSheetsTabName(' Fig St ')).toBe('Fig St · Sheets')
    expect(projectSheetsTabName('')).toBe('Sheets')
    expect(projectSheetsTabName(undefined)).toBe('Sheets')
  })
})

describe('requests to one of several Sheets tabs (sheet-tabs.md, STB-3)', () => {
  it('routes a request naming no tab to the last active tab, else the first open one', () => {
    const navigate = vi.fn()
    const release = registerProjectSheetsNavigator(navigate)
    const stop = registerProjectSheetsLastActive((projectId) =>
      projectId === 'q1' ? 'sheets.q1~b' : null,
    )
    const filter = { disciplines: ['structural'] }
    openProjectSheets({ projectId: 'q1', sheetId: 's1', filter })
    // The address and the kept filter are the last active tab's.
    expect(navigate).toHaveBeenLastCalledWith(projectSheetsRouteOf('q1', 'sheets.q1~b'))
    expect(lastProjectSheetsFilter('sheets.q1~b')).toEqual(filter)
    // Not while that tab is not open; then to it, not to the first.
    expect(takeOpenProjectSheetsRequests(['sheets.q1'], () => 'sheets.q1~b')).toEqual([
      { tabId: 'sheets.q1', request: { projectId: 'q1', sheetId: 's1', filter } },
    ])
    openProjectSheets({ projectId: 'q1', sheetId: 's2' })
    expect(
      takeOpenProjectSheetsRequests(['sheets.q1', 'sheets.q1~b'], () => 'sheets.q1~b'),
    ).toEqual([{ tabId: 'sheets.q1~b', request: { projectId: 'q1', sheetId: 's2' } }])
    expect(takeOpenProjectSheetsRequests(['sheets.q1', 'sheets.q1~b'], () => null)).toEqual([])
    stop()
    release()
  })

  it('gives a request naming a tab to that tab only, once it is open', () => {
    const release = registerProjectSheetsNavigator(vi.fn())
    openProjectSheets({ projectId: 'q2', sheetId: 's1', tabId: 'sheets.q2~c' })
    expect(takeOpenProjectSheetsRequests(['sheets.q2'], () => 'sheets.q2')).toEqual([])
    expect(takeProjectSheetsRequest('q2', 'sheets.q2')).toBeNull()
    expect(takeOpenProjectSheetsRequests(['sheets.q2', 'sheets.q2~c'], () => 'sheets.q2')).toEqual([
      { tabId: 'sheets.q2~c', request: { projectId: 'q2', sheetId: 's1', tabId: 'sheets.q2~c' } },
    ])
    release()
  })

  it('asks for a new tab once, under a fresh id the address names', () => {
    const navigate = vi.fn()
    const release = registerProjectSheetsNavigator(navigate)
    openProjectSheets({ projectId: 'q3', sheetId: 's4', newTab: 'tile' })
    const asked = takeNewProjectSheetsTabs()
    expect(asked).toHaveLength(1)
    const { tabId } = asked[0]
    expect(asked[0]).toMatchObject({ projectId: 'q3', newTab: 'tile' })
    expect(projectOfSheetsTab(tabId)).toBe('q3')
    expect(isFirstSheetsTab(tabId)).toBe(false)
    expect(navigate).toHaveBeenLastCalledWith(projectSheetsRouteOf('q3', tabId))
    expect(takeNewProjectSheetsTabs()).toEqual([])
    expect(takeOpenProjectSheetsRequests(['sheets.q3', tabId], () => 'sheets.q3')).toEqual([
      { tabId, request: { projectId: 'q3', sheetId: 's4', tabId } },
    ])
    release()
  })
})

describe('tabOutsideProject (tile close, TC1)', () => {
  it('tells a tab outside the project shown', () => {
    const project = { id: 'p', members: new Set(['a']) }
    expect(tabOutsideProject('a', project)).toBe(false)
    expect(tabOutsideProject('sheets.p', project)).toBe(false)
    expect(tabOutsideProject('b', project)).toBe(true)
    expect(tabOutsideProject('sheets.other', project)).toBe(true)
  })
})
