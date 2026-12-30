import type { GuideProjectLayer } from '../guides/model'
import { describe, expect, it } from 'vitest'
import {
  type CompanyDirectoryDocument,
  mergeLegacyContacts,
  readDirectoryDocument,
} from '../directory'
import { migrateProjectContacts } from './project-contacts'
import {
  createProjectDocument,
  estimateMembers,
  pdfMembers,
  readProjectDocument,
  reviseProjectDocument,
  PROJECT_BASELINE_SCHEMA,
  PROJECT_CHAIN,
  PROJECT_SCHEMA_VERSION,
  PROJECT_STEPS,
  type ProjectDocument,
  serializeProjectDocument,
  isSetFormValue,
  membersOfDiscipline,
  projectDocumentErrors,
  visibleMembers,
  sourceMembers,
  isHiddenMember,
  isIssueMember,
  projectUnits,
  memberPhase,
} from './project-document'
import {
  guessDiscipline,
  memberDisciplineNames,
  memberDisciplinesOf,
  memberDisciplineText,
  parseDiscipline,
  SET_DISCIPLINES,
  sheetNumberDiscipline,
} from './set-disciplines'

const set = (changes: Partial<ProjectDocument> = {}): ProjectDocument => ({
  documentId: 'set-1',
  name: 'Tender set',
  kind: 'project',
  projectSchemaVersion: PROJECT_SCHEMA_VERSION,
  revisionId: 'rev-1',
  modifiedAt: '2026-10-12T10:00:00.000Z',
  members: [
    { documentId: 'pdf-a', fileName: 'A-101.pdf', relativePath: 'Arch/A-101.auxx', folderId: 'f1' },
    { documentId: 'pdf-b', fileName: 'S-101.pdf' },
  ],
  folders: [{ id: 'f1', name: 'Architectural' }],
  ...changes,
})

/**
 * Issue 1: what the 27 → 28 step makes of a project's initial set (IO5), the issue the register
 * fixtures' revisions name unless they name another.
 */
const INITIAL_ISSUE = { id: 'issue-1', name: 'Issue 1', date: '2026-10-01', documentIds: [] }

/** `set()` as a set of before `PJ-2` saved it: kind `set` at set schema `version`. */
const legacy = (version: unknown, changes: Partial<ProjectDocument> = {}) => {
  const { kind: _, projectSchemaVersion: __, ...rest } = set(changes)
  return { ...rest, kind: 'set', setSchemaVersion: version } as Record<string, unknown>
}

describe('the project document (projectSchemaVersion 18)', () => {
  it('accepts a valid set, with or without folders, members and modified time', () => {
    expect(projectDocumentErrors(set())).toEqual([])
    const { folders: _, modifiedAt: __, ...bare } = set({ members: [] })
    expect(projectDocumentErrors(bare)).toEqual([])
    const read = readProjectDocument(set())
    expect(read).toEqual({ status: 'read', document: set() })
    // A new object: the input is not shared.
    if (read.status === 'read') expect(read.document).not.toBe(set())
  })

  it('refuses invalid sets with every reason, atomically', () => {
    const cases: [string, unknown][] = [
      ['not an object', []],
      ['unknown field', { ...set(), pages: [] }],
      ['wrong kind', set({ kind: 'pdf' as 'project' })],
      ['reserved id', set({ documentId: '__proto__' })],
      ['no name', { ...set(), name: undefined }],
      ['no revision', set({ revisionId: '' })],
      ['modified time not text', { ...set(), modifiedAt: 5 }],
      ['members not a list', { ...set(), members: {} }],
      ['member not an object', set({ members: ['pdf-a' as never] })],
      [
        'member unknown field',
        set({ members: [{ documentId: 'a', fileName: 'a', page: 1 } as never] }),
      ],
      ['member without id', set({ members: [{ fileName: 'a.pdf' } as never] })],
      ['member without file name', set({ members: [{ documentId: 'a' } as never] })],
      [
        'repeated member',
        set({
          members: [
            { documentId: 'a', fileName: 'a.pdf' },
            { documentId: 'a', fileName: 'b.pdf' },
          ],
        }),
      ],
      ['the set itself', set({ members: [{ documentId: 'set-1', fileName: 'x' }] })],
      [
        'blank relative path',
        set({ members: [{ documentId: 'a', fileName: 'a', relativePath: ' ' }] }),
      ],
      ['unknown folder', set({ members: [{ documentId: 'a', fileName: 'a', folderId: 'f9' }] })],
      ['empty folders', set({ folders: [], members: [] })],
      ['folder without name', set({ folders: [{ id: 'f1', name: '' }] })],
      [
        'repeated folder',
        set({
          folders: [
            { id: 'f1', name: 'A' },
            { id: 'f1', name: 'B' },
          ],
        }),
      ],
      ['folder unknown field', set({ folders: [{ id: 'f1', name: 'A', color: 'red' } as never] })],
    ]
    for (const [label, value] of cases) {
      expect(projectDocumentErrors(value).length, label).toBeGreaterThan(0)
      expect(readProjectDocument(value), label).toMatchObject({
        status: 'refused',
        code: 'invalid',
      })
    }
  })

  it('reads its chain: the current version, older ones and sets refused unchanged (SU13)', () => {
    expect(PROJECT_CHAIN.current).toBe(PROJECT_BASELINE_SCHEMA + PROJECT_STEPS.length)
    expect(PROJECT_CHAIN.current).toBe(PROJECT_SCHEMA_VERSION)
    expect(readProjectDocument(set())).toEqual({ status: 'read', document: set() })
    for (const value of [
      set({ projectSchemaVersion: (PROJECT_BASELINE_SCHEMA - 1) as never }),
      set({ projectSchemaVersion: (PROJECT_SCHEMA_VERSION + 1) as never }),
      legacy(1),
    ]) {
      const before = structuredClone(value)
      expect(readProjectDocument(value)).toMatchObject({ status: 'refused', code: 'unsupported' })
      expect(value).toEqual(before)
    }
    for (const version of [undefined, 0, 1.5, '1'])
      expect(readProjectDocument({ ...set(), projectSchemaVersion: version })).toMatchObject({
        code: 'invalid',
      })
  })

  it('creates and revises sets as new revisions, and serializes them as JSON', () => {
    const created = createProjectDocument({
      name: '  Issued  ',
      members: [{ documentId: 'pdf-a', fileName: 'A-101.pdf' }],
      now: new Date('2026-10-12T00:00:00Z'),
    })
    expect(created).toMatchObject({
      name: 'Issued',
      kind: 'project',
      projectSchemaVersion: PROJECT_SCHEMA_VERSION,
      modifiedAt: '2026-10-12T00:00:00.000Z',
    })
    expect(projectDocumentErrors(created)).toEqual([])
    const revised = reviseProjectDocument(created, (draft) => {
      draft.folders = []
    })
    expect(revised.revisionId).not.toBe(created.revisionId)
    expect('folders' in revised).toBe(false)
    expect(JSON.parse(serializeProjectDocument(revised))).toEqual(revised)
  })
})

