import { describe, expect, it } from 'vitest'
import { pageRefOf, resolvePageRef } from './page-ref-resolve'
import {
  createRegisterIndex,
  defaultIssueName,
  freeIssueName,
  isSupersededInRegister,
  type ProjectSheet,
  PROJECT_REGISTER_LIMITS,
  projectRegisterErrors,
  registerAssetIds,
  registerIndex,
  sheetByNumber,
  sheetOfPage,
} from './project-register'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

/** The issue every revision below names (every revision has one, IO4). */
const ISSUES = [{ id: 'i1', name: 'Issue 1', date: '2026-10-01', documentIds: ['bid'] }]
const I = 'i1'

const register = (): ProjectSheet[] => [
  {
    id: 's1',
    number: 'A-101',
    revisions: [
      { documentId: 'bid', pageId: 'p1', sha256: SHA_A, issueId: I },
      { documentId: 'add1', pageId: 'p1', sha256: SHA_B, issueId: I },
    ],
  },
  { id: 's2', number: ' a-102 ', revisions: [{ documentId: 'bid', pageId: 'p2', issueId: I }] },
  // A repeated number (the register does not forbid it): the first sheet answers.
  {
    id: 's3',
    number: 'A-101',
    revisions: [{ documentId: 'bid', pageId: 'p3', sha256: SHA_A, issueId: I }],
  },
]

describe('register index (PS-2)', () => {
  it('answers as the scans did: by id, number, page and current revision', () => {
    const sheets = register()
    const index = registerIndex(sheets)
    expect(index.byId('s2')?.number).toBe(' a-102 ')
    expect(index.byId('nope')).toBeUndefined()
    expect(index.byNumber('a-101')?.id).toBe('s1')
    expect(sheetByNumber(sheets, ' A-102')?.id).toBe('s2')
    expect(index.ofPage('bid', 'p1')).toEqual({ sheet: sheets[0], index: 0, current: false })
    expect(sheetOfPage(sheets, 'add1', 'p1')).toEqual({
      sheet: sheets[0],
      index: 1,
      current: true,
    })
    expect(sheetOfPage(sheets, 'bid', 'p9')).toBeNull()
    expect(sheetOfPage(undefined, 'bid', 'p1')).toBeNull()
    expect(index.currentOf('s1')).toEqual({
      documentId: 'add1',
      pageId: 'p1',
      sha256: SHA_B,
      issueId: I,
    })
    expect(index.currentOf('nope')).toBeUndefined()
    expect(isSupersededInRegister(sheets, 'bid', 'p1')).toBe(true)
    expect(isSupersededInRegister(sheets, 'add1', 'p1')).toBe(false)
    expect(isSupersededInRegister(sheets, 'bid', 'p9')).toBe(false)
  })

  it('is built once per array, again when its length changed', () => {
    const sheets = register()
    expect(registerIndex(sheets)).toBe(registerIndex(sheets))
    expect(registerIndex(register())).not.toBe(registerIndex(sheets))
    const before = registerIndex(sheets)
    sheets.push({
      id: 's4',
      number: 'M-1',
      revisions: [{ documentId: 'm', pageId: 'p1', issueId: I }],
    })
    expect(registerIndex(sheets)).not.toBe(before)
    expect(sheetByNumber(sheets, 'm-1')?.id).toBe('s4')
  })

  it('keeps its maps current through addSheet and addRevision', () => {
    const sheets = register()
    const index = createRegisterIndex(sheets)
    const sheet = index.byId('s2')!
    index.addRevision(sheet, { documentId: 'add1', pageId: 'p2', issueId: I })
    expect(sheet.revisions).toHaveLength(2)
    expect(index.ofPage('add1', 'p2')).toMatchObject({ index: 1, current: true })
    // `current` is read from the sheet: the earlier revision is superseded now.
    expect(index.ofPage('bid', 'p2')).toMatchObject({ index: 0, current: false })
    index.addSheet({
      id: 's5',
      number: 'E-1',
      revisions: [{ documentId: 'e', pageId: 'p1', issueId: I }],
    })
    expect(sheets.at(-1)?.id).toBe('s5')
    expect(index.byNumber('e-1')?.id).toBe('s5')
    expect(index.ofPage('e', 'p1')?.sheet.id).toBe('s5')
  })

  it('re-indexes a sheet’s pages through insertRevision and removeRevision (issue order, IO-3)', () => {
    const sheets = register()
    const index = createRegisterIndex(sheets)
    const sheet = index.byId('s1')!
    // s1: bid/p1, add1/p1. A revision in the history, between them.
    index.insertRevision(sheet, { documentId: 'mid', pageId: 'p1', issueId: I }, 1)
    expect(sheet.revisions.map((revision) => revision.documentId)).toEqual(['bid', 'mid', 'add1'])
    expect(index.ofPage('mid', 'p1')).toMatchObject({ index: 1, current: false })
    expect(index.ofPage('add1', 'p1')).toMatchObject({ index: 2, current: true })
    // At the start, and past the end (the end).
    index.insertRevision(sheet, { documentId: 'first', pageId: 'p1', issueId: I }, 0)
    index.insertRevision(sheet, { documentId: 'last', pageId: 'p1', issueId: I }, 99)
    expect(index.ofPage('first', 'p1')).toMatchObject({ index: 0 })
    expect(index.ofPage('bid', 'p1')).toMatchObject({ index: 1 })
    expect(index.ofPage('last', 'p1')).toMatchObject({ index: 4, current: true })
    expect(index.removeRevision(sheet, 1)).toMatchObject({ documentId: 'bid' })
    expect(index.ofPage('bid', 'p1')).toBeNull()
    expect(index.ofPage('mid', 'p1')).toMatchObject({ index: 1 })
    expect(index.ofPage('last', 'p1')).toMatchObject({ index: 3, current: true })
    expect(index.removeRevision(sheet, 9)).toBeUndefined()
    // Another sheet's pages are untouched.
    expect(index.ofPage('bid', 'p2')).toMatchObject({ index: 0, current: true })
  })
})

