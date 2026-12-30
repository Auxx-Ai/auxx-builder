import { describe, expect, it } from 'vitest'
import type { TakeoffTemplate } from './contract/template'
import {
  addFamily,
  addGroup,
  addTable,
  sameTemplate,
  type TemplateEdit,
  type TemplateTreeRow,
} from './contract/template-edits'
import { expandChange } from '../ui/lib/expand/levels'
import {
  CATEGORIES,
  NOTHING_PICKED,
  pickedIn,
  pickNode,
  showPane,
  SUMMARY,
  templateCommands,
  templateRibbonState,
  templateTreeExpandNodes,
  type TemplateSelection,
} from './template-editing'

describe('the family tree as the expand keys read it', () => {
  const rows = [
    { id: 'walls', kind: 'group', name: 'Walls', parentId: null, depth: 0, groupId: 'walls' },
    { id: 'forms', kind: 'family', name: 'Forms', parentId: 'walls', depth: 1, groupId: 'walls' },
    { id: 'ties', kind: 'family', name: 'Ties', parentId: 'forms', depth: 2, groupId: 'walls' },
  ] satisfies TemplateTreeRow[]

  it('holds rows inside closed folders, so ⌘] opens every level in one press', () => {
    const closed = new Set(['walls', 'forms'])
    const nodes = templateTreeExpandNodes(rows, (id) => !closed.has(id))
    expect(expandChange(nodes, 'expand-all').open).toEqual(['walls', 'forms'])
    expect(nodes.find((node) => node.id === 'ties')?.hasChildren).toBe(false)
  })
})

const EMPTY: TakeoffTemplate = { groups: [], tables: [], summary: {} }

/** Walls (Forms with Ties under it, Rebar), Slabs; one table. */
const TEMPLATE = [
  addGroup('walls', 'Walls'),
  addGroup('slabs', 'Slabs'),
  addFamily('walls', 'forms', 'Forms'),
  addFamily('forms', 'ties', 'Ties'),
  addFamily('walls', 'rebar', 'Rebar'),
  addTable('areas', 'Area'),
].reduce((template, edit) => edit(template), EMPTY)

/** The commands on a small history that commits as the workspace does: the edit runs twice. */
function session(start = TEMPLATE, answer = true) {
  const past: TakeoffTemplate[] = []
  const labels: string[] = []
  const confirms: { title: string; description: string }[] = []
  let template = start
  let selection: TemplateSelection = NOTHING_PICKED
  let ids = 0
  const commit = (edit: TemplateEdit, label: string) => {
    if (sameTemplate(edit(template), template)) return null
    past.push(template)
    labels.push(label)
    template = edit(template)
    return null
  }
  return {
    get template() {
      return template
    },
    get selection() {
      return selection
    },
    get picked() {
      return pickedIn(template, selection)
    },
    get ribbon() {
      return templateRibbonState(template, pickedIn(template, selection))
    },
    get commands() {
      return templateCommands({
        template,
        picked: pickedIn(template, selection),
        commit,
        confirm: async (options) => {
          confirms.push(options)
          return answer
        },
        select: (change) => {
          selection = change(selection)
        },
        newId: () => `new-${++ids}`,
      })
    },
    pick(change: (selection: TemplateSelection) => TemplateSelection) {
      selection = change(selection)
    },
    pickRow(id: string) {
      const row = pickedIn(template, selection).rows.find((entry) => entry.id === id)!
      selection = pickNode(selection, row)
    },
    undo() {
      template = past.pop()!
    },
    labels,
    confirms,
  }
}

const groupNames = (template: TakeoffTemplate) => template.groups.map((group) => group.name)

