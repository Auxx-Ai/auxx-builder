import { describe, expect, it } from 'vitest'
import {
  addFindings,
  type ClassificationFinding,
  classificationApplies,
  confirmFindings,
  deleteFindings,
  editFindings,
  entrySourceIndexOf,
  type FindingIndex,
  findingAttachment,
  findingAttachments,
  findingDocumentIds,
  findingErrors,
  findingPageRef,
  findingsErrors,
  type IndexedEntryBox,
  isAgentFinding,
  reattachedFinding,
  retargetFindings,
  type SetFinding,
  type SetSheetLink,
  sheetLinksErrors,
  withReattached,
} from './set-findings'

const ref = (entryId: string, x = 100) => ({
  documentId: 'pdf-a',
  pageId: 'p-1',
  entryId,
  box: { x, y: 200, width: 300, height: 120 },
})

const FINDINGS: SetFinding[] = [
  {
    id: 'c-1',
    kind: 'classification',
    source: 'agent',
    confidence: 0.9,
    entry: ref('table:0:aaa'),
    field: 'kind',
    value: 'door',
    evidence: [
      { documentId: 'pdf-a', pageId: 'p-1', boxes: [{ x: 1, y: 2, width: 3, height: 4 }] },
    ],
  },
  {
    id: 'k-1',
    kind: 'correction',
    source: 'ocr',
    confidence: 0.5,
    entry: ref('tag:0:bbb'),
    field: 'text',
    value: null,
    attachTo: ref('tag:0:ccc'),
  },
  {
    id: 'e-1',
    kind: 'element',
    source: 'agent',
    confidence: 1,
    elementKind: 'door',
    mark: '101A',
    row: { table: ref('table:0:aaa'), index: 12 },
    properties: { type: 'D3', widthMm: 914 },
    occurrences: [{ documentId: 'pdf-b', pageId: 'p-9', at: { x: 50, y: 60 }, tagId: 'tag:3:ddd' }],
  },
  {
    id: 'x-1',
    kind: 'exclusion',
    source: 'user',
    confidence: 1,
    reason: 'Bldg C columns are halftone (existing to remain).',
    scope: { documentId: 'pdf-a', pageId: 'p-1', region: { x: 0, y: 0, width: 100, height: 100 } },
  },
  {
    id: 'n-1',
    kind: 'note',
    source: 'agent',
    confidence: 1,
    confirmed: true,
    text: 'Level 1 is VARIES; slab tops from S2.01 spot elevations.',
    scope: {},
  },
  {
    id: 'o-1',
    kind: 'element',
    source: 'vector',
    confidence: 0.7,
    elementKind: 'other',
    otherKind: 'Bollard',
    mark: 'B1',
    occurrences: [],
  },
]