describe('sheet files of the register (PS-2)', () => {
  it('accepts a revision’s sha256 as lowercase SHA-256 hex, and refuses anything else', () => {
    expect(projectRegisterErrors(register(), ISSUES)).toEqual([])
    for (const sha256 of ['A'.repeat(64), 'a'.repeat(63), 7, ''])
      expect(
        projectRegisterErrors(
          [
            {
              id: 's1',
              number: 'A-1',
              revisions: [{ documentId: 'd', pageId: 'p', sha256, issueId: I }],
            },
          ],
          ISSUES,
        ),
      ).toEqual([
        'Project sheet 1, revision 1 needs a sheet file id (lowercase SHA-256 hex) or none.',
      ])
  })

  it('lists every revision’s sheet file once', () => {
    expect(registerAssetIds(register())).toEqual([SHA_A, SHA_B])
    expect(registerAssetIds(undefined)).toEqual([])
  })
})

describe('PageRef against the register (PS-2)', () => {
  it('resolves a sheet to its current revision, or with pin to its own', () => {
    const sheets = register()
    const ref = { sheetId: 's1', documentId: 'bid', pageId: 'p1' }
    expect(resolvePageRef(ref, sheets)).toEqual({ documentId: 'add1', pageId: 'p1' })
    expect(resolvePageRef(ref, sheets, { pin: true })).toEqual({ documentId: 'bid', pageId: 'p1' })
  })

  it('resolves a page of a file, or a sheet the register no longer holds, to its own page', () => {
    const sheets = register()
    expect(resolvePageRef({ documentId: 'bid', pageId: 'p1' }, sheets)).toEqual({
      documentId: 'bid',
      pageId: 'p1',
    })
    expect(resolvePageRef({ sheetId: 'gone', documentId: 'x', pageId: 'y' }, sheets)).toEqual({
      documentId: 'x',
      pageId: 'y',
    })
    expect(resolvePageRef({ sheetId: 's1', documentId: 'x', pageId: 'y' }, undefined)).toEqual({
      documentId: 'x',
      pageId: 'y',
    })
  })

  it('names the sheet of a page that is a register revision', () => {
    const sheets = register()
    expect(pageRefOf('bid', 'p1', sheets)).toEqual({
      sheetId: 's1',
      documentId: 'bid',
      pageId: 'p1',
    })
    expect(pageRefOf('bid', 'p9', sheets)).toEqual({ documentId: 'bid', pageId: 'p9' })
    expect(pageRefOf('bid', 'p1', undefined)).toEqual({ documentId: 'bid', pageId: 'p1' })
  })
})

