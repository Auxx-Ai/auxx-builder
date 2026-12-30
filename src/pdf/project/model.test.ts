import { describe, expect, it } from 'vitest'
import { projectDocumentErrors } from '../../persistence/project-document'
import {
  addSetFolder,
  addSetMembers,
  createProjectDocument,
  moveSetMembers,
  removeSetFolder,
  removeSetMembers,
  renameSet,
  renameSetFolder,
  replaceSetMember,
  setMemberFor,
  setMemberPaths,
  setMembersDiscipline,
  setMembersFolder,
} from './model'
import type { AgentDesignPlanCut } from '../../agent/core/design-plan'
import { MODEL_ON_SHEET_COLOR } from './model-compare'
import { MODEL_OVERLAY_LOOK, modelOverlayBatchItems, modelOverlayItems } from './model-overlay'

const member = (id: string) => ({ documentId: id, fileName: `${id}.pdf` })
const ids = (set: { members: { documentId: string }[] }) => set.members.map((m) => m.documentId)

describe('set edits', () => {
  const base = createProjectDocument({ name: 'Issued', members: ['a', 'b', 'c'].map(member) })

  it('adds members once, never the set itself, each edit a valid new revision', () => {
    const added = addSetMembers(base, [member('d'), member('a'), member(base.documentId)], 1)
    expect(ids(added)).toEqual(['a', 'd', 'b', 'c'])
    expect(added.revisionId).not.toBe(base.revisionId)
    expect(projectDocumentErrors(added)).toEqual([])
    expect(addSetMembers(base, [member('a')])).toBe(base)
    // A folder the set lacks is dropped from an added member.
    expect(addSetMembers(base, [{ ...member('e'), folderId: 'nope' }]).members.at(-1)).toEqual(
      member('e'),
    )
  })

  it('removes and reorders members', () => {
    expect(ids(removeSetMembers(base, ['b']))).toEqual(['a', 'c'])
    expect(removeSetMembers(base, ['x'])).toBe(base)
    expect(ids(moveSetMembers(base, ['c'], 0))).toEqual(['c', 'a', 'b'])
    expect(ids(moveSetMembers(base, ['a', 'b'], 3))).toEqual(['c', 'a', 'b'])
    expect(moveSetMembers(base, ['a'], 0)).toBe(base)
  })

  it('groups members in folders; removing a folder keeps its members', () => {
    const withFolder = addSetFolder(base, ' Arch ', 'f1')
    const grouped = setMembersFolder(withFolder, ['a', 'b'], 'f1')
    expect(grouped.members.filter((m) => m.folderId === 'f1').length).toBe(2)
    expect(setMembersFolder(grouped, ['a'], 'missing')).toBe(grouped)
    expect(renameSetFolder(grouped, 'f1', 'Architecture').folders).toEqual([
      { id: 'f1', name: 'Architecture' },
    ])
    const removed = removeSetFolder(grouped, 'f1')
    expect(removed.folders).toBeUndefined()
    expect(ids(removed)).toEqual(['a', 'b', 'c'])
    expect(removed.members.every((m) => m.folderId === undefined)).toBe(true)
    expect(projectDocumentErrors(removed)).toEqual([])
    expect(ids(setMembersFolder(grouped, ['a'], null))).toEqual(['a', 'b', 'c'])
  })

  it('renames, records paths and builds members from PDF documents', () => {
    expect(renameSet(base, ' Issued ')).toBe(base)
    expect(renameSet(base, 'Tender').name).toBe('Tender')
    const paths = setMemberPaths(base, new Map([['a', 'Arch/a.auxx']]))
    expect(paths.members[0]).toEqual({ ...member('a'), relativePath: 'Arch/a.auxx' })
    expect(setMemberPaths(paths, new Map([['a', null]])).members[0]).toEqual(member('a'))
    expect(
      setMemberFor({ documentId: 'p', name: 'Plans', source: { fileName: 'plans.pdf' } }, 'x.auxx'),
    ).toEqual({ documentId: 'p', fileName: 'plans.pdf', relativePath: 'x.auxx' })
  })

  it('replaces a member in its place (Locate file…), or drops it for one already in the set', () => {
    const replaced = replaceSetMember(base, 'b', member('z'))
    expect(ids(replaced)).toEqual(['a', 'z', 'c'])
    expect(projectDocumentErrors(replaced)).toEqual([])
    expect(ids(replaceSetMember(base, 'b', member('c')))).toEqual(['a', 'c'])
    expect(replaceSetMember(base, 'b', member('b'))).toBe(base)
    expect(replaceSetMember(base, 'nope', member('z'))).toBe(base)
  })
})