describe('set schema 2 (DI-1: design members, findings, sheet links)', () => {
  const note = {
    id: 'n-1',
    kind: 'note' as const,
    source: 'agent' as const,
    confidence: 0.8,
    text: 'Bldg C columns are halftone, left out.',
    scope: { documentId: 'pdf-a', pageId: 'p-1' },
  }
  const link = {
    id: 'l-1',
    pdf: { documentId: 'pdf-b', pageId: 'p-3', viewId: 'view:2:abc' },
    design: { documentId: 'design-a', levelId: 'level-1' },
    assetId: 'a'.repeat(64),
    transform: [25.4 / 72, 0, 0, 25.4 / 72, -100, 50] as [
      number,
      number,
      number,
      number,
      number,
      number,
    ],
    residualMm: 3,
  }

  it('accepts design members, findings and sheet links, and refuses them malformed', () => {
    const full = set({
      members: [...set().members, { documentId: 'design-a', fileName: 'Block 6', kind: 'design' }],
      findings: [note],
      sheetLinks: [link],
    })
    expect(projectDocumentErrors(full)).toEqual([])
    expect(
      projectDocumentErrors(set({ members: [{ documentId: 'a', fileName: 'a', kind: 'pdf' }] })),
    ).toEqual([])
    const cases: [string, unknown][] = [
      [
        'member of another kind',
        set({ members: [{ documentId: 'a', fileName: 'a', kind: 'project' as never }] }),
      ],
      ['empty findings', set({ findings: [] })],
      ['empty sheet links', set({ sheetLinks: [] })],
      ['repeated finding', set({ findings: [note, note] })],
      ['finding without scope', { ...set(), findings: [{ ...note, scope: undefined }] }],
      ['finding of a confidence above 1', set({ findings: [{ ...note, confidence: 2 }] })],
      [
        'link with a short transform',
        { ...set(), sheetLinks: [{ ...link, transform: [1, 0, 0, 1] }] },
      ],
      ['link without level', { ...set(), sheetLinks: [{ ...link, design: { documentId: 'd' } }] }],
    ]
    for (const [label, value] of cases)
      expect(projectDocumentErrors(value).length, label).toBeGreaterThan(0)
  })

  it('drops empty findings and sheet links on a revision', () => {
    const revised = reviseProjectDocument(
      set({ findings: [note], sheetLinks: [link] }),
      (draft) => {
        draft.findings = []
        draft.sheetLinks = []
      },
    )
    expect('findings' in revised || 'sheetLinks' in revised).toBe(false)
    expect(projectDocumentErrors(revised)).toEqual([])
  })
})

describe('set schema 3 (ES-S0: estimate members)', () => {
  const estimate = { documentId: 'est-a', fileName: 'Podium bid', kind: 'estimate' as const }

  it('accepts estimate members and lists them apart', () => {
    const full = set({ members: [...set().members, estimate] })
    expect(projectDocumentErrors(full)).toEqual([])
    expect(estimateMembers(full)).toEqual([estimate])
    expect(pdfMembers(full).map((member) => member.documentId)).toEqual(['pdf-a', 'pdf-b'])
  })
})

describe('set-wide form values (set schema 4, FA36)', () => {
  it('accepts every form value shape', () => {
    const values = {
      project_no: '2026-118',
      approved: true,
      trades: ['concrete', 'steel'],
      phase: { radio: 'bid' },
    }
    expect(projectDocumentErrors(set({ formValues: values }))).toEqual([])
    expect(readProjectDocument(set({ formValues: values }))).toMatchObject({ status: 'read' })
  })

  it('refuses empty lists, bad names and bad values', () => {
    expect(projectDocumentErrors(set({ formValues: {} })).length).toBeGreaterThan(0)
    expect(projectDocumentErrors(set({ formValues: { ' ': 'x' } })).length).toBeGreaterThan(0)
    for (const bad of [3, null, [1], { radio: 1 }, { radio: 'a', extra: 1 }])
      expect(
        projectDocumentErrors({ ...set(), formValues: { a: bad } }).length,
        JSON.stringify(bad),
      ).toBeGreaterThan(0)
    expect(isSetFormValue({ radio: 'a' })).toBe(true)
  })

  it('drops empty form values on revise', () => {
    const revised = reviseProjectDocument(set({ formValues: { a: 'x' } }), (draft) => {
      delete draft.formValues?.a
    })
    expect('formValues' in revised).toBe(false)
  })
})

describe('set schema 5 (AD-6: member disciplines)', () => {
  it('accepts every discipline of the fixed list and refuses another', () => {
    for (const discipline of SET_DISCIPLINES)
      expect(
        projectDocumentErrors(set({ members: [{ documentId: 'a', fileName: 'a', discipline }] })),
      ).toEqual([])
    expect(
      projectDocumentErrors({
        ...set(),
        members: [{ documentId: 'a', fileName: 'a', discipline: 'acoustic' }],
      }),
    ).toEqual(['Project member 1 names a discipline the app does not know.'])
  })

  it('lists the members of a discipline', () => {
    const full = set({
      members: [
        { documentId: 'pdf-a', fileName: 'A-101.pdf', discipline: 'architectural' },
        { documentId: 'pdf-s', fileName: 'S-201.pdf', discipline: 'structural' },
        { documentId: 'pdf-s2', fileName: 'S-301.pdf', discipline: 'structural' },
      ],
      folders: undefined,
    })
    expect(membersOfDiscipline(full, 'structural').map((m) => m.documentId)).toEqual([
      'pdf-s',
      'pdf-s2',
    ])
  })
})

describe('guessing a member’s discipline from its sheet numbers', () => {
  it('reads the prefixes of owner decision 6', () => {
    const cases: [string, string | null][] = [
      ['A-101', 'architectural'],
      ['S-201', 'structural'],
      ['S201', 'structural'],
      ['S2.01', 'structural'],
      ['C-100', 'civil'],
      ['M-401', 'mechanical'],
      ['E-501', 'electrical'],
      ['P-601', 'plumbing'],
      ['FP-101', 'fire-protection'],
      ['L-001', 'landscape'],
      ['SD-1', 'structural'],
      // The full UDS list (project schema 19, VS11): two-letter designators first.
      ['G-001', 'general'],
      ['CS-1', 'general'],
      ['FA-101', 'fire-alarm'],
      ['LS-1', 'life-safety'],
      ['ID-201', 'interiors'],
      ['I-201', 'interiors'],
      ['IF-101', 'interiors'],
      // A multi-letter prefix names its own discipline before its first letter's: an index.
      ['IN-001', 'general'],
      ['IN001', 'general'],
      ['IN-1.0', 'general'],
      ['T-1', 'telecommunications'],
      ['Q-101', 'equipment'],
      ['H-1', 'hazardous-materials'],
      ['V-1', 'survey'],
      ['B-1', 'geotechnical'],
      ['D-1', 'process'],
      ['W-1', 'distributed-energy'],
      ['R-1', 'resource'],
      ['Z-1', 'contractor'],
      ['O-1', 'operations'],
      ['X-1', 'other'],
      ['SK-1', 'other'],
      ['K-101', 'other'],
      ['12', null],
      ['', null],
    ]
    for (const [sheet, discipline] of cases)
      expect(sheetNumberDiscipline(sheet), sheet).toBe(discipline)
  })

  it('takes the most frequent discipline, general and other only alone, then the file name', () => {
    expect(guessDiscipline({ sheetNumbers: ['G-001', 'S-101', 'S-102', 'A-101'] })).toBe(
      'structural',
    )
    expect(guessDiscipline({ sheetNumbers: ['A-101', 'S-101'] })).toBe('architectural')
    expect(guessDiscipline({ sheetNumbers: ['G-001', 'G-002', 'G-003', 'A-101'] })).toBe(
      'architectural',
    )
    expect(guessDiscipline({ sheetNumbers: ['G-001', 'K-1', 'K-2'] })).toBe('general')
    expect(guessDiscipline({ sheetNumbers: ['K-1', 'Y-1'] })).toBe('other')
    expect(guessDiscipline({ sheetNumbers: ['FA-1', 'FA-2'] })).toBe('fire-alarm')
    expect(guessDiscipline({ sheetNumbers: ['1', '2'], fileName: 'S-201 Framing.pdf' })).toBe(
      'structural',
    )
    expect(guessDiscipline({ sheetNumbers: ['1'], fileName: '100CD Structural.pdf' })).toBe(
      'structural',
    )
    expect(guessDiscipline({ fileName: '100 Main Civil set.pdf' })).toBe('civil')
    expect(guessDiscipline({ sheetNumbers: ['1'], fileName: 'Drawings.pdf' })).toBeNull()
  })

  it('reads a discipline an agent names by value, label or prefix', () => {
    expect(parseDiscipline('Structural')).toBe('structural')
    expect(parseDiscipline('fire protection')).toBe('fire-protection')
    expect(parseDiscipline('FP-')).toBe('fire-protection')
    expect(parseDiscipline('s')).toBe('structural')
    expect(parseDiscipline('acoustic')).toBeNull()
    expect(parseDiscipline('FA')).toBe('fire-alarm')
    expect(parseDiscipline('fire alarm')).toBe('fire-alarm')
    expect(parseDiscipline('Hazardous materials')).toBe('hazardous-materials')
    expect(parseDiscipline('g')).toBe('general')
  })

  it('lists a mixed volume’s disciplines by frequency, general and other last', () => {
    expect(
      memberDisciplinesOf(['G-001', 'G-002', 'M-101', 'E-101', 'E-102', 'FA-1', 'K-1', '12']),
    ).toEqual(['electrical', 'mechanical', 'fire-alarm', 'general', 'other'])
    expect(memberDisciplinesOf(['A-101', 'S-101'])).toEqual(['architectural', 'structural'])
    expect(memberDisciplinesOf(['1', '2'])).toEqual([])
  })

  it('reads a mixed member as its discipline + the others count', () => {
    const mixed = {
      discipline: 'architectural' as const,
      disciplines: ['architectural' as const, 'structural' as const, 'general' as const],
    }
    expect(memberDisciplineText(mixed)).toBe('Architectural + 2')
    expect(memberDisciplineNames(mixed)).toEqual(['Architectural', 'Structural', 'General'])
    // A discipline set by hand outside the list counts every listed one.
    expect(memberDisciplineText({ ...mixed, discipline: 'civil' })).toBe('Civil + 3')
    expect(memberDisciplineText({ discipline: 'fire-alarm' })).toBe('Fire alarm')
    expect(memberDisciplineText({ disciplines: ['mechanical', 'electrical'] })).toBe(
      'Mechanical + 1',
    )
    expect(memberDisciplineText({})).toBeNull()
  })
})

