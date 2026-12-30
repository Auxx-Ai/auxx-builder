import { describe, expect, it } from 'vitest'
import type { MenuAction, MenuEntry } from '../../actions/menu-structure'
import { WORKSPACE_SWITCHER_ACTION_ID } from '../../workspace-switcher-action'
import { aimsAtColumn, paneGeometry, tileFileSections, trackPointer } from './tile-menu-model'

type A = MenuAction & { shortcut?: string }
const act = (id: string, separator = false): A => ({ id, label: id, menu: 'File', separator })
const plain = (id: string, separator = false): MenuEntry<A> => ({
  action: act(id),
  items: [],
  separator,
})
const sub = (title: string, items: A[], separator = false): MenuEntry<A> => ({
  action: items[0]!,
  submenu: { menu: 'File', title, has: () => true },
  items,
  separator,
})
/** Each entry as `[id or submenu title, separator]`. */
const shape = (entries: readonly MenuEntry<A>[]) =>
  entries.map((entry) => [entry.submenu?.title ?? entry.action.id, entry.separator])

describe('tileFileSections (workspace-tile-file.md WTF3, WTF4, WTF8)', () => {
  it("sorts a builder-like File: create first, Library apart, the tile's places hidden", () => {
    const sections = tileFileSections([
      plain('open'),
      plain('new', true),
      sub('Open', [act('open-recent-1'), act('open-recent-2'), act('open-pdf'), act('file-open')]),
      plain('save-as-template', true),
      plain('settings', true),
      plain('delete-design'),
      sub('Import', [act('import-design'), act('import-underlay')], true),
      sub('Export', [act('export-design'), act('export-pdf')]),
      plain('close-design', true),
      plain('home', true),
      plain(WORKSPACE_SWITCHER_ACTION_ID),
      plain('shell.file.open-project', true),
    ])
    expect(sections.library?.id).toBe('open')
    expect(shape(sections.create)).toEqual([['new', false]])
    // Open ▸ held only recent slots and open-file entries: they move, the submenu goes.
    expect(sections.openFile.map((a) => a.id)).toEqual(['open-pdf', 'file-open'])
    expect(sections.switcher?.id).toBe(WORKSPACE_SWITCHER_ACTION_ID)
    // No leading separator, none doubled, none left at the end by the hidden places.
    expect(shape(sections.rest)).toEqual([
      ['save-as-template', false],
      ['settings', true],
      ['delete-design', false],
      ['Import', true],
      ['Export', false],
      ['close-design', true],
    ])
  })

  it('takes create entries and all-create submenus first, for each app', () => {
    const estimator = tileFileSections([
      plain('file.library'),
      sub('New', [act('file.new-estimate'), act('file.new-from-template')], true),
      plain('file.export', true),
      plain('file.home', true),
    ])
    expect(estimator.library?.id).toBe('file.library')
    expect(shape(estimator.create)).toEqual([['New', false]])
    expect(shape(estimator.rest)).toEqual([['file.export', false]])
    const overview = tileFileSections([
      plain('overview.library'),
      plain('overview.new.design', true),
      plain('overview.home', true),
    ])
    expect(overview.library?.id).toBe('overview.library')
    expect(shape(overview.create)).toEqual([['overview.new.design', false]])
    expect(overview.rest).toEqual([])
    const pdf = tileFileSections([
      plain('pdf.file.new'),
      plain('library'),
      sub('Open', [act('open-recent-1'), act('pdf.file.open')]),
      plain('pdf.file.close', true),
    ])
    expect(shape(pdf.create)).toEqual([['pdf.file.new', false]])
    expect(pdf.openFile.map((a) => a.id)).toEqual(['pdf.file.open'])
    expect(shape(pdf.rest)).toEqual([['pdf.file.close', false]])
  })

  it('hoists out of a mixed submenu, regroups what stays, and flattens a submenu of one', () => {
    const { rest, openFile } = tileFileSections([
      sub('Design', [
        act('desktop-file-open'),
        act('settings'),
        act('rename', true),
        act('move', true),
        act('delete', true),
      ]),
      sub('Document', [act('open-recent-1'), act('move-document', true)], true),
    ])
    expect(openFile.map((a) => a.id)).toEqual(['desktop-file-open'])
    const design = rest[0]!
    expect(design.action.id).toBe('settings')
    expect(design.items.map((a) => [a.id, !!a.separator])).toEqual([
      ['settings', false],
      ['rename', true],
      ['move', true],
      ['delete', true],
    ])
    // One entry left: a plain row (mockup 4.4), keeping the submenu's place in its group.
    expect(rest[1]).toMatchObject({ action: { id: 'move-document' }, items: [], separator: true })
    expect(rest[1]!.submenu).toBeUndefined()
  })

  it('drops Library in the embed and keeps its open-file entries among the rest (M13)', () => {
    const sections = tileFileSections(
      [plain('library'), plain('new', true), plain('open-pdf', true), plain('export', true)],
      { embed: true },
    )
    expect(sections.library).toBeNull()
    expect(sections.openFile).toEqual([])
    expect(shape(sections.create)).toEqual([['new', false]])
    expect(shape(sections.rest)).toEqual([
      ['open-pdf', false],
      ['export', true],
    ])
  })
})