describe('set findings (DI-1)', () => {
  it('accepts the five kinds with their provenance', () => {
    for (const finding of FINDINGS) expect(findingErrors(finding), finding.id).toEqual([])
    expect(findingsErrors(FINDINGS)).toEqual([])
    expect(findingsErrors(undefined)).toEqual([])
  })

  it('refuses malformed findings', () => {
    const [classification, correction, element, exclusion, note] = FINDINGS
    const cases: [string, unknown][] = [
      ['unknown kind', { ...note, kind: 'fact' }],
      ['unknown field', { ...note, color: 'red' }],
      ['no source', { ...note, source: 'someone' }],
      ['confidence below 0', { ...note, confidence: -0.1 }],
      ['confirmed false', { ...note, confirmed: false }],
      ['empty evidence', { ...classification, evidence: [] }],
      [
        'evidence box without height',
        {
          ...classification,
          evidence: [{ documentId: 'a', pageId: 'p', boxes: [{ x: 1, y: 1, width: 1 }] }],
        },
      ],
      ['classification of another field', { ...classification, field: 'color' }],
      ['classification without entry', { ...classification, entry: undefined }],
      ['entry without page', { ...classification, entry: { documentId: 'a', entryId: 'x' } }],
      ['correction with an object value', { ...correction, value: {} }],
      ['element of a free kind (Q9)', { ...element, elementKind: 'bollard' }],
      ['other kind without a name', { ...element, elementKind: 'other' }],
      ['a name on a fixed kind', { ...element, otherKind: 'Door' }],
      ['row index below 0', { ...element, row: { table: ref('t'), index: -1 } }],
      ['occurrence without point', { ...element, occurrences: [{ documentId: 'a', pageId: 'p' }] }],
      ['property of an object', { ...element, properties: { size: {} } }],
      ['exclusion without reason', { ...exclusion, reason: ' ' }],
      ['scope page without document', { ...note, scope: { pageId: 'p' } }],
      [
        'scope region without page',
        { ...note, scope: { documentId: 'a', region: { x: 0, y: 0, width: 1, height: 1 } } },
      ],
      ['note without text', { ...note, text: '' }],
    ]
    for (const [label, value] of cases)
      expect(findingErrors(value).length, label).toBeGreaterThan(0)
    expect(findingsErrors([note, note]).join(' ')).toMatch(/repeats the id/)
    expect(findingsErrors([])).toHaveLength(1)
  })

  it('validates sheet links', () => {
    const link = {
      id: 'l',
      pdf: { documentId: 'pdf', pageId: 'p' },
      design: { documentId: 'd', levelId: 'lv' },
      assetId: 'a'.repeat(64),
      transform: [1, 0, 0, 1, 0, 0],
    }
    expect(sheetLinksErrors([link])).toEqual([])
    expect(sheetLinksErrors([{ ...link, residualMm: -1 }]).length).toBe(1)
    expect(sheetLinksErrors([link, link]).join(' ')).toMatch(/repeats/)
  })

  it('reads "Agent" until the user confirms, and confirms a whole list at once (Q4)', () => {
    expect(FINDINGS.filter(isAgentFinding).map((finding) => finding.id)).toEqual(['c-1', 'e-1'])
    const confirmed = confirmFindings(FINDINGS, ['c-1', 'e-1'])
    expect(confirmed.filter(isAgentFinding)).toEqual([])
    // Unchanged findings stay the same objects.
    expect(confirmed[1]).toBe(FINDINGS[1])
  })

  it('adds, edits and deletes findings as pure edits, refusing invalid ones', () => {
    let n = 0
    const added = addFindings(
      FINDINGS.slice(0, 2),
      [
        { kind: 'note', source: 'agent', confidence: 1, text: 'A', scope: {} },
        { kind: 'note', source: 'agent', confidence: 1, text: '', scope: {} },
        { ...FINDINGS[0] },
      ],
      () => `new-${++n}`,
    )
    expect(added.added.map((finding) => finding.id)).toEqual(['new-1'])
    expect(added.errors.join(' ')).toMatch(/needs text/)
    expect(added.errors.join(' ')).toMatch(/repeats the id “c-1”/)
    expect(added.findings).toHaveLength(3)

    const edited = editFindings(FINDINGS, [
      { id: 'n-1', text: 'Changed', confirmed: null },
      { id: 'k-1', value: null, attachTo: null },
      { id: 'c-1', kind: 'note' },
      { id: 'missing' },
      { id: 'e-1', mark: 5 },
    ])
    expect(edited.edited.map((finding) => finding.id)).toEqual(['n-1', 'k-1'])
    expect(edited.findings.find((finding) => finding.id === 'n-1')).toMatchObject({
      text: 'Changed',
    })
    expect('confirmed' in edited.findings.find((finding) => finding.id === 'n-1')!).toBe(false)
    const correction = edited.findings.find((finding) => finding.id === 'k-1')!
    expect(correction).toMatchObject({ value: null })
    expect('attachTo' in correction).toBe(false)
    expect(edited.errors).toHaveLength(3)

    const deleted = deleteFindings(FINDINGS, ['n-1', 'nope'])
    expect(deleted.findings.map((finding) => finding.id)).not.toContain('n-1')
    expect(deleted.missing).toEqual(['nope'])
  })

  it('computes attachment to the index: attached, unknown, none, detached and re-attachable', async () => {
    const pages = new Map<string, IndexedEntryBox[] | null>()
    const index: FindingIndex = {
      entries: async (documentId, pageId, kind) =>
        pages.get(`${documentId}/${pageId}/${kind}`) ?? null,
    }
    const [classification, , element, , note] = FINDINGS
    expect(await findingAttachment(note, index)).toEqual({ status: 'none' })
    expect(await findingAttachment(classification, index)).toEqual({ status: 'unknown' })
    pages.set('pdf-a/p-1/table', [{ id: 'table:0:aaa', box: ref('').box }])
    expect(await findingAttachment(classification, index)).toEqual({ status: 'attached' })
    // The element's tag page is not indexed: unknown, though its table is there.
    expect(await findingAttachment(element, index)).toEqual({ status: 'unknown' })

    // A re-run moved the table by 4 pt (a new id): detached, and one entry is near.
    pages.set('pdf-a/p-1/table', [
      { id: 'table:0:moved', box: { ...ref('').box, x: 104 } },
      { id: 'table:0:far', box: { ...ref('').box, x: 600 } },
    ])
    const detached = await findingAttachment(classification, index)
    expect(detached).toEqual({
      status: 'detached',
      missing: ['entry'],
      reattach: { entry: 'table:0:moved' },
      boxes: { entry: { ...ref('').box, x: 104 } },
    })
    // The re-attach writes the entry's new box in.
    const reattached = (await reattachedFinding(classification, index))!
    expect(reattached).toMatchObject({
      entry: { entryId: 'table:0:moved', box: { ...ref('').box, x: 104 } },
    })
    expect(classification).toMatchObject({ entry: { entryId: 'table:0:aaa' } })
    expect(await findingAttachment(reattached, index)).toEqual({ status: 'attached' })

    // Two near: detached, not re-attachable (kept for review, never dropped).
    pages.set('pdf-a/p-1/table', [
      { id: 'table:0:one', box: { ...ref('').box, x: 103 } },
      { id: 'table:0:two', box: { ...ref('').box, x: 97 } },
    ])
    expect(await findingAttachment(classification, index)).toEqual({
      status: 'detached',
      missing: ['entry'],
      reattach: {},
      boxes: {},
    })
    expect(await reattachedFinding(classification, index)).toBeNull()

    // An occurrence's tag re-attaches by its point.
    pages.set('pdf-a/p-1/table', [{ id: 'table:0:aaa', box: ref('').box }])
    const tagBox = { x: 46, y: 56, width: 10, height: 10 }
    pages.set('pdf-b/p-9/tag', [{ id: 'tag:3:eee', box: tagBox }])
    const tag = await findingAttachment(element, index)
    expect(tag).toEqual({
      status: 'detached',
      missing: ['occurrences.0.tagId'],
      reattach: { 'occurrences.0.tagId': 'tag:3:eee' },
      boxes: { 'occurrences.0.tagId': tagBox },
    })
    expect(withReattached(element, { 'occurrences.0.tagId': 'tag:3:eee' })).toMatchObject({
      occurrences: [{ tagId: 'tag:3:eee' }],
    })
    // Its point moves to the tag's centre.
    expect(await reattachedFinding(element, index)).toMatchObject({
      occurrences: [{ tagId: 'tag:3:eee', at: { x: 51, y: 61 } }],
    })
  })

  it('reads a finding on a removed member or a gone page as orphaned (DI-7)', async () => {
    const [classification] = FINDINGS
    const index: FindingIndex = {
      entries: async (_documentId, pageId) =>
        pageId === 'p-1' ? [{ id: 'table:0:aaa', box: ref('').box }] : 'page-gone',
    }
    expect(await findingAttachment(classification, index, { members: ['pdf-a'] })).toEqual({
      status: 'attached',
    })
    expect(await findingAttachment(classification, index, { members: [] })).toEqual({
      status: 'orphaned',
      reason: 'member',
      missing: ['entry'],
    })
    const gone = { ...classification, entry: { ...ref('table:0:aaa'), pageId: 'p-2' } }
    expect(await findingAttachments([gone as SetFinding], index)).toEqual(
      new Map([[classification.id, { status: 'orphaned', reason: 'page', missing: ['entry'] }]]),
    )
  })

  it('moves a member’s findings and sheet links to the document found (DI-7)', () => {
    const link: SetSheetLink = {
      id: 'l-1',
      pdf: { documentId: 'pdf-a', pageId: 'p-1' },
      design: { documentId: 'd-1', levelId: 'lv-1' },
      assetId: 'a'.repeat(64),
      transform: [1, 0, 0, 1, 0, 0],
    }
    const moved = retargetFindings(FINDINGS, [link], 'pdf-a', 'pdf-z', new Map([['p-1', 'p-7']]))
    const ids = moved.findings.flatMap(findingDocumentIds)
    expect(ids).not.toContain('pdf-a')
    expect(ids).toContain('pdf-z')
    expect(moved.findings[0]).toMatchObject({ entry: { documentId: 'pdf-z', pageId: 'p-7' } })
    expect(moved.sheetLinks[0].pdf).toEqual({ documentId: 'pdf-z', pageId: 'p-7' })
    // Nothing on the document: the same arrays.
    const none = retargetFindings(FINDINGS, [link], 'pdf-q', 'pdf-z')
    expect(none.findings).toBe(FINDINGS)
    expect(entrySourceIndexOf('table:12:abc')).toBe(12)
    expect(entrySourceIndexOf('note')).toBeNull()
  })
})