describe('sheet-to-sheet links (set schema 6, DI-12)', () => {
  const sheetLink = {
    id: 'link-s',
    kind: 'sheet' as const,
    pdf: { documentId: 'pdf-a', pageId: 'p-north' },
    to: { documentId: 'pdf-a', pageId: 'p-overall', viewId: 'view:3:abc' },
    assetId: 'hash-a',
    toAssetId: 'hash-a',
    transform: [0.5, 0, 0, 0.5, 10, 20] as [number, number, number, number, number, number],
    residualPt: 0.4,
    level: 'LEVEL 2',
  }

  it('accepts a link of a sheet to another sheet beside a link to a design level', () => {
    expect(projectDocumentErrors(set({ sheetLinks: [sheetLink] }))).toEqual([])
    expect(projectDocumentErrors(set({ sheetLinks: [{ ...sheetLink, confirmed: true }] }))).toEqual(
      [],
    )
  })

  it('refuses a malformed sheet-to-sheet link', () => {
    const cases: [string, unknown][] = [
      ['unknown kind', { ...sheetLink, kind: 'page' }],
      ['no other sheet', { ...sheetLink, to: undefined }],
      ['a page linked to itself', { ...sheetLink, to: { ...sheetLink.pdf } }],
      ['no other hash', { ...sheetLink, toAssetId: '' }],
      ['a design on a sheet link', { ...sheetLink, design: { documentId: 'd', levelId: 'l' } }],
      ['a negative residual', { ...sheetLink, residualPt: -1 }],
      ['residual in mm', { ...sheetLink, residualMm: 1 }],
    ]
    for (const [label, link] of cases)
      expect(projectDocumentErrors({ ...set(), sheetLinks: [link] }).length, label).toBeGreaterThan(
        0,
      )
  })
})

describe('drawing phases and the guide state (set schema 7, TG-1)', () => {
  const guides = {
    projectLayers: [
      {
        discipline: 'concrete',
        added: [
          {
            id: 'PRJ-1',
            kind: 'assumption' as const,
            title: 'Rebar excluded',
            summary: 'This GC wants rebar excluded.',
            body: '',
          },
        ],
        overrides: [{ id: 'CON-8', off: true as const }],
      },
    ],
    checklist: {
      items: [
        {
          id: 'concrete:CON-6',
          discipline: 'concrete',
          entryId: 'CON-6',
          status: 'assumed' as const,
          markups: [{ documentId: 'pdf-a', markupId: 'm1' }],
          inputs: { embedsPerLF: 0.5 },
          allowance: {
            quantity: 412,
            unit: 'ea',
            formula: 'length("Slab edge") * embedsPerLF',
            inputs: [{ name: 'embedsPerLF', value: 0.5 }],
            evaluatedAt: '2026-10-16T12:00:00.000Z',
          },
          resolvedBy: { agent: 'Claude' },
          resolvedAt: '2026-10-16T12:00:00.000Z',
        },
      ],
      guideVersions: [
        {
          discipline: 'concrete',
          starterId: 'auxx-concrete',
          starterVersion: 1,
          guideId: 'guide-1',
          guideVersion: 3,
          recordedAt: '2026-10-16T12:00:00.000Z',
        },
      ],
    },
  }

  it('saves a phase on the set and on a member, and the guide state', () => {
    const document = set({ phase: 'CD100', guides })
    document.members[1].phase = 'Addendum'
    expect(projectDocumentErrors(document)).toEqual([])
    expect(readProjectDocument(JSON.parse(serializeProjectDocument(document)))).toEqual({
      status: 'read',
      document,
    })
    expect(memberPhase(document, document.members[0])).toBe('CD100')
    expect(memberPhase(document, document.members[1])).toBe('Addendum')
    expect(memberPhase(set(), set().members[0])).toBeUndefined()
  })

  it('refuses unknown phases and invalid guide states, and drops an empty state on revise', () => {
    expect(projectDocumentErrors({ ...set(), phase: '50%' })).not.toEqual([])
    const member = { ...set().members[0], phase: 'CD60' }
    expect(projectDocumentErrors({ ...set(), members: [member] })).not.toEqual([])
    expect(projectDocumentErrors({ ...set(), guides: {} })).not.toEqual([])
    expect(
      projectDocumentErrors({
        ...set(),
        guides: { checklist: { items: [{}], guideVersions: [] } },
      }),
    ).not.toEqual([])
    const revised = reviseProjectDocument(set({ guides }), (draft) => {
      draft.guides = { checklist: { items: [], guideVersions: [] } }
    })
    expect(revised.guides).toBeUndefined()
  })
})

describe('project schema 9 (PJ-2: roles, info, the upgrade of P11)', () => {
  it('accepts a reference member and project info, and refuses bad ones', () => {
    const project = set({
      members: [{ documentId: 'pdf-a', fileName: 'A-101.pdf', role: 'reference' }],
      folders: undefined,
      info: { client: 'ACME', bidDate: '2026-11-04' },
    })
    expect(projectDocumentErrors(project)).toEqual([])
    for (const bad of [
      { ...project, members: [{ documentId: 'x', fileName: 'x', role: 'home' }] },
      { ...project, info: {} },
      { ...project, info: { client: ' ' } },
      { ...project, info: { owner: 'A' } },
    ])
      expect(projectDocumentErrors(bad)).not.toEqual([])
    const revised = reviseProjectDocument(project, (draft) => {
      draft.info = { client: '', number: '42' }
    })
    expect(revised.info).toEqual({ number: '42' })
  })
})

