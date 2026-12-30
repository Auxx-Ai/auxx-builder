import type { PDFPage } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import { linkActionEntries } from '../export/links'
import { projectLinkPages } from './export-link-pages'

/** S-101 revised once (sf-a → sf-b); S-201 issued once. */
const register: ProjectSheet[] = [
  {
    id: 's1',
    number: 'S-101',
    revisions: [
      { documentId: 'sf-a', pageId: 'a-p0', issueId: 'issue-1' },
      { documentId: 'sf-b', pageId: 'b-p0', issueId: 'issue-2' },
    ],
  },
  {
    id: 's2',
    number: 'S-201',
    revisions: [{ documentId: 'sf-c', pageId: 'c-p0', issueId: 'issue-1' }],
  },
]
const page = (id: string) => ({ ref: id }) as unknown as PDFPage

describe('links to sheets follow the current revision in an export (SG-18, L8)', () => {
  it('links an earlier revision’s page to the current page in the same file', () => {
    const exported = new Map([['b-p0', page('B')]])
    const entries = linkActionEntries(
      { kind: 'page', pageId: 'a-p0' },
      { pageOf: (id) => exported.get(id) ?? null, pages: projectLinkPages(register) },
    )
    expect(entries).toEqual({ A: { S: 'GoTo', D: ['B', 'Fit'] } })
    // Without the follow, the link has no page in the export and is left out.
    expect(
      linkActionEntries(
        { kind: 'page', pageId: 'a-p0' },
        { pageOf: (id) => exported.get(id) ?? null },
      ),
    ).toBeNull()
  })

  it('writes /GoToR to the other sheet’s exported file, one file per sheet', () => {
    const files = new Map([
      ['s1', 'S-101 Plan.pdf'],
      ['s2', 'S-201 Sections.pdf'],
    ])
    const own = new Map([['c-p0', page('C')]])
    const targets = {
      pageOf: (id: string) => own.get(id) ?? null,
      pages: projectLinkPages(register, files),
    }
    const entries = linkActionEntries({ kind: 'page', pageId: 'a-p0' }, targets) as {
      A: { S: string; F: { F: { asString(): string } }; D: unknown[] }
    }
    expect(entries.A.S).toBe('GoToR')
    expect(entries.A.F.F.asString()).toBe('S-101 Plan.pdf')
    expect(entries.A.D).toEqual([0, 'Fit'])
    // A region keeps its box, in points.
    const region = linkActionEntries(
      {
        kind: 'page',
        pageId: 'b-p0',
        view: { kind: 'region', boxMm: { minX: 0, minY: 0, maxX: 25.4, maxY: 25.4 } },
      } as never,
      targets,
    ) as { A: { D: unknown[] } }
    expect(region.A.D).toEqual([0, 'FitR', 0, 0, 72, 72])
    // The sheet's own page is linked in its file; a page of no sheet is left out.
    expect(linkActionEntries({ kind: 'page', pageId: 'c-p0' }, targets)).toEqual({
      A: { S: 'GoTo', D: ['C', 'Fit'] },
    })
    expect(linkActionEntries({ kind: 'page', pageId: 'elsewhere' }, targets)).toBeNull()
  })

  it('leaves out a sheet that has no exported file', () => {
    const pages = projectLinkPages(register, new Map([['s2', 'S-201.pdf']]))
    expect(pages.follow('a-p0')).toBe('b-p0')
    expect(pages.fileOf?.('a-p0')).toBeNull()
    expect(projectLinkPages(register).fileOf).toBeUndefined()
  })
})