describe('paneGeometry (WTF2)', () => {
  it('puts the pane over the right column from a row lower down the left one', () => {
    const geometry = paneGeometry(
      { left: 10, top: 300, width: 260, height: 28 },
      { left: 282, top: 60, width: 310, height: 420 },
    )
    expect(geometry).toEqual({ sideOffset: 12, alignOffset: -240, width: 310, height: 420 })
  })
})

describe('aimsAtColumn (WTF10)', () => {
  const column = { left: 280, top: 60, bottom: 480 }
  /** The path through `points`, a sample every 16 ms. */
  const path = (points: [number, number][]) =>
    points.reduce<ReturnType<typeof trackPointer>>(
      (trail, [x, y], i) => trackPointer(trail, { x, y, at: i * 16 }),
      [],
    )

  it('holds inside the triangle to the column, up or down, and lets go outside it', () => {
    const cases: Record<string, [[number, number][], boolean]> = {
      'up from a low row': [
        [
          [100, 460],
          [115, 435],
          [130, 410],
        ],
        true,
      ],
      'down from a high row': [
        [
          [100, 80],
          [115, 105],
          [130, 130],
        ],
        true,
      ],
      'straight up the rows': [
        [
          [100, 460],
          [100, 430],
          [100, 400],
        ],
        false,
      ],
      'up with a slight drift right': [
        [
          [100, 460],
          [101, 430],
          [103, 400],
        ],
        false,
      ],
      'above the column': [
        [
          [200, 100],
          [210, 70],
          [220, 40],
        ],
        false,
      ],
      'away from the column': [
        [
          [200, 400],
          [180, 380],
          [160, 360],
        ],
        false,
      ],
      'no path yet': [[[100, 460]], false],
    }
    for (const [name, [points, aims]] of Object.entries(cases))
      expect(aimsAtColumn(path(points), column), name).toBe(aims)
  })

  it('reads the heading now, from where the mouse last rested', () => {
    // Right at first, then straight down the rows: the old heading is dropped.
    const turned = path([
      [60, 100],
      [120, 100],
      ...Array.from({ length: 10 }, (_, i): [number, number] => [120, 110 + i * 10]),
    ])
    expect(aimsAtColumn(turned, column)).toBe(false)
    const rested = trackPointer([{ x: 100, y: 460, at: 0 }], { x: 106, y: 450, at: 5000 })
    expect(aimsAtColumn(rested, column)).toBe(true)
    // Down onto the open row and at once up to its pane: read from where it left the row.
    const flick = path([
      [100, 380],
      [100, 460],
      [115, 435],
    ])
    expect(aimsAtColumn(flick, column)).toBe(false)
    expect(aimsAtColumn(flick, column, flick[1])).toBe(true)
  })
})