describe('project schema 10 (PJ-4: team, cost books, markup template, takeoff setup)', () => {
  const takeoff = {
    conditions: { folders: [], conditions: [{ id: 'c1' }] },
    zoneSets: [],
    styleOverrides: { 'pdf-a': { c1: { textColor: '#ff0000' } } },
  }
  const settings = set({
    info: { client: 'ACME' },
    team: [
      { id: 'team-1', name: 'Ana' },
      { id: 'team-2', name: 'Bo', jobRole: 'Estimator' },
    ],
    costBookIds: ['book-1', 'book-2'],
    markupTemplate: { bookId: 'book-1', templateId: 'tpl-1' },
    takeoff,
  })

  it('accepts the settings and refuses bad ones', () => {
    expect(projectDocumentErrors(settings)).toEqual([])
    for (const bad of [
      { ...settings, info: { team: ['Ana'] } },
      { ...settings, team: [] },
      { ...settings, costBookIds: [] },
      { ...settings, costBookIds: ['book-1', 'book-1'] },
      { ...settings, markupTemplate: { bookId: 'book-1' } },
      { ...settings, takeoff: {} },
      { ...settings, takeoff: { notes: [] } },
      { ...settings, takeoff: { conditions: { folders: [] } } },
      { ...settings, takeoff: { zoneSets: {} } },
      { ...settings, takeoff: { styleOverrides: { 'pdf-a': {} } } },
    ])
      expect(projectDocumentErrors(bad)).not.toEqual([])
  })

  it('drops empty settings when revised', () => {
    const revised = reviseProjectDocument(settings, (draft) => {
      draft.info = { client: ' ' }
      draft.team = [
        { id: 't1', name: ' Ana ', jobRole: ' ' },
        { id: 't2', name: '' },
      ]
      draft.costBookIds = []
      draft.takeoff = { conditions: undefined }
    })
    expect(revised.info).toBeUndefined()
    expect(revised.team).toEqual([{ id: 't1', name: 'Ana' }])
    expect(revised.costBookIds).toBeUndefined()
    expect(revised.takeoff).toBeUndefined()
    expect(projectDocumentErrors(revised)).toEqual([])
  })
})

describe('the project’s cost books (PJ-4)', () => {
  it('reads the project’s books when it names any found, else every book', async () => {
    const { projectCostBooks, projectBooksFirst, estimateBookIds, newEstimateBookIds } =
      await import('./project-document')
    const books = [{ documentId: 'a' }, { documentId: 'b' }, { documentId: 'c' }]
    expect(projectCostBooks(books, { costBookIds: ['c', 'a'] })).toEqual([
      { documentId: 'c' },
      { documentId: 'a' },
    ])
    expect(projectCostBooks(books, { costBookIds: ['gone'] })).toEqual(books)
    expect(projectCostBooks(books, null)).toEqual(books)
    expect(projectBooksFirst(books, { costBookIds: ['c'] }).map((b) => b.documentId)).toEqual([
      'c',
      'a',
      'b',
    ])
    expect(estimateBookIds({ books: [{ bookId: 'x' }] }, { costBookIds: ['a'] })).toEqual(['x'])
    // WB79: a project that picked a template and names no book still has a book to price from.
    const pick = (bookId: string) => ({ bookId, revision: 'r' })
    expect(newEstimateBookIds({})).toEqual([])
    expect(newEstimateBookIds({ takeoffTemplates: [pick('t')] })).toEqual(['t'])
    expect(
      newEstimateBookIds({ costBookIds: ['a', 't'], takeoffTemplates: [pick('t'), pick('u')] }),
    ).toEqual(['a', 't', 'u'])
    expect(estimateBookIds({ books: [] }, { costBookIds: ['a'] })).toEqual(['a'])
    expect(estimateBookIds({ books: [] }, undefined)).toEqual([])
  })
})

describe('project schema 11 (PJ-7, PJ-8: the drawing register and issues)', () => {
  const initial = { id: 'issue-1', name: 'Issue 1', date: '2026-10-01', documentIds: ['pdf-a'] }
  const issue = { id: 'i1', name: 'Addendum 2', date: '2026-10-21', documentIds: ['pdf-b'] }
  const sheet = {
    id: 's1',
    number: 'A-101',
    title: 'Level 1 Plan',
    revisions: [
      { documentId: 'pdf-a', pageId: 'p1', revision: '2', issueId: 'issue-1' },
      { documentId: 'pdf-b', pageId: 'q1', revision: '3', issueId: 'i1', date: '2026-10-21' },
    ],
  }

  it('accepts sheets and issues with Compare results and resolutions, and refuses bad ones', () => {
    const compare = [
      {
        sheetId: 's1',
        older: { documentId: 'pdf-a', pageId: 'p1' },
        newer: { documentId: 'pdf-b', pageId: 'q1' },
        regions: [
          {
            change: 'changed',
            olderMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
            newerMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
          },
        ],
      },
    ]
    const resolutions = [
      { rowId: 'takeoff:pdf-a:m1', action: 'carried', by: 'Maria', at: '2026-10-21T10:00:00Z' },
    ]
    const good = set({
      sheets: [sheet],
      issues: [initial, { ...issue, compare, resolutions, closed: true }],
    } as Partial<ProjectDocument>)
    expect(projectDocumentErrors(good)).toEqual([])
    for (const bad of [
      { sheets: [] },
      { issues: [] },
      { sheets: [{ ...sheet, revisions: [] }] },
      // The issue a revision names must exist; every revision names one (schema 28, IO4).
      { sheets: [sheet] },
      { sheets: [sheet], issues: [issue] },
      {
        sheets: [{ ...sheet, revisions: [{ documentId: 'pdf-a', pageId: 'p1' }] }],
        issues: [initial],
      },
      // A page is a revision of one sheet.
      { sheets: [sheet, { ...sheet, id: 's2' }], issues: [issue] },
      { issues: [issue, issue] },
      { issues: [{ ...issue, resolutions: [{ ...resolutions[0], action: 'burned' }] }] },
      { issues: [{ ...issue, resolutions: [resolutions[0], resolutions[0]] }] },
      { issues: [{ ...issue, compare: [{ ...compare[0], regions: [{ change: 'moved' }] }] }] },
    ])
      expect(projectDocumentErrors(set(bad as Partial<ProjectDocument>)).length).toBeGreaterThan(0)
  })

  it('drops empty registers, issues, Compare results and resolutions on revise', () => {
    const revised = reviseProjectDocument(set(), (draft) => {
      draft.sheets = []
      draft.issues = [{ ...issue, compare: [], resolutions: [] }]
    })
    expect(revised.sheets).toBeUndefined()
    expect(revised.issues).toEqual([issue])
  })
})

describe('edge rules of region detection and Fill area (project schema 12, SYM-4)', () => {
  const regionEdges = {
    ignores: [
      {
        id: 'ign-1',
        documentId: 'pdf-b',
        pageId: 'p2',
        segments: [4, 5, 6],
        label: 'Symbol',
        createdAt: '2026-10-21T10:00:00.000Z',
      },
      {
        id: 'ign-2',
        signature: 'style:0.08:#000000:-:solid',
        createdAt: '2026-10-21T10:01:00.000Z',
      },
    ],
    annotationLayers: ['ANNO', 'TAG'],
  }

  it('refuses edge rules that cannot be applied', () => {
    const bad = (value: unknown) => projectDocumentErrors({ ...set(), regionEdges: value })
    expect(bad({})).not.toEqual([])
    expect(bad({ ignores: [] })).not.toEqual([])
    const ignore = regionEdges.ignores[0]
    // Lines need their page; a signature needs both ends of its page or neither.
    expect(bad({ ignores: [{ ...ignore, documentId: undefined, pageId: undefined }] })).not.toEqual(
      [],
    )
    expect(bad({ ignores: [{ ...regionEdges.ignores[1], pageId: 'p2' }] })).not.toEqual([])
    // Exactly one of lines and signature.
    expect(bad({ ignores: [{ ...ignore, signature: 'shape:ab' }] })).not.toEqual([])
    expect(bad({ ignores: [{ ...ignore, segments: [1, 1] }] })).not.toEqual([])
    expect(bad({ ignores: [ignore, ignore] })).not.toEqual([])
    expect(bad({ annotationLayers: ['ANNO', ' '] })).not.toEqual([])
  })

  it('drops empty edge rules on a revision', () => {
    const revised = reviseProjectDocument(set({ regionEdges }), (draft) => {
      draft.regionEdges = { ignores: [] }
    })
    expect(revised.regionEdges).toBeUndefined()
    const layers = reviseProjectDocument(set({ regionEdges }), (draft) => {
      draft.regionEdges = { ignores: [], annotationLayers: ['ANNO'] }
    })
    expect(layers.regionEdges).toEqual({ annotationLayers: ['ANNO'] })
  })
})

