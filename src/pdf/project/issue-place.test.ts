import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  defaultIssuePlace,
  insertionIndex,
  issueNamed,
  issuePlaceChoice,
  issuePlaceOf,
  issuePlaceOptions,
  issuePlaceValue,
  placeRank,
  reorderSheet,
  revisionRank,
} from './issue-place'

/** Issue 1 (the CD set), Bulletins 3 and 4: the plan's example. */
const issues = [
  { id: 'i1', name: 'Issue 1', date: '2026-01-10', documentIds: ['cd'] },
  { id: 'b3', name: 'Bulletin 3', date: '2026-03-01', documentIds: ['b3'] },
  { id: 'b4', name: 'Bulletin 4', date: '2026-04-01', documentIds: ['b4'] },
]

const revision = (pageId: string, issueId: string) => ({ documentId: 'doc', pageId, issueId })

/** A-101 in Issue 1, Bulletin 3 and Bulletin 4. */
const sheet = (): ProjectSheet => ({
  id: 's1',
  number: 'A-101',
  revisions: [revision('p1', 'i1'), revision('p3', 'b3'), revision('p4', 'b4')],
})

describe('issue rank and place (IO-1)', () => {
  it('ranks a revision by its issue’s index, -1 for none', () => {
    expect(revisionRank({ issueId: 'i1' }, issues)).toBe(0)
    expect(revisionRank({ issueId: 'b4' }, issues)).toBe(2)
    expect(revisionRank({ issueId: 'gone' }, issues)).toBe(-1)
    expect(placeRank({ kind: 'start' }, issues)).toBe(-1)
    expect(placeRank({ kind: 'after', issueId: 'b3' }, issues)).toBe(1)
    // An issue the project does not hold is the latest: the end.
    expect(placeRank({ kind: 'after', issueId: 'gone' }, issues)).toBe(2)
  })

  it('inserts at every place kind; after the latest is the end, as before', () => {
    expect(insertionIndex(sheet(), issues, { kind: 'start' })).toBe(0)
    expect(insertionIndex(sheet(), issues, { kind: 'after', issueId: 'i1' })).toBe(1)
    expect(insertionIndex(sheet(), issues, { kind: 'after', issueId: 'b3' })).toBe(2)
    expect(insertionIndex(sheet(), issues, { kind: 'after', issueId: 'b4' })).toBe(3)
    expect(insertionIndex(sheet(), issues, { kind: 'after', issueId: 'gone' })).toBe(3)
    expect(insertionIndex({ revisions: [] }, issues, { kind: 'start' })).toBe(0)
  })

  it('places after a sheet’s revisions of the place’s issue when the sheet has none of it', () => {
    // A-102 came in Issue 1 and Bulletin 4 only: after Bulletin 3 is before Bulletin 4's.
    const skipped = { revisions: [revision('q1', 'i1'), revision('q4', 'b4')] }
    expect(insertionIndex(skipped, issues, { kind: 'after', issueId: 'b3' })).toBe(1)
    expect(insertionIndex(skipped, issues, { kind: 'after', issueId: 'i1' })).toBe(1)
    // Only in Bulletin 4: anything placed before it goes first.
    const late = { revisions: [revision('r4', 'b4')] }
    expect(insertionIndex(late, issues, { kind: 'after', issueId: 'b3' })).toBe(0)
  })

  it('puts a second revision of one issue after the first (the place after that issue)', () => {
    const twice = {
      revisions: [
        revision('p1', 'i1'),
        revision('p3', 'b3'),
        revision('p3b', 'b3'),
        revision('p4', 'b4'),
      ],
    }
    expect(insertionIndex(twice, issues, { kind: 'after', issueId: 'b3' })).toBe(3)
  })

  it('reads the place an issue holds', () => {
    expect(issuePlaceOf(issues, 'i1')).toEqual({ kind: 'start' })
    expect(issuePlaceOf(issues, 'b4')).toEqual({ kind: 'after', issueId: 'b3' })
    expect(issuePlaceOf(issues, 'gone')).toBeNull()
    expect(issuePlaceValue({ kind: 'start' })).toBe('start')
    expect(issuePlaceValue({ kind: 'after', issueId: 'b3' })).toBe('b3')
  })

  it('lists the dropdown: the start, each issue, the last marked latest; except the moved one', () => {
    expect(issuePlaceOptions({ issues })).toEqual([
      { value: 'start', place: { kind: 'start' }, label: 'At the start' },
      { value: 'i1', place: { kind: 'after', issueId: 'i1' }, label: 'Issue 1' },
      { value: 'b3', place: { kind: 'after', issueId: 'b3' }, label: 'Bulletin 3' },
      { value: 'b4', place: { kind: 'after', issueId: 'b4' }, label: 'Bulletin 4 (latest)' },
    ])
    expect(issuePlaceOptions({ issues }, 'b4').map((option) => option.label)).toEqual([
      'At the start',
      'Issue 1',
      'Bulletin 3 (latest)',
    ])
    expect(issuePlaceOptions({}).map((option) => option.value)).toEqual(['start'])
  })

  it('re-sorts a sheet by rank, stable, and keeps it when in order', () => {
    const inOrder = sheet()
    expect(reorderSheet(inOrder, issues)).toBe(inOrder)
    // Bulletin 4 moved before Bulletin 3; Bulletin 3's two revisions keep their order.
    const moved = [issues[0]!, issues[2]!, issues[1]!]
    const twice: ProjectSheet = {
      ...sheet(),
      revisions: [
        revision('p1', 'i1'),
        revision('p3', 'b3'),
        revision('p3b', 'b3'),
        revision('p4', 'b4'),
      ],
    }
    const sorted = reorderSheet(twice, moved)
    expect(sorted).not.toBe(twice)
    expect(sorted.revisions.map((each) => each.pageId)).toEqual(['p1', 'p4', 'p3', 'p3b'])
    expect(sorted.id).toBe('s1')
    expect(twice.revisions.map((each) => each.pageId)).toEqual(['p1', 'p3', 'p3b', 'p4'])
  })
})

