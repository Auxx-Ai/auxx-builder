/**
 * Whether two views of one revision show the same (`sameProjectView`): what lets the project store
 * keep a view when a sheet file opens and changes nothing in it.
 */
import { describe, expect, it } from 'vitest'
import type { PdfPageRotation, PdfPage } from '../model/document'
import { stripSheetRecords } from './project-content'
import { projectRegister, scrollPages } from './project-pages'
import { PROJECT_ID, projectFixture, SHEETS } from './project-test-fixtures'
import type { ProjectSheetContent } from './project-types'
import { buildProjectView, type ProjectViewInput, sameProjectView } from './project-view'
import { createProjectViewPagesCache } from './project-view-pages'

const LETTER = { widthMm: 216, heightMm: 279, rotation: 0 as PdfPageRotation }

async function views() {
  const { project, setup, single } = await projectFixture()
  const register = projectRegister(project)
  const view = (input: Partial<ProjectViewInput> = {}) =>
    buildProjectView({
      projectId: PROJECT_ID,
      name: project.name,
      revisionId: 'revision',
      parentRevisionId: null,
      setup,
      register,
      pageInfo: { pageInfo: () => LETTER },
      pages: scrollPages(register),
      records: new Map(),
      ...input,
    })
  /** S-201's records, one markup on `pageId`. */
  const structural = (pageId: string): ReadonlyMap<string, ProjectSheetContent> => {
    const markup = single.records.markups.find((each) => each.pageId === 'page-2')!
    const records = { markups: [{ ...markup, pageId }], groups: [], calibrations: [] }
    return new Map([[SHEETS.s, stripSheetRecords(records, 0)]])
  }
  return { register, structural, view }
}

describe('sameProjectView', () => {
  it('is true of two views made alike', async () => {
    const { view, structural } = await views()
    expect(view()).not.toBe(view())
    expect(sameProjectView(view(), view())).toBe(true)
    const records = structural('page-2')
    expect(sameProjectView(view({ records }), view({ records }))).toBe(true)
  })

  it('is false when the pages differ', async () => {
    const { register, view } = await views()
    expect(sameProjectView(view(), view({ pages: scrollPages(register).slice(1) }))).toBe(false)
    expect(sameProjectView(view(), view({ pages: scrollPages(register).reverse() }))).toBe(false)
  })

  it('is false when a size or a rotation differs', async () => {
    const { view } = await views()
    const withInfo = (info: Partial<typeof LETTER>) =>
      view({ pageInfo: { pageInfo: () => ({ ...LETTER, ...info }) } })
    expect(sameProjectView(view(), withInfo({ widthMm: 432 }))).toBe(false)
    expect(sameProjectView(view(), withInfo({ heightMm: 559 }))).toBe(false)
    expect(sameProjectView(view(), withInfo({ rotation: 90 }))).toBe(false)
  })

  it('is false when a sheet has loaded', async () => {
    const { view, structural } = await views()
    expect(sameProjectView(view(), view({ records: structural('page-2') }))).toBe(false)
  })

  it('is false when the earlier revisions shown differ', async () => {
    const { view, structural } = await views()
    const current = view({ records: structural('page-2') })
    const earlier = view({ records: structural('page-2-old') })
    expect(earlier.pageVersions?.map((page) => page.id)).toEqual(['page-2-old'])
    expect(sameProjectView(current, earlier)).toBe(false)
  })

  it('is false of a document that is not a project view', async () => {
    const { view } = await views()
    const built = view()
    expect(sameProjectView(built, structuredClone(built))).toBe(false)
  })
})

describe('project-view-pages', () => {
  const page = (id: string): PdfPage => ({
    id,
    label: id,
    sourceIndex: 0,
    widthMm: 600,
    heightMm: 400,
    rotation: 0,
    scaleRegions: [],
  })

  describe('project view page descriptors', () => {
    it('shares unchanged descriptors across sheet-record loads, preserving every actual page change', () => {
      const share = createProjectViewPagesCache()
      const first = share('tab', [page('a'), page('b')], [])
      const loaded = share('tab', [page('a'), page('b')], [])
      expect(loaded.pages).toBe(first.pages)
      const resized = share('tab', [{ ...page('a'), widthMm: 700 }, page('b')], [])
      expect(resized.pages).not.toBe(first.pages)
      expect(resized.pages[1]).toBe(first.pages[1])
      const renamed = share('tab', [{ ...page('a'), label: 'New sheet' }, page('b')], [])
      expect(renamed.pages[0].label).toBe('New sheet')
      const ruler = share(
        'tab',
        [{ ...renamed.pages[0], rulerOrigin: { x: 10, y: 20 } }, page('b')],
        [],
      )
      expect(ruler.pages[0]).not.toBe(renamed.pages[0])
      expect(renamed.pages[0].rulerOrigin).toBeUndefined()
    })

    it('keeps order, source indexes, versions and independent tab filters', () => {
      const share = createProjectViewPagesCache(2)
      const a = share('a', [page('a'), page('b')], [page('old')])
      const b = share('b', [page('b')], [])
      expect(b.pages).not.toBe(a.pages)
      const reordered = share(
        'a',
        [
          { ...page('b'), sourceIndex: 0 },
          { ...page('a'), sourceIndex: 1 },
        ],
        [page('old')],
      )
      expect(reordered.pages.map((p) => p.id)).toEqual(['b', 'a'])
      expect(reordered.pages[1]).not.toBe(a.pages[0])
      expect(reordered.versions).toBe(a.versions)
      share('c', [page('c')], [])
      expect(share('b', [page('b')], []).pages).not.toBe(b.pages)
    })
  })
})