describe('the template pick (selection)', () => {
  it('opens on the Summary with nothing picked', () => {
    const picked = pickedIn(TEMPLATE, NOTHING_PICKED)
    expect(picked).toMatchObject({ shown: SUMMARY, group: null, node: null, table: null })
  })

  it('selects a group and opens it', () => {
    const picked = pickedIn(TEMPLATE, pickNode(NOTHING_PICKED, { id: 'slabs', groupId: 'slabs' }))
    expect(picked.shown).toBe('slabs')
    expect(picked.node).toMatchObject({ id: 'slabs', kind: 'group' })
  })

  it('selects a family and opens its group, nested too', () => {
    const picked = pickedIn(TEMPLATE, pickNode(NOTHING_PICKED, { id: 'ties', groupId: 'walls' }))
    expect(picked.shown).toBe('walls')
    expect(picked.group?.name).toBe('Walls')
    expect(picked.node).toMatchObject({ id: 'ties', kind: 'family', parentId: 'forms' })
  })

  it('lets the tree go when the sidebar shows Summary or Categories', () => {
    const family = pickNode(NOTHING_PICKED, { id: 'ties', groupId: 'walls' })
    const picked = pickedIn(TEMPLATE, showPane(family, CATEGORIES))
    expect(picked).toMatchObject({ shown: CATEGORIES, node: null, group: null })
  })

  it('keeps the same pick the same, so a grid echoing it makes no render', () => {
    const family = pickNode(NOTHING_PICKED, { id: 'ties', groupId: 'walls' })
    expect(pickNode(family, { id: 'ties', groupId: 'walls' })).toBe(family)
    expect(showPane(NOTHING_PICKED, SUMMARY)).toBe(NOTHING_PICKED)
  })

  it('reads a pick that no longer exists as none, and a family dragged away with its pane', () => {
    const gone = { ...NOTHING_PICKED, at: 'lost', nodeId: 'lost', tableId: 'lost' }
    expect(pickedIn(TEMPLATE, gone)).toMatchObject({
      shown: SUMMARY,
      node: null,
      table: null,
    })
    const stale = { ...NOTHING_PICKED, at: 'slabs', nodeId: 'ties' }
    expect(pickedIn(TEMPLATE, stale).shown).toBe('walls')
  })
})

describe('what the amber tab enables', () => {
  it('has no node with nothing selected', () => {
    const { ribbon } = session()
    expect(ribbon).toMatchObject({ node: null, canMoveUp: false, canMoveDown: false })
    expect(ribbon).toMatchObject({ summaryShown: true, table: false })
  })

  it('moves a node only where it has a sibling', () => {
    const book = session()
    book.pickRow('forms')
    expect(book.ribbon).toMatchObject({ node: 'family', canMoveUp: false, canMoveDown: true })
    book.pickRow('rebar')
    expect(book.ribbon).toMatchObject({ canMoveUp: true, canMoveDown: false })
    book.pickRow('ties')
    expect(book.ribbon).toMatchObject({ canMoveUp: false, canMoveDown: false })
    book.pickRow('slabs')
    expect(book.ribbon).toMatchObject({ node: 'group', canMoveUp: true, canMoveDown: false })
  })

  it('says where Delete table stands', () => {
    const book = session()
    book.pick((selection) => ({ ...selection, tableId: 'areas' }))
    expect(book.ribbon).toMatchObject({ summaryShown: true, table: true })
    book.pick((selection) => showPane(selection, CATEGORIES))
    expect(book.ribbon).toMatchObject({ summaryShown: false })
  })
})