describe('view tags kept against the register sheet (LG-1)', () => {
  const tag = (changes: Partial<ClassificationFinding> = {}): ClassificationFinding => ({
    id: 't-1',
    kind: 'classification',
    source: 'user',
    confidence: 1,
    confirmed: true,
    entry: ref('view:0:v3'),
    field: 'aspect',
    value: 'rebar-top',
    sheet: { sheetId: 'sh-1', view: '3' },
    ...changes,
  })

  it('validates aspects, coverages and the sheet key', () => {
    expect(findingErrors(tag())).toEqual([])
    expect(findingErrors(tag({ field: 'coverage', value: 'partial' }))).toEqual([])
    expect(findingErrors(tag({ field: 'coverage', value: 'most' }))).not.toEqual([])
    expect(findingErrors(tag({ sheet: { sheetId: '' } }))).not.toEqual([])
    expect(findingErrors(tag({ sheet: { sheetId: 'sh-1', view: '' } }))).not.toEqual([])
    expect(findingErrors({ ...tag(), sheet: { sheetId: 'sh-1', page: 'p' } })).not.toEqual([])
  })

  it('applies to its entry, and to the same view of another revision of the sheet', () => {
    const finding = tag()
    expect(classificationApplies(finding, { documentId: 'pdf-a', entryId: 'view:0:v3' })).toBe(true)
    const next = { documentId: 'pdf-b', entryId: 'view:0:w9' }
    expect(classificationApplies(finding, next)).toBe(false)
    expect(classificationApplies(finding, { ...next, sheet: { sheetId: 'sh-1', view: '3' } })).toBe(
      true,
    )
    expect(classificationApplies(finding, { ...next, sheet: { sheetId: 'sh-1', view: '4' } })).toBe(
      false,
    )
    expect(classificationApplies(finding, { ...next, sheet: { sheetId: 'sh-2', view: '3' } })).toBe(
      false,
    )
    // A sheet's own entry is not a view.
    expect(
      classificationApplies(finding, {
        documentId: 'pdf-b',
        entryId: 'sheet:0',
        sheet: { sheetId: 'sh-1', view: '3' },
      }),
    ).toBe(false)
  })

  it('matches an unnumbered view by its box', () => {
    const finding = tag({ sheet: { sheetId: 'sh-1' } })
    const near = { x: 130, y: 210, width: 300, height: 120 }
    const far = { x: 400, y: 200, width: 300, height: 120 }
    const on = (box: typeof near) => ({
      documentId: 'pdf-b',
      entryId: 'view:0:w9',
      sheet: { sheetId: 'sh-1' },
      box,
    })
    expect(classificationApplies(finding, on(near))).toBe(true)
    expect(classificationApplies(finding, on(far))).toBe(false)
  })
})

