import { describe, expect, it } from 'vitest'
import { rotationAbout, translation } from '../../editor/actions/transform'
import { markupClipboard, pastedMarkups, pasteMarkupsMutation } from '../clipboard/clipboard'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { selectedGroupId, selectionUnitIds, wholeGroupsOf } from './group-rules'
import {
  GROUP_REFUSALS,
  groupPdfMarkups,
  ungroupMarkupsMutation,
  renamePdfMarkupGroup,
  ungroupPdfMarkups,
} from './groups'
import { PdfHistory, runPdfCommand } from './history'
import {
  copyPdfMarkups,
  deletePdfMarkups,
  setPdfMarkupsLocked,
  transformPdfMarkups,
  updatePdfMarkups,
} from './markups'
import { updateMarkupsMutation } from './markups'
import { markupHistory, T1, testId, testLine, testRectangle } from './test-fixtures'

const at = { now: T1, newId: testId }
const groups = (history: PdfHistory) => history.document.records.groups
const markup = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((item) => item.id === id) as PdfMarkup
const group = (history: PdfHistory, id: string) =>
  groups(history).find((item) => item.id === id) as PdfMarkupGroup

/** Markups a to d on page 1; a and b in group g1, g1 and c in group g2 (top); d loose. */
function groupedHistory(markups: PdfMarkup[], saved: PdfMarkupGroup[]): PdfHistory {
  const document = structuredClone(markupHistory().document)
  document.records.markups = markups
  document.records.groups = saved
  return new PdfHistory(document)
}

function nestedHistory(): PdfHistory {
  return groupedHistory(
    [
      { ...testLine('a'), groupId: 'g1' },
      { ...testRectangle('b'), groupId: 'g1' },
      { ...testLine('c'), groupId: 'g2' },
      testRectangle('d'),
    ],
    [
      { id: 'g2', pageId: 'page-1', name: 'Tower', rotationDeg: 0 },
      { id: 'g1', pageId: 'page-1', name: 'Group', parentGroupId: 'g2', rotationDeg: 0 },
    ],
  )
}

function expectRefused(history: PdfHistory, run: () => { status: string }) {
  const before = structuredClone(history.document)
  expect(run().status).toBe('rejected')
  expect(history.document).toEqual(before)
}

describe('selection units', () => {
  it('a pick selects the top-level group, inside Edit group the group under it', () => {
    const { records } = nestedHistory().document
    expect(selectionUnitIds(records, 'a')).toEqual(['a', 'b', 'c'])
    expect(selectionUnitIds(records, 'd')).toEqual(['d'])
    expect(selectionUnitIds(records, 'a', 'g2')).toEqual(['a', 'b'])
    expect(selectionUnitIds(records, 'c', 'g2')).toEqual(['c'])
    expect(selectionUnitIds(records, 'a', 'g1')).toEqual(['a'])
  })

  it('finds the groups a selection holds whole and the one group it is', () => {
    const { records } = nestedHistory().document
    expect(wholeGroupsOf(records, ['a', 'b', 'd'])).toEqual({ groupIds: ['g1'], looseIds: ['d'] })
    expect(selectedGroupId(records, ['a', 'b', 'c'])).toBe('g2')
    expect(selectedGroupId(records, ['a', 'b'])).toBe('g1')
    expect(selectedGroupId(records, ['a', 'b', 'c', 'd'])).toBeNull()
  })
})