describe('revision alignments (PS-9)', () => {
  const alignment = (extra: Record<string, unknown> = {}) => ({
    fromRevision: 'p1',
    transform: {
      scale: 1.002,
      rotationDeg: 359.5,
      translateMm: { x: 3, y: -2 },
    },
    method: 'grid',
    residualMm: 0.3,
    confidence: 'auto-good',
    ...extra,
  })
  const pair = (x: number) => ({
    older: { x, y: 0 },
    newer: { x: x + 1, y: 1 },
  })
  // Three revisions of one sheet; `at` names which one holds the alignment (2: the current one).
  const sheets = (value: unknown, at = 2) => [
    {
      id: 's1',
      number: 'A-101',
      revisions: [
        { documentId: 'bid', pageId: 'p1', issueId: I },
        { documentId: 'add1', pageId: 'p2', issueId: I },
        { documentId: 'add2', pageId: 'p3', issueId: I },
      ].map((revision, index) => (index === at ? { ...revision, alignment: value } : revision)),
    },
    {
      id: 's2',
      number: 'A-102',
      revisions: [{ documentId: 'bid', pageId: 'q1', issueId: I }],
    },
  ]
  const errorsOf = (value: unknown, at = 2) => projectRegisterErrors(sheets(value, at), ISSUES)

  it('accepts an alignment onto an earlier revision of the same sheet', () => {
    expect(errorsOf(alignment())).toEqual([])
    expect(errorsOf(alignment({ fromRevision: 'p2' }))).toEqual([])
    expect(errorsOf(alignment(), 1)).toEqual([])
    expect(
      errorsOf(
        alignment({
          method: 'points',
          confidence: 'confirmed',
          confirmedBy: 'Ana',
          points: [pair(0), pair(10), pair(20)],
          residualMm: 0,
        }),
      ),
    ).toEqual([])
    expect(
      errorsOf(
        alignment({
          points: Array.from({ length: PROJECT_REGISTER_LIMITS.alignmentPoints }, (_, i) =>
            pair(i),
          ),
        }),
      ),
    ).toEqual([])
  })

  it('refuses an alignment on a first revision, or from a page that is not an earlier revision', () => {
    expect(errorsOf(alignment(), 0)).toEqual([
      'Project sheet 1, revision 1 is the sheet’s first revision and aligns onto none.',
    ])
    for (const fromRevision of ['nope', 'p3', 'q1', 7])
      expect(errorsOf(alignment({ fromRevision })), String(fromRevision)).toEqual([
        'Project sheet 1, revision 3 needs an alignment from an earlier revision of the same sheet.',
      ])
    // A later revision is not one before it.
    expect(errorsOf(alignment({ fromRevision: 'p3' }), 1)).toHaveLength(1)
  })

  it('refuses each malformed part with one error', () => {
    const cases: [string, unknown][] = [
      ['not an object', 'grid'],
      ['unknown key', alignment({ extra: 1 })],
      [
        'scale 0',
        alignment({
          transform: { scale: 0, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
        }),
      ],
      [
        'scale negative',
        alignment({
          transform: { scale: -1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
        }),
      ],
      [
        'scale infinite',
        alignment({
          transform: {
            scale: Infinity,
            rotationDeg: 0,
            translateMm: { x: 0, y: 0 },
          },
        }),
      ],
      [
        'rotation 360',
        alignment({
          transform: {
            scale: 1,
            rotationDeg: 360,
            translateMm: { x: 0, y: 0 },
          },
        }),
      ],
      [
        'rotation negative',
        alignment({
          transform: { scale: 1, rotationDeg: -1, translateMm: { x: 0, y: 0 } },
        }),
      ],
      [
        'move not finite',
        alignment({
          transform: {
            scale: 1,
            rotationDeg: 0,
            translateMm: { x: NaN, y: 0 },
          },
        }),
      ],
      [
        'move extra key',
        alignment({
          transform: {
            scale: 1,
            rotationDeg: 0,
            translateMm: { x: 0, y: 0, z: 0 },
          },
        }),
      ],
      [
        'transform extra key',
        alignment({
          transform: {
            scale: 1,
            rotationDeg: 0,
            translateMm: { x: 0, y: 0 },
            skew: 0,
          },
        }),
      ],
      ['transform missing move', alignment({ transform: { scale: 1, rotationDeg: 0 } })],
      ['method', alignment({ method: 'magic' })],
      ['confidence', alignment({ confidence: 'sure' })],
      ['residual negative', alignment({ residualMm: -0.1 })],
      ['residual not finite', alignment({ residualMm: NaN })],
      ['confirmedBy unconfirmed', alignment({ confirmedBy: 'Ana' })],
      ['confirmedBy blank', alignment({ confidence: 'confirmed', confirmedBy: ' ' })],
      ['one point pair', alignment({ points: [pair(0)] })],
      [
        'too many point pairs',
        alignment({
          points: Array.from({ length: PROJECT_REGISTER_LIMITS.alignmentPoints + 1 }, (_, i) =>
            pair(i),
          ),
        }),
      ],
      [
        'point not finite',
        alignment({
          points: [pair(0), { older: { x: 1, y: Infinity }, newer: { x: 0, y: 0 } }],
        }),
      ],
      ['point extra key', alignment({ points: [pair(0), { ...pair(1), weight: 1 }] })],
      ['points method without points', alignment({ method: 'points' })],
    ]
    for (const [label, value] of cases) {
      const errors = errorsOf(value)
      expect(errors, label).toHaveLength(1)
      expect(errors[0], label).toMatch(/^Project sheet 1, revision 3 needs /)
    }
  })
})

describe('issue names (IO-2, IO4)', () => {
  const named = (...names: string[]) => names.map((name) => ({ name }))

  it('names an issue brought in without one “Issue N”, N the issue count + 1', () => {
    expect(defaultIssueName({})).toBe('Issue 1')
    expect(defaultIssueName({ issues: named('Bid set', 'Bulletin 3') })).toBe('Issue 3')
  })

  it('raises N past names already held, trimmed and in any case', () => {
    expect(defaultIssueName({ issues: named('Bid set', ' issue 3 ', 'ISSUE 4') })).toBe('Issue 5')
    expect(freeIssueName(named('Issue 1', 'Issue 2'), 1)).toBe('Issue 3')
    expect(freeIssueName(undefined, 1)).toBe('Issue 1')
    expect(freeIssueName(named('Issue 1'), 0)).toBe('Issue 2')
  })
})
