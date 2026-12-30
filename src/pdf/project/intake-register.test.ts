import { describe, expect, it } from 'vitest'
import { createProjectDocument, projectDocumentErrors } from '../../persistence/project-document'
import { currentRevision, registerAssetIds } from '../../persistence/project-register'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { ProjectSheet } from '../../persistence/project-register'
import { readNarrative } from '../intake/narrative'
import { applyIntake, type IntakeSheetFile, type IntakeSheetResult } from './intake-register'

let counter = 0
const newId = () => `sheet-${++counter}`
const sha = (n: number) => n.toString(16).padStart(64, '0')

const project = () => createProjectDocument({ name: '100 Main', documentId: 'proj', members: [] })

const drawing = (n: number, number: string | null, title?: string): IntakeSheetFile => ({
  sha256: sha(n),
  kind: 'drawing',
  number,
  ...(title ? { title } : {}),
  sourceIndexes: [n - 1],
})

/** A drop's issue without a name (IO4): "Issue N" at the register. */
const unnamed = (id = 'issue-drop') => ({ id, date: '2026-10-01' })

describe('the register filled from intake (PS-6)', () => {
  it('adds a sheet per file, named by the file’s ids, with the volume as a hidden source', () => {
    counter = 0
    const { project: next, results } = applyIntake(project(), {
      volume: { documentId: 'vol-1a', fileName: 'Binding 1A.pdf' },
      files: [
        drawing(1, 'A-101', 'LEVEL 1 PLAN'),
        drawing(2, 'S-201'),
        drawing(3, null),
        {
          sha256: sha(4),
          kind: 'spec',
          number: '092900',
          title: 'GYPSUM BOARD',
          sourceIndexes: [3, 4, 5],
        },
      ],
      issue: unnamed(),
      newId,
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(results.map((result) => result.action)).toEqual(['added', 'added', 'added', 'added'])
    expect(next.sheets).toEqual([
      {
        id: 'sheet-1',
        number: 'A-101',
        title: 'LEVEL 1 PLAN',
        discipline: 'architectural',
        revisions: [
          {
            documentId: `sf-${sha(1)}`,
            pageId: `sf-${sha(1)}-p0`,
            sha256: sha(1),
            source: { documentId: 'vol-1a', sourceIndexes: [0] },
            issueId: 'issue-drop',
            date: '2026-10-01',
          },
        ],
      },
      expect.objectContaining({ number: 'S-201', discipline: 'structural' }),
      expect.objectContaining({ number: 'Binding 1A p. 3' }),
      expect.objectContaining({ number: '092900', title: 'GYPSUM BOARD', kind: 'spec' }),
    ])
    expect(next.sheets![3]).not.toHaveProperty('discipline')
    expect(next.members).toEqual([
      { documentId: 'vol-1a', fileName: 'Binding 1A.pdf', role: 'source' },
    ])
    // Every revision has an issue (IO4): without a name, "Issue 1" for the first.
    expect(next.issues).toEqual([
      { id: 'issue-drop', name: 'Issue 1', date: '2026-10-01', documentIds: ['vol-1a'] },
    ])
    // The release scan keeps every file; each revision resolves to its file and page.
    expect(registerAssetIds(next.sheets)).toEqual([sha(1), sha(2), sha(3), sha(4)])
    const revision = currentRevision(next.sheets![0]!)
    expect(sheetFileOfPage(revision.documentId, revision.pageId)).toEqual({
      sha256: sha(1),
      sourceIndex: 0,
    })
  })

  it('revises sheets of the same number (a bulletin), with the issue and the pairs', () => {
    counter = 0
    const first = applyIntake(project(), {
      volume: { documentId: 'vol', fileName: 'Binding 2B.pdf' },
      files: [drawing(1, 'S-101'), drawing(2, 'S-102', 'FRAMING')],
      issue: unnamed(),
      newId,
    }).project
    const {
      project: next,
      results,
      pairs,
    } = applyIntake(first, {
      volume: { documentId: 'b3', fileName: 'Bulletin 3.pdf' },
      files: [
        drawing(12, 's-102', 'FRAMING REV'),
        drawing(13, 'S-103'),
        drawing(14, 'S-103'),
        drawing(15, 'S-103'),
      ],
      issue: { id: 'issue-b3', name: 'Bulletin 3', date: '2026-11-04' },
      newId,
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(results.map((result) => result.action)).toEqual(['revised', 'added', 'added', 'added'])
    const s102 = next.sheets!.find((sheet) => sheet.id === 'sheet-2')!
    expect(s102.title).toBe('FRAMING REV')
    expect(s102.revisions.map((revision) => revision.sha256)).toEqual([sha(2), sha(12)])
    expect(currentRevision(s102)).toMatchObject({ issueId: 'issue-b3', date: '2026-11-04' })
    expect(pairs).toEqual([
      {
        sheetId: 'sheet-2',
        older: { documentId: `sf-${sha(2)}`, pageId: `sf-${sha(2)}-p0` },
        newer: { documentId: `sf-${sha(12)}`, pageId: `sf-${sha(12)}-p0` },
      },
    ])
    // A number twice in one volume: the second is a sheet of its own, named after the issue.
    expect(next.sheets!.map((sheet) => sheet.number)).toEqual([
      'S-101',
      'S-102',
      'S-103',
      'S-103 (Bulletin 3)',
      'S-103 (Bulletin 3 2)',
    ])
    expect(next.issues).toEqual([
      { id: 'issue-drop', name: 'Issue 1', date: '2026-10-01', documentIds: ['vol'] },
      { id: 'issue-b3', name: 'Bulletin 3', date: '2026-11-04', documentIds: ['b3'] },
    ])
  })

  it('reuses an issue of the same name (another file of the drop): its id, the volume added', () => {
    counter = 0
    const first = applyIntake(project(), {
      volume: { documentId: 'b3-m', fileName: 'Bulletin 3 - M.pdf' },
      files: [drawing(1, 'M-101')],
      issue: { id: 'issue-b3', name: 'Bulletin 3', date: '2026-11-04' },
      newId,
    }).project
    const next = applyIntake(first, {
      volume: { documentId: 'b3-e', fileName: 'Bulletin 3 - E.pdf' },
      files: [drawing(2, 'E-101')],
      issue: { id: 'issue-other', name: ' bulletin 3 ', date: '2026-11-05' },
      newId,
    }).project
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.issues).toEqual([
      { id: 'issue-b3', name: 'Bulletin 3', date: '2026-11-04', documentIds: ['b3-m', 'b3-e'] },
    ])
    const e101 = next.sheets!.find((sheet) => sheet.number === 'E-101')!
    expect(currentRevision(e101)).toMatchObject({ issueId: 'issue-b3', date: '2026-11-04' })
  })

  it('adds nothing for the same files again', () => {
    counter = 0
    const input = {
      volume: { documentId: 'vol', fileName: 'Binding 1B.pdf' },
      files: [drawing(1, 'A-101'), drawing(2, 'A-102')],
      issue: unnamed(),
      newId,
    }
    const once = applyIntake(project(), input).project
    const again = applyIntake(once, input)
    expect(again.project).toBe(once)
    expect(again.results.map((result) => result.action)).toEqual(['unchanged', 'unchanged'])
  })

  it('stores the narrative on the issue in the same edit, a later volume’s lines merged (SR-11)', () => {
    counter = 0
    const bid = applyIntake(project(), {
      volume: { documentId: 'bid', fileName: 'Bid set.pdf' },
      files: [drawing(1, 'A-101'), drawing(2, 'A-102')],
      issue: unnamed(),
      newId,
    }).project
    const text: Record<number, string[]> = {
      3: ['BULLETIN 3', 'A-101: Relocated corridor wall at grid C', 'A-102: no change'],
      6: [
        'Bulletin 3, part 2',
        'A-102 door 4 reversed',
        'A-101: Relocated corridor wall at grid C',
      ],
    }
    const runsOf = (n: number) =>
      (text[n] ?? []).map((line, i) => ({
        text: line,
        startMm: { x: 20, y: 250 - i * 10 },
        endMm: { x: 20 + line.length * 2, y: 250 - i * 10 },
        upMm: { x: 0, y: 3 },
        boxMm: { minX: 20, minY: 250 - i * 10, maxX: 20 + line.length * 2, maxY: 253 - i * 10 },
        endsLine: true,
      }))
    const bulletin = (files: IntakeSheetFile[], documentId: string) => ({
      volume: { documentId, fileName: `${documentId}.pdf` },
      files,
      issue: { id: `issue-${documentId}`, name: 'Bulletin 3', date: '2026-11-04' },
      newId,
      narrative: (sheets: readonly ProjectSheet[], results: readonly IntakeSheetResult[]) =>
        readNarrative(
          files.map((file, i) => ({
            sheetId: results[i]!.sheetId,
            page: { documentId: results[i]!.documentId, pageId: results[i]!.pageId },
            number: file.number,
            runs: runsOf(Number.parseInt(file.sha256, 16)),
          })),
          sheets,
        ),
    })
    const first = applyIntake(
      bid,
      bulletin([drawing(3, null), drawing(4, 'A-101'), drawing(5, 'A-102')], 'b3'),
    )
    expect(projectDocumentErrors(first.project)).toEqual([])
    const [, issue] = first.project.issues!
    expect(issue.narrative).toEqual({
      page: { documentId: `sf-${sha(3)}`, pageId: `sf-${sha(3)}-p0` },
      lines: [
        { sheetIds: ['sheet-1'], text: 'A-101: Relocated corridor wall at grid C' },
        { sheetIds: ['sheet-2'], text: 'A-102: no change' },
      ],
    })
    // A later volume of the same issue: its new lines after the held ones, the page kept.
    const second = applyIntake(first.project, bulletin([drawing(6, null)], 'b3b'))
    expect(second.project.issues).toHaveLength(2)
    expect(second.project.issues![1].narrative).toEqual({
      page: { documentId: `sf-${sha(3)}`, pageId: `sf-${sha(3)}-p0` },
      lines: [...issue.narrative!.lines, { sheetIds: ['sheet-2'], text: 'A-102 door 4 reversed' }],
    })
    // The same volume again: nothing new.
    const again = applyIntake(second.project, bulletin([drawing(6, null)], 'b3b'))
    expect(again.project).toBe(second.project)
    // No narrative asked for: none stored.
    const plain = applyIntake(bid, { ...bulletin([drawing(7, null)], 'x'), narrative: undefined })
    expect(plain.project.issues![1]).not.toHaveProperty('narrative')
  })
})

describe('a sheet found by an old number (revision links, RL9)', () => {
  it('pairs a file of an alias with its sheet; the number in use wins; the sheet keeps its number', () => {
    const { project: first } = applyIntake(project(), {
      volume: { documentId: 'vol-1', fileName: 'CD.pdf' },
      issue: unnamed('i1'),
      files: [drawing(1, 'S-1'), drawing(2, 'S-2')],
      newId,
    })
    const renamed = {
      ...first,
      sheets: first.sheets!.map((sheet) =>
        sheet.number === 'S-1' ? { ...sheet, number: 'S-1N', aliases: ['S-1', 'S-2'] } : sheet,
      ),
    }
    const { results } = applyIntake(renamed, {
      volume: { documentId: 'vol-2', fileName: 'B.pdf' },
      issue: { id: 'i2', name: 'Bulletin', date: '2026-10-02' },
      files: [drawing(3, 's-1'), drawing(4, 'S-2')],
      newId,
    })
    expect(results.map((result) => result.action)).toEqual(['revised', 'revised'])
    expect(results.map((result) => result.sheetId)).toEqual(renamed.sheets!.map((s) => s.id))
  })
})

describe('every revision has an issue (IO-2, IO4)', () => {
  const add = (
    from: ReturnType<typeof project>,
    documentId: string,
    n: number,
    issue: { id: string; name?: string; date: string },
  ) =>
    applyIntake(from, {
      volume: { documentId, fileName: `${documentId}.pdf` },
      files: [drawing(n, `A-${100 + n}`)],
      issue,
      newId,
    })

  it('names an issue without a name "Issue N", N the count + 1, raised past held names', () => {
    counter = 0
    const first = add(project(), 'cd', 1, { id: 'i-cd', name: 'Issue 2', date: '2026-01-01' })
    expect(first.issue).toEqual({ id: 'i-cd', name: 'Issue 2', created: true })
    // One issue held: "Issue 2", taken, so "Issue 3".
    const second = add(first.project, 'later', 2, { ...unnamed('i-later'), name: '  ' })
    expect(second.issue).toEqual({ id: 'i-later', name: 'Issue 3', created: true })
    expect(projectDocumentErrors(second.project)).toEqual([])
    expect(second.project.issues!.map((issue) => issue.name)).toEqual(['Issue 2', 'Issue 3'])
    const sheet = second.project.sheets!.find((each) => each.number === 'A-102')!
    expect(currentRevision(sheet)).toMatchObject({ issueId: 'i-later', date: '2026-10-01' })
  })

  it('makes the volumes of one drop without a name one issue, by its id', () => {
    counter = 0
    const first = add(project(), 'v1', 1, unnamed('i-drop'))
    const second = add(first.project, 'v2', 2, unnamed('i-drop'))
    // The drop's second volume joins the issue its first made (SF1: offered on the first only).
    expect(second.issue).toEqual({ id: 'i-drop', name: 'Issue 1', created: false })
    expect(second.project.issues).toEqual([
      { id: 'i-drop', name: 'Issue 1', date: '2026-10-01', documentIds: ['v1', 'v2'] },
    ])
    expect(projectDocumentErrors(second.project)).toEqual([])
  })

  it('joins an issue of the same name, whatever id the drop gave', () => {
    counter = 0
    const first = add(project(), 'b3', 1, { id: 'i-b3', name: 'Bulletin 3', date: '2026-11-04' })
    const second = add(first.project, 'b3b', 2, {
      id: 'i-new',
      name: 'BULLETIN 3',
      date: '2026-12-01',
    })
    expect(second.issue).toEqual({ id: 'i-b3', name: 'Bulletin 3', created: false })
    expect(second.project.issues).toEqual([
      { id: 'i-b3', name: 'Bulletin 3', date: '2026-11-04', documentIds: ['b3', 'b3b'] },
    ])
    const sheet = second.project.sheets!.find((each) => each.number === 'A-102')!
    expect(currentRevision(sheet)).toMatchObject({ issueId: 'i-b3', date: '2026-11-04' })
  })

  it('records no issue when nothing new came in', () => {
    counter = 0
    const once = add(project(), 'v1', 1, unnamed('i-1'))
    const again = add(once.project, 'v1', 1, unnamed('i-2'))
    expect(again.project).toBe(once.project)
    expect(again.project.issues).toHaveLength(1)
  })
})

describe('issue order: the place of a drop (IO-3, D3, IO13, IO15)', () => {
  const ref = (n: number) => ({ documentId: `sf-${sha(n)}`, pageId: `sf-${sha(n)}-p0` })
  const shas = (sheet: ProjectSheet) => sheet.revisions.map((revision) => revision.sha256)
  /** Issue 1 (the CD set), then Bulletin 4 revising A-101. */
  const base = () => {
    counter = 0
    const cd = applyIntake(project(), {
      volume: { documentId: 'cd', fileName: 'CD.pdf' },
      files: [drawing(1, 'A-101', 'PLAN'), drawing(2, 'A-102', 'ROOF')],
      issue: { id: 'i-cd', name: 'Issue 1', date: '2026-01-01' },
      newId,
    }).project
    return applyIntake(cd, {
      volume: { documentId: 'b4', fileName: 'Bulletin 4.pdf' },
      files: [drawing(4, 'A-101', 'PLAN B4')],
      issue: { id: 'i-b4', name: 'Bulletin 4', date: '2026-04-01' },
      newId,
    }).project
  }
  const sheet = (from: ReturnType<typeof project>, number: string) =>
    from.sheets!.find((each) => each.number === number)!

  it('without a place, appends as before issue order: revised, a pair, current', () => {
    const applied = applyIntake(base(), {
      volume: { documentId: 'b5', fileName: 'Bulletin 5.pdf' },
      files: [drawing(5, 'A-101', 'PLAN B5')],
      issue: { id: 'i-b5', name: 'Bulletin 5', date: '2026-05-01' },
      newId,
    })
    expect(applied.results.map((result) => result.action)).toEqual(['revised'])
    expect(shas(sheet(applied.project, 'A-101'))).toEqual([sha(1), sha(4), sha(5)])
    expect(sheet(applied.project, 'A-101').title).toBe('PLAN B5')
    expect(applied.project.issues!.map((issue) => issue.id)).toEqual(['i-cd', 'i-b4', 'i-b5'])
    expect(applied.pairs).toEqual([{ sheetId: 'sheet-1', older: ref(4), newer: ref(5) }])
    expect(applied.neighbours).toEqual([
      {
        sheetId: 'sheet-1',
        revisions: [{ revision: ref(5), oldBefore: null, newBefore: ref(4), added: true }],
        current: true,
      },
    ])
    // After the latest issue is the same as no place.
    const after = applyIntake(base(), {
      volume: { documentId: 'b5', fileName: 'Bulletin 5.pdf' },
      files: [drawing(5, 'A-101', 'PLAN B5')],
      issue: { id: 'i-b5', name: 'Bulletin 5', date: '2026-05-01' },
      place: { kind: 'after', issueId: 'i-b4' },
      newId,
    })
    expect(after.project.sheets).toEqual(applied.project.sheets)
    expect(after.project.issues).toEqual(applied.project.issues)
  })

  it('puts an older issue into the history: the current revision and title stay (IO13)', () => {
    const applied = applyIntake(base(), {
      volume: { documentId: 'b3', fileName: 'Bulletin 3.pdf' },
      files: [drawing(3, 'A-101', 'PLAN B3'), drawing(6, 'A-102', 'ROOF B3')],
      issue: { id: 'i-b3', name: 'Bulletin 3', date: '2026-09-01' },
      place: { kind: 'after', issueId: 'i-cd' },
      newId,
    })
    expect(projectDocumentErrors(applied.project)).toEqual([])
    // A-101 had Bulletin 4 after Issue 1: history. A-102 had only Issue 1: its new current.
    expect(applied.results.map((result) => result.action)).toEqual(['history', 'revised'])
    const a101 = sheet(applied.project, 'A-101')
    expect(shas(a101)).toEqual([sha(1), sha(3), sha(4)])
    expect(currentRevision(a101).issueId).toBe('i-b4')
    expect(a101.title).toBe('PLAN B4')
    expect(sheet(applied.project, 'A-102').title).toBe('ROOF B3')
    // The issue spliced in at its place; its date orders nothing (IO16).
    expect(applied.project.issues!.map((issue) => issue.id)).toEqual(['i-cd', 'i-b3', 'i-b4'])
    // Only the new current revision is a pair (today's alignment queue).
    expect(applied.pairs).toEqual([{ sheetId: 'sheet-2', older: ref(2), newer: ref(6) }])
    expect(applied.neighbours).toEqual([
      {
        sheetId: 'sheet-1',
        revisions: [
          { revision: ref(3), oldBefore: null, newBefore: ref(1), added: true },
          { revision: ref(4), oldBefore: ref(1), newBefore: ref(3), added: false },
        ],
        current: false,
      },
      {
        sheetId: 'sheet-2',
        revisions: [{ revision: ref(6), oldBefore: null, newBefore: ref(2), added: true }],
        current: true,
      },
    ])
  })

  it('puts an issue at the start: the old first revision gets one before it', () => {
    const applied = applyIntake(base(), {
      volume: { documentId: 'x', fileName: 'Addendum.pdf' },
      files: [drawing(7, 'A-101')],
      issue: { id: 'i-x', name: 'Addendum 1', date: '2026-10-01' },
      place: { kind: 'start' },
      newId,
    })
    expect(projectDocumentErrors(applied.project)).toEqual([])
    expect(applied.results.map((result) => result.action)).toEqual(['history'])
    expect(shas(sheet(applied.project, 'A-101'))).toEqual([sha(7), sha(1), sha(4)])
    expect(applied.project.issues!.map((issue) => issue.id)).toEqual(['i-x', 'i-cd', 'i-b4'])
    expect(applied.pairs).toEqual([])
    expect(applied.neighbours).toEqual([
      {
        sheetId: 'sheet-1',
        revisions: [
          { revision: ref(7), oldBefore: null, newBefore: null, added: true },
          { revision: ref(1), oldBefore: null, newBefore: ref(7), added: false },
        ],
        current: false,
      },
    ])
  })

  it('puts an issue the project has where that issue is, whatever the place (IO15)', () => {
    const withB3 = applyIntake(base(), {
      volume: { documentId: 'b3', fileName: 'Bulletin 3 - S.pdf' },
      files: [drawing(6, 'A-102')],
      issue: { id: 'i-b3', name: 'Bulletin 3', date: '2026-09-01' },
      place: { kind: 'after', issueId: 'i-cd' },
      newId,
    }).project
    const applied = applyIntake(withB3, {
      volume: { documentId: 'b3a', fileName: 'Bulletin 3 - A.pdf' },
      files: [drawing(3, 'A-101')],
      issue: { id: 'i-other', name: 'bulletin 3', date: '2026-10-23' },
      place: { kind: 'start' },
      newId,
    })
    expect(projectDocumentErrors(applied.project)).toEqual([])
    expect(applied.issue).toEqual({ id: 'i-b3', name: 'Bulletin 3', created: false })
    expect(applied.results.map((result) => result.action)).toEqual(['history'])
    expect(shas(sheet(applied.project, 'A-101'))).toEqual([sha(1), sha(3), sha(4)])
    expect(applied.project.issues!.map((issue) => issue.id)).toEqual(['i-cd', 'i-b3', 'i-b4'])
    expect(applied.project.issues![1]!.documentIds).toEqual(['b3', 'b3a'])
    // A second revision of the issue on one sheet goes after the first (the order they came in).
    const again = applyIntake(applied.project, {
      volume: { documentId: 'b3b', fileName: 'Bulletin 3 - A2.pdf' },
      files: [drawing(8, 'A-101')],
      issue: { id: 'i-b3', name: 'Bulletin 3', date: '2026-09-01' },
      newId,
    })
    expect(shas(sheet(again.project, 'A-101'))).toEqual([sha(1), sha(3), sha(8), sha(4)])
  })

  it('leaves a byte-identical file unchanged, wherever it is placed', () => {
    const held = base()
    const applied = applyIntake(held, {
      volume: { documentId: 'cd', fileName: 'CD.pdf' },
      files: [drawing(1, 'A-101'), drawing(4, 'A-101')],
      issue: { id: 'i-y', name: 'Again', date: '2026-10-23' },
      place: { kind: 'start' },
      newId,
    })
    expect(applied.results.map((result) => result.action)).toEqual(['unchanged', 'unchanged'])
    expect(applied.project).toBe(held)
    expect(applied.pairs).toEqual([])
    expect(applied.neighbours).toEqual([])
  })
})