describe('the project’s location, project type and measures (project schema 13, PRM-8)', () => {
  const info = {
    client: 'Acme',
    location: 'Austin, TX',
    projectType: 'Office',
    measures: [
      { name: 'Gross SF', value: 120000, unit: 'sf' },
      { name: 'Concrete CY', value: 4200, unit: 'cy' },
    ],
  }

  it('refuses measures that cannot be read', () => {
    const bad = (measures: unknown) =>
      projectDocumentErrors({ ...set(), info: { measures } } as never)
    expect(bad([])).not.toEqual([])
    expect(bad([{ name: ' ', value: 1, unit: 'sf' }])).not.toEqual([])
    expect(bad([{ name: 'SFED', value: Number.NaN, unit: 'sf' }])).not.toEqual([])
    expect(bad([{ name: 'SFED', value: 1, unit: '' }])).not.toEqual([])
    expect(bad([{ name: 'SFED', value: 1, unit: 'sf', note: 'x' }])).not.toEqual([])
    expect(
      bad([
        { name: 'SFED', value: 1, unit: 'sf' },
        { name: 'sfed', value: 2, unit: 'sf' },
      ]),
    ).not.toEqual([])
    expect(projectDocumentErrors({ ...set(), info: { location: ' ' } } as never)).not.toEqual([])
  })

  it('drops blank fields, repeated and empty measures on a revision', () => {
    const revised = reviseProjectDocument(set({ info }), (draft) => {
      draft.info = {
        ...draft.info,
        location: ' ',
        measures: [
          { name: ' SFED ', value: 1, unit: 'sf' },
          { name: 'sfed', value: 2, unit: 'sf' },
          { name: '', value: 3, unit: 'sf' },
        ],
      }
    })
    expect(revised.info).toEqual({
      client: 'Acme',
      projectType: 'Office',
      measures: [{ name: 'SFED', value: 1, unit: 'sf' }],
    })
    const emptied = reviseProjectDocument(set({ info: { measures: info.measures } }), (draft) => {
      draft.info = { measures: [] }
    })
    expect(emptied.info).toBeUndefined()
  })
})

describe('the project’s Home records (project schema 14, PH-2)', () => {
  const records: Partial<ProjectDocument> = {
    status: 'inProgress',
    scope: [{ id: 's1', kind: 'exclusion', text: 'Rebar by others', order: 1 }],
    notes: [{ id: 'n1', text: 'GC wants pours by level', at: '2026-10-21T10:00:00.000Z' }],
    contacts: [{ id: 'c1', companyId: 'acme', role: 'gc' }],
    files: [{ id: 'f1', name: 'Specs.pdf', url: 'https://x.test/a', addedAt: '2026-10-21' }],
    job: { number: '24-117', rows: [], codeMap: [], categoryMap: [], imports: [] },
  }

  it('keeps the records at schema 14 and refuses ones that cannot be read', () => {
    expect(projectDocumentErrors(set(records))).toEqual([])
    const bad = (changes: Record<string, unknown>) =>
      projectDocumentErrors({ ...set(), ...changes } as never)
    expect(bad({ status: 'won' })).not.toEqual([])
    expect(bad({ scope: [] })).not.toEqual([])
    expect(bad({ scope: [...records.scope!, ...records.scope!] })).not.toEqual([])
    expect(bad({ contacts: [{ id: 'c1', companyId: 'a', role: 'vendor' }] })).not.toEqual([])
    expect(
      bad({ contacts: [{ id: 'c1', companyId: 'a', role: 'gc', personIds: [] }] }),
    ).not.toEqual([])
    expect(bad({ files: [{ id: 'f1', name: 'A', addedAt: 'x' }] })).not.toEqual([])
    expect(bad({ notes: [{ id: 'n1', text: 'A', at: 'x', pin: { lineId: 'l' } }] })).not.toEqual([])
    expect(bad({ job: { rows: [] } })).not.toEqual([])
  })
})

describe('contacts as picks of the Company directory (project schema 15, PH-7)', () => {
  const legacy = [
    { id: 'c1', company: 'Acme Builders', person: 'Pat', role: 'gc', email: 'pat@acme.test' },
    { id: 'c2', company: 'acme builders ', role: 'owner', phone: '555-0100' },
    { id: 'c3', company: 'Studio Nine', role: 'architect' },
  ] as const

  it('moves legacy contacts into the directory once, as picks with their ids', async () => {
    const project = set({ legacyContacts: structuredClone(legacy) as never })
    const saved: CompanyDirectoryDocument[] = []
    const library = {
      readDirectories: async () => saved.slice(-1),
      saveDirectory: async (document: unknown) => {
        saved.push(document as CompanyDirectoryDocument)
        return document as CompanyDirectoryDocument
      },
    }
    const moved = await migrateProjectContacts(library, project)
    const directory = saved.at(-1)!
    expect(readDirectoryDocument(directory).status).toBe('read')
    expect(directory.companies.map((company) => company.name)).toEqual([
      'Acme Builders',
      'Studio Nine',
    ])
    const [acme, studio] = directory.companies
    expect(acme.people).toEqual([{ id: expect.any(String), name: 'Pat', email: 'pat@acme.test' }])
    expect(moved.legacyContacts).toBeUndefined()
    expect(moved.contacts).toEqual([
      { id: 'c1', companyId: acme.id, personIds: [acme.people[0].id], role: 'gc' },
      { id: 'c2', companyId: acme.id, role: 'owner' },
      { id: 'c3', companyId: studio.id, role: 'architect' },
    ])
    expect(projectDocumentErrors(moved)).toEqual([])
    // Idempotent: nothing left to move, and the same contacts merge to no change.
    expect(await migrateProjectContacts(library, moved)).toBe(moved)
    expect(mergeLegacyContacts(directory, legacy).directory).toBe(directory)
  })
})

