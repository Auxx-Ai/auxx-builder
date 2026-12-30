import { describe, expect, it } from 'vitest'
import {
  linkTeamToMembers,
  type ProjectTeamMember,
  teamFromCloud,
  teamFromNames,
  teamMemberByName,
  teamCandidates,
  teamInitials,
  teamMemberFromCandidate,
  teamMemberLine,
} from './team'

const accounts = [
  { userId: 'u-ana', name: 'Ana Ruiz', email: 'ana@smith.com' },
  { userId: 'u-bo', name: 'Bo Chen', email: 'bo@smith.com' },
  { userId: 'u-bo2', name: 'Bo Chen', email: 'bo.chen@smith.com' },
]

describe('team rows (PA-1)', () => {
  it('makes rows of names, keeping the rows of names already held', () => {
    const held: ProjectTeamMember[] = [{ id: 'k1', name: 'Ana', jobRole: 'Estimator' }]
    const rows = teamFromNames([' ana ', 'Bo', 'BO', '', 3], held, (index) => `n${index}`)
    expect(rows).toEqual([
      { id: 'k1', name: 'Ana', jobRole: 'Estimator' },
      { id: 'n1', name: 'Bo' },
    ])
    expect(rows[0]).not.toBe(held[0])
    expect(teamMemberByName(rows, ' bo ')?.id).toBe('n1')
    expect(teamMemberByName(rows, '')).toBeUndefined()
    expect(teamMemberLine(rows[0])).toBe('Ana (Estimator)')
    expect(teamMemberLine(rows[1])).toBe('Bo')
  })
})

describe('linking rows to organization members (PA2)', () => {
  it('matches by email first, then by name, any case, an account once', () => {
    const team: ProjectTeamMember[] = [
      { id: 't1', name: 'Bo Chen' },
      { id: 't2', name: 'Robert', email: ' BO.CHEN@smith.com ', jobRole: 'Detailer' },
      { id: 't3', name: ' ana ruiz ' },
      { id: 't4', name: 'Cy' },
    ]
    const before = JSON.stringify(team)
    expect(linkTeamToMembers(team, accounts)).toEqual([
      // By name: the first Bo Chen account (the second is taken by t2's email).
      { id: 't1', name: 'Bo Chen', userId: 'u-bo', email: 'bo@smith.com' },
      // By email, before any name match; its name and job role stay.
      {
        id: 't2',
        name: 'Robert',
        email: 'bo.chen@smith.com',
        userId: 'u-bo2',
        jobRole: 'Detailer',
      },
      { id: 't3', name: ' ana ruiz ', userId: 'u-ana', email: 'ana@smith.com' },
      // Not in the organization: unlinked.
      { id: 't4', name: 'Cy' },
    ])
    expect(JSON.stringify(team)).toBe(before)
  })

  it('keeps a row already linked to a member, and an account links one row', () => {
    const team: ProjectTeamMember[] = [
      { id: 't1', name: 'Ana Ruiz' },
      { id: 't2', name: 'Someone', userId: 'u-ana', email: 'ana@smith.com' },
      // Linked to an account no longer in the organization: matched again.
      { id: 't3', name: 'Bo Chen', userId: 'u-gone' },
    ]
    expect(linkTeamToMembers(team, accounts)).toEqual([
      { id: 't1', name: 'Ana Ruiz' },
      { id: 't2', name: 'Someone', userId: 'u-ana', email: 'ana@smith.com' },
      { id: 't3', name: 'Bo Chen', userId: 'u-bo', email: 'bo@smith.com' },
    ])
  })
})

describe("teamFromCloud (the body's rows as a copy of the cloud team)", () => {
  const ana = { userId: 'u-ana', name: 'Ana Ruiz', email: 'ana@smith.com', jobRole: 'Estimator' }
  const bo = { userId: 'u-bo', name: 'Bo Chen', email: 'bo@smith.com', jobRole: null }

  it('keeps a linked row (its id) and takes the account’s name, email and job role', () => {
    const team: ProjectTeamMember[] = [{ id: 'row-ana', name: 'Ana', userId: 'u-ana' }]
    expect(teamFromCloud(team, [ana])).toEqual([
      {
        id: 'row-ana',
        name: 'Ana Ruiz',
        email: 'ana@smith.com',
        userId: 'u-ana',
        jobRole: 'Estimator',
      },
    ])
  })

  it('links an unlinked row by name, adds new members, drops members who left, keeps the unlinked', () => {
    const team: ProjectTeamMember[] = [
      { id: 'row-bo', name: 'bo chen' },
      { id: 'row-gone', name: 'Cy', userId: 'u-cy' },
      { id: 'row-dana', name: 'Dana', jobRole: 'Detailer' },
    ]
    const rows = teamFromCloud(team, [ana, bo])!
    expect(rows.map((row) => [row.id === 'row-bo' ? 'row-bo' : 'new', row.userId ?? null])).toEqual(
      [
        ['new', 'u-ana'],
        ['row-bo', 'u-bo'],
        ['new', null],
      ],
    )
    expect(rows[2]).toEqual({ id: 'row-dana', name: 'Dana', jobRole: 'Detailer' })
  })

  it('answers null when the rows already agree', () => {
    const rows = teamFromCloud([], [ana, bo])!
    expect(teamFromCloud(rows, [ana, bo])).toBeNull()
  })
})

describe('team candidates (the add row)', () => {
  it('lists people of each source once, without the team', () => {
    const team: ProjectTeamMember[] = [
      { id: 't1', name: 'Ana Ruiz', userId: 'u-ana', email: 'ana@smith.com' },
      { id: 't2', name: 'Cy Doe' },
    ]
    const list = teamCandidates(team, [
      { group: 'Smith workspace', people: accounts },
      {
        group: 'Project contacts',
        people: [
          { name: 'Bo Chen', email: 'BO@smith.com', detail: 'Smith' },
          { name: ' cy doe ', detail: 'Doe Co' },
          { name: 'Dee Fox', detail: 'Fox Ltd' },
          { name: '  ' },
        ],
      },
    ])
    expect(list.map((one) => [one.group, one.key])).toEqual([
      ['Smith workspace', 'user:u-bo'],
      ['Smith workspace', 'user:u-bo2'],
      ['Project contacts', 'name:dee fox'],
    ])
    expect(list[2]).toMatchObject({ name: 'Dee Fox', detail: 'Fox Ltd' })
  })

  it('makes a row that keeps the account and email', () => {
    const row = teamMemberFromCandidate({ name: 'Bo Chen', email: 'bo@smith.com', userId: 'u-bo' })
    expect(row).toMatchObject({ name: 'Bo Chen', email: 'bo@smith.com', userId: 'u-bo' })
    expect(row.id).toBeTruthy()
    expect(linkTeamToMembers([row], accounts)[0].userId).toBe('u-bo')
  })
})

describe('team initials', () => {
  it('takes the first and last word, else the email', () => {
    expect(teamInitials('ana maria ruiz')).toBe('AR')
    expect(teamInitials(' Bo ')).toBe('B')
    expect(teamInitials('', 'cy@x.com')).toBe('C')
    expect(teamInitials('')).toBe('?')
  })
})