describe('the commands, one edit and one undo step each', () => {
  /** Runs `act`, expects one step named `label`, undoes it and expects the start back. */
  const oneStep = async (
    book: ReturnType<typeof session>,
    label: string,
    act: () => void | Promise<void>,
    check: (template: TakeoffTemplate) => void,
  ) => {
    const before = book.template
    await act()
    check(book.template)
    expect(book.labels).toEqual([label])
    book.undo()
    expect(book.template).toBe(before)
  }

  it('New group selects and opens it, named as a group', async () => {
    const book = session()
    await oneStep(
      book,
      'New group',
      () => book.commands.newGroup(),
      (template) => {
        expect(groupNames(template)).toEqual(['Walls', 'Slabs', 'New group'])
        expect(book.picked.node?.id).toBe('new-1')
        expect(book.picked.shown).toBe('new-1')
      },
    )
    expect(book.picked.shown).toBe(SUMMARY)
  })

  it('New family goes under the selected row and is selected', async () => {
    const book = session()
    book.pickRow('rebar')
    await oneStep(
      book,
      'New family',
      () => book.commands.newFamily(),
      () => {
        expect(book.picked.node).toMatchObject({ id: 'new-1', parentId: 'rebar', groupId: 'walls' })
      },
    )
    expect(book.picked.node).toBeNull()
  })

  it('New family with nothing selected does nothing', () => {
    const book = session()
    book.commands.newFamily()
    expect(book.labels).toEqual([])
    expect(book.template).toBe(TEMPLATE)
  })

  it('Move up and Move down move among siblings', async () => {
    const book = session()
    book.pickRow('rebar')
    await oneStep(
      book,
      'Move in family tree',
      () => book.commands.moveNode(-1),
      (template) => {
        expect(template.groups[0].families.map((family) => family.id)).toEqual(['rebar', 'forms'])
      },
    )
    book.labels.length = 0
    book.pickRow('forms')
    await oneStep(
      book,
      'Move in family tree',
      () => book.commands.moveNode(1),
      (template) => {
        expect(template.groups[0].families.map((family) => family.id)).toEqual(['rebar', 'forms'])
      },
    )
  })

  it('Delete asks first, with the group in the words, and undoes as one step', async () => {
    const book = session()
    book.pickRow('walls')
    await oneStep(
      book,
      'Delete group',
      () => book.commands.deleteNode(),
      (template) => {
        expect(groupNames(template)).toEqual(['Slabs'])
        expect(book.picked.node).toBeNull()
        expect(book.picked.shown).toBe(SUMMARY)
      },
    )
    expect(book.confirms[0].title).toBe('Delete Walls?')
    expect(book.confirms[0].description).toMatch(/^The group and the families under it/)
    expect(book.picked.node?.id).toBe('walls')
  })

  it('Delete of a family keeps its group open', async () => {
    const book = session()
    book.pickRow('forms')
    await oneStep(
      book,
      'Delete family',
      () => book.commands.deleteNode(),
      (template) => {
        expect(template.groups[0].families.map((family) => family.id)).toEqual(['rebar'])
        expect(book.picked.shown).toBe('walls')
      },
    )
  })

  it('Delete refused at the confirm changes nothing', async () => {
    const book = session(TEMPLATE, false)
    book.pickRow('walls')
    await book.commands.deleteNode()
    expect(book.confirms).toHaveLength(1)
    expect(book.labels).toEqual([])
    expect(book.template).toBe(TEMPLATE)
  })

  it('New table jumps to the Summary with the table picked', async () => {
    const book = session()
    book.pick((selection) => showPane(selection, CATEGORIES))
    await oneStep(
      book,
      'New table',
      () => book.commands.newTable(),
      (template) => {
        expect(template.tables.map((table) => table.label)).toEqual(['New table', 'New table 2'])
        expect(book.picked.shown).toBe(SUMMARY)
        expect(book.picked.table?.id).toBe('new-1')
      },
    )
  })

  it('Delete table takes the picked table and leaves no pick', async () => {
    const book = session()
    book.pick((selection) => ({ ...selection, tableId: 'areas' }))
    await oneStep(
      book,
      'Delete table',
      () => book.commands.deleteTable(),
      (template) => {
        expect(template.tables).toEqual([])
        expect(book.picked.table).toBeNull()
      },
    )
    expect(book.picked.table?.id).toBe('areas')
  })

  it('Estimate opens on and Units are one step each', async () => {
    const book = session()
    await oneStep(
      book,
      'Edit default estimate view',
      () => book.commands.setEstimateView('lines'),
      (template) => expect(template.estimateView).toBe('lines'),
    )
    book.labels.length = 0
    await oneStep(
      book,
      'Edit units',
      () => book.commands.setUnitSystem('metric'),
      (template) => expect(template.summary.unitSystem).toBe('metric'),
    )
  })

  it('a refused edit moves no pick', () => {
    const book = session()
    const refused = templateCommands({
      template: book.template,
      picked: book.picked,
      commit: () => 'Only the editors of this book change its takeoff template.',
      confirm: async () => true,
      select: () => {
        throw new Error('a refusal selects nothing')
      },
    })
    refused.newGroup()
    refused.newTable()
    expect(book.template).toBe(TEMPLATE)
  })
})