describe('view tags, the level list, the project grid and areas (project schema 16, LG-1, LG-2)', () => {
  const levels = [
    {
      id: 'level-1',
      name: 'LEVEL 1',
      order: 0,
      elevations: [{ discipline: 'architectural', elevationMm: 0, source: 'table' }],
      status: 'confirmed',
    },
    { id: 'level-2', name: 'LEVEL 2', aliases: ['PODIUM'], order: 1, status: 'proposed' },
  ]
  const grid = {
    families: [
      {
        angleDeg: 0,
        lines: [
          { name: 'A', offsetMm: 0 },
          { name: 'B', offsetMm: 9000 },
        ],
      },
      { angleDeg: 90, lines: [{ name: '1', offsetMm: 0 }] },
    ],
    origin: ['A', '1'],
    status: 'confirmed',
  }
  const areas = [
    {
      id: 'area-1',
      name: 'Core',
      tags: ['core'],
      polygon: [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
        { x: 0, y: 1000 },
      ],
    },
  ]

  it('refuses levels, a grid or areas that cannot be saved', () => {
    const level = levels[1]
    for (const [label, value] of [
      ['empty levels', { levels: [] }],
      ['a repeated id', { levels: [level, { ...level, name: 'ROOF', order: 2 }] }],
      ['a repeated order', { levels: [levels[0], { ...level, order: 0 }] }],
      ['an alias of another level', { levels: [levels[0], { ...level, aliases: ['L1'] }] }],
      ['an alias equal to the name', { levels: [{ ...level, aliases: ['level 2'] }] }],
      ['an unknown status', { levels: [{ ...level, status: 'maybe' }] }],
      [
        'a discipline twice',
        {
          levels: [
            {
              ...level,
              elevations: [
                { discipline: 'structural', elevationMm: 1, source: 'slab' },
                { discipline: 'structural', elevationMm: 2, source: 'table' },
              ],
            },
          ],
        },
      ],
      ['a grid without families', { grid: { families: [], status: 'confirmed' } }],
      ['a gridline twice', { grid: { ...grid, families: [grid.families[0], grid.families[0]] } }],
      ['an origin of no gridline', { grid: { ...grid, origin: ['A', 'Z'] } }],
      ['a grid at 180°', { grid: { ...grid, families: [{ ...grid.families[0], angleDeg: 180 }] } }],
      [
        'an area of two points',
        { areas: [{ ...areas[0], polygon: areas[0].polygon.slice(0, 2) }] },
      ],
      ['empty areas', { areas: [] }],
    ] as const)
      expect(projectDocumentErrors(set(value as never)).length, label).toBeGreaterThan(0)
  })

  it('drops empty levels and areas and renumbers the order on a revision', () => {
    const revised = reviseProjectDocument(
      set({ levels: [] as never, areas: [] as never }),
      () => {},
    )
    expect(revised.levels).toBeUndefined()
    expect(revised.areas).toBeUndefined()
    const reordered = reviseProjectDocument(set(), (draft) => {
      draft.levels = [
        { id: 'roof', name: ' ROOF ', aliases: ['ROOF', ' RF '], order: 7, status: 'proposed' },
        { id: 'l1', name: 'LEVEL 1', aliases: [], order: 2, status: 'proposed' },
      ]
    })
    expect(reordered.levels).toEqual([
      { id: 'l1', name: 'LEVEL 1', order: 0, status: 'proposed' },
      { id: 'roof', name: 'ROOF', aliases: ['RF'], order: 1, status: 'proposed' },
    ])
    expect(projectDocumentErrors(reordered)).toEqual([])
  })
})

describe('units and board defaults (project schema 17, BA-5)', () => {
  const boardDefaults = {
    revisions: 'follow' as const,
    connectorStyle: {
      color: '#1c7ed6',
      widthMm: 0.35,
      dash: 'dashed' as const,
      endEnd: 'arrow' as const,
    },
  }

  it('refuses a rejected level named as a saved level, or twice', () => {
    const levels = [{ id: 'level-2', name: 'LEVEL 2', order: 0, status: 'confirmed' as const }]
    expect(
      readProjectDocument(set({ levels, rejectedLevels: [{ id: 'level-x', name: 'L2' }] })),
    ).toMatchObject({ code: 'invalid' })
    expect(
      readProjectDocument(
        set({
          rejectedLevels: [
            { id: 'level-x', name: 'LEVEL 9' },
            { id: 'level-y', name: 'L9' },
          ],
        }),
      ),
    ).toMatchObject({ code: 'invalid' })
  })

  it('keeps units and board defaults at schema 17; absent units read as in', () => {
    expect(projectUnits(set())).toBe('in')
    const inches = set({ units: 'in', boardDefaults })
    expect(projectDocumentErrors(inches)).toEqual([])
    expect(projectUnits(inches)).toBe('in')
    expect(projectUnits(set({ units: 'mm' }))).toBe('mm')
    expect(readProjectDocument(inches)).toEqual({ status: 'read', document: inches })
    expect(projectDocumentErrors(set({ units: 'mm' }))).toEqual([])
  })

  it('refuses units or board defaults that cannot be saved', () => {
    for (const [label, value] of [
      ['units in cm', { units: 'cm' }],
      ['board defaults not an object', { boardDefaults: 'ask' }],
      ['an unknown revisions rule', { boardDefaults: { ...boardDefaults, revisions: 'never' } }],
      ['no connector style', { boardDefaults: { revisions: 'ask' } }],
      [
        'a connector style of a bad colour',
        {
          boardDefaults: {
            ...boardDefaults,
            connectorStyle: { ...boardDefaults.connectorStyle, color: 'red' },
          },
        },
      ],
      ['an extra field', { boardDefaults: { ...boardDefaults, collectDepth: 2 } }],
    ] as const)
      expect(projectDocumentErrors(set(value as never)).length, label).toBeGreaterThan(0)
  })
})

describe('split volumes and disciplines on the UDS list (project schema 19, VS-1, VS-2)', () => {
  const members = [
    {
      documentId: 'vol-2',
      fileName: 'Vol 2.pdf',
      role: 'source' as const,
      discipline: 'mechanical' as const,
      disciplines: ['mechanical' as const, 'electrical' as const, 'fire-alarm' as const],
    },
    {
      documentId: 'vol-2-m',
      fileName: 'Vol 2 – Mechanical.pdf',
      discipline: 'mechanical' as const,
      splitFrom: { documentId: 'vol-2', sourceIndexes: [0, 1, 2] },
    },
    {
      documentId: 'vol-2-fa',
      fileName: 'Vol 2 – Fire alarm.pdf',
      discipline: 'fire-alarm' as const,
      splitFrom: { documentId: 'vol-2', sourceIndexes: [3] },
    },
    {
      documentId: 'vol-1',
      fileName: 'Vol 1.pdf',
      discipline: 'architectural' as const,
      disciplines: ['architectural' as const, 'structural' as const, 'general' as const],
    },
    { documentId: 'ref', fileName: 'Survey.pdf', role: 'reference' as const },
  ]
  const split = () => set({ members: structuredClone(members), folders: undefined })

  it('accepts sources, split files and a mixed PDF’s disciplines', () => {
    expect(projectDocumentErrors(split())).toEqual([])
    expect(readProjectDocument(split())).toEqual({ status: 'read', document: split() })
  })

  it('leaves split sources out of the visible members, keeping references', () => {
    const project = split()
    const ids = (list: { documentId: string }[]) => list.map((member) => member.documentId)
    expect(ids(visibleMembers(project))).toEqual(['vol-2-m', 'vol-2-fa', 'vol-1', 'ref'])
    expect(ids(pdfMembers(project))).toEqual(['vol-2-m', 'vol-2-fa', 'vol-1', 'ref'])
    expect(ids(sourceMembers(project))).toEqual(['vol-2'])
    // A mixed PDF is a member of each of its disciplines; a source is of none.
    expect(ids(membersOfDiscipline(project, 'structural'))).toEqual(['vol-1'])
    expect(ids(membersOfDiscipline(project, 'mechanical'))).toEqual(['vol-2-m'])
    expect(ids(membersOfDiscipline(project, 'fire-alarm'))).toEqual(['vol-2-fa'])
  })

  it('refuses a bad role, disciplines or split source', () => {
    const one = (changes: Record<string, unknown>) =>
      projectDocumentErrors({
        ...set(),
        members: [{ documentId: 'a', fileName: 'a.pdf', ...changes }],
      })
    for (const [label, changes] of [
      ['an unknown role', { role: 'hidden' }],
      ['a design as a source', { role: 'source', kind: 'design' }],
      ['one discipline in the list', { disciplines: ['general'] }],
      ['a repeated discipline', { disciplines: ['general', 'general'] }],
      ['an unknown discipline in the list', { disciplines: ['general', 'acoustic'] }],
      ['disciplines not a list', { disciplines: 'general' }],
      ['split source not an object', { splitFrom: 'vol' }],
      ['split from itself', { splitFrom: { documentId: 'a', sourceIndexes: [0] } }],
      ['no page indexes', { splitFrom: { documentId: 'vol', sourceIndexes: [] } }],
      ['a negative index', { splitFrom: { documentId: 'vol', sourceIndexes: [-1] } }],
      ['a repeated index', { splitFrom: { documentId: 'vol', sourceIndexes: [1, 1] } }],
      ['a fractional index', { splitFrom: { documentId: 'vol', sourceIndexes: [0.5] } }],
      ['an extra field', { splitFrom: { documentId: 'vol', sourceIndexes: [0], pages: 2 } }],
      ['a bad source id', { splitFrom: { documentId: '', sourceIndexes: [0] } }],
    ] as const)
      expect(one(changes).length, label).toBeGreaterThan(0)
  })

  it('keeps issue PDFs hidden and links a superseded source (VS16, VS19)', () => {
    const project = set({
      members: [
        ...structuredClone(members).map((member) =>
          member.documentId === 'vol-2' ? { ...member, supersededBy: 'vol-2b' } : member,
        ),
        { documentId: 'vol-2b', fileName: 'IFC.pdf', role: 'source' },
        { documentId: 'bulletin', fileName: 'Bulletin 3.pdf', role: 'issue', folderId: 'issues' },
      ],
      folders: [{ id: 'issues', name: 'Issues' }],
    })
    expect(projectDocumentErrors(project)).toEqual([])
    expect(readProjectDocument(project)).toEqual({ status: 'read', document: project })
    const ids = (list: { documentId: string }[]) => list.map((member) => member.documentId)
    expect(ids(visibleMembers(project))).toEqual(['vol-2-m', 'vol-2-fa', 'vol-1', 'ref'])
    expect(ids(pdfMembers(project))).not.toContain('bulletin')
    expect(ids(project.members.filter(isHiddenMember))).toEqual(['vol-2', 'vol-2b', 'bulletin'])
    expect(isIssueMember(project.members.at(-1)!)).toBe(true)
    const one = (changes: Record<string, unknown>) =>
      projectDocumentErrors({
        ...set(),
        members: [{ documentId: 'a', fileName: 'a.pdf', ...changes }],
      })
    for (const [label, changes] of [
      ['a design as an issue', { role: 'issue', kind: 'design' }],
      ['superseded without being a source', { supersededBy: 'b' }],
      ['an issue superseded', { role: 'issue', supersededBy: 'b' }],
      ['superseded by itself', { role: 'source', supersededBy: 'a' }],
      ['a bad superseding id', { role: 'source', supersededBy: '' }],
    ] as const)
      expect(one(changes).length, label).toBeGreaterThan(0)
  })
})