describe('the Issue after select (IO-8, D9)', () => {
  it('finds an issue by its name, trimmed and case-insensitive', () => {
    expect(issueNamed(issues, ' bulletin 3 ')?.id).toBe('b3')
    expect(issueNamed(issues, 'Bulletin 5')).toBeNull()
    expect(issueNamed(issues, '  ')).toBeNull()
  })

  it('defaults to after the latest issue; none without issues', () => {
    expect(defaultIssuePlace({ issues })).toEqual({ kind: 'after', issueId: 'b4' })
    expect(defaultIssuePlace({ issues: [] })).toBeNull()
    expect(defaultIssuePlace({})).toBeNull()
  })

  it('keeps the person’s place for a new name, and locks an existing issue’s (IO15)', () => {
    const project = { issues }
    expect(issuePlaceChoice(project, 'Bulletin 1', null)).toEqual({
      place: { kind: 'after', issueId: 'b4' },
      locked: false,
    })
    expect(issuePlaceChoice(project, 'Bulletin 1', { kind: 'after', issueId: 'i1' })).toEqual({
      place: { kind: 'after', issueId: 'i1' },
      locked: false,
    })
    // "bulletin 3" is the project's Bulletin 3: after Issue 1, whatever was chosen.
    expect(issuePlaceChoice(project, 'bulletin 3', { kind: 'start' })).toEqual({
      place: { kind: 'after', issueId: 'i1' },
      locked: true,
    })
    expect(issuePlaceChoice(project, 'Issue 1', null)).toEqual({
      place: { kind: 'start' },
      locked: true,
    })
    // Without issues there is nothing to choose: the select is hidden.
    expect(issuePlaceChoice({ issues: [] }, 'Issue 1', null)).toEqual({
      place: null,
      locked: false,
    })
  })
})