describe('findingPageRef (PS-11)', () => {
  const sheets = [
    {
      id: 'sheet-1',
      number: 'A-101',
      revisions: [
        { documentId: 'sf-old', pageId: 'sf-old-p0', issueId: 'issue-1' },
        { documentId: 'sf-new', pageId: 'sf-new-p0', issueId: 'issue-1' },
      ],
    },
  ]
  it('names the register sheet of the entry page, its own sheet key first', () => {
    expect(findingPageRef({ documentId: 'sf-old', pageId: 'sf-old-p0' }, sheets)).toEqual({
      sheetId: 'sheet-1',
      documentId: 'sf-old',
      pageId: 'sf-old-p0',
    })
    expect(
      findingPageRef({ documentId: 'pdf-1', pageId: 'p1' }, sheets, { sheetId: 'sheet-1' }),
    ).toEqual({ sheetId: 'sheet-1', documentId: 'pdf-1', pageId: 'p1' })
    // A sheet the register no longer holds, or no register: the page of the file.
    expect(
      findingPageRef({ documentId: 'pdf-1', pageId: 'p1' }, sheets, { sheetId: 'gone' }),
    ).toEqual({ documentId: 'pdf-1', pageId: 'p1' })
    expect(findingPageRef({ documentId: 'pdf-1', pageId: 'p1' }, undefined)).toEqual({
      documentId: 'pdf-1',
      pageId: 'p1',
    })
  })
})