describe('merged levels (project schema 20, LM2, LM3)', () => {
  const merged = {
    id: 'level-p8',
    name: 'P8',
    aliases: ['B8'],
    order: 0,
    status: 'confirmed' as const,
    mergedFrom: [
      {
        id: 'level-b8',
        name: 'B8',
        elevations: [
          { discipline: 'structural' as const, elevationMm: -24000, source: 'table' as const },
        ],
        status: 'confirmed' as const,
        at: '2026-10-21T10:00:00.000Z',
        added: { aliases: ['B8'], elevations: ['structural' as const] },
        moved: { findings: [{ id: 'f-1', value: 'level-b8' }] },
      },
    ],
  }

  it('saves a level’s merges and the dismissed suggestions', () => {
    const project = set({
      levels: [merged],
      dismissedLevelMerges: [['level-1', 'level-2']],
    })
    expect(projectDocumentErrors(project)).toEqual([])
    expect(readProjectDocument(project)).toEqual({ status: 'read', document: project })
    const emptied = reviseProjectDocument(project, (draft) => {
      draft.dismissedLevelMerges = []
    })
    expect(emptied.dismissedLevelMerges).toBeUndefined()
  })

  it('refuses bad merges and dismissals', () => {
    const record = merged.mergedFrom[0]
    for (const [label, mergedFrom] of [
      ['empty', []],
      ['no date', [{ ...record, at: '' }]],
      ['a bad status', [{ ...record, status: 'maybe' }]],
      ['an extra field', [{ ...record, views: 2 }]],
      ['a bad added discipline', [{ ...record, added: { elevations: ['acoustic'] } }]],
      ['a bad moved finding', [{ ...record, moved: { findings: [{ id: 'f-1' }] } }]],
      ['a merged id that is a level', [{ ...record, id: 'level-p8' }]],
    ] as const)
      expect(
        projectDocumentErrors(set({ levels: [{ ...merged, mergedFrom } as never] })).length,
        label,
      ).toBeGreaterThan(0)
    for (const [label, pairs] of [
      ['empty', []],
      ['one id', [['level-1']]],
      ['unsorted', [['level-2', 'level-1']]],
      ['the same id', [['level-1', 'level-1']]],
      [
        'twice',
        [
          ['level-1', 'level-2'],
          ['level-1', 'level-2'],
        ],
      ],
    ] as const)
      expect(
        projectDocumentErrors(set({ dismissedLevelMerges: pairs as never })).length,
        label,
      ).toBeGreaterThan(0)
  })

  it('checks the sheet setup’s envelope: known parts, lists, never empty', () => {
    const invalid = (sheetSetup: unknown) =>
      expect(projectDocumentErrors({ ...set(), sheetSetup })).not.toEqual([])
    invalid({})
    invalid([])
    invalid({ layers: [] })
    invalid({ measurementTypes: [] })
    invalid({ savedScales: {} })
    invalid({ statuses: [] })
    expect(projectDocumentErrors({ ...set(), sheetSetup: { visualSearches: [] } })).toEqual([])
    const revised = reviseProjectDocument(
      { ...set(), sheetSetup: { colorPalettes: [{ id: 'p' }] } } as never,
      (draft) => {
        draft.sheetSetup = { colorPalettes: undefined } as never
      },
    )
    expect(revised.sheetSetup).toBeUndefined()
  })

  it('refuses a sheet-file revision named by another file and a malformed source', () => {
    const sha256 = 'c'.repeat(64)
    const other = 'd'.repeat(64)
    const sheet = (revision: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      set({
        sheets: [{ id: 's1', number: 'A-101', ...extra, revisions: [revision] }],
        issues: [INITIAL_ISSUE],
      } as never)
    const good = {
      documentId: `sf-${sha256}`,
      pageId: `sf-${sha256}-p0`,
      sha256,
      issueId: 'issue-1',
    }
    expect(projectDocumentErrors(sheet(good))).toEqual([])
    expect(projectDocumentErrors(sheet(good, { kind: 'spec' }))).toEqual([])
    for (const [label, revision, extra] of [
      ['no sha', { documentId: good.documentId, pageId: good.pageId, issueId: 'issue-1' }],
      ['other sha', { ...good, sha256: other }],
      ['other page', { ...good, pageId: `sf-${other}-p0` }],
      ['bad page', { ...good, pageId: 'p0' }],
      ['source without pages', { ...good, source: { documentId: 'v', sourceIndexes: [] } }],
      ['source twice', { ...good, source: { documentId: 'v', sourceIndexes: [1, 1] } }],
      ['source extra', { ...good, source: { documentId: 'v', sourceIndexes: [1], x: 1 } }],
      ['kind', good, { kind: 'drawing' }],
    ] as [string, Record<string, unknown>, Record<string, unknown>?][])
      expect(projectDocumentErrors(sheet(revision, extra)).length, label).toBeGreaterThan(0)
  })

  it('keeps a setup revision only as a whole number above 0', () => {
    expect(projectDocumentErrors(set({ setupRevision: 1 }))).toEqual([])
    for (const setupRevision of [0, -1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1])
      expect(
        projectDocumentErrors(set({ setupRevision } as never)).length,
        String(setupRevision),
      ).toBeGreaterThan(0)
  })
})

describe('every revision has an issue (project schema 28, IO-2, IO4, IO5)', () => {
  it('refuses at 28 a revision without an issue, or naming one the project lacks', () => {
    const revision = { documentId: 'pdf-a', pageId: 'p1' }
    const register = (issueId?: string) => ({
      sheets: [
        {
          id: 's1',
          number: 'A-101',
          revisions: [{ ...revision, ...(issueId !== undefined && { issueId }) }],
        },
      ],
      issues: [INITIAL_ISSUE],
    })
    expect(projectDocumentErrors(set(register('issue-1') as never))).toEqual([])
    for (const bad of [register(), register('gone'), register(3 as never)])
      expect(projectDocumentErrors(set(bad as never))).not.toEqual([])
    expect(readProjectDocument({ ...set(), ...register() })).toMatchObject({ code: 'invalid' })
  })
})

describe('the team as rows (project schema 29, PA-1, PA1, PA2)', () => {
  it('accepts rows with an email, an account and a job role, and refuses bad ones', () => {
    const row = { id: 't1', name: 'Ana', email: 'ana@x.com', userId: 'u1', jobRole: 'Estimator' }
    expect(projectDocumentErrors(set({ team: [row, { id: 't2', name: 'Ana' }] }))).toEqual([])
    for (const team of [
      [],
      [{ id: 't1' }],
      [{ ...row, name: ' ' }],
      [{ ...row, jobRole: '' }],
      [{ ...row, email: '' }],
      [{ ...row, role: 'admin' }],
      [row, { ...row, id: 't2' }],
      [row, { id: 't1', name: 'Bo' }],
    ])
      expect(projectDocumentErrors(set({ team } as never)), JSON.stringify(team)).not.toEqual([])
    // Names live on rows now: info.team is refused at 29.
    expect(projectDocumentErrors(set({ info: { team: ['Ana'] } } as never))).not.toEqual([])
  })
})

describe('markup types in the sheet setup (project schema 30, MT-1)', () => {
  const type = { id: 'mt-1', kind: 'polygon', name: 'Wet area', style: { fillColor: '#00aa00' } }

  it('keeps markup types at 30, never an empty list', () => {
    const typed = set({ sheetSetup: { markupTypes: [type] } })
    expect(projectDocumentErrors(typed)).toEqual([])
    expect(readProjectDocument(typed)).toEqual({ status: 'read', document: typed })
    expect(projectDocumentErrors(set({ sheetSetup: { markupTypes: [] } }))).not.toEqual([])
  })
})

describe('the project’s list of guides (project schema 31, PG-1)', () => {
  const layer: GuideProjectLayer = {
    discipline: 'concrete',
    added: [],
    overrides: [{ id: 'CON-1', off: true }],
  }

  it('saves the list at 31, one guide per discipline, each layer naming a listed guide', () => {
    const used = [{ guideId: 'g-1', discipline: 'concrete', addedAt: '2026-10-27' }]
    const listed = set({ guides: { used, projectLayers: [{ ...layer, guideId: 'g-1' }] } })
    expect(projectDocumentErrors(listed)).toEqual([])
    expect(projectDocumentErrors(set({ guides: { used: [] } }))).toEqual([])
    expect(
      projectDocumentErrors(set({ guides: { used: [...used, { ...used[0]!, guideId: 'g-2' }] } })),
    ).not.toEqual([])
    expect(projectDocumentErrors(set({ guides: { used, projectLayers: [layer] } }))).not.toEqual([])
  })
})

describe('source records and folder hints (project schema 32, PF-3)', () => {
  const sha = 'a'.repeat(64)
  const record = {
    id: 'source-1',
    folderId: 'folder-1',
    relativePath: 'Addendum 2/A2.1.pdf',
    size: 1200,
    mtimeMs: 1_761_000_000_000,
    sha256: sha,
    issueId: 'issue-1',
    revisions: [{ sheetId: 'sheet-1', documentId: `sf-${sha}` }],
    addedAt: '2026-10-28T10:00:00.000Z',
  }

  it('saves source records and hints at 32 and round-trips them', () => {
    const hint = { id: 'hint-1', name: 'Received', network: { unc: '\\\\fs01\\Jobs\\Received' } }
    const kept = set({
      sourceFiles: [{ ...record, folderHintId: 'hint-1', movedFrom: 'A2.1.pdf' }],
      folderHints: [hint],
    })
    expect(projectDocumentErrors(kept)).toEqual([])
    expect(readProjectDocument(JSON.parse(serializeProjectDocument(kept)))).toEqual({
      status: 'read',
      document: kept,
    })
  })

  it('refuses bad records and hints, and empty lists', () => {
    const bad: Record<string, unknown>[] = [
      { sourceFiles: [] },
      { sourceFiles: [{ ...record, relativePath: '../A.pdf' }] },
      { sourceFiles: [{ ...record, relativePath: '/A.pdf' }] },
      { sourceFiles: [{ ...record, relativePath: 'Add\\A.pdf' }] },
      { sourceFiles: [{ ...record, sha256: 'xyz' }] },
      { sourceFiles: [{ ...record, size: -1 }] },
      { sourceFiles: [{ ...record, revisions: [] }] },
      { sourceFiles: [{ ...record, extra: 1 }] },
      { sourceFiles: [record, { ...record, id: 'source-2' }] },
      { sourceFiles: [record, { ...record, relativePath: 'B.pdf' }] },
      { folderHints: [] },
      { folderHints: [{ id: 'h', name: ' ' }] },
      { folderHints: [{ id: 'h', name: 'R', provider: 'box' }] },
      { folderHints: [{ id: 'h', name: 'R', providerPath: 'Jobs' }] },
      { folderHints: [{ id: 'h', name: 'R', network: { smbUrl: 'smb://fs01/Jobs' } }] },
    ]
    for (const changes of bad)
      expect(projectDocumentErrors(set(changes as Partial<ProjectDocument>))).not.toEqual([])
  })

  it('drops empty lists on revise', () => {
    const revised = reviseProjectDocument(set(), (draft) => {
      draft.sourceFiles = []
      draft.folderHints = []
    })
    expect(revised.sourceFiles).toBeUndefined()
    expect(revised.folderHints).toBeUndefined()
  })
})

describe('autoOcr setting (step project-auto-ocr)', () => {
  it('accepts autoOcr: false and round-trips it, and refuses non-false values', () => {
    const off = set({ autoOcr: false })
    expect(projectDocumentErrors(off)).toEqual([])
    expect(readProjectDocument(JSON.parse(serializeProjectDocument(off)))).toEqual({
      status: 'read',
      document: off,
    })
    for (const bad of [true, 'false', 0, null]) {
      const value = { ...set(), autoOcr: bad }
      expect(projectDocumentErrors(value).length, String(bad)).toBeGreaterThan(0)
      expect(readProjectDocument(value), String(bad)).toMatchObject({
        status: 'refused',
        code: 'invalid',
      })
    }
  })

  it('upgrades a project from before project-auto-ocr and refuses autoOcr at that version', () => {
    const sourceVersion = PROJECT_CHAIN.sourceOf('project-auto-ocr')
    const older = { ...set(), projectSchemaVersion: sourceVersion }
    const before = structuredClone(older)
    const read = readProjectDocument(older)
    expect(read).toEqual({ status: 'read', document: set() })
    expect(older).toEqual(before)

    const invalidOlder = { ...set({ autoOcr: false }), projectSchemaVersion: sourceVersion }
    const invalidBefore = structuredClone(invalidOlder)
    expect(readProjectDocument(invalidOlder)).toMatchObject({
      status: 'refused',
      code: 'unsupported',
    })
    expect(invalidOlder).toEqual(invalidBefore)
  })
})