describe('Group and Ungroup', () => {
  it('groups loose markups into a new "Group" in one undoable step', () => {
    const history = markupHistory([testLine('a'), testRectangle('b')])
    const { result, groupId } = groupPdfMarkups(history, ['a', 'b'], at)
    expect(result.status).toBe('committed')
    expect(groups(history)).toEqual([
      { id: groupId, pageId: 'page-1', name: 'Group', rotationDeg: 0 },
    ])
    expect(markup(history, 'a').groupId).toBe(groupId)
    expect(markup(history, 'a').modifiedAt).toBe(markup(history, 'a').createdAt)
    history.undo()
    expect(groups(history)).toEqual([])
    expect(markup(history, 'a').groupId).toBeUndefined()
  })

  it('nests whole groups and keeps the new group in the common group', () => {
    const history = nestedHistory()
    // g2 whole and d: a new top group holding g2 and d.
    const top = groupPdfMarkups(history, ['a', 'b', 'c', 'd'], at).groupId as string
    expect(group(history, 'g2').parentGroupId).toBe(top)
    expect(markup(history, 'd').groupId).toBe(top)
    expect(group(history, top).parentGroupId).toBeUndefined()
    // Inside g2: g1 (whole) and c into a new group in g2.
    const inner = groupPdfMarkups(history, ['a', 'b', 'c'], at).groupId as string
    expect(group(history, inner).parentGroupId).toBe('g2')
    expect(group(history, 'g1').parentGroupId).toBe(inner)
    expect(markup(history, 'c').groupId).toBe(inner)
  })

  it('pulls markups out of groups not selected whole; a group left with one nests whole', () => {
    const history = groupedHistory(
      [{ ...testLine('a'), groupId: 'g' }, { ...testLine('b'), groupId: 'g' }, testLine('c')],
      [{ id: 'g', pageId: 'page-1', name: 'G', rotationDeg: 0 }],
    )
    const made = groupPdfMarkups(history, ['b', 'c'], at).groupId
    expect(markup(history, 'a').groupId).toBe('g')
    expect(markup(history, 'b').groupId).toBe(made)
    // g now holds a alone, so a is g whole: g nests in the new group with `made`.
    const again = groupPdfMarkups(history, ['a', 'b', 'c'], at).groupId
    expect(group(history, 'g').parentGroupId).toBe(again)
    expect(group(history, made as string).parentGroupId).toBe(again)
    const history2 = groupedHistory(
      [
        { ...testLine('a'), groupId: 'g' },
        { ...testLine('b'), groupId: 'g' },
      ],
      [{ id: 'g', pageId: 'page-1', name: 'G', rotationDeg: 0 }],
    )
    const ungrouped = runPdfCommand(history2, ungroupMarkupsMutation(['a', 'b']))
    expect(ungrouped.status).toBe('committed')
    expect(groups(history2)).toEqual([])
  })

  it('refuses too few, several pages and locked markups', () => {
    const history = markupHistory([
      testLine('a'),
      { ...testLine('b'), pageId: 'page-2' },
      { ...testLine('c'), locked: true },
    ])
    expect(groupPdfMarkups(history, ['a'], at).result).toMatchObject({
      errors: [GROUP_REFUSALS.tooFew],
    })
    expectRefused(history, () => groupPdfMarkups(history, ['a', 'b'], at).result)
    expectRefused(history, () => groupPdfMarkups(history, ['a', 'c'], at).result)
  })

  it('ungroups one level, members moving to the parent', () => {
    const history = nestedHistory()
    expect(ungroupPdfMarkups(history, ['a', 'b']).status).toBe('committed')
    expect(groups(history).map((g) => g.id)).toEqual(['g2'])
    expect(markup(history, 'a').groupId).toBe('g2')
    expect(ungroupPdfMarkups(history, ['a', 'b', 'c']).status).toBe('committed')
    expect(groups(history)).toEqual([])
    expect(markup(history, 'a').groupId).toBeUndefined()
    expect(ungroupPdfMarkups(history, ['d'])).toMatchObject({ errors: [GROUP_REFUSALS.noGroup] })
  })

  it('renames a group; blank becomes "Group"', () => {
    const history = nestedHistory()
    renamePdfMarkupGroup(history, 'g2', '  Post - 1/8" SCALE ')
    expect(group(history, 'g2').name).toBe('Post - 1/8" SCALE')
    renamePdfMarkupGroup(history, 'g2', ' ')
    expect(group(history, 'g2').name).toBe('Group')
  })
})

