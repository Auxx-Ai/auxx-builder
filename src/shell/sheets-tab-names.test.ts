import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectSheetsTabId, registerProjectSheetsLastActive } from './project-sheets-route'
import {
  lastActiveSheetsTab,
  reportSheetsTabSheets,
  resetSheetsTabNames,
  sheetsTabIssueSuffix,
  sheetTabName,
  sheetsTabName,
  sheetsTabNamesSnapshot,
  subscribeSheetsTabNames,
} from './sheets-tab-names'

const first = projectSheetsTabId('p1')
const second = projectSheetsTabId('p1', 'k2')

afterEach(() => resetSheetsTabNames())

describe('sheet tab names (STB6)', () => {
  it('names a sheet by number and title, or the number alone', () => {
    expect(sheetTabName({ number: 'A-101', title: 'Floor Plan Level 1' })).toBe(
      'A-101 · Floor Plan Level 1',
    )
    expect(sheetTabName({ number: ' S-201 ', title: '  ' })).toBe('S-201')
    expect(sheetTabName({ number: '', title: 'Cover' })).toBe('Cover')
  })

  it('keeps the first tab named after the project, whatever it reports', () => {
    reportSheetsTabSheets(new Map([[first, { number: 'A-101', title: 'Plan' }]]))
    expect(sheetsTabName(first, 'Fig St')).toBe('Fig St · Sheets')
  })

  it('names a further tab after its sheet in view, the project until it is known', () => {
    expect(sheetsTabName(second, 'Fig St')).toBe('Fig St · Sheets')
    reportSheetsTabSheets(new Map([[second, { number: 'A-101', title: 'Plan' }]]))
    expect(sheetsTabName(second, 'Fig St')).toBe('A-101 · Plan')
    // The scroll moves on.
    reportSheetsTabSheets(new Map([[second, { number: 'A-102', title: 'Roof' }]]))
    expect(sheetsTabName(second, 'Fig St')).toBe('A-102 · Roof')
    // The tab closed.
    reportSheetsTabSheets(new Map())
    expect(sheetsTabName(second, 'Fig St')).toBe('Fig St · Sheets')
  })

  it('tells listeners only of a change', () => {
    const listener = vi.fn()
    subscribeSheetsTabNames(listener)
    const sheets = new Map([[second, { number: 'A-101', title: 'Plan' }]])
    reportSheetsTabSheets(sheets)
    const snapshot = sheetsTabNamesSnapshot()
    reportSheetsTabSheets(new Map(sheets))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(sheetsTabNamesSnapshot()).toBe(snapshot)
  })

  it('reads the last active tab where the PDF app lends it, else the first', () => {
    expect(lastActiveSheetsTab('p1')).toBe(first)
    const giveBack = registerProjectSheetsLastActive((projectId) =>
      projectId === 'p1' ? second : null,
    )
    expect(lastActiveSheetsTab('p1')).toBe(second)
    expect(lastActiveSheetsTab('p2')).toBe(projectSheetsTabId('p2'))
    giveBack()
    expect(lastActiveSheetsTab('p1')).toBe(first)
  })
})

describe('sheet tab names of a set as issued (issued-sets-and-synced-scrolling.md, IS1)', () => {
  it('adds the issue to either tab’s name, and tells listeners of it', () => {
    const listener = vi.fn()
    subscribeSheetsTabNames(listener)
    reportSheetsTabSheets(
      new Map([[second, { number: 'A-101', title: 'Plan' }]]),
      new Map([
        [first, '100CD'],
        [second, '100CD'],
      ]),
    )
    expect(sheetsTabName(first, 'Fig St')).toBe('Fig St · Sheets · 100CD')
    expect(sheetsTabName(second, 'Fig St')).toBe('A-101 · Plan · 100CD')
    expect(sheetsTabIssueSuffix(first)).toBe(' · 100CD')
    const before = sheetsTabNamesSnapshot()
    // Back to current on the first tab only: a change, a new snapshot.
    reportSheetsTabSheets(
      new Map([[second, { number: 'A-101', title: 'Plan' }]]),
      new Map([[second, '100CD']]),
    )
    expect(sheetsTabName(first, 'Fig St')).toBe('Fig St · Sheets')
    expect(sheetsTabNamesSnapshot()).not.toBe(before)
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
