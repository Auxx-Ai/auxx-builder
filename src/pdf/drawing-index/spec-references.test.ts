/**
 * Spec references: a section number on a drawing ("SEE SPEC 09 21 16", "SECTION 092116", "07 92
 * 00", "09 21 16.13") is a candidate of the raw callouts pass with its own box; it resolves only
 * against the register's spec sections with that number (a dimension, phone number, date or sheet
 * number never does), a drawing callout never names a spec section, and Batch Link's review makes
 * an ordinary link markup to the section's first page at its current revision (updated after a new
 * revision).
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { textRun } from '../drawing/test-fixtures'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import {
  type BatchLinkReading,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargets,
} from '../batch-link/review'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { QUEUED_PASSES } from '../intake/index-queue'
import {
  calloutTargets,
  documentTargetKeys,
  readCalloutCandidates,
  resolveCallouts,
  sheetsNamed,
} from './callout-resolver'
import { registerCalloutKeys } from './register-callouts'
import { sectionText, specCandidates, specLabel } from './spec-references'

const sections = (text: string) => specCandidates(text).map((c) => c.section)

describe('spec candidates (SR-10)', () => {
  it('reads each written form, alone or after Section, Spec or See, with where it is', () => {
    expect(specCandidates('SEE SPEC 09 21 16')).toEqual([{ section: '092116', start: 9, end: 17 }])
    expect(sections('SECTION 092116')).toEqual(['092116'])
    expect(sections('07 92 00')).toEqual(['079200'])
    expect(sections('SEE 09 21 16.13 FOR FINISH')).toEqual(['092116.13'])
    expect(sections('SPEC 092116.13.')).toEqual(['092116.13'])
    expect(sections('SEALANT, SEE 07 92 00, TYP.')).toEqual(['079200'])
    expect(sections('SEE SECTIONS 07 92 00 AND 09 21 16')).toEqual(['079200', '092116'])
  })

  it('leaves out phone numbers, dates, sheet numbers and runs of other digits', () => {
    for (const text of [
      '415 555 1212',
      '(415) 555-1212',
      '10/23/2026',
      '2026 10 23',
      'A-092116',
      'A092116',
      '1/092116',
      '092116-1',
      '0921160',
      '09 2116',
      '12:30:45',
      '3/A-501',
      '12\'-6"',
    ])
      expect(sections(text)).toEqual([])
  })

  it('writes the number and label as a sheet shows them', () => {
    expect(sectionText('092116')).toBe('09 21 16')
    expect(sectionText('092116.13')).toBe('09 21 16.13')
    expect(specLabel('092116', 'Gypsum Board')).toBe('Spec 09 21 16 Gypsum Board')
    expect(specLabel('079200')).toBe('Spec 07 92 00')
  })
})

const hex = (c: string) => c.repeat(64)
const SPEC = hex('a')
const SPEC_2 = hex('b')
const LEVEL_TWO = hex('c')
const DRAWING = hex('d')
const revision = (sha: string) => ({
  documentId: sheetFileDocumentId(sha),
  pageId: sheetFilePageId(sha, 0),
  sha256: sha,
  issueId: 'issue-1',
})
const spec = (id: string, number: string, title: string, ...shas: string[]): ProjectSheet => ({
  id,
  number,
  title,
  kind: 'spec',
  revisions: shas.map(revision),
})
const REGISTER: ProjectSheet[] = [
  { id: 'sh-a101', number: 'A-101', revisions: [revision(DRAWING)] },
  spec('sp-gyp', '092116', 'Gypsum Board', SPEC),
  spec('sp-seal', '07 92 00', 'Joint Sealants', SPEC_2),
]

const resolve = (register: readonly ProjectSheet[], ...texts: string[]) => {
  const candidates = readCalloutCandidates(
    texts.map((text, i) => textRun(text, 100, 400 - i * 20)),
    0,
  )
  const targets = calloutTargets(documentTargetKeys(null, [], registerCalloutKeys(register)))
  return resolveCallouts(candidates, targets)
}

describe('spec references resolved against the register (SR-10)', () => {
  it('keys the register’s spec sections apart, tagged, at their current revision', () => {
    const keys = registerCalloutKeys(REGISTER)
    expect(keys.filter((key) => key.spec)).toEqual([
      {
        sheet: '092116',
        documentId: sheetFileDocumentId(SPEC),
        pageId: sheetFilePageId(SPEC, 0),
        sheetId: 'sp-gyp',
        spec: true,
        title: 'Gypsum Board',
      },
      expect.objectContaining({ sheet: '079200', sheetId: 'sp-seal', spec: true }),
    ])
    // A drawing reference never names a spec section.
    expect(sheetsNamed(calloutTargets(keys), '092116')).toEqual([])
  })

  it('links a section number to its spec section only, with the number’s own box', () => {
    const [callout, ...rest] = resolve(REGISTER, 'SEE SPEC 09 21 16')
    expect(rest).toEqual([])
    expect(callout).toMatchObject({
      reference: '09 21 16',
      detail: null,
      targets: [{ sheetId: 'sp-gyp', spec: true, documentId: sheetFileDocumentId(SPEC) }],
    })
    // The hotspot covers "09 21 16", not the whole line.
    const line = readCalloutCandidates([textRun('SEE SPEC 09 21 16', 100, 400)], 0).lines[0]
    expect(callout.hotspot.widthMm).toBeLessThan(line.boxMm.maxX - line.boxMm.minX)
    expect(callout.hotspot.center.x).toBeGreaterThan((line.boxMm.minX + line.boxMm.maxX) / 2)

    expect(resolve(REGISTER, 'SECTION 079200').map((c) => c.targets[0].sheetId)).toEqual([
      'sp-seal',
    ])
    // A drawing reference and a spec reference on one line: each names its own kind.
    expect(
      resolve(REGISTER, 'SEE A-101 AND SPEC 09 21 16').map((c) => [
        c.reference,
        c.targets.map((t) => t.sheetId),
      ]),
    ).toEqual([
      ['A-101', ['sh-a101']],
      ['09 21 16', ['sp-gyp']],
    ])
  })

  it('never links a number the register has no spec section of', () => {
    expect(
      resolve(REGISTER, 'DIM 12 34 56', '415 555 1212', 'ISSUED 10 23 26', 'SEE SPEC 09 99 00'),
    ).toEqual([])
    // Without spec sections in the register, a section number names nothing.
    expect(resolve(REGISTER.slice(0, 1), 'SEE SPEC 09 21 16')).toEqual([])
  })

  it('names a level two section when the register has it, else its section', () => {
    expect(resolve(REGISTER, 'SEE 09 21 16.13').map((c) => c.targets[0].sheetId)).toEqual([
      'sp-gyp',
    ])
    const withLevelTwo = [...REGISTER, spec('sp-gyp-13', '092116.13', 'Shaft Wall', LEVEL_TWO)]
    expect(resolve(withLevelTwo, 'SEE 09 21 16.13').map((c) => c.targets[0].sheetId)).toEqual([
      'sp-gyp-13',
    ])
    // A plain number never names only a level two section.
    expect(
      resolve([spec('sp-gyp-13', '092116.13', 'Shaft Wall', LEVEL_TWO)], 'SEE 09 21 16'),
    ).toEqual([])
  })

  it('reads stored entries again: the queue runs the callouts pass', () => {
    expect(QUEUED_PASSES).toContain('callouts')
  })
})

function documentOf(id: string, labels: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'e'.repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
  })
  document.documentId = id
  document.name = id
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

describe('Batch Link over spec references (SR-10)', () => {
  const readingOf = (register: ProjectSheet[]): Map<string, BatchLinkReading> =>
    new Map([
      [
        'front',
        {
          callouts: new Map([['front-p1', resolve(register, 'SEE SPEC 09 21 16')]]),
          sheets: register,
        },
      ],
    ])

  it('adds a link markup to the spec section and follows it to a new revision', () => {
    const front = documentOf('front', ['A-201'])
    const history = new PdfHistory(front)
    const targets = batchLinkTargets([front])
    const rows = batchLinkReview([front], targets, readingOf(REGISTER))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      state: 'new',
      text: '09 21 16',
      target: { label: 'Spec 09 21 16 Gypsum Board', documentId: sheetFileDocumentId(SPEC) },
      action: {
        kind: 'document',
        documentId: sheetFileDocumentId(SPEC),
        fileName: '092116.pdf',
        pageIndex: 0,
      },
    })
    expect(
      runPdfCommand(
        history,
        batchLinkMutation(rows.filter(batchLinkRowCheckable), 'run-1', {
          author: 'Tester',
          now: '2026-10-23T00:00:00.000Z',
        }),
      ).status,
    ).toBe('committed')
    const links = history.document.records.markups.filter((markup) => markup.kind === 'link')
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({
      pageId: 'front-p1',
      generated: { batchLinkRunId: 'run-1', matchedText: '09 21 16' },
      geometry: { action: { kind: 'document', documentId: sheetFileDocumentId(SPEC) } },
    })

    // The same run again keeps it; a new revision of the section updates it in place.
    expect(
      batchLinkReview([history.document], targets, readingOf(REGISTER)).map((r) => r.state),
    ).toEqual(['keep'])
    const NEXT = hex('9')
    const revised = REGISTER.map((sheet) =>
      sheet.id === 'sp-gyp' ? { ...sheet, revisions: [...sheet.revisions, revision(NEXT)] } : sheet,
    )
    const again = batchLinkReview([history.document], targets, readingOf(revised))
    expect(
      again.map((row) => [row.state, row.action?.kind === 'document' && row.action.documentId]),
    ).toEqual([['update', sheetFileDocumentId(NEXT)]])
  })

  it('makes no link from a spec section to itself', () => {
    const section = documentOf(sheetFileDocumentId(SPEC), [''])
    const page = sheetFilePageId(SPEC, 0)
    section.pages[0].id = page
    const reading = new Map<string, BatchLinkReading>([
      [
        section.documentId,
        {
          callouts: new Map([[page, resolve(REGISTER, 'GYPSUM BOARD 09 21 16 - 2')]]),
          sheets: REGISTER,
        },
      ],
    ])
    expect(batchLinkReview([section], batchLinkTargets([section]), reading)).toEqual([])
  })
})