describe('groups under other commands', () => {
  it('Delete prunes the groups it empties', () => {
    const history = nestedHistory()
    deletePdfMarkups(history, ['a', 'b'])
    expect(groups(history).map((g) => g.id)).toEqual(['g2'])
    deletePdfMarkups(history, ['c'])
    expect(groups(history)).toEqual([])
  })

  it('Rotate of a whole group turns its rotation; a part leaves it', () => {
    const history = nestedHistory()
    const quarter = rotationAbout({ x: 0, y: 0 }, Math.PI / 2)
    transformPdfMarkups(history, ['a', 'b', 'c'], quarter, at)
    expect(group(history, 'g2').rotationDeg).toBe(90)
    expect(group(history, 'g1').rotationDeg).toBe(90)
    transformPdfMarkups(history, ['a'], quarter, at)
    expect(group(history, 'g1').rotationDeg).toBe(90)
    transformPdfMarkups(history, ['a', 'b', 'c'], translation({ x: 1, y: 0 }), at)
    expect(group(history, 'g2').rotationDeg).toBe(90)
  })

  it('Copy copies whole groups nested as before; a copy inside a group joins it', () => {
    const history = nestedHistory()
    const { ids } = copyPdfMarkups(history, ['a', 'b', 'c'], translation({ x: 5, y: 0 }), at)
    const [a2, b2, c2] = ids.map((id) => markup(history, id))
    expect(a2.groupId).toBe(b2.groupId)
    const inner = group(history, a2.groupId as string)
    expect(inner).toMatchObject({ name: 'Group', parentGroupId: c2.groupId })
    expect(group(history, c2.groupId as string)).toMatchObject({ name: 'Tower' })
    expect(group(history, c2.groupId as string).parentGroupId).toBeUndefined()
    // One member of g1 copied (Edit group): the copy joins g1.
    const single = copyPdfMarkups(history, ['a'], translation({ x: 0, y: 5 }), at).ids[0]
    expect(markup(history, single).groupId).toBe('g1')
    expect(groups(history)).toHaveLength(4)
  })

  it('paste carries the groups copied whole, onto another page too', () => {
    const history = nestedHistory()
    const clipboard = markupClipboard(
      history.document,
      history.document.records.markups.filter((m) => ['a', 'b', 'c'].includes(m.id)),
    )
    if (!clipboard) throw new Error()
    expect(clipboard.groups?.map((g) => g.id)).toEqual(['g2', 'g1'])
    const pasted = pastedMarkups(
      history.document,
      clipboard,
      { mode: 'in-place', pageId: 'page-2' },
      at,
    )
    if (!pasted) throw new Error()
    expect(runPdfCommand(history, pasteMarkupsMutation(pasted, clipboard, at)).status).toBe(
      'committed',
    )
    const onPage2 = groups(history).filter((g) => g.pageId === 'page-2')
    expect(onPage2.map((g) => g.name)).toEqual(['Tower', 'Group'])
    expect(markup(history, pasted[2].id).groupId).toBe(onPage2[0].id)
    expect(markup(history, pasted[0].id).groupId).toBe(onPage2[1].id)
  })
})

describe('imported markups: edited since import', () => {
  const imported = (id: string): PdfMarkup => ({
    ...testRectangle(id),
    imported: { annotationRef: '12 0 R', nm: id, extra: '<<>>', editedSinceImport: false },
  })
  const edited = (history: PdfHistory, id: string) =>
    markup(history, id).imported?.editedSinceImport

  it('geometry and style edits mark it; status, layer, lock and groups do not', () => {
    const history = markupHistory([imported('a'), imported('b')])
    const otherStatus = history.document.markupStatuses[1].id
    expect(
      runPdfCommand(history, updateMarkupsMutation(['a'], { statusId: otherStatus }, at)).status,
    ).toBe('committed')
    setPdfMarkupsLocked(history, ['a'], true, at)
    setPdfMarkupsLocked(history, ['a'], false, at)
    groupPdfMarkups(history, ['a', 'b'], at)
    expect(edited(history, 'a')).toBe(false)
    updatePdfMarkups(history, ['a'], { style: { strokeColor: '#00ff00' } }, at)
    expect(edited(history, 'a')).toBe(true)
    expect(edited(history, 'b')).toBe(false)
    transformPdfMarkups(history, ['b'], translation({ x: 1, y: 1 }), at)
    expect(edited(history, 'b')).toBe(true)
    history.undo()
    expect(edited(history, 'b')).toBe(false)
  })

  it('copies are new annotations, without `imported`', () => {
    const history = markupHistory([imported('a')])
    const { ids } = copyPdfMarkups(history, ['a'], translation({ x: 1, y: 0 }), at)
    expect(markup(history, ids[0]).imported).toBeUndefined()
    expect(edited(history, 'a')).toBe(false)
  })
})