describe('member disciplines (set schema 5, A11)', () => {
  it('guesses a PDF member’s discipline from its sheet numbers, else its file name', () => {
    expect(
      setMemberFor({
        documentId: 'p',
        name: 'Set',
        source: { fileName: 'Drawings.pdf' },
        pages: [{ label: 'G-001' }, { label: 'S-101' }, { label: 'S-102' }],
      }),
    ).toEqual({
      documentId: 'p',
      fileName: 'Drawings.pdf',
      discipline: 'structural',
      // A mixed PDF saves all its disciplines (project schema 19, VS11).
      disciplines: ['structural', 'general'],
    })
    expect(
      setMemberFor({ documentId: 'p', name: 'S', pages: [{ label: 'S-101' }, { label: 'S-102' }] }),
    ).not.toHaveProperty('disciplines')
    expect(setMemberFor({ documentId: 'p', name: 'A-101 Plans' }).discipline).toBe('architectural')
    expect(setMemberFor({ documentId: 'p', name: 'Drawings', pages: [{ label: '1' }] })).toEqual({
      documentId: 'p',
      fileName: 'Drawings',
    })
    // A design is not guessed.
    expect(setMemberFor({ documentId: 'd', name: 'S-1 Model' }, null, 'design')).toEqual({
      documentId: 'd',
      fileName: 'S-1 Model',
      kind: 'design',
    })
  })

  it('sets and clears the discipline of members as one revision', () => {
    const base = createProjectDocument({ name: 'Issued', members: ['a', 'b'].map(member) })
    const set = setMembersDiscipline(base, ['a'], 'civil')
    expect(set.members[0]).toEqual({ ...member('a'), discipline: 'civil' })
    expect(projectDocumentErrors(set)).toEqual([])
    expect(setMembersDiscipline(set, ['a'], 'civil')).toBe(set)
    expect(setMembersDiscipline(set, ['a'], null).members[0]).toEqual(member('a'))
  })
})

describe('model-overlay', () => {
  const MM_PER_PT = 25.4 / 72

  /** Sheet points to design mm at 1:96, the sheet's (100, 100) pt at the design origin. */
  const k = 96 * MM_PER_PT
  const transform: [number, number, number, number, number, number] = [
    k,
    0,
    0,
    k,
    -100 * k,
    -100 * k,
  ]

  const cut: AgentDesignPlanCut = {
    documentId: 'design-1',
    name: 'TOWER1',
    levelId: 'level-1',
    levelName: 'Level 1',
    cutElevationMm: 1200,
    columns: [
      {
        id: 'c-1',
        name: 'Column 1',
        mark: 'C3',
        center: { x: 0, y: 0 },
        rotationDeg: 0,
        outline: [
          { x: -200, y: -300 },
          { x: 200, y: -300 },
          { x: 200, y: 300 },
          { x: -200, y: 300 },
        ],
      },
    ],
    walls: [],
    slabs: [
      {
        id: 'f-1',
        name: 'Floor 1',
        loops: [
          [
            { x: 0, y: 0 },
            { x: 9600, y: 0 },
            { x: 9600, y: 9600 },
          ],
        ],
      },
    ],
    openings: [
      {
        id: 'd-1',
        name: 'Door 1',
        kind: 'door',
        wallId: 'w-1',
        center: { x: 480, y: 0 },
        widthMm: 960,
        jambs: [
          { x: 0, y: 0 },
          { x: 960, y: 0 },
        ],
      },
    ],
  }

  describe('the model overlay (DI-5)', () => {
    it('brings the plan cut onto its page in page mm', () => {
      const items = modelOverlayItems({ transform }, cut)
      expect(items.map((item) => [item.kind, item.label, item.closed])).toEqual([
        ['slab', 'slab Floor 1', true],
        ['column', 'column C3', true],
        ['opening', 'door Door 1', false],
      ])
      const column = items[1].rings[0]
      // 400 mm at 1:96 is 4.1667 paper mm, centred on the sheet's (100, 100) pt.
      const xs = column.map((p) => p.x)
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(400 / 96, 6)
      expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(100 * MM_PER_PT, 6)
      // The slab's far corner, 9600 mm east: 100 paper mm from its first.
      expect(items[0].rings[0][1].x - items[0].rings[0][0].x).toBeCloseTo(100, 6)
    })

    it('draws columns filled, slab edges dashed and openings as a line, in the review color', () => {
      const batch = modelOverlayBatchItems(modelOverlayItems({ transform }, cut))
      expect(batch).toHaveLength(3)
      const kinds = (index: number) => batch[index].primitives.map((primitive) => primitive.kind)
      expect(kinds(0)).toEqual(['line'])
      expect(kinds(1)).toContain('line')
      expect(kinds(1).length).toBeGreaterThan(1)
      expect(kinds(2)).toEqual(['line'])
      const lines = batch.flatMap((item) =>
        item.primitives.filter((primitive) => primitive.kind === 'line'),
      ) as { color: string; widthMm: number }[]
      expect(lines.every((line) => line.color === MODEL_ON_SHEET_COLOR)).toBe(true)
      expect(lines.map((line) => line.widthMm)).toEqual([
        MODEL_OVERLAY_LOOK.slabWidthMm,
        MODEL_OVERLAY_LOOK.lineWidthMm,
        MODEL_OVERLAY_LOOK.openingWidthMm,
      ])
    })
  })
})
